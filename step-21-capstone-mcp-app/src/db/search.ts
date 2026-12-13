import type { TenantContext } from "../auth/tenant";
import { forTenant } from "./db";
import { record } from "./audit";
import { embedText, toPgVector } from "./embedder";

/** A rule the caller can fix; its message is safe to show. */
export class SearchError extends Error {}

/**
 * Minimum cosine similarity for a passage to count as a match. Below it the
 * search tool abstains instead of quoting something only loosely related —
 * a citation must actually support the question.
 */
export const MATCH_THRESHOLD = 0.3;

const MAX_PASSAGES = 50;
const PASSAGE_CHARS = 600;

/**
 * Splits text into passages of at most `PASSAGE_CHARS`, breaking on sentence
 * boundaries where possible so quotes stay readable.
 *
 * @param text - Full document text (already size-checked by the caller).
 * @returns Non-empty passages in order.
 */
export function splitPassages(text: string): string[] {
  const cleaned = text.replace(/\r\n/g, "\n").trim();
  if (!cleaned) return [];
  const sentences = cleaned.match(/[^.!?\n]+[.!?]?|\n+/g) ?? [cleaned];
  const passages: string[] = [];
  let current = "";
  for (const sentence of sentences) {
    if (current && current.length + sentence.length > PASSAGE_CHARS) {
      passages.push(current.trim());
      current = "";
    }
    current += sentence;
    // One punctuation-free sentence longer than the cap is hard-split, so a
    // single huge block can never become a single huge embedding.
    while (current.length > PASSAGE_CHARS) {
      passages.push(current.slice(0, PASSAGE_CHARS).trim());
      current = current.slice(PASSAGE_CHARS);
    }
  }
  if (current.trim()) passages.push(current.trim());
  return passages.slice(0, MAX_PASSAGES);
}

/**
 * Stores one supplier document (contract, price list, spec) as embedded
 * passages so later questions can find it by meaning, not by exact words.
 * Admin/owner only — enforced in the tool layer.
 *
 * @param env - Worker bindings (Hyperdrive → Neon, AI for embeddings).
 * @param tenant - Verified company scope; RLS applies to both tables.
 * @param input - Supplier the document belongs to, its title, full text.
 * @returns The document id and how many passages were embedded.
 * @throws {SearchError} When the supplier is unknown or the text is empty.
 */
export function ingestDocument(
  env: Env,
  tenant: TenantContext,
  input: { supplierId: string; title: string; content: string }
) {
  const passages = splitPassages(input.content);
  if (passages.length === 0) throw new SearchError("The document has no text to index.");

  return forTenant(env, tenant, async (client) => {
    const supplier = await client.query(
      `SELECT 1 FROM suppliers WHERE org_id = $1 AND id = $2`,
      [tenant.orgId, input.supplierId]
    );
    if (supplier.rowCount === 0) {
      throw new SearchError("Supplier not found in this company.");
    }

    const doc = await client.query<{ id: string }>(
      `INSERT INTO documents (org_id, supplier_id, title) VALUES ($1, $2, $3) RETURNING id`,
      [tenant.orgId, input.supplierId, input.title]
    );
    const docId = doc.rows[0].id;

    for (let i = 0; i < passages.length; i++) {
      const vector = toPgVector(await embedText(env, passages[i]));
      await client.query(
        `INSERT INTO document_passages (org_id, document_id, position, content, embedding)
         VALUES ($1, $2, $3, $4, $5::vector)`,
        [tenant.orgId, docId, i, passages[i], vector]
      );
    }

    await record(client, tenant, "document.ingested", docId, {
      title: input.title,
      passages: passages.length,
    });
    return { documentId: docId, passages: passages.length };
  });
}

export interface SearchHit {
  document_id: string;
  title: string;
  position: number;
  content: string;
  score: number;
}

/**
 * Finds passages whose embedding is close to the query's — search by
 * meaning, with a citation (document + position) for every hit. Results
 * below `MATCH_THRESHOLD` are dropped; an empty result means the tool
 * should say it found nothing rather than guess.
 *
 * @param env - Worker bindings (Hyperdrive → Neon, AI for the query embedding).
 * @param tenant - Verified company scope; RLS limits passages to this company.
 * @param query - The user's question or keywords.
 * @param limit - Maximum hits to return (default 5).
 * @returns Matching passages, best first, each with title and score.
 */
export async function searchPassages(
  env: Env,
  tenant: TenantContext,
  query: string,
  limit = 5
): Promise<SearchHit[]> {
  const vector = toPgVector(await embedText(env, query));
  return forTenant(env, tenant, async (client) => {
    const { rows } = await client.query<SearchHit>(
      `SELECT d.id AS document_id, d.title, p.position, p.content,
              1 - (p.embedding <=> $1::vector) AS score
       FROM document_passages p
       JOIN documents d ON d.org_id = p.org_id AND d.id = p.document_id
       WHERE p.org_id = $2 AND 1 - (p.embedding <=> $1::vector) >= $4
       ORDER BY p.embedding <=> $1::vector
       LIMIT $3`,
      [vector, tenant.orgId, limit, MATCH_THRESHOLD]
    );
    return rows.map((r) => ({ ...r, score: Number(r.score) }));
  });
}
