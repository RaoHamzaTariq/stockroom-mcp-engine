-- Step 20: Billing plans, Stripe checkout sessions, and webhook idempotency

CREATE TABLE IF NOT EXISTS public.company_plans (
  org_id TEXT PRIMARY KEY,
  plan_tier TEXT NOT NULL DEFAULT 'free' CHECK (plan_tier IN ('free', 'pro', 'team')),
  monthly_limit INTEGER NOT NULL DEFAULT 50,
  stripe_customer_id TEXT,
  stripe_subscription_id TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.stripe_checkout_sessions (
  session_id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  plan_tier TEXT NOT NULL CHECK (plan_tier IN ('pro', 'team')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.stripe_webhook_events (
  event_id TEXT PRIMARY KEY,
  event_created BIGINT NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.company_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.company_plans FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS company_plans_tenant_isolation ON public.company_plans;
CREATE POLICY company_plans_tenant_isolation ON public.company_plans
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE ON public.company_plans TO mcp_connector;
GRANT SELECT, INSERT ON public.stripe_checkout_sessions TO mcp_connector;
GRANT SELECT, INSERT ON public.stripe_webhook_events TO mcp_connector;
REVOKE TRUNCATE ON public.company_plans FROM mcp_connector;
REVOKE TRUNCATE ON public.company_plans FROM PUBLIC;
