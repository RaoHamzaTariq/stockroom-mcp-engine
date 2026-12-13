import { DurableObject } from "cloudflare:workers";

/** A rule the caller can fix about the draft; its message is safe to show. */
export class DraftError extends Error {}

/** One line of an in-progress purchase order (product + quantity). */
export interface DraftPoItem {
  product_id: string;
  quantity: number;
}

/**
 * A purchase order being built across several chat messages. Stored in the
 * per-user Durable Object so a lost message or restart never loses it; the
 * 24h alarm clears a draft nobody finished.
 */
export interface DraftPurchaseOrder {
  /** Supplier the order is for; fixed on the first line, kept after that. */
  supplier_id: string;
  items: DraftPoItem[];
  updated_at: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

const RATE_LIMIT_MAX = 20;
const RATE_LIMIT_WINDOW_MS = 60_000;
const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Builds the Durable Object name for one user inside one company:
 * `org:<orgId>:user:<userId>`. Both parts come from the verified token, so a
 * tool can never address another company's or another user's state.
 *
 * @param orgId - Verified company ID.
 * @param userId - Verified user ID.
 * @returns The namespaced Durable Object name.
 */
export function tenantObjectName(orgId: string, userId: string): string {
  return `org:${orgId}:user:${userId}`;
}

/**
 * Returns a stub to the per-user state object (PO draft + rate limit).
 *
 * @param env - Worker bindings (must include USER_STATE).
 * @param orgId - Verified company ID.
 * @param userId - Verified user ID.
 * @returns A stub whose methods run in that user's object.
 */
export function getUserStateStub(
  env: Env,
  orgId: string,
  userId: string
): DurableObjectStub<UserState> {
  const name = tenantObjectName(orgId, userId);
  const id = env.USER_STATE.idFromName(name);
  return env.USER_STATE.get(id);
}

/**
 * Blocks a write tool call once the user passes 20 writes per minute.
 * Runs before any write is attempted, so abuse is stopped at the door
 * instead of after the data changes.
 *
 * @param env - Worker bindings (must include USER_STATE).
 * @param orgId - Verified company ID.
 * @param userId - Verified user ID.
 * @returns `null` when the call may proceed, otherwise an MCP error result
 *          with how long to wait.
 */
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

/**
 * Per-user strongly-consistent state: a rate-limit counter and the
 * purchase-order draft being built in chat. Named per tenant by
 * `tenantObjectName` — never from tool input.
 */
export class UserState extends DurableObject<Env> {
  /** Records this write call; blocks (allowed: false) past 20 per minute. */
  async checkRateLimit(): Promise<RateLimitResult> {
    const now = Date.now();
    const stored =
      (await this.ctx.storage.get<number[]>("rate_limit_timestamps")) ?? [];
    const recent = stored.filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);

    if (recent.length >= RATE_LIMIT_MAX) {
      const oldest = recent[0];
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((RATE_LIMIT_WINDOW_MS - (now - oldest)) / 1000)
      );
      await this.ctx.storage.put("rate_limit_timestamps", recent);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds,
      };
    }

    recent.push(now);
    await this.ctx.storage.put("rate_limit_timestamps", recent);
    return {
      allowed: true,
      remaining: RATE_LIMIT_MAX - recent.length,
      retryAfterSeconds: 0,
    };
  }

  /**
   * Adds one line to the draft PO (quantities for the same product add up).
   * The supplier is fixed by the first line; a different supplier is refused
   * so one draft never mixes suppliers.
   *
   * @throws {DraftError} When a second supplier is supplied.
   */
  async addToDraft(
    supplier_id: string,
    product_id: string,
    quantity: number
  ): Promise<DraftPurchaseOrder> {
    const existing = await this.ctx.storage.get<DraftPurchaseOrder>("draft_po");
    if (existing && existing.supplier_id && supplier_id !== existing.supplier_id) {
      throw new DraftError(
        "This draft already has a different supplier. Clear it before starting a new one."
      );
    }
    const items = existing ? [...existing.items] : [];
    const idx = items.findIndex((i) => i.product_id === product_id);
    if (idx >= 0) {
      items[idx] = { product_id, quantity: items[idx].quantity + quantity };
    } else {
      items.push({ product_id, quantity });
    }

    const draft: DraftPurchaseOrder = {
      supplier_id: supplier_id || existing?.supplier_id || "",
      items,
      updated_at: Date.now(),
    };

    await this.ctx.storage.put("draft_po", draft);
    await this.ctx.storage.setAlarm(Date.now() + DRAFT_TTL_MS);
    return draft;
  }

  /** Returns the draft PO, or null when there is none. */
  async viewDraft(): Promise<DraftPurchaseOrder | null> {
    return (await this.ctx.storage.get<DraftPurchaseOrder>("draft_po")) ?? null;
  }

  /** Deletes the draft PO and cancels its expiry alarm. */
  async clearDraft(): Promise<void> {
    await this.ctx.storage.delete("draft_po");
    await this.ctx.storage.deleteAlarm();
  }

  /** Alarm handler: drop the draft once it is 24h old (re-arms if refreshed). */
  async alarm(): Promise<void> {
    const draft = await this.ctx.storage.get<DraftPurchaseOrder>("draft_po");
    if (!draft) return;
    if (Date.now() - draft.updated_at >= DRAFT_TTL_MS) {
      await this.ctx.storage.delete("draft_po");
    } else {
      await this.ctx.storage.setAlarm(draft.updated_at + DRAFT_TTL_MS);
    }
  }
}
