import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { webcrypto } from "node:crypto";
import { offerCopy, offerError } from "./offer-copy";
const state = vi.hoisted(() => ({
  rpc: vi.fn(),
  receipt: vi.fn(),
  upload: vi.fn(),
  remove: vi.fn(),
  mail: vi.fn(),
  rows: [] as Record<string, unknown>[],
  error: null as unknown,
  filters: [] as unknown[],
  enabled: true,
  mode: "live",
  key: "rk_live_fixture",
  flag: "true",
  gateFailure: false,
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate = (value: unknown) => value;
    const chain = {
      middleware: () => chain,
      validator: (fn: typeof validate) => {
        validate = fn;
        return chain;
      },
      handler: (fn: (input: any) => unknown) => (input: any) =>
        fn({ data: validate(input.data), context: input.context }),
    };
    return chain;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({
  requireSupabaseAuth: { synthetic: true },
}));
vi.mock("@/lib/billing/live/runtime.server", () => ({
  liveRuntime: () => ({
    getEnv: (key: string) =>
      key === "STRIPE_BILLING_MODE"
        ? state.mode
        : key === "STRIPE_LIVE_SECRET_KEY"
          ? state.key
          : state.flag,
    databaseLiveEnabled: async () => {
      if (state.gateFailure) throw new Error("Synthetic gate failure");
      return state.enabled;
    },
  }),
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    rpc: state.receipt,
    storage: { from: () => ({ upload: state.upload, remove: state.remove }) },
    from: (table: string) => {
      expect(table).toBe("stripe_live_offer_mappings");
      let selected = state.rows;
      const chain = {
        select: (_columns: string) => chain,
        eq: (key: string, value: unknown) => {
          state.filters.push([key, value]);
          selected = selected.filter((row) => row[key] === value);
          return chain;
        },
        in: (key: string, values: unknown[]) => {
          state.filters.push([key, values]);
          selected = selected.filter((row) => values.includes(row[key]));
          return chain;
        },
        order: () => chain,
        limit: async (count: number) => ({ data: selected.slice(0, count), error: state.error }),
      };
      return chain;
    },
  },
}));
vi.mock("@/lib/mail-dispatch.server", () => ({ dispatchImmediateMail: state.mail }));
import { commerceCommand, uploadCommerceReceipt } from "./commerce.functions";
const quote = {
  original_minor: 19900,
  final_minor: 15920,
  currency: "EGP",
  offer_id: "synthetic-offer",
  offer_kind: "percent",
  phone_required: true,
};
function mapping(duration = "repeating", months: unknown = 3) {
  return {
    id: "synthetic-mapping",
    offer_id: "synthetic-offer",
    enabled: true,
    package: "kids",
    market_code: "EG",
    currency: "EGP",
    billing_interval: "month",
    duration,
    duration_in_months: months,
  };
}
const selection = { package: "kids", market: "EG", billing_interval: "month", code: "SYNTHETIC" };
function run(data: Record<string, unknown> = selection, action = "quote") {
  return (commerceCommand as any)({
    data: { action, data },
    context: { userId: "synthetic-verified-user", supabase: { rpc: state.rpc } },
  });
}
beforeEach(() => {
  vi.stubGlobal("crypto", webcrypto);
  state.receipt.mockReset().mockResolvedValue({ data: { id: "stored" }, error: null });
  state.upload.mockReset().mockResolvedValue({ error: null });
  state.remove.mockReset().mockResolvedValue({ error: null });
  state.mail.mockReset().mockResolvedValue({ accepted: 1 });
  state.rpc.mockReset().mockResolvedValue({ data: { ...quote }, error: null });
  state.rows = [mapping()];
  state.error = null;
  state.enabled = true;
  state.mode = "live";
  state.key = "rk_live_fixture";
  state.flag = "true";
  state.filters = [];
  state.gateFailure = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("NETWORK_FORBIDDEN");
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());
it.each(["once", "repeating", "forever"])(
  "advertises the approved enabled %s subscription mapping without altering quote amounts",
  async (duration) => {
    state.rows = [mapping(duration, duration === "repeating" ? 3 : null)];
    expect(await run()).toEqual({ ...quote, live_stripe_available: true });
    expect(state.rpc).toHaveBeenCalledWith("commerce_command", {
      p_action: "quote",
      p_data: selection,
    });
  },
);
it.each([1, 1200])("accepts the approved repeating month boundary %s", async (months) => {
  state.rows = [mapping("repeating", months)];
  expect((await run()).live_stripe_available).toBe(true);
});
it.each([null, undefined, 0, -1, 1201, 1.5, "3", NaN])(
  "does not advertise invalid repeating months %s",
  async (months) => {
    state.rows = [{ ...mapping("repeating", months), duration_in_months: months }];
    expect((await run()).live_stripe_available).toBe(false);
  },
);
it.each(["once", "forever"])("refuses %s metadata that carries month counts", async (duration) => {
  state.rows = [mapping(duration, 3)];
  expect((await run()).live_stripe_available).toBe(false);
});
it.each(["month", "year"])(
  "permits an exactly matched USD %s subscription mapping",
  async (interval) => {
    state.rpc.mockResolvedValue({ data: { ...quote, currency: "USD" }, error: null });
    state.rows = [
      { ...mapping(), market_code: "INTL", currency: "USD", billing_interval: interval },
    ];
    expect(
      (await run({ ...selection, market: "INTL", billing_interval: interval }))
        .live_stripe_available,
    ).toBe(true);
    expect(state.filters).toContainEqual(["currency", "USD"]);
  },
);
it.each(["package", "market_code", "currency", "billing_interval", "offer_id", "enabled"])(
  "refuses a mismatched mapping %s",
  async (field) => {
    state.rows = [{ ...mapping("once", null), [field]: field === "enabled" ? false : "different" }];
    expect((await run()).live_stripe_available).toBe(false);
  },
);
it.each([
  { final_minor: 0 },
  { final_minor: -1 },
  { final_minor: 1.5 },
  { final_minor: "15920" },
  { final_minor: 19901 },
  { final_minor: Number.MAX_SAFE_INTEGER + 1 },
  { original_minor: undefined },
  { original_minor: 0, final_minor: 0, offer_kind: "complimentary" },
  { original_minor: 19900.5 },
  { original_minor: Number.MAX_SAFE_INTEGER + 1 },
  { offer_kind: "complimentary" },
  { currency: "USD" },
])("does not advertise collection or query a mapping for an invalid quote %j", async (change) => {
  const input = { ...quote, ...change };
  state.rpc.mockResolvedValue({ data: input, error: null });
  expect(await run()).toEqual({ ...input, live_stripe_available: false });
  expect(state.filters).toEqual([]);
});

it("accepts an authorized zero only for a subscription, never a topup", async () => {
  const free = { ...quote, final_minor: 0, offer_kind: "complimentary" };
  state.rpc.mockResolvedValue({ data: free, error: null });
  expect(await run()).toEqual(free);
  const topup = { kind: "question_topup", wallet_scope: "account", code: "SYNTHETIC" };
  expect(await run(topup, "one_time_quote")).toEqual({ ...free, live_stripe_available: false });
  expect(state.filters).toEqual([]);
});

it("refuses a mismatched quote currency before advertising a rail", async () => {
  state.rpc.mockResolvedValue({ data: { ...quote, currency: "USD" }, error: null });
  expect((await run()).live_stripe_available).toBe(false);
});
it.each(["repeating", "forever"])(
  "does not offer Stripe for an established manual %s renewal",
  async (duration) => {
    state.rows = [mapping(duration, duration === "repeating" ? 3 : null)];
    state.rpc.mockResolvedValue({ data: { ...quote, term_renewal: true }, error: null });
    expect(await run({ ...selection, renewal: true })).toEqual({
      ...quote,
      term_renewal: true,
      live_stripe_available: false,
    });
    expect(state.filters).toEqual([]);
  },
);
it.each(["environment", "flag", "database"])("keeps the existing %s live gate", async (gate) => {
  if (gate === "environment") state.mode = "test";
  if (gate === "flag") state.flag = "false";
  if (gate === "database") state.enabled = false;
  expect((await run()).live_stripe_available).toBe(false);
});
it("does not turn the Academic assistant selector into a mapped rail", async () => {
  state.rows = [{ ...mapping(), package: "academic" }];
  expect(
    (await run({ ...selection, package: "academic", academicAssistant: true }))
      .live_stripe_available,
  ).toBe(false);
});
it("preserves the existing manual quote if the Live gate cannot be read", async () => {
  state.gateFailure = true;
  expect(await run()).toEqual({ ...quote, live_stripe_available: false });
  expect(state.filters).toEqual([]);
});
it("does not convert a failed mapping read into availability", async () => {
  state.error = { message: "synthetic unavailable" };
  expect((await run()).live_stripe_available).toBe(false);
});
it("reports availability for the server-selected automatic Kids discount without a mapping read", async () => {
  const automatic = {
    original_minor: 19900,
    final_minor: 17910,
    currency: "EGP",
    automatic_discount: true,
    phone_required: false,
  };
  state.rpc.mockResolvedValue({ data: automatic, error: null });
  expect(await run()).toEqual({ ...automatic, live_stripe_available: true });
  expect(state.filters).toEqual([]);
  state.mode = "test";
  expect(await run()).toEqual({ ...automatic, live_stripe_available: false });
  expect(await run({ ...selection, code: "" })).toEqual(automatic);
});
it.each(["COMMERCE_OFFER_LIMIT", "COMMERCE_OFFER_INELIGIBLE", "COMMERCE_OFFER_ALREADY_USED"])(
  "preserves authoritative refusal %s without checking a provider mapping",
  async (error) => {
    state.rpc.mockResolvedValue({ data: null, error: { message: error } });
    await expect(run()).rejects.toThrow(error);
    expect(state.filters).toEqual([]);
  },
);
it("decorates an explicitly scoped EGP one-time topup mapping", async () => {
  state.rows = [
    { ...mapping("once", null), package: "question_topup", billing_interval: "one_time" },
  ];
  expect(
    (
      await run(
        { kind: "question_topup", wallet_scope: "account", code: "SYNTHETIC" },
        "one_time_quote",
      )
    ).live_stripe_available,
  ).toBe(true);
});
it.each(["repeating", "forever", "subscription", "USD"])(
  "does not advertise an incompatible topup %s mapping",
  async (invalid) => {
    const row = {
      ...mapping("once", null),
      package: "question_topup",
      billing_interval: "one_time",
    };
    if (invalid === "subscription") row.package = "kids";
    else if (invalid === "USD") row.currency = "USD";
    else {
      row.duration = invalid;
      row.duration_in_months = invalid === "repeating" ? 3 : null;
    }
    state.rows = [row];
    expect(
      (
        await run(
          { kind: "question_topup", wallet_scope: "family", code: "SYNTHETIC" },
          "one_time_quote",
        )
      ).live_stripe_available,
    ).toBe(false);
  },
);
it("leaves the lifetime no-coupon quote unchanged", async () => {
  const lifetime = {
    original_minor: 7500,
    final_minor: 7500,
    currency: "EGP",
    kind: "lifetime_course",
  };
  state.rpc.mockResolvedValue({ data: lifetime, error: null });
  expect(
    await run(
      { kind: "lifetime_course", wallet_scope: "account", area: "ai", course: "ai" },
      "one_time_quote",
    ),
  ).toEqual(lifetime);
});

it.each(["invitation", "accept"])(
  "rejects a stale account for %s before reading or mutating the invitation",
  async (action) => {
    const request = {
      action,
      expectedAccountId: "11111111-1111-4111-8111-111111111111",
      data: { id: "22222222-2222-4222-8222-222222222222" },
    };
    const invoke = commerceCommand as unknown as (input: {
      data: typeof request;
      context: { userId: string; supabase: { rpc: typeof state.rpc } };
    }) => Promise<unknown>;
    const supabase = { rpc: state.rpc };
    await expect(
      invoke({ data: request, context: { userId: request.data.id, supabase } }),
    ).rejects.toThrow("ACCOUNT_CHANGED");
    expect(state.rpc).not.toHaveBeenCalled();
    await invoke({ data: request, context: { userId: request.expectedAccountId, supabase } });
    expect(state.rpc).toHaveBeenCalledExactlyOnceWith("commerce_command", {
      p_action: action,
      p_data: request.data,
    });
  },
);

it("does not advertise a new card purchase when the credential is not live", async () => {
  state.key = "sk_test_fixture";
  expect((await run()).live_stripe_available).toBe(false);
});

const known = {
  COMMERCE_PHONE_REQUIRED: "phoneError",
  COMMERCE_OFFER_ALREADY_USED: "usedError",
  COMMERCE_OFFER_LIMIT: "usedError",
  COMMERCE_PRICE_CHANGED: "priceChanged",
  COMMERCE_METHOD_UNAVAILABLE: "methodError",
  COMMERCE_RETRY_CONFLICT: "retryError",
  COMMERCE_OFFER_INELIGIBLE: "invalidOffer",
  COMMERCE_INVITATION_EXPIRED: "invalidOffer",
} as const;
const locales = ["ar-EG", "ar-MSA", "ar-Gulf", "en"] as const;
const marker = "private_test_42@example.invalid";
const orderId = "ae6ceab5-8def-4b22-ad0d-90485e88bac0";
const privateFailure = Object.assign(new Error(marker), { hint: marker, details: marker });
async function failsWith(operation: Promise<unknown>, code: string) {
  const error = await operation.then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(Error);
  expect((error as Error).message).toBe(code);
  expect((error as Error).cause).toBeUndefined();
  expect(JSON.stringify(error)).not.toContain(marker);
  return error as Error;
}
it.each([...Object.keys(known), "COMMERCE_ADMIN_REQUIRED"])(
  "retains only the exact refusal %s",
  async (message) => {
    state.rpc.mockResolvedValueOnce({
      data: null,
      error: { message, details: marker, hint: marker },
    });
    const out = await failsWith(run(), message);
    if (message in known)
      for (const locale of locales) {
        expect(offerError(out, locale, "fallback")).toBe(
          offerCopy(locale)[known[message as keyof typeof known]],
        );
      }
    expect(state.rpc).toHaveBeenCalledTimes(1);
  },
);
it.each([
  marker,
  "COMMERCE_UNKNOWN",
  "COMMERCE_PRICE_CHANGED\n",
  marker + " COMMERCE_OFFER_LIMIT",
  "COMMERCE_ADMIN_REQUIRED " + marker,
])("hides unexpected response %s", async (message) => {
  state.rpc.mockResolvedValueOnce({
    data: null,
    error: { message, details: "COMMERCE_PRICE_CHANGED" },
  });
  const out = await failsWith(run(), "COMMERCE_UNAVAILABLE");
  for (const locale of locales) {
    expect(offerError(out, locale, "fallback")).toBe(offerCopy(locale).unknownResult);
  }
  expect(state.rpc).toHaveBeenCalledTimes(1);
});
it.each(["throw", "reject"])("contains %s without repeating the command", async (mode) => {
  state.rpc.mockImplementation(() => {
    if (mode === "throw") throw privateFailure;
    return Promise.reject(new Error("COMMERCE_PRICE_CHANGED"));
  });
  await failsWith(run(), "COMMERCE_UNAVAILABLE");
  await failsWith(run({ id: orderId }, "email_confirmation"), "COMMERCE_CONFIRMATION_UNAVAILABLE");
  expect(state.rpc).toHaveBeenCalledTimes(2);
  expect(state.mail).not.toHaveBeenCalled();
});
it("keeps a saved payment even when immediate notification fails", async () => {
  state.mail.mockImplementation(() => {
    throw privateFailure;
  });
  const saved = { id: "saved" };
  state.rpc.mockResolvedValueOnce({ data: saved, error: null });
  expect(
    await run(
      {
        payment_id: orderId,
        key: "sample-key",
        allocations: [{ order_id: orderId, amount_minor: 100 }],
      },
      "allocate",
    ),
  ).toEqual(saved);
  expect(state.rpc).toHaveBeenCalledTimes(1);
  expect(state.mail).toHaveBeenCalledTimes(1);
});

const uploadReceipt = () =>
  (uploadCommerceReceipt as unknown as (input: unknown) => Promise<unknown>)({
    data: { orderId, mime: "image/png", base64: "iVBORw0KGgo=" },
    context: { userId: "synthetic-verified-user" },
  });
const receiptError = "COMMERCE_RECEIPT_UNAVAILABLE";
it.each(["authorize", "attach", "forbidden", "rejected"])(
  "keeps receipt ownership on %s",
  async (mode) => {
    if (mode === "attach") state.receipt.mockResolvedValueOnce({ data: null, error: null });
    if (mode === "rejected") state.receipt.mockRejectedValueOnce(privateFailure);
    else
      state.receipt.mockResolvedValueOnce({
        data: null,
        error: { message: mode === "forbidden" ? "COMMERCE_RECEIPT_FORBIDDEN" : marker },
      });
    await failsWith(
      uploadReceipt(),
      mode === "forbidden" ? "COMMERCE_RECEIPT_FORBIDDEN" : receiptError,
    );
    expect(state.receipt.mock.calls.map(([, p]) => p.p_action)).toEqual(
      mode === "attach" ? ["authorize", "attach"] : ["authorize"],
    );
    expect(state.upload).not.toHaveBeenCalled();
    expect(state.remove).not.toHaveBeenCalled();
  },
);
it.each([
  "removed",
  "empty",
  "missing",
  "mismatch",
  "removeError",
  "removeThrow",
  "removeReject",
  "discardError",
  "discardReject",
])("contains storage failure with %s", async (mode) => {
  if (mode === "removed") state.upload.mockResolvedValueOnce({ error: privateFailure });
  else state.upload.mockRejectedValueOnce(privateFailure);
  state.remove.mockImplementation(async ([path]: string[]) => ({
    data: [{ name: path }],
    error: null,
  }));
  if (mode === "empty") state.remove.mockResolvedValueOnce({ data: [], error: null });
  if (mode === "missing") state.remove.mockResolvedValueOnce({ error: null });
  if (mode === "mismatch")
    state.remove.mockResolvedValueOnce({ data: [{ name: "different" }], error: null });
  if (mode === "removeThrow")
    state.remove.mockImplementationOnce(() => {
      throw privateFailure;
    });
  if (mode === "removeReject") state.remove.mockRejectedValueOnce(privateFailure);
  if (mode === "removeError") state.remove.mockResolvedValueOnce({ error: privateFailure });
  if (mode.startsWith("discard")) {
    state.receipt.mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ error: null });
    if (mode === "discardError") state.receipt.mockResolvedValueOnce({ error: privateFailure });
    else state.receipt.mockRejectedValueOnce(privateFailure);
  }
  await failsWith(uploadReceipt(), receiptError);
  const discarded = mode === "removed" || mode.startsWith("discard");
  expect(state.receipt.mock.calls.map(([, p]) => p.p_action)).toEqual(
    discarded ? ["authorize", "attach", "discard"] : ["authorize", "attach"],
  );
  const attached = state.receipt.mock.calls[1][1];
  expect(attached).toMatchObject({
    p_actor: "synthetic-verified-user",
    p_data: { order_id: orderId },
  });
  expect(state.upload).toHaveBeenCalledTimes(1);
  expect(state.upload.mock.calls[0][0]).toBe(attached.p_data.storage_path);
  expect(state.remove).toHaveBeenCalledTimes(1);
  expect(state.remove).toHaveBeenCalledWith([attached.p_data.storage_path]);
  expect(state.receipt.mock.invocationCallOrder[1]).toBeLessThan(
    state.upload.mock.invocationCallOrder[0],
  );
  expect(state.upload.mock.invocationCallOrder[0]).toBeLessThan(
    state.remove.mock.invocationCallOrder[0],
  );
  if (discarded) {
    expect(state.receipt.mock.invocationCallOrder[2]).toBeGreaterThan(
      state.remove.mock.invocationCallOrder[0],
    );
    expect(state.receipt.mock.calls[2][1].p_data).toEqual({
      id: attached.p_data.id,
      order_id: orderId,
    });
  }
  expect(state.mail).not.toHaveBeenCalled();
});
it("does not remove a stored receipt when mail is unavailable", async () => {
  state.mail.mockRejectedValueOnce(privateFailure);
  expect(await uploadReceipt()).toEqual({ id: "stored" });
  expect(state.mail).toHaveBeenCalledTimes(1);
  expect(state.remove).not.toHaveBeenCalled();
  expect(state.receipt.mock.calls.map(([, p]) => p.p_action)).toEqual(["authorize", "attach"]);
});
