import { describe, expect, it } from "vitest";
import { parseOrderCsv } from "../src/tools/import-tools";
import { importOrderId } from "../src/workers/queue-consumer";

describe("Step 12: Queues & CSV Import", () => {
  it("parses valid CSV rows with optional order_date", () => {
    const rows = parseOrderCsv(
      "customer_id,product_id,quantity,order_date\nCUST-01,PROD-01,2,2026-12-01\nCUST-02,PROD-02,5,"
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      rowNo: 1,
      customer_id: "CUST-01",
      product_id: "PROD-01",
      quantity: "2",
      order_date: "2026-12-01",
    });
    expect(rows[1].order_date).toBeUndefined();
  });

  it("rejects CSV missing required headers", () => {
    expect(() => parseOrderCsv("customer_id,quantity\nCUST-01,2")).toThrow(
      /header/i
    );
  });

  it("generates deterministic idempotent order IDs", () => {
    expect(importOrderId("IMP-123", 4)).toBe("IMP-123-R4");
  });
});
