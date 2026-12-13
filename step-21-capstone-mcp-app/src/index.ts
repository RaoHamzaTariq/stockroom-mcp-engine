import { createMcpHandler } from "agents/mcp/server";
import { McpServer } from "@modelcontextprotocol/server";
import { createAuth, resolveAuthContext, type AuthContext } from "./auth/auth";
import { getActiveOrg, getMembership, listMemberships, setActiveOrg } from "./auth/membership";
import {
  renderConsentPage,
  renderInvitePage,
  renderSelectCompanyPage,
  renderSignInPage,
  renderTeamPage,
} from "./auth/auth-pages";
import { registerInventoryTools } from "./tools/inventory-tools";
import type { StockImportBatchMessage } from "./tools/import-tools";
import { registerImportTools } from "./tools/import-tools";
import { registerSupplierTools } from "./tools/supplier-tools";
import { registerPurchaseOrderTools } from "./tools/po-tools";
import { registerTeamTools } from "./tools/team-tools";
import { registerSearchTools } from "./tools/search-tools";
import { handleOrderImportQueue } from "./workers/queue-consumer";
import { registerBillingTools, handleStripeWebhook } from "./tools/billing-tools";
import { registerInventoryWidgets } from "./widgets";
import { registerInventorySkill } from "./skills";
import { resolveTenantContext, type TenantContext } from "./auth/tenant";
export { UserState } from "./workers/user-state";
export { CompanyBilling } from "./workers/company-billing";
export { PoApprovalWorkflow } from "./workers/po-approval-workflow";

/**
 * Builds one MCP server instance for a single request. Tools receive the
 * already-verified auth and tenant contexts — no tool ever resolves its own
 * identity or accepts a company/user ID as input.
 *
 * @param env - Worker bindings (D1, Hyperdrive, queue, DOs, AI).
 * @param authCtx - Verified caller identity from `resolveAuthContext`.
 * @param tenant - Verified company scope from `resolveTenantContext`.
 * @returns A fresh server with every tool registered (stateless per request).
 */
export async function createServer(
  env: Env & { DB: D1Database },
  authCtx: AuthContext,
  tenant: TenantContext
): Promise<McpServer> {
  const server = new McpServer({
    name: "stockroom-inventory",
    version: "0.1.0",
  });

  registerInventoryTools(server, env, tenant);
  registerImportTools(server, env, authCtx, tenant);
  registerSupplierTools(server, env, authCtx, tenant);
  registerPurchaseOrderTools(server, env, authCtx, tenant);
  registerTeamTools(server, env, authCtx, tenant);
  registerSearchTools(server, env, authCtx, tenant);
  registerBillingTools(server, env, authCtx, tenant);
  registerInventoryWidgets(server);
  await registerInventorySkill(server);

  return server;
}

export default {
  /**
   * HTTP front door, in order: OAuth discovery documents → auth pages and
   * the active-company endpoint → the Better Auth handler → `/mcp` (token
   * → tenant → MCP handler) → Stripe webhook → upgrade landing page.
   *
   * @param request - Incoming HTTP request.
   * @param env - Worker bindings.
   * @param ctx - Execution context (for waitUntil / passing to the handler).
   * @returns The response for this route.
   */
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext
  ): Promise<Response> {
    const url = new URL(request.url);
    const baseURL = url.origin;

    if (url.pathname === "/.well-known/oauth-protected-resource") {
      return Response.json({
        resource: `${baseURL}/mcp`,
        authorization_servers: [`${baseURL}/api/auth`],
      });
    }

    if (
      url.pathname === "/.well-known/oauth-authorization-server" ||
      url.pathname === "/.well-known/openid-configuration"
    ) {
      return Response.json({
        issuer: `${baseURL}/api/auth`,
        authorization_endpoint: `${baseURL}/api/auth/oauth2/authorize`,
        token_endpoint: `${baseURL}/api/auth/oauth2/token`,
        registration_endpoint: `${baseURL}/api/auth/oauth2/register`,
        jwks_uri: `${baseURL}/api/auth/jwks`,
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none", "client_secret_post"],
        client_id_metadata_document_supported: true,
        scopes_supported: ["openid", "profile", "email", "offline_access"],
      });
    }

    if (url.pathname === "/api/auth/sign-in" && request.method === "GET") {
      return renderSignInPage();
    }

    if (url.pathname === "/api/auth/consent" && request.method === "GET") {
      return renderConsentPage();
    }

    // The sign-in page calls this after the user picks a company, so bearer
    // tokens (which carry no session) can resolve to it later.
    if (url.pathname === "/api/auth/active-org" && request.method === "POST") {
      const auth = createAuth(env, baseURL);
      const session = await auth.api.getSession({ headers: request.headers });
      if (!session?.user) {
        return new Response("Sign in first.", { status: 401 });
      }
      const body = (await request.json().catch(() => ({}))) as {
        organizationId?: string;
      };
      if (!body.organizationId) {
        return Response.json(
          { error: "organizationId is required." },
          { status: 400 }
        );
      }
      const membership = await getMembership(
        env.DB,
        session.user.id,
        body.organizationId
      );
      if (!membership) {
        return Response.json(
          { error: "You are not a member of that company." },
          { status: 403 }
        );
      }
      await setActiveOrg(env.DB, session.user.id, body.organizationId);
      return Response.json({ ok: true, organizationId: body.organizationId });
    }

    if (url.pathname === "/api/auth/companies" && request.method === "GET") {
      const auth = createAuth(env, baseURL);
      const session = await auth.api.getSession({ headers: request.headers });
      if (!session?.user) return new Response("Sign in first.", { status: 401 });
      const companies = await listMemberships(env.DB, session.user.id);
      return Response.json({ companies });
    }

    if (url.pathname === "/api/auth/create-company" && request.method === "POST") {
      const auth = createAuth(env, baseURL);
      const session = await auth.api.getSession({ headers: request.headers });
      if (!session?.user) return new Response("Sign in first.", { status: 401 });
      const body = (await request.json().catch(() => ({}))) as { name?: string };
      const name = body.name?.trim();
      if (!name) return Response.json({ error: "Company name is required." }, { status: 400 });
      const slug = `company-${session.user.id.replace(/[^a-zA-Z0-9]/g, "").slice(0, 12).toLowerCase()}-${Math.random().toString(36).slice(2, 6)}`;
      const created = await auth.api.createOrganization({
        body: { name, slug, userId: session.user.id },
      });
      if (!created?.id) return Response.json({ error: "Could not create company." }, { status: 500 });
      await setActiveOrg(env.DB, session.user.id, created.id);
      return Response.json({ ok: true, organizationId: created.id });
    }

    if (url.pathname === "/api/auth/select-company" && request.method === "GET") {
      const auth = createAuth(env, baseURL);
      const session = await auth.api.getSession({ headers: request.headers });
      if (!session?.user) return Response.redirect(`${baseURL}/api/auth/sign-in${url.search}`, 302);
      const companies = await listMemberships(env.DB, session.user.id);
      return renderSelectCompanyPage(companies);
    }

    if (url.pathname === "/team" && request.method === "GET") {
      const auth = createAuth(env, baseURL);
      const session = await auth.api.getSession({ headers: request.headers });
      if (!session?.user) return Response.redirect(`${baseURL}/api/auth/sign-in`, 302);
      const memberships = await listMemberships(env.DB, session.user.id);
      if (memberships.length === 0) return Response.redirect(`${baseURL}/api/auth/sign-in`, 302);
      const activeId = (await getActiveOrg(env.DB, session.user.id)) ?? memberships[0].orgId;
      const current = memberships.find((m) => m.orgId === activeId) ?? memberships[0];
      const { results: members } = await env.DB
        .prepare("SELECT u.email AS email, m.role AS role FROM member m JOIN user u ON u.id = m.userId WHERE m.organizationId = ?")
        .bind(current.orgId)
        .all<{ email: string; role: string }>();
      const { results: invites } = await env.DB
        .prepare("SELECT id, role, expiresAt FROM invitation WHERE organizationId = ? AND status = 'pending' AND expiresAt > datetime('now')")
        .bind(current.orgId)
        .all<{ id: string; role: string; expiresAt: string }>();
      return renderTeamPage({
        orgName: current.orgName ?? "My Company",
        role: current.role,
        members,
        invites,
        baseURL,
      });
    }

    if (url.pathname === "/api/auth/invites" && request.method === "POST") {
      const auth = createAuth(env, baseURL);
      const session = await auth.api.getSession({ headers: request.headers });
      if (!session?.user) return new Response("Sign in first.", { status: 401 });
      const memberships = await listMemberships(env.DB, session.user.id);
      const activeId = (await getActiveOrg(env.DB, session.user.id)) ?? memberships[0]?.orgId;
      const current = memberships.find((m) => m.orgId === activeId);
      if (!current || (current.role !== "owner" && current.role !== "admin")) {
        return Response.json({ error: "Only owners and admins can create invites." }, { status: 403 });
      }
      const body = (await request.json().catch(() => ({}))) as { role?: string };
      const role = body.role === "admin" ? "admin" : "member";
      const id = crypto.randomUUID();
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      await env.DB
        .prepare("INSERT INTO invitation (id, organizationId, email, role, status, expiresAt, inviterId) VALUES (?, ?, '', ?, 'pending', ?, ?)")
        .bind(id, current.orgId, role, expiresAt, session.user.id)
        .run();
      return Response.json({ id, role, expiresAt, url: `${baseURL}/invite?token=${id}` });
    }

    if (url.pathname === "/invite" && request.method === "GET") {
      const token = url.searchParams.get("token") ?? "";
      if (!token) return renderInvitePage({ valid: false, error: "Missing invite token." });
      const inv = await env.DB
        .prepare("SELECT i.id, i.role, i.status, i.expiresAt, o.name AS orgName FROM invitation i JOIN organization o ON o.id = i.organizationId WHERE i.id = ?")
        .bind(token)
        .first<{ id: string; role: string; status: string; expiresAt: string; orgName: string }>();
      if (!inv || inv.status !== "pending" || new Date(inv.expiresAt).getTime() <= Date.now()) {
        return renderInvitePage({ valid: false, error: "This invite link is invalid or has expired." });
      }
      const auth = createAuth(env, baseURL);
      const session = await auth.api.getSession({ headers: request.headers });
      return renderInvitePage({
        valid: true,
        token: inv.id,
        orgName: inv.orgName,
        role: inv.role ?? "member",
        signedIn: Boolean(session?.user),
      });
    }

    if (url.pathname === "/api/auth/invites/accept" && request.method === "POST") {
      const auth = createAuth(env, baseURL);
      const session = await auth.api.getSession({ headers: request.headers });
      if (!session?.user) return Response.json({ error: "Sign in first." }, { status: 401 });
      const body = (await request.json().catch(() => ({}))) as { token?: string };
      if (!body.token) return Response.json({ error: "Missing invite token." }, { status: 400 });
      const inv = await env.DB
        .prepare("SELECT i.id, i.organizationId, i.role, i.status, i.expiresAt, o.name AS orgName FROM invitation i JOIN organization o ON o.id = i.organizationId WHERE i.id = ?")
        .bind(body.token)
        .first<{ id: string; organizationId: string; role: string; status: string; expiresAt: string; orgName: string }>();
      if (!inv || inv.status !== "pending" || new Date(inv.expiresAt).getTime() <= Date.now()) {
        return Response.json({ error: "This invite link is invalid or has expired." }, { status: 400 });
      }
      const existing = await getMembership(env.DB, session.user.id, inv.organizationId);
      if (!existing) {
        await env.DB
          .prepare("INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, datetime('now'))")
          .bind(crypto.randomUUID(), inv.organizationId, session.user.id, inv.role === "admin" ? "admin" : "member")
          .run();
      }
      await env.DB.prepare("UPDATE invitation SET status = 'accepted' WHERE id = ?").bind(inv.id).run();
      await setActiveOrg(env.DB, session.user.id, inv.organizationId);
      return Response.json({ ok: true, orgName: inv.orgName });
    }

    if (url.pathname.startsWith("/api/auth")) {
      try {
        const auth = createAuth(env, baseURL);
        return await auth.handler(request);
      } catch (err) {
        console.error("Auth handler error:", err instanceof Error ? err.message : err);
        return new Response("Sign-in failed. Please try again.", { status: 500 });
      }
    }

    if (url.pathname === "/mcp") {
      const authRes = await resolveAuthContext(request, env, baseURL);
      if (!authRes.ok) {
        if (authRes.status === 401) {
          console.warn("MCP 401 Unauthorized:", request.method, url.pathname);
          return new Response("Unauthorized", {
            status: 401,
            headers: {
              "WWW-Authenticate": `Bearer resource_metadata="${baseURL}/.well-known/oauth-protected-resource"`,
            },
          });
        }
        // 400: the token is valid but the company must be chosen first.
        return Response.json(authRes.body, { status: authRes.status });
      }

      let tenant: TenantContext;
      try {
        tenant = await resolveTenantContext(env, authRes.ctx);
      } catch (err) {
        const message = err instanceof Error ? err.message : "Forbidden.";
        return Response.json({ error: "forbidden", message }, { status: 403 });
      }

      const handler = createMcpHandler(
        async () => {
          try {
            return await createServer(env, authRes.ctx, tenant);
          } catch (err) {
            console.error("createServer error:", err);
            throw err;
          }
        },
        {
          route: "/mcp",
        }
      );
      const res = await handler(request, env, ctx);
      if (res.status >= 400) {
        const body = await res.clone().text().catch(() => "");
        console.warn("MCP handler status:", res.status, body.slice(0, 500));
      }
      return res;
    }

    if (url.pathname === "/api/stripe/webhook" && request.method === "POST") {
      return handleStripeWebhook(request, env);
    }

    if (url.pathname === "/" && url.searchParams.has("upgrade")) {
      const status = url.searchParams.get("upgrade");
      const title =
        status === "success" ? "Upgrade Complete" : "Upgrade Cancelled";
      const msg =
        status === "success"
          ? "Your Stockroom test payment succeeded. You can close this tab and return to Claude or ChatGPT."
          : "Checkout was cancelled. You can close this tab and return to Claude or ChatGPT.";
      return new Response(
        `<!doctype html><html><body style="font-family:system-ui;max-width:480px;margin:60px auto;padding:24px;border:1px solid #e4e4e7;border-radius:12px;"><h2>${title}</h2><p>${msg}</p></body></html>`,
        { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } }
      );
    }

    return new Response("Not Found", { status: 404 });
  },

  /**
   * Queue consumer entry point. Routes main batches (stock-count rows) and
   * dead-letter batches to their handlers; both re-check membership before
   * touching any data.
   *
   * @param batch - The delivered message batch.
   * @param env - Worker bindings, including D1.
   */
  async queue(
    batch: MessageBatch<StockImportBatchMessage>,
    env: Env & { DB: D1Database }
  ): Promise<void> {
    await handleOrderImportQueue(batch, env);
  },
};
