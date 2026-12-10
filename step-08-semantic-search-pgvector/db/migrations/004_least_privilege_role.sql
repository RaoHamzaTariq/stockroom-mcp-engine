-- 004_least_privilege_role.sql
-- Least-privilege connector role for the MCP Worker:
-- Created in SQL with NOBYPASSRLS (never in Neon console, which grants BYPASSRLS).

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mcp_connector') THEN
    CREATE ROLE mcp_connector LOGIN NOBYPASSRLS NOINHERIT NOCREATEDB NOCREATEROLE;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO mcp_connector;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.categories,
  public.customers,
  public.products,
  public.orders,
  public.order_items
TO mcp_connector;

-- Close RLS gap: neither role may TRUNCATE business tables
REVOKE TRUNCATE ON
  public.categories,
  public.customers,
  public.products,
  public.orders,
  public.order_items
FROM mcp_connector, PUBLIC;
