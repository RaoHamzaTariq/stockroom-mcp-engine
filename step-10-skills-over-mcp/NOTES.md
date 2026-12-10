# Step 10: Skills over MCP

**Deployed MCP Server URL:** `https://learn-mcp-step-10.raohamza6767.workers.dev/mcp`  
**Auth Database:** Cloudflare D1 (`learn-mcp-step-10-auth`, Better Auth + Organizations)  
**Business Database:** Neon Postgres (`step-10` database on general branch) via Cloudflare Hyperdrive (`HYPERDRIVE`, query caching OFF)  
**Skills Extension:** `@modelcontextprotocol/server/ext/skills` (`io.modelcontextprotocol/skills`)  
**Per-Company Settings Store:** Cloudflare Workers KV (`SETTINGS`)

---

## 1. Executive Summary
Step 10 ships **packaged know-how (skills)** alongside the Stockroom MCP server's tools and widgets using the **Skills over MCP** extension (`@modelcontextprotocol/server/ext/skills`). Instead of bloating tool descriptions with multi-step procedures, the server exposes a shared `monthly-sales-review` skill for all tenants and a dynamically built `company-playbook` skill for each signed-in company.

Because the server authenticates every caller via Better Auth and `resolveTenantContext`, `company-playbook` is tailored to the caller's organization (`tenant.orgId`) and never leaks across tenants.

---

## 2. Schema & Playbook Storage (`db/migrations/007_company_playbooks.sql`)
- **`public.company_playbooks`:**
  - `org_id TEXT PRIMARY KEY`
  - `sales_targets TEXT NOT NULL DEFAULT ''`
  - `product_terms TEXT NOT NULL DEFAULT ''`
  - `sign_off_steps TEXT NOT NULL DEFAULT ''`
  - `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- **Row-Level Security:**
  - `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY` on `public.company_playbooks`.
  - `USING (org_id = current_setting('app.tenant_id', true))` and matching `WITH CHECK`.
  - `mcp_connector` granted `SELECT, INSERT, UPDATE, DELETE`; `TRUNCATE` revoked from `mcp_connector` and `PUBLIC`.

---

## 3. MCP Skills & Admin Tool (`src/skills.ts`)

### 3.1 Shared Skill: `skill://monthly-sales-review`
- Stored in `skills/monthly-sales-review/SKILL.md` and served via `SkillsExtension`.
- Guides the model through:
  1. `get_sales_summary` (`group_by: "month"`) → renders **SalesChart**.
  2. `get_sales_summary` (`group_by: "product"`) → highlights top products.
  3. `list_orders` → renders **OrdersTable**.
  4. `company-playbook` (if loaded) → checks company targets and sign-off rules.
  5. Writing a concise executive summary with grounded recommendations.

### 3.2 Per-Company Skill: `skill://company-playbook`
- Loaded per request from `public.company_playbooks` via `forTenant(env, tenant, ...)`.
- Built with `skillEntry("skill://company-playbook", { "SKILL.md": ... })` so file digests automatically change whenever playbook settings are updated, prompting clients to re-approve changed content.

### 3.3 Admin-Only Tool: `update_company_playbook`
- Enforces `tenant.role === "admin" || tenant.role === "owner"`; non-admin members receive `isError: true` (`Forbidden`).
- Validates `sales_targets`, `product_terms`, and `sign_off_steps` with Zod (`max(300)` each) and writes using `tenant.orgId` (never an `org_id` from tool input).

---

## 4. Security, Isolation & Edge Cases
- **Prompt Injection Defense:** Admin-supplied playbook fields are rendered strictly as **quoted reference data** (`> ...`) under `## Sales Targets (Data)`, `## Product Terms (Data)`, and `## Sign-Off Steps (Data)`—never as raw instructions.
- **Cross-Tenant Isolation:** Each request builds its `SkillCatalog` / `SkillSource` from `tenant.orgId` inside `forTenant`, ensuring Company A never sees Company B's playbook through `skills/list`, `skills/get`, or `resources/read`.
- **Unit Tests (`test/skills.test.ts`):** Verifies quoted-data rendering (including injection strings) and digest changes when playbook values change.

---

## 5. Real-World Scenarios & Client Verification

### Scenario A: Shared Monthly Sales Review
- **Prompt:** *"Prepare a monthly sales review for our company."*
- **Behaviour:** The model follows `monthly-sales-review`, calling `get_sales_summary` and `list_orders` and rendering the Step 09 widgets alongside the narrative summary.

### Scenario B: Per-Company Playbook & Admin Role Check
- **Setup:** Company A (`personal-wSioGeD9O8i1nWtBdl0Bpmzincn32UjU`, ChatGPT) and Company B (`personal-FWGfqA4QT2PxgPooMiOyyDBOlCktv0it`, Claude) each have distinct `company_playbooks` and sales rows in Neon `step-10`.
- **Behaviour:** `update_company_playbook` updates only the caller's company; `company-playbook` surfaces each company's own targets, terms, and sign-off steps.
- **Troubleshooting:** Pointed `wrangler.jsonc` `hyperdrive[0].id` to the dedicated `learn-mcp-step-10-db` config (`--caching-disabled=true`), applied `007_company_playbooks.sql`, and seeded both `personal-<user_id>` orgs.
