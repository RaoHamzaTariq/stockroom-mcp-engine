import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { AuthContext } from "./auth";
import { forTenant } from "./db";
import { enforceWriteRateLimit } from "./draft-tools";
import type { ReportSummary } from "./report-workflow";
import type { TenantContext } from "./tenant";

export function registerReportTools(
  server: McpServer,
  env: Env,
  authCtx: AuthContext,
  tenant: TenantContext
) {
  server.registerTool(
    "start_sales_report",
    {
      description:
        "Start a durable Workflow to generate a year-end sales report for your company. Returns a report_id immediately; check progress with get_report_status.",
      inputSchema: {
        year: z.number().int().min(2000).max(2100),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async ({ year }) => {
      const limited = await enforceWriteRateLimit(
        env,
        tenant.orgId,
        authCtx.userId
      );
      if (limited) return limited;

      const reportId = `RPT-${year}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

      await forTenant(env, tenant, async (client) => {
        await client.query(
          `INSERT INTO public.reports (org_id, report_id, user_id, year, status)
           VALUES ($1, $2, $3, $4, 'running')`,
          [tenant.orgId, reportId, authCtx.userId, year]
        );
      });

      await env.SALES_REPORT_WORKFLOW.create({
        id: reportId,
        params: {
          orgId: tenant.orgId,
          tier: tenant.tier,
          userId: authCtx.userId,
          reportId,
          year,
        },
      });

      return {
        content: [
          {
            type: "text",
            text: `Started sales report Workflow ${reportId} for ${year}. Use get_report_status to check progress.`,
          },
        ],
        structuredContent: {
          report_id: reportId,
          year,
          status: "running",
        },
      };
    }
  );

  server.registerTool(
    "get_report_status",
    {
      description:
        "Check the status of a sales report Workflow (running, awaiting_approval, published, or refused) and view its summary.",
      inputSchema: {
        report_id: z.string().min(1),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ report_id }) => {
      const report = await forTenant(env, tenant, async (client) => {
        const { rows } = await client.query<{
          report_id: string;
          year: number;
          status: string;
          summary: ReportSummary | null;
          refusal_reason: string | null;
          approved_by: string | null;
        }>(
          `SELECT report_id, year, status, summary, refusal_reason, approved_by
           FROM public.reports
           WHERE org_id = $1 AND report_id = $2`,
          [tenant.orgId, report_id]
        );
        return rows[0] ?? null;
      });

      if (!report) {
        return {
          isError: true,
          content: [{ type: "text", text: `Report ${report_id} not found.` }],
        };
      }

      let workflowStatus: string | undefined;
      try {
        const instance = await env.SALES_REPORT_WORKFLOW.get(report_id);
        const st = await instance.status();
        workflowStatus = st.status;
      } catch {
        workflowStatus = undefined;
      }

      const payload = {
        ...report,
        workflowStatus,
      };

      return {
        content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
        structuredContent: payload,
      };
    }
  );

  server.registerTool(
    "approve_report",
    {
      description:
        "Admin-only: approve and publish a sales report that is awaiting approval.",
      inputSchema: {
        report_id: z.string().min(1),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async ({ report_id }) => {
      if (tenant.role !== "admin" && tenant.role !== "owner") {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "Forbidden: only company admins or owners can approve reports.",
            },
          ],
        };
      }

      const report = await forTenant(env, tenant, async (client) => {
        const { rows } = await client.query<{ status: string }>(
          `SELECT status FROM public.reports WHERE org_id = $1 AND report_id = $2`,
          [tenant.orgId, report_id]
        );
        return rows[0] ?? null;
      });

      if (!report) {
        return {
          isError: true,
          content: [{ type: "text", text: `Report ${report_id} not found.` }],
        };
      }

      const instance = await env.SALES_REPORT_WORKFLOW.get(report_id);
      await instance.sendEvent({
        type: "report-approved",
        payload: { approverUserId: authCtx.userId },
      });

      return {
        content: [
          {
            type: "text",
            text: `Sent approval event for report ${report_id}. Check get_report_status in a few seconds to confirm publication.`,
          },
        ],
        structuredContent: {
          report_id,
          approvalSent: true,
        },
      };
    }
  );
}
