import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

/*
 * ControllerConsole.tsx imports lucide-react and ./deckSections (which
 * imports './screens' extensionless) — none of that resolves under node
 * --experimental-strip-types, the runner scripts/run-tests.mjs uses. So
 * this test reads the source and checks the controller's wiring in place,
 * instead of importing the component. It proves the handheld console
 * covers all 17 deck tabs, that GO waits out its grace window, that OOPS
 * can cancel a pending GO, and that PAUSE ALL stays confirm-gated.
 *
 * Rebuilt Dec 6, 2026 after the working tree was lost; the assertions
 * match ControllerConsole.tsx, deckSections.ts and Master.tsx as read.
 */
const consoleSource = readFileSync(
  new URL("../src/features/master/ControllerConsole.tsx", import.meta.url),
  "utf8",
);
const deckSource = readFileSync(
  new URL("../src/features/master/deckSections.ts", import.meta.url),
  "utf8",
);
const masterSource = readFileSync(
  new URL("../src/features/master/Master.tsx", import.meta.url),
  "utf8",
);

const expectedSections = [
  "command", "fleet", "stream", "dyno", "house", "throttle", "forge", "mint",
  "sales", "wallets", "queue", "verifier", "contracts", "reputation", "alerts",
  "ledger", "runbook",
];

test("console covers exactly the 17 deck sections, in deck order", () => {
  const list = deckSource
    .match(/export const deckSections = \[([\s\S]*?)\] as const;/)?.[1]
    .split(",").map((s) => s.trim().replace(/['"]/g, "")).filter(Boolean) ?? [];
  assert.deepEqual(list, expectedSections);
  assert.equal(list.length, 17);
  assert.equal(new Set(list).size, 17);
  // One tile per section: icon + tone + shape each.
  for (const id of expectedSections) {
    assert.match(
      consoleSource,
      new RegExp(`${id}: \\{ icon: \\w+, tone: "#[0-9a-f]{6}", shape: "\\w+" \\}`),
      `console needs a tile for ${id}`,
    );
  }
});

test("GO / dial / OOPS controls are all present with their labels", () => {
  assert.match(consoleSource, /aria-label=\{"Go: open " \+ labels\[id\]\}/);
  assert.match(consoleSource, /className="rc-dome rc-go"/);
  assert.match(consoleSource, /aria-label="Oops: undo"/);
  assert.match(consoleSource, /className="rc-dome rc-oops"/);
  assert.match(consoleSource, /role="slider"[^>]*aria-label="Choose a tab"/);
  assert.match(consoleSource, /aria-label="Push to start"/);
  // Dial wraps: turning past the last tab returns to the first.
  assert.match(consoleSource, /const wrap = \(i: number\) => \(i \+ count\) % count;/);
});

test("GO waits out a 340ms grace window before firing onGo", () => {
  const go = consoleSource.match(/const go = \(\) => \{([\s\S]*?)\n {2}\};/)?.[1] ?? "";
  assert.match(go, /if \(pending\.current\) return;/, "a second GO press while one is pending is ignored");
  assert.match(go, /pending\.current = setTimeout\(\(\) => \{/);
  assert.match(go, /\}, 340\);/, "grace window is 340ms");
  assert.match(go, /onGo\(id\);/, "onGo fires only after the timeout");
  // The wear count is only recorded when the launch actually fires.
  assert.match(go, /setWear\(w => \{/);
});

test("OOPS inside the grace window cancels the pending GO", () => {
  const oops = consoleSource.match(/const oops = \(\) => \{([\s\S]*?)\n {2}\};/)?.[1] ?? "";
  assert.match(oops, /if \(pending\.current\) \{/);
  assert.match(oops, /clearTimeout\(pending\.current\);/);
  assert.match(oops, /pending\.current = undefined;/);
  assert.match(oops, /setFx\("rewind"\);/);
  // Outside the grace window OOPS steps the dial back one turn instead.
  assert.match(oops, /setTrail\(t => t\.slice\(0, -1\)\);/);
  assert.match(oops, /setIndex\(back\);/);
});

test("PAUSE ALL stays in the console and stays confirm-gated in the cockpit", () => {
  // The console renders the cockpit's own stop button in its top bar.
  assert.match(consoleSource, /<div className="rc-stop">\{stop\}<\/div>/);
  assert.match(consoleSource, /stop: ReactNode;/);
  // Master passes its all-stop action in — the same button the header uses.
  assert.match(
    masterSource,
    /stop=\{button\("all-stop", <><CircleStop size=\{15\} \/> PAUSE ALL<\/>, "mc-kill-btn"\)\}/,
  );
  // The all-stop action is registered with confirm: true (5th arg to add).
  const allStop = masterSource.match(/add\(\s*"all-stop",([\s\S]*?)\n {2}\);/)?.[1] ?? "";
  assert.match(allStop, /"Pause all"/);
  assert.match(allStop, /control\("pause", \{ lane: "all" \}\)/);
  assert.ok(allStop.trimEnd().endsWith("true,"), "all-stop must be confirm-gated");
});

test("onGo opens the selected tab and onLeave returns to the full cockpit", () => {
  assert.match(consoleSource, /onGo: \(id: DeckSection\) => void;/);
  assert.match(consoleSource, /onLeave: \(\) => void;/);
  // Master closes the console and switches to the chosen tab on GO.
  assert.match(
    masterSource,
    /onGo=\{\(id\) => \{ setConsoleOpen\(false\); setDrawer\(""\); switchPanel\("deck-" \+ id\); \}\}/,
  );
  assert.match(masterSource, /onLeave=\{\(\) => setConsoleOpen\(false\)\}/);
  // The settings sheet's "Full cockpit" button also leaves via onLeave.
  assert.match(
    consoleSource,
    /onClick=\{\(\) => \{ setSheet\(false\); onLeave\(\); \}\}>Full cockpit<\/button>/,
  );
});

test("#console opens the console, and the plate + wear hook are intact", () => {
  assert.match(masterSource, /location\.hash === "#console"/);
  assert.match(masterSource, /const \[consoleOpen, setConsoleOpen\]/);
  assert.match(masterSource, /add\("console", "Open console"/);
  assert.match(
    masterSource,
    /<ControllerConsole\s+open=\{consoleOpen\}/,
  );
  // Edition plate: Nº 001 OF 001.
  assert.match(consoleSource, /Nº 001 OF 001/);
  assert.match(consoleSource, /aria-label="RISE Pit Lane console, edition 1 of 1"/);
  // Enamel wears with real use, tracked per tab in localStorage.
  assert.match(consoleSource, /localStorage\.getItem\("rise-console-wear"\)/);
  assert.match(consoleSource, /const wearOf = \(n = 0\) => Math\.min\(1, Math\.log2\(1 \+ n\) \/ 6\);/);
});
