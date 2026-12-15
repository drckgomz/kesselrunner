// Claude accounts: a second Claude subscription runs workers as a pool of its own. Account "a" is Claude Code's
// default config folder (~/.claude, or CLAUDE_CONFIG_DIR where the owner set one); any other account <x> is the config
// folder ~/.claude-<x>, logged in to its own plan (`CLAUDE_CONFIG_DIR=~/.claude-<x> claude auth login`). A task named
// for one (`task new --account b`, `task move <id> --account b`) starts its Claude workers with CLAUDE_CONFIG_DIR set
// to that folder, and each account's usage is metered on its own.
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";

export const DEFAULT = "a";
const NAME = /^[a-z0-9]{1,16}$/;

/** "b" from "B" or "claude-b"; DEFAULT from "", "a" or "default"; null for anything else. */
export function accountName(x) {
  if (x === undefined || x === null) return null;
  const s = String(x).trim().toLowerCase().replace(/^claude-?/, "");
  if (!s || s === DEFAULT || s === "default") return DEFAULT;
  return NAME.test(s) ? s : null;
}

/** The task's account: DEFAULT unless it names another. */
export const accountOf = (t) => accountName(t?.account) ?? DEFAULT;

/** The config folder an account's workers run with, or null for DEFAULT (the environment's own). */
export const accountDir = (name) => (accountName(name) && accountName(name) !== DEFAULT ? join(homedir(), `.claude-${accountName(name)}`) : null);

/** Whether the account can run a worker: its folder exists and holds a login. { ok, err }. */
export function accountReady(name) {
  const dir = accountDir(name);
  if (!dir) return { ok: true };
  if (!existsSync(dir)) return { ok: false, err: `${dir} does not exist (create it and run: CLAUDE_CONFIG_DIR=${dir} claude auth login)` };
  if (!existsSync(join(dir, ".credentials.json"))) return { ok: false, err: `${dir} has no login yet (run: CLAUDE_CONFIG_DIR=${dir} claude auth login)` };
  return { ok: true };
}

/** The account a process runs as, from its CLAUDE_CONFIG_DIR: ~/.claude-<x> is <x>, anything else DEFAULT. */
export function accountOfEnv(env = process.env) {
  const dir = env.CLAUDE_CONFIG_DIR;
  if (!dir) return DEFAULT;
  const m = /^\.claude-([a-z0-9]{1,16})$/.exec(basename(resolve(dir)));
  return m && resolve(dir) === join(homedir(), m[0]) ? m[1] : DEFAULT;
}

/** "Claude" for DEFAULT, "Claude B" for b. */
export const accountTitle = (name) => (accountOf({ account: name }) === DEFAULT ? "Claude" : `Claude ${accountOf({ account: name }).toUpperCase()}`);

/** Where an account's Claude Code keeps its global state (.claude.json): beside its config, or $HOME for DEFAULT. */
export const accountStateFile = (name) => {
  const dir = accountDir(name);
  return dir ? join(dir, ".claude.json") : join(process.env.CLAUDE_CONFIG_DIR || homedir(), ".claude.json");
};
