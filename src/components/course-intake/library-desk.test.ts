import { describe, it, expect } from "vitest";
import { draft, initialCards, retrieve, revise } from "./library-desk";
import words from "./library-desk-words.json";
describe("library catalogue evidence", () => {
  it("retrieves the requested field from active matching cards only", () => {
    const r = retrieve(initialCards, "tide", "shelf");
    expect(r.lines).toEqual([{ id: "C17", revision: 1, value: "N3" }]);
    expect(draft(r, words.en)).toContain("N3 [C17 v1]");
  });
  it("retains the empty source field and abstains in each locale", () => {
    const r = retrieve(initialCards, "tide", "illustrator");
    expect(r.status).toBe("missing");
    for (const w of Object.values(words)) expect(draft(r, w)).toBe(w.missing + " [C17 v1]");
  });
  it("reports conflicting cards in either order and preserves previous evidence", () => {
    const cards = revise(
      initialCards,
      initialCards.map((c) => ({ ...c, active: true })),
    );
    const conflict = retrieve(cards, "tide", "shelf");
    expect(conflict.status).toBe("conflict");
    expect(conflict.lines.map((l) => l.value)).toEqual(["N3", "N5"]);
    expect(retrieve([...cards].reverse(), "tide", "shelf").status).toBe("conflict");
    const updated = revise(
      cards,
      cards.map((c) =>
        c.id === "C17" ? { ...c, shelf: "N7" } : c.id === "C28" ? { ...c, active: false } : c,
      ),
    );
    expect(draft(retrieve(updated, "tide", "shelf"), words.en)).toContain("N7 [C17 v2]");
    expect(conflict.lines[0]).toEqual({ id: "C17", revision: 1, value: "N3" });
  });
  it("preserves revisions on unchanged edits and excludes empty values from supporting references", () => {
    expect(revise(initialCards, initialCards)).toEqual(initialCards);
    const r = retrieve(
      initialCards.map((c) => (c.id === "C28" ? { ...c, active: true, shelf: "" } : c)),
      "tide",
      "shelf",
    );
    expect(draft(r, words.en)).toBe(words.en.says + " N3 [C17 v1]");
  });
});
