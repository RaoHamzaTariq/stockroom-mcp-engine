/**
 * Seeds two demo companies into the inventory schema so the cross-tenant
 * tests and the client demo have something to show. Every write runs inside
 * a transaction with `app.tenant_id` set, because FORCE ROW LEVEL SECURITY
 * refuses rows whose org_id does not match the session's tenant.
 *
 * Usage:
 *   node db/seed.mjs <company_a_org_id> <company_b_org_id>
 *
 * The org IDs come from the `organization` table in the D1 auth database
 * (create the companies through the sign-in page first).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const [orgA, orgB] = process.argv.slice(2);

if (!orgA || !orgB) {
  console.error("Usage: node db/seed.mjs <company_a_org_id> <company_b_org_id>");
  process.exit(1);
}

function loadDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const devVarsPath = path.join(__dirname, "..", ".dev.vars");
  if (fs.existsSync(devVarsPath)) {
    const line = fs
      .readFileSync(devVarsPath, "utf8")
      .split(/\r?\n/)
      .find((l) => l.startsWith("DATABASE_URL"));
    if (line) return line.replace(/^DATABASE_URL\s*=\s*/, "").trim().replace(/^["']|["']$/g, "");
  }
  throw new Error("DATABASE_URL is not set.");
}

/**
 * The catalogue both companies get. Quantities differ per company so a
 * cross-tenant leak is obvious at a glance: Company A holds 120 units of
 * SKU-1001, Company B holds 40.
 */
const PRODUCTS = [
  { sku: "SKU-1001", name: "Thermal Receipt Roll 80mm", unit: "box", reorder: 20, qty: [120, 40] },
  { sku: "SKU-1002", name: "Wireless Barcode Scanner", unit: "each", reorder: 5, qty: [18, 3] },
  { sku: "SKU-1003", name: "Shipping Label Sheet A6", unit: "pack", reorder: 30, qty: [210, 95] },
  { sku: "SKU-1004", name: "Cardboard Mailer 5kg", unit: "bundle", reorder: 15, qty: [64, 22] },
  { sku: "SKU-1005", name: "POS Ribbon Black", unit: "each", reorder: 10, qty: [9, 27] },
];

const SUPPLIERS = [
  { name: "Nordic Paper Supply", lead: 5 },
  { name: "Brightline Electronics", lead: 14 },
];

/**
 * Seeds one company: settings, plan, warehouse, catalogue, suppliers, stock
 * and one pending purchase order — enough for every read tool and the
 * dashboard to return meaningful data.
 *
 * @param {pg.Client} client - An open client; tenant is set before each org.
 * @param {string} orgId - The company to seed.
 * @param {0 | 1} variant - Which half of the demo data to use (keeps A and B
 *   visually distinct so a leak is obvious).
 * @returns {Promise<number>} How many rows were inserted.
 */
async function seedCompany(client, orgId, variant) {
  let rows = 0;
  await client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);

  await client.query(
    `INSERT INTO company_settings (org_id, currency, approval_threshold, reorder_notes)
     VALUES ($1, 'USD', 500, 'Reorder when stock drops below the product reorder level.')
     ON CONFLICT (org_id) DO NOTHING`,
    [orgId]
  );
  await client.query(
    `INSERT INTO company_plans (org_id, plan_tier, monthly_limit)
     VALUES ($1, 'free', 50) ON CONFLICT (org_id) DO NOTHING`,
    [orgId]
  );

  const warehouse = await client.query(
    `INSERT INTO warehouses (org_id, name) VALUES ($1, 'Main Warehouse')
     ON CONFLICT (org_id, name) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
    [orgId]
  );
  const warehouseId = warehouse.rows[0].id;
  rows++;

  for (const p of PRODUCTS) {
    const product = await client.query(
      `INSERT INTO products (org_id, sku, name, unit, reorder_level)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (org_id, sku) DO UPDATE SET name = EXCLUDED.name
       RETURNING id`,
      [orgId, p.sku, p.name, p.unit, p.reorder]
    );
    const productId = product.rows[0].id;
    rows++;

    const qty = p.qty[variant];
    await client.query(
      `INSERT INTO stock_levels (org_id, warehouse_id, product_id, quantity)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (org_id, warehouse_id, product_id) DO UPDATE SET quantity = EXCLUDED.quantity`,
      [orgId, warehouseId, productId, qty]
    );
    await client.query(
      `INSERT INTO stock_movements (org_id, warehouse_id, product_id, change, reason, idempotency_key, created_by)
       VALUES ($1, $2, $3, $4, 'Initial count', $5, 'seed')
       ON CONFLICT (org_id, idempotency_key) DO NOTHING`,
      [orgId, warehouseId, productId, qty, `seed:${p.sku}`]
    );
    rows += 2;
  }

  for (const s of SUPPLIERS) {
    await client.query(
      `INSERT INTO suppliers (org_id, name, lead_time_days)
       VALUES ($1, $2, $3) ON CONFLICT (org_id, name) DO NOTHING`,
      [orgId, s.name, s.lead]
    );
    rows++;
  }

  // One pending order per company: Company A's is above its approval
  // threshold, so the approval workflow has something real to wait on.
  const supplier = await client.query(
    `SELECT id FROM suppliers WHERE org_id = $1 AND name = 'Nordic Paper Supply'`,
    [orgId]
  );
  const product = await client.query(
    `SELECT id FROM products WHERE org_id = $1 AND sku = 'SKU-1001'`,
    [orgId]
  );
  if (supplier.rows[0] && product.rows[0]) {
    const po = await client.query<{ id: string }>(
      `INSERT INTO purchase_orders (org_id, supplier_id, warehouse_id, status, created_by)
       VALUES ($1, $2, $3, 'pending', 'seed') RETURNING id`,
      [orgId, supplier.rows[0].id, warehouseId]
    );
    await client.query(
      `INSERT INTO purchase_order_lines (org_id, order_id, product_id, quantity, unit_cost)
       VALUES ($1, $2, $3, 40, 3.50)
       ON CONFLICT (org_id, order_id, product_id) DO NOTHING`,
      [orgId, po.rows[0].id, product.rows[0].id]
    );
    rows += 2;
  }

  return rows;
}

async function seed() {
  const client = new pg.Client({ connectionString: loadDatabaseUrl() });
  client.on("error", (err) => console.error("Postgres error:", err.message));
  await client.connect();
  try {
    await client.query("BEGIN");
    const a = await seedCompany(client, orgA, 0);
    const b = await seedCompany(client, orgB, 1);
    await client.query("COMMIT");
    console.log(`Seeded ${a} rows for Company A (${orgA}) and ${b} rows for Company B (${orgB}).`);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    await client.end();
  }
}

seed().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
