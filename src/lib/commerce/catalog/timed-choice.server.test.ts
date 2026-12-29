import { describe, expect, it } from "vitest";
import { resolveTimedChoice, type TimedAllowed } from "./timed-choice.server";

// Invented rows only; no real track, wallet, learner or reference.
const allowed: TimedAllowed[] = [
  { view: "tracks", period: "month", id: "t-a", itemRef: "item-a-m", learnerRef: "learner-self" },
  { view: "tracks", period: "year", id: "t-a", itemRef: "item-a-y", learnerRef: "learner-self" },
  { view: "tracks", period: "month", id: "t-b", itemRef: "item-b-m", learnerRef: "learner-self" },
  {
    view: "tracks",
    period: "month",
    id: "t-kids",
    beneficiaryId: "kid-1",
    itemRef: "item-k-m",
    learnerRef: "learner-1",
  },
  {
    view: "tracks",
    period: "month",
    id: "t-kids",
    beneficiaryId: "kid-2",
    itemRef: "item-k-m",
    learnerRef: "learner-2",
  },
  {
    view: "assistant",
    optionId: "o-1",
    walletId: "w-1",
    itemRef: "item-o-1",
    learnerRef: "learner-self",
  },
  {
    view: "assistant",
    optionId: "o-1",
    walletId: "w-2",
    itemRef: "item-o-1",
    learnerRef: "learner-1",
  },
];
const tracks = (list: unknown, period: unknown = "month") => ({
  view: "tracks",
  period,
  tracks: list,
});

describe("resolveTimedChoice", () => {
  it("names the server's references for the buyer's own track", () => {
    expect(resolveTimedChoice(allowed, tracks([{ id: "t-a" }]))).toEqual([
      { itemId: "item-a-m", beneficiaryId: "learner-self" },
    ]);
  });

  it("follows the period chosen", () => {
    expect(resolveTimedChoice(allowed, tracks([{ id: "t-a" }], "year"))).toEqual([
      { itemId: "item-a-y", beneficiaryId: "learner-self" },
    ]);
  });

  it("takes one track for two different siblings", () => {
    const choice = tracks([
      { id: "t-kids", beneficiaryId: "kid-2" },
      { id: "t-kids", beneficiaryId: "kid-1" },
    ]);
    expect(resolveTimedChoice(allowed, choice)).toEqual([
      { itemId: "item-k-m", beneficiaryId: "learner-2" },
      { itemId: "item-k-m", beneficiaryId: "learner-1" },
    ]);
  });

  it("keeps the order of the choice, not of the allowed list", () => {
    const choice = tracks([{ id: "t-kids", beneficiaryId: "kid-1" }, { id: "t-b" }, { id: "t-a" }]);
    expect(resolveTimedChoice(allowed, choice)).toEqual([
      { itemId: "item-k-m", beneficiaryId: "learner-1" },
      { itemId: "item-b-m", beneficiaryId: "learner-self" },
      { itemId: "item-a-m", beneficiaryId: "learner-self" },
    ]);
  });

  it("names one assistant option with its wallet", () => {
    const choice = { view: "assistant", optionId: "o-1", walletId: "w-2" };
    expect(resolveTimedChoice(allowed, choice)).toEqual([
      { itemId: "item-o-1", beneficiaryId: "learner-1" },
    ]);
  });

  it("gives only the two fields, and nothing the browser sent", () => {
    const result = resolveTimedChoice(allowed, tracks([{ id: "t-kids", beneficiaryId: "kid-1" }]));
    expect(Object.keys(result![0])).toEqual(["itemId", "beneficiaryId"]);
    expect(JSON.stringify(result)).not.toMatch(/kid-1|t-kids/);
  });

  it("takes a beneficiary that is present but undefined as left out", () => {
    expect(resolveTimedChoice(allowed, tracks([{ id: "t-a", beneficiaryId: undefined }]))).toEqual([
      { itemId: "item-a-m", beneficiaryId: "learner-self" },
    ]);
  });

  it("leaves the allowed list and the choice as they were", () => {
    const choice = tracks([{ id: "t-a" }]);
    const before = JSON.stringify([allowed, choice]);
    resolveTimedChoice(allowed, choice);
    expect(JSON.stringify([allowed, choice])).toBe(before);
  });

  it.each<[string, unknown]>([
    ["a track that is not allowed", tracks([{ id: "t-x" }])],
    ["a track in a period it is not allowed in", tracks([{ id: "t-b" }], "year")],
    ["a kids track without a child", tracks([{ id: "t-kids" }])],
    ["the buyer's own track for a child", tracks([{ id: "t-a", beneficiaryId: "kid-1" }])],
    ["a child that is not listed", tracks([{ id: "t-kids", beneficiaryId: "kid-9" }])],
    ["the server's own references used as ids", tracks([{ id: "item-a-m" }])],
    ["a learner reference used as a child", tracks([{ id: "t-kids", beneficiaryId: "learner-1" }])],
    ["a sound track beside a foreign one", tracks([{ id: "t-a" }, { id: "t-x" }])],
    ["the same track twice", tracks([{ id: "t-a" }, { id: "t-a" }])],
    [
      "the same child twice",
      tracks([
        { id: "t-kids", beneficiaryId: "kid-1" },
        { id: "t-kids", beneficiaryId: "kid-1" },
      ]),
    ],
    ["no tracks", tracks([])],
    ["tracks that are no list", tracks({ 0: { id: "t-a" }, length: 1 })],
    ["a track that is only its id", tracks(["t-a"])],
    ["a track without an id", tracks([{}])],
    ["an empty id", tracks([{ id: "" }])],
    ["an id that is no text", tracks([{ id: 7 }])],
    ["an empty child", tracks([{ id: "t-a", beneficiaryId: "" }])],
    ["a child that is null", tracks([{ id: "t-a", beneficiaryId: null }])],
    ["an extra field on a track", tracks([{ id: "t-a", itemRef: "item-b-m" }])],
    ["a price on a track", tracks([{ id: "t-a", amountMinor: 1 }])],
    ["an unknown period", tracks([{ id: "t-a" }], "week")],
    ["a permanent period", tracks([{ id: "t-a" }], "permanent")],
    ["no period", { view: "tracks", tracks: [{ id: "t-a" }] }],
    ["an extra field on the choice", { ...tracks([{ id: "t-a" }]), coupon: "x" }],
    [
      "tracks mixed with an assistant",
      { ...tracks([{ id: "t-a" }]), optionId: "o-1", walletId: "w-1" },
    ],
    ["courses", { view: "courses", courseIds: ["c-1"] }],
    ["an unknown view", { view: "gift", optionId: "o-1", walletId: "w-1" }],
    ["no view", { period: "month", tracks: [{ id: "t-a" }] }],
    [
      "an assistant option that is not allowed",
      { view: "assistant", optionId: "o-9", walletId: "w-1" },
    ],
    ["a wallet that is not allowed", { view: "assistant", optionId: "o-1", walletId: "w-9" }],
    ["an assistant without a wallet", { view: "assistant", optionId: "o-1" }],
    ["an assistant with an empty option", { view: "assistant", optionId: "", walletId: "w-1" }],
    [
      "an assistant with a period",
      { view: "assistant", optionId: "o-1", walletId: "w-1", period: "month" },
    ],
    [
      "an assistant with tracks",
      { view: "assistant", optionId: "o-1", walletId: "w-1", tracks: [] },
    ],
    [
      "an assistant with an extra field",
      { view: "assistant", optionId: "o-1", walletId: "w-1", n: 2 },
    ],
    ["a list of options", { view: "assistant", optionId: ["o-1"], walletId: "w-1" }],
    ["nothing", undefined],
    ["null", null],
    ["a text", "tracks"],
    ["a list", [{ view: "assistant", optionId: "o-1", walletId: "w-1" }]],
    [
      "an object of another kind",
      new (class Choice {
        view = "assistant";
        optionId = "o-1";
        walletId = "w-1";
      })(),
    ],
    [
      "a field hidden behind a symbol",
      { view: "assistant", optionId: "o-1", walletId: "w-1", [Symbol("x")]: 1 },
    ],
  ])("is null for %s", (_, choice) => {
    expect(resolveTimedChoice(allowed, choice)).toBeNull();
  });

  it("is null when two chosen rows end at the same item for the same learner", () => {
    const twoNames: TimedAllowed[] = [
      { view: "tracks", period: "month", id: "t-a", itemRef: "item-a-m", learnerRef: "learner-1" },
      {
        view: "tracks",
        period: "month",
        id: "t-alias",
        itemRef: "item-a-m",
        learnerRef: "learner-1",
      },
    ];
    expect(resolveTimedChoice(twoNames, tracks([{ id: "t-a" }, { id: "t-alias" }]))).toBeNull();
    // Either one alone is still a single full match.
    expect(resolveTimedChoice(twoNames, tracks([{ id: "t-alias" }]))).toEqual([
      { itemId: "item-a-m", beneficiaryId: "learner-1" },
    ]);
  });

  it("is null when the allowed list holds the chosen row twice", () => {
    const twice = [...allowed, { ...allowed[0], itemRef: "item-other" }];
    expect(resolveTimedChoice(twice, tracks([{ id: "t-a" }]))).toBeNull();
    const twiceAssistant = [...allowed, { ...allowed[5] }];
    const choice = { view: "assistant", optionId: "o-1", walletId: "w-1" };
    expect(resolveTimedChoice(twiceAssistant, choice)).toBeNull();
  });

  it("does not let a key be forged out of pieces of another", () => {
    const tricky: TimedAllowed[] = [
      { view: "tracks", period: "month", id: 't","x', itemRef: "item-1", learnerRef: "learner-1" },
      {
        view: "assistant",
        optionId: "month",
        walletId: "t-a",
        itemRef: "item-2",
        learnerRef: "learner-1",
      },
    ];
    expect(resolveTimedChoice(tricky, tracks([{ id: "t", beneficiaryId: "x" }]))).toBeNull();
    expect(resolveTimedChoice(tricky, tracks([{ id: "t-a" }]))).toBeNull();
  });

  it.each<[string, unknown]>([
    ["no list", undefined],
    ["an empty list", []],
    ["a list that is an object", { 0: allowed[0], length: 1 }],
    [
      "a row without an item reference",
      [{ view: "tracks", period: "month", id: "t-a", learnerRef: "learner-self" }],
    ],
    [
      "a row without a learner reference",
      [{ view: "tracks", period: "month", id: "t-a", itemRef: "item-a-m" }],
    ],
    ["a row with an empty reference", [{ ...allowed[0], itemRef: "" }]],
    [
      "a row of an unknown view",
      [allowed[0], { view: "courses", id: "c", itemRef: "i", learnerRef: "l" }],
    ],
    ["a track row with an unknown period", [{ ...allowed[0], period: "permanent" }]],
    ["a track row with an empty child", [{ ...allowed[0], beneficiaryId: "" }]],
    ["a track row with a wallet", [{ ...allowed[0], walletId: "w-1" }]],
    ["an assistant row with a period", [allowed[0], { ...allowed[5], period: "month" }]],
    ["a row with an unknown field", [{ ...allowed[0], amountMinor: 1 }]],
    ["a row that is null", [allowed[0], null]],
  ])("is null, even for a sound choice, when the allowed list is %s", (_, list) => {
    expect(resolveTimedChoice(list, tracks([{ id: "t-a" }]))).toBeNull();
  });

  it("is null, without throwing, for a value that throws when read", () => {
    const throwing = new Proxy(
      {},
      {
        ownKeys: () => {
          throw new Error("no");
        },
      },
    );
    expect(resolveTimedChoice(allowed, throwing)).toBeNull();
    expect(resolveTimedChoice(allowed, tracks([throwing]))).toBeNull();
    const getter = Object.defineProperty({ view: "assistant", walletId: "w-1" }, "optionId", {
      enumerable: true,
      get: () => {
        throw new Error("no");
      },
    });
    expect(resolveTimedChoice(allowed, getter)).toBeNull();
  });

  it("is null for fields that come only from the prototype of all objects", () => {
    const choice = JSON.parse(
      '{"view":"assistant","optionId":"o-1","walletId":"w-1","__proto__":{"x":1}}',
    );
    expect(resolveTimedChoice(allowed, choice)).toBeNull();
    expect(
      resolveTimedChoice(allowed, {
        view: "assistant",
        optionId: "toString",
        walletId: "constructor",
      }),
    ).toBeNull();
  });
});
