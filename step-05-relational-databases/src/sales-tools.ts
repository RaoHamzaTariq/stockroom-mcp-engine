import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { AuthContext } from "./auth";
import { withNeonClient } from "./db";

export const BUSINESS_QUESTIONS = [
  "monthly_revenue",
  "top_products",
  "best_customers",
  "revenue_by_category",
  "revenue_by_city",
  "average_order_value",
  "order_count_by_month",
  "repeat_customers",
  "highest_priced_items_sold",
  "recent_orders",
] as const;

export type BusinessQuestion = (typeof BUSINESS_QUESTIONS)[number];

const QUESTION_SQL: Record<BusinessQuestion, string> = {
  monthly_revenue: `
    SELECT TO_CHAR(o.order_date, 'YYYY-MM') AS month,
           SUM(oi.quantity * oi.unit_price)::NUMERIC(12,2) AS revenue
    FROM public.orders o
    JOIN public.order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
    WHERE o.org_id = $1
    GROUP BY 1
    ORDER BY 1
  `,
  top_products: `
    SELECT p.product_id, p.name,
           SUM(oi.quantity) AS units_sold,
           SUM(oi.quantity * oi.unit_price)::NUMERIC(12,2) AS revenue
    FROM public.order_items oi
    JOIN public.products p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
    WHERE oi.org_id = $1
    GROUP BY p.product_id, p.name
    ORDER BY revenue DESC
    LIMIT 10
  `,
  best_customers: `
    SELECT c.customer_id, c.name, c.city,
           COUNT(DISTINCT o.order_id) AS order_count,
           SUM(oi.quantity * oi.unit_price)::NUMERIC(12,2) AS total_spent
    FROM public.customers c
    JOIN public.orders o ON o.org_id = c.org_id AND o.customer_id = c.customer_id
    JOIN public.order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
    WHERE c.org_id = $1
    GROUP BY c.customer_id, c.name, c.city
    ORDER BY total_spent DESC
    LIMIT 10
  `,
  revenue_by_category: `
    SELECT cat.name AS category,
           SUM(oi.quantity * oi.unit_price)::NUMERIC(12,2) AS revenue
    FROM public.order_items oi
    JOIN public.products p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
    JOIN public.categories cat ON cat.org_id = p.org_id AND cat.category_id = p.category_id
    WHERE oi.org_id = $1
    GROUP BY cat.name
    ORDER BY revenue DESC
  `,
  revenue_by_city: `
    SELECT c.city,
           SUM(oi.quantity * oi.unit_price)::NUMERIC(12,2) AS revenue
    FROM public.customers c
    JOIN public.orders o ON o.org_id = c.org_id AND o.customer_id = c.customer_id
    JOIN public.order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
    WHERE c.org_id = $1
    GROUP BY c.city
    ORDER BY revenue DESC
  `,
  average_order_value: `
    SELECT AVG(order_total)::NUMERIC(12,2) AS average_order_value
    FROM (
      SELECT o.order_id, SUM(oi.quantity * oi.unit_price) AS order_total
      FROM public.orders o
      JOIN public.order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
      WHERE o.org_id = $1
      GROUP BY o.order_id
    ) sub
  `,
  order_count_by_month: `
    SELECT TO_CHAR(order_date, 'YYYY-MM') AS month,
           COUNT(*) AS order_count
    FROM public.orders
    WHERE org_id = $1
    GROUP BY 1
    ORDER BY 1
  `,
  repeat_customers: `
    SELECT c.customer_id, c.name, COUNT(o.order_id) AS order_count
    FROM public.customers c
    JOIN public.orders o ON o.org_id = c.org_id AND o.customer_id = c.customer_id
    WHERE c.org_id = $1
    GROUP BY c.customer_id, c.name
    HAVING COUNT(o.order_id) > 1
    ORDER BY order_count DESC
  `,
  highest_priced_items_sold: `
    SELECT p.name, oi.unit_price, oi.quantity, o.order_date
    FROM public.order_items oi
    JOIN public.products p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
    JOIN public.orders o ON o.org_id = oi.org_id AND o.order_id = oi.order_id
    WHERE oi.org_id = $1
    ORDER BY oi.unit_price DESC
    LIMIT 10
  `,
  recent_orders: `
    SELECT o.order_id, o.order_date, c.name AS customer_name,
           SUM(oi.quantity * oi.unit_price)::NUMERIC(12,2) AS order_total
    FROM public.orders o
    JOIN public.customers c ON c.org_id = o.org_id AND c.customer_id = o.customer_id
    JOIN public.order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
    WHERE o.org_id = $1
    GROUP BY o.order_id, o.order_date, c.name
    ORDER BY o.order_date DESC
    LIMIT 10
  `,
};

export function registerSalesTools(
  server: McpServer,
  databaseUrl: string,
  authCtx: AuthContext
) {
  server.registerTool(
    "describe_schema",
    {
      description:
        "Return the normalized 3NF sales database tables, columns, and primary/foreign keys so you can explain the schema.",
      annotations: { readOnlyHint: true },
    },
    async () => {
      const rows = await withNeonClient(databaseUrl, async (client) => {
        const { rows } = await client.query(`
          SELECT table_name, column_name, data_type, is_nullable
          FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name IN ('categories', 'customers', 'products', 'orders', 'order_items')
          ORDER BY table_name, ordinal_position
        `);
        return rows;
      });
      return {
        content: [{ type: "text", text: JSON.stringify(rows, null, 2) }],
      };
    }
  );

  server.registerTool(
    "answer_business_question",
    {
      description:
        "Answer one of 10 predefined business questions from the normalized sales database, scoped to your company.",
      inputSchema: {
        question: z.enum(BUSINESS_QUESTIONS),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ question }) => {
      const sql = QUESTION_SQL[question];
      const rows = await withNeonClient(databaseUrl, async (client) => {
        const { rows } = await client.query(sql, [authCtx.orgId]);
        return rows;
      });
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({ question, orgId: authCtx.orgId, rows }, null, 2),
          },
        ],
      };
    }
  );

  server.registerTool(
    "compare_designs",
    {
      description:
        "Compare the flat staging.flat_sales spreadsheet against the normalized 3NF tables to show update/multi-value anomalies (e.g. a customer with two different cities).",
      inputSchema: {
        focus: z.enum(["customer_cities", "multi_product_cells"]).default("customer_cities"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ focus }) => {
      const result = await withNeonClient(databaseUrl, async (client) => {
        if (focus === "customer_cities") {
          const flat = await client.query(`
            SELECT customer_id, customer_name, ARRAY_AGG(DISTINCT customer_city) AS cities_in_flat
            FROM staging.flat_sales
            GROUP BY customer_id, customer_name
            HAVING COUNT(DISTINCT customer_city) > 1
          `);
          const normalized = await client.query(`
            SELECT customer_id, name, city
            FROM public.customers
            WHERE org_id = 'demo-org'
            ORDER BY customer_id
          `);
          return {
            anomaly: "Update anomaly: flat_sales has conflicting cities for the same customer",
            flatAnomalies: flat.rows,
            normalizedCustomers: normalized.rows,
          };
        }
        const flatMulti = await client.query(`
          SELECT order_id, product_id, product_name, category_name
          FROM staging.flat_sales
          WHERE product_id LIKE '%,%'
        `);
        return {
          anomaly: "1NF violation: flat_sales stores multiple products in one cell",
          flatMultiProductRows: flatMulti.rows,
        };
      });
      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
      };
    }
  );
}
