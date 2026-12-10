import { DurableObject } from "cloudflare:workers";

export interface DraftItem {
  product_id: string;
  quantity: number;
}

export interface DraftOrder {
  customer_id: string;
  order_date?: string;
  items: DraftItem[];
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

export function tenantObjectName(orgId: string, userId: string): string {
  return `org:${orgId}:user:${userId}`;
}

export function getUserStateStub(
  env: Env,
  orgId: string,
  userId: string
): DurableObjectStub<UserState> {
  const name = tenantObjectName(orgId, userId);
  const id = env.USER_STATE.idFromName(name);
  return env.USER_STATE.get(id);
}

export class UserState extends DurableObject<Env> {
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

  async addToDraft(
    customer_id: string,
    product_id: string,
    quantity: number,
    order_date?: string
  ): Promise<DraftOrder> {
    const existing = await this.ctx.storage.get<DraftOrder>("draft_order");
    const items = existing ? [...existing.items] : [];
    const idx = items.findIndex((i) => i.product_id === product_id);
    if (idx >= 0) {
      items[idx] = { product_id, quantity: items[idx].quantity + quantity };
    } else {
      items.push({ product_id, quantity });
    }

    const draft: DraftOrder = {
      customer_id: customer_id || existing?.customer_id || "",
      order_date: order_date ?? existing?.order_date,
      items,
      updated_at: Date.now(),
    };

    await this.ctx.storage.put("draft_order", draft);
    await this.ctx.storage.setAlarm(Date.now() + DRAFT_TTL_MS);
    return draft;
  }

  async viewDraft(): Promise<DraftOrder | null> {
    return (await this.ctx.storage.get<DraftOrder>("draft_order")) ?? null;
  }

  async clearDraft(): Promise<void> {
    await this.ctx.storage.delete("draft_order");
    await this.ctx.storage.deleteAlarm();
  }

  async alarm(): Promise<void> {
    const draft = await this.ctx.storage.get<DraftOrder>("draft_order");
    if (!draft) return;
    if (Date.now() - draft.updated_at >= DRAFT_TTL_MS) {
      await this.ctx.storage.delete("draft_order");
    } else {
      await this.ctx.storage.setAlarm(draft.updated_at + DRAFT_TTL_MS);
    }
  }
}
