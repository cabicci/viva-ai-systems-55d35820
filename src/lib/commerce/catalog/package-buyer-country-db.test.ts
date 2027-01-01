// @vitest-environment node
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { openMonth } from "../connected-month-fixture";

const sql = (name: string) =>
  readFileSync("drizzle/" + name + ".sql", "utf8").replace(/\r\n/g, "\n");

it("confirms one country per eligible buyer through the service and preserves it on rollback", async () => {
  const lab = await openMonth(false);
  const { db, user, other } = lab;
  try {
    for (const migration of [
      "0101_package_editor",
      "0102_package_account",
      "0103_package_public_prices",
      "0104_package_commerce",
      "0105_package_account_manage",
    ]) {
      await db.exec(sql("migrations/" + migration));
    }
    const install = sql("proposed/package_buyer_country");
    const rollback = sql("proposed/package_buyer_country.rollback");
    await db.query(install);

    const permissions = await db.query(`SELECT r.name,
      has_function_privilege(r.name,'public.package_buyer_country(uuid,text)','EXECUTE') AS rpc,
      has_table_privilege(r.name,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS direct,
      c.relrowsecurity AS rls
      FROM pg_class c CROSS JOIN unnest(ARRAY['anon','authenticated','service_role']) AS r(name)
      WHERE c.oid='billing.package_buyer_countries'::regclass ORDER BY r.name`);
    expect(permissions.rows).toEqual([
      { name: "anon", rpc: false, direct: false, rls: true },
      { name: "authenticated", rpc: false, direct: false, rls: true },
      { name: "service_role", rpc: true, direct: false, rls: true },
    ]);

    const call = async (
      principal: string,
      country: string | null,
      role: "authenticated" | "service_role" = "service_role",
      serviceClaim = role === "service_role",
    ) => {
      await db.exec("SAVEPOINT country_rpc");
      try {
        await lab.actor(principal, serviceClaim);
        await db.exec("SET LOCAL ROLE " + role);
        const { rows } = await db.query<{ saved: string | null }>(
          "SELECT public.package_buyer_country($1,$2) AS saved",
          [principal, country],
        );
        await db.exec("RESET ROLE; RELEASE SAVEPOINT country_rpc");
        return rows[0].saved;
      } catch (error) {
        await db.exec("ROLLBACK TO SAVEPOINT country_rpc; RELEASE SAVEPOINT country_rpc");
        throw error;
      }
    };
    const records = async () =>
      (
        await db.query(
          "SELECT buyer,country,confirmed_at::text AS stamp,ctid::text AS version FROM billing.package_buyer_countries",
        )
      ).rows;

    await expect(call(user, "EG", "authenticated")).rejects.toThrow(/permission denied/i);
    await expect(call(user, "EG", "service_role", false)).rejects.toThrow(
      "COMMERCIAL_SERVICE_ONLY",
    );
    await db.exec("SAVEPOINT unconfirmed");
    await db.query("UPDATE auth.users SET email_confirmed_at=NULL WHERE id=$1", [other]);
    await expect(call(other, null)).rejects.toThrow("PACKAGE_ACCOUNT_REQUIRED");
    await expect(call(other, "US")).rejects.toThrow("PACKAGE_ACCOUNT_REQUIRED");
    await db.exec("ROLLBACK TO SAVEPOINT unconfirmed; RELEASE SAVEPOINT unconfirmed");

    for (const invalid of ["", "eg", "E1", "EGP", " EG", "EG\n", "ÉG"]) {
      await expect(call(user, invalid)).rejects.toThrow("INVALID_BUYER_COUNTRY");
    }
    expect(await call(user, null)).toBeNull();
    expect(await records()).toEqual([]);

    expect(await call(user, "EG")).toBe("EG");
    const original = await records();
    expect(original).toEqual([
      { buyer: user, country: "EG", stamp: expect.any(String), version: expect.any(String) },
    ]);
    // PGlite uses one session. Exercise the conflict path and verify no rewrite.
    expect(await call(user, "EG")).toBe("EG");
    expect(await call(user, "US")).toBe("EG");
    expect(await call(user, null)).toBe("EG");
    expect(await records()).toEqual(original);
    expect(await call(other, null)).toBeNull();
    expect(await call(other, "US")).toBe("US");

    await db.exec("SAVEPOINT keep_confirmations");
    await expect(db.query(rollback)).rejects.toThrow("PACKAGE_BUYER_COUNTRIES_NOT_EMPTY");
    await db.exec("ROLLBACK TO SAVEPOINT keep_confirmations; RELEASE SAVEPOINT keep_confirmations");
    expect(await call(other, null)).toBe("US");
    await db.query("DELETE FROM auth.users WHERE id=$1", [other]);
    expect(await records()).toEqual(original);
    await expect(call(other, "US")).rejects.toThrow("PACKAGE_ACCOUNT_REQUIRED");
    expect(await call(user, null)).toBe("EG");
    await db.query("DELETE FROM auth.users WHERE id=$1", [user]);
    expect(await records()).toEqual([]);

    await db.query(rollback);
    const removed = await db.query(`SELECT
      to_regprocedure('public.package_buyer_country(uuid,text)') IS NULL AS rpc,
      to_regclass('billing.package_buyer_countries') IS NULL AS countries`);
    expect(removed.rows).toEqual([{ rpc: true, countries: true }]);
  } finally {
    await lab.close();
  }
}, 90000);
