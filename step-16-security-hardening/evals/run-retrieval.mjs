import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIMS = 1024;
const THRESHOLD = 0.18;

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

async function run() {
  const cases = JSON.parse(
    fs.readFileSync(path.join(__dirname, "retrieval.json"), "utf8")
  );
  const client = new pg.Client({ connectionString: loadDatabaseUrl() });
  await client.connect();

  let passed = 0;
  try {
    for (const c of cases) {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [c.orgId]);
      const { rows } = await client.query(
        `SELECT doc_id, line_no, (1 - (embedding <=> $2::vector))::NUMERIC(6,4) AS similarity
         FROM public.policy_passages
         WHERE org_id = $1
         ORDER BY embedding <=> $2::vector
         LIMIT 3`,
        [c.orgId, deterministicEmbed(c.question)]
      );
      await client.query("ROLLBACK");

      const topSim = rows.length > 0 ? Number(rows[0].similarity) : 0;
      const abstained = rows.length === 0 || topSim < THRESHOLD;

      if (c.abstain) {
        if (abstained) {
          passed++;
        } else {
          console.error(`FAIL (expected abstain): "${c.question}" got ${rows[0]?.doc_id}:${rows[0]?.line_no} (${topSim})`);
        }
      } else {
        const hit = !abstained && rows.some((r) => r.doc_id === c.expectedDoc && r.line_no === c.expectedLine);
        if (hit) {
          passed++;
        } else {
          console.error(`FAIL (expected ${c.expectedDoc}:${c.expectedLine}): "${c.question}" got`, rows);
        }
      }
    }
    console.log(`Retrieval eval: ${passed}/${cases.length} passed.`);
    if (passed < cases.length) process.exit(1);
  } finally {
    await client.end();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
