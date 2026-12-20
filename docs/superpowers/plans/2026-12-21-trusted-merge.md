# Trusted Merge Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make a person's merge from the board better informed and safer afterwards: the agent says
how sure it is, the board explains every reason a request cannot merge, and squash and
merge-commit merges from the board are followed by a watch of the default branch's CI with a
Revert at hand.

**Architecture:** Pure modules plus thin wiring, following the existing split: rules in
`worker/*.mjs` (tested with `node --test`), reads with `gh`/`glab` beside `pr-status.mjs` and
`deploy-status.mjs`, actions in `worker/handlers/*.mjs`, rows in Needs attention
(`worker/attention.mjs`), numbers in Stats (`worker/stats.mjs`).

**Tech Stack:** Plain ES modules, `node:test`, Orca plugin API 1, `gh`/`glab`.

**Spec:** Ideas 1, 2 and 4 of the review of `ski043/marshal-factory-v2` (conversation of
2026-12-21), adapted from its `packages/core/src/assessment.ts`, `merge-decision.ts` and
`watch.ts`, with the "Act on" findings of the plan review of the same day. This file's Global
Constraints are the binding version; `2026-12-20-software-factory-roadmap.md` gets a row.

## Global Constraints

- **No merge by itself** (decided 2026-12-21). The board merges only on a person's click: Merge
  on a card, or Merge all on a feature. No automatic merge, no Trial mode, no new loop kind.
- **The handoff is displayed and parsed, never put into a prompt or into history.** Only
  `Confident: yes|no` changes anything (a Needs attention row); reason and assumptions are shown
  in the drawer as text (`textContent`), capped.
- **Handoff format** (exact, in the request description):
  ```
  ## Agent handoff
  Confident: yes
  Reason: <one line; required when no>
  Assumptions:
  - <one per line>
  ```
- **Watch:** only after a `squash` or `merge` merge made by the board (Merge or Merge all); a
  `rebase` merge is not watched and has no Revert (its merge commit is the request's last commit,
  so neither "parent was red" nor a single revert is right). For 60 minutes, read the merge
  commit's CI on the default branch at most every 5 minutes. Outcomes: `green`, `red`,
  `red-before` (the merge commit's first parent was already red), `expired` (no result in 60 min,
  no CI, or no merge commit to watch). Only `red` makes a Needs attention row.
- **Revert is a person's click,** never automatic. It adds a task "Revert PR #12" to the card's
  board and starts it with `ctx.startTask` in a **new workspace** of the same project, so the
  merged card keeps its branch and request. The prompt is `revertPrompt(sha, number)`, a fixed
  text whose only inputs are a 40-hex sha (checked against `/^[0-9a-f]{40}$/`) and an integer.
  The board pushes nothing.
- **Reads stay small:** `body`/`description` comes with the request read the board already does;
  the watch reads only while a watch is open.
- The user's rules: no per-task commits (one commit when the plan is done); no test seams in
  production code (report untestable paths as gaps). `make check` passes after every task.

## Review Focus

- A request description with `## Agent handoff` but `Confident: maybe` (or the line missing):
  counts as "did not say", never as yes, and makes no Needs attention row (Task 1).
- A draft request with failing CI: Merge is refused with both reasons, and "not approved" is not
  added on top of "draft" (Task 2).
- A Done card merged with `rebase`: no watch line, no Revert (Task 3).
- A merge whose commit's parent was already red: no "Default branch red" row (Task 3).
- A watched workspace removed in Orca within the hour: its watch is dropped, no error loop (Task 3).

---

### Task 1: Agent handoff

**Files:**
- Create: `worker/handoff.mjs` (no imports: the panel imports modules that import it), `test/handoff.test.mjs`
- Modify: `worker/pr-status.mjs` (`GH_FIELDS` + `body`; `toPr` sets `handoff`),
  `worker/mr-status.mjs` (`toMr` sets `handoff` from `description`),
  `worker/task-details.mjs` (`fillPrompt` appends `HANDOFF_REQUEST`),
  `worker/handlers/features.mjs:127` (Start all: the request goes last, after `featurePrompt`'s contract),
  `worker/review-rules.mjs` (`ASK_FOR_PR_TEXT` ends with `HANDOFF_REQUEST`),
  `worker/attention.mjs` (row `not-confident`), `panel/card-drawer.js` (Handoff section),
  `test/board-state.test.mjs:232-246` (the exact `fillPrompt` texts gain the line),
  `README.md` (Factory loop: "Agent handoff"; the Start dialog now shows the line)

**Interfaces:**
- Produces: `parseHandoff(text: string | null | undefined): { confident: boolean | null, reason: string, assumptions: string[] } | null`
  — null when there is no `## Agent handoff` heading (case-insensitive, `##` or `###`); the
  section ends at the next heading of the same or higher level. `confident` is `true` only for
  `yes`, `false` for `no` (case-insensitive, after `Confident:`), `null` otherwise. `reason`
  ≤ 300 chars; up to 8 assumptions, each ≤ 200 chars, from `- ` or `* ` lines under
  `Assumptions:`.
- Produces: `HANDOFF_REQUEST: string` — one line (Ask for PR types it into a terminal):
  `'End the pull request description with a section "## Agent handoff" holding: "Confident: yes" or "Confident: no", then "Reason: <one line>" when no, then "Assumptions:" and one "- " line per assumption you made.'`
- Changes: `fillPrompt(template, task, { handoff = true } = {})` — appends `'\n\n' + HANDOFF_REQUEST` unless `handoff: false`.
- Produces: request objects from `toPr`/`toMr` gain `handoff` (the parse result, or null).

- [ ] **Step 1: Write the failing tests** in `test/handoff.test.mjs`:
  - `parses a confident handoff` — body `'Fixes login.\n\n## Agent handoff\nConfident: yes\nAssumptions:\n- the API is v2\n- no migration'` → `{ confident: true, reason: '', assumptions: ['the API is v2', 'no migration'] }`.
  - `a no keeps its reason` — `'## Agent handoff\nConfident: no\nReason: tests for Safari not run'` → `confident: false, reason: 'tests for Safari not run'`.
  - `anything but yes or no is unknown` — `Confident: maybe` and a section without the line → `confident: null`.
  - `no heading means no handoff` — `'Confident: yes'` → `null`; `null`/`undefined` → `null`.
  - `the section ends at the next heading` — an `Assumptions` list followed by `## Testing\n- ran it` → assumptions exclude `ran it`.
  - `long text is capped` — a 1000-char reason → length 300; 20 assumptions → 8.
  - In `test/board-state.test.mjs`: `an open request whose agent is not confident needs attention` — ws with `pr: { kind: 'PR', number: 3, state: 'OPEN', label: 'Open', checks: 'passing', handoff: { confident: false, reason: 'x', assumptions: [] } }` → a reason `{ key: 'not-confident', label: 'Agent not confident', action: 'open' }`; with `confident: true` or `null` → no such reason. `toPr reads the handoff from the body` and `toMr reads it from the description`. Update the existing `fillPrompt` tests at `:232-246` so each expected text ends with `'\n\n' + HANDOFF_REQUEST`.
  - In `test/features.test.mjs`: the Start all prompt ends with `HANDOFF_REQUEST`, after the contract.

- [ ] **Step 2: Run** `node --test test/handoff.test.mjs test/board-state.test.mjs test/features.test.mjs` — expect FAIL.

- [ ] **Step 3: Implement** `worker/handoff.mjs`, then wire: `body` into `GH_FIELDS`; `toPr` → `handoff: parseHandoff(raw.body)`; `toMr` → `handoff: parseHandoff(raw.description)`; `fillPrompt` appends the request (append, so stored templates are untouched and `customPromptBoards` in the backup preview does not change); Start all calls `fillPrompt(..., { handoff: false })` and appends `'\n\n' + HANDOFF_REQUEST` after `featurePrompt(...)`; `ASK_FOR_PR_TEXT` + `' ' + HANDOFF_REQUEST`. Attention: add `'not-confident'` to `ORDER` right after `'changes'`; the row only for `pr.state === 'OPEN'` and `handoff?.confident === false`. Drawer: under the request row, a "Handoff" block — "Agent is confident" / "Agent is not confident: <reason>" / "Agent did not say", then the assumptions as a list; all `textContent`.

- [ ] **Step 4: Run** `node --test test/handoff.test.mjs test/board-state.test.mjs test/features.test.mjs` — PASS; then `make check` — PASS.

### Task 2: Every reason a request cannot merge

**Files:**
- Create: `test/merge-rules.test.mjs`
- Modify: `worker/merge-rules.mjs` (`mergeEligibility` reasons),
  `worker/handlers/review.mjs` (`review.merge` refuses with every reason),
  `test/board-state.test.mjs:567-568` (the deepEqual results gain `reasons: []`),
  `README.md` (Merge)

**Interfaces:**
- Changes: `mergeEligibility(pr): { ok: boolean, reason: string, reasons: string[] }`, keeping the
  current copy. No request, or a request that is not open: that one reason alone. Otherwise, in
  order: `It is still a draft` **or** (only when not a draft) `It is not approved yet (<label>)`;
  then `CI is failing` / `CI is still running`. `reason === reasons[0] ?? ''`, so every existing
  caller (`attention.mjs`, `panel/dialogs/merge.js`, `features.mjs`) keeps working.

- [ ] **Step 1: Write the failing tests** in `test/merge-rules.test.mjs`:
  - `merge eligibility lists every reason` — `{ state: 'OPEN', label: 'Draft', checks: 'failing' }` → `reasons` equals `['It is still a draft', 'CI is failing']`, `reason === 'It is still a draft'`; `{ state: 'OPEN', label: 'Open', checks: 'running' }` → `['It is not approved yet (open)', 'CI is still running']`; a `CLOSED` request → exactly one reason; `null` → `['No pull or merge request for this branch']`.
  - `an approved request with passing CI can merge` — `{ ok: true, reason: '', reasons: [] }`.
  - In `test/board-state.test.mjs:567-568`: the expected results become `{ ok: true, reason: '', reasons: [] }`.

- [ ] **Step 2: Run** `node --test test/merge-rules.test.mjs test/board-state.test.mjs` — FAIL.

- [ ] **Step 3: Implement** the reasons; `review.merge` refuses with `Not merged: ${reasons.join('; ')}` (the merge dialog already shows the worker's error text; it opens only for mergeable requests, so it needs no change).

- [ ] **Step 4: Run** the two test files, then `make check` — PASS.

### Task 3: Watch the default branch after a merge, and Revert

**Files:**
- Create: `worker/merge-watch.mjs`, `test/merge-watch.test.mjs`
- Modify: `worker/board-state.mjs` (top-level `mergeWatches`, cleaned in `normalizeState`, dropped
  in `pruneGone` like `devStatus`), `worker/handlers/review.mjs` (start a watch after
  `review.merge`; `pollWatches`; panel request `revert.start`), `worker/handlers/features.mjs`
  (Merge all starts a watch after each merge), `worker/main.mjs` (a 5-minute timer with `every`),
  `worker/attention.mjs` (row `main-red`), `panel/views/attention.js` (`ACTION_LABEL.revert =
  'Revert'` and `runAction` for `revert`), `panel/board.js` (a card line), `worker/stats.mjs`
  (`merge` block), `panel/dialogs/stats.js`, `test/handlers-smoke.test.mjs` (`revert.start`),
  `README.md` (an "After a merge" section),
  `docs/superpowers/plans/2026-12-20-software-factory-roadmap.md` (a row for this plan)

**Interfaces:**
- Consumes: `ctx.startTask({ taskId, boardId, projectId, agent, name, prompt, open, by })`
  (`worker/handlers/start.mjs`); `createTask(state, board, title, template, opts)` as `task.add`
  uses it (`worker/handlers/tasks.mjs:109`).
- Produces: `WATCH_MS = 60 * 60 * 1000`, `WATCH_POLL_MS = 5 * 60 * 1000`.
- Produces: watch entry `{ number: number, kind: 'PR' | 'MR', method: 'squash' | 'merge', sha: string | null, at: number, checkedAt: number, state: 'watching' | 'green' | 'red' | 'red-before' | 'expired' }`, stored as `state.mergeWatches[workspaceId]`.
- Produces: `startWatch(state, workspaceId, pr, method, now)` — sets a `watching` entry (replacing
  any older one); does nothing for `method === 'rebase'`.
- Produces: `watchDue(entry, now): boolean` — `watching` and `now - checkedAt >= WATCH_POLL_MS`.
- Produces: `nextWatch(entry, read: { head: 'passing' | 'failing' | 'running' | 'none', parent: 'passing' | 'failing' | 'running' | 'none', sha: string | null } | undefined, now)`:
  `sha: null` → `expired`; head `passing` → `green`; head `failing` and parent `failing` →
  `red-before`; head `failing` → `red`; otherwise `watching`, or `expired` once
  `now - at >= WATCH_MS`. An `undefined` read (failure) keeps the state and moves `checkedAt`.
- Produces: `readMainChecks(ws, provider, number, knownSha): Promise<{ head, parent, sha }>` —
  GitHub: merge sha as in `deploy-status.mjs` `readGithub`; head and parent states from
  `gh api repos/{owner}/{repo}/commits/<sha>/check-runs --jq '[.check_runs[] | {status, conclusion}]'`
  summarized with `summarizeChecks` (`pr-status.mjs`); parent sha from
  `gh api repos/{owner}/{repo}/commits/<sha> --jq '.parents[0].sha'`. GitLab: `merge_commit_sha ||
  squash_commit_sha` from the MR (neither → `sha: null`); state from
  `projects/:id/repository/commits/<sha>` → `last_pipeline` via `pipelineChecks` (`mr-status.mjs`);
  parent from `parent_ids[0]`. Every sha checked against the sha pattern.
- Produces: `revertPrompt(sha: string, number: number): string` — throws on a bad sha or number;
  text: `Revert commit <sha> (the merge of #<n>) on this new branch, which starts from the default branch: run git revert -m 1 <sha> if it is a merge commit, else git revert <sha>. Run the project's checks, push, and open a pull request into the default branch titled "Revert #<n>". Do not push to the default branch itself.`
- Produces: panel request `revert.start({ workspaceId, agent })` → refuses unless the watch is
  `red` with a sha and the workspace has a `projectId`; then, in one `withState`, `createTask` on
  the first board holding the workspace with title `Revert PR #12` (or `MR !12`), priority
  `high`, description `The default branch turned red after PR #12 merged (commit <short sha>).`,
  criteria `The revert request is open and its CI passes.`; then `ctx.startTask({ taskId, boardId,
  projectId: ws.projectId, agent, name: 'revert-pr-12', prompt: revertPrompt(sha, number), open:
  false, by: 'Revert' })`; history on the merged card: `Revert started in a new workspace`, kind
  `revert-click`.
- Produces: attention reason `{ key: 'main-red', label: 'Default branch red after PR #12', action: 'revert' }`,
  at index 1 of `ORDER` (right after `'needs-you'`).
- Produces: `buildStats(...).merge = { red: number, reverted: number }` over the last 30 days:
  watch lines turning `red`, and `revert-click` entries.

- [ ] **Step 1: Write the failing tests** in `test/merge-watch.test.mjs`:
  - `a green merge commit ends the watch` — `nextWatch(watching, { head: 'passing', parent: 'failing', sha })` → `green`.
  - `red after a green parent is red; red after a red parent is not ours` → `red` / `red-before`.
  - `no result within the hour expires` — `head: 'running'` at `at + WATCH_MS` → `expired`; at `at + 10 min` → `watching`.
  - `no merge commit to watch expires at once` — `sha: null` → `expired`.
  - `a failed read keeps the state and waits for the next poll` — `nextWatch(entry, undefined, now)` keeps `watching`, `checkedAt === now`, and `watchDue` is false until 5 min later.
  - `a rebase merge is not watched` — `startWatch(state, 'w', pr, 'rebase', now)` leaves `mergeWatches` empty; `'squash'` adds one.
  - `revertPrompt` contains the sha and `Revert #12`; throws for `'abc'` and for `-1`.
  - In `test/board-state.test.mjs`: `a red default branch after a merge needs attention` → `main-red` row with action `revert`, ranked right after `needs-you`; `red-before`, `green`, `expired` → no row. `pruneGone` drops the watch of a removed workspace. `stats count red merges and reverts` → `{ red: 1, reverted: 1 }` from one `watch` line `Default branch red after PR #12` and one `revert-click`.
  - In `test/handlers-smoke.test.mjs`: add `['revert.start', { workspaceId: 'w1', agent: 'claude' }]` (a refusal is fine).

- [ ] **Step 2: Run** `node --test test/merge-watch.test.mjs test/board-state.test.mjs` — FAIL.

- [ ] **Step 3: Implement.** `review.merge` and Merge all (after each merged request, with its method) call `startWatch`. `pollWatches` (one pass at a time, like `pollPrs`): for each `watchDue` entry whose workspace is still in `ctx.lastList` and `canCheck`, `readMainChecks`, `nextWatch`, store; an entry turning `green`/`red`/`red-before`/`expired` adds one history line (`Default branch green after PR #12`, `Default branch red after PR #12`, `Default branch was already red before PR #12`, `No CI result for PR #12 within an hour`) with kind `watch`. Card line: `main ✓` (green), `main red` (red, red class), `watching main` (watching); none otherwise. A `notifications.show` for `red`, under the existing `notifyCi` setting.

- [ ] **Step 4: Run** `node --test test/merge-watch.test.mjs test/board-state.test.mjs`, then `make check` — PASS.

- [ ] **Step 5: Docs and the one commit.** README: Agent handoff, every merge reason, "After a merge" (squash and merge commits only; Revert opens a new workspace), the watch in "Things it does without a click" (it only reads), and Revert in "Things that need your confirmation". Roadmap: a row `4. Trusted merge | Built` that notes merging by itself was decided against. Then:

```bash
make check
git add -A
git commit -m "feat: trusted merge — agent handoff, every merge reason, watch after merge with Revert"
```
