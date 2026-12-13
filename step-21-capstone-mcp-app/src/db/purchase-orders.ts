import type { TenantContext } from "../auth/tenant";
import { forTenant } from "./db";
import { record } from "./audit";
import { applyMovement } from "./inventory";

/** A rule the caller can fix; its message is safe to show. */
export class PurchaseOrderError extends Error {}

export interface PoLineInput {
  product_id: string;
  quantity: number;
  unit_cost: number;
}

export interface PoSummary {
  id: string;
  status: string;
  supplier_name: string;
  warehouse_name: string;
  line_count: number;
  total_cost: number;
  created_at: string;
}

export interface PoDetail extends PoSummary {
  approval_instance_id: string | null;
  lines: Array<{
    product_id: string;
    sku: string;
    name: string;
    quantity: number;
    received: number;
    unit_cost: number;
  }>;
}

/**
 * Creates a purchase order in `pending` status with its lines. Supplier,
 * warehouse and every product must belong to this company (RLS enforces it;
 * missing rows raise a caller-safe error).
 *
 * @param env - Worker bindings (Hyperdrive → Neon).
 * @param tenant - Verified company scope.
 * @param input - Supplier, destination warehouse and at least one line.
 * @param createdBy - User id of the submitter (audit column).
 * @returns The new order's id.
 * @throws {PurchaseOrderError} For empty lines, bad quantities or unknown rows.
 */
export function createPurchaseOrder(
  env: Env,
  tenant: TenantContext,
  input: { supplierId: string; warehouseId: string; lines: PoLineInput[] },
  createdBy: string
) {
  if (input.lines.length === 0) {
    throw new PurchaseOrderError("An order needs at least one line.");
  }
  for (const line of input.lines) {
    if (line.quantity <= 0) throw new PurchaseOrderError("Line quantities must be at least 1.");
    if (line.unit_cost < 0) throw new PurchaseOrderError("Unit cost cannot be negative.");
  }

  return forTenant(env, tenant, async (client) => {
    const supplier = await client.query(
      `SELECT 1 FROM suppliers WHERE org_id = $1 AND id = $2`,
      [tenant.orgId, input.supplierId]
    );
    if (supplier.rowCount === 0) {
      throw new PurchaseOrderError("Supplier not found in this company.");
    }
    const warehouse = await client.query(
      `SELECT 1 FROM warehouses WHERE org_id = $1 AND id = $2`,
      [tenant.orgId, input.warehouseId]
    );
    if (warehouse.rowCount === 0) {
      throw new PurchaseOrderError("Warehouse not found in this company.");
    }

    const products = await client.query<{ id: string }>(
      `SELECT id FROM products WHERE org_id = $1 AND id = ANY($2::uuid[])`,
      [tenant.orgId, input.lines.map((l) => l.product_id)]
    );
    const known = new Set(products.rows.map((r) => r.id));
    for (const line of input.lines) {
      if (!known.has(line.product_id)) {
        throw new PurchaseOrderError(`Product ${line.product_id} not found in this company.`);
      }
    }

    const po = await client.query<{ id: string }>(
      `INSERT INTO purchase_orders (org_id, supplier_id, warehouse_id, created_by)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [tenant.orgId, input.supplierId, input.warehouseId, createdBy]
    );
    const poId = po.rows[0].id;

    for (const line of input.lines) {
      await client.query(
        `INSERT INTO purchase_order_lines (org_id, order_id, product_id, quantity, unit_cost)
         VALUES ($1, $2, $3, $4, $5)`,
        [tenant.orgId, poId, line.product_id, line.quantity, line.unit_cost]
      );
    }

    await record(client, tenant, "po.submitted", poId, {
      supplier_id: input.supplierId,
      lines: input.lines.length,
    });
    return poId;
  });
}

/**
 * Attaches the Workflow run id waiting on this order, so
 * `decide_purchase_order` can dispatch the decision to exactly that run.
 *
 * @param env - Worker bindings (Hyperdrive → Neon).
 * @param tenant - Verified company scope.
 * @param poId - The order just created.
 * @param instanceId - Workflow instance id from `PO_APPROVAL_WORKFLOW.create`.
 */
export function attachApprovalInstance(
  env: Env,
  tenant: TenantContext,
  poId: string,
  instanceId: string
) {
  return forTenant(env, tenant, async (client) => {
    await client.query(
      `UPDATE purchase_orders SET approval_instance_id = $3
       WHERE org_id = $1 AND id = $2 AND status = 'pending'`,
      [tenant.orgId, poId, instanceId]
    );
  });
}

/**
 * Lists purchase orders newest first, or — with `orderId` — returns one
 * order with every line (sku, name, ordered, received, unit cost).
 *
 * @param env - Worker bindings (Hyperdrive → Neon).
 * @param tenant - Verified company scope; RLS limits rows to this company.
 * @param filter - Optional status filter, optional order id for detail,
 *                 and a page window (limit/offset) for the list form.
 * @returns `{ items }` for the list form, or the detail object.
 * @throws {PurchaseOrderError} When `orderId` is not in this company.
 */
export function listPurchaseOrders(
  env: Env,
  tenant: TenantContext,
  filter: { status?: string; orderId?: string; limit: number; offset: number }
) {
  return forTenant(env, tenant, async (client) => {
    if (filter.orderId) {
      const detail = await client.query<PoDetail>(
        `SELECT po.id, po.status, po.approval_instance_id, po.created_at,
                s.name AS supplier_name, w.name AS warehouse_name,
                (SELECT count(*) FROM purchase_order_lines l WHERE l.org_id = po.org_id AND l.order_id = po.id) AS line_count,
                COALESCE((SELECT sum(l.quantity * l.unit_cost) FROM purchase_order_lines l
                          WHERE l.org_id = po.org_id AND l.order_id = po.id), 0) AS total_cost,
                '[]'::json AS lines
         FROM purchase_orders po
         JOIN suppliers s ON s.org_id = po.org_id AND s.id = po.supplier_id
         JOIN warehouses w ON w.org_id = po.org_id AND w.id = po.warehouse_id
         WHERE po.org_id = $1 AND po.id = $2`,
        [tenant.orgId, filter.orderId]
      );
      const order = detail.rows[0];
      if (!order) throw new PurchaseOrderError("Order not found in this company.");

      const lines = await client.query<PoDetail["lines"][number]>(
        `SELECT l.product_id, p.sku, p.name, l.quantity, l.received, l.unit_cost
         FROM purchase_order_lines l
         JOIN products p ON p.org_id = l.org_id AND p.id = l.product_id
         WHERE l.org_id = $1 AND l.order_id = $2
         ORDER BY p.sku`,
        [tenant.orgId, filter.orderId]
      );
      return { ...order, lines: lines.rows };
    }

    const items = await client.query<PoSummary>(
      `SELECT po.id, po.status, po.created_at,
              s.name AS supplier_name, w.name AS warehouse_name,
              (SELECT count(*) FROM purchase_order_lines l WHERE l.org_id = po.org_id AND l.order_id = po.id) AS line_count,
              COALESCE((SELECT sum(l.quantity * l.unit_cost) FROM purchase_order_lines l
                        WHERE l.org_id = po.org_id AND l.order_id = po.id), 0) AS total_cost
       FROM purchase_orders po
       JOIN suppliers s ON s.org_id = po.org_id AND s.id = po.supplier_id
       JOIN warehouses w ON w.org_id = po.org_id AND w.id = po.warehouse_id
       WHERE po.org_id = $1 AND ($2::text IS NULL OR po.status = $2)
       ORDER BY po.created_at DESC
       LIMIT $3 OFFSET $4`,
      [tenant.orgId, filter.status ?? null, filter.limit, filter.offset]
    );
    return { items: items.rows };
  });
}

/**
 * Reads the bits `decide_purchase_order` needs: current status and the
 * Workflow instance (if any) waiting on this order.
 *
 * @param env - Worker bindings (Hyperdrive → Neon).
 * @param tenant - Verified company scope.
 * @param poId - The order being decided.
 * @returns `{ status, approvalInstanceId }` or null when not in this company.
 */
export function getDecisionTarget(
  env: Env,
  tenant: TenantContext,
  poId: string
) {
  return forTenant(env, tenant, async (client) => {
    const { rows } = await client.query<{
      status: string;
      created_by: string;
      approval_instance_id: string | null;
    }>(
      `SELECT status, created_by, approval_instance_id
       FROM purchase_orders WHERE org_id = $1 AND id = $2`,
      [tenant.orgId, poId]
    );
    return rows[0] ?? null;
  });
}

/**
 * Applies a decision directly, for orders with no Workflow run attached
 * (same-request path — the caller's role was verified on this very request).
 * Orders decided through the Workflow skip this; its step 4 does the same
 * update with a fresh role re-check.
 *
 * @param env - Worker bindings (Hyperdrive → Neon).
 * @param tenant - Verified company scope.
 * @param input - Order id, `approve` or `reject`, and who decided.
 * @returns True when this call changed the row (false = already decided).
 * @throws {PurchaseOrderError} When the order is not pending.
 */
export function applyDecisionDirectly(
  env: Env,
  tenant: TenantContext,
  input: { poId: string; decision: "approve" | "reject"; approverUserId: string }
) {
  return forTenant(env, tenant, async (client) => {
    const current = await client.query<{ status: string }>(
      `SELECT status FROM purchase_orders WHERE org_id = $1 AND id = $2`,
      [tenant.orgId, input.poId]
    );
    if (!current.rows[0]) throw new PurchaseOrderError("Order not found in this company.");
    if (current.rows[0].status !== "pending") {
      throw new PurchaseOrderError(`Order is already ${current.rows[0].status}.`);
    }
    const updated = await client.query(
      `UPDATE purchase_orders
       SET status = $4, decided_by = $3, decided_at = NOW()
       WHERE org_id = $1 AND id = $2 AND status = 'pending'
       RETURNING id`,
      [tenant.orgId, input.poId, input.approverUserId, input.decision === "approve" ? "approved" : "rejected"]
    );
    if (updated.rowCount === 0) return false;
    await record(
      client,
      { ...tenant, userId: input.approverUserId },
      input.decision === "approve" ? "po.approved" : "po.rejected",
      input.poId,
      { via: "direct" }
    );
    return true;
  });
}

/**
 * Receives stock against an approved order: each line's `received` grows
 * (never past what was ordered) and stock rises in the order's warehouse
 * through the same movement rules as `record_stock_movement`.
 * Idempotent on `idempotencyKey` — a retry is a no-op, not a double receipt.
 *
 * @param env - Worker bindings (Hyperdrive → Neon).
 * @param tenant - Verified company scope.
 * @param input - Order id, per-product quantities received, caller, key.
 * @returns Lines received this call and the order's new overall status.
 * @throws {PurchaseOrderError} When the order is unknown, not approved, or
 *         a line would receive more than was ordered.
 */
export function receiveDelivery(
  env: Env,
  tenant: TenantContext,
  input: {
    poId: string;
    received: Array<{ product_id: string; quantity: number }>;
    userId: string;
    idempotencyKey: string;
  }
) {
  if (input.received.length === 0) {
    throw new PurchaseOrderError("Provide at least one product to receive.");
  }
  for (const r of input.received) {
    if (r.quantity <= 0) throw new PurchaseOrderError("Received quantities must be at least 1.");
  }

  return forTenant(env, tenant, async (client) => {
    // One key per call: a retry finds the marker and returns without acting.
    const marker = await client.query(
      `INSERT INTO processed_messages (org_id, message_id)
       VALUES ($1, $2) ON CONFLICT (org_id, message_id) DO NOTHING`,
      [tenant.orgId, `po-recv:${input.idempotencyKey}`]
    );
    if (marker.rowCount === 0) {
      return { duplicate: true, received: [], status: "unchanged" as const };
    }

    const order = await client.query<{
      status: string;
      warehouse_id: string;
    }>(
      `SELECT status, warehouse_id FROM purchase_orders
       WHERE org_id = $1 AND id = $2 FOR UPDATE`,
      [tenant.orgId, input.poId]
    );
    const po = order.rows[0];
    if (!po) throw new PurchaseOrderError("Order not found in this company.");
    if (po.status !== "approved" && po.status !== "received") {
      throw new PurchaseOrderError(`Only approved orders can be received (this one is ${po.status}).`);
    }

    const received: Array<{ product_id: string; quantity: number }> = [];
    for (const r of input.received) {
      const line = await client.query<{ quantity: number; received: number }>(
        `SELECT quantity, received FROM purchase_order_lines
         WHERE org_id = $1 AND order_id = $2 AND product_id = $3
         FOR UPDATE`,
        [tenant.orgId, input.poId, r.product_id]
      );
      const l = line.rows[0];
      if (!l) throw new PurchaseOrderError(`Product ${r.product_id} is not on this order.`);
      if (l.received + r.quantity > l.quantity) {
        throw new PurchaseOrderError(
          `Receiving ${r.quantity} would pass the ordered amount (${l.received} of ${l.quantity} already in).`
        );
      }

      await client.query(
        `UPDATE purchase_order_lines SET received = received + $4
         WHERE org_id = $1 AND order_id = $2 AND product_id = $3`,
        [tenant.orgId, input.poId, r.product_id, r.quantity]
      );
      // applyMovement works from names, so resolve the ids once per line;
      // it then applies the same not-found / negative-stock rules as the
      // record_stock_movement tool and writes the audit row.
      const names = await client.query<{ sku: string; warehouse: string }>(
        `SELECT p.sku, w.name AS warehouse
         FROM products p, warehouses w
         WHERE p.org_id = $1 AND p.id = $2 AND w.org_id = $1 AND w.id = $3`,
        [tenant.orgId, r.product_id, po.warehouse_id]
      );
      const name = names.rows[0];
      if (!name) throw new PurchaseOrderError("Product or warehouse vanished mid-receipt.");
      await applyMovement(client, tenant, {
        sku: name.sku,
        warehouse: name.warehouse,
        change: r.quantity,
        reason: `Received against purchase order ${input.poId}`,
        key: `po-recv:${input.idempotencyKey}:${r.product_id}`,
      });
      received.push(r);
    }

    const remaining = await client.query<{ unfilled: number }>(
      `SELECT count(*)::int AS unfilled FROM purchase_order_lines
       WHERE org_id = $1 AND order_id = $2 AND received < quantity`,
      [tenant.orgId, input.poId]
    );
    const fullyReceived = remaining.rows[0]?.unfilled === 0;
    if (fullyReceived) {
      await client.query(
        `UPDATE purchase_orders SET status = 'received'
         WHERE org_id = $1 AND id = $2 AND status = 'approved'`,
        [tenant.orgId, input.poId]
      );
    }
    await record(client, tenant, "po.received", input.poId, {
      lines: received.length,
      fully_received: fullyReceived,
    });
    return {
      duplicate: false,
      received,
      status: fullyReceived ? ("received" as const) : ("partially_received" as const),
    };
  });
}

/**
 * Cancels a purchase order that is still `pending` (nothing has been
 * approved or received, so nothing needs unwinding).
 *
 * @param env - Worker bindings (Hyperdrive → Neon).
 * @param tenant - Verified company scope.
 * @param poId - The order to cancel.
 * @param userId - Who cancelled it (audit column).
 * @returns The order's new status (`cancelled`).
 * @throws {PurchaseOrderError} When unknown or already decided.
 */
export function cancelPurchaseOrder(
  env: Env,
  tenant: TenantContext,
  poId: string,
  userId: string
) {
  return forTenant(env, tenant, async (client) => {
    const current = await client.query<{ status: string }>(
      `SELECT status FROM purchase_orders WHERE org_id = $1 AND id = $2`,
      [tenant.orgId, poId]
    );
    if (!current.rows[0]) throw new PurchaseOrderError("Order not found in this company.");
    if (current.rows[0].status !== "pending") {
      throw new PurchaseOrderError(`Only pending orders can be cancelled (this one is ${current.rows[0].status}).`);
    }
    await client.query(
      `UPDATE purchase_orders SET status = 'cancelled'
       WHERE org_id = $1 AND id = $2 AND status = 'pending'`,
      [tenant.orgId, poId]
    );
    await record(client, { ...tenant, userId }, "po.cancelled", poId, {});
    return { status: "cancelled" as const };
  });
}
