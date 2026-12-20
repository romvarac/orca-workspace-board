# Dev and Prod Branches Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cards track the request into the repo's default branch (prod) only, and show whether
the feature branch is already in the team's dev branch, moving to Testing when it is.

**Architecture:** A shared `readDefaultBranch` names prod per repo. The PR/MR readers pick the
request whose target is that branch instead of the newest one. A new `worker/env-status.mjs`
resolves the dev branch from a plugin setting and asks `gh`/`glab` whether the feature's own
commits are all in dev, with small responses only (no diffs). A pure rule `applyOnDev` moves the
card. The result rides on each workspace sent to the panel as `ws.dev`. While a card is on dev,
"No PR yet" stays quiet; after two days on dev with no prod request it shows in Needs attention.

**Tech Stack:** Plain ES modules, Node's `node:test`, Orca plugin API 1, `gh` and `glab` CLIs.

**Spec:** `docs/superpowers/plans/2026-12-20-software-factory-roadmap.md` (Plan 1 row) and this
file's Global Constraints.

## Global Constraints

- Network use stays `gh` and `glab` only, with the person's own sign-in. No `git fetch`.
- Prod is always the repo's default branch (`default_branch` / `defaultBranchRef`). No setting.
- Dev branch setting, `devBranch` (plugin setting, string): `""` = off (default), `"auto"` = the
  one remote branch whose name ends in `dev` and has no `/` (as the `merge-branch` skill finds it,
  e.g. `shop-dev`, `xxdev`), anything else = that exact branch name.
- **Own commits** are the feature's non-merge commits (one parent) that the default branch lacks.
  Merge commits are left out, so syncing the feature with master (`merge-branch`, which merges
  master in) does not count as new work. **On dev** means: the feature has at least one own
  commit, and every own commit is in the dev branch. A branch with no own commits is never on dev.
- Detection assumes dev receives merge commits (as `merge-branch dev` does). A squash merge into
  dev is not detected; the README says so. A rebase of the feature after it reached dev gives its
  commits new SHAs, so it shows as `new commits` until it reaches dev again; the README says so.
- Every API reply read for dev status is small: commit SHAs only, through `--jq` on GitHub, and
  commit lists (no diffs) and branch objects on GitLab. Never diffs in stdout: on GitHub `--jq`
  keeps stdout to SHAs, but `gh` still downloads the whole compare reply (file patches included),
  so stdout stays small and bandwidth does not (`run()` caps output at 1 MiB, `worker/cli.mjs:25`).
  GitHub's compare lists at most 250 commits; a feature with more own commits than that is out of
  scope.
- Dev status is read only for workspaces that `wantsDev` (Task 4): a card in In progress, In
  review or Testing on a board with `autoDev` on. Why: `pollPrs` checks up to 60 workspaces every
  3 minutes; at 4 GitHub calls each (2 for the PR, 2 compares) that is 4,800 calls an hour for all
  of them, at GitHub's 5,000-an-hour limit. Todo and Done cards, the bulk, cost nothing extra.
- Any branch name put into an API path or query passes `isSafeBranch` and `encodeURIComponent`.
- Board rule `autoDev` defaults to on, like `autoReview`/`autoMerged`, and has its own checkbox.
- A dev lookup failure never breaks PR/MR polling: log it, keep the previous `dev`. A 404 on the
  feature branch means "not pushed", not an error.
- Unchanged by design, and stated in the README: dependent tasks unblock only on the prod merge
  (`dependencies.mjs:36`); "No PR yet" means no request into the default branch, and stays
  quiet while the branch is on dev (Task 6).
- No migration: cards the old bug already moved to Done (a dev merge counted as merged) stay
  there; the README says to drag them back.
- Commit messages: `<type>: <description>` (feat, fix, refactor, docs, test, chore).
- `make check` passes after every task.

## Review Focus

- A branch with an MR into dev updated after its MR into master: the card shows the master MR
  (Tasks 1, 2).
- A brand-new branch cut from master, while dev already contains master: not on dev, card stays
  in In progress (Task 3 test).
- Merged to dev, new commits pushed, merged to dev again: the card moves to Testing a second time
  (Task 3 sequence test feeding Task 4).
- `devBranch: "auto"` with `shop-dev` and `shopdev`, or with a feature named `feat/add-dev`: the
  first asks for the setting, the second is ignored (Task 3 tests).
- Fix it right after Orca starts, or on a branch whose prod MR is merged: it reads the open prod
  request, or says there is none (Task 2).
- On dev, then master merged into the feature (`merge-branch` sync) and pushed: still `dev ✓`,
  not `new commits` (Task 3 test).
- A card in Todo or Done makes no dev calls; a card dragged from Testing to Done loses its dev
  line (Task 4).
- On dev for three days with no prod request: one Needs attention row, "On dev 3 days, no prod
  request", and no "No PR yet" or "stuck" row for the same card (Task 6).

---

### Task 1: Default branch, and GitLab cards follow the MR into it

**Files:**
- Create: `worker/default-branch.mjs`
- Modify: `worker/mr-status.mjs` (`LATEST_MR`, `readMr`)
- Test: `test/board-state.test.mjs`

**Interfaces:**
- Produces:
  - `readDefaultBranch(ws, provider: 'github' | 'gitlab'): Promise<string>`, cached per `ws.id`
    for the worker's life; GitLab `glab api projects/:id` → `default_branch`, GitHub
    `gh repo view --json defaultBranchRef --jq .defaultBranchRef.name`; throws
    `new Error('No default branch for <ws.name>')` when empty.
  - `pickProdMr(list: object[], defaultBranch: string): object | null` (list newest first).

- [ ] **Step 1: Write the failing tests**

```js
test('prod MR skips a newer MR into the dev branch', () => {
  const list = [{ iid: 9, target_branch: 'shop-dev' }, { iid: 7, target_branch: 'master' }]
  assert.equal(pickProdMr(list, 'master').iid, 7)
})

test('no prod MR when the branch only has an MR into dev', () => {
  assert.equal(pickProdMr([{ iid: 9, target_branch: 'shop-dev' }], 'master'), null)
  assert.equal(pickProdMr([], 'master'), null)
})
```

- [ ] **Step 2: Run them and see them fail**

Run: `node --test test/board-state.test.mjs`
Expected: FAIL, `pickProdMr` is not exported.

- [ ] **Step 3: Implement**

`pickProdMr` returns the first entry with `target_branch === defaultBranch`, else null.
`readMr`: list query `per_page=20` (still newest first); `readDefaultBranch(ws, 'gitlab')`; pick;
fetch the picked MR's own page when open, as today.

- [ ] **Step 4: Run the tests and see them pass**

Run: `node --test test/board-state.test.mjs`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add worker/default-branch.mjs worker/mr-status.mjs test/board-state.test.mjs
git commit -m "fix: GitLab cards follow the merge request into the default branch"
```

### Task 2: GitHub cards follow the PR into the default branch, and Fix it reads the open prod request

**Files:**
- Modify: `worker/pr-status.mjs` (`readPr`)
- Modify: `worker/feedback.mjs` (`readFeedback`, `readGithub`, `readGitlab`)
- Modify: `worker/handlers/review.mjs:125` (`fix.prepare`)
- Test: `test/board-state.test.mjs`

**Interfaces:**
- Consumes: `readDefaultBranch` (Task 1); `readReview(ws)` from `review-status.mjs`.
- Produces: `pickProdPr(list: object[], defaultBranch: string): object | null`;
  `readFeedback(ws, provider, number: number | null)`, which returns `noRequest(kind)` for `null`
  without calling any tool.

- [ ] **Step 1: Write the failing tests**

```js
test('prod PR skips a newer PR into the dev branch', () => {
  const list = [{ number: 12, baseRefName: 'shop-dev' }, { number: 10, baseRefName: 'main' }]
  assert.equal(pickProdPr(list, 'main').number, 10)
})

test('no prod PR when the branch only has a PR into dev', () => {
  assert.equal(pickProdPr([{ number: 12, baseRefName: 'shop-dev' }], 'main'), null)
})
```

- [ ] **Step 2: Run them and see them fail**

Run: `node --test test/board-state.test.mjs`
Expected: FAIL, `pickProdPr` is not exported.

- [ ] **Step 3: Implement**

`readPr`: light list `gh pr list --head <ws.branch> --state all --limit 20 --json number,baseRefName`
(newest first), `pickProdPr`, then `gh pr view <number> --json <GH_FIELDS>` for the picked one
only; none picked → `null`. Note in a comment that `--head` takes the local branch name, which is
how Orca names worktree branches, and that it matches by branch name across forks, so a fork's
PR with the same branch name is dropped by `isCrossRepository` (agents push to the repo itself).

`fix.prepare`: take `prCache.get(ws.id)?.pr`; if it is not `OPEN`, call `readReview(ws)` first
(this also covers the empty cache after startup); pass its number only when that request is
`OPEN`, else `null`. `readGithub` uses `gh pr view <number> --json ...`; `readGitlab` drops its
own list query and uses the iid it is given.

- [ ] **Step 4: Run all tests**

Run: `make check`
Expected: validate, page check and all tests pass.

- [ ] **Step 5: Commit**

```bash
git add worker/pr-status.mjs worker/feedback.mjs worker/handlers/review.mjs test/board-state.test.mjs
git commit -m "fix: GitHub cards and Fix it use the open request into the default branch"
```

### Task 3: Read whether a branch is on dev

**Files:**
- Create: `worker/env-status.mjs`
- Modify: `orca-plugin.json` (`contributes.settings`)
- Create: `test/env-status.test.mjs` (imports only `../worker/env-status.mjs`, so plain `node --test` runs it)

**Interfaces:**
- Consumes: `readDefaultBranch` (Task 1); `run`, `findTool`, `toolError` from `cli.mjs`.
- Produces:
  - `isSafeBranch(name: string): boolean` — `/^[A-Za-z0-9._\/-]{1,200}$/` and no `..`.
  - `resolveDevBranch(setting: string, branches: string[], ownBranch: string): { branch: string | null, problem: '' | 'none' | 'several', candidates: string[] }`
  - `type Check = { pushed: boolean, hasOwnCommits: boolean, onDev: boolean, newCommits: number }`
  - `toCheck(own: string[], notInDev: string[]): Check` — `own`: the feature's own commit SHAs
    (see Global Constraints); `notInDev`: SHAs on the feature that dev lacks, merge commits
    included. `newCommits` = own SHAs also in `notInDev`; `onDev` = that is 0; `pushed: true`.
  - `nextDev(prev: Dev | null, branch: string, check: Check, now: number): Dev`
  - `parseShas(stdout: string): string[]` — one 40-hex SHA per line, as `gh --jq` prints; blank
    output is `[]`; throws on any other line.
  - `readDev(ws, provider: 'github' | 'gitlab', setting: string, prev: Dev | null): Promise<Dev | null>` (null when the setting is `""`)
  - `type Dev = { branch: string | null, state: 'on' | 'stale' | 'off' | 'unpushed' | 'unknown', newCommits: number | null, since: number, problem: '' | 'none' | 'several', candidates: string[] }`
  - `DEV_BRANCH_TTL_MS = 30 * 60 * 1000`

- [ ] **Step 1: Write the failing tests** (`test/env-status.test.mjs`)

```js
const check = (over) => ({ pushed: true, hasOwnCommits: true, onDev: true, newCommits: 0, ...over })

test('auto finds the one branch ending in dev', () => {
  assert.deepEqual(resolveDevBranch('auto', ['master', 'shop-dev', 'feat/x'], 'feat/x'), { branch: 'shop-dev', problem: '', candidates: ['shop-dev'] })
})
test('auto refuses to guess between two dev branches', () => {
  const r = resolveDevBranch('auto', ['shop-dev', 'shopdev'], 'feat/x')
  assert.equal(r.branch, null); assert.equal(r.problem, 'several'); assert.deepEqual(r.candidates, ['shop-dev', 'shopdev'])
})
test('auto ignores the workspace branch and branches with a slash', () => {
  assert.equal(resolveDevBranch('auto', ['shop-dev', 'feat/add-dev', 'add-dev'], 'add-dev').branch, 'shop-dev')
})
test('auto with no dev branch says none', () => {
  assert.equal(resolveDevBranch('auto', ['master'], 'feat/x').problem, 'none')
})
test('an exact setting is used as given', () => {
  assert.equal(resolveDevBranch('staging-dev', [], 'feat/x').branch, 'staging-dev')
})
test('branch names with spaces, query characters or .. are refused', () => {
  assert.equal(isSafeBranch('shop-dev'), true)
  assert.equal(isSafeBranch('a b'), false)
  assert.equal(isSafeBranch('x&y'), false)
  assert.equal(isSafeBranch('a..b'), false)
})
test('a new branch with no commits of its own is not on dev', () => {
  assert.equal(nextDev(null, 'shop-dev', check({ hasOwnCommits: false }), 100).state, 'off')
})
test('an unpushed branch says so', () => {
  assert.equal(nextDev(null, 'shop-dev', check({ pushed: false }), 100).state, 'unpushed')
})
test('on dev keeps the time it was first seen while it stays on dev', () => {
  const on = nextDev(null, 'shop-dev', check(), 100)
  assert.equal(on.state, 'on'); assert.equal(on.since, 100)
  assert.equal(nextDev(on, 'shop-dev', check(), 200).since, 100)
})
test('new commits after dev show as stale, and a second merge to dev is a new arrival', () => {
  const on = nextDev(null, 'shop-dev', check(), 100)
  const stale = nextDev(on, 'shop-dev', check({ onDev: false, newCommits: 2 }), 200)
  assert.equal(stale.state, 'stale'); assert.equal(stale.newCommits, 2)
  const again = nextDev(stale, 'shop-dev', check(), 300)
  assert.equal(again.state, 'on'); assert.equal(again.since, 300)
})
test('a branch never on dev is off', () => {
  assert.equal(nextDev(null, 'shop-dev', check({ onDev: false, newCommits: 5 }), 100).state, 'off')
})
const A = 'a'.repeat(40), B = 'b'.repeat(40), M = 'c'.repeat(40)
test('SHAs are read from gh --jq output', () => {
  assert.deepEqual(parseShas(`${A}\n${B}\n`), [A, B])
  assert.deepEqual(parseShas(''), [])
  assert.throws(() => parseShas('{"message":"Not Found"}'))
})
test('own commits all in dev is on dev', () => {
  assert.deepEqual(toCheck([A, B], []), { pushed: true, hasOwnCommits: true, onDev: true, newCommits: 0 })
})
test('syncing master into the feature after dev keeps it on dev', () => {
  // M is the merge commit from master: dev lacks it, but it is not an own commit.
  assert.equal(toCheck([A, B], [M]).onDev, true)
})
test('an own commit dev lacks counts as new', () => {
  const c = toCheck([A, B], [B, M])
  assert.equal(c.onDev, false); assert.equal(c.newCommits, 1)
})
test('no own commits is not on dev', () => {
  assert.equal(toCheck([], [M]).hasOwnCommits, false)
})
```

- [ ] **Step 2: Run them and see them fail**

Run: `node --test test/env-status.test.mjs`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement the pure functions**

`nextDev` order: not pushed → `unpushed`; no own commits → `off`; on dev → `on`, keeping
`prev.since` only when `prev.state === 'on'` on the same branch, else `since = now`; not on dev
after `on`/`stale` on the same branch → `stale` with `newCommits`; else `off`.

- [ ] **Step 4: Implement `readDev`**

Resolve the dev branch: `""` → return null. For `auto`, list branches once per `ws.project` per
`DEV_BRANCH_TTL_MS` (module cache), then `resolveDevBranch`. A problem returns
`{ state: 'unknown', problem, candidates, ... }` with no further call. An unsafe name throws
`new Error('Unsafe dev branch name')`. `default = readDefaultBranch(ws, provider)`.

Then read `own` and `notInDev` and return `toCheck(own, notInDev)`; a 404 → `{ pushed: false, ... }`.

| | Branch list (`auto` only) | `own` (404 → `pushed: false`) | `notInDev` |
|---|---|---|---|
| GitHub | `gh api --paginate 'repos/{owner}/{repo}/branches?per_page=100' --jq '.[].name'` | `gh api 'repos/{owner}/{repo}/compare/<enc default>...{branch}' --jq '.commits[] \| select(.parents \| length == 1) \| .sha'` → `parseShas` | `gh api 'repos/{owner}/{repo}/compare/<enc dev>...{branch}' --jq '.commits[].sha'` → `parseShas` |
| GitLab | `glab api 'projects/:id/repository/branches?search=dev&per_page=100'` → `name` | head: `glab api projects/:id/repository/branches/:branch` → `commit.id`; then `glab api --paginate 'projects/:id/repository/commits?ref_name=<enc default>..<head>&per_page=100'` → `id` where `parent_ids.length === 1` | same list with `ref_name=<enc dev>..<head>` → every `id` |

The `\|` in the table is Markdown escaping; the `--jq` argument has plain `|`. GitHub needs no
separate head call: the compare answers 404 for a branch that is not pushed.
On GitLab, using the head SHA in the range avoids relying on `:branch` being filled inside a
query. `ref_name` accepts a revision range (`a..b`); check that on the real GitLab in Task 5
Step 3 before relying on it. If the instance refuses it, fall back to `merge_base` for `onDev`
only (`newCommits` then unknown, shown as `dev: new commits`) and record that in this plan.

Manifest setting, after `digestTime`:

```json
{ "key": "devBranch", "title": "Dev branch: empty = off, auto = the one branch ending in dev, or its exact name", "type": "string", "default": "" }
```

- [ ] **Step 5: Run the tests and validate the manifest**

Run: `node --test test/env-status.test.mjs && make check`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add worker/env-status.mjs test/env-status.test.mjs orca-plugin.json
git commit -m "feat: read whether a branch is in the dev branch"
```

### Task 4: Cards move to Testing when their branch is on dev

**Files:**
- Modify: `worker/board-state.mjs` (`makeBoard`, `normalizeState`, new `applyOnDev`)
- Modify: `worker/main.mjs` (ctx `devCache`; `dev` on the list at line 136, the only one the panel gets)
- Modify: `worker/handlers/review.mjs` (`pollPrs`)
- Modify: `panel/board.html` (checkbox after `fMerged`, hint), `panel/dialogs/board-settings.js` (load, save, hint)
- Test: `test/board-state.test.mjs`

**Interfaces:**
- Consumes: `readDev`, `Dev` from Task 3.
- Produces: `applyOnDev(state, workspaces, devs: Map<string, Dev>): boolean`;
  `wantsDev(state, ws): boolean` — some board with `autoDev` on holds `ws` in `in-progress`,
  `in-review` or `testing` (by `columnFor`); board fields
  `autoDev: boolean`, `devSeen: { [workspaceId]: number }`;
  `ctx.devCache: Map<string, { dev: Dev | null, at: number }>`; panel workspaces carry `dev`.

- [ ] **Step 1: Write the failing tests**

```js
const onDev = (since) => new Map([['a', { branch: 'shop-dev', state: 'on', newCommits: 0, since, problem: '', candidates: [] }]])
const oneBoard = (input = {}) => ({ boards: [makeBoard({ name: 'B', source: { kind: 'all' }, ...input })], tasks: [] })

test('a card in review moves to Testing once its branch is on dev', () => {
  const state = oneBoard()
  state.boards[0].place.a = 'in-review'
  assert.equal(applyOnDev(state, [ws('a', 'done')], onDev(100)), true)
  assert.equal(state.boards[0].place.a, 'testing')
})

test('an unplaced card with a working agent moves to Testing when on dev', () => {
  const state = oneBoard()
  applyOnDev(state, [ws('a', 'working')], onDev(100))
  assert.equal(state.boards[0].place.a, 'testing')
})

test('a card moved back from Testing stays until the branch arrives on dev again', () => {
  const state = oneBoard()
  const board = state.boards[0]
  board.place.a = 'in-review'
  applyOnDev(state, [ws('a', 'done')], onDev(100))
  board.place.a = 'in-review'
  applyOnDev(state, [ws('a', 'done')], onDev(100))
  assert.equal(board.place.a, 'in-review')
  applyOnDev(state, [ws('a', 'done')], onDev(300))
  assert.equal(board.place.a, 'testing')
})

test('being on dev leaves Todo and Done cards, and boards with the rule off, alone', () => {
  const state = { boards: [makeBoard({ name: 'B', source: { kind: 'all' } }), makeBoard({ name: 'C', source: { kind: 'all' }, autoDev: false })], tasks: [] }
  state.boards[0].place.a = 'done'
  state.boards[1].place.a = 'in-review'
  applyOnDev(state, [ws('a', 'done')], onDev(100))
  assert.equal(state.boards[0].place.a, 'done')
  assert.equal(state.boards[1].place.a, 'in-review')
})

test('dev status is read only for cards between Todo and Done on a board with the rule on', () => {
  const state = { boards: [makeBoard({ name: 'B', source: { kind: 'all' } }), makeBoard({ name: 'C', source: { kind: 'all' }, autoDev: false })], tasks: [] }
  state.boards[1].place.a = 'in-review'
  state.boards[0].place.a = 'done'
  assert.equal(wantsDev(state, ws('a', 'done')), false)
  state.boards[0].place.a = 'testing'
  assert.equal(wantsDev(state, ws('a', 'done')), true)
})
```

- [ ] **Step 2: Run them and see them fail**

Run: `node --test test/board-state.test.mjs`
Expected: FAIL, `applyOnDev` is not exported.

- [ ] **Step 3: Implement the rule**

Mirror `applyMerged`: skip boards without `autoDev` or a `testing` column; act only on
`dev.state === 'on'` with `board.devSeen[ws.id] !== dev.since`; record `since`; move with
`moveCard(..., 'testing', \`on ${dev.branch}\`)` only when `columnFor(board, ws)` is
`in-progress` or `in-review`. `makeBoard`: `autoDev: input?.autoDev !== false`,
`devSeen: existing?.devSeen ?? {}`; `normalizeState` repairs `devSeen` like `mergedSeen`.

- [ ] **Step 4: Wire it**

In `pollPrs`, read `orca.settings.get('devBranch')` and the state
(`normalizeState(await orca.storage.get(STORE_KEY))`, as `requestReviewers` does) once per
round. After a successful `readReview(ws)`, when `!wantsDev(state, ws)`, delete its `devCache`
entry (a change sets `changed`, so a card moved to Done loses its dev line) and stop there.
Otherwise, when the setting is non-empty, map `knownTool(ws)` (`gh` → `github`,
`glab` → `gitlab`) and call `readDev(ws, provider, setting, devCache.get(ws.id)?.dev ?? null)`
in its own try/catch that logs `dev status failed in <name>: <message>` and keeps the old entry.
A changed `dev` sets `changed`; run `applyOnDev` in the same `withState` as `applyMerged`. Prune
`devCache` with `prCache`. Add `dev: ctx.devCache.get(w.id)?.dev ?? null` at `main.mjs:136`.

Settings: checkbox `fDev`, "Move a card to Testing when its branch is in the dev branch". Under
it, a hint shown when the box is checked and the columns text has no line named `Testing`:
"This board has no Testing column, so cards will not move."

- [ ] **Step 5: Run all tests**

Run: `make check`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add worker/board-state.mjs worker/main.mjs worker/handlers/review.mjs panel/board.html panel/dialogs/board-settings.js test/board-state.test.mjs
git commit -m "feat: move cards to Testing when their branch is on dev"
```

### Task 5: Show dev status on cards, and document it

**Files:**
- Modify: `panel/board.js` (card, next to `prLine` at line 376), `panel/card-drawer.js` (meta), `panel/board.css`
- Modify: `README.md` (new "Dev and prod branches" section under Pull and merge requests; Troubleshooting row)
- Test: `test/panel-syntax.test.mjs` (existing)

**Interfaces:**
- Consumes: `ws.dev` from Task 4.

- [ ] **Step 1: Render a dev line**

| `ws.dev` | Card shows |
|---|---|
| `null`, `off`, `unpushed` | nothing |
| `on` | `dev ✓` (class `dev on`) |
| `stale`, `newCommits` 1 | `dev: 1 new commit` (class `dev stale`, amber) |
| `stale`, `newCommits` N > 1 | `dev: N new commits` (class `dev stale`, amber) |
| `stale`, `newCommits` null (GitLab fallback only) | `dev: new commits` |
| `unknown`, `several` | `dev branch? a, b — set it in Settings` |
| `unknown`, `none` | `no branch ending in dev` |

The drawer meta adds the dev branch name.

- [ ] **Step 2: README**

Cover: cards follow only the request into the default branch, so "No PR yet" means none into
it; the `devBranch` setting and its three values; what `dev ✓` and `new commits` mean; that dev
detection needs merge commits, not squash merges; that syncing master into the feature is fine
but a rebase shows `new commits` until it reaches dev again; that dev status is read only for
cards between Todo and Done; that dependent tasks wait for the prod merge; that cards an older
version moved to Done after a dev merge stay there, so drag them back; that it uses the same
`gh`/`glab` sign-in and nothing else (the access list stays true).
Troubleshooting: "Card says dev branch?" → set the exact name in Settings → Plugins → Workspace
Board.

- [ ] **Step 3: Check in Orca**

Run: `make check`, then `make reload`. Set `devBranch` to `auto` on a GitLab repo with a
`*-dev` branch. Expected within 3 minutes:
- a new workspace whose agent just started stays in In progress, with no dev line;
- after `merge-branch dev` and a push of dev, the card shows `dev ✓` and moves to Testing;
- one more commit pushed to the feature shows `dev: 1 new commit`; merging to dev again moves
  the card back to Testing if it was dragged out;
- `merge-branch` (master into the feature) and a push keeps `dev ✓`;
- `glab api 'projects/:id/repository/commits?ref_name=master..<feature head sha>&per_page=5'`
  lists the feature's commits (the range form works on this GitLab; else see Task 3).

- [ ] **Step 4: Commit**

```bash
git add panel/board.js panel/card-drawer.js panel/board.css README.md
git commit -m "feat: show dev status on cards"
```

### Task 6: Quiet "No PR yet" while on dev, and flag work waiting on dev

Why: with Tasks 1 and 2, a card being tested on dev has no prod request yet, so "No PR yet"
fires during the normal dev step. And nothing notices work that passed dev but never went on
to prod. This also keeps the roadmap's Plan 3 auto Ask for PR from firing on dev-first teams,
since it will use `needsPr`.

**Files:**
- Modify: `worker/review-rules.mjs` (`needsPr`, `ASK_FOR_PR_TEXT`)
- Modify: `worker/attention.mjs` (`ORDER`, new reason, stuck loop)
- Modify: `panel/board.css` (`.why.dev-waiting`, same look as `.why.stuck`)
- Modify: `README.md` (Needs attention bullet)
- Test: `test/board-state.test.mjs`

**Interfaces:**
- Consumes: `ws.dev` from Task 4 (the panel's snapshot workspaces carry it).
- Produces: `DEV_WAIT_MS = 2 * 86400000` in `attention.mjs`; reason
  `{ key: 'dev-waiting', label: 'On dev N days, no prod request', action: 'ask-pr' }`.

- [ ] **Step 1: Write the failing tests**

```js
const devAt = (state, since) => ({ branch: 'shop-dev', state, newCommits: 0, since, problem: '', candidates: [] })

test('no PR yet stays quiet while the branch is on dev', () => {
  const quiet = { ...ws('a', 'done'), branch: 'feat/a', prChecked: true, pr: null, dev: devAt('on', 1) }
  assert.equal(needsPr(quiet, 'testing'), false)
  assert.equal(needsPr({ ...quiet, dev: devAt('stale', 1) }, 'testing'), false)
  assert.equal(needsPr({ ...quiet, dev: null }, 'in-review'), true)
})

test('work on dev for two days with no prod request needs attention, once', () => {
  const state = normalizeState({ boards: [{ id: 'b', name: 'Team' }] })
  state.boards[0].place.a = 'testing'
  state.boards[0].placedAt.a = NOON - 5 * 86400000
  const wsA = { ...ws('a', 'done'), hostId: 'local', branch: 'feat/a', prChecked: true, pr: null, dev: devAt('on', NOON - 3 * 86400000) }
  const items = attentionItems({ ...state, workspaces: [wsA] }, NOON)
  assert.deepEqual(items[0].reasons.map((r) => `${r.key}:${r.action}`), ['dev-waiting:ask-pr'])
  assert.equal(items[0].reasons[0].label, 'On dev 3 days, no prod request')
})

test('work on dev with an open prod request, or there under two days, is not flagged', () => {
  const state = normalizeState({ boards: [{ id: 'b', name: 'Team' }] })
  state.boards[0].place.a = 'testing'
  const open = { kind: 'PR', number: 1, state: 'OPEN', label: 'Open', checks: 'none' }
  const base = { ...ws('a', 'done'), hostId: 'local', branch: 'feat/a', prChecked: true }
  assert.deepEqual(attentionItems({ ...state, workspaces: [{ ...base, pr: open, dev: devAt('on', NOON - 3 * 86400000) }] }, NOON), [])
  assert.deepEqual(attentionItems({ ...state, workspaces: [{ ...base, pr: null, dev: devAt('on', NOON - 86400000) }] }, NOON), [])
})
```

- [ ] **Step 2: Run them and see them fail**

Run: `node --test test/board-state.test.mjs`
Expected: FAIL, the first test gets `true` from `needsPr`, the second has no `dev-waiting`.

- [ ] **Step 3: Implement**

`needsPr`: return false when `ws.dev?.state` is `on` or `stale`. `ASK_FOR_PR_TEXT`: say "into
the repository's default branch", so the agent does not open one into dev.

`attentionItems`: after the `no-pr` check, when `ws.dev?.state === 'on'`, `ws.prChecked`, the
prod request is neither `OPEN` nor `MERGED`, and `now - ws.dev.since > DEV_WAIT_MS`, push
`dev-waiting` with `days(now - ws.dev.since)`. Skip the stuck loop for a card that got
`dev-waiting` (same cause, one row). Add `'dev-waiting'` to `ORDER` right after `'no-pr'`.

- [ ] **Step 4: Run all tests**

Run: `make check`
Expected: PASS. The existing attention test still passes (none of its workspaces has `dev`).

- [ ] **Step 5: Commit**

```bash
git add worker/review-rules.mjs worker/attention.mjs panel/board.css README.md test/board-state.test.mjs
git commit -m "feat: quiet No PR yet while on dev, and flag work waiting on dev"
```
