# Step 14: Long-Running Work with Tasks

**Deployed MCP Server URL:** `https://learn-mcp-step-14.raohamza6767.workers.dev/mcp`  
**Auth Database:** Cloudflare D1 (`learn-mcp-step-13-auth`, Better Auth + Organizations, shared across steps)  
**Business Database:** Neon Postgres (`step-14` database on general branch) via Cloudflare Hyperdrive (`HYPERDRIVE`, query caching OFF)  
**Workflow:** `GenerateSalesReportWorkflow` (`generate-sales-report-step-14`)  
**UI Standard:** MCP Apps (`@modelcontextprotocol/ext-apps`) — Electric Lime + Zinc theme  
**Per-Company Settings Store:** Cloudflare Workers KV (`SETTINGS`)

---

## 1. Executive Summary
Step 14 puts an interactive **MCP Tasks** and **MCP Apps** face on the durable `GenerateSalesReportWorkflow` built in Step 13. `generate_sales_report` starts the Workflow task and renders the **TaskStatus** widget (`ui://task-status`), while `cancel_sales_report` terminates a running Workflow instance after verifying tenant ownership. Step 13's `start_sales_report`, `get_report_status`, and `approve_report` remain as plain-tool fallbacks.

---

## 2. Codebase Organization & Widget Architecture
- **`src/` Subfolders:** Organized into `src/auth/` (`auth.ts`, `auth-pages.ts`, `tenant.ts`), `src/db/` (`db.ts`, `embedder.ts`), `src/tools/` (`sales-tools.ts`, `company-tools.ts`, `policy-tools.ts`, `draft-tools.ts`, `import-tools.ts`, `report-tools.ts`, `skills.ts`), and `src/workers/` (`user-state.ts`, `queue-consumer.ts`, `report-workflow.ts`).
- **Per-Widget Folders (`widgets/`):**
  - `widgets/shared/styles.css` — Electric Lime (`#84cc16` / `#a3e635`) + Zinc palette, `.stat-grid`, `.data-table`, `.badge-*`.
  - `widgets/orders-table/` (`ui://orders-table`)
  - `widgets/sales-chart/` (`ui://sales-chart`)
  - `widgets/order-form/` (`ui://order-form`)
  - `widgets/task-status/` (`ui://task-status`) — Split **Workflow Timeline + Summary** layout with inline **Approve** and **Refresh** buttons.

---

## 3. MCP Tools & Skills (`src/tools/report-tools.ts`, `src/tools/skills.ts`)
- **`generate_sales_report` (`ui://task-status`):** Starts `SALES_REPORT_WORKFLOW` and returns the task handle + **TaskStatus** widget.
- **`cancel_sales_report` (`destructiveHint: true`):** Verifies `tenant.orgId` ownership in `public.reports`, terminates the Workflow instance, and marks `status = 'cancelled'`.
- **`get_report_status` (Fallback):** Returns a 1-line text summary in `content` and full `payload` in `structuredContent` (preventing hosts from drawing duplicate charts from raw JSON).
- **Skill References (`skills/monthly-sales-review/references/widgets.md`):** Guides the model to prefer `generate_sales_report` and MCP App widgets over duplicate artifacts.

---

## 4. Security, Isolation & Edge Cases
- **Task Ownership:** Every `get_report_status`, `approve_report`, and `cancel_sales_report` call scopes queries by `tenant.orgId` so a guessed `report_id` from another company is refused.
- **Unique Workflow Names:** Renamed Step 14's Workflow to `generate-sales-report-step-14` in `wrangler.jsonc` so Step 13's Workflow remains untouched.

---

## 5. Real-World Scenarios & Client Verification

### Scenario A: Task Lifecycle in Claude & ChatGPT (Company A & Company B)
- **Prompt:** *"Create our 2026 annual sales report and show me the live progress screen."*
- **Behaviour:** Both **Claude** and **ChatGPT** rendered the Electric Lime **TaskStatus** widget (`awaiting_approval` → **Approve** → `published`), and `cancel_sales_report` terminated a 2025 test task cleanly (`cancelled`).
- **Client Caching Note:** ChatGPT caches `ui://` resource HTML per connector; refreshing/reconnecting the connector loads the latest widget bundle.
