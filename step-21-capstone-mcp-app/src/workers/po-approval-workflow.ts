import {
  WorkflowEntrypoint,
  type WorkflowEvent,
  type WorkflowStep,
  type WorkflowStepEvent,
} from "cloudflare:workers";
import { getMembership } from "../auth/membership";
import { forTenant } from "../db/db";

/**
 * A purchase order submitted from chat is approved asynchronously: the manager
 * may be away for days, so the order waits on an event instead of holding a
 * tool call open. Each step re-checks membership from D1 at the moment it
 * runs — a role captured when the order was submitted proves nothing later.
 */
export interface PoApprovalParams {
  /** Company the order belongs to (from the verified token, not tool input). */
  orgId: string;
  /** User who submitted the order; re-checked before approving. */
  userId: string;
  /** `purchase_orders.id` (uuid) this run is waiting on. */
  poId: string;
}

export interface PoApprovalResult {
  status: "approved" | "refused" | "timed_out" | "mismatched";
  poId: string;
  reason?: string;
}

/**
 * Payload expected on the `po-decided` event, dispatched by the
 * `decide_purchase_order` tool to this run's instance. One event type
 * carries both outcomes, so a rejected order ends the run immediately
 * instead of sleeping until the timeout.
 */
export interface PoDecisionEvent {
  poId: string;
  decision: "approve" | "reject";
  approverUserId: string;
}

/**
 * One job with ordered steps and long waits — what Workflows are for:
 *
 *   1. verify-requester   the submitter is still a member when the run starts
 *   2. wait-for-decision  sleeps up to 7 days for the manager's event
 *   3. verify-approver    the approver is an admin/owner *right now*
 *   4. decide-order       one transaction: status, audit row, domain event
 *
 * Bound in wrangler.jsonc as `PO_APPROVAL_WORKFLOW`.
 */
export class PoApprovalWorkflow extends WorkflowEntrypoint<
  Env & { DB: D1Database },
  PoApprovalParams
> {
  async run(
    event: WorkflowEvent<PoApprovalParams>,
    step: WorkflowStep
  ): Promise<PoApprovalResult> {
    const { orgId, userId, poId } = event.payload;

    // Step 1: the person behind the job must still belong to the company.
    const requester = await step.do("verify-requester", async () =>
      getMembership(this.env.DB, userId, orgId)
    );
    if (!requester) {
      return {
        status: "refused",
        poId,
        reason: "The requester is no longer a member of this company.",
      };
    }

    // Step 2: sleep until a manager decides (7-day ceiling so runs cannot
    // accumulate forever; a timeout leaves the order pending, not decided).
    let decisionEvent: WorkflowStepEvent<PoDecisionEvent>;
    try {
      decisionEvent = await step.waitForEvent<PoDecisionEvent>("wait-for-decision", {
        type: "po-decided",
        timeout: "7 days",
      });
    } catch {
      return {
        status: "timed_out",
        poId,
        reason: "No decision arrived within 7 days; the order stays pending.",
      };
    }
    const decision = decisionEvent.payload;

    // Step 3: events can outlive the rights of whoever dispatched them —
    // re-read the approver's role from D1 immediately before acting.
    if (decision.poId !== poId) {
      return {
        status: "mismatched",
        poId,
        reason: "The decision event was for a different order.",
      };
    }
    const approver = await step.do("verify-approver", async () =>
      getMembership(this.env.DB, decision.approverUserId, orgId)
    );
    const isManager =
      approver && (approver.role === "admin" || approver.role === "owner");
    if (!isManager) {
      await this.refuse(poId, orgId,
        "The approver is no longer an admin or owner of this company.");
      return {
        status: "refused",
        poId,
        reason: "The approver no longer has approval rights.",
      };
    }

    // Step 4: one transaction, so the decision is recorded atomically with
    // its audit trail; a row already decided by another run is left alone.
    const applied = await step.do("decide-order", async () =>
      forTenant(this.env, { orgId, tier: "shared" }, async (client) => {
        const updated = await client.query(
          `UPDATE purchase_orders
           SET status = $4, decided_by = $2, decided_at = NOW()
           WHERE org_id = $1 AND id = $3 AND status = 'pending'
           RETURNING id`,
          [orgId, decision.approverUserId, decision.poId, decision.decision === "approve" ? "approved" : "rejected"]
        );
        if (updated.rowCount === 0) return false;
        await client.query(
          `INSERT INTO audit_log (org_id, actor_id, action, target, details)
           VALUES ($1, $2, $3, $4, $5)`,
          [orgId, decision.approverUserId,
           decision.decision === "approve" ? "po.approved" : "po.rejected",
           decision.poId, JSON.stringify({ via: "workflow" })]
        );
        await client.query(
          `INSERT INTO domain_events (org_id, type, payload) VALUES ($1, $2, $3)`,
          [orgId, decision.decision === "approve" ? "po.approved" : "po.rejected",
           { poId: decision.poId, approverUserId: decision.approverUserId }]
        );
        return true;
      })
    );

    if (!applied) {
      return {
        status: "mismatched",
        poId,
        reason: "The order was already decided or no longer exists.",
      };
    }
    return {
      status: decision.decision === "approve" ? "approved" : "refused",
      poId,
    };
  }

  /**
   * Records why an approval was refused without changing the order's status
   * (it stays pending for a valid approver). Audit row only — no order edit.
   */
  private async refuse(poId: string, orgId: string, reason: string): Promise<void> {
    await forTenant(this.env, { orgId, tier: "shared" }, async (client) => {
      await client.query(
        `INSERT INTO audit_log (org_id, actor_id, action, target, details)
         VALUES ($1, 'workflow', 'po.approval_refused', $2, $3)`,
        [orgId, poId, JSON.stringify({ reason })]
      );
    });
  }
}
