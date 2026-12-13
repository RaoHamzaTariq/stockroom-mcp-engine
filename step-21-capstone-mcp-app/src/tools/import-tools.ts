import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { AuthContext } from "../auth/auth";
import { forTenant } from "../db/db";
import { enforceWriteRateLimit } from "../workers/user-state";
import type { TenantContext } from "../auth/tenant";
import { guardUsage } from "./guard";

export interface ParsedCsvRow {
  rowNo: number;
  rawRow: string;
  sku: string;
  warehouse: string;
  change: string;
  reason: string;
}

/** One queue message: a bounded slice of rows for a single company. */
export interface StockImportBatchMessage {
  orgId: string;
  userId: string;
  importId: string;
  rows: ParsedCsvRow[];
}

const MAX_CSV_BYTES = 100_000;
const MAX_CSV_ROWS = 500;
const BATCH_SIZE = 50;

/**
 * Parses a stock-count CSV: header `sku,warehouse,change,reason`.
 * Rows are kept as raw strings here; the queue consumer validates each one
 * and reports failures per row, so one bad row never blocks the batch.
 *
 * @param csvText - The uploaded CSV document.
 * @returns Parsed rows with 1-based `rowNo` and the untouched `rawRow`.
 * @throws {Error} When over the byte/row limit, missing the header, or
 *         shorter than header + one data row.
 */
export function parseStockCsv(csvText: string): ParsedCsvRow[] {
  if (csvText.length > MAX_CSV_BYTES) {
    throw new Error(`CSV exceeds ${MAX_CSV_BYTES} byte limit.`);
  }

  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 2) {
    throw new Error("CSV must include a header row and at least one data row.");
  }

  const header = lines[0].split(",").map((h) => h.trim().toLowerCase());
  const skuIdx = header.indexOf("sku");
  const whIdx = header.indexOf("warehouse");
  const changeIdx = header.indexOf("change");
  const reasonIdx = header.indexOf("reason");

  if (skuIdx === -1 || whIdx === -1 || changeIdx === -1 || reasonIdx === -1) {
    throw new Error("CSV header must include sku, warehouse, change, and reason.");
  }

  const dataLines = lines.slice(1);
  if (dataLines.length > MAX_CSV_ROWS) {
    throw new Error(`CSV exceeds maximum of ${MAX_CSV_ROWS} rows per import.`);
  }

  return dataLines.map((rawRow, i) => {
    const cols = rawRow.split(",").map((c) => c.trim());
    return {
      rowNo: i + 1,
      rawRow,
      sku: cols[skuIdx] ?? "",
      warehouse: cols[whIdx] ?? "",
      change: cols[changeIdx] ?? "",
      reason: cols[reasonIdx] ?? "",
    };
  });
}

/**
 * Registers the background-import tools:
 *   - `start_import`      queues a stock count (rate-limited write) and
 *                         returns an import_id immediately;
 *   - `get_import_status` reads job progress and the first failures for the
 *                         caller's company only.
 *
 * Long work never runs inside a tool call — the queue consumer does it, so
 * the model gets an answer in milliseconds and can check back.
 *
 * @param server - The MCP server to register on.
 * @param env - Worker bindings (queue, D1, Hyperdrive).
 * @param authCtx - Verified caller identity (who to attribute the job to).
 * @param tenant - Verified company scope for every query.
 */
export function registerImportTools(
  server: McpServer,
  env: Env,
  authCtx: AuthContext,
  tenant: TenantContext
) {
  server.registerTool(
    "start_import",
    {
      description:
        "Import a stock count in the background from CSV text (header: sku,warehouse,change,reason; max 500 rows). Returns an import_id immediately; check progress with get_import_status. Failed rows are reported individually.",
      inputSchema: {
        csv: z.string().min(1).max(MAX_CSV_BYTES),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ csv }) => {
      const blocked = await guardUsage(env, tenant);
      if (blocked) return blocked;

      const limited = await enforceWriteRateLimit(
        env,
        tenant.orgId,
        authCtx.userId
      );
      if (limited) return limited;

      let rows: ParsedCsvRow[];
      try {
        rows = parseStockCsv(csv);
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: err instanceof Error ? err.message : "Invalid CSV.",
            },
          ],
        };
      }

      const importId = crypto.randomUUID();

      await forTenant(env, tenant, async (client) => {
        await client.query(
          `INSERT INTO import_jobs (org_id, id, kind, status, total_rows, created_by)
           VALUES ($1, $2, 'stock_count', 'queued', $3, $4)`,
          [tenant.orgId, importId, rows.length, authCtx.userId]
        );
      });

      for (let i = 0; i < rows.length; i += BATCH_SIZE) {
        const message: StockImportBatchMessage = {
          orgId: tenant.orgId,
          userId: authCtx.userId,
          importId,
          rows: rows.slice(i, i + BATCH_SIZE),
        };
        await env.ORDER_IMPORTS_QUEUE.send(message);
      }

      return {
        content: [
          {
            type: "text",
            text: `Queued import ${importId} (${rows.length} row(s) in ${Math.ceil(rows.length / BATCH_SIZE)} batch(es)). Use get_import_status to check progress.`,
          },
        ],
        structuredContent: {
          import_id: importId,
          status: "queued",
          total_rows: rows.length,
        },
      };
    }
  );

  server.registerTool(
    "get_import_status",
    {
      description:
        "Check the status of a background stock import for your company: rows done, rows failed, and the first failure reasons with their raw rows.",
      inputSchema: {
        import_id: z.string().uuid(),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ import_id }) => {
      const blocked = await guardUsage(env, tenant);
      if (blocked) return blocked;

      const result = await forTenant(env, tenant, async (client) => {
        const jobRes = await client.query<{
          id: string;
          kind: string;
          status: string;
          total_rows: number;
          done_rows: number;
          failed_rows: number;
          refusal_reason: string | null;
        }>(
          `SELECT id, kind, status, total_rows, done_rows, failed_rows, refusal_reason
           FROM import_jobs
           WHERE org_id = $1 AND id = $2`,
          [tenant.orgId, import_id]
        );
        if (jobRes.rowCount === 0) return null;

        const job = jobRes.rows[0];
        const errRes = await client.query<{
          row_number: number;
          message: string;
          raw_row: string | null;
        }>(
          `SELECT row_number, message, raw_row
           FROM import_errors
           WHERE org_id = $1 AND job_id = $2
           ORDER BY row_number ASC
           LIMIT 20`,
          [tenant.orgId, import_id]
        );

        return {
          import_id: job.id,
          kind: job.kind,
          status: job.status,
          total_rows: job.total_rows,
          done_rows: job.done_rows,
          failed_rows: job.failed_rows,
          refusal_reason: job.refusal_reason,
          finished: job.status === "done" || job.status === "failed",
          failures: errRes.rows,
        };
      });

      if (!result) {
        return {
          isError: true,
          content: [{ type: "text", text: `Import ${import_id} not found.` }],
        };
      }

      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        structuredContent: result,
      };
    }
  );
}
