# History for Herdr

Find an agent conversation after closing its terminal. History keeps the last 200 confirmed closes across local and remote machines. Search by title, directory, workspace, machine, agent, date or session ID, then return to a verified conversation.

[Simplified Chinese guide](mods/history/README.md) · [Chinese preview](preview.zh-CN.png) · [How it works](RECIPE.md) · [MIT License](LICENSE)

![History showing searchable recent conversations grouped by day, using sample data](preview.png)

## Install

1. Use [Herdr Desktop](https://herdr.dev/) with `herdr-app`, `hc` and Node.js 22.15+ on PATH. Some native lookups need Python 3 on the machine running the agent. Tested on Windows with Herdr App 0.1.21 and Node 24. No npm install step is needed.
2. Read the code and copy only [`mods/history`](mods/history) into the app's `mods` directory. Keep the folder name. The default destination is `~/.config/herdr-app/mods/history`. Use `HERDR_APP_HOME` if you customized the app home. Check for an existing installation first.
3. Search for **History** in the command palette (`Ctrl+Shift+P` or `Cmd+Shift+P`). Choose **Open tab** or **Search and resume**. No layout or key changes are required.

English is the default. Use the language button next to **Refresh** to switch between English and Simplified Chinese. Herdr remembers the choice across AutoTidy, Favorites and History. Command palette titles stay in English and accept search terms in either language.

**Opening History for the first time starts a recorder.** It also imports up to 200 eligible entries from finished terminals retained by Core, including conversations closed before installation. For entries with a native ID it may check history on the original machine, including connected remote hosts.

Recording stays active when the panel closes. Click **Pause** to stop recording. You can still search earlier entries. Click **Start recording** to resume. Sessions closed while paused are skipped.

Each scan checks newly finished terminals retained by Core, including agents that started and exited between scans. A terminal that already returned to its shell does not produce another entry when that shell closes.

## Find a conversation

- Combine search terms, for example `remote codex` for remote Codex conversations or `local docs` for local work matching `docs`. Both language settings accept English and Chinese location keywords.
- **Resumable** filters to rows with a native identifier verified at recording time. **Resume** checks for a live pane first, then checks the machine and native history before starting the CLI. Press Enter with one recoverable result to open it.
- **Record only** marks entries without sufficient evidence. Missing history, removed terminals, very short sessions and unsupported CLI versions can limit recovery. OpenCode, Claude Code, Codex, Pi and Antigravity use different history formats.
- **Remove** and **Clear** require confirmation and affect this list only. Native transcripts and bookmarks remain on disk.

## Permissions and data

History can match a Codex thread name with a directory suffix against the original directory, activity time and rollout header. Antigravity fallback requires a unique top-level title in the matching workspace, activity during the terminal lifetime and a saved conversation. For Pi, the recorder checks a reported UUID or an explicit session file against the file header. A directory name alone leaves the entry marked **Record only**.

`data/history/worker.jsonl` keeps timestamps, worker state, reconnects, error codes and aggregate counts. It rotates at 512 KiB and keeps one previous file. The log excludes titles, paths, machine names, session IDs and conversation text.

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
