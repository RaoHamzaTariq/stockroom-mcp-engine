import type { McpServer } from "@modelcontextprotocol/server";
import type { AuthContext } from "../auth/auth";
import type { TenantContext } from "../auth/tenant";
import { listCompanyMembers } from "../auth/membership";
import { makeGuard } from "./guard";

/**
 * Registers the team tool:
 *   - `list_members` everyone in the caller's company with their role
 *     (from D1, scoped to the verified company — never tool input).
 *
 * @param server - The MCP server to register on.
 * @param env - Worker bindings (D1, billing DO).
 * @param _authCtx - Verified caller (members are company data, not per user).
 * @param tenant - Verified company scope for the query.
 */
export function registerTeamTools(
  server: McpServer,
  env: Env,
  _authCtx: AuthContext,
  tenant: TenantContext
) {
  const guard = makeGuard(env, tenant);

  server.registerTool(
    "list_members",
    {
      description:
        "List the people in your company with their roles (owner, admin, member). Role changes made by an admin take effect immediately.",
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    () =>
      guard(async () => {
        const members = await listCompanyMembers(env.DB, tenant.orgId);
        return {
          content: [{ type: "text" as const, text: `${members.length} member(s):` }],
          structuredContent: { items: members },
        };
      })
  );
}
