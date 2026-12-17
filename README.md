# Workspace Board for Orca

Jira-style boards of your Orca workspaces.

- One card per workspace, with its live agent status: Working, Needs you, Agent done, Terminal open, Idle.
- Columns from Todo to Done (editable per board, with optional limits such as `In progress | 3`).
- Several boards as tabs. Each board picks its workspaces by branch prefix, by project, by hand, or all.
- Drag cards between columns, or use the ‹ › buttons. Double-click or Open shows the workspace.
- Task cards for work that has no workspace yet.
- When an agent finishes in a card that sits in In progress, the card moves to In review (per board).

## Try it locally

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
and agent status, opens workspaces, and stores its boards in the plugin's own storage.
It makes no network requests.

## Tests

```sh
node --test test/board-state.test.mjs
```

## Files

- `orca-plugin.json`: manifest
- `worker/main.mjs`: talks to Orca, stores boards, answers the panel
- `worker/board-state.mjs`: board rules (placement, auto-review, cleanup), shared with the panel
- `panel/board.html`, `board.css`, `board.js`: the board
