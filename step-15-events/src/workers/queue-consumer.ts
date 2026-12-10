import { forTenant } from "../db/db";
import type { OrderImportBatchMessage } from "../tools/import-tools";

export function importOrderId(importId: string, rowNo: number): string {
  return `${importId}-R${rowNo}`;
}

async function isUserAllowedToImport(
  env: Env & { DB: D1Database },
  orgId: string,
  userId: string
): Promise<boolean> {
  if (orgId === `personal-${userId}`) return true;
  const row = await env.DB.prepare(
    `SELECT role FROM member WHERE organization_id = ? AND user_id = ? LIMIT 1`
  )
    .bind(orgId, userId)
    .first<{ role: string }>();
  return Boolean(row && ["owner", "admin", "member"].includes(row.role));
}

async function processMainBatch(
  batch: MessageBatch<OrderImportBatchMessage>,
  env: Env & { DB: D1Database }
) {
  for (const msg of batch.messages) {
    const { orgId, tier, userId, importId, rows } = msg.body;

    try {
      const allowed = await isUserAllowedToImport(env, orgId, userId);
      if (!allowed) {
        await forTenant(env, { orgId, tier }, async (client) => {
          await client.query(
            `UPDATE public.imports
             SET status = 'refused',
                 refusal_reason = 'User is no longer an authorized member of this company.',
                 updated_at = NOW()
             WHERE org_id = $1 AND import_id = $2`,
            [orgId, importId]
          );
        });
        msg.ack();
        continue;
      }

      let doneCount = 0;
      let failedCount = 0;

      await forTenant(env, { orgId, tier }, async (client) => {
        for (const row of rows) {
          const qty = Number(row.quantity);
          if (!row.customer_id || !row.product_id || !Number.isInteger(qty) || qty <= 0) {
            failedCount++;
            await client.query(
              `INSERT INTO public.import_failures (org_id, import_id, row_no, reason, raw_row)
               VALUES ($1, $2, $3, $4, $5)
               ON CONFLICT (org_id, import_id, row_no) DO NOTHING`,
              [orgId, importId, row.rowNo, "Invalid customer_id, product_id, or quantity.", row.rawRow]
            );
            continue;
          }

          const custRes = await client.query(
            `SELECT customer_id FROM public.customers WHERE org_id = $1 AND customer_id = $2`,
            [orgId, row.customer_id]
          );
          if (custRes.rowCount === 0) {
            failedCount++;
            await client.query(
              `INSERT INTO public.import_failures (org_id, import_id, row_no, reason, raw_row)
               VALUES ($1, $2, $3, $4, $5)
               ON CONFLICT (org_id, import_id, row_no) DO NOTHING`,
              [orgId, importId, row.rowNo, `Customer ${row.customer_id} not found.`, row.rawRow]
            );
            continue;
          }

          const prodRes = await client.query<{ catalog_price: string }>(
            `SELECT catalog_price FROM public.products WHERE org_id = $1 AND product_id = $2`,
            [orgId, row.product_id]
          );
          if (prodRes.rowCount === 0) {
            failedCount++;
            await client.query(
              `INSERT INTO public.import_failures (org_id, import_id, row_no, reason, raw_row)
               VALUES ($1, $2, $3, $4, $5)
               ON CONFLICT (org_id, import_id, row_no) DO NOTHING`,
              [orgId, importId, row.rowNo, `Product ${row.product_id} not found.`, row.rawRow]
            );
            continue;
          }

          const orderId = importOrderId(importId, row.rowNo);
          const effectiveDate = row.order_date ?? new Date().toISOString().slice(0, 10);
          const unitPrice = Number(prodRes.rows[0].catalog_price);

          const insOrder = await client.query(
            `INSERT INTO public.orders (org_id, order_id, customer_id, order_date)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (org_id, order_id) DO NOTHING`,
            [orgId, orderId, row.customer_id, effectiveDate]
          );

          if ((insOrder.rowCount ?? 0) > 0) {
            await client.query(
              `INSERT INTO public.order_items (org_id, order_id, product_id, quantity, unit_price)
               VALUES ($1, $2, $3, $4, $5)
               ON CONFLICT DO NOTHING`,
              [orgId, orderId, row.product_id, qty, unitPrice]
            );
            doneCount++;
          }
        }

        await client.query(
          `UPDATE public.imports
           SET done_rows = done_rows + $3,
               failed_rows = failed_rows + $4,
               status = CASE
                 WHEN done_rows + $3 + failed_rows + $4 >= total_rows THEN 'completed'
                 ELSE 'processing'
               END,
               updated_at = NOW()
           WHERE org_id = $1 AND import_id = $2`,
          [orgId, importId, doneCount, failedCount]
        );
      });

      msg.ack();
    } catch (err) {
      console.error("Queue batch error (will retry):", err);
      msg.retry();
    }
  }
}

async function processDlqBatch(
  batch: MessageBatch<OrderImportBatchMessage>,
  env: Env
) {
  for (const msg of batch.messages) {
    const { orgId, tier, importId, rows } = msg.body;
    try {
      await forTenant(env, { orgId, tier }, async (client) => {
        for (const row of rows) {
          await client.query(
            `INSERT INTO public.import_failures (org_id, import_id, row_no, reason, raw_row)
             VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (org_id, import_id, row_no) DO NOTHING`,
            [orgId, importId, row.rowNo, "Moved to dead-letter queue after max retries.", row.rawRow]
          );
        }
        await client.query(
          `UPDATE public.imports
           SET failed_rows = failed_rows + $3,
               status = CASE
                 WHEN done_rows + failed_rows + $3 >= total_rows THEN 'completed'
                 ELSE status
               END,
               updated_at = NOW()
           WHERE org_id = $1 AND import_id = $2`,
          [orgId, importId, rows.length]
        );
      });
      msg.ack();
    } catch (err) {
      console.error("DLQ batch error:", err);
      msg.ack();
    }
  }
}

export async function handleOrderImportQueue(
  batch: MessageBatch<OrderImportBatchMessage>,
  env: Env & { DB: D1Database }
) {
  if (batch.queue.endsWith("-dlq")) {
    await processDlqBatch(batch, env);
  } else {
    await processMainBatch(batch, env);
  }
}
