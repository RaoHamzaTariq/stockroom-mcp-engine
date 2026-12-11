-- Step 16: Security audit log table with FORCE ROW LEVEL SECURITY

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id BIGSERIAL PRIMARY KEY,
  org_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  outcome TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS audit_logs_tenant_isolation ON public.audit_logs;
CREATE POLICY audit_logs_tenant_isolation ON public.audit_logs
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT ON public.audit_logs TO mcp_connector;
GRANT USAGE, SELECT ON SEQUENCE public.audit_logs_id_seq TO mcp_connector;
REVOKE TRUNCATE, UPDATE, DELETE ON public.audit_logs FROM mcp_connector;
REVOKE TRUNCATE ON public.audit_logs FROM PUBLIC;
