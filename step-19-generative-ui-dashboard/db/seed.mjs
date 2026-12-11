import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const targetOrgId = process.argv[2];

if (!targetOrgId) {
  console.error("Usage: node db/seed.mjs <target_org_id>");
  process.exit(1);
}

function loadDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const devVarsPath = path.join(__dirname, "..", ".dev.vars");
  if (fs.existsSync(devVarsPath)) {
    const content = fs.readFileSync(devVarsPath, "utf8");
    for (const line of content.split(/\r?\n/)) {
      const match = line.match(/^DATABASE_URL\s*=\s*(.+)$/);
      if (match) return match[1].trim().replace(/^["']|["']$/g, "");
    }
  }
  throw new Error("DATABASE_URL is not set.");
}

async function seed() {
  const client = new pg.Client({ connectionString: loadDatabaseUrl() });
  client.on("error", (err) => console.error("Postgres error:", err.message));
  await client.connect();
  try {
    await client.query("BEGIN");

    // 1. Read demo-org rows under demo-org tenant context (required by FORCE RLS)
    await client.query("SELECT set_config('app.tenant_id', 'demo-org', true)");
    const { rows: categories } = await client.query(
      "SELECT category_id, name FROM public.categories WHERE org_id = 'demo-org'"
    );
    const { rows: customers } = await client.query(
      "SELECT customer_id, name, email, city FROM public.customers WHERE org_id = 'demo-org'"
    );
    const { rows: products } = await client.query(
      "SELECT product_id, category_id, name, catalog_price FROM public.products WHERE org_id = 'demo-org'"
    );
    const { rows: orders } = await client.query(
      "SELECT order_id, customer_id, order_date FROM public.orders WHERE org_id = 'demo-org'"
    );
    const { rows: orderItems } = await client.query(
      "SELECT order_id, product_id, quantity, unit_price FROM public.order_items WHERE org_id = 'demo-org'"
    );

    // 2. Insert into targetOrgId under targetOrgId tenant context
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [targetOrgId]);
    for (const r of categories) {
      await client.query(
        "INSERT INTO public.categories (org_id, category_id, name) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
        [targetOrgId, r.category_id, r.name]
      );
    }
    for (const r of customers) {
      await client.query(
        "INSERT INTO public.customers (org_id, customer_id, name, email, city) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING",
        [targetOrgId, r.customer_id, r.name, r.email, r.city]
      );
    }
    for (const r of products) {
      await client.query(
        "INSERT INTO public.products (org_id, product_id, category_id, name, catalog_price) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING",
        [targetOrgId, r.product_id, r.category_id, r.name, r.catalog_price]
      );
    }
    for (const r of orders) {
      await client.query(
        "INSERT INTO public.orders (org_id, order_id, customer_id, order_date) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING",
        [targetOrgId, r.order_id, r.customer_id, r.order_date]
      );
    }
    for (const r of orderItems) {
      await client.query(
        "INSERT INTO public.order_items (org_id, order_id, product_id, quantity, unit_price) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING",
        [targetOrgId, r.order_id, r.product_id, r.quantity, r.unit_price]
      );
    }

    await client.query("COMMIT");
    console.log(`Seeded ${orders.length} orders into org_id=${targetOrgId}`);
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
