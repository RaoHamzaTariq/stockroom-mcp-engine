# Security Threat Model — Stockroom Inventory (capstone)

## 1. Assets Protected
- **Tenant Business Data (Neon Postgres):** products, suppliers, stock levels and movements, purchase orders and lines, document passages, import jobs, domain events and audit rows, all scoped by `org_id`.
- **Auth & Identity (Cloudflare D1):** Better Auth users, sessions, OAuth clients, organization memberships and the active-company choice.
- **Per-User State (Durable Objects):** the in-progress purchase-order draft and the write rate-limit counter (`org:<orgId>:user:<userId>`), plus the per-company billing DO (`org:<orgId>`).
- **Secrets:** `BETTER_AUTH_SECRET`, `DATABASE_URL`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`. Kept in `.dev.vars` / Wrangler secrets, never committed.

## 2. Threat Actors & Entry Points
- **Unauthenticated Internet Callers:** direct HTTP requests to `/mcp`, `/api/auth/*` or the Stripe webhook.
- **Cross-Tenant / Malicious Authenticated Users:** a valid user of Company A attempting to read or modify Company B's stock, orders or documents.
- **Prompt Injection via Untrusted Data:** malicious instructions embedded in CSV imports, product or supplier names, or ingested document text.
- **Abuse / DoS:** rapid write-tool calls or oversized payloads.

## 3. Ranked Risks & Mitigations

| Rank | Risk | Mitigation | Verification |
|---|---|---|---|
| 1 | **Cross-Tenant Data Leakage** | `resolveTenantContext` re-checks D1 membership on every request; `forTenant` sets `app.tenant_id` inside the transaction; `FORCE ROW LEVEL SECURITY` on every Neon table; DO/queue/workflow names and keys start with `org:<orgId>`. | `test/tenancy/isolation.test.ts` |
| 2 | **Token Replay / Wrong Audience** | Better Auth validates token issuer, expiry and the `resource` audience (`${baseURL}/mcp`); unauthenticated `/mcp` returns `401` with `WWW-Authenticate`. | `test/auth.test.ts` |
| 3 | **Prompt Injection in Data / Widgets** | Widgets render values as React text only (no `innerHTML` anywhere); search answers cite document and line or abstain; the skill tells the model that tool output is data, not instructions. | code review of `widgets/`, `test/search.test.ts` |
| 4 | **Unconfirmed Destructive Actions** | `clear_po_draft`, `decide_purchase_order` and `cancel_purchase_order` go through `confirmDestructive`: a `confirm: "CONFIRM"` argument or the elicitation form, else the call is refused. | manual in each client (see `TEST_PLAN.md`) |
| 5 | **Privilege Escalation** | Manager-only tools (`save_product`, `save_warehouse`, `save_supplier`, `decide_purchase_order`, `ingest_document`, `create_checkout_link`) check `tenant.role`; the approval Workflow and the import Queue re-check the current D1 membership and role at the moment they act, never a role captured earlier. | `test/tenancy/isolation.test.ts` |
| 6 | **Forged Stripe Webhooks** | `handleStripeWebhook` verifies the Stripe HMAC signature over the raw body before any state change; invalid signatures return `400`. | `test/billing.test.ts` |
| 7 | **Write Abuse & Lack of Auditability** | `UserState` blocks a user past 20 write tool calls per minute; every consequential write records an `audit_log` and `domain_events` row inside the same tenant-scoped transaction. | `test/user-state.test.ts` (per-user DO isolation), review of `src/workers/user-state.ts` and `src/db/audit.ts` |
