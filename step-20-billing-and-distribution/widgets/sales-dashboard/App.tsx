import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { useApp } from "@modelcontextprotocol/ext-apps/react";
import "../shared/styles.css";

interface SeriesPoint {
  label: string;
  value: number;
}

interface DashboardPayload {
  title: string;
  sections: Array<"kpis" | "chart" | "orders" | "draft">;
  group_by: "month" | "product" | "customer";
  date_range: "all" | "ytd" | "90d";
  kpis?: {
    totalOrders: number;
    totalRevenue: number;
    avgOrder: number;
    topProduct: string;
  };
  monthly?: SeriesPoint[];
  topProducts?: SeriesPoint[];
  topCustomers?: SeriesPoint[];
  orders?: Array<{
    order_id: string;
    order_date: string;
    customer_name: string;
    order_total: number;
  }>;
  draft?: {
    customer_id: string;
    itemCount: number;
  } | null;
}

function parsePayload(result: {
  structuredContent?: unknown;
  content?: Array<{ type: string; text?: string }>;
}): DashboardPayload | null {
  if (result.structuredContent && typeof result.structuredContent === "object") {
    const sc = result.structuredContent as Partial<DashboardPayload>;
    if (Array.isArray(sc.sections)) return sc as DashboardPayload;
  }
  const textBlock = result.content?.find((c) => c.type === "text" && c.text);
  if (textBlock?.text) {
    try {
      const parsed = JSON.parse(textBlock.text) as Partial<DashboardPayload>;
      if (Array.isArray(parsed.sections)) return parsed as DashboardPayload;
    } catch {
      return null;
    }
  }
  return null;
}

function SalesDashboardApp() {
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);

  const { app, error: appError } = useApp({
    appInfo: { name: "SalesDashboard", version: "0.2.0" },
    capabilities: {},
    onAppCreated: (createdApp) => {
      createdApp.ontoolresult = (result) => {
        const parsed = parsePayload(result);
        if (parsed) setData(parsed);
      };
    },
  });

  async function applyFilters(
    nextGroupBy: DashboardPayload["group_by"],
    nextDateRange: DashboardPayload["date_range"]
  ) {
    if (!app || !data || loading) return;
    setLoading(true);
    try {
      const result = await app.callServerTool({
        name: "compose_dashboard",
        arguments: {
          title: data.title,
          sections: data.sections,
          group_by: nextGroupBy,
          date_range: nextDateRange,
        },
      });
      const parsed = parsePayload(result);
      if (parsed) setData(parsed);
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
          <h2 className="title">Sales Dashboard</h2>
          <span className="muted">Composing dashboard...</span>
        </div>
      </div>
    );
  }

  const monthly = data.monthly ?? [];
  const maxMonth = Math.max(...monthly.map((m) => m.value), 1);
  const topProducts = data.topProducts ?? [];
  const totalProdRev = Math.max(
    topProducts.reduce((s, p) => s + p.value, 0),
    1
  );
  const topCustomers = data.topCustomers ?? [];
  const maxCust = Math.max(...topCustomers.map((c) => c.value), 1);

  const filteredOrders = (data.orders ?? []).filter((o) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      o.order_id.toLowerCase().includes(q) ||
      o.customer_name.toLowerCase().includes(q)
    );
  });

  return (
    <div className="card">
      <div className="header" style={{ flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <h2 className="title">{data.title || "Sales Dashboard"}</h2>
          <span className="badge">{data.date_range.toUpperCase()}</span>
        </div>

        <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" }}>
          {(["month", "product", "customer"] as const).map((g) => (
            <button
              key={g}
              type="button"
              className={data.group_by === g ? "btn btn-primary" : "btn"}
              onClick={() => applyFilters(g, data.date_range)}
              disabled={loading}
            >
              {g[0].toUpperCase() + g.slice(1)}
            </button>
          ))}
          <select
            className="input"
            aria-label="Date range"
            value={data.date_range}
            disabled={loading}
            onChange={(e) =>
              applyFilters(
                data.group_by,
                e.target.value as DashboardPayload["date_range"]
              )
            }
            style={{ width: "auto", padding: "5px 8px" }}
          >
            <option value="all">All time</option>
            <option value="ytd">YTD</option>
            <option value="90d">Last 90d</option>
          </select>
        </div>
      </div>

      <div style={{ padding: "16px", display: "flex", flexDirection: "column", gap: "16px" }}>
        {data.sections.includes("kpis") && data.kpis && (
          <div className="stat-grid">
            <div className="stat-box">
              <div className="stat-label">Total Revenue</div>
              <div className="stat-value">${data.kpis.totalRevenue.toFixed(2)}</div>
            </div>
            <div className="stat-box">
              <div className="stat-label">Orders</div>
              <div className="stat-value">{data.kpis.totalOrders}</div>
            </div>
            <div className="stat-box">
              <div className="stat-label">Avg Order</div>
              <div className="stat-value">${data.kpis.avgOrder.toFixed(2)}</div>
            </div>
            <div className="stat-box">
              <div className="stat-label">Top Product</div>
              <div className="stat-value" style={{ fontSize: "13.5px" }}>
                {data.kpis.topProduct}
              </div>
            </div>
          </div>
        )}

        {data.sections.includes("chart") && monthly.length > 0 && (
          <div className="stat-box" style={{ padding: "14px" }}>
            <div className="stat-label" style={{ marginBottom: "10px", fontWeight: 600 }}>
              Monthly Revenue Trend
            </div>
            <div style={{ display: "flex", alignItems: "flex-end", gap: "6px", height: "96px" }}>
              {monthly.map((m) => (
                <div
                  key={m.label}
                  title={`${m.label}: $${m.value.toFixed(2)}`}
                  style={{
                    flex: 1,
                    height: `${Math.max(8, Math.round((m.value / maxMonth) * 100))}%`,
                    background: "var(--accent)",
                    borderRadius: "4px 4px 0 0",
                  }}
                />
              ))}
            </div>
          </div>
        )}

        {data.sections.includes("chart") &&
          (topProducts.length > 0 || topCustomers.length > 0) && (
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                gap: "12px",
              }}
            >
              {topProducts.length > 0 && (
                <div className="stat-box" style={{ padding: "12px", display: "flex", flexDirection: "column", gap: "8px" }}>
                  <div className="stat-label" style={{ fontWeight: 600 }}>
                    Top Products (% Share)
                  </div>
                  {topProducts.map((p) => {
                    const share = Math.round((p.value / totalProdRev) * 100);
                    return (
                      <div key={p.label} style={{ display: "flex", flexDirection: "column", gap: "3px" }}>
                        <div style={{ display: "flex", justifyContent: "space-between", fontSize: "12px" }}>
                          <span>{p.label}</span>
                          <span className="tabular" style={{ fontWeight: 600 }}>
                            ${p.value.toFixed(0)} ({share}%)
                          </span>
                        </div>
                        <div style={{ height: "5px", borderRadius: "999px", background: "var(--bg)", overflow: "hidden" }}>
                          <div style={{ width: `${Math.max(5, share)}%`, height: "100%", background: "var(--accent)" }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {topCustomers.length > 0 && (
                <div className="stat-box" style={{ padding: "12px", display: "flex", flexDirection: "column", gap: "8px" }}>
                  <div className="stat-label" style={{ fontWeight: 600 }}>
                    Top Customers
                  </div>
                  {topCustomers.map((c, idx) => (
                    <div key={c.label} style={{ display: "flex", flexDirection: "column", gap: "3px" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: "12px" }}>
                        <span>
                          {idx + 1}. {c.label}
                        </span>
                        <span className="tabular" style={{ fontWeight: 600 }}>
                          ${c.value.toFixed(0)}
                        </span>
                      </div>
                      <div style={{ height: "5px", borderRadius: "999px", background: "var(--bg)", overflow: "hidden" }}>
                        <div
                          style={{
                            width: `${Math.max(5, Math.round((c.value / maxCust) * 100))}%`,
                            height: "100%",
                            background: "var(--accent)",
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

        {data.sections.includes("orders") && data.orders && (
          <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
            <input
              type="search"
              className="input"
              placeholder="Filter orders by ID or customer..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <div style={{ overflowX: "auto", border: "1px solid var(--border)", borderRadius: "8px" }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Order</th>
                    <th>Date</th>
                    <th>Customer</th>
                    <th style={{ textAlign: "right" }}>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredOrders.map((o) => (
                    <tr key={o.order_id}>
                      <td className="tabular" style={{ fontFamily: "monospace" }}>{o.order_id}</td>
                      <td className="tabular muted">{String(o.order_date).slice(0, 10)}</td>
                      <td>{o.customer_name}</td>
                      <td className="tabular" style={{ textAlign: "right", fontWeight: 600 }}>
                        ${Number(o.order_total).toFixed(2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {data.sections.includes("draft") && (
          <div className="stat-box">
            <div className="stat-label">Active Draft Order</div>
            <div style={{ fontSize: "13px" }}>
              {data.draft
                ? `Customer ${data.draft.customer_id} — ${data.draft.itemCount} item(s) in progress`
                : "No active draft order."}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<SalesDashboardApp />);
