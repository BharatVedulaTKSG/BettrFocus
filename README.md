# Focus

**A local time tracker for macOS that watches what you actually do and fills in your timesheet for you.**

Focus puts two streams side by side: the time you *log* (projects, entries, billable hours) and the time you *spent* (apps, windows, browser tabs, meetings, Claude Code and Codex sessions). From the second it proposes the first: unlogged stretches of work show up on your calendar as dashed entries with a project and a description already filled in. Approve with ✓, dismiss with ✗. Meetings log themselves when they end.

No account, no cloud, no telemetry. Everything lives in one SQLite file on your Mac, and the descriptions are written by Apple's on-device model.

![The week calendar: entries, dashed suggestions to approve or dismiss, an upcoming meeting, and the activity strip beside each day](docs/screenshots/suggestions.png)

> Focus started as [szmichalczyk/focus-app](https://github.com/szmichalczyk/focus-app), a beautifully made manual tracker with an activity stream. This fork adds the parts that do the logging for you. See [What's new](CHANGELOG.md).

## What it does for you

### Suggestions where the time happened
- Every stretch you were at the computer that no entry covers becomes a **dashed tile** on the calendar, in the shape of the entry it would become: description, project pill, length.
- **✓** logs it, **✗** dismisses it (it stays dismissed), a click opens it to adjust first. **Accept all** in the toolbar.
- **Duplicates merge.** Back-to-back stretches of the same work become one suggestion; a stretch that continues an entry you already logged *extends* that entry instead of adding a second one. Two entries of the same work can be merged from the editor.
- Short stretches of only chat, mail or generic browsing aren't suggested. They say nothing about the work.
- Entries, meetings and suggestions share one layout: anything at the same time sits **side by side**, never on top.
- An end-of-day notification (18:00 by default) tells you how much of the day is still unlogged.

### Projects, filled in
- **Auto-assign rules** per project: a folder (editor workspace, Claude Code or Codex project), a website and its subdomains, an app, a keyword in a window or meeting title, or a calendar.
- **Rules that learn.** Log activity to a project and Focus offers to remember its folder or website ("Always assign folder `halcyon-app` to Halcyon").
- **History.** With no matching rule, Focus looks at what you logged before during the same folders, sites and windows (last 120 days) and proposes that project.

### Descriptions, written on your Mac
- With Apple Intelligence on (macOS 26+), Apple's on-device model names the task from window, file, tab and session titles: *"Debugged silent push notifications on iOS"*, not *"Xcode"*.
- Without it, the longest agent session or window title is used. Nothing leaves the Mac either way.

![Clicking activity proposes the entry: description, project from your rules, the unlogged part of the time, one click to log](docs/screenshots/proposal.png)

### Meetings
- Events from the Calendar app (iCloud, Google, Exchange: whatever macOS syncs) sit beside your entries. Declined invitations are left out.
- **They log themselves.** When a meeting with other people ends, it becomes an entry with its project from your rules. If the call ran over (Teams, Zoom, Meet, Webex or FaceTime still showing a call window), the entry ends when the call did. Personal blocks like "Focus time" are never logged on their own.
- Each meeting is logged once: delete the entry and it stays deleted.

### Quick add from anywhere
- A global shortcut (⌃⌥Space, change it in Settings) opens a Spotlight-style panel over any app.
- `Fixed login bug 45m @northwind $` logs 45 minutes ending now, on Northwind, billable. `standup 9:30-9:45 yesterday` logs that range. A line with no time starts the timer.
- The project defaults to what you're doing right now. Tab completes projects and recent descriptions.

### Notes
- Every entry has a notes field for what happened during that time. Notes show in the tile's tooltip and in the CSV export.

## Everything else

- **Timer and calendar.** One-line timer bar and a menu-bar timer. Week calendar: drag to draw, move and resize entries, click to edit. Mix, Time and Activity views.
- **Automatic activity.** The frontmost app and window, the active tab in Chromium browsers and Safari, Claude Code and Codex sessions by project. Pauses on idle, lock and sleep. Never tracks itself or macOS system dialogs.
- **Activity insights.** Active time by hour and by day, top apps with trends, and where the time went down to the window or session.
- **Reports.** Hours and earnings by day, week, month, year or all time; per-project breakdown; CSV export. Currencies are never added together.
- **Projects.** Colours, clients, rates, billable defaults, a report page each, archiving.

| | |
|---|---|
| ![Activity](docs/screenshots/activity.jpg) | ![Reports](docs/screenshots/reports.jpg) |

## How it works

A small native helper (`native/helper/main.swift`) runs beside the app: it samples the frontmost window through the Accessibility API and reads browser tabs in-process (no `osascript` every five seconds), hears app switches the moment they happen, reads the calendar through EventKit and talks to Apple's on-device model. The Electron app speaks to it over JSON lines on stdio and falls back to `osascript` if it's missing.

Suggestions are pure functions over your data (`src/shared/attribution.ts`): union the activity, subtract what's logged and the meetings, group what's left into blocks, drop the noise, merge duplicates, attribute by rules. Covered by `npm test`.

## Privacy

- No network calls, no telemetry, no account. Your data stays in `~/Library/Application Support/Focus/focus.db`.
- Window titles are read by the on-device model only. Calendar access is read only.
- Database migrations are append-only and only ever add tables and columns.

## Install

There's no signed download for this fork yet: build it (about two minutes). Requires an Apple Silicon Mac, Node 22+ and the Xcode Command Line Tools (for the Swift helper).

```bash
git clone https://github.com/BharatVedulaTKSG/BettrFocus.git
cd BettrFocus
npm install
npm run make
```

Move `out/Focus-darwin-arm64/Focus.app` to Applications and open it. Upgrading from the original Focus keeps all your data; back up `~/Library/Application Support/Focus/` first if you want to be able to go back.

### Permissions
- **Accessibility** reads window titles. Without it, only app names are recorded.
- **Automation** reads the current browser tab. macOS asks once per browser.
- **Calendar** shows and logs meetings. Turn it on in Settings → Calendar.
- **Notifications** for logged meetings and the end-of-day reminder.

Each local build is signed ad hoc, so macOS treats a rebuilt app as new and may ask for these again.

## Development

```bash
npm start          # run from source (builds the helper first)
npm run demo       # sample data and a frozen clock, for screenshots; your database isn't touched
npm test           # unit tests for suggestions, merging, meetings, quick add and layout
npm run typecheck
npm run helper     # rebuild only the Swift helper
```

### What's where
- `src/main/db.ts`: SQLite (better-sqlite3) with projects, entries, activity, rules and settings. Migrations are an append-only array.
- `src/main/monitor.ts`: frontmost app and window, through the helper. Pauses on idle, lock and sleep.
- `src/main/helper.ts` + `native/helper/main.swift`: the native helper and its client.
- `src/main/calendar.ts`, `src/main/meetings.ts`: calendar events and logging meetings when they end.
- `src/main/describe.ts`: descriptions from the on-device model, projects from history.
- `src/main/review.ts`, `src/main/windows.ts`: the end-of-day reminder, the quick-add panel and its shortcut.
- `src/shared/attribution.ts`, `src/shared/meetings.ts`, `src/shared/quickParse.ts`: the pure logic, with tests in `tests/`.
- `src/renderer/features/`: the calendar, quick add, activity, reports, projects and settings screens.

Built with Electron Forge, Vite, React 19, TypeScript, Reshaped and Swift.

## Credits

Focus was created by [szmichalczyk](https://github.com/szmichalczyk) ([original repository](https://github.com/szmichalczyk/focus-app)): its design, calendar, activity stream, reports, and Claude Code and Codex tracking are their work. If you like the app, [buy them a pizza](https://www.buymeacoffee.com/szmichalczyk).

## License

[MIT](LICENSE)
