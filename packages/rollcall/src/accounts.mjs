// Claude accounts, by role: "main" is Claude Code's default config folder (~/.claude, or CLAUDE_CONFIG_DIR where the
// owner set one) and runs everything by default; "spare" is the config folder ~/.claude-b, logged in to a second plan
// for overflow (`CLAUDE_CONFIG_DIR=~/.claude-b claude auth login`). A task named for it (`task new --account spare`,
// `task move <id> --account spare`) starts its Claude workers with CLAUDE_CONFIG_DIR set to that folder, and each
// account's usage is metered on its own. A role is not a person: which login is behind it is read with
// `claude auth status`, never from a folder's name, and a start whose login is not the one pinned is refused.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import * as store from "./store.mjs";

export const DEFAULT = "main";
const SPARE = "spare";

/** "spare" from "spare", "b" or "claude-b"; DEFAULT from "", "main", "a" or "default"; null for anything else. */
export function accountName(x) {
  if (x === undefined || x === null) return null;
  const s = String(x).trim().toLowerCase().replace(/^claude-?/, "");
  if (!s || s === DEFAULT || s === "a" || s === "default") return DEFAULT;
  return s === SPARE || s === "b" ? SPARE : null;
}

/** The task's account: DEFAULT unless it names another. */
export const accountOf = (t) => accountName(t?.account) ?? DEFAULT;

/** The config folder an account's workers run with, or null for DEFAULT (the environment's own). */
export const accountDir = (name) => (accountName(name) === SPARE ? join(homedir(), ".claude-b") : null);

/** The login behind an account, as `claude auth status` reports it: { loggedIn, orgId, email } or null. */
function loginOf(name, bin) {
  const dir = accountDir(name);
  const r = spawnSync(bin, ["auth", "status"], { encoding: "utf8", timeout: 20_000, env: dir ? { ...process.env, CLAUDE_CONFIG_DIR: dir } : process.env });
  try { return JSON.parse(r.stdout); } catch { return null; }
}

const PINS = () => join(store.home(), "accounts.json");
const pins = () => { try { return JSON.parse(readFileSync(PINS(), "utf8")) ?? {}; } catch { return {}; } };
/** Whether `name` has a pinned login. */
export const isPinned = (name) => !!pins()[accountName(name) ?? DEFAULT];
/** Pins the login now behind `name` as its own (the first start does, `rollcall account pin` after a change you meant). */
export function pinAccount(name, bin = "claude") {
  const l = loginOf(name, bin);
  if (!l?.loggedIn || !l.orgId) return false;
  mkdirSync(store.home(), { recursive: true });
  writeFileSync(PINS(), JSON.stringify({ ...pins(), [accountName(name)]: l.orgId }));
  return true;
}

/**
 * Whether a worker may start on the account: it is not logged out, and is the login rollcall pinned for that role (the first
 * start pins what it finds). { ok, err }. A refusal names no identity (the message goes to notices) and never picks
 * another account: the owner decides.
 */
export function accountGate(name, bin = "claude") {
  const role = accountName(name) ?? DEFAULT;
  const l = loginOf(role, bin);
  // A probe that says nothing (no such command, no JSON) is no evidence: only a login that says it is out refuses a start.
  if (!l) return { ok: true };
  if (!l.loggedIn) return { ok: false, err: `the ${role} account is not logged in (the owner logs in; rollcall never does)` };
  const pinned = pins()[role];
  if (!pinned) pinAccount(role, bin);
  else if (pinned !== l.orgId) return { ok: false, err: `the ${role} account's login belongs to another account than the one rollcall pinned for it; no worker starts on it or on another until the owner checks, then runs: rollcall account pin ${role}` };
  return { ok: true };
}

/** The account a process runs as, from its CLAUDE_CONFIG_DIR: ~/.claude-<x> is <x>, anything else DEFAULT. */
export function accountOfEnv(env = process.env) {
  const dir = env.CLAUDE_CONFIG_DIR;
  if (!dir) return DEFAULT;
  return resolve(dir) === join(homedir(), ".claude-b") ? SPARE : DEFAULT;
}

/** "Claude" for DEFAULT, "Claude spare" for the spare. */
export const accountTitle = (name) => (accountOf({ account: name }) === DEFAULT ? "Claude" : `Claude ${accountOf({ account: name })}`);

/** Where an account's Claude Code keeps its global state (.claude.json): beside its config, or $HOME for DEFAULT. */
export const accountStateFile = (name) => {
  const dir = accountDir(name);
  return dir ? join(dir, ".claude.json") : join(process.env.CLAUDE_CONFIG_DIR || homedir(), ".claude.json");
};
