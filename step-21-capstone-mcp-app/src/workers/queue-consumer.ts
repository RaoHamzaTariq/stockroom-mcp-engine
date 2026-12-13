import { getMembership } from "../auth/membership";
import { forTenant } from "../db/db";
import { applyMovement, InventoryError } from "../db/inventory";
import type { StockImportBatchMessage, ParsedCsvRow } from "../tools/import-tools";

/**
 * Validates one CSV row before it touches the database.
 * Kept separate from parsing so a bad row fails with a reason the caller can
 * show, instead of aborting the whole batch.
 *
 * @param row - One parsed row (values still raw strings).
 * @returns A human-readable problem, or null when the row is valid.
 */
function rowProblem(row: ParsedCsvRow): string | null {
  if (!row.sku || !row.warehouse) return "sku and warehouse are required.";
  const change = Number(row.change);
  if (!Number.isInteger(change) || change === 0) {
    return "change must be a non-zero whole number.";
  }
  if (Math.abs(change) > 100000) return "change is outside the allowed range.";
  if (row.reason.trim().length < 3) return "reason must be at least 3 characters.";
  return null;
}

/**
 * Writes one failed row to `import_errors`, keeping the original CSV line so
 * the operator can fix and re-send just that row. Idempotent: a retried
 * message never duplicates a failure record.
 *
 * @param client - The tenant-scoped transaction client.
 * @param orgId - Company the job belongs to (RLS key).
 * @param importId - `import_jobs.id` this failure belongs to.
 * @param rowNo - 1-based row number within the uploaded CSV.
 * @param message - Why the row failed (safe to show the caller).
 * @param rawRow - The original CSV line, verbatim.
 */
async function recordFailure(
  client: { query: (q: string, params?: unknown[]) => Promise<{ rowCount: number | null }> },
  orgId: string,
  importId: string,
  rowNo: number,
  message: string,
  rawRow: string
) {
  await client.query(
    `INSERT INTO import_errors (org_id, job_id, row_number, message, raw_row)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (org_id, job_id, row_number) DO NOTHING`,
    [orgId, importId, rowNo, message, rawRow]
  );
}

/**
 * Processes one batch of stock-count rows on the main queue.
 *
 * Order of work per message, deliberately:
 *   1. re-check the sender's membership — background work runs long after the
 *      request that started it, and the user may have been removed since;
 *   2. validate and apply each row in ONE tenant transaction, so RLS is on
 *      for every statement and one bad row cannot half-apply;
 *   3. update the job's counters with the totals already stored (read, then
 *      write) so concurrent batches add up correctly.
 *
 * A thrown error retries the whole batch; row-level problems are recorded
 * and never retry. Movement keys (`importId:rowNo`) make a retried row a
 * no-op instead of a double count.
 *
 * @param batch - The queue batch delivered by Cloudflare Queues.
 * @param env - Worker bindings (D1 for the membership re-check).
 */
async function processMainBatch(
  batch: MessageBatch<StockImportBatchMessage>,
  env: Env & { DB: D1Database }
) {
  for (const msg of batch.messages) {
    const { orgId, userId, importId, rows } = msg.body;

    try {
      const membership = await getMembership(env.DB, userId, orgId);
      if (!membership) {
        await forTenant(env, { orgId, tier: "shared" }, async (client) => {
          await client.query(
            `UPDATE import_jobs
             SET status = 'failed',
                 refusal_reason = 'User is no longer a member of this company.',
                 updated_at = NOW()
             WHERE org_id = $1 AND id = $2`,
            [orgId, importId]
          );
        });
        msg.ack();
        continue;
      }

      let done = 0;
      let failed = 0;

      await forTenant(env, { orgId, tier: "shared" }, async (client) => {
        for (const row of rows) {
          const problem = rowProblem(row);
          if (problem) {
            failed++;
            await recordFailure(client, orgId, importId, row.rowNo, problem, row.rawRow);
            continue;
          }
          await client.query("SAVEPOINT import_row");
          try {
            await applyMovement(client, { orgId, userId }, {
              sku: row.sku,
              warehouse: row.warehouse,
              change: Number(row.change),
              reason: row.reason.trim(),
              key: `${importId}:${row.rowNo}`,
            });
            done++;
          } catch (err) {
            // Undo this row only, so a refused row leaves no movement behind.
            await client.query("ROLLBACK TO SAVEPOINT import_row");
            failed++;
            const message =
              err instanceof InventoryError ? err.message : "Row could not be applied.";
            await recordFailure(client, orgId, importId, row.rowNo, message, row.rawRow);
          }
        }

        // Re-read the counters inside the same transaction: another batch may
        // have landed since this message was queued.
        const job = await client.query<{ total_rows: number; done_rows: number; failed_rows: number }>(
          `SELECT total_rows, done_rows, failed_rows FROM import_jobs WHERE org_id = $1 AND id = $2`,
          [orgId, importId]
        );
        const totals = job.rows[0] ?? { total_rows: rows.length, done_rows: 0, failed_rows: 0 };
        const newDone = totals.done_rows + done;
        const newFailed = totals.failed_rows + failed;
        const status = newDone + newFailed >= totals.total_rows ? "done" : "running";

        await client.query(
          `UPDATE import_jobs
           SET done_rows = $3, failed_rows = $4, status = $5, updated_at = NOW()
           WHERE org_id = $1 AND id = $2`,
          [orgId, importId, newDone, newFailed, status]
        );
      });

      msg.ack();
    } catch (err) {
      // Transient failure (connection, deadlock): let Queues retry the batch.
      console.error("Queue batch error (will retry):", err);
      msg.retry();
    }
  }
}

/**
 * Processes a dead-letter batch: rows that failed after the maximum retries.
 * Nothing is retried here — each row is recorded as failed and the job is
 * marked `failed` so get_import_status can show what never landed.
 *
 * @param batch - The DLQ batch delivered by Cloudflare Queues.
 * @param env - Worker bindings.
 */
async function processDlqBatch(
  batch: MessageBatch<StockImportBatchMessage>,
  env: Env & { DB: D1Database }
) {
  for (const msg of batch.messages) {
    const { orgId, importId, rows } = msg.body;
    try {
      await forTenant(env, { orgId, tier: "shared" }, async (client) => {
        for (const row of rows) {
          await recordFailure(
            client,
            orgId,
            importId,
            row.rowNo,
            "Moved to dead-letter queue after max retries.",
            row.rawRow
          );
        }

        const job = await client.query<{ done_rows: number; failed_rows: number; total_rows: number }>(
          `SELECT done_rows, failed_rows, total_rows FROM import_jobs WHERE org_id = $1 AND id = $2`,
          [orgId, importId]
        );
        const totals = job.rows[0];
        if (totals) {
          const newFailed = totals.failed_rows + rows.length;
          // Every row is now accounted for (done + failed >= total) and some
          // of them came from the DLQ, so the job is finished and failed.
          const finished = totals.done_rows + newFailed >= totals.total_rows;
          await client.query(
            `UPDATE import_jobs
             SET failed_rows = $3,
                 status = CASE WHEN $4::boolean THEN 'failed' ELSE status END,
                 updated_at = NOW()
             WHERE org_id = $1 AND id = $2`,
            [orgId, importId, newFailed, finished]
          );
        }
      });
      msg.ack();
    } catch (err) {
      // DLQ rows are not retried; a failure here is logged and dropped so the
      // queue cannot poison itself.
      console.error("DLQ batch error:", err);
      msg.ack();
    }
  }
}

/**
 * Queue entry point: routes main-queue batches to the importer and
 * dead-letter batches to the DLQ handler (one consumer, two queues).
 *
 * @param batch - The delivered batch (main queue or `-dlq`).
 * @param env - Worker bindings, including D1 for membership re-checks.
 */
export async function handleOrderImportQueue(
  batch: MessageBatch<StockImportBatchMessage>,
  env: Env & { DB: D1Database }
) {
  if (batch.queue.endsWith("-dlq")) {
    await processDlqBatch(batch, env);
  } else {
    await processMainBatch(batch, env);
  }
}
