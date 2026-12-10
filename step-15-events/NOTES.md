# Step 15: Events

**Deployed MCP Server URL:** `https://learn-mcp-step-15.raohamza6767.workers.dev/mcp`  
**Auth Database:** Cloudflare D1 (`learn-mcp-step-13-auth`, Better Auth + Organizations, shared across steps)  
**Business Database:** Neon Postgres (`step-15` database on general branch) via Cloudflare Hyperdrive (`HYPERDRIVE`, query caching OFF)  
**Events Extension:** `order.created` & `sales.threshold_reached` (transactional outbox + `list_recent_events` fallback)  
**Per-Company Settings Store:** Cloudflare Workers KV (`SETTINGS`)

---

## 1. Executive Summary
Step 15 adds **domain events** (`order.created` and `sales.threshold_reached`) to the Stockroom MCP server using the **transactional outbox** pattern. Events are written to `public.event_outbox` inside the same Postgres transaction as `create_order`—so a rolled-back order never emits an event—and `list_recent_events` provides the plain-tool fallback for clients without native MCP Events support.

---

## 2. Transactional Outbox Schema (`db/migrations/010_event_outbox.sql`)
- **`public.event_outbox`:** Stores `(org_id, event_id)` with `event_type`, `payload` (`JSONB`), and `created_at`.
- **Row-Level Security:** `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY` on `public.event_outbox`, scoped by `current_setting('app.tenant_id', true)`.
- **Idempotent Event IDs:** `order.created` uses `evt-ord-${orderId}` and `sales.threshold_reached` uses `evt-thresh-${month}-${threshold}` with `ON CONFLICT (org_id, event_id) DO NOTHING` so duplicate deliveries are safely ignored.

---

## 3. Event Emission & Fallback (`src/tools/event-tools.ts`, `src/tools/sales-tools.ts`)
- **`recordOrderEvents`:** Called inside `create_order`'s `forTenant` transaction:
  - Emits `order.created` with `{ eventId, orderId, total, customerName }` (minimal payload, no personal data).
  - Checks monthly revenue; if `>= $1,000`, emits `sales.threshold_reached` with `{ eventId, month, total, threshold }`.
- **`list_recent_events` (`readOnlyHint: true`):** Returns recent events for `tenant.orgId` so clients without Events support can inspect business activity.

---

## 4. Security, SSRF Protection & Isolation (`test/events.test.ts`)
- **Webhook SSRF Validation (`validateWebhookUrl`):** Enforces `https://` and blocks `localhost`, `127.0.0.1`, `::1`, `.local`, and private IPv4 ranges (`10.*`, `192.168.*`, `172.16–31.*`).
- **Cross-Tenant Isolation:** `event_outbox` is protected by `FORCE ROW LEVEL SECURITY`, so Company A never sees Company B's events.

---

## 5. Real-World Scenarios & Client Verification

### Scenario A: Order Creation & Event Outbox (Company A & Company B)
- **Prompt:** *"Create an order for CUST-01 with 5x PROD-01, then show me our recent business events."*
- **Behaviour:** `create_order` succeeded and `list_recent_events` returned `order.created` (and `sales.threshold_reached` when monthly sales crossed `$1,000`), isolated per company.
