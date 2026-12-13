import { betterAuth } from "better-auth";
import { jwt, organization } from "better-auth/plugins";
import { mcp } from "@better-auth/mcp";
import { cimd } from "@better-auth/cimd";
import { Kysely } from "kysely";
import { D1Dialect } from "kysely-d1";
import { createLocalJWKSet, jwtVerify, type JSONWebKeySet } from "jose";
import {
  getActiveOrg,
  getMembership,
  listMemberships,
  setActiveOrg,
} from "./membership";

export interface AuthContext {
  userId: string;
  email: string;
  orgId: string;
  role: "admin" | "member" | "owner";
}

/**
 * The company is chosen when the user connects (sign-in page), never taken
 * from tool input. Resolution order: token org claim → session's active
 * company → the company saved at sign-in → the only membership → ask.
 */
export type AuthResolution =
  | { ok: true; ctx: AuthContext }
  | {
      ok: false;
      status: 400 | 401;
      body: {
        error: string;
        message: string;
        companies?: Array<{ id: string; name: string }>;
      };
    };

/**
 * Builds the Better Auth handler for this request: email/password sign-in,
 * the organization plugin (companies, members, roles), JWT support, the MCP
 * OAuth flow (CIMD discovery + login/consent pages) — all on the D1 auth
 * database. Created per request because the origin (baseURL) differs between
 * local dev and the deployed Worker.
 *
 * @param env - Worker bindings, including the D1 auth database and secret.
 * @param baseURL - The origin this request arrived on (scheme + host).
 * @returns The configured Better Auth instance (use `.handler` or `.api`).
 */
export function createAuth(env: Env, baseURL: string) {
  const envWithSecret = env as Env & { BETTER_AUTH_SECRET?: string };
  const db = new Kysely({
    dialect: new D1Dialect({ database: env.DB }),
  });
  return betterAuth({
    database: { db, type: "sqlite" },
    secret: envWithSecret.BETTER_AUTH_SECRET,
    baseURL,
    emailAndPassword: {
      enabled: true,
    },
    plugins: [
      organization(),
      jwt(),
      cimd({
        fetchClientMetadataResource: async (url, init) => {
          const res = await fetch(url, { ...init, redirect: "manual" });
          if (res.status >= 300 && res.status < 400 && res.status !== 304) {
            throw new Error(`CIMD fetch refused redirect (${res.status})`);
          }
          return res;
        },
      }),
      mcp({
        loginPage: "/api/auth/sign-in",
        consentPage: "/api/auth/consent",
        resource: `${baseURL}/mcp`,
      }),
    ],
  });
}

/**
 * Validates the Bearer token on /mcp and resolves the caller's identity and
 * company. Returns a resolution instead of null so the caller can tell
 * "no token" (401) apart from "pick a company first" (400).
 *
 * Token lookup order: cookie session → OAuth access token in D1 → JWT `sub`
 * claim. Company order: JWT `org_id` claim → the session's active company →
 * the company saved at sign-in → the user's only membership → auto-provision
 * "My Company" on first connect → a 400 that lists the companies to choose
 * from. The company is never taken from tool input.
 *
 * @param request - The incoming /mcp request (its headers carry the token).
 * @param env - Worker bindings (D1 for membership and token lookup).
 * @param baseURL - Origin used for auth endpoints and error messages.
 * @returns `{ ok: true, ctx }` with userId, email, orgId and live role, or
 *          `{ ok: false, status, body }` ready to send back as the response.
 */
export async function resolveAuthContext(
  request: Request,
  env: Env,
  baseURL: string
): Promise<AuthResolution> {
  const authHeader = request.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    return {
      ok: false,
      status: 401,
      body: { error: "unauthorized", message: "Missing Bearer token." },
    };
  }

  const token = authHeader.slice("Bearer ".length).trim();
  const auth = createAuth(env, baseURL);

  let userId: string | undefined;
  let email = "";
  let tokenOrg: string | null = null;

  // Only a signed, unexpired token issued for this /mcp endpoint is accepted.
  // Keys are read locally: a Worker cannot fetch its own JWKS URL.
  try {
    const jwks = await auth.api.getJwks();
    const { payload } = await jwtVerify(token, createLocalJWKSet(jwks as JSONWebKeySet), {
      issuer: `${baseURL}/api/auth`,
      audience: `${baseURL}/mcp`,
    });
    userId = payload.sub;
    email = typeof payload.email === "string" ? payload.email : "";
    tokenOrg = typeof payload.org_id === "string" ? payload.org_id : null;
  } catch (err) {
    console.warn("token rejected:", err instanceof Error ? err.message : err);
  }

  if (!userId) {
    return {
      ok: false,
      status: 401,
      body: { error: "unauthorized", message: "Invalid or expired token." },
    };
  }

  const memberships = await listMemberships(env.DB, userId);
  const asContext = (orgId: string, role: AuthContext["role"]): AuthContext =>
    ({ userId, email, orgId, role });

  // Preferred companies, most authoritative first; each must still be a membership.
  for (const candidate of [tokenOrg, await getActiveOrg(env.DB, userId)]) {
    if (!candidate) continue;
    const membership = memberships.find((m) => m.orgId === candidate);
    if (membership) return { ok: true, ctx: asContext(membership.orgId, membership.role) };
  }

  if (memberships.length === 1) {
    const only = memberships[0];
    return { ok: true, ctx: asContext(only.orgId, only.role) };
  }

  if (memberships.length > 1) {
    return {
      ok: false,
      status: 400,
      body: {
        error: "choose_company",
        message:
          "This account belongs to several companies. Open the sign-in page once to choose which company to use, then reconnect.",
        companies: memberships.map((m) => ({
          id: m.orgId,
          name: m.orgName ?? "Unnamed company",
        })),
      },
    };
  }

  // No company yet: give every new account one on first connect.
  try {
    const created = await auth.api.createOrganization({
      body: {
        name: "My Company",
        slug: `company-${userId.replace(/[^a-zA-Z0-9]/g, "").slice(0, 12).toLowerCase()}-${Math.random()
          .toString(36)
          .slice(2, 6)}`,
        userId,
      },
    });
    if (!created?.id) throw new Error("createOrganization returned no id");
    await setActiveOrg(env.DB, userId, created.id);
    return { ok: true, ctx: asContext(created.id, "owner") };
  } catch {
    return {
      ok: false,
      status: 400,
      body: {
        error: "no_company",
        message: `This account has no company yet. Open ${baseURL}/api/auth/sign-in once to create one, then reconnect.`,
      },
    };
  }
}

/** Re-exported so callers can validate one membership without a full resolution. */
export { getMembership };
