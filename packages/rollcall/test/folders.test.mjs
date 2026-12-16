// Done when: a task declares its folders (task new/set --folders), and rollcall refuses a claim, or another
// task's folders, that overlap an open task's; a closed task frees its folders.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { scopesOverlap } from "../src/glob.mjs";
import { sandbox } from "./helpers.mjs";

test("scopesOverlap: a folder holds what is inside it; siblings and unrelated globs do not clash", () => {
  assert.equal(scopesOverlap(["src/api"], ["src/api/v1/**"]), true);
  assert.equal(scopesOverlap(["src/**"], ["src/api/x.js"]), true);
  assert.equal(scopesOverlap(["src/{a,b}/**"], ["src/b"]), true);
  assert.equal(scopesOverlap(["**"], ["docs"]), true);
  assert.equal(scopesOverlap(["src/api"], ["src/apix"]), false);
  assert.equal(scopesOverlap(["src/a/**"], ["docs/**"]), false);
});

test("a claim, or another task's folders, overlapping an open task's folders is refused until that task closes", (t) => {
  const sb = sandbox(t);
  const sup = sb.session(sb.root);
  sup.start();
  assert.equal(sup.cli(["supervise", "alpha"]).code, 0);
  const one = sup.cli(["task", "new", "api work", "--repo", sb.main, "--folders", "src/api,docs/api.md"]);
  assert.equal(one.code, 0, one.stderr);
  const two = sup.cli(["task", "new", "ui work", "--repo", sb.main, "--folders", "src/ui"]);
  assert.equal(two.code, 0, two.stderr);

  const clash = sup.cli(["task", "new", "more api", "--repo", sb.main, "--folders", "src/api/v2/**"]);
  assert.notEqual(clash.code, 0);
  assert.match(clash.stderr, /overlaps t1's folders/);
  assert.match(sup.cli(["task", "set", "t2", "--folders", "src/api"]).stderr, /overlaps t1's folders/);

  // A session in t2's worktree claims inside t1's folders: refused; inside its own: fine.
  const w = join(sb.main, ".claude/worktrees/ui-work");
  const ui = sb.session(w);
  ui.start();
  sup.cli(["task", "set", "t2", "--folders", "src/ui"]);
  const bad = ui.cli(["claim", "touch the api", "--scope", "src/api/**"], { env: { ROLLCALL_TASK: "alpha:t2" } });
  assert.notEqual(bad.code, 0);
  assert.match(bad.stderr, /overlaps t1's folders/);
  assert.equal(ui.cli(["claim", "ui", "--scope", "src/ui/**"], { env: { ROLLCALL_TASK: "alpha:t2" } }).code, 0);

  assert.equal(sup.cli(["task", "set", "t1", "--state", "closed"]).code, 0);
  assert.equal(sup.cli(["task", "set", "t2", "--folders", "src/api"]).code, 0);
});
