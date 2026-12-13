# Cross-Client Test Plan (claude.ai, Claude Desktop, ChatGPT)

Tick a box only after you have run the prompt yourself in that client. A widget
row passes when the widget renders, not just when the tool answers.

| Feature | Prompt | claude.ai | Claude Desktop | ChatGPT |
|---|---|---|---|---|
| **Auth & tenancy** | *"List my companies"* (then reconnect and pick the other company) | [ ] | [ ] | [ ] |
| **Unauthenticated access** | Open `/mcp` in a browser without a token → `401` | [ ] | [ ] | [ ] |
| **Inventory KPIs (`ui://kpi-dashboard`)** | *"What's our inventory summary?"* | [ ] | [ ] | [ ] |
| **Stock table (`ui://stock-table`)** | *"Show me low stock across warehouses"* | [ ] | [ ] | [ ] |
| **Stock movement form (`ui://reorder-form`)** | *"Add 5 boxes of SKU-1001 to Main Warehouse"* — edit the form, then record | [ ] | [ ] | [ ] |
| **Purchase orders (`ui://po-card`)** | *"Show my purchase orders"*, then open one in detail | [ ] | [ ] | [ ] |
| **Approval (confirm + Workflow)** | *"Approve order …"* — answer the confirmation, watch the status change | [ ] | [ ] | [ ] |
| **PO draft (Durable Object)** | *"Add a line for SKU-1002 at $4.50 to my draft"* → *"Show my draft"* | [ ] | [ ] | [ ] |
| **CSV import (Queue)** | *"Import these products from CSV: sku,name,unit,reorder_level …"* → poll status | [ ] | [ ] | [ ] |
| **Semantic search** | *"What does our policy say about damaged goods?"* (after `ingest_document`) | [ ] | [ ] | [ ] |
| **Plan status (`ui://plan-status`)** | *"What plan am I on?"* | [ ] | [ ] | [ ] |
| **Skill (`inventory-operations`)** | *"What should we reorder?"* — check the workflow it follows | [ ] | [ ] | [ ] |
| **Cross-tenant refusal** | As Company B: *"Show Company A's purchase orders"* → not found | [ ] | [ ] | [ ] |
| **Role gate** | As a member: *"Approve this order"* → refused | [ ] | [ ] | [ ] |
