import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { useApp } from "@modelcontextprotocol/ext-apps/react";
import "../shared/styles.css";

interface OrderRow {
  order_id: string;
  order_date: string;
  customer_id: string;
  customer_name: string;
  order_total: string | number;
}

interface OrdersPayload {
  items: OrderRow[];
  nextCursor: string | null;
}

function parsePayload(result: {
  structuredContent?: unknown;
  content?: Array<{ type: string; text?: string }>;
}): OrdersPayload | null {
  if (result.structuredContent && typeof result.structuredContent === "object") {
    const sc = result.structuredContent as Partial<OrdersPayload>;
    if (Array.isArray(sc.items)) {
      return { items: sc.items, nextCursor: sc.nextCursor ?? null };
    }
  }
  const textBlock = result.content?.find((c) => c.type === "text" && c.text);
  if (textBlock?.text) {
    try {
      const parsed = JSON.parse(textBlock.text) as Partial<OrdersPayload>;
      if (Array.isArray(parsed.items)) {
        return { items: parsed.items, nextCursor: parsed.nextCursor ?? null };
      }
    } catch {
      return null;
    }
  }
  return null;
}

function OrdersTableApp() {
  const [data, setData] = useState<OrdersPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { app, error: appError } = useApp({
    appInfo: { name: "OrdersTable", version: "0.2.0" },
    capabilities: {},
    onAppCreated: (createdApp) => {
      createdApp.ontoolresult = (result) => {
        const parsed = parsePayload(result);
        if (parsed) {
          setData(parsed);
          setError(null);
        }
      };
    },
  });

  async function loadNextPage() {
    if (!app || !data?.nextCursor || loading) return;
    setLoading(true);
    setError(null);
    try {
      const result = await app.callServerTool({
        name: "list_orders",
        arguments: { cursor: data.nextCursor, limit: 20 },
      });
      const parsed = parsePayload(result);
      if (parsed) {
        setData((prev) => ({
          items: [...(prev?.items ?? []), ...parsed.items],
          nextCursor: parsed.nextCursor,
        }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load next page");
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
          <h2 className="title">Orders</h2>
          <span className="muted">Waiting for order data...</span>
        </div>
      </div>
    );
  }

  const totalValue = data.items.reduce((sum, r) => sum + Number(r.order_total), 0);

  return (
    <div className="card">
      <div className="header">
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <h2 className="title">Orders</h2>
          <span className="badge">{data.items.length}</span>
        </div>
        {data.nextCursor && (
          <button type="button" className="btn btn-primary" onClick={loadNextPage} disabled={loading}>
            {loading ? "Loading..." : "Load more"}
          </button>
        )}
      </div>

      {error && <div className="error-banner">{error}</div>}

      {data.items.length === 0 ? (
        <p className="muted" style={{ padding: "16px", margin: 0 }}>
          No orders found for your company.
        </p>
      ) : (
        <>
          <div style={{ padding: "12px 16px 0" }}>
            <div className="stat-grid">
              <div className="stat-box">
                <div className="stat-label">Loaded Orders</div>
                <div className="stat-value">{data.items.length}</div>
              </div>
              <div className="stat-box">
                <div className="stat-label">Page Total</div>
                <div className="stat-value">${totalValue.toFixed(2)}</div>
              </div>
            </div>
          </div>

          <div style={{ overflowX: "auto", marginTop: "12px" }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Order ID</th>
                  <th>Date</th>
                  <th>Customer</th>
                  <th style={{ textAlign: "right" }}>Total</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((row) => (
                  <tr key={row.order_id}>
                    <td className="tabular" style={{ fontFamily: "monospace", fontSize: "12.5px" }}>
                      {row.order_id}
                    </td>
                    <td className="tabular muted">{String(row.order_date).slice(0, 10)}</td>
                    <td style={{ fontWeight: 500 }}>{row.customer_name}</td>
                    <td className="tabular" style={{ textAlign: "right", fontWeight: 600 }}>
                      ${Number(row.order_total).toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<OrdersTableApp />);
