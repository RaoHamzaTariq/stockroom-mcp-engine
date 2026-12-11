import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { useApp } from "@modelcontextprotocol/ext-apps/react";
import "../shared/styles.css";

interface SalesRow {
  period?: string;
  name?: string;
  revenue?: string | number;
  total_spent?: string | number;
}

interface SalesPayload {
  group_by: "month" | "product" | "customer";
  rows: SalesRow[];
}

function parsePayload(result: {
  structuredContent?: unknown;
  content?: Array<{ type: string; text?: string }>;
}): SalesPayload | null {
  if (result.structuredContent && typeof result.structuredContent === "object") {
    const sc = result.structuredContent as Partial<SalesPayload>;
    if (sc.group_by && Array.isArray(sc.rows)) {
      return { group_by: sc.group_by, rows: sc.rows };
    }
  }
  const textBlock = result.content?.find((c) => c.type === "text" && c.text);
  if (textBlock?.text) {
    try {
      const parsed = JSON.parse(textBlock.text) as Partial<SalesPayload>;
      if (parsed.group_by && Array.isArray(parsed.rows)) {
        return { group_by: parsed.group_by, rows: parsed.rows };
      }
    } catch {
      return null;
    }
  }
  return null;
}

function SalesChartApp() {
  const [data, setData] = useState<SalesPayload | null>(null);

  const { error: appError } = useApp({
    appInfo: { name: "SalesChart", version: "0.2.0" },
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
          <h2 className="title">Sales Summary</h2>
          <span className="muted">Waiting for sales data...</span>
        </div>
      </div>
    );
  }

  const items = data.rows.map((row) => ({
    label: row.period ?? row.name ?? "Unknown",
    value: Number(row.revenue ?? row.total_spent ?? 0),
  }));

  const maxVal = Math.max(...items.map((i) => i.value), 1);
  const totalRevenue = items.reduce((sum, i) => sum + i.value, 0);

  return (
    <div className="card">
      <div className="header">
        <h2 className="title">Sales by {data.group_by}</h2>
        <span className="badge">{items.length} groups</span>
      </div>

      {items.length === 0 ? (
        <p className="muted" style={{ padding: "16px", margin: 0 }}>
          No sales data available.
        </p>
      ) : (
        <div style={{ padding: "16px", display: "flex", flexDirection: "column", gap: "14px" }}>
          <div className="stat-grid">
            <div className="stat-box">
              <div className="stat-label">Total Revenue</div>
              <div className="stat-value">${totalRevenue.toFixed(2)}</div>
            </div>
            <div className="stat-box">
              <div className="stat-label">Top {data.group_by}</div>
              <div className="stat-value" style={{ fontSize: "14px" }}>
                {items.reduce((a, b) => (b.value > a.value ? b : a), items[0]).label}
              </div>
            </div>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: "11px" }}>
            {items.map((item, idx) => {
              const pct = Math.max(2, Math.round((item.value / maxVal) * 100));
              return (
                <div key={`${item.label}-${idx}`} style={{ display: "flex", flexDirection: "column", gap: "5px" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: "13px" }}>
                    <span style={{ fontWeight: 500 }}>{item.label}</span>
                    <span className="tabular" style={{ fontWeight: 600 }}>
                      ${item.value.toFixed(2)}
                    </span>
                  </div>
                  <div
                    role="progressbar"
                    aria-valuenow={item.value}
                    aria-valuemin={0}
                    aria-valuemax={maxVal}
                    aria-label={`${item.label}: $${item.value.toFixed(2)}`}
                    style={{
                      height: "8px",
                      borderRadius: "999px",
                      background: "var(--bg-secondary)",
                      overflow: "hidden",
                    }}
                  >
                    <div
                      style={{
                        width: `${pct}%`,
                        height: "100%",
                        background: "var(--accent)",
                        borderRadius: "999px",
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<SalesChartApp />);
