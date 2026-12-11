import type { TenantContext } from "../auth/tenant";
import { forTenant } from "./db";

export async function logAuditEvent(
  env: Env,
  tenant: TenantContext,
  userId: string,
  toolName: string,
  outcome: "allowed" | "denied" | "error"
): Promise<void> {
  try {
    await forTenant(env, tenant, async (client) => {
      await client.query(
        `INSERT INTO public.audit_logs (org_id, user_id, tool_name, outcome)
         VALUES ($1, $2, $3, $4)`,
        [tenant.orgId, userId, toolName, outcome]
      );
    });
  } catch (err) {
    console.warn("Audit log insert failed:", err);
  }
}
