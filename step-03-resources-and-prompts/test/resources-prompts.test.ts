import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

interface JsonRpcResponse {
  jsonrpc: string;
  id: number | string;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
}

async function rpc(
  method: string,
  params: Record<string, unknown>,
  id: number
): Promise<JsonRpcResponse> {
  const response = await SELF.fetch("https://example.com/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });

  expect(response.status).toBe(200);
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("text/event-stream")) {
    const raw = await response.text();
    const dataLine = raw
      .split("\n")
      .find((line: string) => line.startsWith("data: "));
    expect(dataLine).toBeDefined();
    return JSON.parse(dataLine!.slice("data: ".length)) as JsonRpcResponse;
  }

  return (await response.json()) as JsonRpcResponse;
}

describe("learn-mcp-step-03 resources and prompts", () => {
  it("exposes created notes as resources and provides summarize_notes prompt", async () => {
    const created = await rpc(
      "tools/call",
      {
        name: "create_note",
        arguments: {
          title: "Lahore Traders",
          content: "Send updated Q4 price list.",
          category: "pricing",
        },
      },
      1
    );
    const note = (
      created.result?.structuredContent as { note: { id: string } }
    ).note;
    expect(note.id).toBeTruthy();

    const listed = await rpc("resources/list", {}, 2);
    const resources = listed.result?.resources as Array<{ uri: string }>;
    expect(resources.some((r) => r.uri === `note://${note.id}`)).toBe(true);

    const read = await rpc(
      "resources/read",
      { uri: `note://${note.id}` },
      3
    );
    const contents = read.result?.contents as Array<{ text: string }>;
    expect(contents[0]?.text).toContain("Lahore Traders");

    const prompt = await rpc(
      "prompts/get",
      { name: "summarize_notes", arguments: { category: "pricing" } },
      4
    );
    const messages = prompt.result?.messages as Array<{
      content: { text: string };
    }>;
    expect(messages[0]?.content?.text).toContain("pricing");
  });
});
