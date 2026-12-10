# Step 06: Production Data Tools on Neon (Hyperdrive, Writes & RLS)

**Deployed MCP Server URL:** `https://learn-mcp-step-06.raohamza6767.workers.dev/mcp`  
**Auth Database:** Cloudflare D1 (`learn-mcp-step-06-auth`, Better Auth)  
**Business Database:** Neon Postgres (`step-6` branch) via Cloudflare Hyperdrive (`HYPERDRIVE`)

---

## 1. Connection Pooling with Cloudflare Hyperdrive
- **Why Hyperdrive:** Cloudflare Workers are stateless and short-lived; opening a new direct Postgres connection per tool call exhausts Neon connections under concurrent load. Hyperdrive pools connections and keeps them warm.
- **Query Caching OFF:** Hyperdrive query caching is disabled (`--caching-disabled=true`) because the cache does not inspect `set_config('app.tenant_id', ...)`. Caching enabled could serve one company's cached rows to another company.

---

## 2. Least-Privilege Role (`mcp_connector`)
- Created in [004_least_privilege_role.sql](db/migrations/004_least_privilege_role.sql) with `NOBYPASSRLS` (never in the Neon console, which grants `BYPASSRLS` via `neon_superuser`).
- Granted `SELECT, INSERT, UPDATE, DELETE` on `categories`, `customers`, `products`, `orders`, and `order_items`.
- `TRUNCATE` is explicitly revoked from `mcp_connector` and `PUBLIC` (because RLS does not apply to `TRUNCATE`).

---

## 3. Row-Level Security (RLS) & Transaction Isolation
- **Forced RLS:** [005_row_level_security.sql](db/migrations/005_row_level_security.sql) runs `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY` on all 5 business tables so even the table owner cannot bypass policies.
- **Fail-Closed Policy:**
  ```sql
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true))
  ```
  When `app.tenant_id` is unset, `current_setting(..., true)` returns `NULL`, so queries return 0 rows and writes are rejected.
- **`forTenant(env, authCtx, fn)`:** Every tool call runs inside a transaction that calls `set_config('app.tenant_id', $1, true)` (transaction-local) using `authCtx.orgId` from the verified token, preventing pooled-connection tenant leakage.
- **Closing Remaining RLS Gaps (Lesson 19.10):**
  - `org_id` included in every primary/foreign key.
  - Identical `"Customer not found."` / `"Product ... not found."` errors whether a row is missing or belongs to another company.
  - No `SECURITY DEFINER` functions or non-`security_invoker` views exposed.
  - No row data logged in errors.

---

## 4. Production MCP Tools
- **`describe_schema`** (`readOnlyHint: true`): Inspects `information_schema.columns` for the 5 business tables.
- **`list_orders`** (`readOnlyHint: true`): Supports `from_date`, `to_date`, `customer_id`, `product_id`, and cursor pagination (`limit` + `nextCursor`) to fit model context budgets.
- **`get_sales_summary`** (`readOnlyHint: true`): Aggregates revenue and order counts by `month`, `product`, or `customer`.
- **`create_order`** (`readOnlyHint: false`, `destructiveHint: false`): Validates customer/product ownership, inserts into `orders` and `order_items` in a single transaction, and copies `products.catalog_price` into `order_items.unit_price`.

---

## 5. Verification & Data Matrix Tests
- [test/rls-matrix.test.ts](test/rls-matrix.test.ts) verifies:
  1. `mcp_connector` has `rolbypassrls = false`.
  2. Unset `app.tenant_id` fails closed (0 rows).
  3. Cross-tenant reads and writes (`org-b` vs `demo-org`) are blocked by `USING` and `WITH CHECK`.
  4. Every business query in `src/sales-tools.ts` explicitly filters by `org_id = $1` (which runtime RLS alone would otherwise mask).
- **Live Testing:** Verified `list_orders` (cursor pagination), `get_sales_summary`, and `create_order` in ChatGPT against `org_id = personal-773I0trz685eClx3w0tgiMm9jnhpT6Vg`.
