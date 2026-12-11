---
name: monthly-sales-review
description: Prepare a monthly or annual sales review using Stockroom's sales tools, MCP App widgets, and durable report tasks, then summarize revenue trends, top products, recent orders, and actionable recommendations.
---

# Monthly & Annual Sales Review Playbook

When the user asks for a sales review, revenue report, performance summary, or report task, follow this playbook.

## 1. Choose the Right Tool & Widget
See [references/widgets.md](references/widgets.md) for the full widget mapping:
- **Always prefer widget-linked tools** so the user sees interactive screens in chat instead of plain text:
  - `get_sales_summary` → **SalesChart** (`ui://sales-chart`)
  - `list_orders` → **OrdersTable** (`ui://orders-table`)
  - `show_order_form` → **OrderForm** (`ui://order-form`)
  - `generate_sales_report` → **TaskStatus** (`ui://task-status`)
- **Use MCP App widgets only:** Let the MCP server's widgets render the interactive UI—do not recreate duplicate charts, tables, or HTML/React artifacts in your own reply.
- **Report tasks:** Always prefer `generate_sales_report` over `start_sales_report` when starting a year-end sales report task. Only use `start_sales_report` if `generate_sales_report` is unavailable.

## 2. Monthly Sales Review Sequence
1. **Pull revenue trends:** Call `get_sales_summary` with `group_by: "month"` to render the **SalesChart** widget.
2. **Identify top products:** Call `get_sales_summary` with `group_by: "product"` to highlight top-performing products.
3. **Inspect recent orders:** Call `list_orders` (optionally filtered by `from_date` and `to_date`) to render the **OrdersTable** widget.
4. **Check company playbook (if available):** If `company-playbook` is loaded, compare results against the company's stated sales targets and follow its sign-off steps.

## 3. Annual Report Task Lifecycle
1. **Start:** Call `generate_sales_report` with `year` to launch the durable Workflow and display **TaskStatus**.
2. **Check / Refresh:** Use `get_report_status` (or the **Refresh** button in **TaskStatus**) to inspect progress (`running` → `awaiting_approval` → `published`).
3. **Approve:** When an admin/owner approves, call `approve_report` with `report_id`.
4. **Cancel:** If the user cancels a running/awaiting report, call `cancel_sales_report` with `report_id`.

## 4. Executive Summary Format
- State total revenue and order count for the period.
- Highlight the top product(s) and any notable month-over-month change.
- Provide 2–3 concise, actionable recommendations grounded in the numbers returned by the tools.
