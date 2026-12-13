import type { McpServer } from "@modelcontextprotocol/server";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
import type { TenantContext } from "../auth/tenant";
import * as inventory from "../db/inventory";
import { KPI_DASHBOARD_URI, REORDER_FORM_URI, STOCK_TABLE_URI } from "../widgets";
import { makeGuard } from "./guard";

const reply = (text: string, data: object) => ({
  content: [{ type: "text" as const, text: `${text}\n${JSON.stringify(data)}` }],
  structuredContent: data as Record<string, unknown>,
});

const fail = (text: string) => ({ isError: true, content: [{ type: "text" as const, text }] });

const read = { readOnlyHint: true, openWorldHint: false };
const write = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };

const sku = z.string().trim().min(1).max(40).describe("Product code");
const warehouse = z.string().trim().min(1).max(80).describe("Warehouse name");

/**
 * Registers the core inventory tools:
 *   - `get_inventory_dashboard` one-call KPI summary;
 *   - `list_stock`              paginated stock by product and warehouse;
 *   - `record_stock_movement`   add/remove stock (idempotent on its key);
 *   - `save_product` / `save_warehouse` catalog writes (admin/owner).
 *
 * Every handler runs through the shared guard: monthly plan gate first,
 * then safe error handling.
 *
 * @param server - The MCP server to register on.
 * @param env - Worker bindings (Hyperdrive → Neon, billing DO).
 * @param tenant - Verified company scope for every query.
 */
export function registerInventoryTools(server: McpServer, env: Env, tenant: TenantContext) {
  const guard = makeGuard(env, tenant);
  const isManager = tenant.role === "owner" || tenant.role === "admin";
  const managersOnly = () => fail("Only admins and owners can change the catalog.");

  registerAppTool(
    server,
    "get_inventory_dashboard",
    {
      description: "Summary of products, suppliers, low stock, pending orders and units per warehouse.",
      annotations: read,
      _meta: { ui: { resourceUri: KPI_DASHBOARD_URI } },
    },
    () =>
      guard(async () => reply("Inventory summary:", await inventory.getDashboard(env, tenant)))
  );

  registerAppTool(
    server,
    "list_stock",
    {
      description: "List stock by product and warehouse. Can search, filter by warehouse or show only low stock.",
      inputSchema: z.object({
        search: z.string().max(80).optional(),
        warehouse: warehouse.optional(),
        low_only: z.boolean().optional(),
        limit: z.number().int().min(1).max(100).default(25),
        offset: z.number().int().min(0).default(0),
      }),
      annotations: read,
      _meta: { ui: { resourceUri: STOCK_TABLE_URI } },
    },
    ({ low_only, ...filter }) =>
      guard(async () => {
        const result = await inventory.listStock(env, tenant, { ...filter, lowOnly: low_only });
        return reply(`${result.items.length} stock rows:`, result);
      })
  );

  registerAppTool(
    server,
    "record_stock_movement",
    {
      description: "Add or remove stock. Use a positive change to add and a negative change to remove.",
      inputSchema: z.object({
        sku,
        warehouse,
        change: z.number().int().min(-100000).max(100000).refine((n) => n !== 0, "Change cannot be zero"),
        reason: z.string().trim().min(3).max(200),
        idempotency_key: z.string().min(8).max(80).describe("New unique value per movement; reuse it only to retry"),
      }),
      annotations: write,
      _meta: { ui: { resourceUri: REORDER_FORM_URI } },
    },
    ({ idempotency_key, ...input }) =>
      guard(async () => {
        const result = await inventory.recordMovement(env, tenant, { ...input, key: idempotency_key });
        return reply(result.duplicate ? "Already recorded." : "Stock updated.", result);
      })
  );

  server.registerTool(
    "save_product",
    {
      description: "Admin or owner: create a product, or update the one with the same SKU.",
      inputSchema: {
        sku,
        name: z.string().trim().min(1).max(120),
        unit: z.string().trim().min(1).max(20).default("each"),
        reorder_level: z.number().int().min(0).max(100000).default(0),
      },
      annotations: write,
    },
    ({ reorder_level, ...product }) =>
      guard(async () => {
        if (!isManager) return managersOnly();
        await inventory.saveProduct(env, tenant, { ...product, reorderLevel: reorder_level });
        return reply("Product saved.", { sku: product.sku });
      })
  );

  server.registerTool(
    "save_warehouse",
    { description: "Admin or owner: create a warehouse.", inputSchema: { name: warehouse }, annotations: write },
    ({ name }) =>
      guard(async () => {
        if (!isManager) return managersOnly();
        await inventory.saveWarehouse(env, tenant, name);
        return reply("Warehouse saved.", { name });
      })
  );
}
