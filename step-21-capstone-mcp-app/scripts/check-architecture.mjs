/**
 * Architecture boundary checker for Stockroom Inventory (rules in ARCHITECTURE.md).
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
    else if (/\.tsx?$/.test(entry.name)) checkFile(full);
  }
}

function checkFile(filePath) {
  const rel = path.relative(root, filePath).replace(/\\/g, "/");
  const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);

  lines.forEach((line, idx) => {
    const lineNo = idx + 1;
    // Rule 1: Only src/db/ may import pg
    if (!rel.startsWith("src/db/") && /from\s+["']pg["']/.test(line)) {
      failures.push(`Rule 1 (no direct pg import): ${rel}:${lineNo}`);
    }
    // Rule 2: No tool input may accept a company or user ID
    if (rel.startsWith("src/tools/") && /\b(orgId|org_id|userId|user_id)\s*:\s*z\./.test(line)) {
      failures.push(`Rule 2 (no company or user ID input): ${rel}:${lineNo}`);
    }
    // Rule 3: Widgets never import from src/
    if (rel.startsWith("widgets/") && /from\s+["'][^"']*\/src\//.test(line)) {
      failures.push(`Rule 3 (widget imports src): ${rel}:${lineNo}`);
    }
    // Rule 4: src/db/ never imports tools or workers
    if (rel.startsWith("src/db/") && /from\s+["'][^"']*\/(tools|workers)\//.test(line)) {
      failures.push(`Rule 4 (db imports upward): ${rel}:${lineNo}`);
    }
  });
}

walk(srcDir);

const widgetsDir = path.join(root, "widgets");
if (fs.existsSync(widgetsDir)) walk(widgetsDir);

if (failures.length > 0) {
  console.error("Architecture check FAILED:\n" + failures.map((f) => `  - ${f}`).join("\n"));
  process.exit(1);
}

console.log("Architecture check PASSED (0 boundary violations).");
