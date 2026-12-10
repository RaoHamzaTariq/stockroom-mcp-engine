# Step 13: Durable Jobs with Cloudflare Workflows

**Deployed MCP Server URL:** `https://learn-mcp-step-13.raohamza6767.workers.dev/mcp`  
**Auth Database:** Cloudflare D1 (`learn-mcp-step-13-auth`, Better Auth + Organizations)  
**Business Database:** Neon Postgres (`step-13` database on general branch) via Cloudflare Hyperdrive (`HYPERDRIVE`, query caching OFF)  
**Workflow:** `GenerateSalesReportWorkflow` (`SALES_REPORT_WORKFLOW`)  
**Per-Company Settings Store:** Cloudflare Workers KV (`SETTINGS`)

---

## 1. Executive Summary
Step 13 adds **durable, multi-stage execution** to the Stockroom MCP server using **Cloudflare Workflows** (`GenerateSalesReportWorkflow`). Long-running jobs like generating a year-end sales report and waiting for manager approval cannot fit in a single Worker request or in-memory state. Workflows persist each `step.do` result, automatically retry failed steps, and pause cleanly on `step.waitForEvent` without consuming CPU.

---

## 2. Schema & Workflow Design (`db/migrations/009_sales_reports.sql`, `src/report-workflow.ts`)
- **`public.reports`:** Tracks `(org_id, report_id)` with `user_id`, `year`, `status` (`running`, `awaiting_approval`, `published`, `refused`), `summary` (`JSONB`), `refusal_reason`, and `approved_by`.
- **Row-Level Security:** `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY` on `public.reports`, scoped by `current_setting('app.tenant_id', true)`.
- **Durable Steps (`GenerateSalesReportWorkflow.run`):**
  1. `fetch-and-summarize` (`step.do`): Queries Neon via `forTenant` for monthly revenue, top 5 products, and top 5 customers for the target year.
  2. `save-draft-report` (`step.do`): Upserts the summary into `public.reports` (`status = 'awaiting_approval'`) using `ON CONFLICT (org_id, report_id) DO UPDATE` so retries are idempotent.
  3. `wait-for-approval` (`step.waitForEvent`): Pauses up to 7 days for `{ type: "report-approved", payload: { approverUserId } }`.
  4. `publish-report` (`step.do`): Re-checks D1 membership for the starter and `admin`/`owner` role for the approver; marks `published` if valid, or `refused` with a reason if either lost access.

---

## 3. MCP Tools (`src/report-tools.ts`)
- **`start_sales_report`:** Enforces the Step 11 rate limit, inserts a `running` row in `public.reports`, creates a `SALES_REPORT_WORKFLOW` instance, and returns `report_id` immediately.
- **`get_report_status` (`readOnlyHint: true`):** Reads the report from Neon (scoped to `tenant.orgId`) and queries `SALES_REPORT_WORKFLOW.get(report_id).status()`.
- **`approve_report`:** Admin/owner-only tool that sends the `report-approved` event to the Workflow instance.

---

## 4. Security, Isolation & Edge Cases
- **Role Re-Check Before Publish:** Even if a user was an admin when `approve_report` was called, `publish-report` re-verifies D1 roles right before publishing.
- **Tenant Isolation:** `get_report_status` and `approve_report` scope all queries by `tenant.orgId` and `forTenant`.

---

## 5. Real-World Scenarios & Client Verification

### Scenario A: Report Generation & Approval (Company A — ChatGPT & Company B — Claude)
- **Prompt 1:** *"Start a 2026 sales report for our company."* → returned `report_id` immediately.
- **Prompt 2:** *"Check the status of report `<report_id>`."* → returned `awaiting_approval` with the computed summary.
- **Prompt 3:** *"Approve report `<report_id>`."* → sent `report-approved` event, and `get_report_status` confirmed `status: "published"`.
