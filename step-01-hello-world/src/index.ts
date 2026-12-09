import { createMcpHandler } from "agents/mcp/server";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

/**
 * Build a fresh McpServer instance for each incoming request so no
 * request-scoped state is ever shared across concurrent calls.
 */
function createServer(): McpServer {
  const server = new McpServer({
    name: "learn-mcp-step-01",
    version: "0.1.0",
  });

  server.registerTool(
    "greet",
    {
      description: "Return a friendly greeting for the given name.",
      inputSchema: {
        name: z.string().min(1).describe("The name of the person to greet."),
      },
    },
    async ({ name }) => ({
      content: [
        {
          type: "text",
          text: `Hello, ${name}! Welcome to Stockroom's MCP server.`,
        },
      ],
    })
  );

  server.registerTool(
    "get_time",
    {
      description:
        "Return the current date and time, optionally formatted for an IANA timezone.",
      inputSchema: {
        timezone: z
          .string()
          .optional()
          .describe(
            "Optional IANA timezone name (e.g. 'Asia/Karachi', 'America/New_York'). Defaults to UTC."
          ),
      },
    },
    async ({ timezone }) => {
      const tz = timezone?.trim() || "UTC";
      try {
        const formatted = new Intl.DateTimeFormat("en-US", {
          timeZone: tz,
          dateStyle: "full",
          timeStyle: "long",
        }).format(new Date());

        return {
          content: [{ type: "text", text: `Current time (${tz}): ${formatted}` }],
        };
      } catch {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Invalid IANA timezone: "${tz}". Try e.g. "UTC" or "Asia/Karachi".`,
            },
          ],
        };
      }
    }
  );

  return server;
}

const handler = createMcpHandler(createServer, {
  route: "/mcp",
});

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return handler(request, env, ctx);
  },
};
