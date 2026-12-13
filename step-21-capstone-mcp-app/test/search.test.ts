import { describe, expect, it } from "vitest";
import { splitPassages, MATCH_THRESHOLD } from "../src/db/search";

describe("splitPassages", () => {
  it("keeps short text as a single passage", () => {
    expect(splitPassages("Net 30 payment terms.")).toEqual(["Net 30 payment terms."]);
  });

  it("returns nothing for empty text", () => {
    expect(splitPassages("   ")).toEqual([]);
  });

  it("splits long text into passages under the size cap", () => {
    const sentence = "The supplier delivers weekly to the main warehouse. ";
    const text = sentence.repeat(40); // ~2000 chars
    const passages = splitPassages(text);
    expect(passages.length).toBeGreaterThan(1);
    for (const p of passages) expect(p.length).toBeLessThanOrEqual(700);
    expect(passages.join(" ")).toContain("delivers weekly");
  });

  it("caps the number of passages", () => {
    const text = "word ".repeat(40_000); // would be far more than 50 chunks
    expect(splitPassages(text).length).toBeLessThanOrEqual(50);
  });
});

describe("match threshold", () => {
  it("is a cosine similarity the search can compare against", () => {
    expect(MATCH_THRESHOLD).toBeGreaterThan(0);
    expect(MATCH_THRESHOLD).toBeLessThan(1);
  });
});
