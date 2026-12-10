import { describe, expect, it } from "vitest";
import {
  createTenantEnvelope,
  resolveTenantContext,
  tenantKey,
  tenantObjectName,
} from "../../src/auth/tenant";
import { getConnectionString } from "../../src/db/db";

describe("Step 07: Multi-Tenant Isolation & Helpers", () => {
  it("tenantKey and tenantObjectName prefix with orgId", () => {
    const ctx = { orgId: "org-123" };
    expect(tenantKey(ctx, "settings")).toBe("org:org-123:settings");
    expect(tenantKey(ctx, "rate", "limit")).toBe("org:org-123:rate:limit");
    expect(tenantObjectName(ctx, "counter")).toBe("org:org-123:counter");
  });

  it("createTenantEnvelope carries orgId, userId, and requestId", () => {
    const env = createTenantEnvelope(
      { orgId: "org-123", userId: "user-1" },
      { action: "export" },
      "req-1"
    );
    expect(env).toEqual({
      orgId: "org-123",
      userId: "user-1",
      requestId: "req-1",
      payload: { action: "export" },
    });
  });

  it("resolveTenantContext rejects a removed member immediately", async () => {
    const mockDb = {
      prepare: () => ({
        bind: () => ({
          first: async () => null, // user was removed from member table
        }),
      }),
    } as unknown as D1Database;

    await expect(
      resolveTenantContext(
        { DB: mockDb, HYPERDRIVE: {} as Hyperdrive, SETTINGS: {} as KVNamespace },
        { orgId: "org-abc", userId: "user-removed", email: "x@test.com", role: "admin" }
      )
    ).rejects.toThrow(/no longer a member/i);
  });

  it("resolveTenantContext reflects demoted role from D1 on next call", async () => {
    const mockDb = {
      prepare: () => ({
        bind: () => ({
          first: async () => ({ role: "member" }), // demoted from admin
        }),
      }),
    } as unknown as D1Database;
    const mockSettings = {
      get: async () => null,
    } as unknown as KVNamespace;

    const tenant = await resolveTenantContext(
      { DB: mockDb, HYPERDRIVE: {} as Hyperdrive, SETTINGS: mockSettings },
      { orgId: "org-abc", userId: "user-1", email: "x@test.com", role: "admin" }
    );
    expect(tenant.role).toBe("member");
    expect(tenant.tier).toBe("shared");
  });

  it("tenant router routes shared vs enterprise to different Hyperdrive configs", () => {
    const mockEnv = {
      HYPERDRIVE: { connectionString: "postgres://shared" } as Hyperdrive,
      HYPERDRIVE_ENTERPRISE: { connectionString: "postgres://enterprise" } as Hyperdrive,
      SETTINGS: {} as KVNamespace,
    };
    expect(getConnectionString(mockEnv, { tier: "shared" })).toBe("postgres://shared");
    expect(getConnectionString(mockEnv, { tier: "enterprise" })).toBe("postgres://enterprise");
  });
});
