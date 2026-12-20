# Later Items Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The four "Later" items of the roadmap: a Ready check at the Intake → Ready gate, a
reminder to remove workspaces after the prod merge, release notes between two dates, and whether
a prod merge has been deployed.

**Architecture:** Each item is a pure function in its own small worker module plus a thin panel
part, following the existing Standup (`worker/standup.mjs`, `panel/dialogs/standup.js`) and Needs
attention (`worker/attention.mjs`) patterns. Deploy status is read with `gh`/`glab` beside the
existing request reads.

**Tech Stack:** Plain ES modules, `node:test`, Orca plugin API 1, `gh`/`glab`.

**Spec:** `docs/superpowers/plans/2026-12-20-software-factory-roadmap.md` ("Later") and this
file's Global Constraints.

## Global Constraints

- **Ready check is rule-based, not an agent.** Orca starts agents only inside a workspace, and a
  task has none before Start; a plugin cannot call a model directly. The check is instant and
  local; it advises and never blocks (the board's own "require description and criteria" setting
  stays the only gate). The roadmap's agent-based version needs an Orca capability to run an
  agent without a workspace; the README says so.
- **No workspace is removed by the board.** Orca's plugin API has no remove call
  (`workspace.list`, `create`, `open`, `rename` only). The clean-up reminder opens the workspace
  in Orca; the person removes it there.
- Release notes contain only local data: card names, project names, request numbers and their
  URLs as already shown on cards (https only). No request titles or bodies are fetched.
- Deploy status is opt-in: plugin setting `deployEnvironment` (string, "" = off, e.g.
  `production`). Only Done cards with a MERGED request into the default branch, merged within
  the last 14 days, are checked, at most once per 15 minutes each, with small replies (`--jq`).
- The user's rules: no per-task commits (one commit when the plan is done); no test seams in
  production code (report untestable paths as gaps). `make check` passes after every task.

## Review Focus

- A task with an empty description and no criteria: Ready check lists both, in that order, and
  the Start button still works (Task 1).
- A Done card whose workspace was already removed: no clean-up row (Task 2).
- Release notes for a range with nothing finished: one line saying so, not an empty text (Task 3).
- A repo with no deployments for that environment: the card says nothing rather than "not
  deployed" until the environment has had at least one deployment (Task 4).
- `deployEnvironment` set to a name with spaces or `/`: refused as unsafe, logged once (Task 4).

---

### Task 1: Ready check

**Files:**
- Create: `worker/ready-check.mjs`
- Modify: `panel/task-drawer.js` (a "Ready check" section in task Details), `README.md`
- Test: `test/ready-check.test.mjs`

**Interfaces:**
- `readyCheck(task): { ok: boolean, notes: { key: string, text: string }[] }` — pure, notes in this order:
  1. `description` — "Add a description: what should change and why." when the description is empty or shorter than 40 characters.
  2. `criteria` — "Add acceptance criteria: how you will know it is done." when empty.
  3. `testable` — "Make the criteria checkable (each one something you can see or run)." when criteria exist but none of their lines contains a checkable cue (a digit, "should", "must", "returns", "shows", "fails", "passes", "when", "given", "then", case-insensitive).
  4. `vague` — "Say what exactly: \"<word>\"." for the first of these words found in title, description or criteria: "etc", "somehow", "maybe", "improve", "better", "clean up", "various", "stuff", "tbd", "?".
  5. `size` — "This looks big: <n> open steps. Consider Split." when the checklist has more than 8 open steps, or the description is longer than 2500 characters.
  `ok` = no notes.
- The drawer shows the notes as a list (or "Looks ready." when ok), recomputed on open and on save.

- [ ] **Step 1: Failing tests**: an empty task gives notes `['description','criteria']` (keys, in order); a task with description, criteria "Login returns 401 for a bad password", no vague words and 3 steps gives `ok: true`; "Improve the login page" with criteria "It should be better" gives `vague` with "improve" (first found in title order: title, description, criteria); 9 open steps gives `size` with "9 open steps".
- [ ] **Step 2–4:** run, implement, `make check`.

### Task 2: Clean-up reminder

**Files:**
- Modify: `worker/board-state.mjs` (board setting `cleanupDays`: integer 0–60, default 7, 0 = off), `worker/attention.mjs` (reason), `panel/board.html` + `panel/dialogs/board-settings.js` (number field "Remind me to remove a workspace this many days after its request merged (0 = never)"), `panel/board.css`, `README.md`
- Test: `test/board-state.test.mjs`

**Interfaces:**
- Attention reason `{ key: 'cleanup', label: 'Merged <n> days ago: remove its workspace', action: 'open' }` for a live workspace (listed now) whose `pr.state === 'MERGED'`, in a board's Done column, where the time it entered Done (`board.placedAt[ws.id]`) is more than `cleanupDays` days ago on the first holding board with `cleanupDays > 0`. ORDER: last (after `autopilot-failed`). The `open` action already opens the workspace in Orca.

- [ ] **Step 1: Failing tests**: placed in Done 8 days ago with `cleanupDays` 7 → `cleanup:open` with label "Merged 8 days ago: remove its workspace"; 6 days → none; `cleanupDays` 0 → none; not MERGED → none.
- [ ] **Step 2–4:** run, implement, `make check`. README: the board can only remind; remove the workspace in Orca.

### Task 3: Release notes

**Files:**
- Create: `worker/release-notes.mjs`, `panel/dialogs/release-notes.js`
- Modify: `worker/handlers/tasks.mjs` (panel request `board.releaseNotes { boardId, from, to }` next to `board.standup`), `panel/board.html` (a "Release notes" button next to Standup, a dialog with two date inputs, a read-only textarea and Copy), `README.md`
- Test: `test/release-notes.test.mjs`, `test/handlers-smoke.test.mjs`

**Interfaces:**
- `buildReleaseNotes(state, board, workspaces, fromMs, toMs): string` — pure. Cards that entered the board's Done column (activity `moved` entries with `col` = done on this board, last one per card) in `[fromMs, toMs)`, grouped by project (workspace `project`, done record `project`, else "Other"), each line `- <card name> (<PR #12|MR !12>)` when a request is known (live `ws.pr`, else the number in the move entry's text `(PR #12 merged)` / `(MR !12 merged)`), else `- <card name>`; a heading `Release notes: <board name>, <from date> to <to date - 1 day>` (local `YYYY-MM-DD`). Nothing finished → the heading plus `Nothing finished in this period.`
- The handler validates `from`/`to` as `YYYY-MM-DD`, `from <= to`, range ≤ 366 days (`invalid_params` otherwise), and converts to local midnight `[from, to + 1 day)`.

- [ ] **Step 1: Failing tests**: two cards in project api and one in web finished inside the range, one outside → exact literal text with groups `api`, `web` sorted by name; the request number from a live PR and from a move entry's text; empty range text.
- [ ] **Step 2–4:** run, implement, `make check`.

### Task 4: Deployed, not just merged

**Files:**
- Create: `worker/deploy-status.mjs`
- Modify: `orca-plugin.json` (setting `deployEnvironment`), `worker/handlers/review.mjs` (read deploy status for due Done cards after the request poll, its own try/catch), `worker/main.mjs` (`deployCache`; `deploy` on panel workspaces), `panel/board.js` (a line on the card), `README.md`
- Test: `test/deploy-status.test.mjs`

**Interfaces:**
- `isSafeEnvironment(name): boolean` — `/^[A-Za-z0-9._-]{1,60}$/`.
- `type Deploy = { state: 'deployed' | 'pending' | 'failed' | 'none', at: number | null }`.
- `deployFromGithub(statusJson): Deploy` and `deployFromGitlab(deploymentsJson): Deploy` — pure parsers of the `--jq`/API replies below; tested with literal fixtures.
- `readDeploy(ws, provider, environment, mergeSha): Promise<Deploy | null>` — null when the environment has never had a deployment.
  - GitHub: merge commit `gh pr view <n> --json mergeCommit --jq .mergeCommit.oid`; then `gh api 'repos/{owner}/{repo}/deployments?environment=<enc env>&sha=<sha>&per_page=1' --jq '.[0].id // empty'`; none → check `gh api 'repos/{owner}/{repo}/deployments?environment=<enc env>&per_page=1' --jq 'length'` (0 → null, else `none`); a deployment → `gh api 'repos/{owner}/{repo}/deployments/<id>/statuses?per_page=1' --jq '.[0].state // empty'` (`success` → deployed, `failure`/`error` → failed, else pending).
  - GitLab: `glab api 'projects/:id/merge_requests/<iid>' ` → `merge_commit_sha` (or `squash_commit_sha`); `glab api 'projects/:id/deployments?environment=<enc env>&order_by=updated_at&sort=desc&per_page=20'` → the first whose `sha` equals the merge sha (`status` success → deployed, failed/canceled → failed, else pending); none and the list non-empty → `none`; list empty → null.
- Card line: `deployed to <env>` (green), `deploying to <env>` (pending), `deploy to <env> failed` (red), `not deployed to <env> yet` (none); nothing for null.

- [ ] **Step 1: Failing tests**: `isSafeEnvironment` accepts `production`, `prod-eu`, refuses `a b`, `x/y`; GitHub status `success`/`failure`/`in_progress` map as above; GitLab list picks the deployment with the merge sha; empty list → null.
- [ ] **Step 2–4:** run, implement, `make check`. The `readDeploy` calls are a gap (they need `gh`/`glab`).
