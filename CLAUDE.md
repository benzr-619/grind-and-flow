# CLAUDE.md — Grind & Flow

## [AUTOMATIC MAINTENANCE]

New area-specific detail is appended directly to a targeted `.claude/rules/<area>.md` with a one-line pointer here — no rewrite of this file. Changing behavior already documented here requires confirmation first.

**After every session where a bug was fixed, a schema fact was discovered, or a gotcha was identified: update the relevant `.claude/rules/<area>.md` file immediately — do not wait to be asked.** If no rules file fits, create a new one under `.claude/rules/`. This is mandatory, not optional.

- [Time blocks + done-logging](./.claude/rules/one-list.md#time-blocks-done-logging-starting-from-the-bar-2026-11-29) — `block` / `block 45m` / `done` / `done 1h` in step 2 (log-only: `archive` row + `done` event, `archive.type = 'block'` for blocks); ⌥S / ⌥⇧S start what's typed in the bar; hover start on every Today row; inline minute edits in the Log. Live block in Focus: [focus-mode § Time blocks](./.claude/rules/focus-mode.md#time-blocks--started-meta-2026-11-29).
- [Log area edit](./.claude/rules/one-list.md#log-area-edit-2026-12-02) — click a finished row's / block's area in the Log → chip picker (AREAS + none), saves at once via `Data.setArchiveArea`; Esc / outside cancels; still-open rows not editable.
- [Quick tasks](./.claude/rules/one-list.md#quick-tasks--a-size-flag-2026-12-01) — `effort = 'S'`; `quick` / `q` in step 2 stacks with asap / a date / every …, trailing `quick` in the title; Offered "quick (n)" filter (all quick incl. pinned recurring, no limit, resets daily); marker in every view; detail toggle; Everything `size` group-by; phone chip. No staleness/ranking change.
- [Ideas = lowest priority + the "when" field](./.claude/rules/one-list.md#ideas-are-a-priority-level--the-when-field-2026-12-16) — an idea is an `open` task with `urgency = 'idea'` (status `idea` retired); never ranked/offered except under Offered's "ideas (n)" filter (one filter at a time); the detail popover's priority/due/size controls are one text field parsed by `parseWhen`.
- [Urgency model](./.claude/rules/one-list.md#urgency-model-asap--soonish--blank-2026-11-29) — asap → soonish → blank (null); `norush` / whenever retired 2026-11-29; Everything buckets Now · Soonish · Whenever · Later · Ideas.
- [One List](./.claude/rules/one-list.md) — the desktop app: `_renderOL()` (`olView` today / everything / log); Today + Offered ranking (`RANK_WEIGHTS`), Tab-flow entry bar (`parse.js` / `GFParse`), duplicate hint, Everything clusters + inline detail popover, Log.
- [Capture capitalization](./.claude/rules/one-list.md#entry-bar-_entrybarhtmlctx-ctx--today--everything) — `GFParse.normalizeCase` (sentence case + `CASE_WORDS` acronyms/names, add-only) on new titles in `_olSave` / `_phSave`; never on detail edits.
- [Keyboard shortcuts](./.claude/rules/one-list.md#keyboard-shortcuts-2026-11-26--desktop-only) — the `SHORTCUTS` map in app.js, matched on `e.code`: ⌥T ⌥E ⌥L · ⌥S · ⌥/ (work while the entry bar has focus) · ⌥⇧S (start in flow) · Focus: Space, Esc, ⌥Enter (Done), ⌥W (flow), ⌥F (raise the pop-out); ⌥ focus combos also work from Today during a pop-out session; one document keydown listener from `init()`; hold ⌥ ~400ms → faint key hints on `[data-sc]` controls.
- [Phone](./.claude/rules/mobile.md) — ≤640px surface (`_renderPhone`): numbered Today (quiet line after 10, no start); swipe right = done / left = not today (35% commit, 4s undo, recurring undo removes the spawn); long-press 300ms + drag = reorder (`Data.reorderToday`); "Plan · N offered" handle → 85% slide-up sheet = desktop's Offered (`_olOffered`, + → end of Today via `_olPullMeta` + `Data.pullToToday`). [Details](./.claude/rules/mobile.md#phone-today--gestures--plan-sheet-2026-12-07).
- [Drag between clusters in Everything](./.claude/rules/one-list.md#everything--drag-between-clusters-2026-12-16) — dropping an item on another cluster sets what the group-by sorts on (area / urgency / quick / idea); Later without a date opens the "when" field; date entered and recurring schedules can't be dragged; undo in the bar's hint line.
- [Log by week + phone Log](./.claude/rules/one-list.md#log-by-week--hours-by-area-2026-12-07) — always opens on this week (‹ › step); big week total + one line of areas on top, the same on desktop and phone (`_logTopHtml`; bar rows were tried and dropped — the user preferred the original look); time counts on the day it was **worked** (event `at`), not the completion day; `_logData` + `_logTopHtml` shared. Phone: Today · Log text nav at the top ([mobile § Log](./.claude/rules/mobile.md#phone-log--top-nav-2026-12-07)), read-only Log, + and Plan only on Today.
- [Phone capture](./.claude/rules/mobile.md#phone-capture--floating--and-entry-sheet-2026-12-07) — floating `#ph-fab` (hidden under Plan) → `#ph-cap` sheet kept on the keyboard via `visualViewport`; plain title (normalizeCase only, no parsing) + chips: area · asap/soonish/in 3d/in 1w/pick date/idea · + Today/quick/done (+ optional time); saves via `Data.addTask` / `Data.logEntry` exactly like the desktop bar; stays open + focused between saves. Old capture bar removed.
- [Focus Mode orb](./.claude/rules/focus-mode.md) — **pop-out by default** (Document PiP opened inside the start gesture; Today stays usable with an "in focus" line; closing the window = Back to Today); full-screen `#focus-zone` overlay is the fallback. Flow mode (`_flowMode`, no breaks, clock counts up from the task's total time so far, off → 5-min segment), work time in seconds incl. the work→break boundary overrun, no start-next after Done.
- [Recurring tasks](./.claude/rules/recurring-tasks.md) — rolling/anchored data + spawn/due logic (kept); created via `every …` in the entry bar, pinned in Offered when due, edited in `openRecurringModal`. Top of the file says what changed for One List.
- [nth-weekday recurrence](./.claude/rules/recurring-tasks.md#nth-weekday-recurrence--every-2nd-and-4th-monday-2026-11-26) — `every 2nd and 4th mon` / `every last fri` → `recurrenceNth`; anchored next date starts after the later of completion and due date.
- [Supabase MCP](./.claude/rules/supabase-mcp.md) — project id, migrations (incl. `one_list_model`), gotchas.
- [Recurring completion without a prompt + per-row write order](./.claude/rules/recurring-tasks.md#no-confirm-prompt--completed-rows-actually-leave-tasks-2026-12-01) — anchored spawns directly (`_recurNextNote` flash/toast); `data.js` `_inOrder` chains every write per table+id so a delete can't be overtaken by an earlier upsert.
- [Shift hours in the Log](./.claude/rules/shifts.md) — ShiftAdmin iCal → edge function `sync-shifts` (URL only in the secret `SHIFTADMIN_ICS_URL`) → `shifts` table; syncs last week + this week only, on load / tab visible, ≤ every 6h; exclusion patterns in the function; desktop Log line "shifts · 21h" (ended shifts, by start week), never in totals, never on the phone.
- `.claude/rules/_retired/` — Tasks board, Projects canvas, Week view, Inbox Review (deleted 2026-11-25; history only).

---

> This file is the persistent context document for this codebase. Read it at the start of every session. Update it after any change that affects the data model, module interfaces, or feature status.

---

## App Overview

Grind & Flow is a single-user personal to-do app built around **one list** (rebuilt 2026-11-25 — see `ONE-LIST-BRIEF.md`, progress log `ONE-LIST-PROGRESS.md`). The previous app went unused because it needed upkeep; the principles now are: one list always visible, no upkeep, nothing disappears on its own, Today is a fresh page each day, capture is one line, simple first.

- **Today** (desktop home) — a numbered list you build each morning, drag to reorder, start item 1 into Focus.
- **Offered** — a ranked column beside Today (due recurring tasks pinned on top, then transparent points); "I'm set ✓" puts it away for the day.
- **Entry bar** — one line: title → Tab → priority (asap / soonish / idea) / date → Tab → area. `every …` makes a recurring task; `idea` / `i` in step 2 or an `idea:` prefix makes an idea.
- **Everything** — "zoom out": every open task (ideas included) and recurring task floating in clusters by area / urgency / date entered.
- **Focus** — the breathing-orb timer in a small always-on-top pop-out window (full-screen overlay as the fallback); flow mode for no-break stretches.
- **Log** — week of finished tasks and focus minutes by area.
- **Phone** — Today with swipe (done / not today) + long-press reorder, a slide-up Plan sheet (the Offered list), a floating + that opens an entry sheet (title + tap chips).

Areas: exactly five — **Research, AMD, EDBA, Home, Clinical** (Clinical added 2026-11-30, migration `add_area_clinical`; step-3 letter `c`, `#clinical`, token `--area-clinical`) — one optional area per task. Tags, projects, Inbox, the Kanban board, Week view and Archive view are gone. Installable PWA. **Aesthetic:** minimal — Inter, off-white ground, near-black ink, almost no chrome (Design.md §0); the old planner look survives only inside the Focus overlay.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | Vanilla HTML / CSS / JS — no framework, no build step |
| Database + Auth | Supabase (Postgres + Auth), JS SDK v2 via CDN |
| CDN dependency | `https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2` |
| Fonts | Inter (Google Fonts, the app); Bricolage Grotesque / Source Serif 4 / JetBrains Mono (Focus overlay only) |
| PWA | `manifest.json` + `sw.js` (network-first, cache `gf-shell-v5`) |
| Hosting | GitHub Pages at `/grind-and-flow/` |
| Supabase project | `https://copzqbnjoakvcrvmedev.supabase.co` |
| Supabase MCP | Connected — project ID `copzqbnjoakvcrvmedev`. Use MCP tools for schema changes, migrations, and data inspection. See `.claude/rules/supabase-mcp.md`. |

Script load order in `index.html` is load-order dependent: `data.js` → `parse.js` → `auth.js` → `app.js`. Do not reorder.

---

## Module Map

### `auth.js` — Auth layer
Initializes the Supabase client, resolves the session, renders the sign-in overlay. Injects the client into `data.js` via `Data.setClient()` before any data calls, then calls `App.init()`. Owns the `DOMContentLoaded` entry point.
**Must not:** contain UI rendering logic beyond the auth overlay, know the schema, or call `Data.*` other than `setClient()`.

### `data.js` — Persistence layer
All Supabase reads/writes. Optimistic: every mutation updates in-memory `_state` (`tasks`, `archive`, `events`) immediately, then syncs in the background. Field mappers camelCase ↔ snake_case.
- Shifts (2026-12-07): `shifts()`, `syncShifts(from, to)` (invokes the `sync-shifts` edge function — the only `functions.invoke` in the app).
- Generic: `load`, `get`, `findItem`, `upsertTask`, `deleteItem`, `archiveItemWithDate`, `restoreFromArchive`, `deleteFromArchive`.
- One List: `addTask({title, urgency, dueDate, area, toToday, isIdea, source, notes, recur})` (the single creation path; `recur` = recurrence fields → status `recurring`), `pullToToday(id, meta?)`, `sendBack`, `reorderToday(ids, movedId?)`, `completeTask(id, {minutes, seconds, dateStr, meta})` (archives immediately; `meta` merges over the position meta), `logEntry({kind:'block'|'done', title, area, seconds, meta})` (log-only archive row + `done` event — never a task), `setLoggedSeconds(archiveId, secs)` (Log inline edit), `setArchiveArea(archiveId, area)` (Log area edit — AREAS or null, archive only), `addTask({…, todayTop})`, `logEvent(taskId, event, minutes?, meta?, seconds?)`, `setEventMinutes(eventId, m, seconds?)`, `patchEventMeta(eventId, patch)`, `todayPosition(id)` → `{position, todaySize}`, `snapshotPriorDay()` (lazy `day_snapshot` telemetry, called from `init()` and the midnight timer). Selectors: `todayList()`, `openTasks()` (includes ideas), `recurringTasks()`, `ideas()` (open + urgency `idea`), `events()`. `localToday()` (local YYYY-MM-DD — never `toISOString`), `AREAS`.
**Must not:** render UI, touch the DOM, or know about auth beyond the injected client.

### `parse.js` — Entry-bar parser (pure)
`GFParse.parseWhen` / `whenText` (its inverse) / `parseDuration` / `fmtDuration` / `parseArea` / `parseTitle` / `parseDate` / `parseEvery` / `nextNthWeekday` / `nthLabel` / `normalizeCase` / `closeMatch`. No DOM, no Data. UMD-style: global in the browser, `require()`-able in node. Tests: `node dev/parse.test.js`.

### `app.js` — UI layer
All rendering and events, in the `App` IIFE: recurring logic + modal, Focus overlay + timer + PiP, the One List desktop views (Today / Offered / entry bar / Everything / detail popover / Log), the phone stopgap. `App.init()` is called only by `auth.js`; `_initialized` guards double-init. `renderBoard()` → `_renderPhone()` at ≤640px, else `_renderOL()`.
**Must not:** call Supabase directly or contain auth logic.

### `index.html` — Shell
Static DOM only: auth overlay, `#ol-app > #ol-view` (desktop), `#mobile-app` (phone), `#focus-zone` (Focus overlay), `#modal-root`. Inline handlers call `App.*` / `Auth.*`.

### `style.css` — Styling
Tokens in `:root`: `--ol-*` + `--area-*` + `--font-ol` for the app; legacy `--paper/--ink/--steel/…` and `--focus-*` for the Focus overlay only (legacy shells like the recurring modal re-point the legacy tokens to `--ol-*` locally). Never hardcode hex in new rules.

### `Design.md` — Design spec
§0 is the One List North Star; everything after it is legacy (Focus overlay reference).

### `dev/` — Local checks (not loaded by the app)
`serve.sh` (serves the repo at `localhost:8765/grind-and-flow/`), `smoke.cjs` + `fake-supabase.js` (headless Playwright boot against an in-memory fake Supabase — no credentials), `scenarios/*.cjs` (per-feature click-throughs; `area-clinical.cjs` covers the 5th area; `phone-plan.cjs --mobile` covers phone gestures + the Plan sheet; `phone-capture.cjs --mobile` covers the + and entry sheet; `log-week.cjs [--mobile]` covers the week-by-area Log), `parse.test.js`.

---

## Data Model

Tables in use: `tasks`, `archive`, `task_events`, `shifts` — all scoped by `user_id`, RLS `auth.uid() = user_id`. Still in Supabase but **unused** since 2026-11-25: `projects`, `tags`, `commitments`.

### `tasks`

`status`: `open` / `recurring` (and `done` transiently — completion archives immediately). The old `backlog`/`this-week`/`next`/`doing` values are retired, and `idea` too (2026-12-16 — now an urgency).

| JS camelCase | DB snake_case | Notes |
|---|---|---|
| id | id | `'t' + Date.now() + rand` |
| type | type | `standalone` (legacy `task` = project-linked) |
| title | title | |
| status | status | see above |
| todayDate | today_date | date — on Today when `= local today`. No rollover job |
| todayOrder | today_order | numeric — position on Today |
| area | area | check `Research`/`AMD`/`EDBA`/`Home`/`Clinical`, nullable |
| urgency | urgency | check `asap`/`soonish`/`idea`, nullable. Order: asap → soonish → blank → idea (`idea` since 2026-12-16; `norush` retired 2026-11-29) |
| dueDate | due_date | the soft by-date; for anchored recurring = next due date |
| scheduledDate | scheduled_date | rolling recurring = next expected date; otherwise unused |
| notes | notes | |
| dateAdded | date_added | drives "added N days ago" + age points |
| timeSpent | time_spent | int, Focus work-minutes accrued |
| effort | effort | `'S'` = **quick** (2026-12-01), else null — only S is written (check allows S/M/L); carried to the next recurring occurrence |
| purpose / source / meta | purpose / source / meta | future-proofing; `source` = `app`/`phone`/`claude`; `meta` jsonb |
| recurrence, recurrenceSeriesId, recurrenceWeekdays, recurrenceNth, recurrenceMonthDay, recurrenceIntervalN, recurrenceIntervalUnit, recurrenceLeadDays, recurrenceLastCompletedAt, recurrenceAlternate | recurrence_* | see [recurring-tasks rule](./.claude/rules/recurring-tasks.md) |
| parentProject, scheduledTime, blocked, blockedReason, tags, backlogEnteredAt, laterCount, dayOrder, boardOrder | … | legacy columns, no longer read or written by the UI |
| — | user_id | injected by `_taskToDb()` |

### `archive` — finished tasks (the Log's history)
Same shape as tasks (lean subset) plus `archived_at` (completion date, text YYYY-MM-DD), `original_status`, `time_spent`, `area`, `recurrence`, `recurrence_series_id`. Gotcha: `archive.blocked/tags/subtasks` are `text`, not boolean/jsonb. Old rows include `type = 'project'` (skipped by the Log). `type = 'block'` = a logged time block (2026-11-29; never a task, no restore).

### `task_events` — activity log
`id` text PK, `user_id` (default `auth.uid()`), `task_id` text (no FK), `event` check `added`/`offered`/`pulled`/`sent_back`/`started`/`done`/`reordered`/`day_snapshot`, `at` timestamptz, `minutes` int nullable (rounded), `seconds` int nullable (exact Focus work seconds, 2026-11-27+; migration `task_events_seconds`), `meta` jsonb nullable (ranking telemetry — shapes in [one-list rule § Ranking telemetry](./.claude/rules/one-list.md#ranking-telemetry-2026-11-26); migration `task_events_meta`). Index `(user_id, at)`. A Focus session's work time (seconds + rounded minutes) lives on exactly one event: its `started` row (ended with Back to Today) or its `done` row (ended with Done). `offered` is logged once per task per day.

### `shifts` — worked clinical shifts (2026-12-07, migration `shifts`)
`id` text PK (ICS UID), `user_id`, `start_at`, `end_at` timestamptz, `title`, `synced_at`. Written only by the `sync-shifts` edge function (source in `supabase/functions/sync-shifts/`); the app only reads. See [shifts rule](./.claude/rules/shifts.md).

**Fresh start (2026-11-25, migration `one_list_model`):** all open/recurring tasks were deleted (old list snapshot: `Grind-and-Flow-snapshot-2026-11-25.docx`, kept outside the repo and purged from git history 2026-11-26 — `*.docx` is gitignored); the 1 done task moved into `archive`.

---

## Rules & Conventions

### Architecture — hard rules
- `app.js` never calls Supabase directly. All persistence goes through `Data.*`.
- `data.js` and `parse.js` never touch the DOM.
- `auth.js` owns the Supabase client and injects it via `Data.setClient()` before `App.init()`.
- `App.init()` is only called from `auth.js`. No `DOMContentLoaded` listener in `app.js`.

### Editing discipline
- Targeted, minimal edits. Confirm the approach before multi-module changes.
- Update this file after any change to the data model, module interfaces, or feature status.
- After changing behavior, run the relevant `dev/scenarios/*.cjs` (and `node dev/parse.test.js` for parser changes).

### Data mutations
- Create tasks only via `Data.addTask`. Persist edits with `Data.upsertTask(item)`. Complete via `Data.completeTask` (plain) or `_completeRecurring` (recurring — spawns the next occurrence first).
- Dates are local: use `Data.localToday()` / `_today()`, never `toISOString().split('T')[0]`.

### DOM stability — do not rename
- `#ol-view`, `#mobile-app`, `#ph-scroll`, `#ph-list`, `#ph-handle`, `#ph-sheet`, `#modal-root`, `#focus-zone`, `#focus-meta`, `#focus-orb`, `#focus-orb-glow`, `#doing-cards-row` (orb subtree — moves into the PiP window), `#doing-section`, `#focus-orb-controls`, `#focus-clock-time`.
- `data-id="{taskId}"` on `.ol-li`, `.ol-off-row`, `.ev-it`, `.ph-row`, `.ph-off-row`, `.lg-row`.
- Entry bar ids: `#ol-entry-{ctx}` / `#ol-input-{ctx}` (ctx `today` | `everything`).

### Styling
- New UI uses `--ol-*` tokens and Inter. No hex in new rules. Respect `prefers-reduced-motion` for every animation.

### localStorage
None. (The old `gf-completion-dates` key is no longer used.) All user state lives in Supabase.

---

## Feature Status

### Complete and working (2026-11-25, One List)
- **Today** — date header with *zoom out* / *log* / sign-out; entry bar; numbered drag-reorder list; hover *start* · *not today →* · done circle on every row; quiet divider after item 10. ⌥S / ⌥⇧S start what's typed in the bar (close match, or new at the top of Today), else item 1.
- **Offered** — due/overdue recurring pinned (✓ to check off, + to pull); points ranking (`RANK_WEIGHTS`: asap +50; by-date overdue +60 / ≤2d +40 / ≤7d +25 / later +10; on Today in last 3 days +30; added in last 3 days +15; age +1/week max +10; soonish +20); ~12 shown with "+ n more"; one reason per row; *I'm set ✓* hides it for the day; **quick (n)** / **ideas (n)** filters (for the day, one at a time); ideas never appear otherwise.
- **Entry bar** — Tab flow (Tab on the last step saves like Enter), Enter → Offered/Everything, Shift+Enter → Today, Backspace steps back, Esc clears; step 2 takes asap / soonish (`s`) / priority + date (`asap by fri`) / quick (`q`, stacks with the rest) / idea (`i`) / a date / `block` (start a flow block) / `block 45m` / `done` / `done 1h` (log-only → Log) — idea wins and goes to Everything (also on Shift+Enter); inline shortcuts (`#amd asap`, `by fri`, `idea:`); `every 5d|2w|month` (rolling) / `every mon|15th|2nd and 4th mon|last fri` (anchored); duplicate hint (keep both / open existing).
- **Everything** — zoom-out transition; clusters by area / urgency (Now · Soonish · Whenever · Later · Ideas, by days to the date) / date entered / size (Quick · Everything else · Ideas) with glide; drift; solid dot = on Today, hollow = idea; legible at ~60 items (row/sub-column layout search); drag an item to another cluster to change its area / urgency / size (with undo); inline detail popover (title, **when** — one text field in step-2 syntax, area, notes, add to / take off Today, delete; recurring → ↻ cadence + edit recurrence).
- **Focus** (reworked 2026-11-27) — pop-out (Document PiP) by default, opened inside the start click/keypress; full-screen overlay fallback; Today stays usable with an "in focus: title · clock" line; closing the window = Back to Today; Done closes it and flashes "✓ title · Nm" (no start-next); flow mode (⌥W, ⌥⇧S); work time tracked in seconds, including waiting at a work→break boundary; Skip at that boundary skips the break; `started`/`done` events with seconds + minutes (+ `meta.flow`; `started` also `{position, todaySize}`). Live **blocks** (entry bar `block`) run here in flow and log once when they end.
- **Recurring** — rolling + anchored, spawn on completion (no prompt — anchored goes straight to the rule's next date and flashes "↻ next: Tue Dec 8"; no rule → undated), backdated completion, alternating pairs; edited via the recurring modal.
- **Log** — opens on this week (‹ › to step); big week total + totals by area on top; days → finished tasks (✓), blocks and "still open" / "finished <date>" time rows → minutes. Time counts on the day it was worked (events, falling back to `time_spent` for pre-events history). Quiet restore/delete, inline minute and area edit on hover.
- **Shift hours** (2026-12-07) — desktop Log shows "shifts · Nh" beside the week total for worked ShiftAdmin shifts that have ended, by the week they start in; not in the total or area totals; hidden for weeks without shifts. Synced (last week + this week) on load, ≤ every 6h. Not yet checked against the real feed in the browser.
- **Phone Log** (2026-12-07) — Today · Log text nav at the top (Everything left out for now); read-only Log: week ‹ ›, the desktop's big total + areas line, finished rows by day (newest first, empty days skipped) with area + time. The + and the Plan handle show on Today only.
- **Phone** (2026-12-07) — numbered Today with the line after 10; swipe right = done, left = not today (colored strip, 35% commit, 4s undo incl. recurring); long-press + drag reorder; "Plan · N offered" handle → slide-up sheet with the desktop Offered list (pinned due recurring + ✓, + adds to the end of Today with the same `offered`/`pulled` telemetry); no capture bar.
- **Phone capture** (2026-12-07) — floating + (bottom-right, hidden while Plan is open) → entry sheet above the keyboard: plain title + chips (area · asap / soonish / in 3d / in 1w / pick date / idea · + Today / quick / done with optional time). Same `Data.addTask` / `Data.logEntry` calls as the desktop bar; Return saves and keeps the sheet open; swipe down / tap outside closes; ~2s toast "Added · EDBA · soonish". The phone can no longer create recurring tasks (no title parsing).
- **Auth** — email/password sign-in/up, cross-tab sign-out. **PWA** installable.

### Not built / known gaps
- Phase 2: Claude "add to Grind" skill via the Supabase connector (fixed insert template, never freeform SQL); ranking tuning from `task_events` (telemetry is now being collected in `meta` — nothing reads it yet).
- Fuller phone design (native SwiftUI rebuild planned later — see `ONE-LIST-BRIEF.md`).
- Log: month view / stacked-by-area chart not built. Everything on the phone not built.
- Focus does not survive a page reload (session ends; minutes up to the last Back/Done are kept). A live block isn't written until it ends, so a reload loses it.
- Not verified on a real iPhone or against the real Supabase session in-browser (checks run against a fake client — see `dev/`). The PiP pop-out is only checked with a popup stub headlessly — see the manual checklist in focus-mode.md.
- Search, export/import: removed with the old UI.
