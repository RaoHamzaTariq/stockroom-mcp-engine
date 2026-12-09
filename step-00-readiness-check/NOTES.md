# Step 00: Readiness Check Notes

## Environment & Tooling
- **Git & GitHub:** Forked `panaversity/learn-mcp` to `RaoHamzaTariq/stockroom-mcp-engine`, cloned locally, and configured `upstream`.
- **Node.js & npm:** `v24.19.0` / `npm 12.0.2` (note: Step 00 recommends Node `24.22.1+` for MCP Inspector; will upgrade if Inspector requires it).
- **Wrangler:** Installed in `step-01-hello-world` (`4.172.1`).

## Seven Readiness Checks
1. **Git and GitHub:** Ready — fork, clone, diff review, commit, tag, and push.
2. **The terminal:** Ready — PowerShell navigation, `node`/`npm`/`git`/`wrangler`, and session-scoped environment variables.
3. **Reading TypeScript:** Ready — Zod `safeParse`, `async`/`await`, `fetch`, and error handling.
4. **HTTP, JSON and APIs:** Ready — REST/JSON over HTTP.
5. **SQL basics:** Ready.
6. **Keeping secrets safe:** Ready — using `.dev.vars` and `wrangler secret put`, never committing secrets.
7. **Working with AI:** Ready — plan-first workflow, reviewing diffs, and testing locally before deploying.

## Reflection
- **What I learned:** How the bootcamp's fork + `upstream` workflow, `NOTES.md`, and `step-XX-done` tagging work.
- **What was hard / how I got past it:** Setting up the fork, renaming it for portfolio use (`stockroom-mcp-engine`), and aligning local `origin`.
- **What I will learn next:** Completing Step 01 deployment to Cloudflare Workers and testing with MCP Inspector, Claude, and ChatGPT.
