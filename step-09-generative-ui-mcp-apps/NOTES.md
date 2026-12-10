# Step 09: Generative UI with MCP Apps

**Deployed MCP Server URL:** `https://learn-mcp-step-09.raohamza6767.workers.dev/mcp`  
**Auth Database:** Cloudflare D1 (`learn-mcp-step-09-auth`, Better Auth + Organizations)  
**Business Database:** Neon Postgres (`step-09` database on general branch) via Cloudflare Hyperdrive (`HYPERDRIVE`, query caching OFF)  
**UI Standard:** MCP Apps (`@modelcontextprotocol/ext-apps`) + React 19 + Vite (`vite-plugin-singlefile`)  
**Per-Company Settings Store:** Cloudflare Workers KV (`SETTINGS`)

---

## 1. Executive Summary
Step 09 gives the Stockroom MCP server an interactive user interface inside **Claude** and **ChatGPT** using **MCP Apps**—the open MCP extension for UI. Rather than using client-specific APIs (such as `window.openai`) or building a separate web app, the server registers self-contained React/HTML/CSS bundles as `ui://` resources and links tools to them via `_meta.ui.resourceUri`.

Every UI-linked tool also returns a concise text summary and `structuredContent` so non-UI clients or fallback views still receive a complete, useful answer.

---

## 2. Widget Build & Bundling (`widgets/build.mjs`)
- **Sandboxed Iframe Requirement:** Hosts render MCP Apps inside a sandboxed iframe that blocks external CDN `<script>` tags.
- **Single-File Output:** `npm run build:widgets` runs Vite with `@vitejs/plugin-react` and `vite-plugin-singlefile` to compile each widget (`orders-table.html`, `sales-chart.html`, `order-form.html`) into a self-contained HTML string exported from `src/widget-bundles.ts`.
- **Pre-Deploy Hook:** `npm run deploy` runs `npm run build:widgets && wrangler deploy` so deployed Workers always serve the latest widget bundles.

---

## 3. UI Resources & Linked Tools (`src/sales-tools.ts`)

### 3.1 `ui://orders-table` ← `list_orders` (`readOnlyHint: true`)
- Renders an interactive **OrdersTable** (`widgets/orders-table.tsx`) showing `order_id`, `order_date`, `customer_name`, and `order_total` scoped to `tenant.orgId`.
- Supports cursor pagination: clicking **Load more** calls `app.callServerTool({ name: "list_orders", arguments: { cursor, limit: 20 } })` through the host as the signed-in user.

### 3.2 `ui://sales-chart` ← `get_sales_summary` (`readOnlyHint: true`)
- Renders an accessible **SalesChart** (`widgets/sales-chart.tsx`) horizontal bar chart grouped by `month`, `product`, or `customer`, using ARIA `progressbar` attributes and tabular numerals.

### 3.3 `ui://order-form` ← `show_order_form` (`readOnlyHint: true`)
- Opens an interactive **OrderForm** (`widgets/order-form.tsx`) with dynamic line items (`product_id`, `quantity`).
- Submitting the form calls `app.callServerTool({ name: "create_order", arguments: ... })` through the host, enforcing server-side validation, tenant context, and `FORCE ROW LEVEL SECURITY`.

---

## 4. Security, Theming & Accessibility (`widgets/shared.css`)
- **XSS Prevention:** All untrusted database values (`customer_name`, `order_id`) are rendered as React text—never `innerHTML`.
- **Host Theming:** Uses host CSS variables (`--color-background-primary`, `--color-text-primary`, `--color-accent-primary`, etc.) with light/dark `prefers-color-scheme` fallbacks.
- **Impeccable Craft Polish:** Tabular numerals (`.tabular`), `.data-table` hover states, keyboard `:focus-visible` outlines, custom scrollbars, and accessible error/success banners.

---

## 5. Real-World Scenarios & Client Verification

### Scenario A: Cross-Tenant Isolation in ChatGPT & Claude
- **Setup:** Seeded Company A (`personal-KyZEo4t3jolUUCAypBDqipVYRp9a1heN`, ChatGPT) and Company B (`personal-qd4nyE2tBARCAoOtFWJ77xvPpRso0Lpm`, Claude) in Neon `step-09`.
- **Behaviour:** Both **ChatGPT** and **Claude** connected to `https://learn-mcp-step-09.raohamza6767.workers.dev/mcp` and rendered `OrdersTable` and `SalesChart` inline with each account's isolated company data.

### Scenario B: Hyperdrive & Org ID Troubleshooting
- **Hyperdrive:** Initially `wrangler.jsonc` pointed to Step 08's Hyperdrive ID, returning 0 rows until a dedicated `learn-mcp-step-09-db` Hyperdrive config (`--caching-disabled=true`) was created and deployed.
- **Org IDs:** `resolveTenantContext` defaults each user to `personal-<user_id>`, so seeding those exact IDs in Neon populated both accounts immediately.
