import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

describe("learn-mcp-step-04 auth & discovery", () => {
  it("rejects unauthenticated /mcp calls with 401 and discovery header", async () => {
    const res = await SELF.fetch("https://example.com/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });

    expect(res.status).toBe(401);
    const wwwAuth = res.headers.get("WWW-Authenticate") ?? "";
    expect(wwwAuth).toContain("/.well-known/oauth-protected-resource");
  });

  it("serves OAuth protected resource metadata", async () => {
    const res = await SELF.fetch(
      "https://example.com/.well-known/oauth-protected-resource"
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      resource: string;
      authorization_servers: string[];
    };
    expect(body.resource).toBe("https://example.com/mcp");
    expect(body.authorization_servers).toContain("https://example.com/api/auth");
  });
});
