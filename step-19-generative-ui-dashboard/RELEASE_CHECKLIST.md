# Release Checklist — Stockroom MCP Server (Step 18)

1. **Pre-Release Checks**
   - [ ] `npm run check:arch` passes (`0 boundary violations`)
   - [ ] `npm run build:widgets` succeeds
   - [ ] No secrets in `.dev.vars` or git diff

2. **Deploy & Smoke Test**
   - [ ] `npm run deploy`
   - [ ] `/.well-known/oauth-protected-resource` returns `200 OK`
   - [ ] Unauthenticated `/mcp` returns `401 Unauthorized`

3. **Post-Release Monitoring**
   - [ ] Watch `npx wrangler tail` or Cloudflare Dashboard → Logs & Metrics for 5 minutes

4. **Rollback Procedure**
   - If errors spike, roll back immediately:
     ```powershell
     npx wrangler rollback
     ```
