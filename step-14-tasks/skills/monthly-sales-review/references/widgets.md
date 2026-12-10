# Stockroom MCP App Widgets Reference

Prefer the widget-linked tools below whenever the user asks for reports, charts, tables, or forms:

- **Sales Report Task (`generate_sales_report` → `ui://task-status`):** Always prefer `generate_sales_report` over `start_sales_report` so the user gets the live **TaskStatus** widget with a Refresh button. Only use `start_sales_report` as a fallback if `generate_sales_report` is unavailable.
- **Sales Chart (`get_sales_summary` → `ui://sales-chart`):** Use for monthly, product, or customer revenue charts.
- **Orders Table (`list_orders` → `ui://orders-table`):** Use for browsing and paginating recent orders.
- **Order Form (`show_order_form` → `ui://order-form`):** Use when the user wants to enter a new order interactively.
