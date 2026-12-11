import type { McpServer } from "@modelcontextprotocol/server";
import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
import type { AuthContext } from "../auth/auth";
import { forTenant } from "../db/db";
import { enforceWriteRateLimit } from "./draft-tools";
import type { ReportSummary } from "../workers/report-workflow";
import type { TenantContext } from "../auth/tenant";
import { TASK_STATUS_HTML } from "../widget-bundles";

const TASK_STATUS_URI = "ui://task-status";

export function registerReportTools(
  server: McpServer,
  env: Env,
  authCtx: AuthContext,
  tenant: TenantContext
) {
  registerAppResource(
    server,
    "Task Status",
    TASK_STATUS_URI,
    { description: "Live status and summary for a long-running sales report task." },
    async () => ({
      contents: [
        {
          uri: TASK_STATUS_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: TASK_STATUS_HTML,
        },
      ],
    })
  );

  registerAppTool(
    server,
    "generate_sales_report",
    {
      description:
        "Primary tool to generate a year-end sales report for your company. Starts a long-running Workflow task and displays the interactive TaskStatus widget. Use this whenever the user asks to generate, create, or run a sales report.",
      inputSchema: {
        year: z.number().int().min(2000).max(2100),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
      _meta: { ui: { resourceUri: TASK_STATUS_URI } },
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
            text: `Started sales report task ${reportId} for ${year}.`,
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
    "cancel_sales_report",
    {
      description:
        "Cancel a running sales report task (terminates the Workflow instance if it belongs to your company). Requires confirm: 'CONFIRM'.",
      inputSchema: {
        report_id: z.string().min(1).max(120),
        confirm: z.literal("CONFIRM"),
      },
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    async ({ report_id }) => {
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
          content: [{ type: "text", text: `Task ${report_id} not found.` }],
        };
      }

      try {
        const instance = await env.SALES_REPORT_WORKFLOW.get(report_id);
        await instance.terminate();
      } catch {
        // Instance may already be finished
      }

      await forTenant(env, tenant, async (client) => {
        await client.query(
          `UPDATE public.reports SET status = 'cancelled', updated_at = NOW()
           WHERE org_id = $1 AND report_id = $2`,
          [tenant.orgId, report_id]
        );
      });

      return {
        content: [{ type: "text", text: `Cancelled task ${report_id}.` }],
        structuredContent: { report_id, status: "cancelled" },
      };
    }
  );
  server.registerTool(
    "start_sales_report",
    {
      description:
      "Fallback only (prefer generate_sales_report so the TaskStatus widget renders): start a durable Workflow to generate a year-end sales report.",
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

        const summaryText = report.summary
          ? `Report ${report.report_id} (${report.year}) status: ${report.status} — ${report.summary.totalOrders} orders, $${Number(report.summary.totalRevenue).toFixed(2)}.`
          : `Report ${report.report_id} (${report.year}) status: ${report.status}.`;

        return {
          content: [{ type: "text", text: summaryText }],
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
