export interface ToolLogEvent {
  tool: string;
  orgId: string;
  userId: string;
  durationMs: number;
  outcome: "ok" | "error";
  errorType?: string;
}

export function logToolCall(event: ToolLogEvent): void {
  console.log(
    JSON.stringify({
      ts: new Date().toISOString(),
      kind: "mcp_tool_call",
      ...event,
    })
  );
}
