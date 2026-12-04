# Changelog

All notable changes to Focus. To install, see [Install](README.md#install).

## 0.5.0 — 2026-12-03

### Changed: doing less work
- **Event-driven capture.** The native helper reports the frontmost window only when it changes (app switches, focused-window and title changes through Accessibility notifications, a 30-second safety check), instead of being asked every five seconds.
- **Batched writes.** The running activity row is extended in memory and written once a minute or when it ends, not on every sample. Settings are cached instead of read from the database each time.
- **Changes pushed, not refetched.** New and changed activity rows are sent to the window and merged in place; the week is no longer reloaded on every app switch or every 30 seconds.
- **Suggestions computed once.** Unlogged blocks are worked out per day in the background and cached until that day's data changes, instead of recomputed for the whole week every minute.
- **Agent logs on change.** Claude Code and Codex logs are read when the files change (file-system events), at most once a minute while they change and not at all while they don't, instead of scanned every minute.
- **Descriptions written once.** Each finished block is described once, in the background, with a structured on-device model call; the description is stored by the set of windows it came from, so it survives restarts.
- **Database upkeep.** Identical back-to-back activity rows are merged daily (nothing is lost). New indexes for history lookups. Optional: clear window titles older than 90 days to a year (Settings → Data; off by default).



### Added
- **Suggestions on the calendar.** Unlogged time appears as dashed entries where it happened, with a project and a description. ✓ logs, ✗ dismisses, a click edits; Accept all in the toolbar. Duplicates merge, and a stretch next to an entry of the same work extends it. Short chat-only stretches aren't suggested.
- **Meetings log themselves** when they end, stretched if the call ran over. Each meeting is logged once.
- **Projects from history:** without a rule, the project you logged before for the same folders, sites and windows.
- **Proposed entry** in the activity popover: one click to log the unlogged part of a session.
- **Notes** on every entry, and **merging** two entries of the same work.
- Entries, meetings and suggestions sit side by side when they overlap.
- **Calendar.** Meetings from the Calendar app (iCloud, Google, Exchange: anything macOS syncs) appear in the week view behind your entries, with all-day events in the day header. Click a meeting to log it in one step. Pick which calendars show in Settings. Declined invitations are left out. Read only.
- **Auto-assign rules.** Tie folders (editor workspaces, Claude Code and Codex projects), websites, apps, title keywords and calendars to a project, in the project dialog. Activity takes the project's colour in the calendar, and logging activity or a meeting fills in the project and its billable default.
- **Rules that learn.** When you log activity to a project, Focus offers to remember its main folder or website ("Always assign folder halcyon-app to Halcyon").
- **End-of-day reminder** (18:00 by default, adjustable in Settings) when part of the day is unlogged.
- **Descriptions written on your Mac.** With Apple Intelligence on (macOS 26+), Apple's on-device model names the task from window, file, tab and session titles. Without it, the longest session or window title is used. Nothing leaves the Mac.
- **Quick add from anywhere.** A global shortcut (⌃⌥Space by default, change it in Settings) opens a small panel: "Fixed login bug 45m @northwind $" logs 45 minutes ending now; "standup 9:30-9:45 yesterday" logs that range; a line without a time starts the timer. Tab completes projects and recent descriptions. Also in the menu bar.

### Changed
- Activity is sampled by a small native helper (Swift) instead of starting an `osascript` process every five seconds, which uses less battery, and app switches are recorded right away. The old way remains as a fallback.

## 0.3.4 — 2026-11-16

### Added
- **Codex session tracking.** Focus now reads Codex session logs (`~/.codex/sessions`) next to Claude Code ones. Each session shows up as Codex in the activity stream, Activity and project reports, with the project folder and the thread name (or the start of your first prompt). Renamed threads follow along.
- Codex reviewer, subagent and `codex exec` threads are skipped, so only sessions you started count.
- A **Codex sessions** switch in the welcome screen and in Settings (on by default). Nothing from the conversation itself is kept.

### Changed
- Claude Code and Codex are grouped the same way: "Group sessions by" Project or Session.

## 0.3.3 — 2026-11-16

### Fixed
- No more Keychain password prompt for "Focus Safe Storage". Focus doesn't use the Keychain at all now. If you saw the prompt, you can delete that item in Keychain Access.

## 0.3.2 — 2026-11-16

### Fixed
- Downloaded copies no longer read as "damaged": the finished app is re-signed so its signature is valid.
- Building from a fresh clone (`npm install && npm run make`) produces an app that opens.

### Docs
- Current macOS steps for opening an app from an unidentified developer. Apple Silicon only.

## 0.3.1 — 2026-11-16

### Fixed
- The packaged app crashed on start ("Cannot find module 'better-sqlite3'"). The database module now ships inside the app.

## 0.3.0 — 2026-11-16

### Added
- First-launch welcome: what Focus records, a switch per source and the Accessibility step. Nothing is recorded until you finish it.
- Empty states for the calendar, reports and sidebar, and an Accessibility nudge.
- Error states: a screen that fails shows a retry instead of going blank, and a banner appears when data can't be read.
- Press feedback on calendar tiles, SF Symbols throughout, unified sidebar rows.

## 0.2.0

- First public version: timer and week calendar, automatic activity (apps, windows, browser tabs, Claude Code sessions), reports and projects.
