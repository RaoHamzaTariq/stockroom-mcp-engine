# Step 19: Generative UI: An Intent-Driven Sales Dashboard

**Deployed MCP Server URL:** `https://learn-mcp-step-19.raohamza6767.workers.dev/mcp`  
**Auth Database:** Cloudflare D1 (`learn-mcp-step-13-auth`, Better Auth + Organizations, shared across steps)  
**Business Database:** Neon Postgres (`step-15` database on general branch, reused Hyperdrive `HYPERDRIVE`, query caching OFF)  
**UI Standard:** MCP Apps (`@modelcontextprotocol/ext-apps`) — Electric Lime + Zinc theme  
**Per-Company Settings Store:** Cloudflare Workers KV (`SETTINGS`)

---

## 1. Executive Summary
Step 19 implements **approved-parts generative UI**: instead of fixed one-widget-per-tool screens or unsafe model-written HTML, `compose_dashboard` lets the model compose a tailored **SalesDashboard** (`ui://sales-dashboard`) from server-validated sections (`kpis`, `chart`, `orders`, `draft`) backed by live Neon Postgres data and `UserState` Durable Object state.

---

## 2. Composable Dashboard & Interactive Filters (`widgets/sales-dashboard/App.tsx`, `src/tools/dashboard-tools.ts`)
- **4 KPI Cards:** `Total Revenue`, `Orders`, `Avg Order`, and `Top Product`.
- **Multiple Charts:** Vertical **Monthly Revenue Trend** bar chart, **Top Products (% Share)** horizontal bars, and **Top Customers** leaderboard.
- **Interactive Filter Bar:** Live `Month` / `Product` / `Customer` grouping pills and `All time` / `YTD` / `Last 90d` date-range selector calling `compose_dashboard` via `app.callServerTool`, plus client-side search on the **Orders Table**.
- **Active Draft Card:** Reads the caller's in-progress draft from `UserState` Durable Object.

---

## 3. Retrospective: Generative UI vs. Fixed UI
- **Where Generative UI Excels:** Broad manager questions (*"How did we do this year?"*) where combining KPIs, charts, and tables in one view beats navigating separate screens.
- **Where Fixed UI Is Better:** Structured workflows like **OrderForm** (strict field validation) or **TaskStatus** (predictable milestone tracking) benefit from fixed, single-purpose screens.

---

## 4. Real-World Scenarios & Client Verification

### Scenario A: Intent-Driven Dashboard (Company A — ChatGPT & Company B — Claude)
- **Prompt:** *"How did we do this year? Show KPIs, monthly chart, and recent orders."*
- **Behaviour:** Both **Claude** and **ChatGPT** rendered the Electric Lime **SalesDashboard** widget with live filters, multiple charts, and tenant-isolated Neon data.
