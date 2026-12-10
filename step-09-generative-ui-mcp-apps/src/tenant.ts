import type { AuthContext } from "./auth";

export type IsolationTier = "shared" | "enterprise";

export interface TenantContext {
  orgId: string;
  userId: string;
  email: string;
  role: "owner" | "admin" | "member";
  tier: IsolationTier;
}

export interface TenantEnvelope<T = unknown> {
  orgId: string;
  userId: string;
  requestId: string;
  payload: T;
}

/**
 * Builds a tenant-scoped KV key: `org:<orgId>:<part1>:<part2>...`
 */
export function tenantKey(ctx: Pick<TenantContext, "orgId">, ...parts: string[]): string {
  if (!ctx.orgId) throw new Error("Missing orgId for tenantKey");
  return ["org", ctx.orgId, ...parts].join(":");
}

/**
 * Builds a tenant-scoped Durable Object name: `org:<orgId>:<name>`
 */
export function tenantObjectName(ctx: Pick<TenantContext, "orgId">, name = "default"): string {
  if (!ctx.orgId) throw new Error("Missing orgId for tenantObjectName");
  return `org:${ctx.orgId}:${name}`;
}

/**
 * Wraps a message/workflow payload in a TenantEnvelope.
 */
export function createTenantEnvelope<T>(
  ctx: Pick<TenantContext, "orgId" | "userId">,
  payload: T,
  requestId = crypto.randomUUID()
): TenantEnvelope<T> {
  return {
    orgId: ctx.orgId,
    userId: ctx.userId,
    requestId,
    payload,
  };
}

/**
 * Resolves TenantContext from a verified AuthContext, re-checking D1 membership
 * and current role on every request so removed/demoted users lose access immediately.
 */
export async function resolveTenantContext(
  env: Env & { DB: D1Database },
  authCtx: AuthContext
): Promise<TenantContext> {
  if (!authCtx.orgId || !authCtx.userId) {
    throw new Error("Unauthorized: missing tenant or user identity.");
  }

  let role: TenantContext["role"] = authCtx.role;

  // For organization-backed tenants (non-personal), verify live membership in D1
  if (!authCtx.orgId.startsWith("personal-")) {
    const member = await env.DB.prepare(
      "SELECT role FROM member WHERE organizationId = ? AND userId = ?"
    )
      .bind(authCtx.orgId, authCtx.userId)
      .first<{ role: string }>();

    if (!member) {
      throw new Error("Forbidden: user is no longer a member of this company.");
    }
    role =
      member.role === "owner" || member.role === "admin"
        ? member.role
        : "member";
  } else {
    role = "owner";
  }

  // Check if this org is configured for the enterprise tier in KV
  const settingsRaw = await env.SETTINGS?.get(tenantKey({ orgId: authCtx.orgId }, "settings"), "json") as
    | { tier?: IsolationTier }
    | null;
  const tier: IsolationTier = settingsRaw?.tier === "enterprise" ? "enterprise" : "shared";

  return {
    orgId: authCtx.orgId,
    userId: authCtx.userId,
    email: authCtx.email,
    role,
    tier,
  };
}
