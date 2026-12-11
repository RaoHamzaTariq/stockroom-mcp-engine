import type { McpServer } from "@modelcontextprotocol/server";
import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
import type { AuthContext } from "../auth/auth";
import type { TenantContext } from "../auth/tenant";
import { forTenant } from "../db/db";
import { PLAN_STATUS_HTML } from "../widget-bundles";
import {
  PLAN_LIMITS,
  getCompanyBillingStub,
  type PlanTier,
} from "../workers/company-billing";
import pg from "pg";

const PLAN_STATUS_URI = "ui://plan-status";

export async function handleStripeWebhook(
  request: Request,
  env: Env
): Promise<Response> {
  const secret = (env as unknown as Record<string, string | undefined>)
    .STRIPE_WEBHOOK_SECRET;
  const rawBody = await request.text();
  const sig = request.headers.get("stripe-signature");

  if (!secret || !(await verifyStripeSignature(rawBody, sig, secret))) {
    return new Response("Invalid Stripe signature", { status: 400 });
  }

  const event = JSON.parse(rawBody) as {
    id: string;
    created: number;
    type: string;
    data: { object: { id?: string; customer?: string; subscription?: string } };
  };

  if (event.type !== "checkout.session.completed" || !event.data.object.id) {
    return Response.json({ received: true });
  }

  const sessionId = event.data.object.id;
  const client = new pg.Client({ connectionString: env.HYPERDRIVE.connectionString });
  await client.connect();
  try {
    await client.query("BEGIN");
    const insEvt = await client.query(
      `INSERT INTO public.stripe_webhook_events (event_id, event_created)
       VALUES ($1, $2) ON CONFLICT (event_id) DO NOTHING`,
      [event.id, event.created]
    );
    if ((insEvt.rowCount ?? 0) === 0) {
      await client.query("COMMIT");
      return Response.json({ received: true, duplicate: true });
    }

    const sessRes = await client.query<{ org_id: string; plan_tier: PlanTier }>(
      `SELECT org_id, plan_tier FROM public.stripe_checkout_sessions WHERE session_id = $1`,
      [sessionId]
    );
    if ((sessRes.rowCount ?? 0) > 0) {
      const { org_id, plan_tier } = sessRes.rows[0];
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [org_id]);
      await client.query(
        `INSERT INTO public.company_plans (org_id, plan_tier, monthly_limit, stripe_customer_id, stripe_subscription_id, updated_at)
         VALUES ($1, $2, $3, $4, $5, NOW())
         ON CONFLICT (org_id) DO UPDATE SET
           plan_tier = EXCLUDED.plan_tier,
           monthly_limit = EXCLUDED.monthly_limit,
           stripe_customer_id = EXCLUDED.stripe_customer_id,
           stripe_subscription_id = EXCLUDED.stripe_subscription_id,
           updated_at = NOW()`,
        [
          org_id,
          plan_tier,
          PLAN_LIMITS[plan_tier],
          event.data.object.customer ?? null,
          event.data.object.subscription ?? null,
        ]
      );
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Stripe webhook error:", err);
    return new Response("Webhook error", { status: 500 });
  } finally {
    await client.end();
  }

  return Response.json({ received: true });
}

export async function verifyStripeSignature(
  payload: string,
  sigHeader: string | null,
  secret: string
): Promise<boolean> {
  if (!sigHeader || !secret) return false;
  const parts = Object.fromEntries(
    sigHeader.split(",").map((p) => p.split("=") as [string, string])
  );
  const timestamp = parts["t"];
  const v1 = parts["v1"];
  if (!timestamp || !v1) return false;

  const signedPayload = `${timestamp}.${payload}`;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const mac = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(signedPayload)
  );
  const expected = Array.from(new Uint8Array(mac))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  if (expected.length !== v1.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= expected.charCodeAt(i) ^ v1.charCodeAt(i);
  }
  return diff === 0;
}

export function registerBillingTools(
  server: McpServer,
  env: Env,
  _authCtx: AuthContext,
  tenant: TenantContext
) {
  registerAppResource(
    server,
    "Plan Status",
    PLAN_STATUS_URI,
    {
      description:
        "Displays the company's current plan tier, monthly tool usage, and upgrade link.",
    },
    async () => ({
      contents: [
        {
          uri: PLAN_STATUS_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: PLAN_STATUS_HTML,
        },
      ],
    })
  );

  registerAppTool(
    server,
    "get_my_plan",
    {
      description:
        "View your company's current subscription plan (free, pro, team) and monthly usage in the PlanStatus widget.",
      annotations: { readOnlyHint: true },
      _meta: { ui: { resourceUri: PLAN_STATUS_URI } },
    },
    async () => {
      const plan = await forTenant(env, tenant, async (client) => {
        const { rows } = await client.query<{
          plan_tier: PlanTier;
          monthly_limit: number;
        }>(
          `SELECT plan_tier, monthly_limit
           FROM public.company_plans
           WHERE org_id = $1`,
          [tenant.orgId]
        );
        return (
          rows[0] ?? {
            plan_tier: "free" as PlanTier,
            monthly_limit: PLAN_LIMITS.free,
          }
        );
      });

      const stub = getCompanyBillingStub(env, tenant.orgId);
      const usage = await stub.getUsage(plan.monthly_limit);

      const payload = {
        orgId: tenant.orgId,
        plan_tier: plan.plan_tier,
        monthly_limit: plan.monthly_limit,
        used: usage.used,
        month: usage.month,
      };

      return {
        content: [
          {
            type: "text",
            text: `Plan: ${plan.plan_tier} (${usage.used}/${plan.monthly_limit} calls used in ${usage.month}).`,
          },
        ],
        structuredContent: payload,
      };
    }
  );

  server.registerTool(
    "create_checkout_link",
    {
      description:
        "Admin-only: generate a Stripe Checkout URL (test mode) to upgrade your company's plan outside the chat.",
      inputSchema: {
        plan_tier: z.enum(["pro", "team"]),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async ({ plan_tier }) => {
      if (tenant.role !== "admin" && tenant.role !== "owner") {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "Forbidden: only company admins or owners can upgrade the company plan.",
            },
          ],
        };
      }

      const stripeKey = (env as unknown as Record<string, string | undefined>).STRIPE_SECRET_KEY;
      let sessionId = `cs_test_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      let checkoutUrl = `https://checkout.stripe.com/c/pay/${sessionId}`;

      if (stripeKey) {
        const priceCents = plan_tier === "team" ? "4900" : "1900";
        const body = new URLSearchParams({
          mode: "payment",
          success_url: "https://learn-mcp-step-20.raohamza6767.workers.dev/?upgrade=success",
          cancel_url: "https://learn-mcp-step-20.raohamza6767.workers.dev/?upgrade=cancelled",
          "line_items[0][price_data][currency]": "usd",
          "line_items[0][price_data][product_data][name]": `Stockroom ${plan_tier.toUpperCase()} Plan`,
          "line_items[0][price_data][unit_amount]": priceCents,
          "line_items[0][quantity]": "1",
        });

        const stripeRes = await fetch("https://api.stripe.com/v1/checkout/sessions", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${stripeKey}`,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: body.toString(),
        });

        if (!stripeRes.ok) {
          const errText = await stripeRes.text();
          return {
            isError: true,
            content: [{ type: "text", text: `Stripe error: ${errText}` }],
          };
        }

        const session = (await stripeRes.json()) as { id: string; url: string };
        sessionId = session.id;
        checkoutUrl = session.url;
      }

      await forTenant(env, tenant, async (client) => {
        await client.query(
          `INSERT INTO public.stripe_checkout_sessions (session_id, org_id, plan_tier)
           VALUES ($1, $2, $3)`,
          [sessionId, tenant.orgId, plan_tier]
        );
      });
      return {
        content: [
          {
            type: "text",
            text: `Open Stripe Checkout to upgrade to ${plan_tier}: ${checkoutUrl}`,
          },
        ],
        structuredContent: {
          plan_tier,
          checkoutUrl,
          sessionId,
        },
      };
    }
  );
}
