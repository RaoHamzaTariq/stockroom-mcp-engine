import { describe, expect, it } from "vitest";
import { parseStockCsv } from "../src/tools/import-tools";

describe("Stock-count CSV parsing", () => {
  it("parses valid rows with all four columns", () => {
    const rows = parseStockCsv(
      "sku,warehouse,change,reason\nSKU-1001,Main Warehouse,12,Delivery received\nSKU-1002,Main Warehouse,-3,Damaged in transit"
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      rowNo: 1,
      sku: "SKU-1001",
      warehouse: "Main Warehouse",
      change: "12",
      reason: "Delivery received",
    });
    expect(rows[1].change).toBe("-3");
    expect(rows[1].rawRow).toContain("Damaged in transit");
  });

  it("rejects a CSV missing a required header", () => {
    expect(() => parseStockCsv("sku,change\nSKU-1001,5")).toThrow(/header/i);
  });

  it("rejects a CSV with no data rows", () => {
    expect(() => parseStockCsv("sku,warehouse,change,reason")).toThrow(
      /header row and at least one data row/i
    );
  });

  it("rejects a CSV over the row limit", () => {
    const header = "sku,warehouse,change,reason";
    const row = "SKU-1,Main,1,test row";
    const csv = [header, ...Array.from({ length: 501 }, () => row)].join("\n");
    expect(() => parseStockCsv(csv)).toThrow(/500 rows/i);
  });
});
