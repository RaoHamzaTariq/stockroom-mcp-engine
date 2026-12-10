-- 001_staging_flat_sales.sql
-- Unnormalized flat spreadsheet of a year's sales:
-- Repeats customer & product details on every row, and has multi-product cells.

CREATE SCHEMA IF NOT EXISTS staging;

CREATE TABLE IF NOT EXISTS staging.flat_sales (
  row_id SERIAL PRIMARY KEY,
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
  quantity INTEGER NOT NULL
);

INSERT INTO staging.flat_sales (
  org_id, order_id, order_date,
  customer_id, customer_name, customer_email, customer_city,
  product_id, product_name, category_name, unit_price, quantity
) VALUES
  -- Q1
  ('demo-org', 'ORD-1001', '2026-01-12', 'CUST-01', 'Amina Khan', 'amina@acme.test', 'Lahore', 'PROD-01', 'Wireless Mouse', 'Peripherals', 25.00, 2),
  ('demo-org', 'ORD-1001', '2026-01-12', 'CUST-01', 'Amina Khan', 'amina@acme.test', 'Lahore', 'PROD-02', 'Mechanical Keyboard', 'Peripherals', 85.00, 1),
  ('demo-org', 'ORD-1002', '2026-02-04', 'CUST-02', 'Bilal Ahmed', 'bilal@north.test', 'Karachi', 'PROD-03', 'USB-C Hub', 'Accessories', 40.00, 3),
  ('demo-org', 'ORD-1003', '2026-03-19', 'CUST-03', 'Sara Malik', 'sara@zenith.test', 'Islamabad', 'PROD-04, PROD-05', '27-inch Monitor, Monitor Stand', 'Displays, Accessories', 320.00, 1),
  -- Q2 (Amina moved to Islamabad -> update anomaly: old rows still say Lahore!)
  ('demo-org', 'ORD-1004', '2026-04-08', 'CUST-01', 'Amina Khan', 'amina@acme.test', 'Islamabad', 'PROD-02', 'Mechanical Keyboard', 'Peripherals', 90.00, 2),
  ('demo-org', 'ORD-1005', '2026-05-15', 'CUST-04', 'Omar Farooq', 'omar@delta.test', 'Lahore', 'PROD-06', 'Laptop Sleeve', 'Accessories', 22.00, 4),
  ('demo-org', 'ORD-1006', '2026-06-22', 'CUST-02', 'Bilal Ahmed', 'bilal@north.test', 'Karachi', 'PROD-01', 'Wireless Mouse', 'Peripherals', 25.00, 5),
  -- Q3
  ('demo-org', 'ORD-1007', '2026-07-10', 'CUST-03', 'Sara Malik', 'sara@zenith.test', 'Islamabad', 'PROD-04', '27-inch Monitor', 'Displays', 310.00, 2),
  ('demo-org', 'ORD-1008', '2026-08-14', 'CUST-05', 'Zainab Raza', 'zainab@studio.test', 'Karachi', 'PROD-05, PROD-06', 'Monitor Stand, Laptop Sleeve', 'Accessories, Accessories', 45.00, 2),
  ('demo-org', 'ORD-1009', '2026-09-29', 'CUST-04', 'Omar Farooq', 'omar@delta.test', 'Lahore', 'PROD-03', 'USB-C Hub', 'Accessories', 40.00, 2),
  -- Q4
  ('demo-org', 'ORD-1010', '2026-10-11', 'CUST-01', 'Amina Khan', 'amina@acme.test', 'Islamabad', 'PROD-04', '27-inch Monitor', 'Displays', 320.00, 1),
  ('demo-org', 'ORD-1011', '2026-11-03', 'CUST-05', 'Zainab Raza', 'zainab@studio.test', 'Karachi', 'PROD-02', 'Mechanical Keyboard', 'Peripherals', 90.00, 3),
  ('demo-org', 'ORD-1012', '2026-12-01', 'CUST-02', 'Bilal Ahmed', 'bilal@north.test', 'Karachi', 'PROD-01', 'Wireless Mouse', 'Peripherals', 25.00, 4);
