// @vitest-environment node
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("stores immutable drawing references privately for their owner and permits admin review", async () => {
  const db = new PGlite();
  const owner = "11111111-1111-4111-8111-111111111111";
  const peer = "22222222-2222-4222-8222-222222222222";
  const reviewer = "33333333-3333-4333-8333-333333333333";
  const path = owner + "/" + "a".repeat(64) + ".png";
  try {
    await db.exec(`
      create schema storage; create schema billing; create schema auth;
      create role authenticated;
      create function auth.uid() returns uuid language sql stable as $$ select current_setting('test.uid')::uuid $$;
      create function public.has_role(uuid,text) returns boolean language sql stable as $$ select $1 = '${reviewer}'::uuid and $2 = 'admin' $$;
      create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
      create table storage.objects(bucket_id text,name text,owner_id text default auth.uid()::text,primary key(bucket_id,name));
      alter table storage.objects enable row level security;
      grant usage on schema auth,storage to authenticated;
      grant select,insert,update on storage.objects to authenticated;
      create table billing.account_deletion_control(singleton boolean,learner_storage_buckets text[]);
      insert into billing.account_deletion_control values(true,array['existing']);
    `);
    await db.exec(
      readFileSync("supabase/migrations/20261129212021_learner_drawing_evidence.sql", "utf8"),
    );
    expect((await db.query("select public from storage.buckets")).rows).toEqual([
      { public: false },
    ]);
    expect(
      (
        await db.query(
          "select learner_storage_buckets as buckets from billing.account_deletion_control",
        )
      ).rows,
    ).toEqual([{ buckets: ["existing", "learner-drawings"] }]);
    await db.exec("set role authenticated");
    const actor = (id: string) => db.query("select set_config('test.uid',$1,false)", [id]);
    const insert = () =>
      db.query("insert into storage.objects(bucket_id,name) values('learner-drawings',$1)", [path]);
    const visible = async () => (await db.query("select name from storage.objects")).rows;
    await actor(owner);
    await insert();
    expect(await visible()).toEqual([{ name: path }]);
    await actor(peer);
    expect(await visible()).toEqual([]);
    await expect(insert()).rejects.toThrow(/row.level security/i);
    await actor(reviewer);
    expect(await visible()).toEqual([{ name: path }]);
  } finally {
    await db.close();
  }
});
