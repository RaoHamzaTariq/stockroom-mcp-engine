import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIMS = 1024;

function deterministicEmbed(text) {
  const vec = new Array(DIMS).fill(0);
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  for (const token of tokens) {
    let hash = 2166136261;
    for (let i = 0; i < token.length; i++) {
      hash ^= token.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    vec[Math.abs(hash) % DIMS] += 1;
  }
  const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0)) || 1;
  return `[${vec.map((v) => v / norm).join(",")}]`;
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

const TENANT_POLICIES = [
  {
    orgId: "personal-blA0bMiSDqmaMzYQt60a6Tx8Fn6f4iMZ",
    docs: [
      {
        docId: "discounts.md",
        title: "Sales Discount Policy",
        lines: [
          "New customers may receive up to a 10% discount on their first order.",
          "Orders over $5,000 qualify for an additional 5% volume discount.",
          "Discounts above 15% require written approval from the Sales Director.",
        ],
      },
      {
        docId: "returns.md",
        title: "Returns & Refunds Policy",
        lines: [
          "Unopened items may be returned within 30 days of delivery for a full refund.",
          "Opened items incur a 15% restocking fee unless defective on arrival.",
        ],
      },
      {
        docId: "credit.md",
        title: "Credit & Payment Terms",
        lines: [
          "Standard payment terms are Net 30 for verified business accounts.",
        ],
      },
    ],
  },
  {
    orgId: "personal-yPZY7UUowVBGO34bfYxwbRn8vhlOmqGw",
    docs: [
      {
        docId: "discounts.md",
        title: "Sales Discount Policy",
        lines: [
          "New customers may receive up to a 20% discount on their first order.",
          "Orders over $10,000 qualify for an additional 8% volume discount.",
        ],
      },
      {
        docId: "returns.md",
        title: "Returns & Refunds Policy",
        lines: [
          "All items may be returned within 14 days of delivery with original packaging.",
        ],
      },
    ],
  },
];

async function run() {
  const client = new pg.Client({ connectionString: loadDatabaseUrl() });
  await client.connect();
  try {
    await client.query("BEGIN");
    for (const tenant of TENANT_POLICIES) {
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenant.orgId]);
      for (const doc of tenant.docs) {
        await client.query(
          `INSERT INTO public.policy_documents (org_id, doc_id, title)
           VALUES ($1, $2, $3)
           ON CONFLICT (org_id, doc_id) DO UPDATE SET title = EXCLUDED.title, updated_at = NOW()`,
          [tenant.orgId, doc.docId, doc.title]
        );
        await client.query(
          "DELETE FROM public.policy_passages WHERE org_id = $1 AND doc_id = $2",
          [tenant.orgId, doc.docId]
        );
        for (let i = 0; i < doc.lines.length; i++) {
          const text = doc.lines[i];
          await client.query(
            `INSERT INTO public.policy_passages (org_id, doc_id, line_no, text, embedding)
             VALUES ($1, $2, $3, $4, $5::vector)`,
            [tenant.orgId, doc.docId, i + 1, text, deterministicEmbed(text)]
          );
        }
      }
    }
    await client.query("COMMIT");
    console.log("Seeded & embedded policies for 2 tenants.");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    await client.end();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
