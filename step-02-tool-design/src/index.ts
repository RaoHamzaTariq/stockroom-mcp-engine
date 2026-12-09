import { createMcpHandler } from "agents/mcp/server";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

const NOTE_CATEGORIES = ["sales", "follow-up", "pricing", "general"] as const;
type NoteCategory = (typeof NOTE_CATEGORIES)[number];

interface AccountNote {
  id: string;
  title: string;
  content: string;
  category: NoteCategory;
  createdAt: string;
  updatedAt: string;
}

const NOTE_KEY_PREFIX = "note:";

function noteKey(id: string): string {
  return `${NOTE_KEY_PREFIX}${id}`;
}

function createServer(env: Env): McpServer {
  const server = new McpServer({
    name: "learn-mcp-step-02",
    version: "0.1.0",
  });

  server.registerTool(
    "list_notes",
    {
      description:
        "List account notes (id, title, category, updatedAt) without full body text. Use this first to find a note ID before calling get_note or delete_note.",
      inputSchema: {
        category: z
          .enum(NOTE_CATEGORIES)
          .optional()
          .describe("Optional category filter: sales, follow-up, pricing, or general."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .default(20)
          .describe("Maximum number of notes to return (1-50, default 20)."),
        cursor: z
          .string()
          .optional()
          .describe("Pagination cursor returned by a previous list_notes call."),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({ category, limit, cursor }) => {
      const listed = await env.NOTES.list({
        prefix: NOTE_KEY_PREFIX,
        limit,
        cursor,
      });

      const rawNotes = await Promise.all(
        listed.keys.map((k) => env.NOTES.get<AccountNote>(k.name, "json"))
      );

      const summaries = rawNotes
        .filter((n): n is AccountNote => n !== null)
        .filter((n) => !category || n.category === category)
        .map(({ id, title, category: cat, updatedAt }) => ({
          id,
          title,
          category: cat,
          updatedAt,
        }));

      const nextCursor = listed.list_complete ? null : listed.cursor;

      return {
        content: [
          {
            type: "text",
            text:
              summaries.length === 0
                ? "No account notes found."
                : `Found ${summaries.length} note(s):\n` +
                  summaries
                    .map((n) => `- [${n.id}] ${n.title} (${n.category})`)
                    .join("\n"),
          },
        ],
        structuredContent: {
          notes: summaries,
          count: summaries.length,
          nextCursor,
        },
      };
    }
  );

  server.registerTool(
    "get_note",
    {
      description:
        "Fetch the full content of a single account note by its ID. Call list_notes first if you do not know the note ID.",
      inputSchema: {
        id: z
          .string()
          .min(1)
          .max(64)
          .describe("The unique ID of the account note to retrieve."),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({ id }) => {
      const note = await env.NOTES.get<AccountNote>(noteKey(id), "json");
      if (!note) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Note "${id}" was not found. Call list_notes to see available note IDs.`,
            },
          ],
        };
      }

      return {
        content: [
          {
            type: "text",
            text: `[${note.id}] ${note.title} (${note.category})\n\n${note.content}`,
          },
        ],
        structuredContent: { note },
      };
    }
  );

  server.registerTool(
    "create_note",
    {
      description:
        "Create and save a new customer account note in Stockroom. Use for recording sales calls, follow-ups, pricing requests, or general account context.",
      inputSchema: {
        title: z
          .string()
          .min(1)
          .max(120)
          .describe("Short, descriptive title for the note (1-120 chars)."),
        content: z
          .string()
          .min(1)
          .max(4000)
          .describe("Full note body (1-4000 chars)."),
        category: z
          .enum(NOTE_CATEGORIES)
          .default("general")
          .describe("Note category: sales, follow-up, pricing, or general."),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
    },
    async ({ title, content, category }) => {
      const id = crypto.randomUUID().slice(0, 8);
      const now = new Date().toISOString();
      const note: AccountNote = {
        id,
        title: title.trim(),
        content: content.trim(),
        category,
        createdAt: now,
        updatedAt: now,
      };

      await env.NOTES.put(noteKey(id), JSON.stringify(note));

      return {
        content: [
          {
            type: "text",
            text: `Created note [${note.id}] "${note.title}" in category "${note.category}".`,
          },
        ],
        structuredContent: { note },
      };
    }
  );

  server.registerTool(
    "delete_note",
    {
      description:
        "Permanently delete an account note by its ID. Confirm the note ID with list_notes or get_note before deleting.",
      inputSchema: {
        id: z
          .string()
          .min(1)
          .max(64)
          .describe("The unique ID of the account note to delete."),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
      },
    },
    async ({ id }) => {
      const existing = await env.NOTES.get<AccountNote>(noteKey(id), "json");
      if (!existing) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Cannot delete: note "${id}" does not exist. Call list_notes to verify the ID.`,
            },
          ],
        };
      }

      await env.NOTES.delete(noteKey(id));

      return {
        content: [
          {
            type: "text",
            text: `Deleted note [${id}] "${existing.title}".`,
          },
        ],
        structuredContent: {
          deleted: true,
          id,
          title: existing.title,
        },
      };
    }
  );

  return server;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const handler = createMcpHandler(() => createServer(env), {
      route: "/mcp",
    });
    return handler(request, env, ctx);
  },
};
