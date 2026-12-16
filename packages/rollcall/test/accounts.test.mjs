// Two Claude accounts by role: main (the default config) and spare (~/.claude-b). The config folder in the worker's
// launch script, usage metered apart, and a start refused (never redirected) when a login is not what rollcall pinned.
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { accountDir, accountGate, accountName, accountOf, accountOfEnv, accountTitle } from "../src/accounts.mjs";
import { writeLaunch } from "../src/harness/claude.mjs";
import { isUsage, kindName } from "../src/trouble.mjs";
import { launchHarness, usageKind } from "../src/supervisor.mjs";
import { recordClaude, usageLine, usageOf } from "../src/usage.mjs";

const temp = (t, prefix) => {
  const home = mkdtempSync(join(tmpdir(), prefix));
  process.env.ROLLCALL_HOME = home;
  t.after(() => { delete process.env.ROLLCALL_HOME; rmSync(home, { recursive: true, force: true }); });
  return home;
};

test("accounts are named by role: main is the default config, spare is ~/.claude-b", () => {
  assert.equal(accountName("spare"), "spare");
  assert.equal(accountName("Main"), "main");
  assert.equal(accountName(""), "main");
  assert.equal(accountName("../x"), null);
  assert.equal(accountName("b"), "spare"); // the old name still lands on the same folder
  assert.equal(accountOf({}), "main");
  assert.equal(accountOf({ account: "spare" }), "spare");
  assert.equal(accountDir("main"), null);
  assert.equal(accountDir("spare"), join(homedir(), ".claude-b"));
  assert.equal(accountTitle("spare"), "Claude spare");
  assert.equal(accountOfEnv({}), "main");
  assert.equal(accountOfEnv({ CLAUDE_CONFIG_DIR: join(homedir(), ".claude-b/") }), "spare");
  assert.equal(accountOfEnv({ CLAUDE_CONFIG_DIR: "/elsewhere/.claude-b" }), "main");
});

test("a task on the spare account launches with CLAUDE_CONFIG_DIR; one on main does not", (t) => {
  const home = temp(t, "rc-acct-");
  const base = { home: "venator", repo: { main: home, name: "x" }, worktree: home, sessions: [] };
  for (const [id, account, want] of [["t1", undefined, false], ["t2", "spare", true]]) {
    const { script } = writeLaunch({ ...base, id, ...(account ? { account } : {}) }, { prompt: "hi" });
    const text = readFileSync(script, "utf8");
    assert.equal(text.includes(`export CLAUDE_CONFIG_DIR='${join(homedir(), ".claude-b")}'`), want, text);
    if (want) assert.ok(text.indexOf("CLAUDE_CONFIG_DIR") < text.indexOf("--session-id"));
  }
});

test("each account's usage is its own, and the spare's last known reading stays after it goes stale", (t) => {
  temp(t, "rc-usage-");
  const now = Date.now();
  const lim = (p5, pw) => ({ five_hour: { used_percentage: p5, resets_at: now / 1000 + 90 * 3600 }, seven_day: { used_percentage: pw, resets_at: now / 1000 + 96 * 3600 } });
  recordClaude(lim(40, 70), now, "main");
  recordClaude(lim(3, 76), now, "spare");
  const u = usageOf(now);
  assert.equal(u.claude.fiveHour.pct, 40);
  assert.equal(u.claudeAccounts.spare.weekly.pct, 76);
  assert.equal(usageLine(now), "Claude 5h 40% · wk 70% | Claude spare 5h 3% · wk 76%");
  // A day on with no spare worker: main's reading is dropped as old, the spare's last known one is still shown.
  const later = usageOf(now + 24 * 3600_000);
  assert.equal(later.claude, null);
  assert.equal(later.claudeAccounts.spare.weekly.pct, 76);
  assert.equal(later.claudeAccounts.spare.at, now);
});

test("a spare worker's turn end and limit stop only the spare's blocker", () => {
  assert.equal(usageKind({ account: "spare" }), "usage-claude-spare");
  assert.equal(usageKind({}), "usage");
  assert.equal(usageKind({ harness: "codex", account: "spare" }), "usage-codex");
  assert.ok(isUsage("usage-claude-spare"));
  assert.ok(!isUsage("usage-claude-../"));
  assert.equal(kindName("usage-claude-spare"), "Claude spare's usage limit");
});

test("a start is refused, never redirected, when a login is missing or is not the one pinned", (t) => {
  const home = temp(t, "rc-gate-");
  const fake = join(home, "claude");
  writeFileSync(fake, '#!/bin/sh\necho "$FAKE_STATUS"\n');
  chmodSync(fake, 0o755);
  const status = (orgId, loggedIn = true) => { process.env.FAKE_STATUS = JSON.stringify({ loggedIn, orgId, email: "someone@example.com" }); };
  t.after(() => delete process.env.FAKE_STATUS);
  status("org-1");
  assert.deepEqual(accountGate("main", fake), { ok: true }); // the first start pins what it finds
  assert.equal(JSON.parse(readFileSync(join(home, "accounts.json"), "utf8")).main, "org-1");
  assert.deepEqual(accountGate("main", fake), { ok: true });
  status("org-2"); // the folder's login was swapped
  const swapped = accountGate("main", fake);
  assert.equal(swapped.ok, false);
  assert.match(swapped.err, /another account/);
  assert.ok(!swapped.err.includes("someone@example.com") && !swapped.err.includes("org-"), "no identity in the message");
  status("org-1", false);
  assert.match(accountGate("main", fake).err, /not logged in/);
  // A probe that says nothing proves no identity: a pinned role and the spare refuse; an unpinned main stays compatible.
  writeFileSync(fake, "#!/bin/sh\nexit 1\n");
  assert.match(accountGate("main", fake).err, /could not be read/);
  assert.match(accountGate("spare", fake).err, /could not be read/);
  rmSync(join(home, "accounts.json"));
  assert.deepEqual(accountGate("main", fake), { ok: true });
});

test("a start's harness is the resumed session's own, in both directions", () => {
  const sessions = [{ id: "c1" }, { id: "x1", harness: "codex" }];
  assert.equal(launchHarness({ harness: "codex", sessions }, true, "c1"), "claude");
  assert.equal(launchHarness({ harness: "claude", sessions }, true, "x1"), "codex");
  assert.equal(launchHarness({ harness: "codex", sessions }, false), "codex");
  assert.equal(launchHarness({ sessions }, true), "codex"); // the last session
});
