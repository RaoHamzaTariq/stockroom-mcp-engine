# Step 20: Billing and Distribution: Charging for Your Server and Listing It

**Deployed MCP Server URL:** `https://learn-mcp-step-20.raohamza6767.workers.dev/mcp`  
**Auth Database:** Cloudflare D1 (`learn-mcp-step-13-auth`, Better Auth + Organizations, shared across steps)  
**Business Database:** Neon Postgres (`step-20` database on general branch) via Cloudflare Hyperdrive (`HYPERDRIVE`, query caching OFF)  
**Usage Metering:** Cloudflare Durable Objects (`COMPANY_BILLING` → `CompanyBilling`, keyed by `org:<orgId>`)  
**Payments:** Stripe Test Mode (Checkout + Webhook `/api/stripe/webhook`)  
**Per-Company Settings Store:** Cloudflare Workers KV (`SETTINGS`)

---

## 1. Executive Summary
Step 20 adds **Stripe test-mode billing, per-company usage metering, and directory distribution readiness** (`DISTRIBUTION.md`) to the Stockroom MCP server. Plan checks and monthly usage counters stay strictly on the server (`CompanyBilling` Durable Object), payments happen outside the chat on Stripe Checkout, and `company_plans` updates only when a signature-verified Stripe webhook (`checkout.session.completed`) arrives.

---

## 2. Schema, Metering & Stripe Integration (`db/migrations/012_billing_plans.sql`, `src/workers/company-billing.ts`, `src/tools/billing-tools.ts`)
- **`public.company_plans`:** Stores `(org_id, plan_tier, monthly_limit, stripe_customer_id, stripe_subscription_id)` with `FORCE ROW LEVEL SECURITY`.
- **`public.stripe_checkout_sessions` & `public.stripe_webhook_events`:** Maps `session_id → org_id` server-side (never trusting client metadata) and deduplicates Stripe events by `event_id`.
- **`CompanyBilling` Durable Object (`org:<orgId>`):** Atomically tracks monthly usage against plan limits (`free: 50`, `pro: 500`, `team: 5000`).
- **`get_my_plan` (`ui://plan-status`):** Renders the Electric Lime **PlanStatus** widget showing current tier, calls used, and monthly quota.
- **`create_checkout_link` (Admin/Owner only):** Calls Stripe's `/v1/checkout/sessions` API in test mode and returns an external Checkout URL.
- **`POST /api/stripe/webhook`:** Verifies `stripe-signature` via HMAC-SHA256 (`verifyStripeSignature`) and updates `company_plans` inside a `set_config('app.tenant_id', ...)` transaction.

---

## 3. Distribution & Billing Tests (`DISTRIBUTION.md`, `test/billing.test.ts`)
- **`DISTRIBUTION.md`:** Directory readiness checklist for Claude's Connectors Directory and ChatGPT's plugin directory, privacy policy/terms summary, and reviewer test account plan.
- **`test/billing.test.ts`:** Verifies `CompanyBilling` org isolation and Stripe webhook signature rejection.

---

## 4. Real-World Scenarios & Client Verification

### Scenario A: Plan Check, Stripe Test Checkout & Webhook Upgrade (Company A — ChatGPT & Company B — Claude)
- **Plan Check:** `get_my_plan` rendered **PlanStatus** (`FREE`, `0 / 50`).
- **Checkout & Webhook:** `create_checkout_link` generated a Stripe Test Mode Checkout session; completing payment redirected to `/?upgrade=success` and `POST /api/stripe/webhook` upgraded the company's plan to **PRO** (`500` limit).
