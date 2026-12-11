import { describe, expect, it } from "vitest";
import { companyBillingName, PLAN_LIMITS } from "../src/workers/company-billing";
import { verifyStripeSignature } from "../src/tools/billing-tools";

describe("Step 20: Billing & Distribution", () => {
  it("scopes CompanyBilling Durable Object by orgId", () => {
    expect(companyBillingName("org_a")).toBe("org:org_a");
    expect(companyBillingName("org_a")).not.toEqual(companyBillingName("org_b"));
    expect(PLAN_LIMITS.free).toBeLessThan(PLAN_LIMITS.pro);
    expect(PLAN_LIMITS.pro).toBeLessThan(PLAN_LIMITS.team);
  });

  it("rejects invalid Stripe webhook signatures", async () => {
    const ok = await verifyStripeSignature('{"id":"evt_1"}', "t=123,v1=bad", "whsec_test");
    expect(ok).toBe(false);
  });
});
