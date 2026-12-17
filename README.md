# Workspace Board for Orca

Jira-style boards of your Orca workspaces.

- One card per workspace, with its live agent status: Working, Needs you, Agent done, Terminal open, Idle.
- Columns from Todo to Done (editable per board, with optional limits such as `In progress | 3`).
- Several boards as tabs. Each board picks its workspaces by branch prefix, by project, by hand, or all.
- Drag cards between columns, or use the ‹ › buttons. Double-click or Open shows the workspace.
- Task cards for work that has no workspace yet. **Start** on a task card creates a workspace
  in a project you pick and starts an agent (Claude Code, Codex, …) with the task as its prompt.
- Full-width tab: **+ → New Workspace Board** in Orca's tab bar (or the command palette) opens the board in the main area.
- When an agent starts in a card that sits in the first column, the card moves to In progress;
  when it finishes in In progress, the card moves to In review. Both can be turned off per board.
- Pull request (GitHub) and merge request (GitLab, including your own company GitLab) status on
  each card: review state and CI, read with your own `gh` or `glab` sign-in. When it is merged,
  the card moves to Done.
- When a workspace is removed, its card leaves a **Removed** record in Done for 30 days
  (or until you delete it), so the board keeps a history of finished work.

## Install

Needs Orca 1.4.259 or later.

1. In Orca, open **Settings → Plugins**. If plugins are off, select **Turn on plugins**.
2. Choose **Add plugin → From a Git URL…** and paste:

   ```
   https://github.com/romvarac/orca-workspace-board#v0.6.0
   ```

3. Select **Continue**, check that the version is `0.6.0`, then **Install**.
4. Review the access prompt (see [Access it asks for](#access-it-asks-for)) and approve it.
5. Open any workspace, then click **Board** in the sidebar. Plugin panels only show beside an
   open workspace, so add a repo and open a workspace first if you have none.

From the command line instead (Orca must be running):

```sh
/Applications/Orca.app/Contents/Resources/bin/orca plugin install "https://github.com/romvarac/orca-workspace-board#v0.6.0"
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
- Start an agent in a workspace and its card moves to **In progress**. When the agent finishes,
  the card moves to **In review** (turn this off per board under **⋯**).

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
| No pull or merge request line on cards | GitHub: install `gh` and run `gh auth login`. GitLab: install `glab` (`brew install glab`) and run `glab auth login`, adding `--hostname <your GitLab host>` for a company GitLab. Only workspaces on this machine show status. The board's summary line says when a tool is missing or signed out. |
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
**Start** on a task, and stores its boards in the plugin's own storage.
Its only network use is pull and merge request status: every few minutes, and when an agent
finishes, it runs `gh` (for github.com repos) or `glab` (for any other host) in each workspace on
this machine, using your own sign-in. It sends nothing else anywhere. Without the tool, or signed
out, the board works and shows no status for those repos.

## Tests

```sh
node --test test/board-state.test.mjs
```

## Files

- `orca-plugin.json`: manifest
- `worker/main.mjs`: talks to Orca, stores boards, answers the panel
- `worker/board-state.mjs`: board rules (placement, auto-review, cleanup), shared with the panel
- `panel/board.html`, `board.css`, `board.js`: the board
