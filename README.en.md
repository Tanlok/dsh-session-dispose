# dsh-session-dispose
<img width="120" height="120" alt="Closure" src="https://github.com/user-attachments/assets/822170d4-632f-40c2-a91a-64fd129758ab" />

**English**: [README.en.md](README.en.md) | **中文**: [README.md](README.md)

Adds a **Delete session** action to [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH): remove a single conversation from its context menu instead of deleting a whole workspace.

## Features

- **Session context menu** (sidebar session row, conversation header) → **Delete session**
- A confirmation dialog names the session; the delete button uses the danger style
- If the session is running work, the dialog offers "Stop running work first"
- Really deletes: retires a live Agent → removes the stored log directory → drops workspace accounting / archive / pin → removes the projection cache
- The row disappears immediately after deletion; no restart needed

> ⚠️ Deletion is **not reversible**: the session log leaves the disk and there is no trash.

## Install

### From GitHub (recommended)

**Settings → Plugins → Add plugin**, and enter the package spec:

```
github:Tanlok/dsh-session-dispose
```

or the full repository URL:

```
https://github.com/Tanlok/dsh-session-dispose
```

### From a local directory

**Settings → Plugins → Add plugin**, choose this directory; or point the plugin manager's `install_bundle` at it.

Reload the plugin (or restart DSH), then open a session's context menu to see **Delete session**.

## Compatibility

- Built for DSH `0.3.0-rc.2` (`engines.dsh: ^0.3.0-rc.2`)
- Only the bundled JSONL session storage backend is supported
- Available only on the desktop / local Web GUI same-origin route

- [docs/DETAIL.md](docs/DETAIL.md) — English details (features, limits, API)
- [docs/DETAIL.zh.md](docs/DETAIL.zh.md) — 中文详情

## License

[MIT](LICENSE)
