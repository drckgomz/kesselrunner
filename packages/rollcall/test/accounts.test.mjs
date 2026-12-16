// A second Claude account as a worker pool: its config folder in the worker's launch script, its usage metered apart.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { accountDir, accountName, accountOf, accountOfEnv, accountTitle } from "../src/accounts.mjs";
import { writeLaunch } from "../src/harness/claude.mjs";
import { isUsage, kindName } from "../src/trouble.mjs";
import { recordClaude, usageLine, usageOf } from "../src/usage.mjs";

test("account names: a is the default config, b is ~/.claude-b", () => {
  assert.equal(accountName("B"), "b");
  assert.equal(accountName("claude-b"), "b");
  assert.equal(accountName("a"), "a");
  assert.equal(accountName(""), "a");
  assert.equal(accountName("../x"), null);
  assert.equal(accountOf({}), "a");
  assert.equal(accountOf({ account: "b" }), "b");
  assert.equal(accountDir("a"), null);
  assert.equal(accountDir("b"), join(homedir(), ".claude-b"));
  assert.equal(accountTitle("b"), "Claude B");
  assert.equal(accountOfEnv({}), "a");
  assert.equal(accountOfEnv({ CLAUDE_CONFIG_DIR: join(homedir(), ".claude-b") }), "b");
  assert.equal(accountOfEnv({ CLAUDE_CONFIG_DIR: join(homedir(), ".claude-b/") }), "b");
  assert.equal(accountOfEnv({ CLAUDE_CONFIG_DIR: "/elsewhere/.claude-b" }), "a");
  assert.equal(accountOfEnv({ CLAUDE_CONFIG_DIR: join(homedir(), ".claude") }), "a");
});

test("a task on account b launches with CLAUDE_CONFIG_DIR; one on a does not", (t) => {
  const home = mkdtempSync(join(tmpdir(), "rc-acct-"));
  process.env.ROLLCALL_HOME = home;
  t.after(() => { delete process.env.ROLLCALL_HOME; rmSync(home, { recursive: true, force: true }); });
  const base = { home: "venator", repo: { main: home, name: "x" }, worktree: home, sessions: [] };
  for (const [id, account, want] of [["t1", undefined, false], ["t2", "b", true]]) {
    const { script } = writeLaunch({ ...base, id, ...(account ? { account } : {}) }, { prompt: "hi" });
    const text = readFileSync(script, "utf8");
    assert.equal(text.includes(`export CLAUDE_CONFIG_DIR='${join(homedir(), ".claude-b")}'`), want, text);
    // The variable is set before claude starts.
    if (want) assert.ok(text.indexOf("CLAUDE_CONFIG_DIR") < text.indexOf("--session-id"));
  }
});

test("each Claude account's usage is its own, and the line shows both", (t) => {
  const home = mkdtempSync(join(tmpdir(), "rc-usage-"));
  process.env.ROLLCALL_HOME = home;
  t.after(() => { delete process.env.ROLLCALL_HOME; rmSync(home, { recursive: true, force: true }); });
  const now = Date.now();
  const lim = (p5, pw) => ({ five_hour: { used_percentage: p5, resets_at: now / 1000 + 3600 }, seven_day: { used_percentage: pw, resets_at: now / 1000 + 86400 } });
  recordClaude(lim(40, 70), now, "a");
  recordClaude(lim(3, 1), now, "b");
  const u = usageOf(now);
  assert.equal(u.claude.fiveHour.pct, 40);
  assert.equal(u.claudeAccounts.b.fiveHour.pct, 3);
  assert.equal(usageLine(now), "Claude 5h 40% · wk 70% | Claude B 5h 3% · wk 1%");
});

test("account b's usage limit is a blocker of its own", () => {
  assert.ok(isUsage("usage-claude-b"));
  assert.ok(!isUsage("usage-claude-../"));
  assert.equal(kindName("usage-claude-b"), "Claude B's usage limit");
  assert.equal(kindName("usage-codex"), "Codex's usage limit");
});
