import { createMcpHandler } from "agents/mcp/server";
import { McpServer, ResourceTemplate } from "@modelcontextprotocol/server";
import { z } from "zod";
import { createAuth, resolveAuthContext, type AuthContext } from "./auth";
import { renderConsentPage, renderSignInPage } from "./auth-pages";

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

function userPrefix(ctx: AuthContext): string {
  return `org:${ctx.orgId}:user:${ctx.userId}:note:`;
}

function noteKey(ctx: AuthContext, id: string): string {
  return `${userPrefix(ctx)}${id}`;
}

export function createServer(env: Env, authCtx: AuthContext): McpServer {
  const server = new McpServer({
    name: "learn-mcp-step-04",
    version: "0.1.0",
  });

  server.registerTool(
    "list_notes",
    {
      description:
        "List your account notes (id, title, category, updatedAt) without full body text.",
      inputSchema: {
        category: z.enum(NOTE_CATEGORIES).optional(),
        limit: z.number().int().min(1).max(50).default(20),
        cursor: z.string().optional(),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({ category, limit, cursor }) => {
      const listed = await env.NOTES.list({
        prefix: userPrefix(authCtx),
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
            type: "text" as const,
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
      description: "Fetch the full content of one of your account notes by ID.",
      inputSchema: {
        id: z.string().min(1).max(64),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({ id }) => {
      const note = await env.NOTES.get<AccountNote>(
        noteKey(authCtx, id),
        "json"
      );
      if (!note) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Note "${id}" was not found. Call list_notes to see your notes.`,
            },
          ],
        };
      }

      return {
        content: [
          {
            type: "text" as const,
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
      description: "Create and save a new customer account note in your workspace.",
      inputSchema: {
        title: z.string().min(1).max(120),
        content: z.string().min(1).max(4000),
        category: z.enum(NOTE_CATEGORIES).default("general"),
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

      await env.NOTES.put(noteKey(authCtx, id), JSON.stringify(note));
      await server.sendResourceListChanged();

      return {
        content: [
          {
            type: "text" as const,
            text: `Created note [${note.id}] "${note.title}" (${note.category}).`,
          },
        ],
        structuredContent: { note },
      };
    }
  );

  server.registerTool(
    "delete_note",
    {
      description: "Permanently delete one of your account notes by ID.",
      inputSchema: {
        id: z.string().min(1).max(64),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
      },
    },
    async ({ id }) => {
      const key = noteKey(authCtx, id);
      const existing = await env.NOTES.get<AccountNote>(key, "json");
      if (!existing) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Cannot delete: note "${id}" does not exist in your workspace.`,
            },
          ],
        };
      }

      await env.NOTES.delete(key);
      await server.sendResourceListChanged();

      return {
        content: [
          {
            type: "text" as const,
            text: `Deleted note [${id}] "${existing.title}".`,
          },
        ],
        structuredContent: { deleted: true, id, title: existing.title },
      };
    }
  );

  server.registerTool(
    "list_company_members",
    {
      description:
        "Admin-only: list all members and roles in your company (tenant).",
      inputSchema: {},
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async () => {
      if (authCtx.role !== "admin" && authCtx.role !== "owner") {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: "403 Forbidden: only company admins or owners can list company members.",
            },
          ],
        };
      }

      const result = await env.DB.prepare(
        "SELECT userId, role FROM member WHERE organizationId = ?"
      )
        .bind(authCtx.orgId)
        .all<{ userId: string; role: string }>();

      const members = result.results ?? [];
      return {
        content: [
          {
            type: "text" as const,
            text:
              members.length === 0
                ? "No company members found."
                : `Company members (${members.length}):\n` +
                  members.map((m) => `- ${m.userId} (${m.role})`).join("\n"),
          },
        ],
        structuredContent: { orgId: authCtx.orgId, members },
      };
    }
  );

  server.registerResource(
    "account-note",
    new ResourceTemplate("note://{id}", {
      list: async () => {
        const listed = await env.NOTES.list({
          prefix: userPrefix(authCtx),
          limit: 50,
        });
        const rawNotes = await Promise.all(
          listed.keys.map((k) => env.NOTES.get<AccountNote>(k.name, "json"))
        );

        return {
          resources: rawNotes
            .filter((n): n is AccountNote => n !== null)
            .map((n) => ({
              uri: `note://${n.id}`,
              name: n.title,
              description: `Account note (${n.category})`,
              mimeType: "text/plain",
            })),
        };
      },
    }),
    {
      description: "Read-only Stockroom account note at note://{id}.",
      mimeType: "text/plain",
    },
    async (uri, variables) => {
      const id = String(variables.id ?? "");
      const note = await env.NOTES.get<AccountNote>(
        noteKey(authCtx, id),
        "json"
      );
      if (!note) {
        throw new Error(`Note "${id}" not found`);
      }

      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "text/plain",
            text: `${note.title} [${note.category}]\n\n${note.content}`,
          },
        ],
      };
    }
  );

  return server;
}

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext
  ): Promise<Response> {
    const url = new URL(request.url);
    const baseURL = url.origin;

    if (url.pathname === "/.well-known/oauth-protected-resource") {
      return Response.json({
        resource: `${baseURL}/mcp`,
        authorization_servers: [`${baseURL}/api/auth`],
      });
    }

    if (
      url.pathname === "/.well-known/oauth-authorization-server" ||
      url.pathname === "/.well-known/openid-configuration"
    ) {
      return Response.json({
        issuer: `${baseURL}/api/auth`,
        authorization_endpoint: `${baseURL}/api/auth/oauth2/authorize`,
        token_endpoint: `${baseURL}/api/auth/oauth2/token`,
        registration_endpoint: `${baseURL}/api/auth/oauth2/register`,
        jwks_uri: `${baseURL}/api/auth/jwks`,
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none", "client_secret_post"],
        client_id_metadata_document_supported: true,
        scopes_supported: ["openid", "profile", "email", "offline_access"],
      });
    }

    if (url.pathname === "/api/auth/sign-in" && request.method === "GET") {
      return renderSignInPage();
    }

    if (url.pathname === "/api/auth/consent" && request.method === "GET") {
      return renderConsentPage();
    }

    if (url.pathname.startsWith("/api/auth")) {
      try {
        const auth = createAuth(env, baseURL);
        return await auth.handler(request);
      } catch (err) {
        const message = err instanceof Error ? `${err.name}: ${err.message}\n${err.stack}` : String(err);
        console.error("Auth handler error:", message);
        return new Response(`Auth error: ${message}`, { status: 500 });
      }
    }

    if (url.pathname === "/mcp") {
      const authCtx = await resolveAuthContext(request, env, baseURL);
      if (!authCtx) {
        return new Response("Unauthorized", {
          status: 401,
          headers: {
            "WWW-Authenticate": `Bearer resource_metadata="${baseURL}/.well-known/oauth-protected-resource"`,
          },
        });
      }

      const handler = createMcpHandler(() => createServer(env, authCtx), {
        route: "/mcp",
      });
      return handler(request, env, ctx);
    }

    return new Response("Not Found", { status: 404 });
  },
};
