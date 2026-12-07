import assert from "node:assert/strict";
import test from "node:test";
import {
  appOpenConsole,
  appOpenEmpire,
  appPauseAll,
  appResumeAll,
  appSnapshot,
  appSwitchTab,
  loadDeckSections,
} from "../app.mjs";

const ENV = {
  SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_ANON_KEY: "anon-test-key",
  PITLANE_OPERATOR_JWT: "jwt-test-token",
};
const NO_ENV = {};

function spyFetch({ ok = true, status = 200, data = {} } = {}) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    return { ok, status, json: async () => data };
  };
  return { fn, calls };
}

test("app_pause_all without confirm refuses and makes NO request", async () => {
  for (const args of [{}, { confirm: false }, undefined]) {
    const spy = spyFetch();
    const r = await appPauseAll(args, { env: ENV, fetchFn: spy.fn });
    assert.equal(r.status, "refused", JSON.stringify(args));
    assert.match(r.message, /confirmation required — no action taken/);
    assert.equal(spy.calls.length, 0, "refused pause must not touch the network");
  }
  const spy = spyFetch();
  const r = await appResumeAll({}, { env: ENV, fetchFn: spy.fn });
  assert.equal(r.status, "refused");
  assert.equal(spy.calls.length, 0);
});

test("app_pause_all with confirm:true calls rise_console_control once, pause lane all", async () => {
  const spy = spyFetch({ data: { recorded: true } });
  const r = await appPauseAll({ confirm: true }, { env: ENV, fetchFn: spy.fn });
  assert.equal(r.status, "ok");
  assert.equal(spy.calls.length, 1);
  const call = spy.calls[0];
  assert.equal(call.url, "https://example.supabase.co/rest/v1/rpc/rise_console_control");
  assert.equal(call.init.headers.apikey, "anon-test-key");
  assert.equal(call.init.headers.Authorization, "Bearer jwt-test-token");
  const body = JSON.parse(call.init.body);
  assert.equal(body.lane, "all");
  assert.equal(body.action, "pause");
});

test("app_resume_all with confirm:true calls rise_console_control once, resume lane all", async () => {
  const spy = spyFetch({ data: { recorded: true } });
  const r = await appResumeAll({ confirm: true }, { env: ENV, fetchFn: spy.fn });
  assert.equal(r.status, "ok");
  assert.equal(spy.calls.length, 1);
  const body = JSON.parse(spy.calls[0].init.body);
  assert.equal(body.lane, "all");
  assert.equal(body.action, "resume");
});

test("app_snapshot is unlinked without the Supabase env vars and makes NO request", async () => {
  const spy = spyFetch();
  const r = await appSnapshot({ env: NO_ENV, fetchFn: spy.fn });
  assert.equal(r.status, "unlinked");
  assert.ok(r.missing.includes("SUPABASE_URL"));
  assert.ok(r.missing.includes("SUPABASE_ANON_KEY"));
  assert.ok(r.missing.includes("PITLANE_OPERATOR_JWT"));
  assert.equal(spy.calls.length, 0);
});

test("app_snapshot with env calls rise_console_snapshot once and returns its data", async () => {
  const spy = spyFetch({ data: { lanes: 3, status: "live" } });
  const r = await appSnapshot({ env: ENV, fetchFn: spy.fn });
  assert.equal(r.status, "ok");
  assert.deepEqual(r.data, { lanes: 3, status: "live" });
  assert.equal(spy.calls.length, 1);
  assert.equal(spy.calls[0].url, "https://example.supabase.co/rest/v1/rpc/rise_console_snapshot");
});

test("app_switch_tab returns the deep link for a valid tab and rejects an unknown one", () => {
  const tabs = loadDeckSections();
  assert.equal(tabs.length, 17);
  assert.ok(tabs.includes("dyno"));
  const ok = appSwitchTab("dyno");
  assert.equal(ok.status, "ok");
  assert.equal(ok.url, "https://gxrey59-dev.github.io/Bolt.new/#deck-dyno");
  const bad = appSwitchTab("nope");
  assert.equal(bad.status, "invalid");
  assert.match(bad.message, /Unknown tab/);
});

test("app_open_console and app_open_empire return their deep links", () => {
  assert.equal(appOpenConsole().url, "https://gxrey59-dev.github.io/Bolt.new/#console");
  assert.equal(appOpenEmpire().url, "https://gxrey59-dev.github.io/Bolt.new/#empire");
});
