# Step 08: Search by Meaning with pgvector (Answers That Cite or Abstain)

**Deployed MCP Server URL:** `https://learn-mcp-step-08.raohamza6767.workers.dev/mcp`  
**Auth Database:** Cloudflare D1 (`learn-mcp-step-08-auth`, Better Auth + Organizations)  
**Business & Vector Database:** Neon Postgres (`step-08` database on general branch) via Cloudflare Hyperdrive (`HYPERDRIVE`)  
**Embeddings Model:** Cloudflare Workers AI `@cf/baai/bge-m3` (1,024 dimensions)  
**Per-Company Settings Store:** Cloudflare Workers KV (`SETTINGS`)

---

## 1. Executive Summary
Step 08 adds **semantic search (search by meaning)** directly inside Neon Postgres using the `pgvector` extension. Rather than standing up a separate vector database (which would duplicate data and require a second tenancy/security layer), policy documents, passages, and product embeddings live in the same Postgres database under the exact same `FORCE ROW LEVEL SECURITY` and `forTenant` transaction isolation built in Steps 06–07.

Every answer returned by `search_sales_policy` **cites** its source (`doc_id` and `line_no`), and **abstains** (`abstained: true`) when no passage clears the similarity threshold (`0.25`), preventing confident hallucinations on uncovered topics.

---

## 2. Schema & pgvector Design (`db/migrations/006_pgvector_policies.sql`)
- **Extension:** `CREATE EXTENSION IF NOT EXISTS vector;`
- **`public.policy_documents`:**
  - Composite primary key `(org_id, doc_id)`
  - Stores `title` and `updated_at`
- **`public.policy_passages`:**
  - Composite primary key `(org_id, doc_id, line_no)`
  - Composite foreign key `(org_id, doc_id)` referencing `policy_documents` (`ON DELETE CASCADE`)
  - `text TEXT NOT NULL` — one rule per row
  - `embedding vector(1024) NOT NULL` — matches `@cf/baai/bge-m3` output dimensions
- **`public.products`:**
  - Extended with `description TEXT` and `embedding vector(1024)` for semantic product discovery (`find_products`).
- **Row-Level Security:**
  - `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY` on `policy_documents` and `policy_passages`.
  - `USING (org_id = current_setting('app.tenant_id', true))` and matching `WITH CHECK`.
  - `mcp_connector` granted `SELECT, INSERT, UPDATE, DELETE`; `TRUNCATE` revoked from `mcp_connector` and `PUBLIC`.

---

## 3. Embeddings & Deterministic Test Embedder (`src/embedder.ts`)
- **Production (`env.AI`):** Calls `env.AI.run("@cf/baai/bge-m3", { text: [text] })` and validates that the returned vector has exactly `1024` dimensions.
- **Offline / CI (`deterministicTestEmbed`):** Maps normalized word tokens into a unit-length 1,024-dimensional vector using FNV-1a hashing so unit tests, `db/embed-policies.mjs`, and `evals/run-retrieval.mjs` run deterministically without network calls.

---

## 4. MCP Tools (`src/policy-tools.ts`)

### 4.1 `search_sales_policy` (`readOnlyHint: true`)
1. Embeds `question` into a 1,024-d vector.
2. Runs inside `forTenant(env, tenant, ...)` ordered by cosine distance (`embedding <=> $2::vector ASC LIMIT 3`).
3. Computes `similarity = 1 - (embedding <=> $2::vector)`.
4. **Cite or Abstain:**
   - If `topSimilarity < 0.25` (or 0 rows), returns `{ abstained: true, message: "No policy passage was close enough..." }`.
   - Otherwise returns up to 3 passages with `doc_id`, `line_no`, `text`, and `similarity`.

### 4.2 `find_products` (`readOnlyHint: true`)
- Embeds `query` and searches `public.products` by cosine distance (with an `ILIKE` fallback for products without embeddings yet), scoped to `tenant.orgId`.

### 4.3 `add_policy_document` (Admin / Owner only)
- Enforces `tenant.role === "admin" || tenant.role === "owner"`.
- Splits `content` into one passage per non-empty line, embeds each line via `embedText(env, line)`, and replaces the previous version of `(org_id, doc_id)` inside a single `forTenant` transaction.

---

## 5. Real-World Scenarios & Edge Cases

### Scenario A: Paraphrased Policy Question (Citation)
- **User asks:** *"Can I give a 15% discount to a new customer?"*
- **Behaviour:** `search_sales_policy` finds `discounts.md` line 1 (10% max for Company A; 20% max for Company B) and line 3 (15%+ requires Sales Director approval), returning exact `doc_id` + `line_no` citations.

### Scenario B: Uncovered Topic (Abstention)
- **User asks:** *"What is our dress code for warehouse staff?"*
- **Behaviour:** Top cosine similarity is below `0.25`, so `search_sales_policy` returns `abstained: true`, instructing the model to state that the policies do not cover this topic rather than guessing.

### Scenario C: Cross-Tenant Policy Isolation
- **Setup:** Company A (`personal-q9Rr8uvQpq9zFAeYBCGyRi1MLILkKjr3`) has a 10% new-customer discount limit; Company B (`personal-Tw4lKDMmLDmvh0YbmctRP7kHHGWFm0W8`) has a 20% limit.
- **Behaviour:** Both companies ask the exact same question; `forTenant` + `FORCE RLS` ensures each company only sees its own policy passages.

### Scenario D: Exact Codes vs Meaning
- **Trade-off:** Embeddings excel at paraphrased questions, whereas exact SKUs or product codes (`PROD-01`) can be missed by pure vector search—handled in `find_products` via `ILIKE` fallback alongside vector similarity.

---

## 6. Retrieval Evaluation (`evals/retrieval.json` & `evals/run-retrieval.mjs`)
- **Dataset:** 12 curated questions (6 per company: 5 expected to hit a specific `doc_id` + `line_no` in top 3, and 1 expected to `abstain`).
- **Command:** `npm run eval:retrieval`
- **Gate:** Exits with code `1` if any expected citation is missed or any out-of-scope question fails to abstain.

---

## Step 09: Generative UI with MCP Apps

### What Was Built
- Self-contained React widgets (`OrdersTable`, `SalesChart`, `OrderForm`) bundled with Vite + `vite-plugin-singlefile` into `src/widget-bundles.ts`.
- Registered `ui://orders-table`, `ui://sales-chart`, and `ui://order-form` resources via `registerAppResource` and linked `list_orders`, `get_sales_summary`, and `show_order_form` via `registerAppTool`.
- Returned both concise text summaries and `structuredContent` for non-UI fallback.
- Verified multi-tenant isolation using two separate accounts (`raohamza6767@gmail.com` / `personal-KyZEo4t3jolUUCAypBDqipVYRp9a1heN` and `aiwithbuddy60@gmail.com` / `personal-qd4nyE2tBARCAoOtFWJ77xvPpRso0Lpm`).

### Client Portability Observations (Claude vs. ChatGPT)
- **ChatGPT:** Rendered the interactive `OrdersTable` and `SalesChart` widgets inline in chat.
- **Claude (claude.ai web):** Connected and called `get_sales_summary` (`Sales summary grouped by month (12 groups)`), but did not render the `ui://` iframe inline—falling back cleanly to the tool's text summary.
