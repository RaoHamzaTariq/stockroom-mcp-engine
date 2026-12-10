-- 003_normalize_2nf_3nf.sql
-- Second Normal Form (2NF): Remove partial dependencies on composite key (org_id, order_id, product_id).
-- Third Normal Form (3NF): Remove transitive dependencies (e.g. category_name -> categories table).
-- Deliberate copy on purpose: unit_price on order_items preserves the price at time of sale.

CREATE TABLE IF NOT EXISTS public.categories (
  org_id TEXT NOT NULL,
  category_id TEXT NOT NULL,
  name TEXT NOT NULL,
  PRIMARY KEY (org_id, category_id),
  UNIQUE (org_id, name)
);

CREATE TABLE IF NOT EXISTS public.customers (
  org_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  city TEXT NOT NULL,
  PRIMARY KEY (org_id, customer_id),
  UNIQUE (org_id, email)
);

CREATE TABLE IF NOT EXISTS public.products (
  org_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  category_id TEXT NOT NULL,
  name TEXT NOT NULL,
  catalog_price NUMERIC(10, 2) NOT NULL CHECK (catalog_price >= 0),
  PRIMARY KEY (org_id, product_id),
  FOREIGN KEY (org_id, category_id) REFERENCES public.categories (org_id, category_id)
);

CREATE TABLE IF NOT EXISTS public.orders (
  org_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  order_date DATE NOT NULL,
  PRIMARY KEY (org_id, order_id),
  FOREIGN KEY (org_id, customer_id) REFERENCES public.customers (org_id, customer_id)
);

CREATE TABLE IF NOT EXISTS public.order_items (
  org_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price NUMERIC(10, 2) NOT NULL CHECK (unit_price >= 0),
  PRIMARY KEY (org_id, order_id, product_id),
  FOREIGN KEY (org_id, order_id) REFERENCES public.orders (org_id, order_id),
  FOREIGN KEY (org_id, product_id) REFERENCES public.products (org_id, product_id)
);

-- Populate categories
INSERT INTO public.categories (org_id, category_id, name)
SELECT DISTINCT
  org_id,
  'CAT-' || UPPER(LEFT(MD5(category_name), 6)) AS category_id,
  category_name AS name
FROM staging.sales_1nf
ON CONFLICT (org_id, category_id) DO NOTHING;

-- Populate customers (latest city per customer_id)
INSERT INTO public.customers (org_id, customer_id, name, email, city)
SELECT DISTINCT ON (org_id, customer_id)
  org_id,
  customer_id,
  customer_name,
  customer_email,
  customer_city
FROM staging.sales_1nf
ORDER BY org_id, customer_id, order_date DESC
ON CONFLICT (org_id, customer_id) DO NOTHING;

-- Populate products
INSERT INTO public.products (org_id, product_id, category_id, name, catalog_price)
SELECT DISTINCT ON (s.org_id, s.product_id)
  s.org_id,
  s.product_id,
  c.category_id,
  s.product_name,
  s.unit_price
FROM staging.sales_1nf s
JOIN public.categories c
  ON c.org_id = s.org_id AND c.name = s.category_name
ORDER BY s.org_id, s.product_id, s.order_date DESC
ON CONFLICT (org_id, product_id) DO NOTHING;

-- Populate orders
INSERT INTO public.orders (org_id, order_id, customer_id, order_date)
SELECT DISTINCT
  org_id,
  order_id,
  customer_id,
  order_date
FROM staging.sales_1nf
ON CONFLICT (org_id, order_id) DO NOTHING;

-- Populate order_items (keeping unit_price as a deliberate copy on purpose)
INSERT INTO public.order_items (org_id, order_id, product_id, quantity, unit_price)
SELECT
  org_id,
  order_id,
  product_id,
  quantity,
  unit_price
FROM staging.sales_1nf
ON CONFLICT (org_id, order_id, product_id) DO NOTHING;
