import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

interface JsonRpcResponse {
  jsonrpc: string;
  id: number | string;
  result?: {
    content?: Array<{ type: string; text?: string }>;
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
  };
  error?: { code: number; message: string };
}

async function callTool(
  name: string,
  args: Record<string, unknown>,
  id: number
): Promise<JsonRpcResponse> {
  const response = await SELF.fetch("https://example.com/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: { name, arguments: args },
    }),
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

describe("learn-mcp-step-02 notes tools", () => {
  it("creates, lists, gets, and deletes a note in KV", async () => {
    const created = await callTool(
      "create_note",
      {
        title: "Karachi Foods follow-up",
        content: "Called Ali, wants a price list on Friday.",
        category: "follow-up",
      },
      1
    );
    expect(created.result?.isError).toBeUndefined();
    const note = created.result?.structuredContent?.note as { id: string };
    expect(note.id).toBeTruthy();

    const listed = await callTool("list_notes", { category: "follow-up" }, 2);
    const notes = listed.result?.structuredContent?.notes as Array<{ id: string }>;
    expect(notes.some((n) => n.id === note.id)).toBe(true);

    const fetched = await callTool("get_note", { id: note.id }, 3);
    expect(fetched.result?.content?.[0]?.text).toContain("Karachi Foods");

    const deleted = await callTool("delete_note", { id: note.id }, 4);
    expect(deleted.result?.structuredContent?.deleted).toBe(true);

    const missing = await callTool("get_note", { id: note.id }, 5);
    expect(missing.result?.isError).toBe(true);
  });
});
