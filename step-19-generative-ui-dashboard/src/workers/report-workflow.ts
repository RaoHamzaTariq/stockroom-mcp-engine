import {
  WorkflowEntrypoint,
  type WorkflowEvent,
  type WorkflowStep,
} from "cloudflare:workers";
import { forTenant } from "../db/db";
import type { TenantContext } from "../auth/tenant";

export interface ReportWorkflowParams {
  orgId: string;
  tier: TenantContext["tier"];
  userId: string;
  reportId: string;
  year: number;
}

export interface ReportSummary {
  year: number;
  totalOrders: number;
  totalRevenue: number;
  byMonth: Array<{ period: string; revenue: number }>;
  topProducts: Array<{ name: string; revenue: number }>;
  topCustomers: Array<{ name: string; total_spent: number }>;
}

async function isMember(
  env: Env & { DB: D1Database },
  orgId: string,
  userId: string
): Promise<boolean> {
  if (orgId === `personal-${userId}`) return true;
  const row = await env.DB.prepare(
    `SELECT role FROM member WHERE organization_id = ? AND user_id = ? LIMIT 1`
  )
    .bind(orgId, userId)
    .first<{ role: string }>();
  return Boolean(row);
}

async function isAdmin(
  env: Env & { DB: D1Database },
  orgId: string,
  userId: string
): Promise<boolean> {
  if (orgId === `personal-${userId}`) return true;
  const row = await env.DB.prepare(
    `SELECT role FROM member WHERE organization_id = ? AND user_id = ? LIMIT 1`
  )
    .bind(orgId, userId)
    .first<{ role: string }>();
  return Boolean(row && (row.role === "admin" || row.role === "owner"));
}

export class GenerateSalesReportWorkflow extends WorkflowEntrypoint<
  Env & { DB: D1Database },
  ReportWorkflowParams
> {
  async run(
    event: WorkflowEvent<ReportWorkflowParams>,
    step: WorkflowStep
  ): Promise<{ status: string; reportId: string }> {
    const { orgId, tier, userId, reportId, year } = event.payload;

    const summary = await step.do("fetch-and-summarize", async () => {
      return forTenant(this.env, { orgId, tier }, async (client) => {
        const monthRes = await client.query<{
          period: string;
          order_count: string;
          revenue: string;
        }>(
          `SELECT TO_CHAR(o.order_date, 'YYYY-MM') AS period,
                  COUNT(DISTINCT o.order_id) AS order_count,
                  SUM(oi.quantity * oi.unit_price)::NUMERIC(12,2) AS revenue
           FROM public.orders o
           JOIN public.order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
           WHERE o.org_id = $1
             AND EXTRACT(YEAR FROM o.order_date) = $2
           GROUP BY 1
           ORDER BY 1`,
          [orgId, year]
        );

        const prodRes = await client.query<{ name: string; revenue: string }>(
          `SELECT p.name,
                  SUM(oi.quantity * oi.unit_price)::NUMERIC(12,2) AS revenue
           FROM public.orders o
           JOIN public.order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
           JOIN public.products p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
           WHERE o.org_id = $1
             AND EXTRACT(YEAR FROM o.order_date) = $2
           GROUP BY p.name
           ORDER BY revenue DESC
           LIMIT 5`,
          [orgId, year]
        );

        const custRes = await client.query<{ name: string; total_spent: string }>(
          `SELECT c.name,
                  SUM(oi.quantity * oi.unit_price)::NUMERIC(12,2) AS total_spent
           FROM public.orders o
           JOIN public.order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
           JOIN public.customers c ON c.org_id = o.org_id AND c.customer_id = o.customer_id
           WHERE o.org_id = $1
             AND EXTRACT(YEAR FROM o.order_date) = $2
           GROUP BY c.name
           ORDER BY total_spent DESC
           LIMIT 5`,
          [orgId, year]
        );

        const byMonth = monthRes.rows.map((r) => ({
          period: r.period,
          revenue: Number(r.revenue),
        }));
        const totalOrders = monthRes.rows.reduce(
          (sum, r) => sum + Number(r.order_count),
          0
        );
        const totalRevenue = byMonth.reduce((sum, m) => sum + m.revenue, 0);

        const result: ReportSummary = {
          year,
          totalOrders,
          totalRevenue: Number(totalRevenue.toFixed(2)),
          byMonth,
          topProducts: prodRes.rows.map((r) => ({
            name: r.name,
            revenue: Number(r.revenue),
          })),
          topCustomers: custRes.rows.map((r) => ({
            name: r.name,
            total_spent: Number(r.total_spent),
          })),
        };
        return result;
      });
    });

    await step.do("save-draft-report", async () => {
      await forTenant(this.env, { orgId, tier }, async (client) => {
        await client.query(
          `INSERT INTO public.reports (org_id, report_id, user_id, year, status, summary, updated_at)
           VALUES ($1, $2, $3, $4, 'awaiting_approval', $5::jsonb, NOW())
           ON CONFLICT (org_id, report_id) DO UPDATE SET
             status = 'awaiting_approval',
             summary = EXCLUDED.summary,
             updated_at = NOW()`,
          [orgId, reportId, userId, year, JSON.stringify(summary)]
        );
      });
    });

    const approval = await step.waitForEvent<{ approverUserId: string }>(
      "wait-for-approval",
      { type: "report-approved", timeout: "7 days" }
    );

    const finalStatus = await step.do("publish-report", async () => {
      const approverId = approval.payload.approverUserId;
      const [starterOk, approverOk] = await Promise.all([
        isMember(this.env, orgId, userId),
        isAdmin(this.env, orgId, approverId),
      ]);

      if (!starterOk || !approverOk) {
        const reason = !starterOk
          ? "Report starter is no longer a member of this company."
          : "Approver is no longer an admin or owner of this company.";
        await forTenant(this.env, { orgId, tier }, async (client) => {
          await client.query(
            `UPDATE public.reports
             SET status = 'refused', refusal_reason = $3, updated_at = NOW()
             WHERE org_id = $1 AND report_id = $2`,
            [orgId, reportId, reason]
          );
        });
        return "refused";
      }

      await forTenant(this.env, { orgId, tier }, async (client) => {
        await client.query(
          `UPDATE public.reports
           SET status = 'published', approved_by = $3, updated_at = NOW()
           WHERE org_id = $1 AND report_id = $2`,
          [orgId, reportId, approverId]
        );
      });
      return "published";
    });

    return { status: finalStatus, reportId };
  }
}
