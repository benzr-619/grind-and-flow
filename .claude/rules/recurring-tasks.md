> **One List (2026-11-25) — what changed; the rest of this file is history.**
> - There is no Recurring column or due banner any more. Recurring tasks are **created from the entry bar** (`every 5d` / `every 2w` / `every month` → rolling; `every mon [thu]` / `every 15th` → anchored with the default rule; parsed by `parse.js`), **pinned at the top of Offered** when due-soon/overdue (✓ checks off via `completeRecurringToday`; `+` pulls onto Today like any task), shown in Everything with ↻ + cadence, and **edited** via `openRecurringModal` from the detail popover ("edit recurrence…"). The phone lists due ones too.
> - Kept unchanged: `_maybeSpawnRecurrence` (now also copies `area`/`source` to the next occurrence), `_nextRollingDate`, `_nextAnchoredSuggestedDate`, `_recurDueState`, `_recurDueList`, `_completeRecurring` (now also logs a `done` task_event), `openRecurLogDate` backdating, alternating pairs, `recurrenceLastCompletedAt`.
> - **nth-weekday recurrence (2026-11-26)** — `every 2nd and 4th mon` / `every last fri`; `tasks.recurrence_nth`. Anchored next-date now starts after the later of completion and due date. See the section at the end.
> - **No anchored confirm prompt (2026-12-01)** — completing an anchored task spawns the next occurrence directly; `_openRecurConfirm` / `_recurConfirmSave` / `_recurConfirmDismiss` / `_recurConfirmState` and the phone bottom-sheet CSS are deleted. Every mention of the prompt below is history. See the section at the end.
> - **Cadence from the detail popover (2026-12-16)** — `every …` in the "when" field makes a plain task recurring or changes a recurring task's cadence; see [one-list § Ideas + when](./one-list.md#ideas-are-a-priority-level--the-when-field-2026-12-16). Lead days, fixed dates and alternating pairs are still edited in the modal.
> - Tags are retired: the modal no longer has tag fields (alternate snapshot `tags` is always `[]`). Area is edited in the detail popover.
> - Removed: `_renderRecurringCard`, `_renderRecurDueBanner`, the "+ new recurring" column button, `openDetail`'s redirect.

# Recurring tasks

Session 2026-07-01, reworked same day after user feedback on the first design (see
"What was removed" below). Recurring tasks are now a **permanent, dedicated column** on
the Tasks board, edited through their own modal — not folded into This Week/Next via a
held-back status.

## Two kinds, not three
Collapsed from the original weekly/monthly/interval trio to two:
- **`rolling`** (was `interval`) — a fixed interval measured from the completion date
  (days/weeks/months). Fully automatic: completing it silently spawns the next occurrence.
- **`anchored`** (was `weekly`/`monthly`) — has a real due date (reuses the existing
  `due_date` column as its live next-occurrence date — no new date column). Completing it
  does **not** auto-advance the date; the user confirms the next due date via a small
  prompt (see Completion flow below). `recurrence_weekdays`/`recurrence_month_day` are kept
  on the schema, but demoted to an **optional default rule** that only pre-fills that
  prompt's suggestion — never a hard auto-schedule.

Daily recurrence is still out of scope (that's "habits," a separate feature).

## Schema — columns on `tasks`
Migration `rework_recurrence_rolling_anchored` collapsed the `recurrence` value set and
carried `recurrence_weekdays`/`recurrence_month_day` forward unchanged (they're just
reinterpreted as the optional default rule instead of the live schedule); the same
migration added one new column.

| JS camelCase | DB snake_case | Notes |
|---|---|---|
| recurrence | recurrence | `null` \| `'rolling'` \| `'anchored'` |
| recurrenceSeriesId | recurrence_series_id | unchanged — stable id shared by every occurrence in a series |
| recurrenceWeekdays | recurrence_weekdays | jsonb int[], `0=Mon…6=Sun` — anchored-only, optional default rule |
| recurrenceMonthDay | recurrence_month_day | int 1–31 — anchored-only, optional default rule |
| recurrenceIntervalN | recurrence_interval_n | int — rolling-only |
| recurrenceIntervalUnit | recurrence_interval_unit | `'days'` \| `'weeks'` \| `'months'` — rolling-only |
| recurrenceLeadDays | recurrence_lead_days | int, nullable — **new**, anchored-only. "Start showing as due-soon N days before due_date." |
| recurrenceLastCompletedAt | recurrence_last_completed_at | date, nullable — populated for **both** rolling and anchored (see below); date the cadence last had any completion |
| recurrenceAlternate | recurrence_alternate | jsonb `{title, notes, tags}`, nullable — rolling-only; the "other side" of an alternating pair (see below) |

`archive`'s lean subset is unchanged (`recurrence` + `recurrence_series_id` only — no
weekday/month-day/lead-days/last-completed/alternate granularity there; a historical row
doesn't need any of the live scheduling/pairing state).

## The Recurring column — permanent home, not a holding pen
`TASK_COLS` gained `{ id: 'recurring', label: 'Recurring' }` as its **first** entry, so
after the board's existing `TASK_COLS.filter(c => c.id !== 'backlog')` it renders
**leftmost**, before This Week (`app.js` `renderBoard()`). The Tasks board is now 4 columns
(`data-cols="4"` — the default `.columns` grid was already 4-wide, so no new CSS rule was
needed beyond updating the stale comment on the old `data-cols="3"` override).

This replaces the original design's `'recurring'` status, which was a **holding status**
auto-promoted to `this-week` by `_dailyRollover` once its date arrived (anti-clutter via
hiding). That promotion step is now **deleted** — a recurring task never leaves the
Recurring column on its own. Instead, its card styling communicates urgency:
- **muted** (default / far out)
- **due-soon** (amber) — anchored only, once `daysUntilDue <= recurrenceLeadDays`
- **overdue** (red) — anchored only, past due date

Rolling cards show `"every N unit"` + the next occurrence date (if spawned yet). Anchored
cards show `"due <date> · in Nd / due today / Nd overdue"`. Card rendering is
`_renderRecurringCard(item)` (app.js), separate from `_renderTaskCard` — it isn't
draggable and its `.col-body` isn't a generic drop target (dropping an arbitrary task
into Recurring would set `status:'recurring'` with no recurrence config, so `_onDrop`'s
drag/drop attributes are omitted for that column specifically).

### Starting a recurring task into Focus
Each card gets a small `.recur-start-btn` (top-right, hover-revealed) that both **clicks**
(`onclick` → `App.startTask(item.id)`, same direct-call convention as every other card's
"start →" button) and accepts a **drag-swap drop** (`_onFocusDragOver/Leave/Drop`, the
same handlers the Next column's `.next-start-orb` uses — dropping any dragged card here
starts *that* dragged card, not necessarily this one, matching the established
convention). `startTask` has no status guard, so `recurring → doing` works unchanged.

## Dedicated Recurring modal — not the Detail/New Item modals
`openRecurringModal(id?)` (app.js) is a standalone modal for **both** create and edit:
- **Create**: the Recurring column header's `+ new recurring` button (replaces the
  generic `+ add`/`openNewModal` for this column only) calls `openRecurringModal()` with
  no id.
- **Edit**: `openDetail(id)` now redirects to `openRecurringModal(id)` at the top whenever
  `item.status === 'recurring'`, before any of the standard Detail-modal setup runs.

Fields: title, tags (reuses the exact same tags-row convention as the other two modals —
`modal-tags-row`/`_toggleItemTag`/`_addCustomTag` when editing an existing task so tag
edits persist immediately; `new-modal-tags-row`/`_addNewTag` when creating, collected at
save time), Rolling/Date-anchored type toggle, the type-specific fields, and notes. The
anchored branch has a collapsible "Default repeat rule" sub-section (`.rm-rule-toggle`)
reusing the `_RECUR_DOW` weekday-chip UI or a day-of-month input — explicitly labeled
"suggestion only, not enforced." The rolling branch has an "Alternate with a second task"
checkbox + sub-form — see Alternating pairs below. Saving a new one creates the task directly with
`status:'recurring'` and `type:'standalone'` (no project-link field on this form — a
recurring task's `parentProject` can still carry over from an *older* linked task, just
not settable here). The Detail modal's "Move to" button row and the New Item modal's
status dropdown both exclude `'recurring'` now (`cols = TASK_COLS.filter(c => c.id !==
'recurring')`) — recurring tasks are exclusively made and edited through this modal.

`_recurEditorHtml`/`_onRecurTypeChange`/`_readRecurFields` (the old inline recurrence
editor embedded in the Detail/New Item modals) were deleted — recurrence is no longer
settable on a plain task from either modal. `_RECUR_DOW` and `_recurHistoryHtml` (past
occurrences list) survive, now used by the dedicated modal instead.

## Completion flow — the manual-confirm difference
Still wired through the same 4 completion call sites as before (`markDoingDone`,
`_moveItem(id,'done')`, board drop-to-done in `_onDrop`, `_projTaskToggleDone`), each
guarded on the *old* status not already being `'done'`, calling
`_maybeSpawnRecurrence(item, completionDateStr)` unchanged in signature.

- **Rolling**: unchanged from the original design — fully silent.
  `_nextRollingDate(item, fromDateStr)` = completion date + interval (`months` uses real
  calendar months via `Date.setMonth`, not ×30 days). The next occurrence is created
  immediately as `status:'recurring'`.
- **Anchored**: `_nextAnchoredSuggestedDate(item, fromDateStr)` computes a *suggestion*
  (next matching weekday/month-day if the optional default rule is set, else just the
  just-completed task's own due date as a starting nudge) and `_openRecurConfirm` pops a
  small non-blocking overlay (`.rc-overlay`/`.rc-modal`, module state `_recurConfirmState`)
  asking "Next due date?" + "Lead time?", both pre-filled and editable. **Dismissing it
  (backdrop click or "Use suggestion") still creates the next occurrence using the
  pre-filled defaults** — a recurring series is never silently dropped; dismissal just
  means "accept the suggestion," not "cancel." `_recurConfirmSave`/`_recurConfirmDismiss`
  both end by clearing `modal-root` and re-rendering.

## "+Nd overdue" escalation badge (rolling only)
Later same session. Rolling tasks have no fixed due date to fall behind on, but a cadence
can still slip (e.g. "every 7 days" and it's been 11) — this badge surfaces that. **Scoped
to `recurrence === 'rolling'` only**; anchored tasks already have `dueDate`-based
overdue styling (see above) and don't need a second mechanism.

- **Schema**: `recurrence_last_completed_at` (date, nullable; migration
  `add_recurrence_last_completed_at_to_tasks`), mapped as `recurrenceLastCompletedAt`.
  Set in `_maybeSpawnRecurrence`'s rolling branch to the completion date of the occurrence
  that just finished — "when this cadence last had *any* completion," independent of
  whether the series uses an alternating pair. Pre-migration rolling tasks have this as
  `null`; **null means "unknown, don't show a badge,"** never "assume today" (there's no
  way to backfill real completion history retroactively).
- **Calculation** (`_recurIntervalDays`/`_recurOverdueDays` in app.js): expected interval
  in days from `recurrenceIntervalN`/`recurrenceIntervalUnit` (`weeks` ×7, `months` ×30 —
  an approximation used **only** for this badge threshold; actual next-occurrence
  scheduling stays calendar-accurate via `_nextRollingDate`, unchanged). `overdueDays =
  (today − recurrenceLastCompletedAt in days) − intervalDays`. Badge only renders when
  `overdueDays > 0` and `recurrenceLastCompletedAt` isn't null — otherwise the card looks
  exactly as it did before this feature.
- **Two tiers**: `.recur-overdue-badge` (1–6 days over, `--ir-coral`) and
  `.recur-overdue-badge.tier-high` (7+ days over — bolder, larger, `--red`). Follows the
  same escalation pattern as `.age-counter.stale`/`.age-counter.old` and the
  `.blocked-badge` pill shape, in `.card-top-right` next to the title (same slot the
  regular task card uses for its blocked badge).

## Alternating pairs (rolling only)
Later same session. Some rolling cadences aren't "the same task every time" — e.g. a
fountain that alternates between "clean the pump" and "clean the basin" on one shared
interval. Modeled as an **optional second template stored alongside the primary**, not as
two independent tasks, because the whole point is that completion is turn-based on one
shared cadence: only one side is ever "live" (`status:'recurring'`) at a time, and the
next occurrence's *content* is whichever side didn't just run — there's no separate due
date per side.

- **Schema**: `recurrenceAlternate` (`{title, notes, tags}` jsonb, nullable, rolling-only
  — see table above). Anchored recurrence is untouched; the field is explicitly nulled
  when saving an anchored task from the Recurring modal, since it isn't meaningful there.
- **Modal UX**: an "Alternate with a second task" checkbox under the shared interval
  fields (`#rm-alt-enabled` → `_recurModalToggleAlt`) reveals a second title/tags/notes
  sub-form (`#rm-alt-title`/`#rm-alt-tags-row`/`#rm-alt-notes`). The alternate side is
  **always a jsonb snapshot, never a live task** — even when editing an existing recurring
  task (whose *primary* tags persist immediately via `_toggleItemTag`), the alternate tag
  pills always use the create-modal's toggle-in-place style (`data-tag` + `.active`,
  collected by `_saveRecurModal` at save time via `_addNewTag('rm-alt-tag-input',
  'rm-alt-tags-row')` — the two-arg form added to the existing `_addNewTag`, which
  previously only ever targeted the New Item modal's row). Saving edits **either side
  independently**: the primary title/tags/notes fields save onto the live task exactly as
  before; the alternate sub-form only overwrites the stored `recurrenceAlternate` jsonb.
- **Swap-on-completion** (`_maybeSpawnRecurrence`'s rolling branch): if the just-completed
  task has `recurrenceAlternate` set, the spawned occurrence takes the alternate's
  title/tags/notes, and *its* `recurrenceAlternate` becomes a fresh snapshot of whatever
  the just-completed task's own title/tags/notes were — i.e. the two sides swap every
  completion, ping-ponging indefinitely. `recurrenceSeriesId` carries forward unchanged
  (both sides read as one continuous series in "Past occurrences" history). No alternate
  set → unchanged existing behavior, same content repeats. `scheduledDate` is completion
  date + the one shared interval either direction, exactly like a non-alternating rolling
  task — there's no separate per-side schedule to track.
- **Card**: when `recurrenceAlternate` is set, `_renderRecurringCard` shows a small
  `.recur-alt-next` line ("next: {alternate title}") under `.recur-schedule`, so the
  pairing is visible before the current occurrence is completed.

## What was removed from the original 2026-07-01 design
- The `'recurring'` **holding-status semantics** — a recurring task no longer changes
  status on its own; `_dailyRollover`'s Step 1b (`recurring → this-week` promotion) is
  deleted entirely.
- Recurrence editing from the **Detail modal** and **New Item modal** (see above).
- The three-way `weekly`/`monthly`/`interval` type — collapsed to `rolling`/`anchored`.

## Direct check-off, no Focus, unified due-state, backdating (session 2026-08-11)
User feedback: recurring tasks were only completable by starting them into Focus mode
(the card's only interaction was `.recur-start-btn` → `startTask` → Focus → Done), which
doesn't fit chores you just want to check off. Also, urgency only showed up as *overdue*
— there was no "coming up soon" signal — and there was no way to log a completion for a
day other than today (e.g. forgetting to log that you cleaned the stove two days ago).
Three changes, all in `_renderRecurringCard` / the functions around it in `app.js`:

- **`.recur-start-btn` (Focus start) removed entirely** — no drag-swap-start, no
  `startTask` call from this card. Replaced with `.recur-card-actions` (a checkmark +
  a small "⋯" log-date link), rendered inside `.card-top-right` under the overdue badge
  (not an absolute overlay — the old absolute-positioned button visually collided with
  the badge; stacking in the flex column avoids that for good).
- **`_recurDueState(item)`** — the single source of truth for card styling *and* the
  banner (see below). Unifies what used to be two divergent code paths: anchored used
  `dueDate` + `recurrenceLeadDays` for due-soon/overdue; rolling only had a *separate*,
  now-removed `_recurOverdueDays`/`_recurIntervalDays` pair computing overdue-only from
  `recurrenceLastCompletedAt` + an approximate interval (weeks×7/months×30). Rolling now
  reads its expected date straight from `scheduledDate` (the next-occurrence date already
  computed at spawn time, calendar-accurate) — same due-soon/due-today/overdue states as
  anchored, no separate approximation. `recurrenceLeadDays` (the due-soon window) is now
  settable for **rolling too** (new `#rm-lead-rolling` field in the modal, default 1 day
  when unset) — it was anchored-only before. A rolling task with no `scheduledDate` yet
  (never completed once) reads as muted, never overdue — same "unknown, not today" rule
  the old logic had for `recurrenceLastCompletedAt`. `recurrenceLastCompletedAt` is still
  written on every rolling spawn but is no longer read for badge/state purposes — kept
  as history (useful groundwork for the future learning layer below). **As of the
  Last-done display (session 2026-08-17, see below), anchored spawns write it too** —
  it's no longer rolling-only.
- **`.recur-due-banner`** — a slim banner across the top of the **Tasks board only**
  (rendered by `_renderRecurDueBanner()`, prepended to `board.innerHTML` in the non-
  projects/non-calendar branch of `renderBoard()`) whenever any recurring task is
  due-soon or overdue (`_recurDueList()` — reads `Data.get().tasks` directly, so it is
  **not** affected by the board's active tag/search/date filters; a due reminder
  shouldn't vanish because of an unrelated filter). Each entry has its own inline
  checkmark (`completeRecurringToday`) and a clickable title (opens the Recurring modal).
- **Backdated completion** — `_completeRecurring(id, dateStr)` is the one real completion
  path now: spawns the next occurrence via the existing `_maybeSpawnRecurrence(item,
  dateStr)` (already accepted a date param, previously always passed `_today()`), then
  `Data.archiveItemWithDate(id, dateStr)` — archives immediately, never touches
  `status:'done'` or the Done-column/midnight-sweep machinery, since a recurring card
  never sits in a status column. `completeRecurringToday(id)` is the one-click "today"
  path (card checkmark, banner checkmark). `openRecurLogDate(id)` is a small non-blocking
  overlay (`.rc-overlay`/`.rc-modal`, same pattern as `_openRecurConfirm`) with a single
  `<input type="date" max="today">` for backdating — reachable from the card's "⋯" link
  and from a "Mark complete…" button in the Recurring modal's footer (edit mode only).

## Last-done display, both kinds now write recurrenceLastCompletedAt (session 2026-08-17)
The Recurring card only showed *relative* urgency (due-soon/overdue countdown) — no way
to see the actual last-completion date at a glance. Two changes:

- **Anchored now writes `recurrenceLastCompletedAt` too.** Previously only the rolling
  branch of `_maybeSpawnRecurrence` set it; the anchored branch spawned the next
  occurrence via `_openRecurConfirm` → `_recurConfirmSave`/`_recurConfirmDismiss` without
  ever touching the field. `_maybeSpawnRecurrence`'s `completionDateStr` is now threaded
  through as a 4th arg to `_openRecurConfirm` (stored on `_recurConfirmState`), and both
  `_recurConfirmSave` and `_recurConfirmDismiss` include
  `recurrenceLastCompletedAt: completionDateStr` in their `Data.upsertTask` call — same
  value rolling has always written (the *completion* date, not the newly-chosen next-due
  date). Rolling behavior is unchanged.
- **`_renderRecurringCard`** gets a new `.recur-last-done` line ("Last done: Aug 12", via
  `_fmtDate`; "Last done: —" when `recurrenceLastCompletedAt` is null, i.e. never
  completed) under `.recur-schedule`/`.recur-alt-next`. Deliberately its **own line**,
  not folded into `.recur-overdue-badge` — the badge is relative/urgency-styled
  (escalating color), this is a flat absolute-date fact, same muted styling regardless
  of due state.

This does *not* change `_recurDueState`/the overdue badge/the due banner — those still
read `dueDate`/`scheduledDate` exactly as before (see the 2026-08-11 section above).
`recurrenceLastCompletedAt` was already "kept as history, useful groundwork for the
future learning layer" for rolling; it's now that plus a visible field for anchored too.

## Not built
- **Learning/algorithmic interval suggestion** — deferred, explicitly scoped as a
  follow-up. Idea: instead of a fixed user-set interval, learn the actual gap the user
  tends to wait between completions of a given series (e.g. cleaning the stove) from
  archive history (`recurrenceSeriesId`-matched rows, same data `_recurHistoryHtml`
  already surfaces) and suggest surfacing the due-soon banner a day or two ahead of the
  learned average instead of the fixed `recurrenceIntervalN`/`recurrenceLeadDays`. Not
  started — would need its own schema (a learned/suggested-interval field distinct from
  the user-set one) and UI (surfacing the suggestion, letting the user accept/ignore it).
  `recurrenceLastCompletedAt` and the archive's per-occurrence `archivedAt` history are
  the raw material this would train on.
- Habits (daily recurrence) — explicitly separate, out of scope.
- Editing/cancelling only *future* occurrences of an already-spawned series (turning
  recurrence off, or deleting, the live occurrence just stops that one task; archived rows
  are untouched history).
- Mobile UI for the Recurring column/modal — desktop-first, per the standing rule; the
  column still renders on mobile (the responsive `.columns` grid just stacks it to
  single-column like the other three, unchanged mechanism), but the dedicated modal and
  its interactions haven't been mobile-tested.
- Project-link field on the dedicated Recurring modal (a recurring task's `parentProject`
  can only be set on data carried over from a pre-existing linked task, not from the
  create form).

## nth-weekday recurrence — "every 2nd and 4th Monday" (2026-11-26)
Date-anchored tasks can repeat on certain weeks of the month.

- **Schema**: `tasks.recurrence_nth` jsonb int[] nullable (migration `add_recurrence_nth_to_tasks`), mapped `recurrenceNth`. Values 1–5, or -1 = last. Only meaningful with `recurrence = 'anchored'` and `recurrenceWeekdays` set; `null` / `[]` = every week (the old behavior). Applies to every listed weekday (`[0,3]` + `[2]` = 2nd Mon and 2nd Thu). `archive` unchanged.
- **Parser** (`parse.js`): `parseEvery` tries `parseNthWeekdays` before the plain weekday branch: ordinal tokens first (a digit 1–5 with any 0–2 letter suffix, so `2st`/`4rd`/`2`/`2nd` all parse; `last`/`lst` → -1), separators `and` `&` `,` space `/`, then one or more weekdays. Ordinals after a weekday, or with no weekday, don't parse (→ invalid in step 2). First `dueDate` = first matching day **on or after** today. Label `↻ 2nd & 4th Mon` / `↻ 1st, 3rd & last Tue` / `↻ last Fri` (multi-weekday `Mon/Thu`). `parseTitle`'s trailing-`every` regex now allows commas, so inline + phone capture work. `every 2 weeks` / `every 15th` / `every 2 m` are caught by the earlier branches; `mon` is not a month unit, so `every 2 mon` = 2nd Monday.
- **Pure helpers** exported on `GFParse`: `nextNthWeekday(from, weekdays, nth, inclusive)` (day-by-day scan, ~13 months, so a 5th weekday skips months without one; "last" = `day + 7 > monthLength`) and `nthLabel(weekdays, nth)`.
- **Next date** (`_nextAnchoredSuggestedDate`): weekday rule → `GFParse.nextNthWeekday(start, weekdays, nth, false)`. **`start` = the later of the completion date and the current `dueDate`** (changed for all anchored rules — weekday, nth and month-day — with the user's OK): completing a date-anchored task early never re-suggests the same occurrence; late completions still land on the next one after today. Month-day now = first matching day strictly after `start` (previously "next calendar month from completion", which skipped a month on late completions). Rolling is unchanged — it counts from the completion date (`_nextRollingDate`). The confirm prompt is unchanged; only its pre-fill.
- `_maybeSpawnRecurrence` copies `recurrenceNth`. Rolling saves and Log restore null it.
- **Edit window**: under "Default repeat rule" → Weekly, a `#rm-rule-nth` chip row (`.rm-nth-btn`: 1st 2nd 3rd 4th last, plus 5th only when already set) shows once a weekday chip is active (`_recurModalDaysChanged`). No chips = every week.
- **Display**: `_olCadence` → `GFParse.nthLabel` (detail popover `↻ 2nd & 4th Mon · in 3d`); entry-bar preview chip uses the parse label. Everything items deliberately don't show cadence (user's call).
- Checks: `dev/parse.test.js` (nth block), `dev/scenarios/nth-recur.cjs` (entry bar → detail → edit chips → early check-off → confirm pre-fill → chips off).

## No confirm prompt + completed rows actually leave `tasks` (2026-12-01)
**Supersedes every mention of the anchored confirm prompt above.**
- **Anchored completion spawns directly.** `_maybeSpawnRecurrence` returns the new occurrence (or null). Anchored: `dueDate = _nextAnchoredSuggestedDate(item, completionDate)`, `scheduledDate ''`, `recurrenceLeadDays` kept (`?? 0`), `recurrenceLastCompletedAt = completionDate` — the same fields the old dismiss path wrote. **No rule** (no weekdays and no month day) → `dueDate ''`: the next occurrence is undated and sits under Whenever until it's dated in the detail popover. (`_nextAnchoredSuggestedDate` used to fall back to the old due date / completion date; it now returns `''`.)
- **Feedback:** `_recurNextNote(next)` → "↻ next: Tue Dec 8" / "↻ next: no date yet" (anchored only; rolling stays silent). `_recurNextShow` flashes it on the current view's entry bar (`_olFlash`, 3.2s) or toasts on the phone. Paths: Today ✓ (`olDone`), Offered pinned ✓ (`completeRecurringToday`), backdated "Mark complete…" (`_confirmRecurLogDate` — the next date counts from the backdated day), Focus Done (appended to the "✓ title · Nm" flash; the overlay's post-Done card shows it as a sub line), phone (`_phDone` toast "Done · ↻ next: …"). `_completeRecurring` returns the spawned occurrence.
- **Bug fixed: completed occurrences stayed in `tasks`.** Live case 2026-12-01: Mortality Review + Prep Ops Meeting, both finished with **Focus Done**. `markDoingDone` does `Data.upsertTask(item)` (time spent) then `archiveItemWithDate` (delete). `_syncT` awaited `auth.getUser()` (a network round trip) before sending, but `_del` sent at once — so the delete hit the server first and the late upsert recreated the row (archive row + next occurrence were fine). App code was never at fault. **Fix in `data.js`:** `_inOrder(table, id, fn)` chains every write (`_syncT`, `_syncA`, `_del`, `_syncEvent`) per table+id, and each sync snapshots the row at call time. Any future "upsert then delete" (or delete then restore) is now ordered. The two stale rows were deleted by id via MCP; their archive rows were left alone. The same race had also left 4 plain tasks finished via Focus Done on 12/1 (Hassan/Cynthia QA Email, Inbox triage, Intubated Keepsafe, Epic Together DotPhrase) — their `tasks` rows were deleted too (archive kept). A fifth, "IRB Fiona Response" (done 11/29), had come back and been renamed by the user to the live task "IRB COVID Study"; it was given a new id `t1796180000000irb` (plus its events after the 11/29 `done`) so finishing it won't overwrite the 11/29 archive row. To find leftovers: `select t.id from tasks t join archive a on a.id = t.id`.
- `.rc-*` stays (the backdate overlay uses it). `.bs-*`, `.bottom-sheet`, `.m-sheet*`, `.m-detail-recur-note` were confirm-only and are gone.
- Checks: `dev/scenarios/nth-recur.cjs` (+ `--mobile`) sets `window.__FAKE_UID_DELAY = 150` (new knob in `dev/fake-supabase.js` — delays the fake `getUser()` like the real network) and asserts the completed id is gone from the fake DB's `tasks` (and in `archive`) for: anchored ✓ (early, nth), no-rule Today ✓ (undated next), rolling ✓, Focus Done, backdated, phone. It fails against the old `data.js` on Focus Done. `p9-tour.cjs` screenshots the flash instead of the prompt.
