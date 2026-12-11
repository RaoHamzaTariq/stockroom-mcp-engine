import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { useApp } from "@modelcontextprotocol/ext-apps/react";
import "../shared/styles.css";

interface LineItem {
  product_id: string;
  quantity: number;
}

interface CreatedOrder {
  orderId: string;
  customer_id: string;
  order_date: string;
  total: number;
}

function OrderFormApp() {
  const [customerId, setCustomerId] = useState("");
  const [orderDate, setOrderDate] = useState(new Date().toISOString().slice(0, 10));
  const [items, setItems] = useState<LineItem[]>([{ product_id: "", quantity: 1 }]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedOrder | null>(null);

  const { app, error: appError } = useApp({
    appInfo: { name: "OrderForm", version: "0.2.0" },
    capabilities: {},
    onAppCreated: (createdApp) => {
      createdApp.ontoolresult = (result) => {
        const sc = result.structuredContent as Partial<CreatedOrder> | undefined;
        if (sc?.orderId) setCreated(sc as CreatedOrder);
      };
    },
  });

  function updateItem(index: number, patch: Partial<LineItem>) {
    setItems((prev) => prev.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  }

  function addItem() {
    setItems((prev) => [...prev, { product_id: "", quantity: 1 }]);
  }

  function removeItem(index: number) {
    setItems((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== index) : prev));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!app || submitting) return;

    const validItems = items.filter((i) => i.product_id.trim() !== "" && i.quantity > 0);
    if (!customerId.trim() || validItems.length === 0) {
      setError("Please enter a customer ID and at least one product.");
      return;
    }

    setSubmitting(true);
    setError(null);
    setCreated(null);

    try {
      const result = await app.callServerTool({
        name: "create_order",
        arguments: {
          customer_id: customerId.trim(),
          order_date: orderDate || undefined,
          items: validItems.map((i) => ({
            product_id: i.product_id.trim(),
            quantity: Number(i.quantity),
          })),
        },
      });

      if (result.isError) {
        const msg = result.content?.find((c) => c.type === "text")?.text ?? "Order creation failed.";
        setError(msg);
      } else {
        const sc = result.structuredContent as Partial<CreatedOrder> | undefined;
        if (sc?.orderId) {
          setCreated(sc as CreatedOrder);
        } else {
          const text = result.content?.find((c) => c.type === "text")?.text;
          if (text) {
            try {
              setCreated(JSON.parse(text) as CreatedOrder);
            } catch {
              setError("Order created, but response could not be parsed.");
            }
          }
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit order.");
    } finally {
      setSubmitting(false);
    }
  }

  if (appError) {
    return <div className="error-banner">Connection error: {appError.message}</div>;
  }

  return (
    <div className="card">
      <div className="header">
        <h2 className="title">Create Order</h2>
        <span className="badge">Stockroom</span>
      </div>

      {error && <div className="error-banner">{error}</div>}
      {created && (
        <div className="success-banner">
          Order <strong className="tabular">{created.orderId}</strong> created for{" "}
          {created.customer_id} — Total: <strong className="tabular">${Number(created.total).toFixed(2)}</strong>
        </div>
      )}

      <form onSubmit={handleSubmit} style={{ padding: "16px", display: "flex", flexDirection: "column", gap: "14px" }}>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
          <label style={{ display: "flex", flexDirection: "column", gap: "5px", fontSize: "12px", fontWeight: 500 }}>
            <span>Customer ID</span>
            <input
              type="text"
              className="input"
              value={customerId}
              onChange={(e) => setCustomerId(e.target.value)}
              placeholder="e.g. CUST-01"
              required
            />
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: "5px", fontSize: "12px", fontWeight: 500 }}>
            <span>Order Date</span>
            <input
              type="date"
              className="input tabular"
              value={orderDate}
              onChange={(e) => setOrderDate(e.target.value)}
            />
          </label>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ fontSize: "12px", fontWeight: 600 }}>Line Items</span>
            <button type="button" className="btn" onClick={addItem}>
              + Add item
            </button>
          </div>

          {items.map((item, idx) => (
            <div key={idx} style={{ display: "flex", gap: "8px", alignItems: "center" }}>
              <input
                type="text"
                className="input"
                value={item.product_id}
                onChange={(e) => updateItem(idx, { product_id: e.target.value })}
                placeholder="Product ID (e.g. PROD-01)"
                aria-label={`Product ID for item ${idx + 1}`}
                required
                style={{ flex: 2 }}
              />
              <input
                type="number"
                className="input tabular"
                min={1}
                value={item.quantity}
                onChange={(e) => updateItem(idx, { quantity: Math.max(1, Number(e.target.value)) })}
                aria-label={`Quantity for item ${idx + 1}`}
                required
                style={{ width: "84px" }}
              />
              {items.length > 1 && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => removeItem(idx)}
                  aria-label={`Remove item ${idx + 1}`}
                >
                  ×
                </button>
              )}
            </div>
          ))}
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <button type="submit" className="btn btn-primary" disabled={submitting}>
            {submitting ? "Submitting..." : "Create Order"}
          </button>
        </div>
      </form>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<OrderFormApp />);
