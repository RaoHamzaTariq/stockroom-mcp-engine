# Step 21 Capstone — Stockroom Inventory MCP App

## Submission Summary

- **Worker Name:** `stockroom-inventory`
- **Live MCP Endpoint:** `https://stockroom-inventory.raohamza6767.workers.dev/mcp`
- **GitHub Repository:** `https://github.com/RaoHamzaTariq/stockroom-mcp-engine`
- **D1 Database:** `stockroom-inventory-auth` (`f522d4bd-fea4-45fe-bc63-0b86d4c68534`)
- **Hyperdrive:** `stockroom-inventory-db` (`ff92e67611dd4c0aa9538a9e75ed1796`) → Neon Postgres (`stockroom_app` runtime role with `FORCE ROW LEVEL SECURITY`)
- **Stripe Webhook:** `https://stockroom-inventory.raohamza6767.workers.dev/api/stripe/webhook` (`checkout.session.completed`)

---

## Architecture & Features

- **Multi-Tenant Inventory & Purchase Orders:** Products, warehouses, stock movements, suppliers, purchase orders, team management, search, and Stripe billing tools scoped by `org_id` via Postgres Row-Level Security (`FORCE ROW LEVEL SECURITY`).
- **MCP Apps Widgets (`widgets/`):**
  - `kpi-dashboard` — Live inventory KPIs, warehouse stock bars, and low-stock alerts
  - `stock-table` — Interactive product & stock-level table
  - `po-card` — Purchase order summary and approval card
  - `reorder-form` — Interactive reorder request form
  - `plan-status` — Current subscription tier, monthly tool usage, and limits
- **Multi-Company Onboarding & Team Invites:**
  - `/api/auth/sign-in` — Sign in or create an account with a **Company Name**
  - `/team` — Owner/Admin screen to view members and generate single-use invite links (`member` or `admin`)
  - `/invite?token=...` — Staff invite acceptance screen
  - `/api/auth/select-company` — Company picker when an account belongs to multiple companies
- **Verification:** `npm run typecheck` and `npm run check:arch` passed (0 boundary violations).

---

## How to Use This MCP Server

1. **Connect the MCP Server**
   - In Claude or ChatGPT, add a new MCP connector with URL:
     `https://stockroom-inventory.raohamza6767.workers.dev/mcp`

2. **Sign Up or Sign In**
   - **New account:** Enter your Work Email, Password, and **Company Name** (e.g., `Company A`), then click **Continue** → **Allow access**.
   - **Existing account:** Leave **Company Name** blank and sign in. If you belong to multiple companies, you will be prompted to pick one on `/api/auth/select-company`.

3. **Invite Team Members**
   - Open `https://stockroom-inventory.raohamza6767.workers.dev/team` while signed in as an `owner` or `admin`.
   - Select a role (`member` or `admin`), click **Create Invite Link**, and share the link (`/invite?token=...`) with your teammate.

4. **Try Example Prompts**
   - *"Show me the inventory KPI dashboard"* → renders `kpi-dashboard`
   - *"List all products and stock levels"* → renders `stock-table`
   - *"Create a purchase order for low-stock items"* → renders `po-card`
   - *"Open the reorder form for low-stock items"* → renders `reorder-form`
   - *"What is my current plan and usage?"* → renders `plan-status`

---

## Screenshots

### 1. Onboarding & Multi-Company Auth

1. **Sign-in & Company Creation (`/api/auth/sign-in`)**  
   New users enter their email, password, and **Company Name** to create their organization and become its `owner`; existing users leave Company Name blank to sign in.  
   ![Sign-in screen](./screenshots/01-sign-in.png)

2. **Team & Invite Link Screen (`/team`)**  
   Owners and admins view current team members, select a role (`member` or `admin`), and generate single-use invite links.  
   ![Team screen](./screenshots/02-team-invite.png)

3. **Staff Invite Acceptance (`/invite?token=...`)**  
   Invited staff sign in or create an account and join the company directly with the assigned role.  
   ![Invite screen](./screenshots/03-invite-join.png)

### 2. MCP Apps Widgets & Full Chat Walkthrough

4. **KPI Dashboard Widget (`kpi-dashboard`)**  
   Displays total products, suppliers, pending orders, low-stock alerts, and units per warehouse for the active company.  
   ![KPI Dashboard widget](./screenshots/05-widget-kpi-dashboard.png)

5. **Stock Table Widget (`stock-table`)**  
   Interactive table of products, SKUs, quantities on hand, and reorder thresholds.  
   ![Stock Table widget](./screenshots/06-widget-stock-table.png)

6. **Purchase Order Card Widget (`po-card`)**  
   Shows purchase order line items, supplier details, status, and approval actions for admins/owners.  
   ![PO Card widget](./screenshots/07-widget-po-card.png)

7. **Reorder Form Widget (`reorder-form`)**  
   Interactive form allowing staff to raise a new purchase order for low-stock items.  
   ![Reorder Form widget](./screenshots/08-widget-reorder-form.png)

8. **Full ChatGPT MCP Session**  
   End-to-end ChatGPT session demonstrating tool execution and inline widget rendering.  
   ![ChatGPT MCP session](./screenshots/screencapture-chatgpt-c-6b1e9f18-72f4-83ee-8d49-82426e7595be-2026-12-13-18_42_36.png)

### 3. Billing & Stripe Upgrade

9. **Plan Status & Upgrade (`plan-status`)**  
   Displays the company's current subscription tier (`FREE` / `PRO`), monthly tool usage, and quota bar.  
   ![Plan status and upgrade](./screenshots/09-upgrade-plan.png)

10. **Stripe Checkout Form**  
    Stripe Test Mode checkout session triggered by `create_checkout_session` to upgrade the company plan.  
    ![Stripe checkout form](./screenshots/10-stripe-checkout-form.png)

---

**Status:** Deployed, verified in ChatGPT and Claude with live Stripe Test Mode webhook, and ready for submission (`step-21-done`).
