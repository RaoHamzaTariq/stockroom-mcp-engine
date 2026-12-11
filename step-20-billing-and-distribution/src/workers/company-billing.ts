import { DurableObject } from "cloudflare:workers";

export type PlanTier = "free" | "pro" | "team";

export const PLAN_LIMITS: Record<PlanTier, number> = {
  free: 50,
  pro: 500,
  team: 5000,
};

export interface UsageResult {
  allowed: boolean;
  month: string;
  used: number;
  limit: number;
}

export function companyBillingName(orgId: string): string {
  return `org:${orgId}`;
}

export function getCompanyBillingStub(
  env: Env,
  orgId: string
): DurableObjectStub<CompanyBilling> {
  const id = env.COMPANY_BILLING.idFromName(companyBillingName(orgId));
  return env.COMPANY_BILLING.get(id);
}

export class CompanyBilling extends DurableObject<Env> {
  private currentMonth(): string {
    return new Date().toISOString().slice(0, 7);
  }

  async checkAndIncrement(limit: number): Promise<UsageResult> {
    const month = this.currentMonth();
    const key = `usage:${month}`;
    const used = (await this.ctx.storage.get<number>(key)) ?? 0;

    if (used >= limit) {
      return { allowed: false, month, used, limit };
    }

    const next = used + 1;
    await this.ctx.storage.put(key, next);
    return { allowed: true, month, used: next, limit };
  }

  async getUsage(limit: number): Promise<UsageResult> {
    const month = this.currentMonth();
    const used = (await this.ctx.storage.get<number>(`usage:${month}`)) ?? 0;
    return { allowed: used < limit, month, used, limit };
  }
}
