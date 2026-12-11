# Step 17: Testing, Evals and Observability

**Deployed MCP Server URL:** `https://learn-mcp-step-17.raohamza6767.workers.dev/mcp`  
**Auth Database:** Cloudflare D1 (`learn-mcp-step-13-auth`, Better Auth + Organizations, shared across steps)  
**Business Database:** Neon Postgres (`step-15` database on general branch, reused Hyperdrive `HYPERDRIVE`, query caching OFF)  
**Observability:** Cloudflare Workers Logs & Traces (`"observability": { "enabled": true }`)  
**Per-Company Settings Store:** Cloudflare Workers KV (`SETTINGS`)

---

## 1. Executive Summary
Step 17 adds **automated architecture enforcement, a 30-prompt tool-selection eval set, and structured observability** to the Stockroom MCP server. `ARCHITECTURE.md` defines strict module boundaries enforced by `npm run check:arch`, `evals/tools.json` maps 30 realistic sales prompts to expected tools and widgets, and `OBSERVABILITY.md` + `src/db/logger.ts` provide structured JSON logging without leaking secrets or PII.

---

## 2. Architecture Boundaries (`ARCHITECTURE.md`, `scripts/check-architecture.mjs`)
- **Rule 1 (Single DB Module):** Only `src/db/db.ts` may import `pg` or open Postgres transactions (`forTenant`). Tools, workers, and widgets never import `pg` directly.
- **Rule 2 (Tenant-Scoped Naming):** KV keys are built only via `tenantKey` (`src/auth/tenant.ts`) and Durable Object names only via `tenantObjectName` (`src/workers/user-state.ts`).
- **Rule 3 (No Caller-Supplied Tenant IDs):** No tool `inputSchema` may accept `orgId` or `org_id`.
- **Verification:** `npm run check:arch` caught a `pg` type import in `src/tools/event-tools.ts`, which was replaced with `DbClient` from `src/db/db.ts`—now passing with `0 boundary violations`.

---

## 3. Observability & Evals (`src/db/logger.ts`, `OBSERVABILITY.md`, `evals/tools.json`)
- **Structured Logging:** `logToolCall` emits `{ ts, kind: "mcp_tool_call", tool, orgId, userId, durationMs, outcome, errorType? }`.
- **Workers Logs & Traces:** Enabled in `wrangler.jsonc` (`"observability": { "enabled": true }`) and verified in Cloudflare Dashboard → `learn-mcp-step-17` → Logs/Metrics.
- **30-Prompt Eval Set (`evals/tools.json`):** Covers all core tools and widgets (`list_orders`, `get_sales_summary`, `show_order_form`, `generate_sales_report`, `search_sales_policy`, `bulk_import_orders`, `add_to_draft`, `list_recent_events`).

---

## 4. Real-World Scenarios & Client Verification

### Scenario A: Architecture Check & Live Observability (Company A & Company B)
- **`npm run check:arch`:** Passed with `0 boundary violations`.
- **Client Evals:** Tested representative prompts from `evals/tools.json` in Claude and ChatGPT and verified live request logs/metrics in Cloudflare Dashboard.
