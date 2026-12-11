import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { AuthContext } from "../auth/auth";
import { forTenant } from "../db/db";
import type { TenantContext } from "../auth/tenant";
import { getUserStateStub } from "../workers/user-state";

export async function enforceWriteRateLimit(
  env: Env,
  orgId: string,
  userId: string
): Promise<{ isError: true; content: Array<{ type: "text"; text: string }> } | null> {
  const stub = getUserStateStub(env, orgId, userId);
  const res = await stub.checkRateLimit();
  if (!res.allowed) {
    return {
      isError: true,
      content: [
        {
          type: "text",
          text: `Rate limit exceeded (max 20 write tool calls per minute). Please wait ${res.retryAfterSeconds}s before trying again.`,
        },
      ],
    };
  }
  return null;
}

export function registerDraftTools(
  server: McpServer,
  env: Env,
  authCtx: AuthContext,
  tenant: TenantContext
) {
  server.registerTool(
    "add_to_draft",
    {
      description:
        "Add a product line item to your in-progress draft order (stored per user in a Durable Object).",
      inputSchema: {
        customer_id: z.string().min(1),
        product_id: z.string().min(1),
        quantity: z.number().int().positive(),
        order_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async ({ customer_id, product_id, quantity, order_date }) => {
      const limited = await enforceWriteRateLimit(env, tenant.orgId, authCtx.userId);
      if (limited) return limited;

      const stub = getUserStateStub(env, tenant.orgId, authCtx.userId);
      const draft = await stub.addToDraft(customer_id, product_id, quantity, order_date);
      return {
        content: [
          {
            type: "text",
            text: `Added ${quantity}x ${product_id} to draft for ${draft.customer_id} (${draft.items.length} item(s) total).`,
          },
        ],
        structuredContent: draft,
      };
    }
  );

  server.registerTool(
    "view_draft",
    {
      description: "View your current in-progress draft order.",
      annotations: { readOnlyHint: true },
    },
    async () => {
      const stub = getUserStateStub(env, tenant.orgId, authCtx.userId);
      const draft = await stub.viewDraft();
      if (!draft) {
        return {
          content: [{ type: "text", text: "Your draft order is currently empty." }],
        };
      }
      return {
        content: [{ type: "text", text: JSON.stringify(draft, null, 2) }],
        structuredContent: draft,
      };
    }
  );

  server.registerTool(
    "clear_draft",
    {
      description:
        "Clear your current in-progress draft order. Requires confirm: 'CONFIRM'.",
      inputSchema: {
        confirm: z.literal("CONFIRM"),
      },
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    async () => {
      const limited = await enforceWriteRateLimit(env, tenant.orgId, authCtx.userId);
      if (limited) return limited;

      const stub = getUserStateStub(env, tenant.orgId, authCtx.userId);
      await stub.clearDraft();
      return {
        content: [{ type: "text" as const, text: "Draft order cleared." }],
      };
    }
  );

  server.registerTool(
    "submit_draft",
    {
      description:
        "Validate your current draft order, save it to Neon Postgres, and clear the draft.",
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async () => {
      const limited = await enforceWriteRateLimit(env, tenant.orgId, authCtx.userId);
      if (limited) return limited;

      const stub = getUserStateStub(env, tenant.orgId, authCtx.userId);
      const draft = await stub.viewDraft();
      if (!draft || !draft.customer_id || draft.items.length === 0) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "Cannot submit: your draft order is empty or missing a customer_id.",
            },
          ],
        };
      }

      const orderId = `ORD-${Date.now()}`;
      const effectiveDate = draft.order_date ?? new Date().toISOString().slice(0, 10);

      const created = await forTenant(env, tenant, async (client) => {
        const custRes = await client.query(
          "SELECT customer_id FROM public.customers WHERE org_id = $1 AND customer_id = $2",
          [tenant.orgId, draft.customer_id]
        );
        if (custRes.rowCount === 0) {
          throw new Error("Customer not found.");
        }

        await client.query(
          "INSERT INTO public.orders (org_id, order_id, customer_id, order_date) VALUES ($1, $2, $3, $4)",
          [tenant.orgId, orderId, draft.customer_id, effectiveDate]
        );

        let total = 0;
        for (const item of draft.items) {
          const prodRes = await client.query(
            "SELECT catalog_price FROM public.products WHERE org_id = $1 AND product_id = $2",
            [tenant.orgId, item.product_id]
          );
          if (prodRes.rowCount === 0) {
            throw new Error(`Product ${item.product_id} not found.`);
          }
          const unitPrice = Number(prodRes.rows[0].catalog_price);
          total += unitPrice * item.quantity;

          await client.query(
            `INSERT INTO public.order_items (org_id, order_id, product_id, quantity, unit_price)
             VALUES ($1, $2, $3, $4, $5)`,
            [tenant.orgId, orderId, item.product_id, item.quantity, unitPrice]
          );
        }

        return { orderId, customer_id: draft.customer_id, order_date: effectiveDate, total };
      });

      await stub.clearDraft();

      return {
        content: [
          {
            type: "text",
            text: `Submitted draft as order ${created.orderId} for ${created.customer_id} ($${created.total.toFixed(2)}).`,
          },
        ],
        structuredContent: created,
      };
    }
  );
}
