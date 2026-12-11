# Distribution & Directory Submission Guide — Stockroom MCP Server

## 1. Directory Readiness Checklist
- [x] **Standard MCP & MCP Apps only** (`@modelcontextprotocol/server`, `@modelcontextprotocol/ext-apps`)
- [x] **OAuth 2.1 + Better Auth** with `/.well-known/oauth-protected-resource` and `/.well-known/oauth-authorization-server`
- [x] **Tenant Isolation** (`FORCE ROW LEVEL SECURITY` + `CompanyBilling` DO keyed by `org:<orgId>`)
- [x] **Checkout Outside Chat:** `create_checkout_link` returns a Stripe Checkout URL; no card forms or checkout inside chat/widgets
- [x] **ChatGPT Policy Compliance:** `PlanStatus` widget displays plan & usage without promoting upgrades or checkout links inside ChatGPT

## 2. Privacy Policy & Terms (Summary)
- **Data Collected:** Authenticated user email, organization ID, and company sales/order records.
- **Data Isolation:** Strictly scoped per organization via PostgreSQL `FORCE ROW LEVEL SECURITY`.
- **Retention:** Users may clear drafts or request account/organization data deletion.

## 3. Reviewer Test Account Plan
- Provide a dedicated test-mode account with pre-seeded `CUST-01`..`CUST-05` and `PROD-01`..`PROD-05` data.
