import { describe, expect, it } from "vitest";
import { projectWeight, rankBooks } from "./book-ranking";

describe("book recommendation workshop", () => {
  it("reproduces the worked comparison and resolves equal scores by letter", () => {
    expect(rankBooks(1).counts).toEqual({ A: 2, B: 1, C: 1 });
    expect(rankBooks(3).counts).toEqual({ A: 1, B: 3, C: 0 });
    expect(rankBooks(3).rows[0].order).toEqual([{ id: "B", score: 3 }, { id: "C", score: 3 }, { id: "A", score: 2 }]);
    expect(rankBooks(2).rows[0].order.map(book => book.id)).toEqual(["A", "B", "C"]);
  });
  it("keeps the denominator fixed for every permitted weight", () => {
    for (const w of [0, 2, 3, 4]) {
      expect(projectWeight("w"+w)).toBe(w);
      const counts = rankBooks(w).counts;
      expect(counts.A+counts.B+counts.C).toBe(4);
    }
    expect(projectWeight("w1")).toBeNull();
    expect(projectWeight("")).toBeNull();
  });
});

