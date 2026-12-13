import type { TenantContext } from "../auth/tenant";
import type { DbClient } from "./db";

/**
 * Writes one audit row and one domain event inside the caller's transaction,
 * so the record of an action commits exactly when the action does.
 *
 * @param client - Open transaction client (RLS tenant already set).
 * @param actor - Company and user responsible (or the string `"workflow"`).
 * @param action - Dotted action name, e.g. `po.approved`.
 * @param target - What was acted on, e.g. the purchase order id.
 * @param details - Extra JSON for the audit row; also merged into the event.
 */
export async function record(
  client: Pick<DbClient, "query">,
  actor: Pick<TenantContext, "orgId" | "userId">,
  action: string,
  target: string,
  details: object
): Promise<void> {
  await client.query(
    `INSERT INTO audit_log (org_id, actor_id, action, target, details) VALUES ($1, $2, $3, $4, $5)`,
    [actor.orgId, actor.userId, action, target, details]
  );
  await client.query(`INSERT INTO domain_events (org_id, type, payload) VALUES ($1, $2, $3)`, [
    actor.orgId,
    action,
    { target, ...details },
  ]);
}
