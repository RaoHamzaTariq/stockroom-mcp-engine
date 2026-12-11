-- Step 12: Background CSV order imports & failure tracking

CREATE TABLE IF NOT EXISTS public.imports (
  org_id TEXT NOT NULL,
  import_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  total_rows INTEGER NOT NULL DEFAULT 0,
  done_rows INTEGER NOT NULL DEFAULT 0,
  failed_rows INTEGER NOT NULL DEFAULT 0,
  refusal_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (org_id, import_id)
);

CREATE TABLE IF NOT EXISTS public.import_failures (
  org_id TEXT NOT NULL,
  import_id TEXT NOT NULL,
  row_no INTEGER NOT NULL,
  reason TEXT NOT NULL,
  raw_row TEXT NOT NULL,
  PRIMARY KEY (org_id, import_id, row_no),
  FOREIGN KEY (org_id, import_id)
    REFERENCES public.imports (org_id, import_id)
    ON DELETE CASCADE
);

ALTER TABLE public.imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.imports FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS imports_tenant_isolation ON public.imports;
CREATE POLICY imports_tenant_isolation ON public.imports
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

ALTER TABLE public.import_failures ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.import_failures FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS import_failures_tenant_isolation ON public.import_failures;
CREATE POLICY import_failures_tenant_isolation ON public.import_failures
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.imports TO mcp_connector;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.import_failures TO mcp_connector;
REVOKE TRUNCATE ON public.imports FROM mcp_connector;
REVOKE TRUNCATE ON public.imports FROM PUBLIC;
REVOKE TRUNCATE ON public.import_failures FROM mcp_connector;
REVOKE TRUNCATE ON public.import_failures FROM PUBLIC;
