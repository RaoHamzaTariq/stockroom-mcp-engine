import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { AuthContext } from "./auth";
import { forTenant } from "./db";

export function registerSalesTools(
  server: McpServer,
  env: Env,
  authCtx: AuthContext
) {
  server.registerTool(
    "describe_schema",
    {
      description:
        "Return the normalized 3NF sales database tables, columns, and data types.",
      annotations: { readOnlyHint: true },
    },
    async () => {
      const rows = await forTenant(env, authCtx, async (client) => {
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
    "list_orders",
    {
      description:
        "List orders with optional filters (date range, customer_id, product_id) and cursor pagination.",
      inputSchema: {
        from_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        to_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        customer_id: z.string().min(1).optional(),
        product_id: z.string().min(1).optional(),
        cursor: z.string().optional(),
        limit: z.number().int().min(1).max(50).default(20),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ from_date, to_date, customer_id, product_id, cursor, limit }) => {
      const result = await forTenant(env, authCtx, async (client) => {
        const { rows } = await client.query(
          `
          SELECT o.order_id, o.order_date, o.customer_id, c.name AS customer_name,
                 SUM(oi.quantity * oi.unit_price)::NUMERIC(12,2) AS order_total
          FROM public.orders o
          JOIN public.customers c
            ON c.org_id = o.org_id AND c.customer_id = o.customer_id
          JOIN public.order_items oi
            ON oi.org_id = o.org_id AND oi.order_id = o.order_id
          WHERE o.org_id = $1
            AND ($2::DATE IS NULL OR o.order_date >= $2::DATE)
            AND ($3::DATE IS NULL OR o.order_date <= $3::DATE)
            AND ($4::TEXT IS NULL OR o.customer_id = $4::TEXT)
            AND ($5::TEXT IS NULL OR EXISTS (
              SELECT 1 FROM public.order_items oi2
              WHERE oi2.org_id = o.org_id AND oi2.order_id = o.order_id AND oi2.product_id = $5::TEXT
            ))
            AND ($6::TEXT IS NULL OR o.order_id < $6::TEXT)
          GROUP BY o.order_id, o.order_date, o.customer_id, c.name
          ORDER BY o.order_id DESC
          LIMIT $7
          `,
          [
            authCtx.orgId,
            from_date ?? null,
            to_date ?? null,
            customer_id ?? null,
            product_id ?? null,
            cursor ?? null,
            limit + 1,
          ]
        );
        const hasMore = rows.length > limit;
        const items = hasMore ? rows.slice(0, limit) : rows;
        const nextCursor = hasMore ? items[items.length - 1].order_id : null;
        return { items, nextCursor };
      });

      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
      };
    }
  );

  server.registerTool(
    "get_sales_summary",
    {
      description:
        "Get sales totals grouped by month, product, or customer, scoped to your company.",
      inputSchema: {
        group_by: z.enum(["month", "product", "customer"]),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ group_by }) => {
      const sqlByGroup: Record<typeof group_by, string> = {
        month: `
          SELECT TO_CHAR(o.order_date, 'YYYY-MM') AS period,
                 COUNT(DISTINCT o.order_id) AS order_count,
                 SUM(oi.quantity * oi.unit_price)::NUMERIC(12,2) AS revenue
          FROM public.orders o
          JOIN public.order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
          WHERE o.org_id = $1
          GROUP BY 1
          ORDER BY 1
        `,
        product: `
          SELECT p.product_id, p.name,
                 SUM(oi.quantity) AS units_sold,
                 SUM(oi.quantity * oi.unit_price)::NUMERIC(12,2) AS revenue
          FROM public.order_items oi
          JOIN public.products p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
          WHERE oi.org_id = $1
          GROUP BY p.product_id, p.name
          ORDER BY revenue DESC
          LIMIT 20
        `,
        customer: `
          SELECT c.customer_id, c.name, c.city,
                 COUNT(DISTINCT o.order_id) AS order_count,
                 SUM(oi.quantity * oi.unit_price)::NUMERIC(12,2) AS total_spent
          FROM public.customers c
          JOIN public.orders o ON o.org_id = c.org_id AND o.customer_id = c.customer_id
          JOIN public.order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
          WHERE c.org_id = $1
          GROUP BY c.customer_id, c.name, c.city
          ORDER BY total_spent DESC
          LIMIT 20
        `,
      };

      const rows = await forTenant(env, authCtx, async (client) => {
        const { rows } = await client.query(sqlByGroup[group_by], [authCtx.orgId]);
        return rows;
      });
      return {
        content: [{ type: "text", text: JSON.stringify({ group_by, rows }, null, 2) }],
      };
    }
  );

  server.registerTool(
    "create_order",
    {
      description:
        "Create a new order with one or more line items in a single transaction, copying each product's current catalog_price into unit_price.",
      inputSchema: {
        customer_id: z.string().min(1),
        order_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        items: z
          .array(
            z.object({
              product_id: z.string().min(1),
              quantity: z.number().int().positive(),
            })
          )
          .min(1),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async ({ customer_id, order_date, items }) => {
      const orderId = `ORD-${Date.now()}`;
      const effectiveDate = order_date ?? new Date().toISOString().slice(0, 10);

      const created = await forTenant(env, authCtx, async (client) => {
        const custRes = await client.query(
          "SELECT customer_id FROM public.customers WHERE org_id = $1 AND customer_id = $2",
          [authCtx.orgId, customer_id]
        );
        if (custRes.rowCount === 0) {
          throw new Error("Customer not found.");
        }

        await client.query(
          "INSERT INTO public.orders (org_id, order_id, customer_id, order_date) VALUES ($1, $2, $3, $4)",
          [authCtx.orgId, orderId, customer_id, effectiveDate]
        );

        let total = 0;
        for (const item of items) {
          const prodRes = await client.query(
            "SELECT catalog_price FROM public.products WHERE org_id = $1 AND product_id = $2",
            [authCtx.orgId, item.product_id]
          );
          if (prodRes.rowCount === 0) {
            throw new Error(`Product ${item.product_id} not found.`);
          }
          const unitPrice = Number(prodRes.rows[0].catalog_price);
          total += unitPrice * item.quantity;

          await client.query(
            `INSERT INTO public.order_items (org_id, order_id, product_id, quantity, unit_price)
             VALUES ($1, $2, $3, $4, $5)`,
            [authCtx.orgId, orderId, item.product_id, item.quantity, unitPrice]
          );
        }

        return { orderId, customer_id, order_date: effectiveDate, total };
      });

      return {
        content: [{ type: "text", text: JSON.stringify(created, null, 2) }],
      };
    }
  );
}
