# Observability Guide — Stockroom Inventory

## 1. Workers Logs (Structured JSON)
- **Where to look:** Cloudflare Dashboard → **Workers & Pages** → `stockroom-inventory` → **Logs** (or `npx wrangler tail`).
- **Format:** Every `logToolCall` emits structured JSON: `{ ts, kind: "mcp_tool_call", tool, orgId, userId, durationMs, outcome, errorType? }`.
- **Privacy:** Never logs `BETTER_AUTH_SECRET`, `DATABASE_URL`, bearer tokens, or full stock and order payloads.

## 2. Workers Traces & Metrics
- **Traces:** Enabled via `"observability": { "enabled": true }` in `wrangler.jsonc` to inspect end-to-end latency across D1, Hyperdrive/Neon, Durable Objects, Queues, and Workflows.
- **Metrics:** Check **Requests**, **Errors**, and **CPU Time** under the Worker's **Metrics** tab.

## 3. Queues & Workflows
- **Queues:** Workers & Pages → **Queues** → `stockroom-inventory-imports` / `-dlq` for batch throughput and dead-lettered messages.
- **Workflows:** Workers & Pages → **Workflows** → `stockroom-inventory-po-approval` for per-step (`step.do`, `step.waitForEvent`) execution history.
