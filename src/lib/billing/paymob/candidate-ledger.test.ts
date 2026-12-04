// @vitest-environment node
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { commercialPolicyBaseline } from "../__tests__/commercial-policy-fixture";
import {
  candidateIntentionStore,
  paymobFingerprint,
  recordTestCallback,
  type CandidateLedgerRpc,
} from "./candidate-ledger.server";
import { buildIntentionBody, type PaymobCanonicalQuote } from "./protocol";
import { createTestIntention } from "./test-provider.server";

// Native PostgreSQL engine in disposable PGlite, actual candidate SQL, synthetic
// reservations only. HTTP responses and all credentials are mocked. No network.
const user = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const otherId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const key = "synthetic-offline-hmac";
const env: Record<string, string> = {
  PAYMOB_TEST_QA_ENABLED: "true",
  PAYMOB_TEST_SECRET_KEY: "sk_test_synthetic",
  PAYMOB_TEST_PUBLIC_KEY: "egy_pk_test_synthetic",
  PAYMOB_TEST_HMAC_SECRET: key,
  PAYMOB_TEST_API_KEY: "synthetic",
  PAYMOB_TEST_INTEGRATION_ID: "2766053",
  PAYMOB_TEST_OWNER_ID: "900003",
};
const getEnv = (name: string) => env[name];
const quote: PaymobCanonicalQuote = {
  provider: "paymob_eg",
  environment: "test",
  userId: user,
  localOrderId: id,
  amountMinor: 7500,
  currency: "EGP",
  integrationId: 2766053,
  title: "Synthetic canonical reservation",
};
const billing = {
  first_name: "Synthetic",
  last_name: "Fixture",
  email: "fixture@example.test",
  phone_number: "+201000000000",
};
const callbacks = {
  notificationUrl: "https://masaarat.ai/api/public/paymob/notification",
  redirectionUrl: "https://masaarat.ai/payments/paymob-return",
};
const body = () => buildIntentionBody(quote, billing, callbacks);
function transaction() {
  return {
    amount_cents: 7500,
    created_at: "2026-12-04T11:36:00Z",
    currency: "EGP",
    error_occured: false,
    has_parent_transaction: false,
    id: 900005,
    integration_id: 2766053,
    is_3d_secure: true,
    is_auth: false,
    is_capture: false,
    is_refunded: false,
    is_standalone_payment: true,
    is_voided: false,
    order: {
      id: 900004,
      merchant: { id: 495245 },
      merchant_order_id: `masaarat-paymob-test-${id}`,
    },
    owner: 900003,
    pending: false,
    source_data: { pan: "1234", sub_type: "Synthetic", type: "card" },
    success: true,
  };
}
type Transaction = ReturnType<typeof transaction>;
function signature(t: Transaction) {
  // Independent exact documented field order, not the implementation projection.
  const text = `${t.amount_cents}${t.created_at}${t.currency}${t.error_occured}${t.has_parent_transaction}${t.id}${t.integration_id}${t.is_3d_secure}${t.is_auth}${t.is_capture}${t.is_refunded}${t.is_standalone_payment}${t.is_voided}${t.order.id}${t.owner}${t.pending}${t.source_data.pan}${t.source_data.sub_type}${t.source_data.type}${t.success}`;
  return createHmac("sha512", key).update(text).digest("hex");
}
const intention = () =>
  Response.json(
    {
      object: "paymentintention",
      id: "pi_test_fixture",
      intention_order_id: 900004,
      special_reference: `masaarat-paymob-test-${id}`,
      intention_detail: { amount: 7500, currency: "EGP" },
      payment_methods: [
        { integration_id: 2766053, method_type: "online", currency: "EGP", live: false },
      ],
      client_secret: "egy_csk_test_synthetic",
    },
    { status: 201 },
  );
const now = Date.parse("2026-12-04T11:40:00Z");
let db: PGlite;
const rpc: CandidateLedgerRpc = async (action, who, order, data) => {
  // Recover intentional negative SQL cases inside each disposable test transaction.
  await db.exec("SAVEPOINT ledger_request");
  try {
    const result = await db.query<{ v: unknown }>(
      "SELECT public.paymob_test_ledger_command($1,$2,$3,$4::jsonb) v",
      [action, who, order, JSON.stringify(data)],
    );
    if (!result.rows[0]) throw new Error("Missing candidate result");
    await db.exec("RELEASE SAVEPOINT ledger_request");
    return result.rows[0].v;
  } catch (error) {
    await db.exec("ROLLBACK TO SAVEPOINT ledger_request; RELEASE SAVEPOINT ledger_request");
    throw error;
  }
};
async function seed(order = id, who = user) {
  await db.query(
    "INSERT INTO billing.paymob_test_reservations(id,user_id,amount_minor,currency,integration_id,merchant_id,owner_id,reference,created_at) VALUES($1,$2,7500,'EGP',2766053,495245,900003,$3,'2026-12-04 11:35Z')",
    [order, who, `masaarat-paymob-test-${order}`],
  );
}
async function bind() {
  const store = candidateIntentionStore(rpc);
  expect(await store.claimNew(user, id, body())).toBe(true);
  await store.bind(user, id, { intentionId: "pi_test_fixture", providerOrderId: 900004 });
}
async function receive(t = transaction(), actual = t) {
  const transport = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ token: "synthetic" }))
    .mockResolvedValueOnce(Response.json(actual));
  return recordTestCallback(JSON.stringify({ type: "TRANSACTION", obj: t }), signature(t), rpc, {
    getEnv,
    fetch: transport,
    now,
  });
}
const scalar = async <T = unknown>(sql: string, params: unknown[] = []) =>
  (await db.query<{ v: T }>(sql, params)).rows[0]?.v;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(commercialPolicyBaseline);
  await db.exec(readFileSync("drizzle/migrations/0027_commercial_policy_20261102.sql", "utf8"));
  await db.exec(readFileSync("scripts/paymob/test-ledger-candidate.sql", "utf8"));
}, 30000);
beforeEach(async () => {
  await db.exec("BEGIN; SET fixture.service='yes'");
  await seed();
});
afterEach(async () => {
  await db.exec("ROLLBACK");
});
afterAll(async () => {
  await db?.close();
});

describe("unconnected Test ledger with actual SQL and mocked Paymob", () => {
  it("claim and bind survive adapter recreation; creation never runs twice", async () => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(intention());
    await createTestIntention(quote, billing, callbacks, candidateIntentionStore(rpc), {
      getEnv,
      fetch: transport,
    });
    await expect(
      createTestIntention(quote, billing, callbacks, candidateIntentionStore(rpc), {
        getEnv,
        fetch: transport,
      }),
    ).rejects.toThrow("PAYMOB_INTENTION_ALREADY_STARTED");
    expect(transport).toHaveBeenCalledTimes(1);
    expect(
      await scalar("SELECT stage v FROM billing.paymob_test_reservations WHERE id=$1", [id]),
    ).toBe("bound");
  });
  it("only one claim succeeds, including two independent adapter instances", async () => {
    const claims = [
      await candidateIntentionStore(rpc).claimNew(user, id, body()),
      await candidateIntentionStore(rpc).claimNew(user, id, body()),
    ];
    expect(claims).toEqual([true, false]); // Single PGlite connection; not a native multi-session race.
  });
  it("wrong user cannot claim another user's canonical reservation", async () => {
    await expect(candidateIntentionStore(rpc).claimNew(other, id, body())).rejects.toThrow(
      "PAYMOB_RESERVATION_NOT_FOUND",
    );
  });
  it.each([
    { amount: 7501 },
    { currency: "USD" },
    { payment_methods: [2765991] },
    { special_reference: `masaarat-paymob-test-${otherId}` },
  ])("mismatched canonical body cannot be claimed %j", async (change) => {
    await expect(
      candidateIntentionStore(rpc).claimNew(user, id, { ...body(), ...change }),
    ).rejects.toThrow();
    expect(
      await scalar("SELECT stage v FROM billing.paymob_test_reservations WHERE id=$1", [id]),
    ).toBe("new");
  });
  it("changing payer data under the same claimed order is a conflict without persisting payer data", async () => {
    const store = candidateIntentionStore(rpc);
    await store.claimNew(user, id, body());
    await expect(
      store.claimNew(user, id, {
        ...body(),
        billing_data: { ...billing, email: "changed@example.test" },
      }),
    ).rejects.toThrow("PAYMOB_REQUEST_CONFLICT");
    const saved = await scalar<string>(
      "SELECT row_to_json(r)::text v FROM billing.paymob_test_reservations r WHERE id=$1",
      [id],
    );
    expect(saved).not.toContain(billing.email);
    expect(saved).not.toContain(billing.phone_number);
    expect(saved).not.toContain("client_secret");
  });
  it("provider timeout retains ambiguous state and cannot be retried", async () => {
    const transport = vi.fn<typeof fetch>().mockRejectedValue(new Error("synthetic timeout"));
    await expect(
      createTestIntention(quote, billing, callbacks, candidateIntentionStore(rpc), {
        getEnv,
        fetch: transport,
      }),
    ).rejects.toThrow("PAYMOB_INTENTION_RECONCILIATION_REQUIRED");
    expect(
      await scalar("SELECT stage v FROM billing.paymob_test_reservations WHERE id=$1", [id]),
    ).toBe("ambiguous");
    await expect(
      createTestIntention(quote, billing, callbacks, candidateIntentionStore(rpc), {
        getEnv,
        fetch: transport,
      }),
    ).rejects.toThrow("PAYMOB_INTENTION_ALREADY_STARTED");
    expect(transport).toHaveBeenCalledTimes(1);
  });
  it("binding is idempotent but identifiers can never be changed", async () => {
    await bind();
    const store = candidateIntentionStore(rpc);
    await store.bind(user, id, { intentionId: "pi_test_fixture", providerOrderId: 900004 });
    await expect(
      store.bind(user, id, { intentionId: "pi_test_changed", providerOrderId: 900009 }),
    ).rejects.toThrow("PAYMOB_BINDING_CONFLICT");
  });
  it.each([
    "amount_minor=1",
    "merchant_id=1",
    "owner_id=1",
    "integration_id=2765991",
    "user_id='22222222-2222-4222-8222-222222222222'",
  ])("immutable reservation rejects %s", async (change) => {
    await expect(
      db.exec(`UPDATE billing.paymob_test_reservations SET ${change} WHERE id='${id}'`),
    ).rejects.toThrow("PAYMOB_IMMUTABLE_BINDING");
  });
  it("forged callback touches neither store nor provider", async () => {
    const lookup = vi.fn();
    const transport = vi.fn();
    await expect(
      recordTestCallback(
        JSON.stringify({ type: "TRANSACTION", obj: transaction() }),
        "0".repeat(128),
        lookup,
        { getEnv, fetch: transport, now },
      ),
    ).rejects.toThrow("PAYMOB_CALLBACK_REJECTED");
    expect(lookup).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
  });
  it("wrong configured signed owner is rejected before lookup", async () => {
    const t = { ...transaction(), owner: 900008 };
    const lookup = vi.fn();
    const transport = vi.fn();
    await expect(
      recordTestCallback(JSON.stringify({ type: "TRANSACTION", obj: t }), signature(t), lookup, {
        getEnv,
        fetch: transport,
        now,
      }),
    ).rejects.toThrow("PAYMOB_TEST_CALLBACK_MISMATCH");
    expect(lookup).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
  });
  it("successful evidence and duplicate are durable, but NEVER grant access or credits", async () => {
    await bind();
    expect(await receive()).toEqual({ state: "paid", replay: false, fulfilled: false });
    expect(await receive()).toEqual({ state: "paid", replay: true, fulfilled: false });
    expect(await scalar("SELECT count(*)::int v FROM billing.paymob_test_evidence")).toBe(1);
    expect(await scalar("SELECT count(*)::int v FROM billing.ai_credit_ledger")).toBe(0);
    expect(await scalar("SELECT count(*)::int v FROM billing.commercial_purchases")).toBe(0);
    expect(await scalar("SELECT count(*)::int v FROM billing.commerce_entitlements")).toBe(0);
    expect(
      await scalar("SELECT billing.commercial_course_owned($1,'academic','AC-BUS') v", [user]),
    ).toBe(false);
  });
  it("unsigned merchant mismatch in authenticated readback prevents recording", async () => {
    await bind();
    const t = transaction();
    const actual = { ...t, order: { ...t.order, merchant: { id: 1 } } };
    await expect(receive(t, actual)).rejects.toThrow("PAYMOB_READBACK_MISMATCH");
    expect(await scalar("SELECT count(*)::int v FROM billing.paymob_test_evidence")).toBe(0);
  });
  it("late failure never downgrades paid evidence", async () => {
    await bind();
    await receive();
    expect(await receive({ ...transaction(), success: false, error_occured: true })).toMatchObject({
      state: "paid",
      fulfilled: false,
    });
  });
  it("refund/void evidence holds only this order and success never releases it", async () => {
    await bind();
    await seed(otherId, other);
    await receive();
    expect(await receive({ ...transaction(), is_refunded: true })).toMatchObject({
      state: "held",
      fulfilled: false,
    });
    expect(await receive()).toMatchObject({ state: "held", fulfilled: false });
    expect(
      await scalar("SELECT payment_state v FROM billing.paymob_test_reservations WHERE id=$1", [
        otherId,
      ]),
    ).toBe("pending");
  });
  it("another successful transaction for the same order holds rather than double-grants", async () => {
    await bind();
    await receive();
    expect(await receive({ ...transaction(), id: 900006 })).toMatchObject({
      state: "held",
      fulfilled: false,
    });
    expect(
      await scalar(
        "SELECT transaction_id::int v FROM billing.paymob_test_reservations WHERE id=$1",
        [id],
      ),
    ).toBe(900005);
  });
  it("one transaction cannot be attributed to two separate reservations", async () => {
    await bind();
    await receive();
    await seed(otherId, other);
    const otherBody = buildIntentionBody(
      { ...quote, userId: other, localOrderId: otherId },
      billing,
      callbacks,
    );
    const store = candidateIntentionStore(rpc);
    expect(await store.claimNew(other, otherId, otherBody)).toBe(true);
    await store.bind(other, otherId, { intentionId: "pi_test_other", providerOrderId: 900007 });
    const t = transaction();
    t.order = { ...t.order, id: 900007, merchant_order_id: `masaarat-paymob-test-${otherId}` };
    await expect(receive(t)).rejects.toThrow(/unique|duplicate/i);
    expect(await scalar("SELECT count(*)::int v FROM billing.paymob_test_evidence")).toBe(1);
    expect(
      await scalar("SELECT payment_state v FROM billing.paymob_test_reservations WHERE id=$1", [
        otherId,
      ]),
    ).toBe("pending");
  });
  it("evidence fingerprint replay cannot be reused with different normalized evidence", async () => {
    await bind();
    await receive();
    const saved = await scalar<{ fingerprint: string; evidence: Record<string, unknown> }>(
      "SELECT jsonb_build_object('fingerprint',fingerprint,'evidence',evidence) v FROM billing.paymob_test_evidence LIMIT 1",
    );
    if (!saved) throw new Error("Expected recorded evidence");
    await expect(
      rpc("record", user, id, { ...saved, evidence: { ...saved.evidence, state: "failed" } }),
    ).rejects.toThrow("PAYMOB_REPLAY_CONFLICT");
    expect(
      await scalar("SELECT payment_state v FROM billing.paymob_test_reservations WHERE id=$1", [
        id,
      ]),
    ).toBe("paid");
  });
  it("cancelled order cannot be restored by late successful evidence", async () => {
    await bind();
    await db.exec(
      `UPDATE billing.paymob_test_reservations SET payment_state='canceled' WHERE id='${id}'`,
    );
    expect(await receive()).toMatchObject({ state: "held", fulfilled: false });
  });
  it("blocked account prevents verified evidence recording", async () => {
    await bind();
    await db.query("UPDATE auth.users SET blocked=true WHERE id=$1", [user]);
    await expect(receive()).rejects.toThrow("PAYMOB_ACCOUNT_DENIED");
    expect(await scalar("SELECT count(*)::int v FROM billing.paymob_test_evidence")).toBe(0);
  });
  it("direct non-service command is rejected", async () => {
    await db.exec("SET fixture.service='no'");
    await expect(candidateIntentionStore(rpc).claimNew(user, id, body())).rejects.toThrow(
      "COMMERCIAL_SERVICE_ONLY",
    );
  });
  it.each(["anon", "authenticated"])(
    "%s has no direct table write or ledger RPC privilege",
    async (role) => {
      expect(
        await scalar(
          "SELECT has_table_privilege($1,'billing.paymob_test_reservations','INSERT') v",
          [role],
        ),
      ).toBe(false);
      expect(
        await scalar(
          "SELECT has_function_privilege($1,'public.paymob_test_ledger_command(text,uuid,uuid,jsonb)','EXECUTE') v",
          [role],
        ),
      ).toBe(false);
    },
  );
  it("fingerprints are deterministic SHA-256 and store no raw callbacks", async () => {
    expect(await paymobFingerprint("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    await bind();
    await receive();
    const saved = await scalar<string>(
      "SELECT evidence::text v FROM billing.paymob_test_evidence LIMIT 1",
    );
    expect(saved).not.toContain("source_data");
    expect(saved).not.toContain("1234");
    expect(saved).not.toContain(key);
  });
});
