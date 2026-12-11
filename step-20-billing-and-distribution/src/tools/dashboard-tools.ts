import type { McpServer } from "@modelcontextprotocol/server";
import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
import type { AuthContext } from "../auth/auth";
import type { TenantContext } from "../auth/tenant";
import { forTenant } from "../db/db";
import { SALES_DASHBOARD_HTML } from "../widget-bundles";
import { getUserStateStub } from "../workers/user-state";

const SALES_DASHBOARD_URI = "ui://sales-dashboard";

function resolveFromDate(dateRange: "all" | "ytd" | "90d"): string | null {
  if (dateRange === "ytd") {
    return `${new Date().getUTCFullYear()}-01-01`;
  }
  if (dateRange === "90d") {
    return new Date(Date.now() - 90 * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
  }
  return null;
}

export function registerDashboardTools(
  server: McpServer,
  env: Env,
  authCtx: AuthContext,
  tenant: TenantContext
) {
  registerAppResource(
    server,
    "Sales Dashboard",
    SALES_DASHBOARD_URI,
    {
      description:
        "Composable, intent-driven sales dashboard with KPIs, multiple charts, interactive filters, recent orders, and active draft status.",
    },
    async () => ({
      contents: [
        {
          uri: SALES_DASHBOARD_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: SALES_DASHBOARD_HTML,
        },
      ],
    })
  );

  registerAppTool(
    server,
    "compose_dashboard",
    {
      description:
        "Compose an intent-driven SalesDashboard widget from approved sections (kpis, chart, orders, draft) using live Neon and Durable Object data. Supports group_by and date_range filters.",
      inputSchema: {
        title: z.string().min(1).max(80).default("Sales Dashboard"),
        sections: z
          .array(z.enum(["kpis", "chart", "orders", "draft"]))
          .min(1)
          .max(4)
          .default(["kpis", "chart", "orders", "draft"]),
        group_by: z.enum(["month", "product", "customer"]).default("month"),
        date_range: z.enum(["all", "ytd", "90d"]).default("all"),
      },
      annotations: { readOnlyHint: true },
      _meta: { ui: { resourceUri: SALES_DASHBOARD_URI } },
    },
    async ({ title, sections, group_by, date_range }) => {
      const uniqueSections = Array.from(new Set(sections));
      const fromDate = resolveFromDate(date_range);

      const dbData = await forTenant(env, tenant, async (client) => {
        const kpiRes = await client.query<{
          order_count: string;
          revenue: string;
        }>(
          `SELECT COUNT(DISTINCT o.order_id) AS order_count,
                  COALESCE(SUM(oi.quantity * oi.unit_price), 0)::NUMERIC(12,2) AS revenue
           FROM public.orders o
           JOIN public.order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
           WHERE o.org_id = $1
             AND ($2::DATE IS NULL OR o.order_date >= $2::DATE)`,
          [tenant.orgId, fromDate]
        );

        const totalOrders = Number(kpiRes.rows[0]?.order_count ?? 0);
        const totalRevenue = Number(kpiRes.rows[0]?.revenue ?? 0);

        const monthRes = await client.query<{ label: string; value: string }>(
          `SELECT TO_CHAR(o.order_date, 'YYYY-MM') AS label,
                  SUM(oi.quantity * oi.unit_price)::NUMERIC(12,2) AS value
           FROM public.orders o
           JOIN public.order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
           WHERE o.org_id = $1
             AND ($2::DATE IS NULL OR o.order_date >= $2::DATE)
           GROUP BY 1
           ORDER BY 1`,
          [tenant.orgId, fromDate]
        );

        const prodRes = await client.query<{ label: string; value: string }>(
          `SELECT p.name AS label,
                  SUM(oi.quantity * oi.unit_price)::NUMERIC(12,2) AS value
           FROM public.orders o
           JOIN public.order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
           JOIN public.products p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
           WHERE o.org_id = $1
             AND ($2::DATE IS NULL OR o.order_date >= $2::DATE)
           GROUP BY p.name
           ORDER BY value DESC
           LIMIT 6`,
          [tenant.orgId, fromDate]
        );

        const custRes = await client.query<{ label: string; value: string }>(
          `SELECT c.name AS label,
                  SUM(oi.quantity * oi.unit_price)::NUMERIC(12,2) AS value
           FROM public.customers c
           JOIN public.orders o ON o.org_id = c.org_id AND o.customer_id = c.customer_id
           JOIN public.order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
           WHERE c.org_id = $1
             AND ($2::DATE IS NULL OR o.order_date >= $2::DATE)
           GROUP BY c.name
           ORDER BY value DESC
           LIMIT 6`,
          [tenant.orgId, fromDate]
        );

        const ordRes = await client.query<{
          order_id: string;
          order_date: string;
          customer_name: string;
          order_total: string;
        }>(
          `SELECT o.order_id, o.order_date, c.name AS customer_name,
                  SUM(oi.quantity * oi.unit_price)::NUMERIC(12,2) AS order_total
           FROM public.orders o
           JOIN public.customers c ON c.org_id = o.org_id AND c.customer_id = o.customer_id
           JOIN public.order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
           WHERE o.org_id = $1
             AND ($2::DATE IS NULL OR o.order_date >= $2::DATE)
           GROUP BY o.order_id, o.order_date, c.name
           ORDER BY o.order_id DESC
           LIMIT 15`,
          [tenant.orgId, fromDate]
        );

        const topProducts = prodRes.rows.map((r) => ({
          label: r.label,
          value: Number(r.value),
        }));
        const topCustomers = custRes.rows.map((r) => ({
          label: r.label,
          value: Number(r.value),
        }));
        const monthly = monthRes.rows.map((r) => ({
          label: r.label,
          value: Number(r.value),
        }));

        return {
          kpis: {
            totalOrders,
            totalRevenue,
            avgOrder: totalOrders > 0 ? Number((totalRevenue / totalOrders).toFixed(2)) : 0,
            topProduct: topProducts[0]?.label ?? "—",
          },
          monthly,
          topProducts,
          topCustomers,
          orders: ordRes.rows.map((r) => ({
            ...r,
            order_total: Number(r.order_total),
          })),
        };
      });

      let draft: { customer_id: string; itemCount: number } | null | undefined;
      if (uniqueSections.includes("draft")) {
        const stub = getUserStateStub(env, tenant.orgId, authCtx.userId);
        const d = await stub.viewDraft();
        draft = d ? { customer_id: d.customer_id, itemCount: d.items.length } : null;
      }

      const payload = {
        title,
        sections: uniqueSections,
        group_by,
        date_range,
        ...dbData,
        ...(uniqueSections.includes("draft") ? { draft } : {}),
      };

      return {
        content: [
          {
            type: "text",
            text: `Composed "${title}" dashboard (${date_range}, grouped by ${group_by}) — ${dbData.kpis.totalOrders} orders, $${dbData.kpis.totalRevenue.toFixed(2)}.`,
          },
        ],
        structuredContent: payload,
      };
    }
  );
}
