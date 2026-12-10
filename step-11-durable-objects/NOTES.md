# Step 11: Per-User State with Durable Objects

**Deployed MCP Server URL:** `https://learn-mcp-step-11.raohamza6767.workers.dev/mcp`  
**Auth Database:** Cloudflare D1 (`learn-mcp-step-11-auth`, Better Auth + Organizations)  
**Business Database:** Neon Postgres (`step-11` database on general branch) via Cloudflare Hyperdrive (`HYPERDRIVE`, query caching OFF)  
**Per-User State:** Cloudflare Durable Objects (`USER_STATE` → `UserState`)  
**Per-Company Settings Store:** Cloudflare Workers KV (`SETTINGS`)

---

## 1. Executive Summary
Step 11 adds **strongly consistent, per-user state** to the Stockroom MCP server using **Cloudflare Durable Objects** (`UserState`).

- **Why not Workers KV?** KV is eventually consistent—two parallel write calls could both read a stale counter and slip past a rate limit.
- **Why not Neon Postgres?** Short-lived drafts and per-minute call counters would add unnecessary database load and locking overhead.
- **Why Durable Objects?** Every request for a given `org:<orgId>:user:<userId>` key routes to the exact same single-threaded `UserState` instance, giving atomic reads/writes and built-in `alarm()` scheduling while keeping `/mcp` (`createMcpHandler`) completely stateless.

---

## 2. `UserState` Durable Object (`src/user-state.ts`, `wrangler.jsonc`)
- **Binding & Migration:** Bound as `USER_STATE` (`class_name: "UserState"`) with a `v1` `new_sqlite_classes` migration in `wrangler.jsonc`, and exported from `src/index.ts`.
- **Tenant-Scoped Naming (`tenantObjectName`):**
  - `org:${orgId}:user:${userId}`
  - Derived strictly from verified `tenant.orgId` and `authCtx.userId` (never from tool input).
- **Storage Keys:**
  - `draft_order`: `{ customer_id, order_date?, items: [{ product_id, quantity }], updated_at }`
  - `rate_limit_timestamps`: `number[]` of write-tool call timestamps within the last 60 seconds.
- **Sliding-Window Rate Limit (`checkRateLimit`):**
  - Filters `rate_limit_timestamps` to `now - ts < 60_000`.
  - If `recent.length >= 20`, computes `retryAfterSeconds = Math.ceil((60_000 - (now - recent[0])) / 1000)` and returns `{ allowed: false, remaining: 0, retryAfterSeconds }`.
  - Otherwise appends `now`, persists `recent`, and returns `{ allowed: true, remaining: 20 - recent.length, retryAfterSeconds: 0 }`.
- **24-Hour Alarm Cleanup (`alarm()`):**
  - `addToDraft` schedules `ctx.storage.setAlarm(Date.now() + 24 * 60 * 60 * 1000)`.
  - When `alarm()` fires, it checks `Date.now() - draft.updated_at >= 24h`; if expired, it deletes `draft_order`, otherwise it reschedules for the remaining time.

---

## 3. Draft Order Tools (`src/draft-tools.ts`)
- **`add_to_draft`:** Enforces `enforceWriteRateLimit`, adds or increments `{ product_id, quantity }` in `UserState`, resets the 24-hour alarm, and returns the updated draft.
- **`view_draft` (`readOnlyHint: true`):** Reads `draft_order` from `UserState` without consuming a rate-limit token.
- **`clear_draft` (`destructiveHint: true`):** Enforces `enforceWriteRateLimit` and deletes both `draft_order` and its alarm.
- **`submit_draft`:**
  1. Enforces `enforceWriteRateLimit`.
  2. Reads `draft_order` and validates `customer_id` and `items.length > 0`.
  3. Runs a `forTenant(env, tenant, ...)` transaction in Neon Postgres: verifies `customer_id`, inserts into `public.orders`, looks up each `product_id`'s `catalog_price`, and inserts `public.order_items`.
  4. Calls `stub.clearDraft()` **only after** the Neon transaction succeeds.

---

## 4. Security, Isolation & Edge Cases
- **Cross-Tenant & Cross-User Isolation (`test/user-state.test.ts`):** Verified that `tenantObjectName("org_a", "user_123")` and `tenantObjectName("org_b", "user_123")` map to distinct Durable Object instances.
- **Recoverable Rate-Limit Errors:** Exceeding 20 write calls/minute returns `isError: true` with the exact `retryAfterSeconds` so the model knows when to retry.

---

## 5. Real-World Scenarios & Client Verification

### Scenario A: Multi-Turn Draft Order (Company A — ChatGPT)
- Built a draft order over multiple messages (`add_to_draft` → `add_to_draft` → `view_draft` → `submit_draft`) and verified the submitted order appeared in Neon and **OrdersTable**.

### Scenario B: Cross-User Isolation & Rate Limit (Company B — Claude)
- Verified `view_draft` in Company B did not see Company A's in-progress draft.
- Triggered the per-user rate limit with rapid consecutive write calls and verified the recoverable retry-after error message.
