-- Row-level security and least privilege. The stockroom_app role must already exist.

-- Every business table: a row is visible and writable only inside its company.
-- An unset tenant matches nothing.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'products', 'suppliers', 'supplier_products', 'warehouses', 'stock_levels',
    'stock_movements', 'purchase_orders', 'purchase_order_lines', 'documents',
    'document_passages', 'import_jobs', 'import_errors', 'domain_events',
    'processed_messages', 'audit_log', 'company_settings', 'company_plans'
  ]
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON public.%I
         USING (org_id = NULLIF(current_setting(''app.tenant_id'', true), ''''))
         WITH CHECK (org_id = NULLIF(current_setting(''app.tenant_id'', true), ''''))', t);
  END LOOP;
END $$;

-- Billing routing: the webhook does not know the company yet, so it may read
-- only the one session it names in app.checkout_session.
ALTER TABLE stripe_checkout_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE stripe_checkout_sessions FORCE ROW LEVEL SECURITY;
CREATE POLICY read_session ON stripe_checkout_sessions FOR SELECT USING (
  session_id = NULLIF(current_setting('app.checkout_session', true), '')
  OR org_id = NULLIF(current_setting('app.tenant_id', true), '')
);
CREATE POLICY create_session ON stripe_checkout_sessions FOR INSERT WITH CHECK (
  org_id = NULLIF(current_setting('app.tenant_id', true), '')
);

GRANT USAGE ON SCHEMA public TO stockroom_app;

GRANT SELECT, INSERT, UPDATE ON
  products, suppliers, warehouses, stock_levels, purchase_orders,
  purchase_order_lines, import_jobs, domain_events, company_settings, company_plans
TO stockroom_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  supplier_products, documents, document_passages
TO stockroom_app;

-- Append-only: no UPDATE or DELETE.
GRANT SELECT, INSERT ON
  stock_movements, audit_log, import_errors, processed_messages,
  stripe_checkout_sessions, stripe_webhook_events
TO stockroom_app;
