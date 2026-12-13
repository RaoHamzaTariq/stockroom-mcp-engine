import { withNeonClient } from "./db";

export interface CompletedCheckout {
  eventId: string;
  eventCreated: number;
  sessionId: string;
  customerId: string | null;
  subscriptionId: string | null;
}

/**
 * Applies a signature-verified Stripe checkout event exactly once.
 * The company comes from the session row our server saved, never from Stripe metadata.
 */
export async function applyCompletedCheckout(
  env: Env,
  checkout: CompletedCheckout,
  monthlyLimits: Record<string, number>
): Promise<{ duplicate: boolean }> {
  return withNeonClient(env.HYPERDRIVE.connectionString, async (client) => {
    await client.query("BEGIN");
    try {
      const inserted = await client.query(
        `INSERT INTO public.stripe_webhook_events (event_id, event_created)
         VALUES ($1, $2) ON CONFLICT (event_id) DO NOTHING`,
        [checkout.eventId, checkout.eventCreated]
      );
      if ((inserted.rowCount ?? 0) === 0) {
        await client.query("COMMIT");
        return { duplicate: true };
      }

      // The RLS policy on this table exposes only the session named here.
      await client.query(`SELECT set_config('app.checkout_session', $1, true)`, [checkout.sessionId]);
      const session = await client.query<{ org_id: string; plan_tier: string }>(
        `SELECT org_id, plan_tier FROM public.stripe_checkout_sessions WHERE session_id = $1`,
        [checkout.sessionId]
      );
      if (session.rows[0]) {
        const { org_id, plan_tier } = session.rows[0];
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
          [org_id, plan_tier, monthlyLimits[plan_tier], checkout.customerId, checkout.subscriptionId]
        );
      }
      await client.query("COMMIT");
      return { duplicate: false };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    }
  });
}
