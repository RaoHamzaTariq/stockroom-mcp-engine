import React from "react";
import { createRoot } from "react-dom/client";
import { useApp } from "@modelcontextprotocol/ext-apps/react";
import "../shared/styles.css";

interface DashboardPayload {
  products: number;
  suppliers: number;
  pending_orders: number;
  low_stock: number;
  warehouses: Array<{ name: string; units: number }>;
}

function parsePayload(result: {
  structuredContent?: unknown;
  content?: Array<{ type: string; text?: string }>;
}): DashboardPayload | null {
  const sc = result.structuredContent as Partial<DashboardPayload> | undefined;
  if (sc && typeof sc === "object" && typeof sc.products === "number") {
    return sc as DashboardPayload;
  }
  return null;
}

function KpiDashboardApp() {
  const [data, setData] = React.useState<DashboardPayload | null>(null);

  const { error: appError } = useApp({
    appInfo: { name: "KpiDashboard", version: "0.1.0" },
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
          <h2 className="title">Inventory Dashboard</h2>
          <span className="muted">Loading summary...</span>
        </div>
      </div>
    );
  }

  const maxUnits = Math.max(1, ...data.warehouses.map((w) => w.units));
  const totalUnits = data.warehouses.reduce((s, w) => s + w.units, 0);

  const kpis: Array<{ label: string; value: number; tone?: "warning" | "accent" }> = [
    { label: "Products", value: data.products },
    { label: "Suppliers", value: data.suppliers },
    { label: "Pending orders", value: data.pending_orders, tone: data.pending_orders > 0 ? "accent" : undefined },
    { label: "Low stock", value: data.low_stock, tone: data.low_stock > 0 ? "warning" : undefined },
  ];

  return (
    <div className="card">
      <div className="header">
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <h2 className="title">Inventory Dashboard</h2>
          {data.low_stock > 0 && (
            <span className="badge badge-warning">{data.low_stock} low stock</span>
          )}
          {data.pending_orders > 0 && (
            <span className="badge">{data.pending_orders} pending</span>
          )}
        </div>
        <span className="muted tabular">{totalUnits.toLocaleString()} units</span>
      </div>

      <div style={{ padding: "16px", display: "flex", flexDirection: "column", gap: "16px" }}>
        <div className="stat-grid">
          {kpis.map((k) => (
            <div
              className="stat-box"
              key={k.label}
              style={
                k.tone === "warning"
                  ? { borderColor: "var(--warning)", background: "var(--warning-bg)" }
                  : k.tone === "accent"
                    ? { borderColor: "var(--accent)" }
                    : undefined
              }
            >
              <div className="stat-label">{k.label}</div>
              <div
                className="stat-value"
                style={{ color: k.tone === "warning" ? "var(--warning)" : undefined }}
              >
                {k.value}
              </div>
            </div>
          ))}
        </div>

        <div>
          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "8px" }}>
            <span className="stat-label" style={{ margin: 0 }}>
              Units per warehouse
            </span>
            <span className="muted">bar length = share of stock</span>
          </div>

          {data.warehouses.length === 0 ? (
            <div className="muted">No warehouses yet — create one with save_warehouse.</div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              {data.warehouses.map((w) => {
                const pct = Math.round((w.units / maxUnits) * 100);
                const share = totalUnits ? Math.round((w.units / totalUnits) * 100) : 0;
                return (
                  <div key={w.name} style={{ display: "grid", gridTemplateColumns: "140px 1fr 90px", gap: "10px", alignItems: "center" }}>
                    <span
                      style={{
                        fontSize: "12.5px",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                      title={w.name}
                    >
                      {w.name}
                    </span>
                    <div style={{ height: "14px", borderRadius: "4px", background: "var(--bg-secondary)", overflow: "hidden" }}>
                      <div
                        style={{
                          width: `${Math.max(2, pct)}%`,
                          height: "100%",
                          background: "var(--accent)",
                          borderRadius: "4px",
                        }}
                      />
                    </div>
                    <span className="tabular" style={{ fontSize: "12.5px", textAlign: "right", fontWeight: 600 }}>
                      {w.units.toLocaleString()}
                      <span className="muted" style={{ fontWeight: 400 }}>
                        {" "}
                        ({share}%)
                      </span>
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {data.low_stock > 0 && (
          <div className="error-banner" style={{ margin: 0, borderColor: "var(--warning)", background: "var(--warning-bg)", color: "var(--warning)" }}>
            {data.low_stock} product/warehouse combination(s) are at or below their reorder level —
            ask &quot;what should we reorder?&quot; to start a purchase order.
          </div>
        )}
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<KpiDashboardApp />);
