# Distribution & Directory Submission Guide — Stockroom Inventory

## 1. Directory Readiness Checklist
- [x] **Standard MCP & MCP Apps only** (`@modelcontextprotocol/server`, `@modelcontextprotocol/ext-apps`)
- [x] **OAuth 2.1 + Better Auth** with `/.well-known/oauth-protected-resource` and `/.well-known/oauth-authorization-server`
- [x] **Tenant Isolation** (`FORCE ROW LEVEL SECURITY` + `CompanyBilling` DO keyed by `org:<orgId>`)
- [x] **Checkout Outside Chat:** `create_checkout_link` returns a Stripe Checkout URL; no card forms or checkout inside chat/widgets
- [x] **ChatGPT Policy Compliance:** the `plan-status` widget displays plan and usage without promoting upgrades or checkout links inside ChatGPT

## 2. Privacy Policy & Terms (Summary)
- **Data Collected:** Authenticated user email, organization ID, and company inventory and purchasing records (products, stock, suppliers, purchase orders).
- **Data Isolation:** Strictly scoped per organization via PostgreSQL `FORCE ROW LEVEL SECURITY`.
- **Retention:** Users may clear drafts or request account/organization data deletion.

## 3. Reviewer Test Account Plan
- Provide a dedicated test-mode account with the seeded tenants **Company A** and **Company B** (five products `SKU-1001`–`SKU-1005`, two suppliers, warehouses with stock already at and above their reorder levels).
