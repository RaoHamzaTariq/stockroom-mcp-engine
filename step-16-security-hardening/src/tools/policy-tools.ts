import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { forTenant } from "../db/db";
import { embedText, toPgVector } from "../db/embedder";
import type { TenantContext } from "../auth/tenant";

const SIMILARITY_THRESHOLD = 0.18;

export function registerPolicyTools(
  server: McpServer,
  env: Env,
  tenant: TenantContext
) {
  server.registerTool(
    "search_sales_policy",
    {
      description:
        "Search your company's sales policy documents by meaning. Returns up to 3 cited passages (document + line_no) or abstains when nothing is close enough.",
      inputSchema: {
        question: z.string().min(3),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ question }) => {
      const vec = await embedText(env, question);
      const vecStr = toPgVector(vec);

      const rows = await forTenant(env, tenant, async (client) => {
        const { rows } = await client.query(
          `SELECT doc_id, line_no, text,
                  (1 - (embedding <=> $2::vector))::NUMERIC(6,4) AS similarity
           FROM public.policy_passages
           WHERE org_id = $1
           ORDER BY embedding <=> $2::vector
           LIMIT 3`,
          [tenant.orgId, vecStr]
        );
        return rows;
      });

      const topSim = rows.length > 0 ? Number(rows[0].similarity) : 0;
      if (rows.length === 0 || topSim < SIMILARITY_THRESHOLD) {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  abstained: true,
                  message:
                    "No policy passage was close enough to answer this question. Tell the user the policies do not cover it.",
                  topSimilarity: topSim,
                },
                null,
                2
              ),
            },
          ],
        };
      }

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                abstained: false,
                orgId: tenant.orgId,
                passages: rows.filter((r) => Number(r.similarity) >= SIMILARITY_THRESHOLD),
              },
              null,
              2
            ),
          },
        ],
      };
    }
  );

  server.registerTool(
    "find_products",
    {
      description:
        "Find products by meaning from their name and description, scoped to your company.",
      inputSchema: {
        query: z.string().min(2),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ query }) => {
      const vec = await embedText(env, query);
      const vecStr = toPgVector(vec);

      const rows = await forTenant(env, tenant, async (client) => {
        const { rows } = await client.query(
          `SELECT product_id, name, description, catalog_price,
                  CASE
                    WHEN embedding IS NOT NULL THEN (1 - (embedding <=> $2::vector))::NUMERIC(6,4)
                    ELSE NULL
                  END AS similarity
           FROM public.products
           WHERE org_id = $1
             AND (
               embedding IS NOT NULL
               OR name ILIKE '%' || $3 || '%'
               OR COALESCE(description, '') ILIKE '%' || $3 || '%'
             )
           ORDER BY embedding <=> $2::vector NULLS LAST, product_id
           LIMIT 5`,
          [tenant.orgId, vecStr, query]
        );
        return rows;
      });

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({ orgId: tenant.orgId, products: rows }, null, 2),
          },
        ],
      };
    }
  );

  server.registerTool(
    "add_policy_document",
    {
      description:
        "Add or replace a sales policy document (admin or owner only). Splits the content into one passage per non-empty line, embeds each, and stores them.",
      inputSchema: {
        doc_id: z.string().min(1),
        title: z.string().min(1),
        content: z.string().min(1),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async ({ doc_id, title, content }) => {
      if (tenant.role !== "admin" && tenant.role !== "owner") {
        throw new Error("Forbidden: admin or owner role required.");
      }

      const lines = content
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);

      const embeddings = await Promise.all(
        lines.map((line) => embedText(env, line))
      );

      await forTenant(env, tenant, async (client) => {
        await client.query(
          `INSERT INTO public.policy_documents (org_id, doc_id, title, updated_at)
           VALUES ($1, $2, $3, NOW())
           ON CONFLICT (org_id, doc_id)
           DO UPDATE SET title = EXCLUDED.title, updated_at = NOW()`,
          [tenant.orgId, doc_id, title]
        );
        await client.query(
          "DELETE FROM public.policy_passages WHERE org_id = $1 AND doc_id = $2",
          [tenant.orgId, doc_id]
        );
        for (let i = 0; i < lines.length; i++) {
          await client.query(
            `INSERT INTO public.policy_passages (org_id, doc_id, line_no, text, embedding)
             VALUES ($1, $2, $3, $4, $5::vector)`,
            [tenant.orgId, doc_id, i + 1, lines[i], toPgVector(embeddings[i])]
          );
        }
      });

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              { orgId: tenant.orgId, doc_id, title, passagesStored: lines.length },
              null,
              2
            ),
          },
        ],
      };
    }
  );
}
