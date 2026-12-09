Live `/mcp` URL: https://learn-mcp-step-01.raohamza6767.workers.dev/mcp

# Step 01: Hello World — Notes

## What Was Built
A minimal, stateless remote MCP server on Cloudflare Workers (`learn-mcp-step-01`) exposing `/mcp` via `createMcpHandler` (`agents/mcp/server`) and `@modelcontextprotocol/server` (MCP SDK v2).

### Tools
- `greet(name: string)` — returns a friendly greeting for the given name.
- `get_time(timezone?: string)` — returns the current date and time, optionally formatted for an IANA timezone (defaults to `UTC`).

## How to Run, Test, and Deploy
- **Typecheck:** `npm run typecheck` (`wrangler types && tsc`)
- **Automated statelessness test:** `npm test` (Vitest + `@cloudflare/vitest-plugin`, sends 20 concurrent `greet` calls)
- **Local dev:** `npx wrangler dev` (serves `http://localhost:8787/mcp`)
- **Inspect locally:** `npx @modelcontextprotocol/inspector` (Streamable HTTP → `http://localhost:8787/mcp`)
- **Deploy:** `npx wrangler deploy` (exposes `https://learn-mcp-step-01.<subdomain>.workers.dev/mcp`)

## Verification
- [x] Tested locally with MCP Inspector
- [x] Vitest 20-concurrent-calls statelessness test passed
- [x] Deployed to Cloudflare Workers
- [x] Connected and tested in Claude and ChatGPT

## Reflection
- **What I learned:** How `createMcpHandler` creates a fresh `McpServer` per request so no state leaks across concurrent calls, and how Streamable HTTP connects one remote `/mcp` URL to both Claude and ChatGPT.
- **What was hard / how I got past it:** Connecting MCP Inspector locally with Streamable HTTP and understanding that `Server ID` is just a local Inspector label.
- **What I will learn next:** Step 02 — designing richer tools backed by Cloudflare Workers KV.
