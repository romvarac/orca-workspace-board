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
- Desktop notifications when an agent needs you, CI starts failing, or a request is approved or
  merged (each can be turned off in the plugin's settings), and a status bar count such as
  `1 needs you · 2 CI failing`. Clicking it opens the workspace that needs you.

## Install

Needs Orca 1.4.259 or later.

1. In Orca, open **Settings → Plugins**. If plugins are off, select **Turn on plugins**.
2. Choose **Add plugin → From a Git URL…** and paste:

   ```
   https://github.com/romvarac/orca-workspace-board#v0.7.1
   ```

3. Select **Continue**, check that the version is `0.7.1`, then **Install**.
4. Review the access prompt (see [Access it asks for](#access-it-asks-for)) and approve it.
5. Open any workspace, then click **Board** in the sidebar. Plugin panels only show beside an
   open workspace, so add a repo and open a workspace first if you have none.

From the command line instead (Orca must be running):

```sh
/Applications/Orca.app/Contents/Resources/bin/orca plugin install "https://github.com/romvarac/orca-workspace-board#v0.7.1"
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
**Start** or **Fix it**, shows desktop notifications, and stores its boards and settings in the
plugin's own storage.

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
node --test test/board-state.test.mjs
```

## Files

- `orca-plugin.json`: manifest
- `worker/main.mjs`: talks to Orca, stores boards, answers the panel
- `worker/board-state.mjs`: board rules (placement, auto-review, cleanup), shared with the panel
- `worker/task-details.mjs`: task fields, readiness, prompt template filling
- `worker/alerts.mjs`: which changes notify, and the status bar text
- `worker/feedback.mjs`: review comments (with author trust) and failing checks for **Fix it**
- `worker/fix-prompt.mjs`: the fenced, cleaned **Fix it** prompt
- `worker/pr-status.mjs`, `mr-status.mjs`, `review-status.mjs`, `cli.mjs`: pull and merge request status
- `panel/board.html`, `board.css`, `board.js`, `task-drawer.js`: the board
