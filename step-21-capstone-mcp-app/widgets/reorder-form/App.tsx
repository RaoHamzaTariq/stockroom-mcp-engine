import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { useApp } from "@modelcontextprotocol/ext-apps/react";
import "../shared/styles.css";

interface MovementInput {
  sku?: string;
  warehouse?: string;
  change?: number;
  reason?: string;
  idempotency_key?: string;
}

interface MovementResult {
  duplicate?: boolean;
  quantity?: number;
}

function newKey(): string {
  return `w-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function ReorderFormApp() {
  const [sku, setSku] = useState("");
  const [warehouse, setWarehouse] = useState("");
  const [change, setChange] = useState(1);
  const [reason, setReason] = useState("");
  const [key, setKey] = useState(newKey);
  const [status, setStatus] = useState<{ kind: "idle" | "busy" | "done" | "error"; message: string }>({
    kind: "idle",
    message: "",
  });
  const [touched, setTouched] = useState(false);

  const { app, error: appError } = useApp({
    appInfo: { name: "ReorderForm", version: "0.1.0" },
    capabilities: {},
    onAppCreated: (createdApp) => {
      // Claude proposes a movement; pre-fill the form with its arguments.
      createdApp.ontoolinput = (input: unknown) => {
        const args = (input ?? {}) as MovementInput;
        if (args.sku) setSku(args.sku);
        if (args.warehouse) setWarehouse(args.warehouse);
        if (typeof args.change === "number") setChange(args.change);
        if (args.reason) setReason(args.reason);
        if (args.idempotency_key) setKey(args.idempotency_key);
      };
      createdApp.ontoolresult = (result: { content?: Array<{ type: string; text?: string }> }) => {
        const text = result.content?.[0]?.text ?? "";
        let parsed: MovementResult | null = null;
        try {
          const json = JSON.parse(text.slice(text.indexOf("{"))) as MovementResult;
          if (typeof json.quantity === "number") parsed = json;
        } catch {
          /* text summary without JSON — fall through */
        }
        if (parsed) {
          setStatus({
            kind: parsed.duplicate ? "done" : "done",
            message: parsed.duplicate
              ? "Already recorded with that key — no change."
              : `Stock is now ${parsed.quantity}.`,
          });
          setKey(newKey()); // fresh key so the next movement is a new event
        } else if (text) {
          setStatus({ kind: "error", message: text.split("\n")[0] });
        }
      };
    },
  });

  useEffect(() => {
    if (status.kind === "done" || status.kind === "error") setTouched(true);
  }, [status]);

  const validation = (() => {
    if (!sku.trim()) return "SKU is required.";
    if (!warehouse.trim()) return "Warehouse is required.";
    if (change === 0) return "Change cannot be zero.";
    if (!reason.trim() || reason.trim().length < 3) return "Give a reason (at least 3 characters).";
    if (change < 0 && reason.toLowerCase().includes("delivery received")) {
      return "A negative change cannot be a received delivery — use a positive change.";
    }
    return null;
  })();

  const submit = async () => {
    setTouched(true);
    if (validation || status.kind === "busy" || !app) return;
    setStatus({ kind: "busy", message: "Recording..." });
    try {
      const result = await app.callServerTool({
        name: "record_stock_movement",
        arguments: {
          sku: sku.trim(),
          warehouse: warehouse.trim(),
          change,
          reason: reason.trim(),
          idempotency_key: key,
        },
      });
      const first = result?.content?.[0];
      const text = first?.type === "text" ? first.text : "";
      if (result?.isError) {
        setStatus({ kind: "error", message: text.split("\n")[0] });
      } else {
        const match = text.match(/"quantity":\s*(-?\d+)/);
        setStatus({
          kind: "done",
          message: match ? `Stock is now ${match[1]}.` : "Recorded.",
        });
        setKey(newKey());
      }
    } catch (err) {
      setStatus({
        kind: "error",
        message: err instanceof Error ? err.message : "Could not reach the server.",
      });
    }
  };

  if (appError) {
    return <div className="error-banner">Connection error: {appError.message}</div>;
  }

  return (
    <div className="card">
      <div className="header">
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <h2 className="title">Record Stock Movement</h2>
          <span className="badge">{change >= 0 ? "ADD" : "REMOVE"}</span>
        </div>
        <span className="muted" style={{ fontFamily: "ui-monospace, monospace", fontSize: "11px" }}>
          {key}
        </span>
      </div>

      <div style={{ padding: "16px", display: "flex", flexDirection: "column", gap: "12px" }}>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
          <label style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
            <span className="muted">SKU</span>
            <input className="input" value={sku} onChange={(e) => setSku(e.target.value)} placeholder="SKU-1001" />
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
            <span className="muted">Warehouse</span>
            <input
              className="input"
              value={warehouse}
              onChange={(e) => setWarehouse(e.target.value)}
              placeholder="Main Warehouse"
            />
          </label>
        </div>

        <label style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
          <span className="muted">Change (positive adds, negative removes)</span>
          <div style={{ display: "flex", gap: "6px", alignItems: "center" }}>
            <button className="btn" onClick={() => setChange((c) => c - 1)} aria-label="decrease">
              −
            </button>
            <input
              className="input tabular"
              type="number"
              value={change}
              onChange={(e) => setChange(Number(e.target.value))}
              style={{ textAlign: "center", flex: 1 }}
            />
            <button className="btn" onClick={() => setChange((c) => c + 1)} aria-label="increase">
              +
            </button>
            <button className="btn" onClick={() => setChange(1)}>
              +1
            </button>
            <button className="btn" onClick={() => setChange(-1)}>
              −1
            </button>
          </div>
        </label>

        <label style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
          <span className="muted">Reason</span>
          <input
            className="input"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Delivery received / Damaged in transit / Stocktake correction"
          />
        </label>

        {touched && validation && <div className="error-banner" style={{ margin: 0 }}>{validation}</div>}
        {status.kind === "error" && <div className="error-banner" style={{ margin: 0 }}>{status.message}</div>}
        {status.kind === "done" && <div className="success-banner" style={{ margin: 0 }}>{status.message}</div>}

        <div style={{ display: "flex", gap: "8px", justifyContent: "flex-end" }}>
          <button
            className="btn"
            onClick={() => {
              setSku("");
              setWarehouse("");
              setChange(1);
              setReason("");
              setKey(newKey());
              setStatus({ kind: "idle", message: "" });
              setTouched(false);
            }}
          >
            Reset
          </button>
          <button className="btn btn-primary" onClick={submit} disabled={status.kind === "busy"}>
            {status.kind === "busy" ? "Recording..." : "Record movement"}
          </button>
        </div>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<ReorderFormApp />);
