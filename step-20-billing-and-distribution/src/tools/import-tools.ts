import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { AuthContext } from "../auth/auth";
import { forTenant } from "../db/db";
import { enforceWriteRateLimit } from "./draft-tools";
import type { TenantContext } from "../auth/tenant";

export interface ParsedCsvRow {
  rowNo: number;
  rawRow: string;
  customer_id: string;
  product_id: string;
  quantity: string;
  order_date?: string;
}

export interface OrderImportBatchMessage {
  orgId: string;
  tier: TenantContext["tier"];
  userId: string;
  importId: string;
  rows: ParsedCsvRow[];
}

const MAX_CSV_BYTES = 100_000;
const MAX_CSV_ROWS = 500;
const BATCH_SIZE = 50;

export function parseOrderCsv(csvText: string): ParsedCsvRow[] {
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
  const custIdx = header.indexOf("customer_id");
  const prodIdx = header.indexOf("product_id");
  const qtyIdx = header.indexOf("quantity");
  const dateIdx = header.indexOf("order_date");

  if (custIdx === -1 || prodIdx === -1 || qtyIdx === -1) {
    throw new Error(
      "CSV header must include customer_id, product_id, and quantity."
    );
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
      customer_id: cols[custIdx] ?? "",
      product_id: cols[prodIdx] ?? "",
      quantity: cols[qtyIdx] ?? "",
      order_date: dateIdx >= 0 && cols[dateIdx] ? cols[dateIdx] : undefined,
    };
  });
}

export function registerImportTools(
  server: McpServer,
  env: Env,
  authCtx: AuthContext,
  tenant: TenantContext
) {
  server.registerTool(
    "bulk_import_orders",
    {
      description:
        "Import orders in the background from CSV text (header: customer_id,product_id,quantity[,order_date]; max 500 rows). Returns an import_id immediately; check progress with get_import_status.",
      inputSchema: {
        csv: z.string().min(1).max(MAX_CSV_BYTES),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async ({ csv }) => {
      const limited = await enforceWriteRateLimit(
        env,
        tenant.orgId,
        authCtx.userId
      );
      if (limited) return limited;

      let rows: ParsedCsvRow[];
      try {
        rows = parseOrderCsv(csv);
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

      const importId = `IMP-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

      await forTenant(env, tenant, async (client) => {
        await client.query(
          `INSERT INTO public.imports (org_id, import_id, user_id, status, total_rows)
           VALUES ($1, $2, $3, 'queued', $4)`,
          [tenant.orgId, importId, authCtx.userId, rows.length]
        );
      });

      for (let i = 0; i < rows.length; i += BATCH_SIZE) {
        const batch = rows.slice(i, i + BATCH_SIZE);
        const message: OrderImportBatchMessage = {
          orgId: tenant.orgId,
          tier: tenant.tier,
          userId: authCtx.userId,
          importId,
          rows: batch,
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
        "Check the status of a background order import (rows done, rows failed, and failure reasons) for your company.",
      inputSchema: {
        import_id: z.string().min(1),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ import_id }) => {
      const result = await forTenant(env, tenant, async (client) => {
        const impRes = await client.query<{
          import_id: string;
          status: string;
          total_rows: number;
          done_rows: number;
          failed_rows: number;
          refusal_reason: string | null;
        }>(
          `SELECT import_id, status, total_rows, done_rows, failed_rows, refusal_reason
           FROM public.imports
           WHERE org_id = $1 AND import_id = $2 AND user_id = $3`,
          [tenant.orgId, import_id, authCtx.userId]
        );

        if (impRes.rowCount === 0) {
          return null;
        }

        const imp = impRes.rows[0];
        const failRes = await client.query<{ row_no: number; reason: string }>(
          `SELECT row_no, reason
           FROM public.import_failures
           WHERE org_id = $1 AND import_id = $2
           ORDER BY row_no ASC
           LIMIT 20`,
          [tenant.orgId, import_id]
        );

        return {
          ...imp,
          finished:
            imp.status === "completed" ||
            imp.status === "refused" ||
            imp.done_rows + imp.failed_rows >= imp.total_rows,
          failures: failRes.rows,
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
