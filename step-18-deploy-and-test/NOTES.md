# Step 18: Deploying and Testing on claude.ai, Claude Desktop and ChatGPT

**Deployed MCP Server URL:** `https://learn-mcp-step-18.raohamza6767.workers.dev/mcp`  
**Auth Database:** Cloudflare D1 (`learn-mcp-step-13-auth`, Better Auth + Organizations, shared across steps)  
**Business Database:** Neon Postgres (`step-15` database on general branch, reused Hyperdrive `HYPERDRIVE`, query caching OFF)  
**CI/CD:** `.github/workflows/step-18-ci.yml`  
**Per-Company Settings Store:** Cloudflare Workers KV (`SETTINGS`)

---

## 1. Executive Summary
Step 18 prepares the Stockroom MCP server for production deployment and cross-client verification across **claude.ai** and **ChatGPT**. It adds `deploy:staging` / `deploy:production` scripts, a GitHub Actions CI workflow (`step-18-ci.yml`) gated by `npm run build:widgets` and `npm run check:arch`, a formal `RELEASE_CHECKLIST.md` with rollback procedures (`npx wrangler rollback`), and a cross-client `TEST_PLAN.md`.

---

## 2. CI/CD, Environments & Release Checklist
- **GitHub Actions (`.github/workflows/step-18-ci.yml`):** Automatically runs `npm ci`, `npm run build:widgets`, and `npm run check:arch` on pushes/PRs touching `step-18-deploy-and-test/`.
- **Wrangler Scripts (`package.json`):** `deploy`, `deploy:staging`, and `deploy:production` all run `npm run build:widgets` before `wrangler deploy`.
- **Release & Rollback (`RELEASE_CHECKLIST.md`):** Covers pre-release checks, post-deploy smoke tests (`200` on `/.well-known/oauth-protected-resource`, `401` on unauthenticated `/mcp`), and 1-command rollback (`npx wrangler rollback`).

---

## 3. Troubleshooting During Release
- **500 on `/mcp` after OAuth:** `wrangler tail` + error-body logging in `src/index.ts` caught `ReferenceError: z is not defined` in `src/tools/event-tools.ts` (from an earlier import cleanup), along with a missing `DbClient` export in `src/db/db.ts` and `as const` in `src/tools/draft-tools.ts`. Fixing all three resolved the 500s cleanly.

---

## 4. Real-World Scenarios & Client Verification (`TEST_PLAN.md`)

### Scenario A: Full Feature Verification (Company A — ChatGPT & Company B — claude.ai / Claude Desktop)
- Verified auth & tenant isolation (`list_my_companies`), all 4 MCP App widgets (`OrdersTable`, `SalesChart`, `OrderForm`, `TaskStatus`), semantic policy search, `monthly-sales-review` skill, `UserState` drafts, `GenerateSalesReportWorkflow`, and `list_recent_events` in **claude.ai**, **Claude Desktop**, and **ChatGPT**.
