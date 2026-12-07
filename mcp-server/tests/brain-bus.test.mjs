import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { broadcastMessage, listInbox, sendMessage } from "../brain.mjs";

function inbox() {
  return join(mkdtempSync(join(tmpdir(), "brain-bus-")), "inbox.jsonl");
}

test("bus: send then inbox returns it, and nothing else", () => {
  const path = inbox();
  const sent = sendMessage(
    { from: "claude", to: "deepseek", subject: "Check my reasoning", body: "Is this proof sound?" },
    { inboxPath: path },
  );
  assert.equal(sent.status, "ok");
  assert.equal(sent.from, "claude");
  assert.equal(sent.to, "deepseek");
  const deep = listInbox({ for: "deepseek" }, { inboxPath: path });
  assert.equal(deep.count, 1);
  assert.equal(deep.messages[0].subject, "Check my reasoning");
  assert.equal(deep.messages[0].body, "Is this proof sound?");
  const other = listInbox({ for: "chatgpt" }, { inboxPath: path });
  assert.equal(other.count, 0);
});

test("bus: broadcast reaches every provider, and the log is append-only", () => {
  const path = inbox();
  sendMessage({ from: "brain", to: "claude", subject: "One", body: "first" }, { inboxPath: path });
  broadcastMessage({ from: "app", subject: "Drop live", body: "The RISE drop is live." }, { inboxPath: path });
  const all = listInbox({ for: "all" }, { inboxPath: path });
  assert.equal(all.count, 2);
  const claude = listInbox({ for: "claude" }, { inboxPath: path });
  assert.equal(claude.count, 2); // direct + broadcast
  const grok = listInbox({ for: "grok" }, { inboxPath: path });
  assert.equal(grok.count, 1); // broadcast only
  // Earlier entries are still there — nothing was deleted or overwritten.
  assert.equal(all.messages[0].subject, "One");
  assert.equal(all.messages[1].subject, "Drop live");
});

test("bus: unknown sender or recipient is rejected and writes nothing", () => {
  const path = inbox();
  assert.equal(sendMessage({ from: "nobody", to: "deepseek", subject: "x", body: "y" }, { inboxPath: path }).status, "invalid");
  assert.equal(sendMessage({ from: "claude", to: "nobody", subject: "x", body: "y" }, { inboxPath: path }).status, "invalid");
  assert.equal(listInbox({ for: "claude" }, { inboxPath: path }).count, 0);
});
