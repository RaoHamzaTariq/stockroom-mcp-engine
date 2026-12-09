import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

/**
 * Deliberately poorly designed tool example (for comparison only — not registered in production).
 * Problems:
 * 1. Vague name (`manage_data`) gives the model no clue it handles account notes.
 * 2. Missing description and parameter descriptions.
 * 3. Loose schema (`z.string()`, `z.any()`) allows invalid actions and unvalidated payloads.
 * 4. No annotations (`readOnlyHint` / `destructiveHint`), so hosts cannot warn before deletes.
 * 5. Throws raw errors instead of returning recoverable `isError: true` guidance.
 */
export function registerBadTool(server: McpServer): void {
  server.registerTool(
    "manage_data",
    {
      inputSchema: {
        action: z.string(),
        payload: z.any().optional(),
      },
    },
    async () => {
      throw new Error("Not implemented");
    }
  );
}
