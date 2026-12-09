# Step 06 Notes: Hyperdrive, Least-Privilege Role & Row-Level Security

## Hyperdrive & Pooling
- **Why Hyperdrive:** Cloudflare Workers are stateless and short-lived; opening a new direct Postgres connection per tool call exhausts Neon connections under load. Hyperdrive pools connections and keeps them warm.
- **Query caching OFF:** Hyperdrive's query cache does not see `set_config('app.tenant_id', ...)`, so caching must be disabled to prevent one company from receiving another company's cached rows.

## Least-Privilege Role (`mcp_connector`)
- Created in [004_least_privilege_role.sql](db/migrations/004_least_privilege_role.sql) with `NOBYPASSRLS` (never in the Neon console, which grants `BYPASSRLS`).
- Can `SELECT, INSERT, UPDATE, DELETE` on business tables, but cannot alter schema or `TRUNCATE`.

## Row-Level Security & Closing Gaps (19.8 – 19.10)
- `ENABLE` + `FORCE ROW LEVEL SECURITY` on all 5 business tables (`categories`, `customers`, `products`, `orders`, `order_items`).
- Every tool runs inside `forTenant(env, authCtx, fn)` which opens a transaction and calls `set_config('app.tenant_id', $1, true)` (transaction-local, failing closed when unset).
- **Bug detection:**
  - A missing `WITH CHECK` or a query outside `forTenant` is caught by the **data matrix test** (`test/rls-matrix.test.ts`).
  - A query missing `WHERE org_id = $1` is *still* hidden by RLS at runtime, so it is caught by the **query-level check** in `test/rls-matrix.test.ts`.
