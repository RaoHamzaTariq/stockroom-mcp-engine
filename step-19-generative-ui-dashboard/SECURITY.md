# Security Threat Model — Stockroom MCP Server (Step 16)

## 1. Assets Protected
- **Tenant Business Data (Neon Postgres):** Orders, customers, products, policy passages, reports, and event outbox rows scoped by `org_id`.
- **Auth & Identity (Cloudflare D1):** Better Auth users, sessions, OAuth clients, and organization memberships.
- **Per-User State (Durable Objects):** In-progress draft orders and rate-limit counters (`org:<orgId>:user:<userId>`).
- **Secrets:** `BETTER_AUTH_SECRET`, `DATABASE_URL`, Hyperdrive credentials.

## 2. Threat Actors & Entry Points
- **Unauthenticated Internet Callers:** Direct HTTP requests to `/mcp` or `/api/auth/*`.
- **Cross-Tenant / Malicious Authenticated Users:** A valid user from Company A attempting to read or modify Company B's data, tasks, or playbooks.
- **Prompt Injection via Untrusted Data:** Malicious instructions embedded in CSV imports, customer/product names, or admin playbook fields.
- **Abuse / DoS:** Rapid write-tool calls or oversized payloads.

## 3. Ranked Risks & Mitigations

| Rank | Risk | Mitigation | Verification |
|---|---|---|---|
| 1 | **Cross-Tenant Data Leakage** | `resolveTenantContext` derives `orgId` from verified session; `forTenant` sets `app.tenant_id` inside a transaction; `FORCE ROW LEVEL SECURITY` on every Neon table. | `test/tenancy/isolation.test.ts`, `test/rls-matrix.test.ts` |
| 2 | **Prompt Injection in Data / Widgets** | Admin playbook text rendered as quoted data (`> ...`); widgets render all values as React text (no `innerHTML`). | `test/skills.test.ts`, `test/security.test.ts` |
| 3 | **Token Replay / Wrong Audience** | Better Auth validates token issuer, expiry, and `resource` audience (`${baseURL}/mcp`); unauthenticated `/mcp` returns `401` with `WWW-Authenticate`. | `test/auth.test.ts` |
| 4 | **Unconfirmed Destructive Actions** | `clear_draft` and `cancel_sales_report` require explicit `confirm: "CONFIRM"` input. | `test/security.test.ts` |
| 5 | **Privilege Escalation** | Admin-only tools (`update_company_playbook`, `approve_report`, `add_policy_document`) check `tenant.role` AND Workflows/Queues re-check D1 membership at execution time. | `test/security.test.ts` |
| 6 | **SSRF via Webhooks** | `validateWebhookUrl` enforces `https://` and blocks localhost/private IPv4 ranges. | `test/events.test.ts` |
| 7 | **Write Abuse & Lack of Auditability** | `UserState` enforces 20 write calls/min per user; `public.audit_logs` records tool calls with `FORCE RLS`. | `test/user-state.test.ts` |
