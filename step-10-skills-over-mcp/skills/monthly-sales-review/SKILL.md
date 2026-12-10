---
name: monthly-sales-review
description: Prepare a monthly sales review using Stockroom's sales tools and widgets, then summarize revenue trends, top products, recent orders, and actionable recommendations.
---

# Monthly Sales Review Playbook

When the user asks for a monthly sales review, performance summary, or executive sales report, follow this sequence:

1. **Pull revenue trends:** Call `get_sales_summary` with `group_by: "month"` so the user sees the **SalesChart** widget for monthly revenue.
2. **Identify top products:** Call `get_sales_summary` with `group_by: "product"` to highlight top-performing products.
3. **Inspect recent orders:** Call `list_orders` (optionally filtered by `from_date` and `to_date` for the target month) so the **OrdersTable** widget displays the underlying orders.
4. **Check company playbook (if available):** If the `company-playbook` skill is loaded, compare results against the company's stated sales targets and follow its sign-off steps.
5. **Write the executive summary:**
   - State total revenue and order count for the period.
   - Highlight the top product(s) and any notable month-over-month change.
   - Provide 2–3 concise, actionable recommendations grounded in the numbers returned by the tools.
