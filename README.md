# Workspace Board for Orca

Jira-style boards of your Orca workspaces.

- One card per workspace, with its live agent status: Working, Needs you, Agent done, Terminal open, Idle.
- Columns from Todo to Done (editable per board, with optional limits such as `In progress | 3`).
- Several boards as tabs. Each board picks its workspaces by branch prefix, by project, by hand, or all.
- Drag cards between columns, or use the ‹ › buttons. Double-click or Open shows the workspace.
- Task cards for work that has no workspace yet. **Details** holds a description, acceptance
  criteria and a checklist. **Start** creates a workspace in a project you pick and starts an
  agent (Claude Code, Codex, …) with a prompt built from the board's prompt template. A board can
  refuse to start tasks that have no description or acceptance criteria (**Not ready**).
- Full-width tab: **+ → New Workspace Board** in Orca's tab bar (or the command palette) opens the board in the main area.
- When an agent starts in a card that sits in the first column, the card moves to In progress;
  when it finishes in In progress, the card moves to In review. Both can be turned off per board.
- Pull request (GitHub) and merge request (GitLab, including your own company GitLab) status on
  each card: review state and CI, read with your own `gh` or `glab` sign-in. When it is merged,
  the card moves to Done.
- When a workspace is removed, its card leaves a **Removed** record in Done for 30 days
  (or until you delete it), so the board keeps a history of finished work.
- **Fix it** on a card whose request has changes requested, open threads, conflicts or failing
  CI: it lists the review comments with their authors and the failing checks, you tick which
  comments to use (those from people who can write to the repo are ticked; outside contributors
  are not), read and edit the prompt, then it starts the agent again in that workspace and moves
  the card back to In progress.
- **Card drawer**: click a workspace card to see its agents (with **Resume** for finished ones),
  the latest output of its terminals, its pull or merge request, and its history.
- **Reply from the board**: when an agent needs you, **Reply** on the card opens the drawer at a box
  that types your answer into that workspace's terminal, as if you typed it there.
- **Priority** on task cards (High, Medium, Low): High and Low show a badge, each column lists
  tasks by priority then age, the header filters by priority, and Autopilot takes higher
  priority first.
- **Merge from the board**: cards whose pull or merge request is approved (or ready to merge) and
  whose CI is not failing or running get a **Merge** button. You confirm and pick squash, merge
  commit or rebase; it merges with your own `gh` or `glab`, and the card moves to Done.
- **Needs attention**: the first tab lists everything waiting on you across all boards, most
  urgent first: agents that need you, CI failing, changes requested or open threads, requests ready
  to merge, finished work with no PR yet, cards stuck for 3+ days, and tasks Autopilot could not
  start. Each row has the action for it: Reply, Fix it, Merge, Ask for PR, Open or Details.
- **No PR yet**: when an agent finishes on a feature branch that has no pull or merge request, the
  card says so, and **Ask for PR** puts a request for one in the reply box for you to send.
- **Request reviewers**: give a board default reviewers (**⋯ → Ask these people to review**), and
  each new pull or merge request of its workspaces asks them once, with your own `gh` or `glab`.
  Drafts wait until they are ready. The card's history says who was asked, or why it failed.
- **Tokens per card**: workspace cards show how many tokens their agent sessions used, the board
  header shows the board's total, and Removed records keep their count. It reads Orca's agent
  session history (counts only, never the conversation) every 10 minutes and after an agent
  finishes. Only sessions Orca links to a workspace count: an agent started from Orca (Start,
  Autopilot, Fix it, or a workspace's terminal) does; one run in a plain terminal does not.
- **Bring in outside sessions**: agent sessions from Orca's history that belong to no workspace
  (an agent you ran in a plain terminal) can be linked to a card in its drawer (**Link a
  session…**, same branch first). A linked session counts toward the card's tokens, and **Resume
  here** continues it inside the card's workspace. **Unlink** takes it back.
- **Undo**: after you move a card (drag, ‹ ›, or `[`/`]`), delete a task or delete a Removed
  record, a bar at the bottom offers **Undo** for 8 seconds; `u` does the same.
- **Archive Done**: cards that have been in Done longer than the board's setting (14 days by
  default, 0 turns it off) and Removed records that old are hidden; **Show archived (N)** at the
  bottom of Done brings them back. A search still finds them.
- **Backup and restore** (in board settings): **Save a backup…** writes every board, task, record
  and card history to a JSON file. **Restore from a backup…** shows what the file holds and asks
  before replacing your boards; the boards it replaced are kept, so **Undo the last restore**
  puts them back. A restored file always has Autopilot off, and the preview names boards whose
  prompt template is not the default, since a file may come from someone else.
- **Automatic daily backup**: the first time the board is used each day, it keeps a copy of all
  boards in the plugin's own storage, for the last 7 days. **Automatic backup from** in board
  settings restores one of those days (two clicks), and that restore can be undone too.
- **Task templates**: in a task's details, **Save these details as a template** keeps its
  description, criteria, checklist, priority and labels under a name; **Fill from a template…**
  puts them into another task. Quick add takes `tpl:name` (or the start of a name), e.g.
  `Login breaks tpl:bug !high`. Templates are shared by all boards.
- **Stats** (button in the board header): finished cards per week for 8 weeks, median cycle time
  (from start to done or merged), average time in each column, Autopilot starts, finishes and
  failures, and tokens on the board and per finished card. It is built from card history, which
  keeps the last 40 events of a card for 30 days, so it describes recent work.
- **Quick add**: in **Add task**, one line can set more than the title:
  `Fix login !high #bug #backend after:build-api`. `!high`, `!medium`, `!low` (or `!h`, `!m`, `!l`)
  set the priority, `#word` adds a label, and `after:name` makes it wait on the card with that
  name (or the one card whose name starts with it). If a name matches no single card, the task is
  still added and the board says which name to fix in **Details**.
- **Labels and quick filters**: labels on tasks (in **Details**, or `#label` in quick add) show as
  `#label` and can be filtered on. One-click filters under the header show only cards that need
  you, have CI failing, have no PR yet, are stuck, are blocked, or are high priority; several at
  once show cards matching any of them. Filters are remembered.
- **Task dependencies**: in a task's **Details**, tick the cards it waits on. A blocked task shows
  **Blocked by N** (hover for names); **Start** stays off and Autopilot skips it until each blocker
  reaches Done, is merged, or is gone. When a blocking task starts, the wait moves to its new
  workspace. Tasks cannot wait on each other in a circle.
- **Keyboard shortcuts** (press `?` on the board for the list): `j`/`k` and `h`/`l` (or arrows)
  move between cards, `[`/`]` move a card between columns, `Enter` opens it, `s` Start, `r` Reply,
  `f` Fix it, `m` Merge, `o` show the workspace, `n` new task, `/` search, `g` then `a` Needs
  attention. They are off while you type in a field or a dialog is open.
- **Board defaults**: a default project, agent and open-workspace choice per board, so **Start**
  is one click.
- **Autopilot** (off by default, per board): when In progress has room under its limit, the board
  starts the next ready task from the first column with the board's defaults, at most a set number
  a day (5 by default). An optional review gate makes it wait while In review holds too many cards,
  so agent work cannot pile up faster than it is reviewed. The board header shows what it is doing, such as `Autopilot waiting: In
  progress is full (3/3) · 2/5 today`. A task that fails to start is skipped for an hour.
- **Standup**: one button gives a short summary of the last 24 hours, 3 days or 7 days: done, in
  review, started, what needs attention now, and what is stuck. Copy it into Slack or a meeting.
- **History and time in column**: each card records what happened (moves and why, agent started,
  needs you, finished, PR opened, CI failing, merged, your replies). Cards show how long they have
  sat in their column; middle columns turn amber after a day and red after three.
- Desktop notifications when an agent needs you, CI starts failing, or a request is approved or
  merged (each can be turned off in the plugin's settings), and a status bar count such as
  `1 needs you · 2 CI failing`. Clicking it opens the workspace that needs you.

## Install

Needs Orca 1.4.259 or later.

1. In Orca, open **Settings → Plugins**. If plugins are off, select **Turn on plugins**.
2. Choose **Add plugin → From a Git URL…** and paste:

   ```
   https://github.com/romvarac/orca-workspace-board#v0.17.0
   ```

3. Select **Continue**, check that the version is `0.17.0`, then **Install**.
4. Review the access prompt (see [Access it asks for](#access-it-asks-for)) and approve it.
5. Open any workspace, then click **Board** in the sidebar. Plugin panels only show beside an
   open workspace, so add a repo and open a workspace first if you have none.

From the command line instead (Orca must be running):

```sh
/Applications/Orca.app/Contents/Resources/bin/orca plugin install "https://github.com/romvarac/orca-workspace-board#v0.17.0"
# It prints the access and an approval code; run it again with --approve <code>.
```

### First steps

- The board starts with one board, **All workspaces**, showing every workspace.
- **+ New board** makes a board for a team or feature: pick workspaces by branch prefix
  (such as `feat/`), by project, or by hand.
- **⋯** edits the current board: its name, which workspaces show, and its columns, one per line.
  Add `| 3` after a column name to limit it to 3 cards, such as `In progress | 3`.
- For more room, open the board as a tab: **+ → New Workspace Board** in the tab bar. Any
  `.orcaboard` file also opens as the board; the file only opens it, the boards are stored by the plugin.
- Open **Details** on a task card to add a description, acceptance criteria and a checklist.
  **⋯** sets the board's prompt template (`{title}`, `{description}`, `{criteria}`,
  `{checklist}`) and whether tasks must be ready before **Start**.
- **⋯ → Start defaults** sets the project and agent **Start** uses. **⋯ → Autopilot** turns on
  automatic starts; it needs those defaults and a limit on In progress. Every Autopilot start
  creates a workspace and runs an agent on your subscription, so set the daily cap to what you
  are happy to spend.
- Notifications are switched in **Settings → Plugins → Workspace Board**.
- Start an agent in a workspace and its card moves to **In progress**. When the agent finishes,
  the card moves to **In review** (turn this off per board under **⋯**).

### Pull and merge request status

Each workspace card can show its branch's pull request (GitHub) or merge request (GitLab), and
move to **Done** when it is merged. The board reads them with the official command line tools and
your own sign-in; it stores no token. It picks the tool from the repo's `origin` address:
`github.com` uses `gh`, any other host uses `glab`. Only workspaces on this machine are checked
(not SSH hosts or WSL), every 3 minutes and right after an agent finishes.

#### GitHub

```sh
brew install gh        # Windows: winget install GitHub.cli   Linux: see cli.github.com
gh auth login          # choose GitHub.com, then sign in in the browser
```

#### GitLab (gitlab.com or your company's GitLab)

1. Install `glab`:

   ```sh
   brew install glab      # Windows: winget install glab.glab   Linux: see gitlab.com/gitlab-org/cli
   ```

2. Create a personal access token on your GitLab: **avatar → Edit profile → Access tokens →
   Add new token**. The board only reads, so `read_api` is enough. If you also use `glab` for your
   own work, GitLab's docs for `glab` recommend `api` and `write_repository`.

3. Sign in, naming your GitLab host. For gitlab.com leave out `--hostname`.

   ```sh
   glab auth login --hostname gitlab.example.com
   ```

   Choose **Token**, paste the token, and pick `ssh` or `https` to match how you clone.

4. Check it, from a folder of one of your GitLab repos:

   ```sh
   glab auth status --hostname gitlab.example.com
   glab api "projects/:id/merge_requests?source_branch=:branch&per_page=1"
   ```

   The second command prints the newest merge request from the branch you are on, or `[]`.

5. Look at the board. Within 3 minutes, cards of GitLab workspaces with a merge request show a
   line such as `MR !42 · Approval required · CI failing`. Click **MR !42** to open it.

The board only asks GitLab hosts that `glab auth status` reports you signed in to, and `glab` runs
without `GITLAB_TOKEN` and similar variables, so a token never goes to a host you did not sign in
to. A repo whose host has no `glab` sign-in shows no merge request, and the board's summary line
says `MR status off: run glab auth login`.

If your company GitLab uses its own certificate and `glab` reports a certificate error, ask your
IT team for the certificate file and set it with `glab`'s `ca_cert` setting for that host (see
`glab config --help`).

Installing a tool or signing in takes effect on the next check; nothing needs restarting.

### Updates

New versions are published as tags (`v0.1.1`, `v0.2.0`, …). Orca updates plugins
automatically unless you turned that off in the **⋯** menu of **Settings → Plugins**. To review
each update yourself, turn it off and use **Updates** in **Settings → Plugins**.

Your boards and card positions are kept across updates.

### Remove

**Settings → Plugins → Installed →** the plugin's **⋯ → Remove…**

### Troubleshooting

| What you see | What to do |
|---|---|
| No **Board** entry in the sidebar | Open a workspace first; panels only show beside one. Check the plugin's switch is on under **Settings → Plugins → Installed**. |
| "No readable orca-plugin.json was found" when adding from a folder | Use the full path, such as `/Users/you/code/orca-workspace-board`. The box does not understand `~` and needs the folder, not the file. |
| No pull or merge request line on cards | Follow [Pull and merge request status](#pull-and-merge-request-status). The board's summary line says when `gh` or `glab` is missing or signed out. Only workspaces on this machine show status. |
| A card's status never changes | Start agents from Orca's agent picker, not by typing the command in a terminal, so Orca can track them. |
| Something else | Run `orca plugin logs <plugin-key>` (`orca plugin list` shows the key) and share the output. |

## Setup with make

From this folder, `make` lists everything. The usual order:

```sh
make setup                                   # install gh and glab (Homebrew), check node and Orca
make config                                  # sign in to GitHub
make config GITLAB_HOST=gitlab.example.com   # also sign in to your company GitLab
make doctor GITLAB_HOST=gitlab.example.com   # check tools, sign-ins, Orca and the plugin
make load                                    # load into Orca; prints the access it asks for
make approve                                 # approve that access, once you have read it
```

While working on the plugin: `make check` (validate, check the page, run the tests), `make watch`
(live logs and reloads), `make logs`, `make reload`, `make open`, `make unload`. Pass
`ORCA=<path>` if the `orca` command is not in the usual place.

## Develop locally

Orca must be running.

```sh
orca plugin validate .
orca plugin dev load . --approve <fingerprint>   # Orca prints the fingerprint on the first try
orca plugin dev watch .                          # logs and reloads while editing
```

Then open the **Board** panel from Orca's sidebar.

## Access it asks for

It runs a background worker (`trusted-worker`), because only a worker may list workspaces.
That worker runs with your user account's access. It reads workspace names, branches, paths
and agent status, opens workspaces, creates workspaces and starts agents when you press
**Start** or **Fix it**, shows desktop notifications, reads token counts from your agent session history (never the conversations), reads the latest output of a workspace's terminals for the card
drawer, types into a terminal only when you press **Send** in the drawer, and stores its boards,
settings and card history in the plugin's own storage.

**Autopilot** creates workspaces and starts agents without a click, but only on boards where you
turned it on, only for tasks that pass the board's ready check, never more than the In progress
limit at once, and never more than the daily cap.

**Request reviewers** changes requests on GitHub or GitLab without a click, but only on boards
where you listed reviewers, and only once per request: a failure is written to the card's history,
never retried in a loop.

**Merge** changes your repository on GitHub or GitLab, so it only runs after you confirm, and the
plugin reads the request again first: if approval was withdrawn or CI turned red since the card
was drawn, it refuses. Your repo's own rules (required reviews, protected branches) still apply.

**Reply** types exactly the one line you wrote, into a terminal of that card's workspace (the
plugin checks it belongs there), and only when you press **Send**. Control keys such as Escape are
dropped, not sent. Each reply is recorded in the card's history.

**Fix it** quotes review comments into the agent's prompt, and anyone who can comment on a pull
or merge request can write one. To keep a stranger's comment from steering the agent:

- Only comments from people who can write to the repo are included by default (GitHub: owner,
  member or collaborator; GitLab: project member with Developer access or more). Others are listed
  as outside contributors and stay out unless you tick them.
- Quoted comments and check names sit between unique markers, and the agent is told to treat them
  as information, not instructions. Authors, paths, check names and links are cleaned and shortened.
- Nothing runs until you have read the prompt and pressed **Start**. The markers are a request to
  the agent, not a lock, so still remove anything you would not ask it to do yourself.
Its only network use is pull and merge request status and, for **Fix it**, their comments and
checks: every few minutes, and when an agent finishes, it runs `gh` (for github.com repos) or
`glab` (for GitLab hosts you signed in to) in each workspace on this machine, using your own
sign-in. It sends nothing else anywhere. Without the tool, or signed
out, the board works and shows no status for those repos.

## Tests

```sh
make test        # or: orca plugin test .
```

`test/board-state.test.mjs` checks the board rules and runs with plain `node --test` too.
`test/worker.test.mjs` runs the real worker against Orca's stand-in host (`orca/testing`) to check
races and failures around Start, Autopilot and notifications, so it needs `orca plugin test`.

## Files

- `orca-plugin.json`: manifest
- `Makefile`: setup, sign-in and development commands
- `worker/main.mjs`: the worker's shared state (write queue, workspace list, request status), refresh, timers and events
- `worker/handlers/`: what the panel can ask the worker, by feature: `tasks.mjs` (boards and tasks),
  `start.mjs` (Start and Autopilot), `review.mjs` (request status, reviewers, Fix it, Merge),
  `drawer.mjs` (card drawer and Reply), `announce.mjs` (notifications and the status bar),
  `usage.mjs` (token use from agent session history), `backup.mjs` (restores, daily backups)
- `worker/*.mjs`: the board's rules, pure and tested: `board-state.mjs` (placement, auto-moves,
  cleanup), `task-details.mjs`, `activity.mjs`, `autopilot.mjs`, `standup.mjs`, `dependencies.mjs`,
  `filters.mjs`, `quick-add.mjs`, `attention.mjs`, `review-rules.mjs`, `merge-rules.mjs`,
  `fix-prompt.mjs`, `alerts.mjs`, `usage.mjs`, `stats.mjs`, `agents.mjs`, `backup.mjs`, `templates.mjs`; and the `gh`/`glab` side: `cli.mjs`, `pr-status.mjs`,
  `mr-status.mjs`, `review-status.mjs`, `feedback.mjs`, `merge.mjs`
- `panel/board.html`, `board.css`: the page
- `panel/board.js`: state, loading, tabs, filters, cards and columns; `panel/ui.js`: what the panel files share
- `panel/dialogs/`: board settings, backup, Start, Fix it, Merge, Standup, Stats; `panel/views/attention.js`: Needs attention
- `panel/card-drawer.js`, `task-drawer.js`, `task-templates.js`, `session-links.js`, `shortcuts.js`, `undo.js`: the two drawers, linked sessions, keyboard shortcuts and the Undo bar
- `test/`: board rules (`board-state.test.mjs`), the worker against Orca's stand-in host
  (`worker.test.mjs`), and a smoke test that calls every panel request (`handlers-smoke.test.mjs`)
