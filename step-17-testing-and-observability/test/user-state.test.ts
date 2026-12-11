import { describe, expect, it } from "vitest";
import { tenantObjectName } from "../src/workers/user-state";

describe("Step 11: UserState Durable Object", () => {
  it("isolates same userId across different organizations", () => {
    const nameA = tenantObjectName("org_a", "user_123");
    const nameB = tenantObjectName("org_b", "user_123");

    expect(nameA).toBe("org:org_a:user:user_123");
    expect(nameB).toBe("org:org_b:user:user_123");
    expect(nameA).not.toEqual(nameB);
  });
});
