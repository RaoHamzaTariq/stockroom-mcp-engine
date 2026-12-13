import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { useApp } from "@modelcontextprotocol/ext-apps/react";
import "../shared/styles.css";

interface PoLine {
  product_id: string;
  sku: string;
  name: string;
  quantity: number;
  received: number;
  unit_cost: number;
}

interface PoSummary {
  id: string;
  status: string;
  supplier_name: string;
  warehouse_name: string;
  line_count: number;
  total_cost: number;
  created_at: string;
  lines?: PoLine[];
}

type Payload = { items: PoSummary[] } | (PoSummary & { lines: PoLine[] });

const STATUS_BADGE: Record<string, string> = {
  pending: "badge-warning",
  approved: "badge-success",
  received: "badge-success",
  rejected: "badge-danger",
  cancelled: "",
};

function parsePayload(result: {
  structuredContent?: unknown;
  content?: Array<{ type: string; text?: string }>;
}): Payload | null {
  const sc = result.structuredContent as Payload | undefined;
  if (!sc || typeof sc !== "object") return null;
  if (Array.isArray((sc as { items?: unknown }).items)) return sc;
  if (typeof (sc as { id?: unknown }).id === "string") return sc as PoSummary & { lines: PoLine[] };
  return null;
}

function money(n: number): string {
  return n.toLocaleString(undefined, { style: "currency", currency: "USD" });
}

function statusBadge(status: string): string {
  return `badge ${STATUS_BADGE[status] ?? ""}`.trim();
}

function PoCardApp() {
  const [data, setData] = useState<Payload | null>(null);
  const [notice, setNotice] = useState("");

  const { app, error: appError } = useApp({
    appInfo: { name: "PoCard", version: "0.1.0" },
    capabilities: {},
    onAppCreated: (createdApp) => {
      createdApp.ontoolresult = (result) => {
        const parsed = parsePayload(result);
        if (parsed) {
          setData(parsed);
          setNotice("");
        }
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
          <h2 className="title">Purchase Orders</h2>
          <span className="muted">Loading orders...</span>
        </div>
      </div>
    );
  }

  // Detail: exactly one order with its lines.
  if ("id" in data) {
    const order = data;
    const receivedTotal = order.lines.reduce((s, l) => s + l.received, 0);
    const orderedTotal = order.lines.reduce((s, l) => s + l.quantity, 0);
    const pct = orderedTotal ? Math.round((receivedTotal / orderedTotal) * 100) : 0;
    const actionable = order.status === "pending";

    const decide = (decision: "approve" | "reject") => {
      const verb = decision === "approve" ? "Approve" : "Reject";
      if (!window.confirm(`${verb} purchase order ${order.id}?`)) return;
      // Ask Claude to run the confirmed tool call — the widget itself has no
      // authority; the server re-checks the role and needs the confirmation.
      app?.sendMessage({
        role: "user",
        content: [
          {
            type: "text",
            text: `${decision === "approve" ? "Approve" : "Reject"} purchase order ${order.id} — confirm: "CONFIRM".`,
          },
        ],
      });
      setNotice(`Asked Claude to ${verb.toLowerCase()} order ${order.id}.`);
    };

    return (
      <div className="card">
        <div className="header">
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <h2 className="title">Order {order.id.slice(0, 8)}…</h2>
            <span className={statusBadge(order.status)}>{order.status.toUpperCase()}</span>
          </div>
          <span className="muted tabular">{money(Number(order.total_cost))}</span>
        </div>

        <div style={{ padding: "14px 16px", display: "flex", flexDirection: "column", gap: "12px" }}>
          <div style={{ display: "flex", gap: "16px", flexWrap: "wrap" }}>
            <div>
              <div className="stat-label">Supplier</div>
              <div style={{ fontWeight: 600 }}>{order.supplier_name}</div>
            </div>
            <div>
              <div className="stat-label">Destination</div>
              <div style={{ fontWeight: 600 }}>{order.warehouse_name}</div>
            </div>
            <div>
              <div className="stat-label">Created</div>
              <div className="tabular">{new Date(order.created_at).toLocaleDateString()}</div>
            </div>
          </div>

          <div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: "12.5px", marginBottom: "4px" }}>
              <span className="muted">Receiving progress</span>
              <span className="tabular" style={{ fontWeight: 600 }}>
                {receivedTotal}/{orderedTotal} units ({pct}%)
              </span>
            </div>
            <div style={{ height: "8px", borderRadius: "999px", background: "var(--bg-secondary)", overflow: "hidden" }}>
              <div style={{ width: `${Math.max(2, pct)}%`, height: "100%", background: pct >= 100 ? "var(--success)" : "var(--accent)" }} />
            </div>
          </div>

          <table className="data-table">
            <thead>
              <tr>
                <th>SKU</th>
                <th>Product</th>
                <th style={{ textAlign: "right" }}>Ordered</th>
                <th style={{ textAlign: "right" }}>Received</th>
                <th style={{ textAlign: "right" }}>Unit cost</th>
              </tr>
            </thead>
            <tbody>
              {order.lines.map((l) => (
                <tr key={l.product_id}>
                  <td style={{ fontFamily: "ui-monospace, monospace", fontSize: "12.5px" }}>{l.sku}</td>
                  <td>{l.name}</td>
                  <td className="tabular" style={{ textAlign: "right" }}>{l.quantity}</td>
                  <td
                    className="tabular"
                    style={{ textAlign: "right", fontWeight: 600, color: l.received >= l.quantity ? "var(--success)" : undefined }}
                  >
                    {l.received}
                  </td>
                  <td className="tabular muted" style={{ textAlign: "right" }}>{money(Number(l.unit_cost))}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {notice && <div className="success-banner" style={{ margin: 0 }}>{notice}</div>}

          {actionable && (
            <div style={{ display: "flex", gap: "8px", justifyContent: "flex-end" }}>
              <button className="btn" style={{ borderColor: "var(--danger)", color: "var(--danger)" }} onClick={() => decide("reject")}>
                Reject
              </button>
              <button className="btn btn-primary" onClick={() => decide("approve")}>
                Approve
              </button>
            </div>
          )}
          {!actionable && (
            <div className="muted" style={{ textAlign: "right" }}>
              {order.status === "pending"
                ? "Waiting for a manager's decision."
                : `This order is ${order.status} — no further action here.`}
            </div>
          )}
        </div>
      </div>
    );
  }

  // List: several orders → compact cards.
  const orders = data.items;
  return (
    <div className="card">
      <div className="header">
        <h2 className="title">Purchase Orders</h2>
        <span className="muted tabular">{orders.length} shown</span>
      </div>
      <div style={{ padding: "12px 16px", display: "grid", gap: "8px" }}>
        {orders.length === 0 && <div className="muted">No purchase orders yet.</div>}
        {orders.map((o) => (
          <button
            key={o.id}
            className="btn"
            style={{ display: "flex", justifyContent: "space-between", width: "100%", padding: "10px 12px" }}
            onClick={() => {
              app?.sendMessage({
                role: "user",
                content: [{ type: "text", text: `Show purchase order ${o.id} in detail.` }],
              });
            }}
            title="Ask Claude for the full order"
          >
            <span style={{ display: "flex", gap: "8px", alignItems: "center", minWidth: 0 }}>
              <span className={statusBadge(o.status)}>{o.status.toUpperCase()}</span>
              <span style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis" }}>{o.supplier_name}</span>
              <span className="muted">{o.line_count} line(s)</span>
            </span>
            <span className="tabular muted">{money(Number(o.total_cost))}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<PoCardApp />);
