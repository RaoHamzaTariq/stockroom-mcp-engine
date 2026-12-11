# Architecture Boundaries — Stockroom MCP Server

These boundaries govern all changes in `src/` and are enforced by `npm run check:arch`:

1. **Database Access (`src/db/db.ts` only):**
   - Only `src/db/db.ts` may import `pg` or open Postgres connections/transactions (`forTenant`).
   - `src/tools/*`, `src/workers/*`, and `widgets/*` must NEVER import `pg` directly.

2. **Tenant & Durable Object Naming (`src/auth/tenant.ts`, `src/workers/user-state.ts`):**
   - KV keys are built only via `tenantKey` in `src/auth/tenant.ts`.
   - Durable Object names are built only via `tenantObjectName` in `src/workers/user-state.ts`.

3. **No Tenant IDs in Tool Inputs (`src/tools/*`):**
   - No tool `inputSchema` may accept `orgId` or `org_id` from the caller; tenant identity always comes from `resolveTenantContext`.
