# Software Factory Roadmap

Turns the Workspace Board into a software factory: written work orders become merged PRs, agents
work each station, the board moves cards, and a person acts only at a few gates.

```
Intake → Ready → Build → Verify → Review → On dev → Prod → Done
 (you)   (gate)  (agent) (CI/PR)  (agent+you) (QA)   (you)
```

Plans in this order. Each ships working software on its own. Plan 0 is small and spelled out below; Plan 1 is written out
task by task; write Plans 2 and 3 with `superpowers:writing-plans` when Plan 1 has shipped.

| Plan | Why first | File |
|---|---|---|
| 0. Stats for the trial week | Phase 0's numbers come from Stats, not by hand | below |
| 1. Dev and prod branches | Fixes a real bug: a merge into a dev branch moves the card to Done and unblocks tasks waiting on it. Also flags work that sits on dev with no prod request | `2026-12-20-dev-prod-environments.md` |
| 2. Multi-repo features | One change across several repos has no shared view and no merge order | to write |
| 3. Factory loop | Removes the remaining clicks between "agent finished" and "ready for review" | to write |

## Phase 0: no code (run before Plan 1, for a week)

Configure one board for one repo with what exists: templates as work orders, "require
description and criteria", a prompt template with the house rules (TDD, run checks, open a PR,
stop and ask when blocked), `In progress | 3`, Autopilot with a cap of 5 and a review gate,
recurring chores. Record per week: merged PRs, PRs that needed Fix it, tokens per merged PR.

### Plan 0: Stats for the trial week (one small change, before the week starts)

Stats already shows cards finished per week and tokens per finished card. Add **first-pass
yield**: of the cards finished in the last 30 days, how many never needed Fix it. The history
has it: Fix it writes an entry of kind `fix` (`worker/handlers/review.mjs:139`).

- `worker/stats.mjs` `buildStats`: per finished card, `needsFix` = any entry with kind `fix`;
  return `firstPass: { clean, finished }` over cards finished within `RECENT_MS`.
- `panel/dialogs/stats.js`: one line, `First pass: 7 of 9 finished without Fix it`; none
  finished → `First pass: nothing finished yet`.
- Test in `test/board-state.test.mjs` next to the existing `buildStats` tests: two finished
  cards, one with a `fix` entry → `{ clean: 1, finished: 2 }`; a `fix` entry on an unfinished
  card does not count.
- Commit: `feat: first-pass yield in Stats`. `make check` passes.

This is the same number Plan 3 calls first-pass yield; Plan 3 adds human touches per card.

## Plan 2: multi-repo features (decisions so far)

- One task, and one workspace with one PR, per repo. Folder workspaces spanning repos are only
  for a design step, because PR status, Fix it and Merge work per branch.
- A **feature** groups tasks across repos. Its card rolls up its children:
  `Order tracking · dev 3/3 · prod 1/3 · 1 CI failing`. It reaches Done only when every child's
  prod request has merged.
- **Multi-repo Start**: pick several projects; one `workspace.create` per project, each prompt
  carrying the shared contract and the sibling repos' branch names.
- **Merge order**: children merge in `after:` order, for dev and for prod; one "Merge all"
  confirmation lists the order.
- Swimlanes (one row per feature) come after the roll-up card, only if the card is not enough.

## Plan 3: factory loop (decisions so far)

- Use `agent.status.changed`'s `mainAgent.outcome`. On success with no PR: Ask for PR without a
  click. On CI failure: Fix it from CI output only, at most 2 tries per card, then Needs you.
- Auto Ask for PR fires only where `needsPr` is true. Plan 1 Task 6 makes `needsPr` false while
  the branch is on dev, so teams that send work to dev first are not asked for a prod request
  during testing. Do not add a second "no PR" check of its own.
- **Rebase it**: when the prod request shows `Conflicts` or `Needs rebase`, one click (later
  none) restarts the agent with a fixed prompt: update from the default branch, resolve, run the
  checks, push. The prompt holds no text from the request, so it is safe to automate, unlike
  Fix it from comments. Conflicts on the shared dev branch still go to Needs you.
- **Silent agent**: an agent in Working whose terminal output has not changed for 20 minutes
  goes to Needs you as "No output for 20 min". The drawer already reads the latest output;
  compare a hash of it per poll. Hung agents cost more than failed ones because nothing reports
  them.
- Fix it from review comments stays human-confirmed (prompt injection guard, `fe21ada`).
- Station agents: a column may name an agent and prompt; entering it runs `agent.launch` in the
  card's workspace (for example a reviewer agent that differs from the builder).
- Token budget per card and per day; Stats for first-pass yield, human touches per card and
  tokens per merged PR.
- Merge stays a human confirmation. A conflict on a shared dev branch goes to Needs you, never
  to an agent.

## Later (not in a plan yet)

Small, independent, each worth doing when it is the next bottleneck:

- **Ready check** (the Intake → Ready gate, the only one with no tool): before Start, an agent
  reads the description and criteria and says what is unclear, untestable or too big, with a
  suggested Split. It advises; the person edits. It builds on "require description and criteria"
  and Split.
- **Clean up after merge**: N days after the prod merge, offer to remove a Done card's
  workspace (confirmed, keeps the Removed record). With Autopilot, worktrees pile up on disk.
- **Release notes**: the Done cards and their requests between two dates, ready to paste.
  Builds on Standup; it is what the Prod gate needs.
