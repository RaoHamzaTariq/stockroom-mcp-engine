import React, { useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { useApp } from "@modelcontextprotocol/ext-apps/react";
import "../shared/styles.css";

interface StockRow {
  sku: string;
  name: string;
  unit: string;
  reorder_level: number;
  warehouse: string;
  quantity: number;
  low: boolean;
}

interface StockPayload {
  items: StockRow[];
  nextOffset: number | null;
}

type SortKey = "sku" | "name" | "warehouse" | "quantity";

function parsePayload(result: {
  structuredContent?: unknown;
  content?: Array<{ type: string; text?: string }>;
}): StockPayload | null {
  if (result.structuredContent && typeof result.structuredContent === "object") {
    const sc = result.structuredContent as Partial<StockPayload>;
    if (Array.isArray(sc.items)) return sc as StockPayload;
  }
  return null;
}

function StockTableApp() {
  const [data, setData] = useState<StockPayload | null>(null);
  const [query, setQuery] = useState("");
  const [lowOnly, setLowOnly] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>("sku");
  const [sortAsc, setSortAsc] = useState(true);

  const { error: appError } = useApp({
    appInfo: { name: "StockTable", version: "0.1.0" },
    capabilities: {},
    onAppCreated: (createdApp) => {
      createdApp.ontoolresult = (result) => {
        const parsed = parsePayload(result);
        if (parsed) setData(parsed);
      };
    },
  });

  const rows = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    const filtered = data.items.filter((r) => {
      if (lowOnly && !r.low) return false;
      if (!q) return true;
      return (
        r.sku.toLowerCase().includes(q) ||
        r.name.toLowerCase().includes(q) ||
        r.warehouse.toLowerCase().includes(q)
      );
    });
    const dir = sortAsc ? 1 : -1;
    return [...filtered].sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      if (typeof av === "number" && typeof bv === "number") return (av - bv) * dir;
      return String(av).localeCompare(String(bv)) * dir;
    });
  }, [data, query, lowOnly, sortKey, sortAsc]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortAsc(!sortAsc);
    else {
      setSortKey(key);
      setSortAsc(true);
    }
  };

  const arrow = (key: SortKey) => (sortKey === key ? (sortAsc ? " ▲" : " ▼") : "");

  if (appError) {
    return <div className="error-banner">Connection error: {appError.message}</div>;
  }

  if (!data) {
    return (
      <div className="card">
        <div className="header">
          <h2 className="title">Stock</h2>
          <span className="muted">Loading stock...</span>
        </div>
      </div>
    );
  }

  const lowCount = data.items.filter((r) => r.low).length;

  return (
    <div className="card">
      <div className="header">
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <h2 className="title">Stock</h2>
          {lowCount > 0 && <span className="badge badge-warning">{lowCount} low</span>}
        </div>
        <span className="muted tabular">{data.items.length} rows</span>
      </div>

      <div style={{ display: "flex", gap: "8px", padding: "10px 16px", borderBottom: "1px solid var(--border)" }}>
        <input
          className="input"
          placeholder="Filter by SKU, name or warehouse..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          style={{ flex: 1 }}
        />
        <button
          className={`btn ${lowOnly ? "btn-primary" : ""}`}
          onClick={() => setLowOnly(!lowOnly)}
          title="Show only rows at or below their reorder level"
        >
          Low stock only
        </button>
      </div>

      {rows.length === 0 ? (
        <div style={{ padding: "24px 16px", textAlign: "center" }} className="muted">
          No stock rows match this filter.
        </div>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table className="data-table">
            <thead>
              <tr>
                <th style={{ cursor: "pointer" }} onClick={() => toggleSort("sku")}>
                  SKU{arrow("sku")}
                </th>
                <th style={{ cursor: "pointer" }} onClick={() => toggleSort("name")}>
                  Product{arrow("name")}
                </th>
                <th style={{ cursor: "pointer" }} onClick={() => toggleSort("warehouse")}>
                  Warehouse{arrow("warehouse")}
                </th>
                <th style={{ cursor: "pointer", textAlign: "right" }} onClick={() => toggleSort("quantity")}>
                  Qty{arrow("quantity")}
                </th>
                <th style={{ textAlign: "right" }}>Reorder at</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.sku}-${r.warehouse}`}>
                  <td style={{ fontFamily: "ui-monospace, monospace", fontSize: "12.5px" }}>{r.sku}</td>
                  <td>
                    {r.name}{" "}
                    {r.low && (
                      <span className="badge badge-warning" style={{ marginLeft: "6px" }}>
                        low
                      </span>
                    )}
                  </td>
                  <td className="muted">{r.warehouse}</td>
                  <td
                    className="tabular"
                    style={{ textAlign: "right", fontWeight: r.low ? 700 : 500, color: r.low ? "var(--warning)" : undefined }}
                  >
                    {r.quantity} {r.unit}
                  </td>
                  <td className="tabular muted" style={{ textAlign: "right" }}>
                    {r.reorder_level}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div style={{ padding: "8px 16px", borderTop: "1px solid var(--border)", display: "flex", justifyContent: "space-between" }}>
        <span className="muted">Click a column header to sort</span>
        {data.nextOffset !== null && (
          <span className="muted">More rows available — ask Claude for the next page</span>
        )}
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<StockTableApp />);
