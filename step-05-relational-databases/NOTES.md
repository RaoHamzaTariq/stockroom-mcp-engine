# Step 05 Notes: Relational Databases & Normal Forms with Neon

## Normalization Walkthrough (1NF → 2NF → 3NF)

### 0. Flat Staging (`staging.flat_sales`)
- **Problem:** One row per order line, repeating `customer_name`, `customer_email`, `customer_city`, `product_name`, `category_name`, and `unit_price`. Some rows also pack multiple comma-separated products into a single cell.
- **Anomalies:**
  - **Update anomaly:** Customer `CUST-01` (Amina Khan) moved from `Lahore` to `Islamabad`, so older rows still show `Lahore` while newer rows show `Islamabad`.
  - **Insert anomaly:** Cannot add a new product or category without creating a fake order.
  - **Delete anomaly:** Deleting an order can erase the only record of a customer or product.

### 1. First Normal Form (`staging.sales_1nf`)
- **Rule:** One value per cell; no repeating groups.
- **Fix:** Split comma-separated `product_id`, `product_name`, and `category_name` cells into individual rows using `unnest(string_to_array(...))`.

### 2. Second Normal Form (`2NF`)
- **Rule:** Every non-key column must depend on the *whole* composite key `(org_id, order_id, product_id)`, not just part of it.
- **Fix:**
  - `order_date` and `customer_id` depend only on `(org_id, order_id)` → moved to `public.orders`.
  - `product_name`, `category_name`, and `catalog_price` depend only on `(org_id, product_id)` → moved to `public.products`.
  - `quantity` and `unit_price` depend on the full `(org_id, order_id, product_id)` → kept on `public.order_items`.

### 3. Third Normal Form (`3NF`)
- **Rule:** No non-key column may depend on another non-key column.
- **Fix:**
  - `customer_name`, `customer_email`, and `customer_city` depend on `customer_id` → moved to `public.customers`.
  - `category_name` depends on `category_id` → moved to `public.categories`.
- **Deliberate copy on purpose:** `unit_price` is kept on `public.order_items` so historical order totals never change when `products.catalog_price` is updated.

## Entity-Relationship Diagram

```mermaid
erDiagram
  categories ||--o{ products : "has"
  customers ||--o{ orders : "places"
  orders ||--|{ order_items : "contains"
  products ||--o{ order_items : "ordered in"

  categories {
    text org_id PK
    text category_id PK
    text name
  }
  customers {
    text org_id PK
    text customer_id PK
    text name
    text email
    text city
  }
  products {
    text org_id PK
    text product_id PK
    text category_id FK
    text name
    numeric catalog_price
  }
  orders {
    text org_id PK
    text order_id PK
    text customer_id FK
    date order_date
  }
  order_items {
    text org_id PK
    text order_id PK,FK
    text product_id PK,FK
    integer quantity
    numeric unit_price
  }
```
