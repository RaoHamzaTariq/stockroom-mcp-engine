import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { AuthContext } from "../auth/auth";
import type { TenantContext } from "../auth/tenant";
import * as suppliers from "../db/suppliers";
import { SupplierError } from "../db/suppliers";
import { makeGuard } from "./guard";

const read = { readOnlyHint: true, openWorldHint: false };
const write = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };

/**
 * Registers the supplier tools:
 *   - `list_suppliers` read the company's suppliers (optionally by name);
 *   - `save_supplier`  admin/owner create or update one (upsert by name).
 *
 * @param server - The MCP server to register on.
 * @param env - Worker bindings (Hyperdrive → Neon, billing DO).
 * @param _authCtx - Verified caller (suppliers are company data, not per user).
 * @param tenant - Verified company scope for every query.
 */
export function registerSupplierTools(
  server: McpServer,
  env: Env,
  _authCtx: AuthContext,
  tenant: TenantContext
) {
  const guard = makeGuard(env, tenant);
  const isManager = tenant.role === "owner" || tenant.role === "admin";

  server.registerTool(
    "list_suppliers",
    {
      description:
        "List the company's suppliers with contact email and lead time. Optionally filter by name.",
      inputSchema: {
        search: z.string().trim().max(80).optional().describe("Name fragment to filter by"),
      },
      annotations: read,
    },
    ({ search }) =>
      guard(async () => {
        const rows = await suppliers.listSuppliers(env, tenant, search);
        return {
          content: [{ type: "text" as const, text: `${rows.length} supplier(s):` }],
          structuredContent: { items: rows },
        };
      })
  );

  server.registerTool(
    "save_supplier",
    {
      description:
        "Admin or owner: create a supplier, or update the one with the same name. Lead time is in days.",
      inputSchema: {
        name: z.string().trim().min(1).max(120),
        contact_email: z.string().email().max(200).optional(),
        lead_time_days: z.number().int().min(0).max(365).default(7),
      },
      annotations: write,
    },
    ({ contact_email, lead_time_days, name }) =>
      guard(async () => {
        if (!isManager) {
          return {
            isError: true,
            content: [{ type: "text" as const, text: "Only admins and owners can change suppliers." }],
          };
        }
        try {
          const saved = await suppliers.saveSupplier(env, tenant, {
            name,
            contactEmail: contact_email,
            leadTimeDays: lead_time_days,
          });
          return {
            content: [{ type: "text" as const, text: `Supplier saved: ${saved.name}` }],
            structuredContent: saved,
          };
        } catch (err) {
          if (err instanceof SupplierError) {
            return { isError: true, content: [{ type: "text" as const, text: err.message }] };
          }
          throw err;
        }
      })
  );
}
