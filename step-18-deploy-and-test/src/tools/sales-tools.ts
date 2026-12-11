import type { McpServer } from "@modelcontextprotocol/server";
import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
import type { TenantContext } from "../auth/tenant";
import { forTenant } from "../db/db";
import { recordOrderEvents } from "./event-tools";
import {
  ORDER_FORM_HTML,
  ORDERS_TABLE_HTML,
  SALES_CHART_HTML,
} from "../widget-bundles";

const ORDERS_TABLE_URI = "ui://orders-table";
const SALES_CHART_URI = "ui://sales-chart";
const ORDER_FORM_URI = "ui://order-form";

export function registerSalesTools(
  server: McpServer,
  env: Env,
  tenant: TenantContext
) {
  registerAppResource(
    server,
    "Orders Table",
    ORDERS_TABLE_URI,
    { description: "Interactive table of company orders with pagination." },
    async () => ({
      contents: [
        {
          uri: ORDERS_TABLE_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: ORDERS_TABLE_HTML,
        },
      ],
    })
  );

  registerAppResource(
    server,
    "Sales Chart",
    SALES_CHART_URI,
    { description: "Bar chart of sales totals grouped by month, product, or customer." },
    async () => ({
      contents: [
        {
          uri: SALES_CHART_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: SALES_CHART_HTML,
        },
      ],
    })
  );

  registerAppResource(
    server,
    "Order Form",
    ORDER_FORM_URI,
    { description: "Interactive form to create a new order with line items." },
    async () => ({
      contents: [
        {
          uri: ORDER_FORM_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: ORDER_FORM_HTML,
        },
      ],
    })
  );
  server.registerTool(
    "describe_schema",
    {
      description:
        "Return the normalized 3NF sales database tables, columns, and data types.",
      annotations: { readOnlyHint: true },
    },
    async () => {
      const rows = await forTenant(env, tenant, async (client) => {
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

  registerAppTool(
    server,
    "list_orders",
    {
      description:
        "Show an interactive Orders Table widget with company orders, optional filters (date range, customer_id, product_id), and cursor pagination. Use this when the user asks to see, list, or browse orders.",
      inputSchema: {
        from_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        to_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        customer_id: z.string().min(1).optional(),
        product_id: z.string().min(1).optional(),
        cursor: z.string().optional(),
        limit: z.number().int().min(1).max(50).default(20),
      },
      annotations: { readOnlyHint: true },
      _meta: { ui: { resourceUri: ORDERS_TABLE_URI } },
    },
    async ({ from_date, to_date, customer_id, product_id, cursor, limit }) => {
      const result = await forTenant(env, tenant, async (client) => {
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
            tenant.orgId,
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
        content: [
          {
            type: "text",
            text: `Found ${result.items.length} orders${result.nextCursor ? " (more available)" : ""}.`,
          },
        ],
        structuredContent: result,
      };
    }
  );

  registerAppTool(
    server,
    "get_sales_summary",
    {
      description:
        "Show an interactive Sales Chart widget with revenue totals grouped by month, product, or customer, scoped to your company. Use this when the user asks for sales trends, revenue breakdown, or a chart.",
      inputSchema: {
        group_by: z.enum(["month", "product", "customer"]),
      },
      annotations: { readOnlyHint: true },
      _meta: { ui: { resourceUri: SALES_CHART_URI } },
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

      const rows = await forTenant(env, tenant, async (client) => {
        const { rows } = await client.query(sqlByGroup[group_by], [tenant.orgId]);
        return rows;
      });
      return {
        content: [
          {
            type: "text",
            text: `Sales summary grouped by ${group_by} (${rows.length} groups).`,
          },
        ],
        structuredContent: { group_by, rows },
      };
    }
  );

  registerAppTool(
    server,
    "show_order_form",
    {
      description:
        "Show an interactive Order Form widget so the user can enter a customer ID, order date, and line items to create a new order. Use this when the user asks to create, place, or enter a new order.",
      annotations: { readOnlyHint: true },
      _meta: { ui: { resourceUri: ORDER_FORM_URI } },
    },
    async () => ({
      content: [
        {
          type: "text",
          text: "Opened the order entry form. Enter customer ID and line items to submit.",
        },
      ],
    })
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

      const created = await forTenant(env, tenant, async (client) => {
        const custRes = await client.query<{ customer_id: string; name: string }>(
          "SELECT customer_id, name FROM public.customers WHERE org_id = $1 AND customer_id = $2",
          [tenant.orgId, customer_id]
        );
        if (custRes.rowCount === 0) {
          throw new Error("Customer not found.");
        }
        const customerName = custRes.rows[0].name;

        await client.query(
          "INSERT INTO public.orders (org_id, order_id, customer_id, order_date) VALUES ($1, $2, $3, $4)",
          [tenant.orgId, orderId, customer_id, effectiveDate]
        );

        let total = 0;
        for (const item of items) {
          const prodRes = await client.query(
            "SELECT catalog_price FROM public.products WHERE org_id = $1 AND product_id = $2",
            [tenant.orgId, item.product_id]
          );
          if (prodRes.rowCount === 0) {
            throw new Error(`Product ${item.product_id} not found.`);
          }
          const unitPrice = Number(prodRes.rows[0].catalog_price);
          total += unitPrice * item.quantity;

          await client.query(
            `INSERT INTO public.order_items (org_id, order_id, product_id, quantity, unit_price)
             VALUES ($1, $2, $3, $4, $5)`,
            [tenant.orgId, orderId, item.product_id, item.quantity, unitPrice]
          );
        }

        await recordOrderEvents(
          client,
          tenant.orgId,
          orderId,
          customerName,
          effectiveDate,
          total
        );

        return { orderId, customer_id, order_date: effectiveDate, total };
      });

      return {
        content: [
          {
            type: "text",
            text: `Created order ${created.orderId} for ${created.customer_id} ($${created.total.toFixed(2)}).`,
          },
        ],
        structuredContent: created,
      };
    }
  );
}
