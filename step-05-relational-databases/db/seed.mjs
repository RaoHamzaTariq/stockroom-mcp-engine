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
    await client.query(
      `INSERT INTO public.categories (org_id, category_id, name)
       SELECT $1, category_id, name FROM public.categories WHERE org_id = 'demo-org'
       ON CONFLICT DO NOTHING`,
      [targetOrgId]
    );
    await client.query(
      `INSERT INTO public.customers (org_id, customer_id, name, email, city)
       SELECT $1, customer_id, name, email, city FROM public.customers WHERE org_id = 'demo-org'
       ON CONFLICT DO NOTHING`,
      [targetOrgId]
    );
    await client.query(
      `INSERT INTO public.products (org_id, product_id, category_id, name, catalog_price)
       SELECT $1, product_id, category_id, name, catalog_price FROM public.products WHERE org_id = 'demo-org'
       ON CONFLICT DO NOTHING`,
      [targetOrgId]
    );
    await client.query(
      `INSERT INTO public.orders (org_id, order_id, customer_id, order_date)
       SELECT $1, order_id, customer_id, order_date FROM public.orders WHERE org_id = 'demo-org'
       ON CONFLICT DO NOTHING`,
      [targetOrgId]
    );
    await client.query(
      `INSERT INTO public.order_items (org_id, order_id, product_id, quantity, unit_price)
       SELECT $1, order_id, product_id, quantity, unit_price FROM public.order_items WHERE org_id = 'demo-org'
       ON CONFLICT DO NOTHING`,
      [targetOrgId]
    );
    await client.query("COMMIT");
    console.log(`Seeded demo data into org_id=${targetOrgId}`);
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
