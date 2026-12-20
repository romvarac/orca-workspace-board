# Software Factory Roadmap

Turns the Workspace Board into a software factory: written work orders become merged PRs, agents
work each station, the board moves cards, and a person acts only at a few gates.

```
Intake → Ready → Build → Verify → Review → On dev → Prod → Done
 (you)   (gate)  (agent) (CI/PR)  (agent+you) (QA)   (you)
```

"Prod" here means merged into the repo's default branch. Whether that code is deployed is not
tracked (see Later).

Each plan ships working software on its own. Plan details live in their own files, written with
`superpowers:writing-plans`.

| Plan | Why | Status | File |
|---|---|---|---|
| 0. Stats for the trial week | Phase 0's numbers come from Stats, not by hand | Shipped in v0.23.0 | — |
| 1. Dev and prod branches | A merge into a dev branch moved the card to Done and unblocked tasks waiting on it; work sitting on dev went unnoticed | Shipped in v0.23.0 | `2026-12-20-dev-prod-environments.md` |
| 3. Factory loop | Removes the remaining clicks between "agent finished" and "ready for review" | Built (on master, 5cb2de9; not yet released) | `2026-12-20-factory-loop.md` |
| 2. Multi-repo features | One change across several repos has no shared view and no merge order | Built (branch feat/multi-repo-features) | `2026-12-20-multi-repo-features.md` |
| 4. Trusted merge | A person merges without knowing what the agent assumed, and a merge that breaks the default branch goes unnoticed. Merging by itself was decided against (2026-12-21) | Built (branch feat/trusted-merge) | `2026-12-21-trusted-merge.md` |

**Order after Phase 0** (decided by its numbers, not by plan number):
- first-pass yield under about 70%, or a person clicks Fix it / Ask for PR on most cards → Plan 3
  next;
- most features touch two or more repos → Plan 2 next;
- neither → Plan 3, then take items from Later as they become the bottleneck.

## Phase 0: the trial week (no code; runs now, on v0.23.0)

Configure one board for one repo with what exists: templates as work orders, "require
description and criteria", a prompt template with the house rules (TDD, run checks, open a PR,
stop and ask when blocked), `In progress | 3`, Autopilot with a cap of 5 and a review gate,
recurring chores, and `devBranch` if the repo has a dev branch.

Record at the end of the week, from Stats and the card history:
- cards finished, and first pass ("N of M finished without Fix it");
- tokens per finished card;
- how many cards needed a person's click for Ask for PR, Fix it or a rebase;
- where cards waited longest (Stats, time in each column).

## Plan 3: factory loop (decisions)

The detailed plan is `2026-12-20-factory-loop.md`. Decisions it must keep:

- **Opt-in, per board, off by default.** Automatic Ask for PR, CI fix, rebase and stations each
  have their own switch, like Autopilot. Nothing new runs on a board that did not turn it on.
- **One master switch.** "Pause all automation" per board stops Autopilot, the loop and stations
  at once, without losing their settings.
- **Restore safety.** A restored backup turns the loop and stations off, like Autopilot (a file
  may come from someone else, and a station is a stored prompt that runs by itself). The restore
  preview names boards that have stations.
- **Ask for PR without a click** uses `agent.status.changed`'s `mainAgent.outcome`: on `success`,
  where `needsPr` is true (so it stays quiet while the branch is on dev; no second "no PR" check).
  It is typed into the finished agent's own terminal, as Reply does, so the agent that built the
  branch opens the PR. It never goes to a station agent's terminal.
- **CI fix without a click** uses check names and links only, never logs or any text from the
  request; the agent reads the logs itself. At most 2 automatic fixes per request (a new PR
  starts again at 0), then the card shows "Automatic fixes gave up" in Needs attention.
- **Rebase it**: when the prod request shows `Conflicts` or `Needs rebase`, one click, or none
  when the board turned it on, restarts the agent with a fixed prompt: update from the default
  branch, resolve, run the checks, push. At most 2 automatic rebases per request. Conflicts on
  the shared dev branch still go to Needs you, never to an agent.
- **Daily cap.** At most N automatic actions per board per day (default 10), shared by the loop
  and stations, so a flaky CI across many cards cannot start dozens of agents.
- **Nothing runs while an agent in that workspace is working or waiting for a person.**
- **Silent agent**: an agent in Working whose terminal output has not changed for 20 minutes
  shows in Needs attention as "No output for N min". Compare a hash of the latest output on a
  timer. Hung agents cost more than failed ones because nothing reports them.
- **Fix it from review comments stays a person's click** (prompt injection guard, `fe21ada`).
- **Stations**: a column may name an agent and a prompt; entering it runs `agent.launch` in the
  card's workspace (for example a reviewer that differs from the builder). A reviewer's findings
  become review comments on the request, which Fix it uses only when a person clicks. The board
  remembers the terminals it started for stations, so Ask for PR never goes to them.
- **Token budget per card** (0 = none): a card at or over it gets no automatic action and shows
  "Over token budget". There is no per-day token budget: Orca reports tokens per workspace in
  total, not per day; the daily cap above bounds daily spend instead.
- **Stats**: first-pass yield counts automatic CI fixes as fixes too; add human touches per
  finished card (Reply, Fix it, Merge, Resume, Rebase it clicks) and automatic actions per 30 days.
- **Merge stays a person's confirmation.**

## Plan 2: multi-repo features (decisions so far)

- One task, and one workspace with one PR, per repo. Folder workspaces spanning repos are only
  for a design step, because PR status, Fix it and Merge work per branch.
- A **feature** groups tasks across repos. Its card rolls up its children:
  `Order tracking · dev 3/3 · prod 1/3 · 1 CI failing`. It reaches Done only when every child's
  prod request has merged.
- **Multi-repo Start**: pick several projects; one `workspace.create` per project, each prompt
  carrying the shared contract and the sibling repos' branch names.
- **Dev branch per repo**: `devBranch` is one plugin setting. Repos whose dev branches have
  different names work with `auto`; an exact name applies to every repo. Plan 2 either adds a
  dev branch per project or documents that multi-repo features rely on `auto`.
- **Merge order**: children merge in `after:` order, for dev and for prod; one "Merge all"
  confirmation lists the order. Before each merge the next request is read again (an earlier
  merge can turn its CI red); the first refused merge stops the rest, and the card says which
  repos merged.
- Swimlanes (one row per feature) come after the roll-up card, only if the card is not enough.

## Later (built: `2026-12-20-later-items.md`; Ready check is rule-based, clean-up is a reminder)

Small, independent, each worth doing when it is the next bottleneck:

- **Ready check** (the Intake → Ready gate, the only one with no tool): before Start, an agent
  reads the description and criteria and says what is unclear, untestable or too big, with a
  suggested Split. It advises; the person edits. It builds on "require description and criteria"
  and Split.
- **Clean up after merge**: N days after the prod merge, remind the person to remove a Done
  card's workspace. Orca's plugin API has no way to remove a workspace (`workspace.list`,
  `create`, `open`, `rename` only), so the board can only remind and open it; the person removes
  it. With Autopilot, worktrees pile up on disk.
- **Release notes**: the Done cards and their requests between two dates, ready to paste.
  Builds on Standup; it is what the Prod gate needs.
- **Deployed, not just merged**: show whether a prod merge has been deployed (for example from
  GitHub deployments or GitLab environments), if "Prod" needs to mean live.
