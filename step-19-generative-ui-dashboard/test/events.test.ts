import { describe, expect, it } from "vitest";
import { validateWebhookUrl } from "../src/tools/event-tools";

describe("Step 15: Events & SSRF Validation", () => {
  it("allows valid https webhook URLs", () => {
    const url = validateWebhookUrl("https://hooks.example.com/mcp-events");
    expect(url.hostname).toBe("hooks.example.com");
  });

  it("rejects http, localhost, and private IP webhook URLs", () => {
    expect(() => validateWebhookUrl("http://hooks.example.com/a")).toThrow();
    expect(() => validateWebhookUrl("https://localhost/a")).toThrow();
    expect(() => validateWebhookUrl("https://127.0.0.1/a")).toThrow();
    expect(() => validateWebhookUrl("https://10.0.0.1/a")).toThrow();
    expect(() => validateWebhookUrl("https://192.168.1.10/a")).toThrow();
  });
});
