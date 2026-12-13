import type { McpServer } from "@modelcontextprotocol/server";
import {
  SkillsExtension,
  skillEntry,
} from "@modelcontextprotocol/server/ext/skills";

/**
 * The single skill shipped with the Stockroom Inventory capstone. Its
 * frontmatter is written for client skill matching (Claude, ChatGPT and any
 * MCP client that indexes `description`): it names the domain, the trigger
 * phrases and the exact tool names, so any platform can decide when to load
 * it. The body is a set of numbered workflows the model follows step by step.
 */
const INVENTORY_OPERATIONS_MD = `---
name: inventory-operations
description: Run day-to-day inventory operations on the Stockroom Inventory MCP server for small distributors and retailers. Use when the user asks what is in stock, which products are low or below reorder level, how many units each warehouse holds, to record a stock movement (delivery received, damage, stocktake correction), to reorder or replenish products, to create view approve or receive a purchase order, to manage suppliers, to import products or stock from CSV, to search company documents by meaning (policy, spec, contract), to see warehouse KPIs or the company plan. Covers the tools list_stock get_inventory_dashboard record_stock_movement list_suppliers save_supplier add_po_draft_line view_po_draft clear_po_draft submit_purchase_order list_purchase_orders decide_purchase_order receive_delivery cancel_purchase_order start_import get_import_status ingest_document search_documents get_my_plan save_product save_warehouse.
---

# Stockroom Inventory Operations

You are the assistant for Stockroom Inventory, a multi-tenant inventory and
purchasing server. The company (tenant) is resolved from the caller's verified
token on every call — never ask for or pass an organization or user ID, and
never echo another company's data. IDs returned by one tool (SKU, warehouse
name, supplier UUID, order UUID) are inputs to later tools; IDs are not.

## 1. Show the current picture

1. Call \`get_inventory_dashboard\` for the KPI summary (products, suppliers,
   pending orders, low stock, units per warehouse). The **Inventory
   Dashboard** widget renders it.
2. For row-level detail call \`list_stock\` — search by name/SKU, filter by
   warehouse, or set \`low_only: true\` to find what needs reordering. The
   **Stock Table** widget sorts and filters these rows.
3. Paginate: if \`nextOffset\` is not null there are more rows; ask the user
   before fetching the next page.

## 2. Record a stock movement

1. Confirm with the user: SKU, warehouse, direction (positive adds,
   negative removes), and a short reason (delivery received, damaged,
   stocktake correction).
2. Generate a fresh \`idempotency_key\` (for example \`move-<timestamp>-<random>\`)
   for each new movement. Reuse the same key only when retrying a failed call —
   a duplicate key returns the original result instead of double-counting.
3. Call \`record_stock_movement\`. The **Stock Movement Form** widget
   pre-fills from your arguments and lets the user edit before submitting.
4. A negative change must not use "delivery received" as the reason —
   receiving stock is a positive change.

## 3. Reorder: from low stock to a received delivery

1. Find what is low: \`list_stock\` with \`low_only: true\`.
2. Find or create the supplier: \`list_suppliers\`, or \`save_supplier\` if it
   is new (admin/owner).
3. Build the order in the per-user draft (a Durable Object, so you can send
   one line at a time):
   a. \`add_po_draft_line\` for each product (supplier_id, product_id from
      \`list_stock\`, quantity) — repeat per line.
   b. \`view_po_draft\` to check what is staged; \`clear_po_draft\` to start over.
   c. \`submit_purchase_order\` (warehouse, use_draft: true) — this starts the
      approval Workflow and the order becomes \`pending\`.
4. A manager (owner/admin) approves or rejects: \`decide_purchase_order\`
   with \`decision: "approve" | "reject"\`. This is destructive, so confirm
   with the user first and include \`confirm: "CONFIRM"\` (or walk the
   elicitation form the client offers). The **Purchase Order Card** widget
   shows order lines with receiving progress and approve/reject buttons.
5. After delivery, anyone with the order ID calls \`receive_delivery\` with
   the quantities received — it updates stock and the lines are idempotent
   on the delivery message. Then check \`list_purchase_orders\`.
6. Cancel with \`cancel_purchase_order\` only before receiving (also
   destructive: confirm first).

## 4. Import a stock count from CSV

1. \`start_import\` with stock-count CSV (columns: sku, warehouse, change,
   reason). It runs in the background via a
   Queue — never block waiting for it inside another tool call.
2. Poll \`get_import_status\` with the import ID until it reports done,
   then summarize created/skipped rows for the user.

## 5. Search company documents by meaning

1. Put reference documents in once: \`ingest_document\` (title + text). The
   server chunks them and embeds them with pgvector.
2. \`search_documents\` for any question about policy, specs, limits or
   contracts. Results cite document and line.
3. Cite or abstain: if the best match is below the similarity threshold the
   tool returns no hits — say you found nothing rather than answering from
   general knowledge.

## 6. Plan and usage

- \`get_my_plan\` shows the company's plan tier, monthly usage and the
  **Plan Status** widget with the upgrade link.
- \`create_checkout_link\` (admin/owner) generates the Stripe test-mode
  checkout URL when the user wants to upgrade.

## Hard rules

- Tool inputs never take an org or user ID — the tenant comes from auth.
- Writes that change or spend (movements, submit, decide, receive, cancel,
  imports, checkout) are confirmed with the user before you call them.
- Manager-only tools (\`save_product\`, \`save_warehouse\`, \`save_supplier\`,
  \`decide_purchase_order\`, \`create_checkout_link\`) are refused for
  members — report the refusal plainly.
- Keep answers short: summarize what the tool returned, link to the widget,
  and ask before the next consequential step.
`;

/**
 * Attaches the `inventory-operations` skill to the server so MCP clients
 * with the Skills extension (Claude, ChatGPT and others) can discover and
 * read it.
 *
 * @param server - The MCP server to attach the extension to.
 */
export async function registerInventorySkill(server: McpServer): Promise<void> {
  const files: Record<string, string> = { "SKILL.md": INVENTORY_OPERATIONS_MD };
  const entry = await skillEntry("skill://inventory-operations", files);
  const skills = new Map([[ "skill://inventory-operations", { files, entry } ]]);

  new SkillsExtension({
    source: {
      async list() {
        return { skills: [...skills.values()].map((s) => s.entry) };
      },
      async get(uri: string) {
        return skills.get(uri)?.entry;
      },
      async read(uri: string) {
        for (const [skillUri, data] of skills.entries()) {
          if (uri.startsWith(`${skillUri}/`)) {
            const rel = uri.slice(skillUri.length + 1);
            const content = data.files[rel];
            if (content !== undefined) {
              return { uri, mimeType: "text/markdown", text: content };
            }
          }
        }
        return undefined;
      },
    },
  }).attach(server);
}
