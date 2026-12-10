# Step 12: Background Work with Queues

**Deployed MCP Server URL:** `https://learn-mcp-step-12.raohamza6767.workers.dev/mcp`  
**Auth Database:** Cloudflare D1 (`learn-mcp-step-12-auth`, Better Auth + Organizations)  
**Business Database:** Neon Postgres (`step-12` database on general branch) via Cloudflare Hyperdrive (`HYPERDRIVE`, query caching OFF)  
**Queues:** `learn-mcp-step-12-order-imports` + `learn-mcp-step-12-order-imports-dlq`  
**Per-Company Settings Store:** Cloudflare Workers KV (`SETTINGS`)

---

## 1. Executive Summary
Step 12 moves large CSV order imports out of synchronous tool calls into **Cloudflare Queues**. `bulk_import_orders` validates the CSV header and size limit, records an `imports` row in Neon, splits the rows into batches of 50 wrapped in the tenant envelope, and returns an `import_id` immediately. The Worker's `queue()` handler processes batches asynchronously with idempotent writes, per-row failure tracking, retries, and a dead-letter queue (DLQ).

---

## 2. Schema & Idempotency (`db/migrations/008_order_imports.sql`)
- **`public.imports`:** Tracks `(org_id, import_id)` with `user_id`, `status` (`queued`, `processing`, `completed`, `refused`), `total_rows`, `done_rows`, `failed_rows`, and `refusal_reason`.
- **`public.import_failures`:** Tracks `(org_id, import_id, row_no)` with `reason` and `raw_row`.
- **Row-Level Security:** `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY` on both tables, scoped by `current_setting('app.tenant_id', true)`.
- **Idempotent Writes:** Each imported order uses deterministic `order_id = "${importId}-R${rowNo}"` with `ON CONFLICT DO NOTHING`, so at-least-once queue retries never create duplicate orders.

---

## 3. Producer, Consumer & DLQ (`src/import-tools.ts`, `src/queue-consumer.ts`)
- **`bulk_import_orders`:** Enforces the Step 11 rate limit, parses and validates CSV (`customer_id,product_id,quantity[,order_date]`, max 500 rows / 100KB), and enqueues batches of 50 to `ORDER_IMPORTS_QUEUE`.
- **`get_import_status` (`readOnlyHint: true`):** Returns `status`, `total_rows`, `done_rows`, `failed_rows`, `finished`, and up to 20 failure reasons for the caller's import.
- **Main Queue Consumer:** Re-checks D1 membership before processing; refuses unauthorized imports; inserts valid orders via `forTenant`; records invalid rows in `import_failures` without retrying permanent validation errors; retries transient DB/network errors.
- **DLQ Consumer (`learn-mcp-step-12-order-imports-dlq`):** Marks exhausted messages' rows as failed in `import_failures` and updates `imports` so imports always finish cleanly.

---

## 4. Security, Isolation & Looking Ahead
- **Tenant Envelope & D1 Re-Check:** Every queue message carries `{ orgId, tier, userId, importId, rows }`, and the consumer re-verifies D1 membership before writing.
- **Looking Ahead (MCP File Uploads):** Currently CSV text passes through the model's context (capped at 100KB / 500 rows). Once clients support MCP's experimental File Uploads extension, `bulk_import_orders` can issue a pre-signed R2 upload URL under `org:${orgId}:` so large CSVs bypass model context.

---

## 5. Real-World Scenarios & Client Verification

### Scenario A: Mixed Valid & Invalid CSV Import (Company A & Company B)
- **Prompt:** Submitted a 4-row CSV (2 valid orders, 1 missing customer `INVALID-CUST`, 1 invalid quantity `0`) via `bulk_import_orders`.
- **Behaviour:** `get_import_status` reported `done_rows: 2`, `failed_rows: 2` with clear per-row reasons, and `list_orders` displayed the 2 imported orders in **OrdersTable**.
