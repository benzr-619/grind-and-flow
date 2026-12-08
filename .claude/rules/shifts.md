# Clinical shift hours in the Log (2026-12-07)

Tracking only: one quiet line per week in the desktop Log, "shifts · 21h", beside the week
total. Not added to the week total or the area totals. No per-shift rows, no editing, no
targets. Shifts never appear in Today / Offered / Everything / ranking / the phone (the phone
Log leaves the line out too). The calendar app is where the schedule itself is looked at.

## Feed
- ShiftAdmin iCal feed. The URL lives **only** in the Edge Function secret
  `SHIFTADMIN_ICS_URL` (Supabase dashboard → Edge Functions → Secrets). Never in the repo,
  CLAUDE.md, rules files or commits. The secret holds `webcal://…`; the function swaps it to
  `https://`.
- Inspected 2026-12-07: 101 VEVENTs, Jun 1 2026 → Mar 28 2027 (≈6 months back, ≈4 ahead).
  Every DTSTART/DTEND is **UTC** (`…Z`); no VTIMEZONE, no all-day, no RRULE. Properties: UID,
  SEQUENCE, DTSTAMP, DTSTART, DTEND, SUMMARY, DESCRIPTION. UIDs look like
  `PRODUCTIONORG…SS…@shiftadmin.com`, unique per shift, identical across two fetches (not yet
  confirmed across a real schedule edit). Overnight shifts are one event whose DTEND is the
  next day. Body is **ISO-8859-1**, not UTF-8.
- Worked titles look like `CUIMC BLUE`, `NYP-W Mid Main`, `NYP-W IC EVE` (7.5–12.5h).

## Exclusion rule (user-approved 2026-12-07)
`EXCLUDE` at the top of `supabase/functions/sync-shifts/index.ts`, case-insensitive on SUMMARY:
`back ?up call` · `^OC/AOC` · `\bon[- ]?call\b` (meant for the administrator on call starting
2027; exact name unknown yet) · `^BD\b` (benefit days). Everything else counts as worked.
Excluded entries are never written. On the first look only the 9 "OC/AOC W - 24hr Back up
call" entries matched; BD and admin-on-call hadn't appeared yet. When a new non-worked title
shows up, add a pattern there and redeploy.

## Table `shifts` (migration `shifts`)
`id` text PK (= ICS UID) · `user_id` uuid default `auth.uid()` · `start_at` / `end_at`
timestamptz · `title` text · `synced_at` timestamptz. RLS `auth.uid() = user_id` (one policy
for all). Index `(user_id, start_at)`. Only worked shifts are stored.

## Sync — only last week + this week (user's simplification, 2026-12-07)
- No history import, no future prefill, no pg_cron. The app calls the function on load and
  when the tab becomes visible, at most every 6h (`_maybeSyncShifts`, `_shiftSyncAt` in
  memory — not localStorage). Window = local Monday of last week → local Monday of next week
  (`_logMonday(-1)` → `_logMonday(1)`, sent as ISO). Last week is included so a Sunday-night
  shift ending Monday and late sick-call activations get picked up.
- `sync-shifts` (verify_jwt **on**; runs as the caller with the anon key + their JWT, so RLS
  applies — no service key): rejects a window > 16 days; fetches + parses the feed; keeps
  VEVENTs whose start is in the window and title isn't excluded; upserts them; deletes stored
  rows in the window that are no longer in the feed (schedule changes); returns the window's
  rows. A feed fetch failure or an empty / non-calendar body returns an error and touches
  nothing. Non-UTC times are skipped (counted in `skipped`), not guessed.
- `Data.syncShifts(from, to)` → `functions.invoke`, replaces that window in `_state.shifts`,
  resolves true if anything changed (the desktop Log then re-renders). Any failure → false,
  nothing logged, stored rows kept. `Data.shifts()` → `{id, startAt, endAt, title}`.
- Weeks older than last week are never re-synced: what was stored stays. Consequence: a shift
  is only captured if the app is opened (desktop or phone) within about a week after it.

## Log
- `_logData` → `shiftSecs`: shifts whose **start** falls on a local day of that week
  (Mon-start), **ended** (`end_at ≤ now`), summed as end − start. Overnight shifts count whole
  on their start week. In-progress and upcoming shifts this week don't count yet.
- `_logTopHtml(L, true)` (desktop only) adds `.lg-shifts` "shifts · Nh" (hours to one decimal,
  e.g. 12.5h) after "focused this week"; hidden when 0.

## Gotchas
- Before this, the function name `sync-shifts` briefly served a token-protected read-only
  inspector (Step 0); version 2+ is the real function.
- The fake client (`dev/fake-supabase.js`) has `functions.invoke('sync-shifts')`:
  `window.__FAKE_SHIFT_FEED` (already-filtered rows) replaces the window in `db.shifts`;
  `__FAKE_SYNC_FAIL` makes it error; calls go to `__FAKE_SYNC_CALLS`. Also `.lt()` filters.
- Check: `dev/scenarios/shifts.cjs` (+ `--mobile`) with `page.clock.setFixedTime` (Thu Dec 10
  2026 15:00 local): window sent, stale row removed, older week kept, 6h throttle, silent
  failure, this week 21h (in-progress + future excluded, overnight included), last week 25h
  (Sunday-night shift), older week 10h, empty week hidden, week total + areas unchanged, no
  shift text on Today / Everything / phone.
- Not verified against the real feed in the browser yet — the user will check the Log.
