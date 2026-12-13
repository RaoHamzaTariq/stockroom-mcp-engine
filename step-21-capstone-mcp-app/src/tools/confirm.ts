import type { McpServer } from "@modelcontextprotocol/server";

type ToolResult = {
  isError: true;
  content: Array<{ type: "text"; text: string }>;
};

/**
 * Asks the user to approve a destructive action before it runs.
 *
 * Order of preference:
 *   1. the tool argument `confirm: "CONFIRM"` — already an explicit yes from
 *      the caller, nothing to ask;
 *   2. MCP elicitation — the server pauses and the client shows a form; if
 *      the client supports it, the same call then continues;
 *   3. otherwise ask for the `confirm` argument on the next call (the plain
 *      fallback that works in every client).
 *
 * The arguments were received once and are not re-read from the user, so
 * there is no window where they could be swapped between approval and action.
 *
 * @param server - The server, used to reach the underlying `elicitInput`.
 * @param message - What will happen, shown to the user in the form.
 * @param confirmArg - The `confirm` argument the tool received, if any.
 * @returns `confirmed: true` to proceed, or `confirmed: false` with a reply
 *          already shaped for the caller.
 */
export async function confirmDestructive(
  server: McpServer,
  message: string,
  confirmArg: string | undefined
): Promise<{ confirmed: true } | { confirmed: false; reply: ToolResult }> {
  if (confirmArg === "CONFIRM") return { confirmed: true };

  try {
    const result = await server.server.elicitInput({
      message,
      requestedSchema: {
        type: "object",
        properties: {
          confirm: {
            type: "boolean",
            title: "Confirm",
            description: "Yes, do it. No, cancel and change nothing.",
          },
        },
        required: ["confirm"],
      },
    });
    if (result.action === "accept" && result.content?.confirm === true) {
      return { confirmed: true };
    }
    return {
      confirmed: false,
      reply: { isError: true, content: [{ type: "text", text: "Cancelled — nothing was changed." }] },
    };
  } catch {
    // Client without elicitation: ask for the confirm argument instead.
    return {
      confirmed: false,
      reply: {
        isError: true,
        content: [
          {
            type: "text",
            text: `${message} Re-run the same call with confirm: "CONFIRM" to proceed.`,
          },
        ],
      },
    };
  }
}
