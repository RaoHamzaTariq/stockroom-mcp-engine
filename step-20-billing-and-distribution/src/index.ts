import { createMcpHandler } from "agents/mcp/server";
import { McpServer } from "@modelcontextprotocol/server";
import { createAuth, resolveAuthContext, type AuthContext } from "./auth/auth";
import { renderConsentPage, renderSignInPage } from "./auth/auth-pages";
import { registerSalesTools } from "./tools/sales-tools";
import { registerCompanyTools } from "./tools/company-tools";
import { registerPolicyTools } from "./tools/policy-tools";
import { registerSkills } from "./tools/skills";
import { registerDraftTools } from "./tools/draft-tools";
import { registerImportTools, type OrderImportBatchMessage } from "./tools/import-tools";
import { handleOrderImportQueue } from "./workers/queue-consumer";
import { registerReportTools } from "./tools/report-tools";
import { registerEventTools } from "./tools/event-tools";
import { registerDashboardTools } from "./tools/dashboard-tools";
import { registerBillingTools, handleStripeWebhook } from "./tools/billing-tools";
import { resolveTenantContext, type TenantContext } from "./auth/tenant";
export { UserState } from "./workers/user-state";
export { CompanyBilling } from "./workers/company-billing";
export { GenerateSalesReportWorkflow } from "./workers/report-workflow";

export async function createServer(
  env: Env & { DB: D1Database },
  authCtx: AuthContext,
  tenant: TenantContext
): Promise<McpServer> {
  const server = new McpServer({
    name: "learn-mcp-step-20",
    version: "0.1.0",
  });

  registerSalesTools(server, env, tenant);
  registerCompanyTools(server, env, tenant);
  registerPolicyTools(server, env, tenant);
  registerDraftTools(server, env, authCtx, tenant);
  registerImportTools(server, env, authCtx, tenant);
  registerReportTools(server, env, authCtx, tenant);
  registerEventTools(server, env, authCtx, tenant);
  registerDashboardTools(server, env, authCtx, tenant);
  registerBillingTools(server, env, authCtx, tenant);
  await registerSkills(server, env, tenant);

  return server;
}

export default {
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

    if (url.pathname.startsWith("/api/auth")) {
      try {
        const auth = createAuth(env, baseURL);
        return await auth.handler(request);
      } catch (err) {
        const message = err instanceof Error ? `${err.name}: ${err.message}\n${err.stack}` : String(err);
        console.error("Auth handler error:", message);
        return new Response(`Auth error: ${message}`, { status: 500 });
      }
    }

    if (url.pathname === "/mcp") {
      const authCtx = await resolveAuthContext(request, env, baseURL);
      if (!authCtx) {
        console.warn("MCP 401 Unauthorized:", request.method, url.pathname);
        return new Response("Unauthorized", {
          status: 401,
          headers: {
            "WWW-Authenticate": `Bearer resource_metadata="${baseURL}/.well-known/oauth-protected-resource"`,
          },
        });
      }

      const tenant = await resolveTenantContext(env, authCtx);
      const handler = createMcpHandler(
        async () => {
          try {
            return await createServer(env, authCtx, tenant);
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

  async queue(
    batch: MessageBatch<OrderImportBatchMessage>,
    env: Env & { DB: D1Database }
  ): Promise<void> {
    await handleOrderImportQueue(batch, env);
  },
};
