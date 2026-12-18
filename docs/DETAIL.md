# Delete session / 删除会话

Adds a "Delete session" action to the DeepSeek Harness session list, so removing one conversation no longer means deleting a whole workspace.

## Where to use it

- **Session context menu** (sidebar session row, conversation header) → **Delete session**: deletes exactly that session.

The menu item reuses the shipped "delete workspace" trash icon (the `workspace.delete` key in the `contextMenu.icon` slot), so it matches the neighboring built-in items without shipping a separate SVG.

A confirmation dialog names the session being deleted and uses the danger style for the delete button. If the session is running work, the dialog adds a note and a "Stop running work first" checkbox; without it, the Host refuses the delete and says what is still running.

If the deleted session was the one currently open, its row disappears when the removal notification arrives. The plugin does not create a new session and does not navigate.

## What gets removed

1. Running turns / subagents / background jobs / schedules (when "stop first" is checked, or when nothing is running).
2. A live Agent is retired through its own lifecycle effect: it leaves the live registries and releases its write handle, so a later append cannot resurrect it.
3. Workspace accounting (membership), archive and pin membership.
4. The stored session log directory `<DSH_HOME>/sessions/<project-dir>/<sessionId>/`.
5. This session's projection cache record `<DSH_HOME>/storages/session_projcache/sessions/<id>.json`.

**Not reversible**: the conversation really leaves the disk; there is no trash. The dialog says so.

Deleting a session that is already gone from disk counts as success (idempotent) instead of failing.

## Limitations

- Deletion goes through the Host's same-origin route `/_dsh/session-dispose`, available only on the local Web GUI (or with a valid login cookie).
- If a session is still held by a live Agent in this process and its lifecycle effect cannot be found, the delete is refused and suggests restarting Harness first — no half-deleted state where files are gone but memory still lists the session.
- Only the bundled JSONL session storage backend is supported; other backends fail with a clear message instead of silently leaving data behind.
- Before removing the log directory, the plugin checks the directory name against the session id and refuses a mismatch, so a neighboring session cannot be deleted by mistake.

## Configuration

None. The plugin only uses services already present on the Host (`webServer`, `sessions`, `agents`, `workspaceRegistry`, `sessionPersistence`, `configEditor`) plus Node builtins, so a linked local directory works with no dependencies installed.

## API

`POST /_dsh/session-dispose`

| Field | Meaning |
| --- | --- |
| `sessionId` | Delete one session |
| `sessionIds` | Delete a batch of specified sessions |
| `workspaceId` | Delete every session the workspace accounts for (API-level capability, no UI entry) |
| `stopActivity` | `true` stops running work before deleting |

Returns `{ ok, deleted: [...], failed: [...], results: [...] }`. Each result carries `code` (`active` = still running, `in-use` = still held by a live Agent, `files` = storage failure) and `reason`.
