# Multi-Repo Features Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One change across several repos becomes a **feature**: one task (and later one
workspace with one PR) per repo, a roll-up that shows how far the whole feature is, Start for
all repos at once with a shared contract, and Merge all in dependency order.

**Architecture:** A pure module `worker/features.mjs` holds the feature model (stored in
`state.features`), membership that follows a task when it starts (like `handOverBlocker`), the
roll-up, and the merge order. A worker part `worker/handlers/features.mjs` creates, starts and
merges features through the existing `startTask` and merge code. The panel shows a feature strip
above the columns.

**Tech Stack:** Plain ES modules, `node:test`, Orca plugin API 1 (`workspace.create`,
`project.list`), `gh`/`glab` through the existing readers.

**Spec:** `docs/superpowers/plans/2026-12-20-software-factory-roadmap.md` ("Plan 2: multi-repo
features (decisions so far)") and this file's Global Constraints.

## Global Constraints

- One task, one workspace and one PR per repo. A feature never uses a folder workspace that spans
  repos.
- A feature belongs to one board. It has 2–8 members. A card belongs to at most one feature.
- Membership is keyed by card id: the task id, then the workspace id once the task starts (same
  hand-over as blockers, `handOverBlocker` in `worker/dependencies.mjs`).
- Roll-up per member: `dev` = `ws.dev?.state === 'on'`; `prod` = `ws.pr?.state === 'MERGED'` or the
  card is in the board's Done column; `ci` = `ws.pr?.state === 'OPEN' && ws.pr.checks === 'failing'`.
  A feature is done when every member is prod. The text is exactly
  `` `${name} · dev ${dev}/${n} · prod ${prod}/${n}` `` plus `` ` · ${ci} CI failing` `` when ci > 0.
- The shared contract is the person's own text (≤ 4000 characters); it goes into every member's
  prompt under a heading `Shared contract (all repos in this feature)`. Sibling lines name each
  other member's project and, once started, its branch. No remote text goes into these prompts.
- Merge all merges only requests into each repo's default branch (the card's `ws.pr`), in
  dependency order: a member that has another member in its `blockedBy` merges after it; ties keep
  creation order; a cycle is refused. Before each merge the request is read again
  (`readReview` + `mergeEligibility`); the first refusal stops the rest. The person confirms once,
  seeing the whole order. Merges into dev stay outside the board.
- `devBranch` stays one plugin setting; the README says a feature across repos with different dev
  branch names relies on `auto`.
- The user's rules: no per-task commits (one commit when the plan is done); no test seams in
  production code (report untestable paths as gaps).
- `make check` passes after every task.

## Review Focus

- A member task starts: its membership moves to the workspace id and the roll-up still counts it
  (Task 1 test).
- A member workspace is removed: it leaves the feature; a feature left with fewer than 2 members
  keeps its remaining member and says so (Task 1 test).
- Merge all where the second request turned red after the first merge: the second is refused, the
  rest is not merged, and the answer names what merged (Task 4 test on the pure planner).
- Start all where one member is blocked by another member: the blocked one is skipped with a
  reason, the others start (Task 3).
- A feature on a board that is deleted: the feature goes with it (Task 1, normalizeState).

---

### Task 1: The feature model and roll-up

**Files:**
- Create: `worker/features.mjs`
- Modify: `worker/board-state.mjs` (`normalizeState` keeps `features`; `pruneGone` drops gone
  members), `worker/dependencies.mjs` (`handOverBlocker` also hands over feature membership — or a
  sibling `handOverFeature` called from the same place in `worker/handlers/start.mjs`)
- Test: `test/features.test.mjs` (imports only worker modules)

**Interfaces:**
- Produces:
  - `type Feature = { id: string, boardId: string, name: string, contract: string, members: string[], createdAt: number }`
  - `FEATURE_MEMBERS_MIN = 2`, `FEATURE_MEMBERS_MAX = 8`, `CONTRACT_MAX = 4000`, `FEATURES_MAX = 50`
  - `cleanFeatures(raw, boardIds: Set<string>): Feature[]` — drops features of unknown boards,
    caps text, de-duplicates members, a card in two features stays only in the first.
  - `featureOf(state, cardId): Feature | null`
  - `handOverFeature(state, taskId, workspaceId): void`
  - `rollup(state, feature, workspaces): { n, dev, prod, ci, done: boolean, text: string }`
  - `mergeOrder(state, feature): { order: string[] } | { cycle: true }` — members sorted so a
    member comes after every member in its `blockedBy` (blockedBy stays on the workspace through
    `handOverBlocker`); ties keep the feature's member order. Used by Start all (Task 3) and
    Merge all (Task 4).

- [ ] **Step 1: Failing tests** (`test/features.test.mjs`): `cleanFeatures` drops a feature whose
  board is gone and keeps a card only in its first feature; `handOverFeature` replaces the task id
  with the workspace id; `rollup` for three members (one on dev, one merged, one OPEN failing)
  returns `{ n: 3, dev: 1, prod: 1, ci: 1, done: false, text: 'Order tracking · dev 1/3 · prod 1/3 · 1 CI failing' }`;
  all merged → `done: true` and no CI part; `pruneGone` removes a member whose workspace is gone;
  `mergeOrder` puts a blocked member after its blocker and reports a cycle.
- [ ] **Step 2: Run** `node --test test/features.test.mjs`; expected: module not found.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the test file, then `make check`.

### Task 2: Create and edit features

**Files:**
- Create: `worker/handlers/features.mjs`
- Modify: `worker/main.mjs` (install the part; the snapshot carries `features` with each one's
  `rollup`), `worker/board-state.mjs` (task field `projectId: string`, optional, ≤ 200 chars),
  `panel/dialogs/start.js` (preselect a task's `projectId`)
- Test: `test/features.test.mjs`, `test/handlers-smoke.test.mjs`

**Interfaces:**
- Panel requests:
  - `feature.create { boardId, name, contract, projectIds: string[] }` → creates one task per
    project, titled `` `${name} · ${projectName}` `` (project names from `project.list`), each with
    `projectId` set and membership in the new feature; refuses fewer than 2 or more than 8
    projects, unknown project ids, an empty name (`invalid_params`). Returns `{ featureId }`.
  - `feature.update { featureId, name, contract }`; `feature.delete { featureId }` (keeps the
    cards, removes only the grouping).
- Pure helper `planFeatureTasks(name, projects, now): Task[]` in `worker/features.mjs`, tested.

- [ ] **Step 1: Failing tests**: `planFeatureTasks('Order tracking', [{id:'p1',name:'api'},{id:'p2',name:'web'}], 1)`
  gives two tasks titled `Order tracking · api` and `Order tracking · web` with projectIds;
  the smoke test lists the three new requests.
- [ ] **Step 2–4:** run, implement, `make check`.

### Task 3: Start every repo

**Files:**
- Modify: `worker/handlers/start.mjs` (export `startTask` to the feature part through ctx),
  `worker/handlers/features.mjs`, `worker/features.mjs`
- Test: `test/features.test.mjs`

**Interfaces:**
- `featurePrompt(basePrompt: string, feature, siblings: { project: string, branch: string | null }[]): string`
  — appends `## Shared contract (all repos in this feature)` with the contract, then
  `## Sibling repos` with one line per sibling (`- <project>` or `- <project> (branch <branch>)`).
  Pure, tested.
- Panel request `feature.start { featureId, agent }`: for each member that is still a task, in
  dependency order (see below), call `startTask` with the task's
  `projectId`, the board's prompt template filled for that task (`fillPrompt`), extended by
  `featurePrompt`. Members already started are skipped; a blocked member (`openBlockers`) is
  skipped with its reason; a start failure is reported and the rest continue. Order: `mergeOrder`
  (Task 1), tasks only. Returns
  `{ started: string[], skipped: { name, reason }[] }`. Siblings started earlier in the same call
  contribute their branch (from the workspace list).

- [ ] **Step 1: Failing tests** for `featurePrompt`: contract heading and text present; a sibling
  with a branch and one without; no remote text is involved (inputs are the person's own).
- [ ] **Step 2–4:** run, implement, `make check`. The `feature.start` wiring is covered by the
  smoke test only (gap: real `workspace.create` per project).

### Task 4: Merge all, in order

**Files:**
- Modify: `worker/features.mjs` (`planMerge`), `worker/handlers/features.mjs`
- Test: `test/features.test.mjs`, `test/handlers-smoke.test.mjs`

**Interfaces:**
- Consumes `mergeOrder` (Task 1).
- `planMerge(order, prs: Map<id, pr>): { next: string | null, refused: { id, reason } | null, done: string[] }`
  — pure step function: the first member whose request is not yet MERGED is `next` if
  `mergeEligibility(pr).ok`, else `refused` with the reason.
- Panel request `feature.mergeAll { featureId, method }`: refuses a cycle; loops: read the next
  member's request again (`readReview`), check eligibility, `mergeRequest`, history entry
  `You merged <PR> (<method>) as part of <feature>` kind `merge-click`; stops at the first refusal.
  Returns `{ merged: string[], stopped: { name, reason } | null }`. Only local workspaces
  (`canCheck`); a remote one stops the run with "not on this machine".

- [ ] **Step 1: Failing tests**: `planMerge` skips MERGED members, returns the next eligible one, and returns
  `refused` with `It is not approved yet (open)`-style reasons from `mergeEligibility`.
- [ ] **Step 2–4:** run, implement, `make check`.

### Task 5: The feature strip, dialogs, and README

**Files:**
- Create: `panel/features.js`
- Modify: `panel/board.html`, `panel/board.css`, `panel/board.js`, `README.md`
- Test: `test/panel-syntax.test.mjs` (existing)

Behaviour:
- Above the columns, one chip per feature of the board: the roll-up `text`, a ✓ when done. Click
  filters the board to that feature's cards (click again to clear).
- **New feature** (next to Add task): name, contract (textarea), projects (checkboxes from
  `project.list`, 2–8). Creates it with `feature.create`.
- On a chip: **Start all** (agent picker, defaulting to the board's default agent) →
  `feature.start`, then a summary of started and skipped; **Merge all** → a confirmation listing
  the order and each request (`PR #12 · api`) with the merge method picker → `feature.mergeAll`,
  then what merged and where it stopped; **Edit**, **Delete** (keeps the cards).
- Text from the board goes through `el()`/`textContent` only.
- README: a "Features across repos" section under Tasks (one task per repo, roll-up, Start all,
  Merge all order and stop rule, `devBranch` relies on `auto` across repos with different dev
  branch names, merges into dev stay outside the board).

- [ ] **Step 1:** implement; **Step 2:** `make check`.
