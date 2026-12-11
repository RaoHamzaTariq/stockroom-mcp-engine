/**
 * Architecture boundary checker for step-17-testing-and-observability.
 * Note: Static regex checks cannot catch dynamic/eval imports or runtime aliasing.
 */
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const srcDir = path.join(root, "src");

if (!fs.existsSync(srcDir)) {
  console.error("FAIL: src/ directory is missing.");
  process.exit(1);
}

const failures = [];

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.name.endsWith(".ts")) checkFile(full);
  }
}

function checkFile(filePath) {
  const rel = path.relative(root, filePath).replace(/\\/g, "/");
  const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);

  lines.forEach((line, idx) => {
    const lineNo = idx + 1;
    // Rule 1: Only src/db/db.ts may import pg
    if (rel !== "src/db/db.ts" && /from\s+["']pg["']/.test(line)) {
      failures.push(`Rule 1 (no direct pg import): ${rel}:${lineNo}`);
    }
    // Rule 2: No tool inputSchema may accept orgId or org_id
    if (rel.startsWith("src/tools/") && /\b(orgId|org_id)\s*:\s*z\./.test(line)) {
      failures.push(`Rule 3 (no orgId in tool inputSchema): ${rel}:${lineNo}`);
    }
  });
}

walk(srcDir);

if (failures.length > 0) {
  console.error("Architecture check FAILED:\n" + failures.map((f) => `  - ${f}`).join("\n"));
  process.exit(1);
}

console.log("Architecture check PASSED (0 boundary violations).");
