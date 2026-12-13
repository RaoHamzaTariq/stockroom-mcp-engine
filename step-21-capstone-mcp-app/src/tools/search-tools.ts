import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { AuthContext } from "../auth/auth";
import type { TenantContext } from "../auth/tenant";
import * as search from "../db/search";
import { SearchError } from "../db/search";
import { makeGuard } from "./guard";

const uuid = z.string().uuid().describe("Supplier id from list_suppliers");

/**
 * Registers the semantic-search tools:
 *   - `ingest_document`  admin/owner index a supplier document (embeds it
 *     with bge-m3 on Workers AI and stores passages under RLS);
 *   - `search_documents` search those passages by meaning and cite the
 *     document and position — or abstain when nothing clears the threshold.
 *
 * @param server - The MCP server to register on.
 * @param env - Worker bindings (Hyperdrive → Neon, AI, billing DO).
 * @param _authCtx - Verified caller (documents are company data).
 * @param tenant - Verified company scope for every query.
 */
export function registerSearchTools(
  server: McpServer,
  env: Env,
  _authCtx: AuthContext,
  tenant: TenantContext
) {
  const guard = makeGuard(env, tenant);
  const isManager = tenant.role === "owner" || tenant.role === "admin";
  const fail = (text: string) => ({
    isError: true as const,
    content: [{ type: "text" as const, text }],
  });

  server.registerTool(
    "ingest_document",
    {
      description:
        "Admin or owner: index a supplier document (contract, price list, spec) so it can be found by meaning with search_documents. The text is split into passages and embedded.",
      inputSchema: {
        supplier_id: uuid,
        title: z.string().trim().min(1).max(200),
        content: z.string().min(1).max(50000).describe("Full document text"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    ({ supplier_id, title, content }) =>
      guard(async () => {
        if (!isManager) return fail("Only admins and owners can index documents.");
        try {
          const result = await search.ingestDocument(env, tenant, {
            supplierId: supplier_id,
            title,
            content,
          });
          return {
            content: [
              {
                type: "text" as const,
                text: `Indexed "${title}" as ${result.passages} passage(s). Ask about it with search_documents.`,
              },
            ],
            structuredContent: result,
          };
        } catch (err) {
          if (err instanceof SearchError) return fail(err.message);
          throw err;
        }
      })
  );

  server.registerTool(
    "search_documents",
    {
      description:
        "Search indexed supplier documents by meaning (not exact words). Returns the closest passages with document title and position as citations, or says nothing was found if no passage is close enough.",
      inputSchema: {
        query: z.string().trim().min(2).max(500).describe("Question or keywords"),
        limit: z.number().int().min(1).max(20).default(5),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ query, limit }) =>
      guard(async () => {
        const hits = await search.searchPassages(env, tenant, query, limit);
        if (hits.length === 0) {
          return {
            content: [
              {
                type: "text" as const,
                text: "No indexed document matched that closely. Try different wording, or index the source with ingest_document.",
              },
            ],
            structuredContent: { hits: [], abstained: true },
          };
        }
        const summary = hits
          .map((h, i) => `${i + 1}. [${h.title} #${h.position}] ${h.content.slice(0, 160)}…`)
          .join("\n");
        return {
          content: [{ type: "text" as const, text: `Found ${hits.length} passage(s):\n${summary}` }],
          structuredContent: { hits, abstained: false },
        };
      })
  );
}
