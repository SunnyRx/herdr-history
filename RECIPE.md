# History

Find recently closed agent conversations across machines. Search a short local index, see which entries can be recovered and return to the original conversation when its native history is available.

![History](preview.png)

## What you see

Use a 660 × 600 dialog or a tab. A 46 px header holds a 16 px title, result count, a language button and **Refresh**. Under it, show a 32 px search input and **All** and **Resumable** filters. Use theme accent for the active filter and restore actions, muted 11.5 px details and 13 px titles. Scroll the list independently, grouping rows under today, yesterday or a date. Align local time to the right. Show the machine, workspace and agent underneath, followed by **Resume** or **Record only** and a remove action. Pin recorder status, pause or start, clear and the 200-entry limit to the footer. The screenshot uses sample data.

## How it behaves

- Check newly retained exits on each scan using a separate cursor per Core. Keep this cursor independent of the editable list. Avoid duplicates after a confirmed return to the shell. Write aggregate counts and error codes to a rotating log.
- First open starts the recorder unless paused. On its first scan, import up to 200 eligible entries retained by Core, including older conversations. Verify any native identifiers on their original machines. Closing the panel leaves recording active. The footer distinguishes running, paused, starting, offline, failed and missing workers. Active agents stay out of the list while working, blocked, done, idle or in error. A temporary foreground change, parking or a disconnected machine alone never constitutes a close.
- Confirm terminal exit or a sustained return to the root shell. Keep the latest close per machine, agent and native ID. Preserve unverified entries as metadata only. Refresh when history or health changes.
- Match all space-separated words, ignoring case, across title, directory, workspace, machine, agent, terminal, native ID and date. Recognize **local** and **remote** and their Chinese equivalents. Enter opens the only matching row if recoverable. Hover highlights a row and exposes details. Escape cancels a pending clear or removal. Both require confirmation. Clearing the list preserves original conversations.
- Focus a matching live pane before launching. Verify the original machine and history. Restore a parked agent where possible. Create a workspace on that same machine if necessary. Keep the panel open on failure.

## Built from

Use `shared` and `setShared` with `herdr.sessionMods.language` for the shared English and Simplified Chinese preference. Default to English. Keep the same `InputState` across language changes. Draw the translated search hint behind the input when empty.

Install `mods/history/`. Register `tab.new` and `mod.open` in `mod.json`. A layout block with `content.mod` set to `history` and `content.props.bare` set to `true` uses a compact 34 px header. Build the GPUI view with `InputState`, `theme()`, `terminals()`, `nextCommand()`, `readTextFile()` and `watchFolder()`. Skip side effects during `checking()`. Use `exec` for Node helpers.

`action.mjs` manages one independent `herdr-history` worker using `hc run --no-parent`. `worker.mjs` subscribes to `hc events --json` and reconciles on changes and once a minute. `records.mjs` combines `hc connect` snapshots, `herdr-app ls` and optional parked metadata. Use `hc exec` for Python 3 or `agy` on the original machine. Reopen with `pane.focus`, `tab.new`, `space.new` or `hc label`. Store metadata and health in `data/history` with an atomic JSON index and a SQLite lock. Use `data/session-launches.sqlite` to suppress duplicate requests for 60 seconds, including requests from Favorites.

## Watch out

Use Node 22.15+ and Herdr Desktop with `hc`. Store titles, paths and identifiers without transcripts, raw command lines or terminal output. Keep the index within Herdr's 1 MiB file limit. Handle immediate removal by matching exit evidence to process identity. Recheck when the turn changes and retry failed lookups. Some very short or already removed sessions can be missed. A pause discards active tracking. Reject a stale scan after pause or clear. A native file or CLI can disappear after an entry was recorded.

Use isolated Python with `-I -S` for lookups. Check the mod with `node --test` and `herdr-app check mods/history`.

## Done when

With a disposable session, confirm that parking creates no row, closing creates one, and another close of the same native session updates it. Check mixed search terms and the recoverable filter. Confirm that pause survives reopening the panel and a metadata-only row has no launch action.
