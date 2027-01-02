// @vitest-environment node
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, afterAll, beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { accountDeletionTestDb } from "./fixtures/account-deletion-db";
import { runContactMailJob } from "../../../supabase/functions/_shared/contact-mail-worker";

let db: PGlite;
const rpc = async (name: string, args?: Record<string, unknown>) => {
  const values = Object.values(args ?? {});
  const placeholders = values.map((_, i) => `$${i + 1}`).join(",");
  const result = await db.query(`SELECT * FROM public.${name}(${placeholders})`, values);
  return {
    data: name.startsWith("complete_") ? Object.values(result.rows[0] as object)[0] : result.rows,
    error: null,
  };
};
const queue = async (id: string, email = "recipient@example.test") =>
  db.query(
    "SELECT public.queue_contact_acknowledgement($1,$2,'en','sales','Frozen subject','Frozen text','<p>Frozen HTML</p>')",
    [id, email],
  );
const claim = (id: string) =>
  db.query("SELECT * FROM public.claim_contact_acknowledgement($1)", [id]);

describe("immediate contact attempt with existing durable retry and deletion policy", () => {
  beforeAll(async () => {
    db = await accountDeletionTestDb(true);
    await db.exec(
      readFileSync("supabase/migrations/20261003070000_contact_immediate_claim.sql", "utf8"),
    );
  }, 30_000);
  afterAll(async () => db?.close());
  beforeEach(async () => {
    await db.exec("BEGIN");
  });
  afterEach(async () => {
    await db.exec("ROLLBACK");
  });

  it("exposes targeted claims only to the service role", async () => {
    for (const role of ["anon", "authenticated", "service_role"]) {
      const result = await db.query<{ allowed: boolean }>(
        "SELECT has_function_privilege($1,'public.claim_contact_acknowledgement(uuid)','EXECUTE') AS allowed",
        [role],
      );
      expect(result.rows[0].allowed).toBe(role === "service_role");
    }
  });
  it("claims only the requested message and serializes immediate/batch attempts", async () => {
    const first = randomUUID(),
      second = randomUUID();
    await queue(first);
    await queue(second);
    const send = vi.fn().mockResolvedValue({ ok: true, emailId: "provider-id" });
    expect(await runContactMailJob({ rpc }, send, second)).toEqual({ accepted: 1, deferred: 0 });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0].idempotencyKey).toBe(`contact-ack-v1/${second}`);
    expect((await claim(second)).rows).toHaveLength(0);
    expect(
      (
        await db.query<{ id: string }>("SELECT * FROM public.claim_contact_acknowledgements()")
      ).rows.map((r) => r.id),
    ).toEqual([first]);
    expect((await claim(first)).rows).toHaveLength(0);
  });
  it("retries an unknown immediate outcome with the same payload/key without another form submission", async () => {
    const id = randomUUID();
    await queue(id);
    const send = vi
      .fn()
      .mockRejectedValueOnce(new Error("ambiguous transport timeout"))
      .mockResolvedValue({ ok: true, emailId: "provider-retry" });
    expect(await runContactMailJob({ rpc }, send, id)).toEqual({ accepted: 0, deferred: 1 });
    expect((await claim(id)).rows).toHaveLength(0);
    await db.query(
      "UPDATE public.contact_acknowledgement_outbox SET lease_until=now()-interval '1 second' WHERE id=$1",
      [id],
    );
    expect(await runContactMailJob({ rpc }, send)).toEqual({ accepted: 1, deferred: 0 });
    expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
    expect(await runContactMailJob({ rpc }, send)).toEqual({ accepted: 0, deferred: 0 });
    expect(send).toHaveBeenCalledTimes(2);
  });
  it.each(["blocked", "expired", "old", "accepted"])("does not claim %s messages", async (kind) => {
    const id = randomUUID();
    await queue(id);
    const updates: Record<string, string> = {
      blocked: "blocked=true",
      expired: "first_attempt_at=now()-interval '24 hours'",
      old: "created_at=now()-interval '8 days'",
      accepted: "provider_email_id='already-sent'",
    };
    await db.query(
      `UPDATE public.contact_acknowledgement_outbox SET ${updates[kind]} WHERE id=$1`,
      [id],
    );
    expect((await claim(id)).rows).toHaveLength(0);
  });
  it("suppresses a deleting recipient without suppressing another family/account recipient", async () => {
    const user = randomUUID(),
      blocked = randomUUID(),
      other = randomUUID();
    await db.query("INSERT INTO auth.users(id,email) VALUES($1,'recipient@example.test')", [user]);
    await queue(blocked);
    await queue(other, "other@example.test");
    await db.query("INSERT INTO billing.account_deletion_requests(user_id) VALUES($1)", [user]);
    await db.query(
      "INSERT INTO billing.account_deletion_lifecycle(user_id,contact_recipient,stage,financial_retention_reference,crm_retention_reference,release_reference) VALUES($1,'recipient@example.test','blocked','synthetic','synthetic','synthetic')",
      [user],
    );
    expect((await claim(blocked)).rows).toHaveLength(0);
    expect((await claim(other)).rows).toHaveLength(1);
  });
});

describe("rolling acknowledgement allowance, independent of contact intake", () => {
  const owner = "owner@example.test";
  const address = "client@example.test";
  const one = async <T>(sql: string, params: string[] = []) =>
    (await db.query<{ result: T }>(sql, params)).rows[0]?.result;
  const accept = async (email = address) => {
    const id = randomUUID();
    const intake = await one<{ state: string; claim: string }>(
      "SELECT public.reserve_contact_intake($1,$2,'en','support','Reply','text','html',true,'Review','body','html',$3,$4) result",
      [id, email, "a".repeat(64), "b".repeat(64)],
    );
    expect(intake.state).toBe("dispatch");
    expect(await one("SELECT public.begin_contact_intake($1,$2) result", [id, intake.claim])).toBe(
      true,
    );
    expect(
      await one("SELECT public.complete_contact_intake($1,$2,true) result", [id, intake.claim]),
    ).toBe(true);
    return id;
  };
  const take = (id: string) =>
    one<string>("SELECT claim_token result FROM public.claim_contact_automation($1,$2)", [
      owner,
      id,
    ]);
  const begin = (id: string, token: string) =>
    one<boolean>("SELECT public.begin_contact_mail_send($1,$2,$3) result", [id, token, owner]);
  async function deliver(id: string) {
    const token = await take(id);
    expect(token).toBeTruthy();
    if (!(await begin(id, token))) return false;
    expect(
      await one("SELECT public.complete_contact_acknowledgement($1,$2,$3,false) result", [
        id,
        token,
        randomUUID(),
      ]),
    ).toBe(true);
    return true;
  }
  beforeAll(async () => {
    db = await accountDeletionTestDb(true);
    for (const filename of [
      "supabase/migrations/20261003070000_contact_immediate_claim.sql",
      "drizzle/migrations/0048_account_phone_verification.sql",
      "drizzle/migrations/0049_phone_administration.sql",
      "drizzle/migrations/0050_contact_automation.sql",
      "drizzle/migrations/0051_communications_drain_gate.sql",
      "drizzle/migrations/0113_contact_ack_limits_105.sql",
    ])
      await db.exec(readFileSync(filename, "utf8"));
  }, 30000);
  afterAll(async () => db?.close());
  beforeEach(async () => {
    await db.exec("BEGIN; SET request.jwt.claim.role='service_role'");
  });
  afterEach(async () => {
    await db.exec("ROLLBACK");
  });
  it("keeps all three enquiries and all owner copies but only starts two customer replies", async () => {
    const ids = [await accept(), await accept(address.toUpperCase()), await accept()];
    expect(await deliver(ids[0])).toBe(true);
    expect(await deliver(ids[1])).toBe(true);
    expect(await deliver(ids[2])).toBe(false);
    expect(await take(ids[2])).toBeUndefined();
    expect(
      await one("SELECT public.read_contact_intake_state($1,$2) result", [ids[2], "b".repeat(64)]),
    ).toBe("accepted");
    expect(
      await one(
        "SELECT billing.contact_automation_row_state(o,$1,now()) result FROM public.contact_acknowledgement_outbox o WHERE id=$2",
        [owner, ids[2]],
      ),
    ).toBe("blocked");
    expect(
      await one(
        "SELECT public.record_contact_mail_receipt('unrelated','absent',$1,'email.delivered',now()) result",
        [address],
      ),
    ).toBe("ignored");
    expect(
      await one<{ scheduled: number }>("SELECT public.prepare_contact_automation($1,NULL) result", [
        owner,
      ]),
    ).toMatchObject({ scheduled: 3 });
    await db.exec(
      "CREATE OR REPLACE FUNCTION billing.contact_automation_business_hours(p_at timestamptz) RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$ SELECT true $$; UPDATE public.contact_acknowledgement_outbox SET automation_due_at=now()-interval '1 minute' WHERE automation_action='owner_review'",
    );
    for (const parent of ids) {
      const child = await one<string>(
        "SELECT id result FROM public.contact_acknowledgement_outbox WHERE automation_parent_id=$1",
        [parent],
      );
      expect(await deliver(child)).toBe(true);
    }
    expect(await deliver(await accept("different@example.test"))).toBe(true);
  });
  it("retains one reservation per retry, rolls off after 24h, never queues a late reply", async () => {
    const id = await accept();
    expect(await begin(id, await take(id))).toBe(true);
    const time = () =>
      one<string>(
        "SELECT ack_reserved_at::text result FROM public.contact_acknowledgement_outbox WHERE id=$1",
        [id],
      );
    const first = await time();
    await db.query(
      "UPDATE public.contact_acknowledgement_outbox SET lease_until=now()-interval '1 minute' WHERE id=$1",
      [id],
    );
    expect(await deliver(await accept())).toBe(true);
    expect(await deliver(id)).toBe(true);
    expect(await time()).toBe(first);
    await db.query(
      "UPDATE public.contact_acknowledgement_outbox SET ack_reserved_at=now()-interval '23 hours 59 minutes' WHERE id=$1",
      [id],
    );
    const limited = await accept();
    expect(await deliver(limited)).toBe(false);
    await db.query(
      "UPDATE public.contact_acknowledgement_outbox SET ack_reserved_at=now()-interval '24 hours' WHERE id=$1",
      [id],
    );
    expect(await deliver(await accept())).toBe(true);
    expect(await take(limited)).toBeUndefined();
  });
  it("counts earlier sends but not unused claims and checks each row in a batch", async () => {
    expect(await deliver(await accept())).toBe(true);
    await db.exec("UPDATE public.contact_acknowledgement_outbox SET ack_reserved_at=NULL");
    await accept();
    await accept();
    const claims = await db.query<{ id: string; claim_token: string }>(
      "SELECT * FROM public.claim_contact_automation(NULL,NULL)",
    );
    expect(claims.rows).toHaveLength(2);
    const results = [];
    for (const row of claims.rows) results.push(await begin(row.id, row.claim_token));
    expect(results).toEqual([true, false]);
  });
});
