import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const op = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const migration = (name) =>
  readFile(new URL("../supabase/migrations/" + name, import.meta.url), "utf8");

test("console enforces operator scope, auditable four-stop holds, selective resume and read-only events", async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role;
      create schema auth; create schema autocash_game_private; create schema cron;
      create function cron.schedule(text,text,text) returns bigint language sql as $$ select 1::bigint $$;
      create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
      create table auth.users(id uuid primary key);
      create table public.app_operators(user_id uuid primary key);
      create function public.is_app_operator() returns boolean language sql security definer as $$select exists(select 1 from public.app_operators where user_id=auth.uid())$$;
      create table autocash_game_private.pit_agent_control(singleton boolean,stopped boolean);
      insert into autocash_game_private.pit_agent_control values(true,false);
      create table autocash_game_private.pit_router_runs(id integer);
      create table autocash_game_private.sweeps(id integer);
      create table autocash_game_private.agent_merchant_receipts(id integer);
      create table autocash_game_private.wallet_settings(singleton boolean,primary_evm text);
      create publication supabase_realtime;
      grant usage on schema auth to authenticated;`);
    await db.exec(await migration("20261203001000_rise_pit_operations.sql"));
    await db.exec(await migration("20261205000100_master_console.sql"));
    await db.query("insert into app_operators values ($1)", [op]);
    const setUser = (id) =>
      db.query("select set_config('test.uid',$1,false)", [id]);
    const snapshot = async () =>
      (await db.query("select public.rise_console_snapshot() v")).rows[0].v;
    const control = (name, args) =>
      db.query("select public.rise_console_control($1,$2)", [
        name,
        JSON.stringify(args),
      ]);
    await setUser(other);
    await assert.rejects(snapshot, /Operator required/);
    await assert.rejects(
      control("pause", { lane: "all" }),
      /Operator required/,
    );
    await setUser(op);
    const before = await snapshot();
    assert.equal(before.recordedJobs, 0);
    assert.equal(before.lanes.intake.state, "running");
    assert.equal(before.lanes.payouts.state, "unknown");
    await control("pause", { lane: "all" });
    assert.equal(
      Object.values((await snapshot()).lanes).filter((l) => l.held).length,
      4,
    );
    for (const [table, lane] of [
      ["pit_router_runs", "intake"],
      ["sweeps", "payouts"],
      ["agent_merchant_receipts", "settlement"],
    ]) {
      await assert.rejects(
        db.exec(
          "insert into autocash_game_private." + table + " default values",
        ),
        new RegExp("stop engaged: " + lane),
      );
    }
    await control("resume", { lane: "queue" });
    assert.equal((await snapshot()).lanes.queue.state, "running");
    assert.equal((await snapshot()).lanes.intake.state, "paused");
    await assert.rejects(
      control("request_policy", { field: "fee_bps", value: "250" }),
      /Explicit draft override/,
    );
    await control("request_policy", {
      field: "fee_bps",
      value: "250",
      override: true,
    });
    assert.equal(
      (
        await db.query(
          "select detail->>'effect' v from autocash_game_private.console_audit where action='request_policy'",
        )
      ).rows[0].v,
      "draft_only",
    );
    await db.query(
      "insert into public.rise_console_events(owner_id,job) values ($1,'{}'),($2,'{}')",
      [op, other],
    );
    await db.exec("set role authenticated");
    assert.equal(
      (await db.query("select * from public.rise_console_events")).rows.length,
      1,
    );
    await assert.rejects(
      db.query(
        "insert into public.rise_console_events(owner_id,job) values ($1,'{}')",
        [op],
      ),
      /permission denied/,
    );
    await setUser(other);
    assert.equal(
      (await db.query("select * from public.rise_console_events")).rows.length,
      0,
    );
  } finally {
    await db.close();
  }
});
