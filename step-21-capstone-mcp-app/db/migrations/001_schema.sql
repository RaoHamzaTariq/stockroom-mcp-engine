-- Stockroom Inventory schema. Run as the database owner.
-- Company and user IDs are the text IDs issued by the D1 auth database.
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE products (
  org_id        text NOT NULL,
  id            uuid NOT NULL DEFAULT gen_random_uuid(),
  sku           text NOT NULL,
  name          text NOT NULL,
  unit          text NOT NULL DEFAULT 'each',
  reorder_level integer NOT NULL DEFAULT 0 CHECK (reorder_level >= 0),
  active        boolean NOT NULL DEFAULT true,
  PRIMARY KEY (org_id, id),
  UNIQUE (org_id, sku)
);

CREATE TABLE suppliers (
  org_id         text NOT NULL,
  id             uuid NOT NULL DEFAULT gen_random_uuid(),
  name           text NOT NULL,
  contact_email  text,
  lead_time_days integer NOT NULL DEFAULT 7 CHECK (lead_time_days >= 0),
  PRIMARY KEY (org_id, id),
  UNIQUE (org_id, name)
);

CREATE TABLE supplier_products (
  org_id      text NOT NULL,
  supplier_id uuid NOT NULL,
  product_id  uuid NOT NULL,
  unit_cost   numeric(12,2) NOT NULL CHECK (unit_cost >= 0),
  PRIMARY KEY (org_id, supplier_id, product_id),
  FOREIGN KEY (org_id, supplier_id) REFERENCES suppliers (org_id, id),
  FOREIGN KEY (org_id, product_id) REFERENCES products (org_id, id)
);

CREATE TABLE warehouses (
  org_id text NOT NULL,
  id     uuid NOT NULL DEFAULT gen_random_uuid(),
  name   text NOT NULL,
  PRIMARY KEY (org_id, id),
  UNIQUE (org_id, name)
);

-- Current totals, updated in the same transaction as each movement.
CREATE TABLE stock_levels (
  org_id       text NOT NULL,
  warehouse_id uuid NOT NULL,
  product_id   uuid NOT NULL,
  quantity     integer NOT NULL CHECK (quantity >= 0),
  PRIMARY KEY (org_id, warehouse_id, product_id),
  FOREIGN KEY (org_id, warehouse_id) REFERENCES warehouses (org_id, id),
  FOREIGN KEY (org_id, product_id) REFERENCES products (org_id, id)
);

CREATE TABLE stock_movements (
  org_id          text NOT NULL,
  id              uuid NOT NULL DEFAULT gen_random_uuid(),
  warehouse_id    uuid NOT NULL,
  product_id      uuid NOT NULL,
  change          integer NOT NULL CHECK (change <> 0),
  reason          text NOT NULL,
  idempotency_key text NOT NULL,
  created_by      text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, id),
  UNIQUE (org_id, idempotency_key),
  FOREIGN KEY (org_id, warehouse_id) REFERENCES warehouses (org_id, id),
  FOREIGN KEY (org_id, product_id) REFERENCES products (org_id, id)
);

CREATE TABLE purchase_orders (
  org_id       text NOT NULL,
  id           uuid NOT NULL DEFAULT gen_random_uuid(),
  supplier_id  uuid NOT NULL,
  warehouse_id uuid NOT NULL,
  status       text NOT NULL DEFAULT 'pending'
               CHECK (status IN ('pending', 'approved', 'rejected', 'received', 'cancelled')),
  created_by   text NOT NULL,
  decided_by   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  decided_at   timestamptz,
  PRIMARY KEY (org_id, id),
  FOREIGN KEY (org_id, supplier_id) REFERENCES suppliers (org_id, id),
  FOREIGN KEY (org_id, warehouse_id) REFERENCES warehouses (org_id, id)
);

CREATE TABLE purchase_order_lines (
  org_id     text NOT NULL,
  order_id   uuid NOT NULL,
  product_id uuid NOT NULL,
  quantity   integer NOT NULL CHECK (quantity > 0),
  received   integer NOT NULL DEFAULT 0 CHECK (received >= 0 AND received <= quantity),
  unit_cost  numeric(12,2) NOT NULL CHECK (unit_cost >= 0),
  PRIMARY KEY (org_id, order_id, product_id),
  FOREIGN KEY (org_id, order_id) REFERENCES purchase_orders (org_id, id),
  FOREIGN KEY (org_id, product_id) REFERENCES products (org_id, id)
);

CREATE TABLE documents (
  org_id      text NOT NULL,
  id          uuid NOT NULL DEFAULT gen_random_uuid(),
  supplier_id uuid NOT NULL,
  title       text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, id),
  FOREIGN KEY (org_id, supplier_id) REFERENCES suppliers (org_id, id)
);

CREATE TABLE document_passages (
  org_id      text NOT NULL,
  document_id uuid NOT NULL,
  position    integer NOT NULL,
  content     text NOT NULL,
  embedding   vector(1024) NOT NULL,
  PRIMARY KEY (org_id, document_id, position),
  FOREIGN KEY (org_id, document_id) REFERENCES documents (org_id, id) ON DELETE CASCADE
);

CREATE TABLE import_jobs (
  org_id     text NOT NULL,
  id         uuid NOT NULL DEFAULT gen_random_uuid(),
  kind       text NOT NULL CHECK (kind IN ('price_list', 'stock_count')),
  status     text NOT NULL DEFAULT 'queued'
             CHECK (status IN ('queued', 'running', 'done', 'failed')),
  total_rows integer NOT NULL DEFAULT 0,
  done_rows  integer NOT NULL DEFAULT 0,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, id)
);

CREATE TABLE import_errors (
  org_id     text NOT NULL,
  job_id     uuid NOT NULL,
  row_number integer NOT NULL,
  message    text NOT NULL,
  PRIMARY KEY (org_id, job_id, row_number),
  FOREIGN KEY (org_id, job_id) REFERENCES import_jobs (org_id, id)
);

CREATE TABLE domain_events (
  org_id       text NOT NULL,
  id           uuid NOT NULL DEFAULT gen_random_uuid(),
  type         text NOT NULL,
  payload      jsonb NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  PRIMARY KEY (org_id, id)
);

CREATE TABLE processed_messages (
  org_id       text NOT NULL,
  message_id   text NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, message_id)
);

CREATE TABLE audit_log (
  org_id     text NOT NULL,
  id         uuid NOT NULL DEFAULT gen_random_uuid(),
  actor_id   text NOT NULL,
  action     text NOT NULL,
  target     text,
  details    jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, id)
);

CREATE TABLE company_settings (
  org_id             text PRIMARY KEY,
  currency           text NOT NULL DEFAULT 'USD',
  approval_threshold numeric(12,2) NOT NULL DEFAULT 0 CHECK (approval_threshold >= 0),
  reorder_notes      text NOT NULL DEFAULT ''
);

CREATE TABLE company_plans (
  org_id                 text PRIMARY KEY,
  plan_tier              text NOT NULL DEFAULT 'free' CHECK (plan_tier IN ('free', 'pro', 'team')),
  monthly_limit          integer NOT NULL CHECK (monthly_limit > 0),
  stripe_customer_id     text,
  stripe_subscription_id text,
  updated_at             timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE stripe_checkout_sessions (
  session_id text PRIMARY KEY,
  org_id     text NOT NULL,
  plan_tier  text NOT NULL CHECK (plan_tier IN ('pro', 'team')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE stripe_webhook_events (
  event_id      text PRIMARY KEY,
  event_created bigint NOT NULL,
  received_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ON stock_movements (org_id, product_id, created_at DESC);
CREATE INDEX ON purchase_orders (org_id, status, created_at DESC);
CREATE INDEX ON audit_log (org_id, created_at DESC);
CREATE INDEX ON domain_events (org_id, created_at DESC);
CREATE INDEX ON document_passages USING hnsw (embedding vector_cosine_ops);
