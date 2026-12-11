import type { McpServer } from "@modelcontextprotocol/server";
import type { PoolClient } from "pg";
import { z } from "zod";
import type { AuthContext } from "../auth/auth";
import type { TenantContext } from "../auth/tenant";
import { forTenant } from "../db/db";

export type StockroomEventType = "order.created" | "sales.threshold_reached";

export interface OrderCreatedPayload {
  eventId: string;
  orderId: string;
  total: number;
  customerName: string;
}

export interface SalesThresholdPayload {
  eventId: string;
  month: string;
  total: number;
  threshold: number;
}

const DEFAULT_MONTHLY_THRESHOLD = 1000;

export function validateWebhookUrl(rawUrl: string): URL {
  const url = new URL(rawUrl);
  if (url.protocol !== "https:") {
    throw new Error("Webhook URL must use https://");
  }
  const host = url.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host.endsWith(".local") ||
    host.startsWith("10.") ||
    host.startsWith("192.168.") ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  ) {
    throw new Error("Webhook URL cannot target private or local addresses.");
  }
  return url;
}

/**
 * Writes order.created (and sales.threshold_reached if monthly sales cross threshold)
 * into public.event_outbox inside the same database transaction as create_order.
 */
export async function recordOrderEvents(
  client: PoolClient,
  orgId: string,
  orderId: string,
  customerName: string,
  orderDate: string,
  total: number
): Promise<void> {
  const orderEventId = `evt-ord-${orderId}`;
  const orderPayload: OrderCreatedPayload = {
    eventId: orderEventId,
    orderId,
    total,
    customerName,
  };

  await client.query(
    `INSERT INTO public.event_outbox (org_id, event_id, event_type, payload)
     VALUES ($1, $2, 'order.created', $3::jsonb)
     ON CONFLICT (org_id, event_id) DO NOTHING`,
    [orgId, orderEventId, JSON.stringify(orderPayload)]
  );

  const month = orderDate.slice(0, 7);
  const monthRes = await client.query<{ month_total: string }>(
    `SELECT COALESCE(SUM(oi.quantity * oi.unit_price), 0)::NUMERIC(12,2) AS month_total
     FROM public.orders o
     JOIN public.order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
     WHERE o.org_id = $1 AND TO_CHAR(o.order_date, 'YYYY-MM') = $2`,
    [orgId, month]
  );

  const monthTotal = Number(monthRes.rows[0]?.month_total ?? 0);
  if (monthTotal >= DEFAULT_MONTHLY_THRESHOLD) {
    const threshEventId = `evt-thresh-${month}-${DEFAULT_MONTHLY_THRESHOLD}`;
    const threshPayload: SalesThresholdPayload = {
      eventId: threshEventId,
      month,
      total: monthTotal,
      threshold: DEFAULT_MONTHLY_THRESHOLD,
    };
    await client.query(
      `INSERT INTO public.event_outbox (org_id, event_id, event_type, payload)
       VALUES ($1, $2, 'sales.threshold_reached', $3::jsonb)
       ON CONFLICT (org_id, event_id) DO NOTHING`,
      [orgId, threshEventId, JSON.stringify(threshPayload)]
    );
  }
}

export function registerEventTools(
  server: McpServer,
  env: Env,
  _authCtx: AuthContext,
  tenant: TenantContext
) {
  server.registerTool(
    "list_recent_events",
    {
      description:
        "List recent business events (order.created, sales.threshold_reached) for your company. Serves as the plain-tool fallback for clients without MCP Events support.",
      inputSchema: {
        limit: z.number().int().min(1).max(50).default(20),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ limit }) => {
      const events = await forTenant(env, tenant, async (client) => {
        const { rows } = await client.query<{
          event_id: string;
          event_type: StockroomEventType;
          payload: unknown;
          created_at: string;
        }>(
          `SELECT event_id, event_type, payload, created_at
           FROM public.event_outbox
           WHERE org_id = $1
           ORDER BY created_at DESC
           LIMIT $2`,
          [tenant.orgId, limit]
        );
        return rows;
      });

      return {
        content: [
          {
            type: "text",
            text:
              events.length === 0
                ? "No recent events for your company."
                : `Found ${events.length} recent event(s).`,
          },
        ],
        structuredContent: { events },
      };
    }
  );
}
