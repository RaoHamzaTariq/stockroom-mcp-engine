import type { McpServer } from "@modelcontextprotocol/server";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
import type { AuthContext } from "../auth/auth";
import type { TenantContext } from "../auth/tenant";
import * as po from "../db/purchase-orders";
import { PurchaseOrderError } from "../db/purchase-orders";
import { forTenant } from "../db/db";
import { PO_CARD_URI } from "../widgets";
import { makeGuard } from "./guard";
import { confirmDestructive } from "./confirm";
import { getUserStateStub, DraftError, type DraftPurchaseOrder } from "../workers/user-state";

const read = { readOnlyHint: true, openWorldHint: false };
const write = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };

const uuid = z.string().uuid().describe("Id from a previous call (list_suppliers, list_stock, ...)");

/**
 * Registers the purchase-order tools: the multi-message draft held in the
 * per-user Durable Object, submission (which starts the approval Workflow),
 * listing, the manager's decision, delivery receipt and cancellation.
 *
 * @param server - The MCP server to register on.
 * @param env - Worker bindings (Hyperdrive → Neon, DOs, approval Workflow).
 * @param authCtx - Verified caller; the submitter/decider/receiver.
 * @param tenant - Verified company scope for every query.
 */
export function registerPurchaseOrderTools(
  server: McpServer,
  env: Env,
  authCtx: AuthContext,
  tenant: TenantContext
) {
  const guard = makeGuard(env, tenant);
  const isManager = tenant.role === "owner" || tenant.role === "admin";
  const draft = () => getUserStateStub(env, tenant.orgId, authCtx.userId);

  const fail = (text: string) => ({
    isError: true as const,
    content: [{ type: "text" as const, text }],
  });

  /** Maps the domain errors callers can fix to a clean tool result. */
  const asResult = <T>(run: () => Promise<T>) =>
    guard(async () => {
      try {
        return await run();
      } catch (err) {
        if (err instanceof PurchaseOrderError) return fail(err.message);
        if (err instanceof DraftError) return fail(err.message);
        throw err;
      }
    });

  server.registerTool(
    "add_po_draft_line",
    {
      description:
        "Add one line to the purchase order being drafted in this chat (kept per user, 24h). The first line fixes the supplier; later lines must use the same supplier. Quantities for the same product add up.",
      inputSchema: {
        supplier_id: uuid,
        product_id: uuid,
        quantity: z.number().int().min(1).max(100000),
      },
      annotations: write,
    },
    ({ supplier_id, product_id, quantity }) =>
      asResult(async () => {
        const d = await draft().addToDraft(supplier_id, product_id, quantity);
        return {
          content: [
            {
              type: "text" as const,
              text: `Draft has ${d.items.length} line(s) for supplier ${d.supplier_id}. Use submit_purchase_order when ready.`,
            },
          ],
          structuredContent: { supplier_id: d.supplier_id, items: d.items, line_count: d.items.length },
        };
      })
  );

  server.registerTool(
    "view_po_draft",
    {
      description: "Show the purchase-order draft being built in this chat, if any.",
      annotations: read,
    },
    () =>
      asResult(async () => {
        const d: DraftPurchaseOrder | null = await draft().viewDraft();
        if (!d) {
          return {
            content: [{ type: "text" as const, text: "No draft in progress. Use add_po_draft_line to start one." }],
            structuredContent: { items: [] },
          };
        }
        return {
          content: [{ type: "text" as const, text: `Draft for supplier ${d.supplier_id}, ${d.items.length} line(s).` }],
          structuredContent: { supplier_id: d.supplier_id, items: d.items },
        };
      })
  );

  server.registerTool(
    "clear_po_draft",
    {
      description:
        "Discard the purchase-order draft being built in this chat. Requires confirm: 'CONFIRM'.",
      inputSchema: { confirm: z.literal("CONFIRM").optional() },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    ({ confirm }) =>
      asResult(async () => {
        const check = await confirmDestructive(
          server,
          "Discard the purchase-order draft in this chat?",
          confirm
        );
        if (!check.confirmed) return check.reply;
        await draft().clearDraft();
        return {
          content: [{ type: "text" as const, text: "Draft discarded." }],
          structuredContent: { cleared: true },
        };
      })
  );

  server.registerTool(
    "submit_purchase_order",
    {
      description:
        "Submit a purchase order for approval: either the draft built in this chat (use_draft: true) or explicit lines. Returns the order id; a manager approves or rejects it with decide_purchase_order.",
      inputSchema: {
        warehouse: z.string().trim().min(1).max(80).describe("Destination warehouse name"),
        use_draft: z.boolean().default(false).describe("Take supplier and lines from this chat's draft"),
        supplier_id: uuid.optional().describe("Required when use_draft is false"),
        lines: z
          .array(
            z.object({
              product_id: uuid,
              quantity: z.number().int().min(1).max(100000),
              unit_cost: z.number().min(0).max(1000000).default(0),
            })
          )
          .max(50)
          .optional()
          .describe("Required when use_draft is false"),
      },
      annotations: write,
    },
    ({ warehouse, use_draft, supplier_id, lines }) =>
      asResult(async () => {
        // Resolve the draft (if used) before touching the database.
        let supplierId = supplier_id ?? "";
        let lineInputs: po.PoLineInput[] = lines ?? [];
        if (use_draft) {
          const d: DraftPurchaseOrder | null = await draft().viewDraft();
          if (!d || d.items.length === 0) throw new PurchaseOrderError("No draft to submit. Use add_po_draft_line first.");
          supplierId = d.supplier_id;
          // Draft lines carry no cost; fall back to the supplier's known
          // price, then to zero (a manager can still reject a bad price).
          const costs = await forTenant(env, tenant, async (client) => {
            const { rows } = await client.query<{ product_id: string; unit_cost: number }>(
              `SELECT product_id, unit_cost FROM supplier_products
               WHERE org_id = $1 AND supplier_id = $2`,
              [tenant.orgId, supplierId]
            );
            return new Map(rows.map((r) => [r.product_id, Number(r.unit_cost)]));
          });
          lineInputs = d.items.map((item) => ({
            product_id: item.product_id,
            quantity: item.quantity,
            unit_cost: costs.get(item.product_id) ?? 0,
          }));
        }
        if (!supplierId) throw new PurchaseOrderError("Provide supplier_id, or set use_draft: true.");
        if (lineInputs.length === 0) {
          throw new PurchaseOrderError("Provide at least one line, or set use_draft: true.");
        }

        const wh = await forTenant(env, tenant, async (client) => {
          const { rows } = await client.query<{ id: string }>(
            `SELECT id FROM warehouses WHERE org_id = $1 AND name = $2`,
            [tenant.orgId, warehouse]
          );
          return rows[0]?.id;
        });
        if (!wh) throw new PurchaseOrderError(`Warehouse "${warehouse}" not found in this company.`);

        const poId = await po.createPurchaseOrder(
          env,
          tenant,
          { supplierId, warehouseId: wh, lines: lineInputs },
          authCtx.userId
        );

        // The approval run waits for the manager's decision event. If the
        // Workflow cannot start, the order still exists and decide falls
        // back to applying the decision in the same request.
        let approvalInstanceId: string | null = null;
        try {
          const instance = await env.PO_APPROVAL_WORKFLOW.create({
            params: { orgId: tenant.orgId, userId: authCtx.userId, poId },
          });
          approvalInstanceId = instance.id;
          await po.attachApprovalInstance(env, tenant, poId, instance.id);
        } catch (err) {
          console.error("approval workflow start failed:", err instanceof Error ? err.message : err);
        }
        if (use_draft) await draft().clearDraft();

        return {
          content: [
            {
              type: "text" as const,
              text: `Order ${poId} submitted (${lineInputs.length} line(s)) and waiting for a manager's decision.`,
            },
          ],
          structuredContent: {
            po_id: poId,
            status: "pending",
            approval_started: approvalInstanceId !== null,
          },
        };
      })
  );

  registerAppTool(
    server,
    "list_purchase_orders",
    {
      description:
        "List the company's purchase orders (newest first), optionally by status. Pass order_id for one order with all its lines.",
      inputSchema: z.object({
        status: z.enum(["pending", "approved", "rejected", "received", "cancelled"]).optional(),
        order_id: uuid.optional().describe("Return this one order with its lines"),
        limit: z.number().int().min(1).max(100).default(25),
        offset: z.number().int().min(0).default(0),
      }),
      annotations: read,
      _meta: { ui: { resourceUri: PO_CARD_URI } },
    },
    ({ status, order_id, limit, offset }) =>
      asResult(async () => {
        const result = await po.listPurchaseOrders(env, tenant, {
          status,
          orderId: order_id,
          limit,
          offset,
        });
        if (order_id) {
          return {
            content: [{ type: "text" as const, text: `Order ${order_id}:` }],
            structuredContent: result as unknown as Record<string, unknown>,
          };
        }
        const items = (result as { items: unknown[] }).items;
        return {
          content: [{ type: "text" as const, text: `${items.length} order(s):` }],
          structuredContent: { items },
        };
      })
  );

  server.registerTool(
    "decide_purchase_order",
    {
      description:
        "Admin or owner: approve or reject a pending purchase order. The decision is applied by the approval workflow, which re-checks your role at the moment it acts. Requires confirm: 'CONFIRM' or the elicitation form.",
      inputSchema: {
        order_id: uuid,
        decision: z.enum(["approve", "reject"]),
        confirm: z.literal("CONFIRM").optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    ({ order_id, decision, confirm }) =>
      asResult(async () => {
        if (!isManager) return fail("Only admins and owners can decide purchase orders.");

        const target = await po.getDecisionTarget(env, tenant, order_id);
        if (!target) throw new PurchaseOrderError("Order not found in this company.");
        if (target.status !== "pending") {
          throw new PurchaseOrderError(`Order is already ${target.status}.`);
        }
        if (tenant.role === "admin" && target.created_by === authCtx.userId) {
          return fail("You cannot decide your own order. Ask another admin or the owner.");
        }

        const check = await confirmDestructive(
          server,
          `${decision === "approve" ? "Approve" : "Reject"} purchase order ${order_id}?`,
          confirm
        );
        if (!check.confirmed) return check.reply;

        // Preferred path: hand the decision to the waiting workflow run so
        // the approver's role is re-read from D1 right before it acts.
        // A run that already ended (timeout or refused approver) cannot receive
        // the event, so fall through and apply the decision directly.
        let waiting = false;
        if (target.approval_instance_id) {
          try {
            const run = await env.PO_APPROVAL_WORKFLOW.get(target.approval_instance_id);
            const { status } = await run.status();
            waiting = !["complete", "errored", "terminated"].includes(status);
          } catch {
            waiting = false;
          }
        }
        if (waiting && target.approval_instance_id) {
          const instance = await env.PO_APPROVAL_WORKFLOW.get(target.approval_instance_id);
          await instance.sendEvent({
            type: "po-decided",
            payload: { poId: order_id, decision, approverUserId: authCtx.userId },
          });
          return {
            content: [
              {
                type: "text" as const,
                text: `Decision sent for order ${order_id}; the workflow re-checks your role and applies it.`,
              },
            ],
            structuredContent: { po_id: order_id, decision, via: "workflow" },
          };
        }

        // Fallback: no run attached (workflow start failed at submit time).
        // The role was verified on this very request, so applying directly
        // closes the same guarantee with no time gap.
        const applied = await po.applyDecisionDirectly(env, tenant, {
          poId: order_id,
          decision,
          approverUserId: authCtx.userId,
        });
        if (!applied) throw new PurchaseOrderError("The order was decided by someone else first.");
        return {
          content: [{ type: "text" as const, text: `Order ${order_id} ${decision === "approve" ? "approved" : "rejected"}.` }],
          structuredContent: { po_id: order_id, decision, via: "direct" },
        };
      })
  );

  server.registerTool(
    "receive_delivery",
    {
      description:
        "Receive stock against an approved purchase order: grows each line's received amount (never past what was ordered) and adds stock in the order's warehouse. Idempotent on idempotency_key — reuse the key only to retry.",
      inputSchema: {
        order_id: uuid,
        received: z
          .array(z.object({ product_id: uuid, quantity: z.number().int().min(1).max(100000) }))
          .min(1)
          .max(100),
        idempotency_key: z.string().min(8).max(80).describe("New unique value per receipt; reuse it only to retry"),
      },
      annotations: write,
    },
    ({ order_id, received, idempotency_key }) =>
      asResult(async () => {
        const result = await po.receiveDelivery(env, tenant, {
          poId: order_id,
          received,
          userId: authCtx.userId,
          idempotencyKey: idempotency_key,
        });
        if (result.duplicate) {
          return {
            content: [{ type: "text" as const, text: "Already received with that key — nothing changed." }],
            structuredContent: { duplicate: true },
          };
        }
        const lines = result.received.length;
        return {
          content: [
            {
              type: "text" as const,
              text:
                result.status === "received"
                  ? `Delivery complete for order ${order_id}; the order is now received.`
                  : `Partially received ${lines} line(s) against order ${order_id}.`,
            },
          ],
          structuredContent: { po_id: order_id, received: result.received, status: result.status },
        };
      })
  );

  server.registerTool(
    "cancel_purchase_order",
    {
      description:
        "Cancel a purchase order that is still pending (approved or received orders cannot be cancelled here). Requires confirm: 'CONFIRM'.",
      inputSchema: {
        order_id: uuid,
        confirm: z.literal("CONFIRM").optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    ({ order_id, confirm }) =>
      asResult(async () => {
        const check = await confirmDestructive(
          server,
          `Cancel pending purchase order ${order_id}?`,
          confirm
        );
        if (!check.confirmed) return check.reply;
        const result = await po.cancelPurchaseOrder(env, tenant, order_id, authCtx.userId);
        return {
          content: [{ type: "text" as const, text: `Order ${order_id} cancelled.` }],
          structuredContent: { po_id: order_id, status: result.status },
        };
      })
  );
}
