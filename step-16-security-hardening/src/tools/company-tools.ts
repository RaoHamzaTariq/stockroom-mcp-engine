import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { tenantKey, type TenantContext } from "../auth/tenant";

function assertAdmin(tenant: TenantContext) {
  if (tenant.role !== "admin" && tenant.role !== "owner") {
    throw new Error("Forbidden: admin or owner role required.");
  }
}

export function registerCompanyTools(
  server: McpServer,
  env: Env & { DB: D1Database },
  tenant: TenantContext
) {
  server.registerTool(
    "list_my_companies",
    {
      description:
        "List all companies (organizations) the signed-in user belongs to, along with their role.",
      annotations: { readOnlyHint: true },
    },
    async () => {
      const { results } = await env.DB.prepare(
        `SELECT o.id, o.name, o.slug, m.role
         FROM member m
         JOIN organization o ON o.id = m.organizationId
         WHERE m.userId = ?`
      )
        .bind(tenant.userId)
        .all();

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              { activeOrgId: tenant.orgId, tier: tenant.tier, companies: results ?? [] },
              null,
              2
            ),
          },
        ],
      };
    }
  );

  server.registerTool(
    "get_company_settings",
    {
      description:
        "Get the active company's settings (tier, currency, maxOrderItems) from KV.",
      annotations: { readOnlyHint: true },
    },
    async () => {
      const key = tenantKey(tenant, "settings");
      const settings = (await env.SETTINGS.get(key, "json")) ?? {
        tier: tenant.tier,
        currency: "USD",
        maxOrderItems: 50,
      };
      return {
        content: [{ type: "text", text: JSON.stringify({ orgId: tenant.orgId, settings }, null, 2) }],
      };
    }
  );

  server.registerTool(
    "update_company_settings",
    {
      description:
        "Update the active company's settings in KV (admin or owner only).",
      inputSchema: {
        currency: z.string().length(3).optional(),
        maxOrderItems: z.number().int().min(1).max(500).optional(),
        tier: z.enum(["shared", "enterprise"]).optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async ({ currency, maxOrderItems, tier }) => {
      assertAdmin(tenant);
      const key = tenantKey(tenant, "settings");
      const current = ((await env.SETTINGS.get(key, "json")) as Record<string, unknown>) ?? {
        tier: tenant.tier,
        currency: "USD",
        maxOrderItems: 50,
      };
      const updated = {
        ...current,
        ...(currency ? { currency } : {}),
        ...(maxOrderItems !== undefined ? { maxOrderItems } : {}),
        ...(tier ? { tier } : {}),
      };
      await env.SETTINGS.put(key, JSON.stringify(updated));
      return {
        content: [{ type: "text", text: JSON.stringify({ orgId: tenant.orgId, settings: updated }, null, 2) }],
      };
    }
  );

  server.registerTool(
    "invite_member",
    {
      description:
        "Invite a user by email to the active company with a role (admin or owner only).",
      inputSchema: {
        email: z.string().email(),
        role: z.enum(["member", "admin"]).default("member"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async ({ email, role }) => {
      assertAdmin(tenant);
      const id = crypto.randomUUID();
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      await env.DB.prepare(
        `INSERT INTO invitation (id, organizationId, email, role, status, expiresAt, inviterId)
         VALUES (?, ?, ?, ?, 'pending', ?, ?)`
      )
        .bind(id, tenant.orgId, email, role, expiresAt, tenant.userId)
        .run();

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({ invitationId: id, orgId: tenant.orgId, email, role, status: "pending" }, null, 2),
          },
        ],
      };
    }
  );

  server.registerTool(
    "remove_member",
    {
      description:
        "Remove a member from the active company by userId (admin or owner only).",
      inputSchema: {
        targetUserId: z.string().min(1),
      },
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    async ({ targetUserId }) => {
      assertAdmin(tenant);
      if (targetUserId === tenant.userId) {
        throw new Error("Cannot remove yourself.");
      }
      const res = await env.DB.prepare(
        "DELETE FROM member WHERE organizationId = ? AND userId = ?"
      )
        .bind(tenant.orgId, targetUserId)
        .run();

      if ((res.meta?.changes ?? 0) === 0) {
        throw new Error("Member not found.");
      }
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({ removed: true, orgId: tenant.orgId, userId: targetUserId }, null, 2),
          },
        ],
      };
    }
  );
}
