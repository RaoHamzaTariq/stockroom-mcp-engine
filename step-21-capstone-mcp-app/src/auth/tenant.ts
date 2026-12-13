import type { AuthContext } from "./auth";
import { getMembership } from "./membership";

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
 * Builds a tenant-scoped KV key: `org:<orgId>:<part1>:<part2>...`.
 * Every KV read and write goes through this so one company's cache entry can
 * never be served to another.
 *
 * @param ctx - Anything carrying the verified `orgId`.
 * @param parts - Key segments after the company prefix.
 * @returns The fully prefixed key.
 */
export function tenantKey(ctx: Pick<TenantContext, "orgId">, ...parts: string[]): string {
  if (!ctx.orgId) throw new Error("Missing orgId for tenantKey");
  return ["org", ctx.orgId, ...parts].join(":");
}

/**
 * Builds a tenant-scoped Durable Object name: `org:<orgId>:<name>`.
 * Object names come from the verified company, never from tool input, so a
 * model cannot address another company's object.
 *
 * @param ctx - Anything carrying the verified `orgId`.
 * @param name - Logical object name (defaults to "default").
 * @returns The fully prefixed Durable Object name.
 */
export function tenantObjectName(ctx: Pick<TenantContext, "orgId">, name = "default"): string {
  if (!ctx.orgId) throw new Error("Missing orgId for tenantObjectName");
  return `org:${ctx.orgId}:${name}`;
}

/**
 * Wraps a queue/workflow payload in a tenant envelope so background work
 * always knows which company and user it runs for, even long after the
 * request that started it is gone.
 *
 * @param ctx - The verified `orgId` and `userId` of the caller.
 * @param payload - The message body to carry.
 * @param requestId - Correlation ID for logs (defaults to a new UUID).
 * @returns The envelope to send through the queue or workflow.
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
 * The company always comes from the verified token — never from tool input.
 *
 * @param env - Worker bindings; `env.DB` is the D1 auth database.
 * @param authCtx - Identity already validated by `resolveAuthContext`.
 * @returns The tenant scope every tool and query must use.
 * @throws If the identity is incomplete or the membership no longer exists.
 */
export async function resolveTenantContext(
  env: Env & { DB: D1Database },
  authCtx: AuthContext
): Promise<TenantContext> {
  if (!authCtx.orgId || !authCtx.userId) {
    throw new Error("Unauthorized: missing tenant or user identity.");
  }

  const membership = await getMembership(
    env.DB,
    authCtx.userId,
    authCtx.orgId
  );
  if (!membership) {
    throw new Error("Forbidden: user is no longer a member of this company.");
  }

  return {
    orgId: authCtx.orgId,
    userId: authCtx.userId,
    email: authCtx.email,
    role: membership.role,
    // Every company uses the shared database; RLS keeps them apart.
    tier: "shared",
  };
}
