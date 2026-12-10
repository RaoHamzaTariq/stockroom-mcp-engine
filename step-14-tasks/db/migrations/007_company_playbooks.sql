-- Step 10: Per-company playbook settings (stored as plain data, served as quoted data in company-playbook skill)

CREATE TABLE IF NOT EXISTS public.company_playbooks (
  org_id TEXT PRIMARY KEY,
  sales_targets TEXT NOT NULL DEFAULT '',
  product_terms TEXT NOT NULL DEFAULT '',
  sign_off_steps TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.company_playbooks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.company_playbooks FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS company_playbooks_tenant_isolation ON public.company_playbooks;
CREATE POLICY company_playbooks_tenant_isolation ON public.company_playbooks
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.company_playbooks TO mcp_connector;
REVOKE TRUNCATE ON public.company_playbooks FROM mcp_connector;
REVOKE TRUNCATE ON public.company_playbooks FROM PUBLIC;
