# Bad vs. Good MCP Tool Design Comparison

| Aspect | Bad (`manage_data` in `src/bad-tool-example.ts`) | Good (`list_notes`, `get_note`, `create_note`, `delete_note` in `src/index.ts`) |
|---|---|---|
| **Name** | `manage_data` — generic, never matches user intent like "save a note" | `create_note`, `list_notes`, `get_note`, `delete_note` — matches how users talk |
| **Description** | Omitted — model has to guess what it does | Clear purpose, when to call it, and how it relates to other tools |
| **Input Schema** | `action: z.string()`, `payload: z.any()` — accepts invalid inputs | Tight Zod schemas with `min`/`max`, `enum` categories, and `.describe()` |
| **Granularity** | One overloaded tool for everything | Focused single-purpose tools; `list_notes` returns summaries, `get_note` returns full body |
| **Annotations** | None — host cannot tell reads from deletes | `readOnlyHint: true` on reads, `destructiveHint: true` on `delete_note` |
| **Errors** | Throws raw `Error` | Returns `isError: true` with actionable next steps (e.g. "Call `list_notes`") |
