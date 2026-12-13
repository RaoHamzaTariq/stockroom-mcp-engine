import type { TenantContext } from "../auth/tenant";
import { forTenant, type DbClient } from "./db";
import { record } from "./audit";

/** A rule the caller can fix. Its message is safe to show. */
export class InventoryError extends Error {}

type Query = Pick<DbClient, "query">;

/**
 * Lists stock for one company: every active product crossed with its
 * warehouses, with the current quantity and a low-stock flag. Paginated
 * (limit/offset) so the response stays small enough for a model's context.
 *
 * @param env - Worker bindings (Hyperdrive → Neon).
 * @param tenant - Verified company scope; also sets RLS via `forTenant`.
 * @param filter - Search text, warehouse name, low-stock only, page window.
 * @returns `{ items, nextOffset }` — `nextOffset` is null on the last page.
 */
export function listStock(
  env: Env,
  tenant: TenantContext,
  filter: { search?: string; warehouse?: string; lowOnly?: boolean; limit: number; offset: number }
) {
  return forTenant(env, tenant, async (client) => {
    const { rows } = await client.query(
      `SELECT p.id AS product_id, p.sku, p.name, p.unit, p.reorder_level, w.name AS warehouse,
              COALESCE(l.quantity, 0) AS quantity,
              COALESCE(l.quantity, 0) <= p.reorder_level AS low
       FROM products p
       CROSS JOIN warehouses w
       LEFT JOIN stock_levels l
         ON l.org_id = p.org_id AND l.product_id = p.id AND l.warehouse_id = w.id
       WHERE p.org_id = $1 AND w.org_id = $1 AND p.active
         AND ($2::text IS NULL OR p.sku ILIKE '%' || $2 || '%' OR p.name ILIKE '%' || $2 || '%')
         AND ($3::text IS NULL OR w.name = $3)
         AND (NOT $4::boolean OR COALESCE(l.quantity, 0) <= p.reorder_level)
       ORDER BY p.sku, w.name
       LIMIT $5 OFFSET $6`,
      [tenant.orgId, filter.search ?? null, filter.warehouse ?? null, filter.lowOnly ?? false, filter.limit + 1, filter.offset]
    );
    const more = rows.length > filter.limit;
    return { items: rows.slice(0, filter.limit), nextOffset: more ? filter.offset + filter.limit : null };
  });
}

/**
 * One-call summary for the KPI dashboard: product, supplier, pending-order
 * and low-stock counts plus units per warehouse. All counts run as scalar
 * subqueries in a single statement, so the whole dashboard is one round trip.
 *
 * @param env - Worker bindings (Hyperdrive → Neon).
 * @param tenant - Verified company scope.
 * @returns Counts plus a per-warehouse units list.
 */
export function getDashboard(env: Env, tenant: TenantContext) {
  return forTenant(env, tenant, async (client) => {
    const totals = await client.query(
      `SELECT
         (SELECT count(*)::int FROM products WHERE org_id = $1 AND active) AS products,
         (SELECT count(*)::int FROM suppliers WHERE org_id = $1) AS suppliers,
         (SELECT count(*)::int FROM purchase_orders WHERE org_id = $1 AND status = 'pending') AS pending_orders,
         (SELECT count(*)::int FROM stock_levels l JOIN products p ON p.org_id = l.org_id AND p.id = l.product_id
           WHERE l.org_id = $1 AND p.active AND l.quantity <= p.reorder_level) AS low_stock`,
      [tenant.orgId]
    );
    const warehouses = await client.query(
      `SELECT w.name, COALESCE(sum(l.quantity), 0)::int AS units
       FROM warehouses w
       LEFT JOIN stock_levels l ON l.org_id = w.org_id AND l.warehouse_id = w.id
       WHERE w.org_id = $1 GROUP BY w.name ORDER BY w.name`,
      [tenant.orgId]
    );
    return { ...totals.rows[0], warehouses: warehouses.rows };
  });
}

/**
 * Applies one stock movement inside an already-open tenant transaction.
 * Shared by the tool path and the queue consumer, so both validate the same
 * way: product and warehouse must exist in this company, the idempotency key
 * makes retries safe, and the level never goes negative.
 *
 * @param client - Open transaction client (RLS tenant already set).
 * @param actor - Company and user performing the movement (audit columns).
 * @param input - SKU, warehouse, signed change, reason and idempotency key.
 * @returns The resulting level, with `duplicate: true` when the key already
 *          recorded this movement (retry-safe no-op).
 * @throws {InventoryError} When the product/warehouse is unknown in this
 *         company or the change would drive stock below zero — messages are
 *         safe to show the caller.
 */
export async function applyMovement(
  client: Query,
  actor: Pick<TenantContext, "orgId" | "userId">,
  input: { sku: string; warehouse: string; change: number; reason: string; key: string }
): Promise<{ duplicate: boolean; quantity: number }> {
  const found = await client.query<{ product_id: string; warehouse_id: string }>(
    `SELECT p.id AS product_id, w.id AS warehouse_id FROM products p, warehouses w
     WHERE p.org_id = $1 AND p.sku = $2 AND w.org_id = $1 AND w.name = $3`,
    [actor.orgId, input.sku, input.warehouse]
  );
  if (!found.rows[0]) throw new InventoryError("Product or warehouse not found.");
  const { product_id, warehouse_id } = found.rows[0];
  const ids = [actor.orgId, warehouse_id, product_id];

  const movement = await client.query(
    `INSERT INTO stock_movements (org_id, warehouse_id, product_id, change, reason, idempotency_key, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (org_id, idempotency_key) DO NOTHING`,
    [...ids, input.change, input.reason, input.key, actor.userId]
  );
  const where = `org_id = $1 AND warehouse_id = $2 AND product_id = $3`;

  if (!movement.rowCount) {
    const current = await client.query<{ quantity: number }>(`SELECT quantity FROM stock_levels WHERE ${where}`, ids);
    return { duplicate: true, quantity: current.rows[0]?.quantity ?? 0 };
  }

  // Create the row at zero first: a negative proposed row would fail the CHECK.
  await client.query(
    `INSERT INTO stock_levels (org_id, warehouse_id, product_id, quantity)
     VALUES ($1, $2, $3, 0) ON CONFLICT DO NOTHING`,
    ids
  );
  const updated = await client.query<{ quantity: number }>(
    `UPDATE stock_levels SET quantity = quantity + $4 WHERE ${where} AND quantity + $4 >= 0 RETURNING quantity`,
    [...ids, input.change]
  );
  if (!updated.rows[0]) throw new InventoryError("Not enough stock for that change.");

  await record(client, actor, "stock.moved", input.sku, {
    warehouse: input.warehouse,
    change: input.change,
    reason: input.reason,
  });
  return { duplicate: false, quantity: updated.rows[0].quantity };
}

/**
 * Records one stock movement for a tool call: opens a tenant transaction,
 * applies the movement, commits. See `applyMovement` for the rules.
 *
 * @param env - Worker bindings (Hyperdrive → Neon).
 * @param tenant - Verified company scope (sets `app.tenant_id`).
 * @param input - SKU, warehouse, signed change, reason, idempotency key.
 * @returns The resulting level, or `duplicate: true` for a repeated key.
 * @throws {InventoryError} For caller-fixable rule violations.
 */
export function recordMovement(
  env: Env,
  tenant: TenantContext,
  input: { sku: string; warehouse: string; change: number; reason: string; key: string }
) {
  return forTenant(env, tenant, (client) => applyMovement(client, tenant, input));
}

/**
 * Creates or updates a product (upsert on the company's unique SKU).
 * Admin/owner only — enforced in the tool layer before this is called.
 *
 * @param env - Worker bindings (Hyperdrive → Neon).
 * @param tenant - Verified company scope.
 * @param p - SKU, name, unit and reorder level to save.
 * @returns Resolves when committed; writes an audit row and domain event.
 */
export function saveProduct(
  env: Env,
  tenant: TenantContext,
  p: { sku: string; name: string; unit: string; reorderLevel: number }
) {
  return forTenant(env, tenant, async (client) => {
    await client.query(
      `INSERT INTO products (org_id, sku, name, unit, reorder_level) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (org_id, sku) DO UPDATE
       SET name = EXCLUDED.name, unit = EXCLUDED.unit, reorder_level = EXCLUDED.reorder_level`,
      [tenant.orgId, p.sku, p.name, p.unit, p.reorderLevel]
    );
    await record(client, tenant, "product.saved", p.sku, p);
  });
}

/**
 * Creates a warehouse (idempotent on the company's unique name).
 * Admin/owner only — enforced in the tool layer before this is called.
 *
 * @param env - Worker bindings (Hyperdrive → Neon).
 * @param tenant - Verified company scope.
 * @param name - Warehouse name (must already be trimmed and non-empty).
 * @returns Resolves when committed; writes an audit row and domain event.
 */
export function saveWarehouse(env: Env, tenant: TenantContext, name: string) {
  return forTenant(env, tenant, async (client) => {
    await client.query(`INSERT INTO warehouses (org_id, name) VALUES ($1, $2) ON CONFLICT (org_id, name) DO NOTHING`, [
      tenant.orgId,
      name,
    ]);
    await record(client, tenant, "warehouse.saved", name, {});
  });
}
