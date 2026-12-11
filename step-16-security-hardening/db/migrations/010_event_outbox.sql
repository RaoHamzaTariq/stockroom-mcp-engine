-- Step 15: Transactional outbox for MCP Events (order.created, sales.threshold_reached)

CREATE TABLE IF NOT EXISTS public.event_outbox (
  org_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (org_id, event_id)
);

ALTER TABLE public.event_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_outbox FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS event_outbox_tenant_isolation ON public.event_outbox;
CREATE POLICY event_outbox_tenant_isolation ON public.event_outbox
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.event_outbox TO mcp_connector;
REVOKE TRUNCATE ON public.event_outbox FROM mcp_connector;
REVOKE TRUNCATE ON public.event_outbox FROM PUBLIC;
