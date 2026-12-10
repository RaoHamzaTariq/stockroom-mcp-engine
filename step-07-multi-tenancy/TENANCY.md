# Tenancy Decision Record (`TENANCY.md`)

## 1. Isolation Models Compared

| Dimension | Shared Schema + RLS (Pool) | Schema per Tenant (Bridge) | Database / Project per Tenant (Silo) |
|---|---|---|---|
| **Isolation** | Logical (`org_id` + `FORCE RLS` + `forTenant`) | Logical (separate Postgres schemas) | Physical (separate Postgres database / Neon project) |
| **Cost** | Lowest (one shared database & Hyperdrive) | Low–Medium (one DB, many schemas) | Highest (dedicated DB + Hyperdrive per enterprise tenant) |
| **Migrations** | Run once on shared DB | Must loop over every tenant schema | Run per database (shared + each dedicated DB) |
| **Noisy Neighbours** | Shared compute/IOPS; mitigated via per-tenant rate limits | Shared compute/IOPS | Isolated compute/IOPS |
| **Backups & Compliance** | Point-in-time recovery for whole DB | Schema-level dump/restore | Per-tenant backup, restore, and regional residency |

## 2. Decision: Hybrid Model
- **Default (`shared` tier):** Shared schema in Neon Postgres with `ENABLE` + `FORCE ROW LEVEL SECURITY`, `NOBYPASSRLS` connector role, and `set_config('app.tenant_id', $1, true)` per transaction.
- **Enterprise (`enterprise` tier):** Dedicated Neon database reached through its own Hyperdrive config (`HYPERDRIVE_ENTERPRISE`), running the exact same migrations and tool code behind the tenant router.

## 3. Where Tenant Context Is Enforced
1. **Auth & Membership (`src/tenant.ts`):** Resolved once per request from the verified Bearer token, re-checking D1 `member` table on every request.
2. **Postgres (`src/db.ts`):** Tenant router selects `HYPERDRIVE` (`shared`) or `HYPERDRIVE_ENTERPRISE` (`enterprise`), and wraps every query in `forTenant`.
3. **Workers KV (`SETTINGS`):** All keys prefixed with `tenantKey(ctx, ...)` (`org:<orgId>:...`).
4. **Future Primitives:** `tenantObjectName(ctx)` for Durable Objects and `TenantEnvelope` (`{ orgId, userId, requestId }`) for queues, Workflows, and events.
