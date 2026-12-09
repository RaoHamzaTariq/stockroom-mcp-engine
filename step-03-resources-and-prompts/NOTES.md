Live `/mcp` URL: https://learn-mcp-step-03.raohamza6767.workers.dev/mcp

# Step 03: Resources and Prompts — Notes

## What Was Built
Extended the Step 02 notes server (`learn-mcp-step-03`) with MCP **Resources** and **Prompts** alongside the existing KV-backed **Tools**:
- **Tools (model-controlled):** `list_notes`, `get_note`, `create_note`, `delete_note`.
- **Resources (host/user-controlled):** `note://{id}` `ResourceTemplate` supporting `resources/list` and `resources/read`, plus `sendResourceListChanged()` notifications when notes are created or deleted.
- **Prompts (user-controlled):** `summarize_notes(category?)` message template.

## Why Prompts Are Rarely Used Today (vs. Skills in Step 10)
MCP prompts are user-triggered slash templates, whereas **Skills over MCP** (`skill://` resources, Step 10) are loaded by the model on demand when a task needs them—making skills much more portable and effective across clients.

## How to Run, Test, and Deploy
- **Typecheck:** `npm run typecheck`
- **Tests:** `npm test` (Vitest tests for tools, `resources/list`, `resources/read`, and `prompts/get`)
- **Local dev:** `npx wrangler dev` → `npx @modelcontextprotocol/inspector` (`http://localhost:8787/mcp`)
- **Deploy:** `npx wrangler deploy`

## Verification
- [x] Vitest tests passed
- [x] Deployed to Cloudflare Workers (`https://learn-mcp-step-03.raohamza6767.workers.dev/mcp`)
- [x] Tested in Claude, ChatGPT, and MCP Inspector (`claude.png`, `chatgpt.png`)

## Reflection
- **What I learned:** The difference between Tools (model-picked), Resources (host/user-attached `note://{id}`), and Prompts (user-picked templates), and how `listChanged` keeps resource lists fresh.
- **What was hard / how I got past it:** Reusing the existing `NOTES` KV namespace ID in `wrangler.jsonc` when deploying Step 03.
- **What I will learn next:** Step 04 — Better Auth sign-in, companies (tenants), and roles on Cloudflare D1.
