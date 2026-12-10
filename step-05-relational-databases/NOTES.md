# Step 05: Relational Databases and Normal Forms with Neon

**Deployed MCP Server URL:** `https://learn-mcp-step-05.raohamza6767.workers.dev/mcp`  
**Auth Database:** Cloudflare D1 (`learn-mcp-step-05-auth`, Better Auth)  
**Business Database:** Neon Postgres (`step-05` branch)

---

## 1. Architecture Overview
- **Separation of Concerns:** Authentication and OAuth state remain in Cloudflare D1 (`DB`), while business sales data moves to Neon Postgres (`DATABASE_URL` stored as a Wrangler secret and in `.dev.vars` locally).
- **Driver & Resilience:** Uses `node-postgres` (`pg.Client`) with `nodejs_compat` enabled in `wrangler.jsonc` and an `error` listener attached to every client so dropped connections are logged rather than crashing the Worker.
- **Numbered Migrations:** `db/migrate.mjs` applies `db/migrations/*.sql` in order inside transactions and records applied versions in `public.schema_migrations`.

---

## 2. Normalization Walkthrough (`1NF → 2NF → 3NF`)

### 0. Flat Staging (`staging.flat_sales`)
- **Structure:** One row per order line repeating `customer_name`, `customer_email`, `customer_city`, `product_name`, `category_name`, and `unit_price`. Some rows pack multiple comma-separated products into a single cell.
- **Anomalies:**
  - **Update anomaly:** Customer `CUST-01` (Amina Khan) moved from `Lahore` to `Islamabad`, leaving older rows with `Lahore` and newer rows with `Islamabad`.
  - **Insert anomaly:** Cannot add a new product or category without creating a fake order.
  - **Delete anomaly:** Deleting an order can erase the only record of a customer or product.

### 1. First Normal Form (`staging.sales_1nf`)
- **Rule:** One value per cell; no repeating groups.
- **Fix:** Split comma-separated `product_id`, `product_name`, and `category_name` cells into individual rows using `unnest(string_to_array(...))`.

### 2. Second Normal Form (`2NF`)
- **Rule:** Every non-key column must depend on the *whole* composite key `(org_id, order_id, product_id)`.
- **Fix:**
  - `order_date` and `customer_id` depend only on `(org_id, order_id)` → `public.orders`.
  - `product_name`, `category_id`, and `catalog_price` depend only on `(org_id, product_id)` → `public.products`.
  - `quantity` and `unit_price` depend on `(org_id, order_id, product_id)` → `public.order_items`.

### 3. Third Normal Form (`3NF`)
- **Rule:** No non-key column may depend on another non-key column.
- **Fix:**
  - `customer_name`, `customer_email`, `customer_city` → `public.customers`.
  - `category_name` → `public.categories`.
- **Deliberate Copy on Purpose:** `unit_price` is kept on `public.order_items` so historical order totals never change when `products.catalog_price` is updated.
- **Multi-Tenant Keys & Constraints:** Every primary key and foreign key includes `org_id`, backed by `NOT NULL`, `CHECK`, and `UNIQUE` constraints.

---

## 3. Entity-Relationship Diagram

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

---

## 4. Read-Only MCP Tools
All tools are annotated with `readOnlyHint: true`, use fixed parameterized SQL (never accepting raw SQL from the model), and scope queries to `authCtx.orgId`:
- **`describe_schema`**: Returns tables, columns, data types, and nullability.
- **`answer_business_question`**: Executes one of 10 predefined business queries (`monthly_revenue`, `top_products`, `best_customers`, `revenue_by_category`, `revenue_by_city`, `average_order_value`, `order_count_by_month`, `repeat_customers`, `highest_priced_items_sold`, `recent_orders`).
- **`compare_designs`**: Compares `staging.flat_sales` against the 3NF tables to surface update and 1NF anomalies.
