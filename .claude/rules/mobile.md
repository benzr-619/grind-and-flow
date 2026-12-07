# Phone — One List (stopgap 2026-11-25; Today + gestures + Plan sheet 2026-12-07)

> **2026-12-07 wins over anything below it** — see the last section. Changed: no inline due-recurring list (they're pinned in the Plan sheet), swipe left = not today, long-press reorder, undo on recurring too, capture toast says "in Plan".

Replaces the 2026-08-11 bottom-tab-bar companion (Now / Projects / Inbox), which depended on
the retired `backlog` / `this-week` / `next` statuses. **This is deliberately bare.** The fuller
phone design (Today without Offered, Everything, Log — likely as a native SwiftUI app; see
`ONE-LIST-BRIEF.md` "Later: native rebuild") is future work.

Breakpoint unchanged: `max-width: 640px`. No schema changes.

## Architecture
- `index.html`: `<div id="mobile-app" class="ph-app">` (empty; JS fills it).
- `renderBoard()` → `if (_isMobile()) { _renderPhone(); return; }`. `_isMobile()` = `matchMedia('(max-width: 640px)')`; the existing debounced `resize` listener re-renders when the breakpoint is crossed.
- At ≤640px: `.ol-app`, `#focus-zone` and the old `.m-app` are hidden (`!important`); `.ph-app` is a `position:fixed; inset:0; height:100dvh` flex column: header → scrolling list → capture bar.
- `_renderPhone()` builds the shell once (so the capture input keeps its text/focus across re-renders) and re-renders only the date + list + chips.

## What's on it
- **Today** — `Data.todayList()`, numbered 1…n (same order as desktop; no reordering on the phone).
- **Due recurring** — `_recurDueList()` (due-soon/overdue) not already on Today, below a hairline, marked ↻ in `--ol-hot`.
- **Complete**: tap the circle (`_phDone`) or swipe right ≥35% of the row (`_phTouchStart/Move/End`; vertical movement bails out to scrolling; `touch-action: pan-y`). Plain tasks → `Data.completeTask` with a 4s **Undo** toast (undo = `deleteFromArchive` + re-upsert the snapshot; the `done` event stays logged). Recurring → `_completeRecurring` (anchored spawns its next occurrence directly — toast "Done · ↻ next: Tue Dec 8", 2026-12-01); no undo for recurring.
- **Capture** pinned at the bottom: 18px input (≥16px avoids iOS zoom), **save** button / Enter, tap chips `asap · date… · soonish · idea | Research AMD EDBA Home Clinical` (Clinical added 2026-11-30; the chip row scrolls sideways) (soonish replaced whenever 2026-11-29) (toggle; the four `when` chips are mutually exclusive; `date…` opens the native picker via a hidden `<input type=date>` + `showPicker()`). The title also goes through `GFParse.parseTitle`, so `#amd`, `by fri`, `idea:` and `every 2w` work too; chips win over inline text. Saved with `source: 'phone'` → lands in Offered on desktop (toast says so). **Ideas** (the `idea` chip or an `idea:` prefix) win over urgency/date/recurrence and land in Everything instead; toast: "Idea saved — it's in Everything on your computer". Never goes straight onto Today from the phone. Check: `dev/scenarios/idea-entry.cjs --mobile`.

## Not on the phone (desktop only)
Offered, pulling onto Today, reordering, Everything, Log, Focus, editing details/recurrence.

## Dead code
The old companion's `_renderMobileApp` / `_m*` functions and `.m-*` CSS are unreachable after this prompt and are deleted in Prompt 9. The `.bs-*` bottom-sheet primitives were deleted 2026-12-01 with the anchored confirm.

## Not verified
Real-device iOS Safari / installed PWA (keyboard + safe areas) — only checked in headless Chromium at 390×844 with simulated touch.

## 2026-11-29
- Only change: the **soonish** chip replaced whenever. No blocks, done-logging or Focus on the phone — `_phSave` uses `parseTitle` only, so "block" / "done" typed on the phone are just words in the title.

## 2026-12-01 — quick chip
- A `quick` chip after `idea` (`_phQuick`, `_ph.quick`) — **not** exclusive with the when-chips (asap + quick light together). Saves `effort: 'S'` (also from a trailing "quick" in the title via `parseTitle`); idea wins → null. Rows show the "quick" marker via `_olMeta`. Check: `dev/scenarios/quick.cjs --mobile`.

## Phone Today + gestures + Plan sheet (2026-12-07)
Breakpoint unchanged (`max-width: 640px`, `_isMobile()`); desktop code and CSS untouched. No data.js / schema changes.

**Structure** (`_renderPhone` builds the shell once, then re-renders list + chips + sheet): `.ph-head` → `#ph-scroll` (`#ph-list` of `.ph-row`, or `.ph-empty`) → `.ph-dock` (`#ph-handle` "Plan · N offered") → `.ph-capture` (unchanged) → `#ph-scrim` + `#ph-sheet` (`.ph-sheet-grab` top bar + `#ph-sheet-body`). Root gets `.sheet-open` / `.reordering`.
- **Rows:** `.ph-row` (gesture target) > `.ph-under` (the strip: "✓ done" / "not today →") + `.ph-fg` (num · title/meta · `.ph-done` circle). `Data.todayList()` order; `.ph-ten` hairline before item 11, numerals faint after 10. No start/Focus. The old `.ph-due` list is gone.
- **Done** `_phDone(id)`: recurring → `_completeRecurring` (spawns the next occurrence; toast "Done · ↻ next: …"); else `Data.completeTask`. Undo (4s toast) = `deleteFromArchive` + re-upsert the snapshot, and for recurring also `Data.deleteItem(spawned.id)`. The logged `done` event stays (telemetry only).
- **Not today** `_phSendBack(id)`: `Data.sendBack` (logs `sent_back` {position}). Undo restores `todayDate`/`todayOrder`; the event stays.
- **Gesture machine** (`_phGest`, `_phTouchStart/Move/End`, constants `PH_LONG_MS 300`, `PH_SLOP 8`, `PH_COMMIT 0.35`): touchstart arms the long-press timer. First move > 8px decides — vertical → dropped (native scroll), horizontal → `swipe` (row classes `swiping sw-right|sw-left arming`, `.ph-fg` translateX; release past 35% of row width commits, else snaps back). Timer fires with no move → `lift` (reorder): `.lifted` row follows the finger (translateY, edge auto-scroll), others shift to open a gap; horizontal movement is ignored; release → `Data.reorderToday(ids, id)` (logs `reordered` like desktop). Once a mode is set it never changes. Rows have `touch-action: pan-y`, no text selection / iOS callout, `oncontextmenu` false.
- **Plan sheet** (`_phSheetOpen`, `_phSheetToggle`, `_phRenderSheet`): the list is `_olOffered()` — pinned due recurring (with ✓ → `_phDone`) then ranked, `OFFER_LIMIT` with "+ n more" (`_phOfferMore`). Rows render — and `_olLogOffered` logs `offered` — only while open. `+` → `_phPull(id)`: `_olPullMeta(id,'offered')` read at tap time, then `Data.pullToToday` (appends = end of Today; `pulled` {from:'offered', offeredRank, score, parts, toPosition, pinned?}) — exactly desktop `olPull`. Sheet stays open; header reads "N offered · M on Today". Open: tap the handle or drag it up > 30px. Close: tap the top bar, drag it down > min(140px, 20%), or tap the scrim. Closed sheet is `inert` + `aria-hidden`. Not on the phone: I'm set ✓, the quick filter, the detail popover. Desktop's `_quickOn()` is in-memory per device, so it's always off here.
- **Layout:** `.ph-dock` has 88px right padding so the bottom-right corner stays clear for the floating + (next prompt — then the capture bar goes). Safe areas: header top inset, capture bar + sheet bottom inset. Toast sits at bottom inset + 170px. Targets ≥ 44px (circle, +, ✓, handle, Undo). Reduced motion turns off the row/sheet transitions.
- Check: `dev/scenarios/phone-plan.cjs --mobile` (simulated TouchEvents at 390×844: layout + 44px targets, short/long swipe both ways + undo, recurring swipe + undo + stands, long-press reorder with sideways drift, swipe/scroll never lift, sheet open/telemetry/add ×2 at end/close by drag + tap, capture). `p8-phone.cjs --mobile` updated (due recurring now checked in the sheet). Mobile-only scenarios fail on desktop by design. Not verified on a real iPhone.
