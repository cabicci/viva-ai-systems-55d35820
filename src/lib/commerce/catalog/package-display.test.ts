// @vitest-environment node
import { randomUUID } from "node:crypto";
import { it, expect } from "vitest";
import { packagePrice, type PackageDraft } from "./package-editor";
import { visiblePackages, type PublishedOffers } from "./package-display";

const id = randomUUID();
const draft: PackageDraft = {
  name: "Essentials",
  description: "Practice",
  lines: ["technical", "ai"],
  courses: [],
  prices: [packagePrice("EGP", "month", "12.5"), packagePrice("USD", "year", "82")],
  rights: { videos: true, reviews: true, monthlyQuestions: 20 },
};
function view(changes: Partial<PublishedOffers> = {}, doc: PackageDraft = draft) {
  return visiblePackages(
    {
      rows: [{ packageId: id, revision: 3, draft: doc }],
      market: "EG",
      nowMs: 200,
      windows: null,
      courses: {},
      ...changes,
    },
    "en",
  );
}
it("shows each published market alone without inventing a missing term or free access", () => {
  const result = view()?.cards[0];
  expect(result?.terms).toEqual([{ term: "month", amount: expect.stringMatching(/EGP\s*12\.50/) }]);
  expect(result?.original).toBe(true);
  expect(result?.components.every((c) => c.throughMs === undefined)).toBe(true);
  expect(view({ market: "INTL" })?.cards[0].terms).toEqual([
    { term: "year", amount: expect.stringMatching(/USD\s*82$/) },
  ]);
  expect(view({ market: "INTL" }, { ...draft, prices: draft.prices.slice(0, 1) })?.cards).toEqual(
    [],
  );
});
it("keeps merged windows specific to each included component and never grants AI for free", () => {
  const windows = [
    { targets: ["kids"], startsAtMs: 100, endsAtMs: 300 },
    { targets: ["line:kids"], startsAtMs: 300, endsAtMs: 400 },
    { targets: ["platform"], startsAtMs: 0, endsAtMs: 200 },
  ];
  const child = view({ windows }, { ...draft, lines: ["kids"] })?.cards[0];
  expect(child?.audience).toBe("family");
  expect(child?.components.map((c) => c.throughMs)).toEqual([400]);
  const result = view({
    windows: windows.map((w) => ({
      ...w,
      targets: w.targets.map((t) => t.replace("kids", "technical")),
    })),
  })?.cards[0];
  expect(result?.partial).toBe(true);
  expect(result?.components.map((c) => c.throughMs)).toEqual([400, undefined]);
  const assistant = view(
    { windows: [{ targets: ["platform"], startsAtMs: 0, endsAtMs: 999 }] },
    {
      ...draft,
      lines: [],
      rights: { videos: false, reviews: false, monthlyQuestions: 3 },
      prices: draft.prices.slice(0, 1),
    },
  )?.cards[0];
  expect(assistant?.kind).toBe("assistant");
  expect(assistant?.audience).toBe("either");
  expect(assistant?.components).toEqual([]);
});
it("does not quote a missing translation, unlabelled course or malformed offer", () => {
  const missing = { cards: [], incomplete: true };
  expect(view({}, { ...draft, sourceLocale: "ar-EG" })).toEqual(missing);
  expect(view({}, { ...draft, lines: [], courses: ["curriculum:academic:AC-NEW"] })).toEqual(
    missing,
  );
  const row = { packageId: id, revision: 2, draft };
  expect(view({ rows: [row, row] })).toBeNull();
  expect(view({ rows: [{ ...row, amountMinor: 10 }] })).toBeNull();
  expect(view({ nowMs: NaN })).toBeNull();
});

it("hides unfulfillable combinations but keeps adult and child offers separate", () => {
  const mixed = { cards: [], incomplete: false };
  expect(view({}, { ...draft, lines: ["kids", "ai"] })).toEqual(mixed);
  expect(view({}, { ...draft, lines: ["academic"], courses: ["curriculum:kids:K1"] })).toEqual(
    mixed,
  );
  expect(view({}, { ...draft, lines: ["kids"], courses: ["technical:TEC"] })).toEqual(mixed);
  const course = "curriculum:kids:ONE";
  expect(view({}, { ...draft, lines: ["kids"], courses: [course] })).toBeNull();
  const individual = view(
    { courses: { [course]: { en: "Crafts" } } },
    {
      ...draft,
      lines: [],
      courses: [course],
      rights: { ...draft.rights, monthlyQuestions: 0 },
      prices: [packagePrice("EGP", "permanent", "60")],
    },
  );
  expect(individual?.cards[0]).toMatchObject({ audience: "child", kind: "course" });
  expect(
    view({}, { ...draft, lines: [], courses: ["kids:ONE", "curriculum:kids:TWO"] })?.incomplete,
  ).toBe(true);
});
