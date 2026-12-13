import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { useApp } from "@modelcontextprotocol/ext-apps/react";
import "../shared/styles.css";

interface PlanPayload {
  orgId: string;
  plan_tier: "free" | "pro" | "team";
  monthly_limit: number;
  used: number;
  month: string;
}

function parsePayload(result: {
  structuredContent?: unknown;
  content?: Array<{ type: string; text?: string }>;
}): PlanPayload | null {
  if (result.structuredContent && typeof result.structuredContent === "object") {
    const sc = result.structuredContent as Partial<PlanPayload>;
    if (sc.plan_tier) return sc as PlanPayload;
  }
  return null;
}

function PlanStatusApp() {
  const [data, setData] = useState<PlanPayload | null>(null);

  const { error: appError } = useApp({
    appInfo: { name: "PlanStatus", version: "0.1.0" },
    capabilities: {},
    onAppCreated: (createdApp) => {
      createdApp.ontoolresult = (result) => {
        const parsed = parsePayload(result);
        if (parsed) setData(parsed);
      };
    },
  });

  if (appError) {
    return <div className="error-banner">Connection error: {appError.message}</div>;
  }

  if (!data) {
    return (
      <div className="card">
        <div className="header">
          <h2 className="title">Plan & Usage</h2>
          <span className="muted">Loading plan...</span>
        </div>
      </div>
    );
  }

  const pct = Math.min(100, Math.round((data.used / Math.max(data.monthly_limit, 1)) * 100));

  return (
    <div className="card">
      <div className="header">
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <h2 className="title">Stockroom Plan</h2>
          <span className="badge">{data.plan_tier.toUpperCase()}</span>
        </div>
        <span className="muted tabular">{data.month}</span>
      </div>

      <div style={{ padding: "16px", display: "flex", flexDirection: "column", gap: "12px" }}>
        <div className="stat-grid">
          <div className="stat-box">
            <div className="stat-label">Calls Used</div>
            <div className="stat-value">{data.used}</div>
          </div>
          <div className="stat-box">
            <div className="stat-label">Monthly Limit</div>
            <div className="stat-value">{data.monthly_limit}</div>
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: "12.5px" }}>
            <span className="muted">Monthly quota</span>
            <span className="tabular" style={{ fontWeight: 600 }}>{pct}%</span>
          </div>
          <div style={{ height: "8px", borderRadius: "999px", background: "var(--bg-secondary)", overflow: "hidden" }}>
            <div style={{ width: `${Math.max(3, pct)}%`, height: "100%", background: "var(--accent)" }} />
          </div>
        </div>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<PlanStatusApp />);
