import { describe, expect, it } from "vitest";
import { createTenantEnvelope, resolveTenantContext, tenantKey, tenantObjectName } from "../../src/auth/tenant";
import { getConnectionString } from "../../src/db/db";

const envWithMember = (row: { role: string } | null) =>
  ({
    DB: { prepare: () => ({ bind: () => ({ first: async () => row }) }) },
  }) as unknown as Env & { DB: D1Database };

const auth = { orgId: "org-a", userId: "user-1", email: "staff@example.com", role: "admin" as const };

describe("tenant isolation helpers", () => {
  it("prefixes keys and object names with the company", () => {
    expect(tenantKey({ orgId: "org-a" }, "settings")).toBe("org:org-a:settings");
    expect(tenantObjectName({ orgId: "org-a" }, "counter")).toBe("org:org-a:counter");
  });

  it("carries the company and user in a message envelope", () => {
    const id = "00000000-0000-4000-8000-000000000001";
    expect(createTenantEnvelope({ orgId: "org-a", userId: "user-1" }, { a: 1 }, id)).toEqual({
      orgId: "org-a",
      userId: "user-1",
      requestId: id,
      payload: { a: 1 },
    });
  });

  it("rejects a removed member immediately", async () => {
    await expect(resolveTenantContext(envWithMember(null), auth)).rejects.toThrow(/no longer a member/i);
  });

  it("uses the current role from the database, not the token", async () => {
    const tenant = await resolveTenantContext(envWithMember({ role: "member" }), auth);
    expect(tenant.role).toBe("member");
  });

  it("connects through Hyperdrive", () => {
    const env = { HYPERDRIVE: { connectionString: "postgres://shared" } } as unknown as Env;
    expect(getConnectionString(env)).toBe("postgres://shared");
  });
});
