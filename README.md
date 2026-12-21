# Workspace Board for Orca

A Jira-style board for your [Orca](https://github.com/stablyai/orca) workspaces.

Each Orca workspace is a card. Cards move through columns (Todo → In progress → In review →
Testing → Done) as your agents work. You can also add tasks, start agents from them, follow pull
requests, and merge, all from the board.

## Install

You need Orca 1.4.259 or later.

1. In Orca, open **Settings → Plugins**. If plugins are off, select **Turn on plugins**.
2. Choose **Add plugin → From a Git URL…** and paste:

   ```
   https://github.com/romvarac/orca-workspace-board#v0.24.0
   ```

3. Select **Continue**, check that the version is `0.24.0`, then **Install**.
4. Read the access it asks for (see [What it can access](#what-it-can-access)) and approve it.
5. Open any workspace, then click **Board** in the sidebar.

Plugin panels only show next to an open workspace, so open one first.

Or from a terminal, while Orca is running:

```sh
/Applications/Orca.app/Contents/Resources/bin/orca plugin install "https://github.com/romvarac/orca-workspace-board#v0.24.0"
# It prints the access it needs and an approval code. Run it again with --approve <code>.
```

## Quick start

- You start with one board, **All workspaces**.
- **+ New board** makes another board. A board shows workspaces by branch prefix (such as
  `feat/`), by project, by hand, or all of them.
- **⋯** changes the current board: its name, its workspaces, its columns and its rules.
- **Add task** adds a task card. **Details** on a task holds its description, acceptance criteria
  and checklist. **Start** creates a workspace and starts an agent on it.
- Want more room? Open the board as a full tab: **+ → New Workspace Board** in Orca's tab bar.
- Every form and drawer closes with **✕**, **Escape**, or a click on the dark area around it.
  Closing never saves.

## Features

### Boards and cards

- **Live status** on every card: Working, Needs you, Agent done, Terminal open or Idle.
- **Several boards**, shown as tabs.
- **Columns you choose**, one per line in board settings. `In progress | 3` limits a column to 3 cards.
- **Move cards** by dragging, with the ‹ › buttons, or with `[` and `]`.
- **Cards move by themselves.** An agent starts: the card goes to In progress. The agent
  finishes: it goes to In review. The pull request is merged: it goes to Done. Each rule can be
  turned off per board.
- **Removed workspaces** leave a "Removed" record in Done for 30 days, so you keep a history.
- **Time in column** shows on each card. Middle columns turn amber after 1 day and red after 3.
- **Card drawer**: click a workspace card to see its agents, latest terminal output, pull request,
  linked sessions and history.

### Tasks

- **Details**: description, acceptance criteria and a checklist. A board can refuse to start
  tasks without a description and criteria.
- **Ready check**: Details lists what is unclear, untestable, vague or too big, for example
  "Add acceptance criteria" or "Consider Split". It is a quick rule-based check, not an agent, and
  it never blocks Start.
- **Priority**: High, Medium or Low. Columns sort by priority, and you can filter on it.
- **Labels**: tag tasks, then filter on a label.
- **Blocked by**: a task can wait for other cards. It can't start until they are done.
- **Split a task**: in **Details**, **Split open steps into tasks** turns each unticked checklist
  step into its own task, with the same priority, labels and due date. Tick "each waits for the
  one before" to chain them.
- **Due dates**: give a task a due date. Cards show "Due Fri", "Due today" or "Overdue 2d".
  Overdue and due-today cards appear in Needs attention, the Standup lists what is due, and
  Autopilot takes the soonest due task first. Starting a task keeps its due date on the workspace.
- **Notes**: add short notes to any card (task or workspace) in its details. They stay until you
  delete them, follow a task when it starts, and stay on the Removed record after.
- **Quick add**: set everything in one line:

  ```
  Fix login !high #bug #backend after:build-api due:fri tpl:bug
  ```

  | Write | To |
  |---|---|
  | `!high`, `!medium`, `!low` (or `!h`, `!m`, `!l`) | set the priority |
  | `#word` | add a label |
  | `after:name` | wait for the card with that name |
  | `due:fri`, `due:today`, `due:tomorrow`, `due:+3d`, `due:2026-12-31` | set a due date |
  | `tpl:name` | start from a template (`tpl:none` for no template) |

- **Templates**: in a task's **Details**, save its description, criteria, checklist, priority and
  labels as a template. Use it later with **Fill from a template…** or `tpl:name`. Templates
  are shared by all boards.
- **Board default template**: in board settings, choose a template that every new task on
  that board starts from.
- **Recurring tasks**: a template can repeat every week on a given day, or every month on a given
  date. On that day, the board adds a task from it to the board it was saved on. It only runs
  if Orca is open that day; a missed day is skipped, not caught up later.

### Features across repos

A feature is one piece of work that spans several repos. Click **New feature** next to Add task,
give it a name, an optional shared contract (what every repo must agree on) and pick 2 to 8
projects. The board adds one task per repo, each set to its project, and groups them.

- **Roll-up**: a chip above the columns shows `name · dev 1/3 · prod 0/3`, plus "1 CI failing"
  when a request has failing checks. A ✓ appears once every repo is in prod (its request merged,
  or its card in Done). Click the chip to show only its cards; click again to clear.
- **Start all**: starts every repo that is still a task, with the agent you pick (the board's
  default agent is selected first). Each agent gets the shared contract and the names of the other
  repos. A repo that waits on another one in the same feature is skipped until that one is done.
  The result lists what started and what was skipped, with the reason.
  Autopilot never starts a feature's repos: start them with Start all, or with each card's own
  **Start** (its prompt also gets the shared contract and the other repos).
- **Merge all**: shows the order and each request (`PR #12 · api`), then merges after you confirm.
  The order follows the dependencies: a repo that waits on another one merges after it. Repos that
  do not wait on each other keep the order they are listed in the New feature dialog. Each request
  is read again right before its merge, and the run stops at the first one that cannot merge. You
  are told which merged and where it stopped. A repo never started whose task is in Done is passed
  over. It only merges requests into each repo's default branch; merging into a dev branch stays
  outside the board.
- **Edit** changes the name and the contract. **Delete** removes the grouping; the cards stay.
- **Dev branch**: `devBranch` is one setting for the whole plugin. If the repos of a feature use
  different dev branch names, leave it on `auto`.

### Agents

- **Start** a task: pick a project and an agent (Claude Code, Codex and others). The board creates
  a workspace and starts the agent with a prompt built from the task.
- **Board defaults**: set a default project and agent per board, so **Start** is one click.
- **Autopilot** (off by default): when In progress has room, the board starts the next ready task
  by itself. It has a daily limit (5 by default), and can wait while In review is full.
- **Factory loop** (off by default): see below.
- **Reply**: when an agent needs you, type your answer on the board. It is sent to that
  workspace's terminal.
- **Resume** a finished agent from the card drawer.
- **Agent handoff**: every prompt the board writes (Start, Start all, Ask for PR) asks the agent to
  end its request description with a short section:

  ```
  ## Agent handoff
  Confident: yes
  Reason: <one line; when no>
  Assumptions:
  - <one per line>
  ```

  The card drawer shows what the agent said and its assumptions. "Confident: no" puts the card in
  Needs attention as "Agent not confident". The section is only shown, never put into a prompt.
  The Start dialog shows the request as the prompt's last line; edit it out there if you like.
- **Tokens per card**: how many tokens each card's agents used. Only sessions Orca linked to a
  workspace count.
- **Link outside sessions**: agent sessions you ran outside Orca's workspaces can be linked to a
  card from its drawer. They then count toward its tokens, and you can resume them there.

#### Factory loop

Four things the board can do for you, set per board in Board settings. The first three have a
checkbox each; stations run when the board has station lines saved. All are off until you set them up.

- **Ask the agent for a PR when it finishes without one**: once per finished turn, and only when the
  turn ended well. At most twice until a request appears.
- **Fix failing CI by itself**: sends the agent the names of the failing checks and links to them.
  The agent reads the logs itself. At most twice per request.
- **Rebase when the request has conflicts**: asks the agent to update the branch from the default
  branch and resolve the conflicts. At most twice per request. It never touches the dev branch.
- **Stations**: one line per column, `Column name: agent: prompt`, up to 10 lines. When a card enters
  that column, the board starts that agent in the card's workspace with that prompt. Example:
  `In review: claude: Review this branch against the task's criteria`.

Every automatic action counts toward **Automatic actions per day** (10 by default, up to 50). Nothing
runs while an agent in that workspace is working or waiting for you. **Token budget per card** stops
all of it for a card at or over the budget (0 means no budget). **Pause all automation** stops the
loop, stations and Autopilot on that board at once and keeps your settings. When it gives up on a
card, or a card is over budget, the card shows up in Needs attention.

The board also marks a working agent that has printed nothing for a while ("No output for N min").

Limits to know about:

- An agent that keeps redrawing a spinner or a timer may never count as silent, so that row may not
  appear for it.
- A station runs only for cards that enter its column after you saved the station. It does not run
  for cards that sit in the first column without having been moved there.
- No text from a pull or merge request ever goes into an automatic prompt. Automatic CI fixes name the
  failing checks and link to them; the agent reads the logs itself.
- A backup restored from a file turns the loop and stations off, like Autopilot. They stay off for a
  board until you save its settings. A daily backup brings your settings back as they were.

### Pull and merge requests

- **Status on each card**: review state and CI for GitHub pull requests and GitLab merge requests
  (including your company's GitLab). Needs `gh` or `glab`; see [setup](#pull-and-merge-request-setup).
- **No PR yet**: when an agent finishes without opening one, **Ask for PR** prepares the request.
- **Reviewers**: give a board default reviewers, and each new request asks them once.
- **Fix it**: when review asks for changes or CI fails, pick the comments to use, check the
  prompt, and restart the agent to fix them.
- **Rebase it**: when a request has conflicts, one click on the card (or in Needs attention)
  restarts the agent to update the branch and resolve them. It uses the board's default agent,
  or the agent you last started.
- **Merge**: when a request is approved and CI passes, merge it from the card (squash, merge
  commit or rebase). You always confirm first. If the request changed and can no longer merge,
  the board says every reason, such as "It is still a draft; CI is failing".

#### Dev and prod branches

Some teams merge a feature into a dev branch to test it, and into the default branch (prod) later.
The board follows both.

- **Prod is the default branch.** A card follows only the request into the default branch, so
  "No PR yet" means none into it, and it stays quiet while the branch is on dev. A pull or merge request from a fork is never taken as the card's request.
- **Tell it which branch is dev.** In **Settings → Plugins → Workspace Board**, set `devBranch`:
  empty (the default) turns dev tracking off, `auto` uses the one remote branch whose name ends in
  `dev` and has no `/` (such as `shop-dev`), and any other value is that exact branch name.
- **`dev ✓`** means the branch has commits of its own and every one is already in the dev branch.
  The card moves to Testing (turn this off with the board checkbox **Move a card to Testing when
  its branch is in the dev branch**, on by default). The move needs a Testing column on the board.
- **`dev: 2 new commits`** (amber) means some commits are not in dev yet. Merge the branch to dev
  again and it goes back to `dev ✓`.
- **Merge commits, not squash.** Dev detection needs dev to receive merge commits. A squash merge
  into dev is not detected, and neither is GitHub's "Rebase and merge" (it gives the commits new
  ids). Merging master into your branch is fine; a rebase gives the commits new ids, so the card
  shows `new commits` until the branch reaches dev again.
- **Keep the branch on the remote until it is in dev.** A branch deleted after merging into dev
  (for example GitLab's "Delete source branch") reads as not pushed.
- **Only between Todo and Done.** Dev status is read only for cards in In progress, In review or
  Testing, on boards with that checkbox on.
- **Too many commits.** When a branch has too many commits to compare (GitHub 250, GitLab 100), the
  board does not guess: the dev line keeps its last value and the plugin log says "Too many commits
  to tell whether <branch> is on dev".
- **Dependent tasks wait for prod.** A task that depends on another unblocks when the other is
  merged into the default branch, not when it reaches dev.
- **Older cards stay put.** An older version counted a merge into dev as merged and moved the card
  to Done. Those cards stay there; drag them back.
- **Nothing new to allow.** It uses the same `gh` or `glab` sign-in as the rest of this section,
  and nothing else.

### After a merge

When you merge from the board (Merge on a card, or Merge all on a feature) with squash or a merge
commit, the board watches the default branch for an hour. Every 5 minutes it reads the CI of the
merge commit, with your own `gh` or `glab` sign-in. The card shows `watching main`, then:

- **`main ✓`**: CI passed on the merge commit.
- **`main red`**: CI failed on it, while the commit before it was green. The card shows up first in
  Needs attention as "Default branch red after PR #12", and you get a notification (the CI
  notification setting turns it off). **Revert** adds a task "Revert PR #12" to the card's board
  and starts it in a new workspace of the same project, with the board's default agent. The agent
  reverts the merge commit on a new branch and opens a revert request; nothing is pushed to the
  default branch. The merged card keeps its branch and request. Revert works once per merge: after
  it the row is gone.
- If the commit before the merge was already red, the card says so in its history and nothing
  shows up in Needs attention: the merge did not cause it.
- No CI result within the hour, no CI at all, or CI that could not be read: the watch ends after
  the hour with a line in the card's history, and nothing in Needs attention.
- A run cancelled on the default branch (often by the next merge) is not a failure. Only GitHub
  check runs and GitLab pipelines are read; CI that reports only commit statuses ends as no result.

A rebase merge is not watched: its last commit is the request's own, so the board cannot tell
what the merge changed, and one revert would not undo it. Stats shows how many merges turned the
default branch red in the last 30 days, and how many you reverted. Many repos run no CI on the
default branch; for those the watch simply ends after an hour.

### Deployed, not just merged

Merged is not always deployed. Set `deployEnvironment` (for example `production`) in **Settings →
Plugins → Workspace Board**, and a Done card whose request merged shows one more line:

- **`deployed to production`** (green): the merge commit has a successful deployment there.
- **`deploying to production`** (amber): a deployment of it exists and has not finished.
- **`deploy to production failed`** (red): the deployment failed or was canceled.
- **`not deployed to production yet`**: the environment has deployments, none of this merge.
- No line: the environment has never had a deployment, or the setting is empty (off, the default).

It reads GitHub deployments or GitLab environments with your own `gh` or `glab` sign-in, only for
Done cards whose request merged in the last 14 days, and at most once per 15 minutes for each.
Only a deployment of this exact merge commit counts: if your pipeline deploys several merges at
once (scheduled, tag-based or "latest main"), the earlier merges show `not deployed to production yet`.
The
name may use only letters, digits, `.`, `_` and `-`, up to 60 characters; any other name is refused
and the plugin log says "Unsafe deploy environment".

### Staying on top

- **Needs attention**: the first tab lists everything waiting on you, across all boards, with
  the action for each. A branch that has sat on dev for more than two days with no request into
  prod shows as "On dev N days, no prod request"; the row clears once a request into the default
  branch is open. Seven days after a card's request merged and it entered Done, a "Merged N days
  ago: remove its workspace" row reminds you; change the days per board in settings (0 = never).
  The board can only remind: Orca's plugin API cannot remove a workspace, so the row opens it and
  you remove it in Orca.
- **Search everything**: type in the search box (or press `/`) to see matching cards on every
  board, found by title, description, criteria, checklist, notes, labels, branch or history. Pick
  one to jump to its board and open it. The box still filters the board you are on.
- **Quick filters**: needs you, CI failing, no PR yet, stuck, blocked, high priority.
- **Standup**: a short summary of the last day, 3 days or week, ready to paste.
- **Release notes**: the cards the board finished between two dates, grouped by project with
  their PR or MR numbers, ready to paste. Only card names, project names and request numbers are
  used; nothing is fetched.
- **Stats**: cards finished per week, cycle time, time in each column, how many finished without
  a fix, yours or automatic (first pass), how many human touches a finished card took (replies,
  Fix it, Rebase it, merges, resumes), how many actions ran automatically, Autopilot results and
  tokens.
- **Notifications** when an agent needs you, CI fails, or a request is approved or merged. Turn
  each on or off in **Settings → Plugins → Workspace Board**.
- **Status bar** count, such as `1 needs you · 2 CI failing`. Click it to jump there.
- **Morning digest**: one notification a day at a time you choose, such as
  `Board: 2 overdue · 1 due today · 1 need you`, naming the most urgent cards. Set the time
  (such as `08:30`) in **Settings → Plugins → Workspace Board**; leave it empty for none. If
  Orca opens after that time, it comes then; a day Orca stays closed is skipped.

### Safety nets

- **Undo**: after a move or delete, an **Undo** bar shows for 8 seconds (or press `u`).
- **Archive Done**: Done cards older than 14 days are hidden. **Show archived** brings them back.
  Change the number of days per board (0 = never hide).
- **Backups**: in board settings, **Save a backup…** saves all boards to a file. **Restore from a
  backup…** shows what is in the file before replacing anything.
- **Daily backups**: the board keeps a copy of all boards each day, for the last 7 days. Restore a
  day from board settings.
- **Undo a restore**: every restore keeps your old boards, so **Undo the last restore** brings them back.

### Keyboard shortcuts

Press `?` on the board to see them. They're off while you type in a field.

| Key | Does |
|---|---|
| `j` `k` `h` `l` or arrows | move between cards |
| `[` `]` | move a card to the previous or next column |
| `Enter` | open the card |
| `s` / `r` / `f` / `m` | Start / Reply / Fix it / Merge |
| `o` | show the workspace in Orca |
| `n` | new task |
| `/` | search all boards |
| `g` then `a` | Needs attention |
| `u` | undo |

## Pull and merge request setup

The board reads requests with the official command-line tools and your own sign-in. It stores no
token. It uses `gh` for `github.com` repos and `glab` for any other host. It checks every
3 minutes and right after an agent finishes, for workspaces on this computer only.

### GitHub

```sh
brew install gh        # Windows: winget install GitHub.cli   Linux: see cli.github.com
gh auth login          # choose GitHub.com, then sign in in the browser
```

### GitLab (gitlab.com or your company's GitLab)

1. Install `glab`:

   ```sh
   brew install glab      # Windows: winget install glab.glab   Linux: see gitlab.com/gitlab-org/cli
   ```

2. On your GitLab, create a personal access token: **avatar → Edit profile → Access tokens → Add
   new token**. The board only reads, so `read_api` is enough.
3. Sign in. For gitlab.com, leave out `--hostname`:

   ```sh
   glab auth login --hostname gitlab.example.com
   ```

   Choose **Token**, paste it, and pick `ssh` or `https` to match how you clone.

4. Check it from one of your GitLab repos:

   ```sh
   glab auth status --hostname gitlab.example.com
   glab api "projects/:id/merge_requests?source_branch=:branch&per_page=1"
   ```

   The second command prints the newest merge request for your branch, or `[]`.

Within 3 minutes, cards with a merge request show a line such as `MR !42 · Approval required · CI failing`.

The board only asks GitLab hosts you are signed in to, so your token never goes anywhere else. If
your company GitLab uses its own certificate, ask IT for the certificate file and set it with
`glab`'s `ca_cert` setting (see `glab config --help`).

## What it can access

The board runs a background worker with your user account's access. It can:

- read your workspaces: names, branches, paths and agent status;
- open and create workspaces, and start agents;
- read the latest terminal output, and type into a terminal when you press **Send**;
- read token counts from your agent session history (never the conversations);
- show notifications;
- keep its boards and history in its own storage.

Its only network use is `gh` and `glab`, with your own sign-in, for request status, comments,
reviewers, merges, branch status (dev) and deployment status. It sends nothing anywhere else.

### Things it does without a click

| Action | Only when |
|---|---|
| Moves cards | the board's rules for that move are on |
| **Autopilot** starts agents | you turned Autopilot on for that board; the task is ready; In progress has room; under the daily limit |
| Asks an agent for a PR | you turned on "Ask the agent for a PR" for that board; once per finished turn; at most twice until a request appears; under the daily limit |
| Fixes failing CI | you turned on "Fix failing CI by itself" for that board; at most twice per request; under the daily limit |
| Rebases a request | you turned on "Rebase when the request has conflicts" for that board; at most twice per request; under the daily limit |
| Runs a station | you wrote a station for that board's column; a card entered it after you saved; under the daily limit |
| Asks reviewers | you listed reviewers for that board; once per request, never retried in a loop |
| Adds recurring tasks | a template repeats on that day (it adds a task; it does not start an agent unless Autopilot is on) |
| Keeps daily backups | once a day, in its own storage |
| Shows the morning digest | you set a digest time; once a day |
| Reads CI on the default branch | for an hour after you merged from the board with squash or a merge commit; at most every 5 minutes; it only reads |

### Things that need your confirmation

- **Merge**: you confirm, and the board checks the request again first. If approval was
  withdrawn or CI turned red, it refuses. Your repo's own rules still apply.
- **Reply**: types exactly the line you wrote, only when you press **Send**. Control keys are dropped.
- **Fix it**: review comments can come from anyone, so:
  - only comments from people who can write to the repo are included by default;
  - quoted text is marked as information, not instructions, for the agent;
  - nothing runs until you read the prompt and press **Start**.
- **Revert**: starts an agent only when you press it, in a new workspace; the agent opens a
  revert request for you to review and merge. The board pushes nothing to the default branch.
- **Restore from a file**: a backup file may come from someone else, so Autopilot is always
  off after a restore, and so are the factory loop and stations. The preview names boards with a
  custom prompt template, boards with stations, and boards whose features have a shared contract
  (it goes into every agent's prompt on Start all).

## Updates

New versions are published as tags (`v0.1.0`, `v0.2.0`, …). Orca updates plugins automatically unless
you turned that off in **Settings → Plugins**. Your boards are kept across updates.

## Remove

**Settings → Plugins → Installed →** the plugin's **⋯ → Remove…**

## Troubleshooting

| Problem | Fix |
|---|---|
| No **Board** in the sidebar | Open a workspace first. Check the plugin is switched on in **Settings → Plugins → Installed**. |
| "No readable orca-plugin.json was found" | Give the full folder path, such as `/Users/you/code/orca-workspace-board`, not `~` and not the file. |
| No pull or merge request on cards | Follow [the setup](#pull-and-merge-request-setup). The board's summary line says when `gh` or `glab` is missing or signed out. |
| Card says "dev branch?" or "no branch ending in dev" | The board found several branches ending in `dev`, or none. Set the exact name in **Settings → Plugins → Workspace Board**. |
| A card's status never changes | Start agents from Orca's agent picker, not by typing the command in a terminal. |
| No tokens on a card | Only agent sessions Orca linked to that workspace count. Link others from the card drawer. |
| Something else | Run `orca plugin logs <plugin-key>` (`orca plugin list` shows the key) and share the output. |

## For developers

### Setup with make

Run `make` to see every command. The usual order:

```sh
make setup                                   # install gh and glab, check node and Orca
make config                                  # sign in to GitHub
make config GITLAB_HOST=gitlab.example.com   # also sign in to your company GitLab
make doctor GITLAB_HOST=gitlab.example.com   # check tools, sign-ins, Orca and the plugin
make load                                    # load into Orca; prints the access it asks for
make approve                                 # approve that access, after reading it
```

While working: `make check` (validate, check the page, run the tests), `make watch` (live logs
and reloads), `make logs`, `make reload`, `make open`, `make unload`. Pass `ORCA=<path>` if the
`orca` command is somewhere else.

Without make (Orca must be running):

```sh
orca plugin validate .
orca plugin dev load . --approve <fingerprint>   # Orca prints the fingerprint the first time
orca plugin dev watch .                          # logs and reloads while you edit
```

### Tests

```sh
make test        # or: orca plugin test .
```

- `test/board-state.test.mjs`: the board's rules. Also runs with plain `node --test`.
- `test/worker.test.mjs`: the real worker against Orca's stand-in host (`orca/testing`).
- `test/handlers-smoke.test.mjs`: calls every request the panel makes.
- `test/panel-syntax.test.mjs`: checks every panel file parses, since nothing else loads them outside Orca.

### Files

| Path | What it is |
|---|---|
| `orca-plugin.json` | the manifest |
| `Makefile` | setup, sign-in and development commands |
| `worker/main.mjs` | the worker: shared state, refresh, timers and events |
| `worker/handlers/` | what the panel can ask, by feature: `tasks`, `start`, `review`, `drawer`, `announce`, `usage`, `backup` |
| `worker/*.mjs` | the board's rules, pure and tested (placement, tasks, templates, stats, backups, filters and more), and the `gh`/`glab` side (`cli`, `pr-status`, `mr-status`, `review-status`, `deploy-status`, `feedback`, `merge`) |
| `panel/board.html`, `board.css`, `board.js`, `ui.js` | the page: tabs, filters, cards and columns |
| `panel/dialogs/` | board settings, backup, Start, Fix it, Merge, Standup, Release notes, Stats |
| `panel/views/attention.js` | the Needs attention tab |
| `panel/*.js` | the card and task drawers, notes, templates, linked sessions, shortcuts and Undo |
| `test/` | the tests above |
