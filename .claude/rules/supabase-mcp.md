# Supabase MCP Access

The Supabase MCP connector is connected for this project. Always prefer it over manual SQL or asking the user to run migrations.

## Project details

| Key | Value |
|---|---|
| Project name | Grind and Flow |
| Project ID | `copzqbnjoakvcrvmedev` |
| Region | us-west-2 |
| DB host | `db.copzqbnjoakvcrvmedev.supabase.co` |
| Postgres | 17 |

## When to use MCP tools

- **Schema changes / migrations**: use `apply_migration` — never ask the user to run SQL manually.
- **Data inspection / debugging**: use `execute_sql` to query live data.
- **Verifying a migration landed**: use `list_tables` or `execute_sql`.
- **Checking table structure**: use `list_tables` with `verbose: true`.

## Confirmed table inventory (as of 2026-06-07)

All four app tables exist in the `public` schema with RLS enabled:

| Table | Key columns | Notes |
|---|---|---|
| `projects` | id, title, status, due_date, scheduled_date, scheduled_time, notes, date_added, blocked, blocked_reason, tags (jsonb), subtasks (jsonb), user_id, capacities_url, waiting, waiting_reason, waiting_auto | 35 rows |
| `tasks` | id, type, title, status, parent_project, due_date, scheduled_date, scheduled_time, notes, date_added, blocked, blocked_reason, tags (jsonb), backlog_entered_at, `later_count` (int, default 0 — Inbox Review "bumped N×"; migration `add_later_count_to_tasks`), `day_order` (numeric — Week view within-day priority), `time_spent` (int default 0 — Focus minutes; migration `add_day_order_and_time_spent`), `board_order` (numeric, nullable — Tasks board This Week/Done manual drag-reorder; migration `add_board_order_to_tasks`), `recurrence` (`null`\|`'rolling'`\|`'anchored'`, reworked from weekly/monthly/interval)/`recurrence_series_id`/`recurrence_weekdays` (jsonb, anchored-only optional default rule)/`recurrence_month_day`/`recurrence_interval_n`/`recurrence_interval_unit` (migration `add_recurrence_to_tasks_and_archive`), `recurrence_lead_days` (int, nullable — anchored-only due-soon window; migration `rework_recurrence_rolling_anchored`), `recurrence_last_completed_at` (date, nullable — rolling-only, drives the "+Nd overdue" badge; migration `add_recurrence_last_completed_at_to_tasks`), `recurrence_alternate` (jsonb `{title,notes,tags}`, nullable — rolling-only alternating-pair "other side"; migration `add_recurrence_alternate_to_tasks`), user_id — see [recurring-tasks rule](./recurring-tasks.md) | 46 rows |
| `archive` | same as tasks + original_status, archived_at, subtasks, `time_spent` (int default 0), `recurrence` (`null`\|`'rolling'`\|`'anchored'`)/`recurrence_series_id` (migration `add_recurrence_to_tasks_and_archive`; no lead-days/weekday/month-day granularity — lean history subset) | 47 rows |
| `tags` | user_id (PK), name (PK), color_slot, `sort_order` (int, nullable — Projects canvas column drag-order; migration `add_sort_order_to_tags`), created_at | 1 row |
| `commitments` | composite PK (user_id, id); title, date, start_time, end_time, **end_date** (date — cross-midnight), type (legacy, no longer written), **shift** (text: `'day'`\|`'night'`\|`'morning'`\|`'evening'` — migration `add_shift_to_commitments`), color_slot, notes, created_at — Week-view fixed-shift "busy" blocks (migrations `create_commitments_table`, `add_end_date_and_type_to_commitments`, `add_shift_to_commitments`) | 5 rows |

## One List migration (2026-11-25)
- Migration `one_list_model`: `tasks` gained `today_date` (date), `today_order` (numeric), `area` (check Research/AMD/EDBA/Home), `urgency` (check asap/norush), `purpose`, `effort` (check S/M/L), `source` (check app/phone/claude), `meta` (jsonb). `archive` gained `area`.
- New table `task_events` (id text PK, user_id uuid default auth.uid(), task_id text, event check added/offered/pulled/sent_back/started/done, at timestamptz default now(), minutes int). RLS `auth.uid() = user_id`; index `task_events_user_at_idx (user_id, at)`.
- Fresh start: 1 done task moved to `archive` (now 154 rows), then all `tasks` rows deleted (0 rows). The row counts in the inventory table above are pre-migration and stale.
- App code (Prompt 9) no longer reads `projects`, `tags` or `commitments` at all.
- `tasks.status` going forward: `open` / `done` / `recurring` / `idea` (no DB check constraint — enforced in app code).

## Ranking telemetry migration (2026-11-26)
- Migration `task_events_meta`: `task_events.meta` jsonb nullable; check constraint `task_events_event_check` dropped and re-added with `reordered` and `day_snapshot` added to the event list. Meta shapes: [one-list rule § Ranking telemetry](./one-list.md#ranking-telemetry-2026-11-26).

## nth-weekday recurrence migration (2026-11-26)
- Migration `add_recurrence_nth_to_tasks`: `tasks.recurrence_nth` jsonb nullable (int[] of 1–5 / -1 = last). `archive` unchanged.

## Focus seconds migration (2026-11-27)
- Migration `task_events_seconds`: `task_events.seconds` int nullable — exact Focus work seconds for a session (on its `started` row if it ended with Back to Today, else its `done` row). `minutes` keeps the rounded value; older rows have only `minutes`. `tasks.time_spent` / `archive.time_spent` stay minutes.

## Gotchas

- `archive.blocked`, `archive.tags`, and `archive.subtasks` are stored as `text` (not `boolean`/`jsonb`) — inconsistent with the `projects` and `tasks` tables. Keep this in mind if querying or inserting archive rows directly.
- All RLS policies scope rows by `auth.uid() = user_id`. MCP `execute_sql` runs as the service role and bypasses RLS — be careful with destructive queries.

## Urgency soonish migration (2026-11-29)
- Migration `urgency_soonish`: `tasks_urgency_check` dropped and re-added as `urgency is null or urgency in ('asap','soonish')` — `norush` is no longer allowed. Data: Review Tristen’s manuscript, Poster Plan, COVID Manuscript → `soonish`; every other `norush` (Oncology Warm Line) → null. Leadership Study Invites was already archived that day, so it was left alone. `archive` has no urgency column.
- Gotcha: titles can contain a curly apostrophe (’) — match rows by id, not title.

## Time blocks / done-logging (2026-11-29) — no migration
- Log-only entries live in `archive` (one row, `archived_at` = the day) + one `task_events` `done` row carrying `seconds`/`minutes`. Blocks are `archive.type = 'block'` (`original_status 'block'`, ids `b…`); event `meta` `{block:true, flow|logged:true}`. Done entries are normal `standalone` archive rows with event `meta.logged = true`. When querying finished work, filter `type <> 'block'` if you want tasks only (and `type <> 'project'` as before).

## Clinical area migration (2026-11-30)
- Migration `add_area_clinical`: `tasks_area_check` dropped and re-added as `area is null or area in ('Research','AMD','EDBA','Home','Clinical')`. `archive.area` has **no** check constraint (any text) — left alone. No data changes.
- Adding another area later: this constraint + `AREAS` in `data.js` and `parse.js` + `_EV_GROUPS.area` / `_AREA_VAR` in `app.js` + a `--area-*` token in `style.css`. Everything else (entry-bar chips, detail popover, phone chips, Log totals) reads `Data.AREAS`. Keep each area's first letter unique (step 3 matches by prefix).

## Quick tasks (2026-12-01) — no migration
- `tasks.effort` is now in use: `'S'` = quick, else null (the existing check allows S/M/L; the app only writes S). Recurring spawns copy it. `archive` has no effort column — a finished task's quick flag isn't kept in history.

## Shifts table + edge function (2026-12-07)
- Migration `shifts`: table `shifts` (id text PK = ICS UID, user_id default auth.uid(), start_at, end_at, title, synced_at), RLS one policy `auth.uid() = user_id` for all, index `(user_id, start_at)`.
- Edge function `sync-shifts` (verify_jwt on), source `supabase/functions/sync-shifts/index.ts` — deploy that file with `deploy_edge_function`. Secret `SHIFTADMIN_ICS_URL` is set by the user in the dashboard (the MCP can't set secrets; the Supabase CLI isn't installed). pg_cron / pg_net are available but **not** enabled — no scheduled sync. Details: [shifts rule](./shifts.md).

## Ideas as urgency (2026-12-16)
- Migration `urgency_idea`: `tasks_urgency_check` re-added as `urgency is null or urgency in ('asap','soonish','idea')`; `status = 'idea'` rows → `status 'open', urgency 'idea'` (2 rows). When querying real tasks, filter `urgency is distinct from 'idea'`. Straggler check (an old open tab could write one): `select id from tasks where status = 'idea'`.
