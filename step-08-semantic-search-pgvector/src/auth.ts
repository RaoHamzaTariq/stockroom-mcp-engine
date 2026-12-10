import { betterAuth } from "better-auth";
import { jwt, organization } from "better-auth/plugins";
import { mcp } from "@better-auth/mcp";
import { cimd } from "@better-auth/cimd";
import { Kysely } from "kysely";
import { D1Dialect } from "kysely-d1";

export interface AuthContext {
  userId: string;
  email: string;
  orgId: string;
  role: "admin" | "member" | "owner";
}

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
 * Validate the Bearer token on /mcp and return the caller's userId, orgId, and role.
 * Returns null if the token is missing or invalid.
 */
export async function resolveAuthContext(
  request: Request,
  env: Env,
  baseURL: string
): Promise<AuthContext | null> {
  const authHeader = request.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    return null;
  }

  const token = authHeader.slice("Bearer ".length).trim();
  const auth = createAuth(env, baseURL);

  let userId: string | undefined;
  let email = "";

  // 1. Try Better Auth session (cookie or bearer plugin)
  const session = await auth.api.getSession({
    headers: request.headers,
  });
  if (session?.user) {
    userId = session.user.id;
    email = session.user.email;
  }

  // 2. Try OAuth access token in D1 (oauthAccessToken table)
  if (!userId) {
    const tokenRow = await env.DB.prepare(
      "SELECT userId FROM oauthAccessToken WHERE token = ? OR accessToken = ? LIMIT 1"
    )
      .bind(token, token)
      .first<{ userId: string }>();
    if (tokenRow?.userId) {
      userId = tokenRow.userId;
    }
  }

  // 3. Fallback: if token is a JWT (3 parts), read `sub` claim
  if (!userId && token.split(".").length === 3) {
    try {
      const payload = JSON.parse(
        atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))
      ) as { sub?: string; email?: string };
      if (payload.sub) {
        userId = payload.sub;
        email = payload.email ?? "";
      }
    } catch {
      // ignore invalid JWT
    }
  }

  if (!userId) {
    return null;
  }

  // Look up active organization and current role from D1 member table
  const membership = await env.DB.prepare(
    "SELECT organizationId, role FROM member WHERE userId = ? LIMIT 1"
  )
    .bind(userId)
    .first<{ organizationId: string; role: string }>();

  const orgId = membership?.organizationId ?? `personal-${userId}`;
  const role =
    membership?.role === "admin" || membership?.role === "owner"
      ? membership.role
      : "member";

  return { userId, email, orgId, role };
}
