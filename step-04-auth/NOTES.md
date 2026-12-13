Live `/mcp` URL: https://learn-mcp-step-04.raohamza6767.workers.dev/mcp

# Step 04: Adding Authorization with Better Auth and D1 — Notes

## What Was Built
Protected the Step 03 MCP server (`learn-mcp-step-04`) with **OAuth 2.1** using **Better Auth** and **Cloudflare D1**:
- [src/auth.ts](src/auth.ts) — Better Auth configured with `Kysely` + `D1Dialect`, `organization()`, `jwt()`, `cimd()` (refusing 3xx redirects while allowing `304`), and `mcp()` (`@better-auth/mcp`), plus `resolveAuthContext()` to extract `userId`, `orgId`, and `role`.
- [src/auth-pages.ts](src/auth-pages.ts) — Sign In / Sign Up and OAuth Consent pages.
- [src/index.ts](src/index.ts) — `/.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server` (with `issuer: ${baseURL}/api/auth`), `/api/auth/*`, and protected `/mcp` (`401` + `WWW-Authenticate` when unauthenticated).
- **Tenant & User Isolation:** All KV keys are prefixed with `org:<orgId>:user:<userId>:note:<noteId>`, plus an admin-only `list_company_members` tool.

## How to Run, Test, and Deploy
- **Typecheck:** `npm run typecheck`
- **Tests:** `npm test` (Vitest auth & discovery tests)
- **Local dev:** `npx wrangler dev`
- **D1 Migrations:** `npx wrangler d1 migrations apply learn-mcp-step-04-auth --local` / `--remote`
- **Deploy:** `npx wrangler deploy`

## Verification
- [x] Vitest tests passed
- [x] Deployed to Cloudflare Workers (`https://learn-mcp-step-04.raohamza6767.workers.dev/mcp`)
- [x] OAuth sign-in, consent, and tool calls verified in Claude (`claude.png`)

## Reflection
- **What I learned:** How MCP OAuth 2.1 discovery (`oauth-protected-resource` + `oauth-authorization-server`), CIMD, RFC 9207 `iss` matching, and Better Auth on D1 work together to authenticate users and scope tenant data.
- **What was hard / how I got past it:** Aligning the D1 schema with `@better-auth/mcp` (`0002_oauth_tables.sql`, `0003_sync_schema.sql`), fixing `ZodLazy` with the `zod/v4` alias, matching `issuer` to `${baseURL}/api/auth`, and resolving OAuth Bearer tokens in `resolveAuthContext()`.
- **What I will learn next:** Step 05 — connecting Neon Postgres with a 3NF sales schema.

---

### Resource Update Note
- Updated `wrangler.jsonc` D1 binding from `learn-mcp-step-04-auth` to `learn-mcp-step-05-auth` (`cda31bab-d342-4ca9-b3c6-4e85b4bf3e41`) to free a Cloudflare Free-tier D1 slot for Step 21 (Capstone) while keeping Step 04 functional.
