# History for Herdr

Find an agent conversation after closing its terminal. History keeps the last 200 confirmed closes across local and remote machines. Search by title, directory, workspace, machine, agent, date or session ID, then return to a verified conversation.

[中文使用指南](mods/history/README.md) · [How it works](RECIPE.md) · [MIT License](LICENSE) · Chinese interface

![History showing searchable recent conversations grouped by day, using sample data](preview.png)

## Install

1. Use [Herdr Desktop](https://herdr.dev/) with `herdr-app`, `hc` and Node.js 22.15+ on PATH. Some native lookups need Python 3 on the machine running the agent. Tested on Windows with Herdr App 0.1.21 and Node 24. No npm install step is needed.
2. Read the code and copy only [`mods/history`](mods/history) into the app's `mods` directory. Keep the folder name. The default destination is `~/.config/herdr-app/mods/history`. Use `HERDR_APP_HOME` if you customized the app home. Check for an existing installation first.
3. Search for **History** in the command palette (`Ctrl+Shift+P` or `Cmd+Shift+P`). Open a tab or dialog. No layout or key changes are required.

**Opening History for the first time starts a recorder.** It also imports up to 200 eligible entries from finished terminals retained by Core, including conversations closed before installation. For entries with a native ID it may check history on the original machine, including connected remote hosts.

Recording stays active when the panel closes. Click **暂停** to stop recording. You can still search earlier entries. Click **开始记录** to resume. Sessions closed while paused are skipped.

## Find a conversation

- Combine search terms, for example `远程 codex` for remote Codex conversations or `本机 docs` for local work matching `docs`.
- **可恢复** filters to rows with a native identifier verified at recording time. **恢复对话** checks for a live pane first, then checks the machine and native history before starting the CLI. Press Enter with one recoverable result to open it.
- **仅记录** marks entries without sufficient evidence. Missing history, removed terminals, very short sessions and unsupported CLI versions can limit recovery. OpenCode, Claude Code, Codex, Pi and Antigravity use different history formats.
- **移除** and **清空** require confirmation and affect this list only. Native transcripts and bookmarks remain on disk.

## Permissions and data

A local Node worker subscribes to `hc events` and reads Core and layout information. It may run isolated Python 3 or an agent CLI via `hc exec` on the original machine to inspect native session metadata. Opening a result may focus a pane, restore a parked terminal, or start a tab or workspace. The mod has no external analytics service.

`data/history/recent.json` in the app home includes active and closed session metadata, including titles, paths, machine names and identifiers. These can reveal sensitive information. History does not copy transcripts, terminal output or raw launch commands into its index. Protect this directory. It is not a backup of the conversations.

[Favorites](https://github.com/SunnyRx/herdr-favorites) is optional. Both mods share a 60-second launch guard using a digest and timestamp in `data/session-launches.sqlite`. If [AutoTidy](https://github.com/SunnyRx/herdr-auto-tidy) is present, History can use its parking information to reconnect a running agent. Neither companion is required.

Before upgrading or removing the folder, pause the recorder in the panel or run `node action.mjs pause` from the installed `history` directory. Keep `data/history` to preserve the list. There is no system startup task.

## Verify a checkout

```sh
node --test
herdr-app check mods/history
```

Tests use temporary stores and simulated Core events. New runtime files must also be added to the allowlist in `.gitignore`.
