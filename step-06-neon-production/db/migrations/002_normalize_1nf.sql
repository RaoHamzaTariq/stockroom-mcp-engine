-- 002_normalize_1nf.sql
-- First Normal Form (1NF): One value per cell, no repeating/comma-separated groups.

CREATE TABLE IF NOT EXISTS staging.sales_1nf (
  org_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  order_date DATE NOT NULL,
  customer_id TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  customer_email TEXT NOT NULL,
  customer_city TEXT NOT NULL,
  product_id TEXT NOT NULL,
  product_name TEXT NOT NULL,
  category_name TEXT NOT NULL,
  unit_price NUMERIC(10, 2) NOT NULL,
  quantity INTEGER NOT NULL,
  PRIMARY KEY (org_id, order_id, product_id)
);

INSERT INTO staging.sales_1nf (
  org_id, order_id, order_date,
  customer_id, customer_name, customer_email, customer_city,
  product_id, product_name, category_name, unit_price, quantity
)
SELECT
  f.org_id,
  f.order_id,
  f.order_date,
  f.customer_id,
  f.customer_name,
  f.customer_email,
  f.customer_city,
  TRIM(p.pid) AS product_id,
  TRIM(p.pname) AS product_name,
  TRIM(p.cname) AS category_name,
  f.unit_price,
  f.quantity
FROM staging.flat_sales f,
LATERAL unnest(
  string_to_array(f.product_id, ','),
  string_to_array(f.product_name, ','),
  string_to_array(f.category_name, ',')
) AS p(pid, pname, cname)
ON CONFLICT (org_id, order_id, product_id) DO NOTHING;
