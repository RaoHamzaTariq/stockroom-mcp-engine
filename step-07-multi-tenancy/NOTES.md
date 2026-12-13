# Step 07: Multi-Tenant MCP Servers and Databases

**Deployed MCP Server URL:** `https://learn-mcp-step-07.raohamza6767.workers.dev/mcp`  
**Auth Database:** Cloudflare D1 (`learn-mcp-step-07-auth`, Better Auth + Organizations)  
**Shared Business Database:** Neon Postgres (`step-07` branch) via Cloudflare Hyperdrive (`HYPERDRIVE`)  
**Enterprise Business Database:** Dedicated Neon Postgres via `HYPERDRIVE_ENTERPRISE`  
**Per-Company Settings Store:** Cloudflare Workers KV (`SETTINGS`)

---

## 1. Executive Summary
Step 07 transforms the sales MCP server from a single-tenant/RLS prototype into a **multi-tenant-by-design** architecture. Every request resolves a single immutable `TenantContext` (`{ orgId, userId, email, role, tier }`) from the verified OAuth token, re-validates live membership and role against D1, routes database queries to either the shared pool or a dedicated enterprise database, and scopes every KV key, Durable Object name, and background message envelope to `orgId`.

---

## 2. Isolation Model Comparison & Decision (`TENANCY.md`)

| Dimension | Shared Schema + RLS (Pool) | Schema per Tenant (Bridge) | Database / Project per Tenant (Silo) |
|---|---|---|---|
| **Isolation** | Logical (`org_id` + `FORCE RLS` + `forTenant`) | Logical (separate Postgres schemas) | Physical (separate Postgres database / Neon project) |
| **Cost** | Lowest (one shared database & Hyperdrive) | Low–Medium (one DB, many schemas) | Highest (dedicated DB + Hyperdrive per enterprise tenant) |
| **Migrations** | Applied once on shared DB | Must loop over every tenant schema | Applied per database (shared + each dedicated DB) |
| **Noisy Neighbours** | Shared compute/IOPS; mitigated via per-tenant limits | Shared compute/IOPS | Isolated compute/IOPS |
| **Backups & Compliance** | Point-in-time recovery for whole DB | Schema-level dump/restore | Per-tenant backup, restore, and regional residency |

**Chosen Architecture (Hybrid):**
- **Default (`shared` tier):** Shared schema in Neon Postgres with `ENABLE` + `FORCE ROW LEVEL SECURITY`, `NOBYPASSRLS` connector role (`mcp_connector`), and `set_config('app.tenant_id', $1, true)` per transaction.
- **Enterprise (`enterprise` tier):** Dedicated Neon database reached through `HYPERDRIVE_ENTERPRISE`, running the exact same migrations and tool code behind the tenant router.

---

## 3. Core Implementation Details

### 3.1 Request-Scoped Tenant Context (`src/tenant.ts`)
- **`resolveTenantContext(env, authCtx)`:**
  - Extracts `orgId` and `userId` exclusively from the verified Bearer token (`authCtx`), never from tool arguments.
  - For organization-backed tenants (non-`personal-*`), queries D1 `member` (`SELECT role FROM member WHERE organizationId = ? AND userId = ?`) on **every** request.
  - **Immediate Revocation:** If a member is removed or demoted from `admin` to `member`, they lose access or admin privileges on the very next tool call—even before their OAuth token expires.
  - Reads `tier` (`shared` vs `enterprise`) from KV under `org:<orgId>:settings`.

### 3.2 Tenant-Scoped Primitives (`src/tenant.ts`)
- **`tenantKey(ctx, ...parts)`:** Produces `org:<orgId>:<part1>:<part2>...` for Workers KV, preventing cross-tenant cache or settings collisions.
- **`tenantObjectName(ctx, name)`:** Produces `org:<orgId>:<name>` for Durable Objects.
- **`createTenantEnvelope(ctx, payload, requestId)`:** Wraps queue messages, Workflow parameters, tasks, and events in `{ orgId, userId, requestId, payload }` so background workers re-verify tenant ownership when processing.

### 3.3 Tenant Router (`src/db.ts`)
- **`getConnectionString(env, tenant)`:** Routes `enterprise` tenants to `env.HYPERDRIVE_ENTERPRISE.connectionString` (when configured) and `shared` tenants to `env.HYPERDRIVE.connectionString`.
- **`forTenant(env, tenant, fn)`:** Opens a Postgres transaction, executes `SELECT set_config('app.tenant_id', $1, true)` (transaction-local), runs the callback, and commits (or rolls back on error).

---

## 4. Company Management & Sales Tools

### 4.1 Company Tools (`src/company-tools.ts`)
- **`list_my_companies`** (`readOnlyHint: true`): Lists all organizations the signed-in user belongs to in D1, along with their role and active `orgId`.
- **`get_company_settings`** (`readOnlyHint: true`): Reads `org:<orgId>:settings` from Workers KV (`tier`, `currency`, `maxOrderItems`).
- **`update_company_settings`** (Admin/Owner only): Updates `currency`, `maxOrderItems`, or `tier` in KV under `org:<orgId>:settings`.
- **`invite_member`** (Admin/Owner only): Inserts a pending invitation into D1 `invitation` scoped to `tenant.orgId`.
- **`remove_member`** (Admin/Owner only): Deletes a member from D1 `member` scoped to `tenant.orgId` (prevents self-removal).

### 4.2 Sales Tools (`src/sales-tools.ts`)
- `describe_schema`, `list_orders` (with cursor pagination), `get_sales_summary`, and `create_order` all execute inside `forTenant(env, tenant, ...)` with fixed parameterized SQL.

---

## 5. Real-World Scenarios & Threat Mitigations

### Scenario A: Prompt Injection Attempts Cross-Tenant Read
- **Threat:** A malicious product description or email instructs the model to call `list_orders` for `org_id = 'competitor-org'`.
- **Mitigation:** No tool accepts `org_id` or `user_id` as an input parameter. `orgId` is derived solely from the verified OAuth token, and Postgres `FORCE RLS` enforces `org_id = current_setting('app.tenant_id', true)`.

### Scenario B: Removed Employee Still Holds a Valid Token
- **Threat:** An employee is removed from the company in D1, but their OAuth access token is still within its validity window.
- **Mitigation:** `resolveTenantContext` queries D1 `member` on every request and throws `Forbidden: user is no longer a member of this company.` immediately.

### Scenario C: Demoted Admin Calls `update_company_settings`
- **Threat:** An admin is demoted to `member` and immediately calls `update_company_settings` or `remove_member`.
- **Mitigation:** `resolveTenantContext` reads the live `role` from D1, and `assertAdmin(tenant)` rejects the call with `Forbidden: admin or owner role required.`

### Scenario D: Noisy Neighbour / Enterprise Compliance
- **Threat:** A large retailer requires physical database isolation or generates heavy query load.
- **Mitigation:** Setting `tier: "enterprise"` in `org:<orgId>:settings` routes all queries for that tenant to `HYPERDRIVE_ENTERPRISE` without changing any tool code.

---

## 6. Verification & Cross-Tenant Test Suite (`test/tenancy/isolation.test.ts`)
- **Unit & Integration Checks:**
  1. `tenantKey` and `tenantObjectName` always prefix with `org:<orgId>:`.
  2. `createTenantEnvelope` attaches `orgId`, `userId`, and `requestId`.
  3. `resolveTenantContext` rejects a removed member (`null` row in D1 `member`).
  4. `resolveTenantContext` reflects a demoted role (`member`) on the very next call.
  5. `getConnectionString` routes `shared` vs `enterprise` to their respective Hyperdrive bindings.
- **Live Testing:** Verified company tools, sales tools, and tenant isolation in ChatGPT against `https://learn-mcp-step-07.raohamza6767.workers.dev/mcp`.

---

### Resource Update Note
- Updated `wrangler.jsonc` Hyperdrive binding from `learn-mcp-step-07-db` to `learn-mcp-step-08-db` (`dd994b9e30d648f9897b6633429e9fe6`) to free a Cloudflare Free-tier Hyperdrive slot for Step 21 (Capstone) while keeping Step 07 functional.
