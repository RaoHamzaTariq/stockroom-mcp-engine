-- 006_pgvector_policies.sql
-- Enable pgvector and create policy_documents, policy_passages, and product embeddings
-- under the same FORCE ROW LEVEL SECURITY and org_id key rules.

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS public.policy_documents (
  org_id TEXT NOT NULL,
  doc_id TEXT NOT NULL,
  title TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (org_id, doc_id)
);

CREATE TABLE IF NOT EXISTS public.policy_passages (
  org_id TEXT NOT NULL,
  doc_id TEXT NOT NULL,
  line_no INTEGER NOT NULL CHECK (line_no > 0),
  text TEXT NOT NULL,
  embedding vector(1024) NOT NULL,
  PRIMARY KEY (org_id, doc_id, line_no),
  FOREIGN KEY (org_id, doc_id) REFERENCES public.policy_documents (org_id, doc_id) ON DELETE CASCADE
);

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS description TEXT,
  ADD COLUMN IF NOT EXISTS embedding vector(1024);

-- Least-privilege grants for mcp_connector
GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.policy_documents,
  public.policy_passages
TO mcp_connector;

REVOKE TRUNCATE ON
  public.policy_documents,
  public.policy_passages
FROM mcp_connector, PUBLIC;

-- Forced Row-Level Security
ALTER TABLE public.policy_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.policy_documents FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON public.policy_documents;
CREATE POLICY tenant_isolation ON public.policy_documents
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

ALTER TABLE public.policy_passages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.policy_passages FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON public.policy_passages;
CREATE POLICY tenant_isolation ON public.policy_passages
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));
