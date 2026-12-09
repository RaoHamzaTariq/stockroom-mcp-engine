Live `/mcp` URL: https://learn-mcp-step-02.raohamza6767.workers.dev/mcp

# Step 02: Designing Good Tools — Notes

## What Was Built
Refactored Step 01 into `learn-mcp-step-02`, a Stockroom account notes MCP server backed by **Cloudflare Workers KV** (`NOTES` binding).

### Tools
- `list_notes(category?, limit?, cursor?)` — paginated note summaries (`readOnlyHint: true`)
- `get_note(id)` — full note body by ID (`readOnlyHint: true`)
- `create_note(title, content, category?)` — validated note creation (`sales | follow-up | pricing | general`)
- `delete_note(id)` — permanent deletion (`destructiveHint: true`)

All tools return `structuredContent` alongside human-readable text and recoverable `isError: true` messages. See `TOOL_DESIGN_COMPARISON.md` and `src/bad-tool-example.ts` for the bad-vs-good design comparison.

## How to Run, Test, and Deploy
- **Typecheck:** `npm run typecheck`
- **Tests:** `npm test` (Vitest CRUD test against KV)
- **Local dev:** `npx wrangler dev` → `npx @modelcontextprotocol/inspector` (`http://localhost:8787/mcp`)
- **Deploy:** `npx wrangler deploy`

## Verification
- [x] KV namespace `NOTES` created and bound in `wrangler.jsonc`
- [x] Tested locally with MCP Inspector
- [x] Vitest CRUD test passed
- [x] Deployed to Cloudflare Workers (`https://learn-mcp-step-02.raohamza6767.workers.dev/mcp`)
- [x] Tested in Claude and ChatGPT (`claude.png`, `chatgpt.png`)

## Reflection
- **What I learned:** How tool names, descriptions, tight Zod schemas, `structuredContent`, and annotations (`readOnlyHint`, `destructiveHint`) guide model selection and host safety prompts, and why Workers KV is needed instead of module memory.
- **What was hard / how I got past it:** Setting up the Workers KV binding for `NOTES` and choosing local KV simulation for `wrangler dev`.
- **What I will learn next:** Step 03 — adding MCP Resources and Prompts alongside tools.
