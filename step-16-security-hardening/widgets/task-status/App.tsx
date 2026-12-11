import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { useApp } from "@modelcontextprotocol/ext-apps/react";
import "../shared/styles.css";

interface ReportSummary {
  totalOrders: number;
  totalRevenue: number;
  topProducts?: Array<{ name: string; revenue: number }>;
  topCustomers?: Array<{ name: string; total_spent: number }>;
}

interface TaskStatusPayload {
  report_id: string;
  year: number;
  status: string;
  summary?: ReportSummary | null;
  refusal_reason?: string | null;
}

function parsePayload(result: {
  structuredContent?: unknown;
  content?: Array<{ type: string; text?: string }>;
}): TaskStatusPayload | null {
  if (result.structuredContent && typeof result.structuredContent === "object") {
    const sc = result.structuredContent as Partial<TaskStatusPayload>;
    if (sc.report_id) return sc as TaskStatusPayload;
  }
  const textBlock = result.content?.find((c) => c.type === "text" && c.text);
  if (textBlock?.text) {
    try {
      const parsed = JSON.parse(textBlock.text) as Partial<TaskStatusPayload>;
      if (parsed.report_id) return parsed as TaskStatusPayload;
    } catch {
      return null;
    }
  }
  return null;
}

function statusBadgeClass(status: string): string {
  if (status === "published") return "badge badge-success";
  if (status === "awaiting_approval" || status === "running") return "badge badge-warning";
  if (status === "cancelled" || status === "refused") return "badge badge-danger";
  return "badge";
}

function TaskStatusApp() {
  const [data, setData] = useState<TaskStatusPayload | null>(null);
  const [loading, setLoading] = useState(false);

  const { app, error: appError } = useApp({
    appInfo: { name: "TaskStatus", version: "0.4.0" },
    capabilities: {},
    onAppCreated: (createdApp) => {
      createdApp.ontoolresult = (result) => {
        const parsed = parsePayload(result);
        if (parsed) setData(parsed);
      };
    },
  });

  async function refreshStatus() {
    if (!app || !data?.report_id || loading) return;
    setLoading(true);
    try {
      const result = await app.callServerTool({
        name: "get_report_status",
        arguments: { report_id: data.report_id },
      });
      const parsed = parsePayload(result);
      if (parsed) setData(parsed);
    } finally {
      setLoading(false);
    }
  }

  async function approveReport() {
    if (!app || !data?.report_id || loading) return;
    setLoading(true);
    try {
      await app.callServerTool({
        name: "approve_report",
        arguments: { report_id: data.report_id },
      });
      setTimeout(refreshStatus, 1200);
    } finally {
      setLoading(false);
    }
  }

  if (appError) {
    return <div className="error-banner">Connection error: {appError.message}</div>;
  }

  if (!data) {
    return (
      <div className="card">
        <div className="header">
          <h2 className="title">Report Task</h2>
          <span className="muted">Waiting for task status...</span>
        </div>
      </div>
    );
  }

  const summary = data.summary;
  const hasDraft = Boolean(summary);
  const isPublished = data.status === "published";
  const isStopped = data.status === "cancelled" || data.status === "refused";

  const steps = [
    { label: "Fetch & summarize sales", done: hasDraft },
    { label: "Save draft report", done: hasDraft },
    { label: "Admin approval", done: isPublished, active: data.status === "awaiting_approval" },
    { label: "Published", done: isPublished },
  ];

  return (
    <div className="card">
      <div className="header">
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <h2 className="title">Report Task · {data.year}</h2>
          <span className={statusBadgeClass(data.status)}>{data.status.replace("_", " ")}</span>
        </div>
        <div style={{ display: "flex", gap: "6px" }}>
          {data.status === "awaiting_approval" && (
            <button type="button" className="btn btn-primary" onClick={approveReport} disabled={loading}>
              Approve
            </button>
          )}
          <button type="button" className="btn" onClick={refreshStatus} disabled={loading}>
            {loading ? "Refreshing..." : "Refresh"}
          </button>
        </div>
      </div>

      <div style={{ padding: "16px", display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "16px" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <div className="muted" style={{ fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.04em" }}>
            Workflow Timeline
          </div>
          {steps.map((s, idx) => (
            <div key={s.label} style={{ display: "flex", alignItems: "center", gap: "10px", fontSize: "13px" }}>
              <span
                className="tabular"
                style={{
                  width: "22px",
                  height: "22px",
                  borderRadius: "999px",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: "11px",
                  fontWeight: 700,
                  background: s.done ? "var(--accent)" : s.active ? "var(--warning-bg)" : "var(--bg-secondary)",
                  color: s.done ? "var(--accent-ink)" : s.active ? "var(--warning)" : "var(--text-muted)",
                  border: s.active ? "1px solid var(--warning)" : "1px solid var(--border)",
                }}
              >
                {s.done ? "✓" : idx + 1}
              </span>
              <span style={{ fontWeight: s.active ? 600 : 400, color: s.done || s.active ? "var(--text)" : "var(--text-muted)" }}>
                {s.label}
              </span>
            </div>
          ))}
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <div className="muted tabular" style={{ fontFamily: "monospace" }}>
            ID: {data.report_id}
          </div>

          {data.refusal_reason && (
            <div className="error-banner" style={{ margin: 0 }}>
              {data.refusal_reason}
            </div>
          )}

          {isStopped && !data.refusal_reason && (
            <div className="error-banner" style={{ margin: 0 }}>
              Task was {data.status}.
            </div>
          )}

          {summary && (
            <div className="stat-box" style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: "13px" }}>
                <span className="muted">Total Orders</span>
                <strong className="tabular">{summary.totalOrders}</strong>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: "13px" }}>
                <span className="muted">Total Revenue</span>
                <strong className="tabular">${Number(summary.totalRevenue).toFixed(2)}</strong>
              </div>
              {summary.topProducts?.[0] && (
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: "13px" }}>
                  <span className="muted">Top Product</span>
                  <strong>{summary.topProducts[0].name}</strong>
                </div>
              )}
              {summary.topCustomers?.[0] && (
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: "13px" }}>
                  <span className="muted">Top Customer</span>
                  <strong>{summary.topCustomers[0].name}</strong>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<TaskStatusApp />);
