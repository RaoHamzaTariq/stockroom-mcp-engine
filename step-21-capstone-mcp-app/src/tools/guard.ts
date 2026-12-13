import type { TenantContext } from "../auth/tenant";
import { PLAN_LIMITS, getCompanyBillingStub, type PlanTier } from "../workers/company-billing";
import { forTenant } from "../db/db";
import { InventoryError } from "../db/inventory";

type ToolResult = {
  isError?: boolean;
  content: Array<{ type: "text"; text: string }>;
  structuredContent?: Record<string, unknown>;
};

/**
 * Counts one tool call against the company's monthly plan and reports
 * whether it may run. Every tool except the plan-status read calls this
 * first, so a free account stops cleanly at its limit instead of erroring.
 *
 * @param env - Worker bindings (Hyperdrive → Neon, COMPANY_BILLING DO).
 * @param tenant - Verified company scope; the counter is per company.
 * @returns `null` when the call may proceed, otherwise an MCP error result
 *          naming the limit and how to upgrade.
 */
export async function guardUsage(env: Env, tenant: TenantContext): Promise<ToolResult | null> {
  const plan = await forTenant(env, tenant, async (client) => {
    const { rows } = await client.query<{ plan_tier: PlanTier; monthly_limit: number }>(
      `SELECT plan_tier, monthly_limit FROM public.company_plans WHERE org_id = $1`,
      [tenant.orgId]
    );
    return rows[0] ?? { plan_tier: "free" as PlanTier, monthly_limit: PLAN_LIMITS.free };
  });

  const stub = getCompanyBillingStub(env, tenant.orgId);
  const usage = await stub.checkAndIncrement(plan.monthly_limit);
  if (usage.allowed) return null;

  return {
    isError: true,
    content: [
      {
        type: "text",
        text: `Monthly limit reached: ${usage.used}/${usage.limit} calls on the ${plan.plan_tier} plan for ${usage.month}. Use get_my_plan to check usage, or create_checkout_link to upgrade.`,
      },
    ],
    structuredContent: {
      error: "plan_limit",
      plan_tier: plan.plan_tier,
      used: usage.used,
      limit: usage.limit,
      month: usage.month,
    },
  };
}

/**
 * Wraps a tool handler with the plan gate and safe error handling: the
 * monthly usage check runs first, `InventoryError` messages reach the caller
 * as-is, and anything else is logged and replaced with a generic failure.
 *
 * @param env - Worker bindings.
 * @param tenant - Verified company scope.
 * @returns A handler wrapper to use as the callback of `registerTool`.
 */
export function makeGuard(env: Env, tenant: TenantContext) {
  return async function guard<T>(run: () => Promise<T>): Promise<T | ToolResult> {
    const blocked = await guardUsage(env, tenant);
    if (blocked) return blocked;
    try {
      return await run();
    } catch (err) {
      if (err instanceof InventoryError) {
        return { isError: true, content: [{ type: "text", text: err.message }] };
      }
      console.error("tool error:", err instanceof Error ? err.message : err);
      return {
        isError: true,
        content: [{ type: "text", text: "The request could not be completed. Please try again." }],
      };
    }
  };
}
