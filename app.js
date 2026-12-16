// app.js — Grind & Flow (One List, 2026-11-25)
//
// UI layer. Desktop: One List (Today · Offered · Everything · Log) rendered into #ol-view
// by _renderOL(). Phone (≤640px): Today + gestures + Plan sheet in #mobile-app (_renderPhone()).
// Focus: the full-screen orb overlay #focus-zone (unchanged visual language).
// All persistence goes through Data.* (data.js); entry-bar parsing is GFParse (parse.js).
// See CLAUDE.md + .claude/rules/one-list.md.

// ── Timer sequence ──
const TIMER_SEQ = [
  { kind:'work',  m:5,  label:'5m'  },
  { kind:'break', m:5,  label:'5'   },
  { kind:'work',  m:10, label:'10m' },
  { kind:'break', m:5,  label:'5'   },
  { kind:'work',  m:25, label:'25m' },
  { kind:'break', m:5,  label:'5'   },
  { kind:'work',  m:50, label:'50m' },
  { kind:'break', m:5,  label:'5'   },
  { kind:'work',  m:50, label:'50m' },
];

const App = (() => {
  let _initialized = false;  // guarded by auth.js — prevents double-init on token refresh
  let openItemId = null;     // the recurring modal's open item (modal-root)

  // Timer
  let timerTask = null;
  let timerSegIdx = 0;
  let timerSecsRemaining = 0;
  let timerRunning = false;
  let timerAtBoundary = false; // true when a segment just ended and the next hasn't started yet
  let timerInterval = null;
  // Wall-clock references — used to correct for browser background throttling
  let _timerStartedAt = 0;   // Date.now() when current segment was started/resumed
  let _timerStartSecs = 0;   // timerSecsRemaining at that moment
  let _notifPermissionAsked = false; // only prompt once per session
  let _boundaryFlashInterval = null; // interval that alternates orb amber↔blue at boundary
  // PiP float — the Document Picture-in-Picture window holding the orb (null = docked).
  // Shares this JS realm, so the timer keeps running with no cross-window messaging.
  let _pipWin = null;
  const _pipSupported = typeof window !== 'undefined' && 'documentPictureInPicture' in window;

  // Clock
  let clockInterval = null;

  // ── Focus (One List) — which task is in Focus is in-memory, not a status. ──
  // Focus is opened from Today item 1 ("start"); the task stays on Today the whole time,
  // and a reload simply ends the session (minutes already logged are kept).
  let _focusId = null;
  let _focusStartEventId = null;
  let _focusHandoff = null; // { doneTitle, minutes } — overlay-only post-Done card
  let _focusSurface = null; // 'pip' | 'pending' (requestWindow in flight) | 'overlay' (fallback)
  let _pipOpening = false;
  // Flow mode — the current work segment never ends; the clock counts up. In-memory,
  // reset whenever a session starts or ends. _flowUsed → meta.flow on started/done.
  let _flowMode = false, _flowUsed = false;
  let _priorSecs = 0; // flow clock base: the task's time from earlier sessions
  // Session work time in seconds (wall clock) — see _syncCounters.
  let _workSecs = 0, _workSince = 0;
  // A live time block (entry bar "block", 2026-11-29): a log-only Focus session in flow.
  // Never a task — this in-memory pseudo-item stands in for one while it runs; ending it
  // (Back, closing the pop-out, Done) writes one Log entry (Data.logEntry). Lost on reload.
  let _block = null; // { id, type:'block', title, area }
  // The item in Focus (or `id`): the live block, else the task.
  function _focusItem(id = _focusId) { return _block && id === _block.id ? _block : id ? Data.findItem(id) || null : null; }
  function _isBlock(id = _focusId) { return !!_block && id === _block.id; }

  // ── Recurring tasks ──
  // Two kinds: 'rolling' (interval measured from the completion date — fully automatic)
  // and 'anchored' (a real due date; the next due date is set by the user via a
  // completion-time confirm prompt, optionally pre-filled from a weekday/month-day
  // default rule). Daily recurrence is out of scope (habits). `recurrenceWeekdays`
  // uses 0=Mon…6=Sun (matches _WEEK_DOW ordering elsewhere). Recurring tasks live
  // permanently in the dedicated Recurring column — see openRecurringModal.
  function _nextRollingDate(item, fromDateStr) {
    const from = new Date(fromDateStr + 'T00:00:00');
    const n = item.recurrenceIntervalN || 1;
    const unit = item.recurrenceIntervalUnit || 'days';
    const d = new Date(from);
    if (unit === 'weeks') d.setDate(d.getDate() + n * 7);
    else if (unit === 'months') d.setMonth(d.getMonth() + n);
    else d.setDate(d.getDate() + n);
    return _ymd(d);
  }

  // The next due date for an anchored task, from its rule (weekdays, optionally only
  // the nth weeks of the month via recurrenceNth; or a month day). No rule → '' (the
  // next occurrence is undated and sits under Whenever until it's dated by hand).
  // The rule's search starts after the LATER of the completion date and the current
  // due date (2026-11-26): finishing a date-anchored task early never re-suggests the
  // same occurrence. (Rolling tasks count from the completion date — _nextRollingDate.)
  function _nextAnchoredSuggestedDate(item, fromDateStr) {
    const start = item.dueDate && item.dueDate > fromDateStr ? item.dueDate : fromDateStr;
    if (item.recurrenceWeekdays && item.recurrenceWeekdays.length) {
      const d = GFParse.nextNthWeekday(start, item.recurrenceWeekdays, item.recurrenceNth, false);
      if (d) return d;
    }
    if (item.recurrenceMonthDay) {
      const s = new Date(start + 'T00:00:00');
      for (let k = 0; k < 3; k++) {
        const lastDay = new Date(s.getFullYear(), s.getMonth() + k + 1, 0).getDate();
        const d = _ymd(new Date(s.getFullYear(), s.getMonth() + k, Math.min(item.recurrenceMonthDay, lastDay)));
        if (d > start) return d;
      }
    }
    return '';
  }

  // Spawns the next occurrence of a recurring task on completion and returns it (or
  // null). Rolling: completion date + interval. Anchored (2026-12-01 — no confirm
  // prompt): the next date from the rule (_nextAnchoredSuggestedDate), lead days kept;
  // no rule → undated. Both land in status 'recurring'.
  function _maybeSpawnRecurrence(item, completionDateStr) {
    if (!item.recurrence || item.type === 'project') return;
    const seriesId = item.recurrenceSeriesId || item.id;
    const baseNew = {
      id: 't' + Date.now(), type: item.type, title: item.title, status: 'recurring',
      parentProject: item.parentProject || null,
      scheduledTime: '', notes: item.notes || '', tags: [], area: item.area || null, source: item.source || null,
      effort: item.effort || null, // quick carries to the next occurrence
      dateAdded: _today(), backlogEnteredAt: '', laterCount: 0, blocked: false,
      recurrence: item.recurrence,
      recurrenceSeriesId: seriesId,
      recurrenceWeekdays: item.recurrenceWeekdays || null,
      recurrenceMonthDay: item.recurrenceMonthDay || null,
      recurrenceNth: item.recurrenceNth?.length ? [...item.recurrenceNth] : null,
      recurrenceIntervalN: item.recurrenceIntervalN || null,
      recurrenceIntervalUnit: item.recurrenceIntervalUnit || null,
      recurrenceLeadDays: item.recurrenceLeadDays ?? null,
    };
    if (item.recurrence === 'rolling') {
      const nextDate = _nextRollingDate(item, completionDateStr);
      // Alternating pair: the next occurrence swaps sides — it takes the stored
      // alternate's title/tags/notes, and its own alternate becomes a snapshot of
      // whichever content just completed. No alternate: unchanged, same content repeats.
      // Either way scheduledDate is completion date + the shared interval — there's no
      // separate per-side schedule, only whichever side is currently live.
      const alt = item.recurrenceAlternate;
      const swapFields = alt
        ? { title: alt.title, notes: alt.notes || '', tags: [...(alt.tags || [])],
            recurrenceAlternate: { title: item.title, notes: item.notes || '', tags: [...(item.tags || [])] } }
        : { recurrenceAlternate: null };
      // recurrenceLastCompletedAt is "when this cadence last had any completion" —
      // set on every spawn regardless of whether the series uses an alternating pair,
      // not a per-side field. Kept for history and surfaced on the card (see
      // _renderRecurringCard); due/overdue state is driven by scheduledDate directly
      // (see _recurDueState). Anchored sets it too, below.
      const next = { ...baseNew, ...swapFields, dueDate: '', scheduledDate: nextDate, recurrenceLastCompletedAt: completionDateStr };
      Data.upsertTask(next);
      return next;
    }
    if (item.recurrence === 'anchored') {
      const next = { ...baseNew, dueDate: _nextAnchoredSuggestedDate(item, completionDateStr), scheduledDate: '',
        recurrenceLeadDays: item.recurrenceLeadDays ?? 0, recurrenceLastCompletedAt: completionDateStr };
      Data.upsertTask(next);
      return next;
    }
    return null;
  }

  // "↻ next: Tue Dec 8" for an anchored spawn (undated → "↻ next: no date yet"); '' otherwise.
  function _recurNextNote(next) {
    if (!next || next.recurrence !== 'anchored') return '';
    if (!next.dueDate) return '↻ next: no date yet';
    const d = new Date(next.dueDate + 'T00:00:00');
    return '↻ next: ' + d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }).replace(',', '');
  }
  // Desktop: a flash on the current view's entry bar. Phone: a toast.
  function _recurNextShow(msg) {
    if (!msg) return;
    if (_isMobile()) _phToast(msg);
    else if (olView === 'today' || olView === 'everything') _olFlash(olView, msg, 3200);
  }

  // At local midnight, re-render so Today starts as a fresh page (no rollover job —
  // yesterday's items simply stop matching Data.todayList()). Re-schedules itself.
  function _scheduleMidnight() {
    const now = new Date();
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1);
    setTimeout(() => { Data.snapshotPriorDay(); renderBoard(); _scheduleMidnight(); }, midnight - now);
  }

  // Clinical shifts: re-read ShiftAdmin for last week + this week (local Mon → next Mon),
  // at most every 6h — on load and when the tab comes back. Last sync time is in memory
  // only. Silent on failure; re-renders the Log only when something changed.
  const SHIFT_SYNC_MS = 6 * 3600e3;
  let _shiftSyncAt = 0;
  function _maybeSyncShifts() {
    if (Date.now() - _shiftSyncAt < SHIFT_SYNC_MS) return;
    _shiftSyncAt = Date.now();
    const from = _logMonday(-1).toISOString(), to = _logMonday(1).toISOString();
    Data.syncShifts(from, to).then(changed => { if (changed && olView === 'log' && !_isMobile()) renderBoard(); });
  }

  // ── Init ── (called only by auth.js)
  async function init() {
    _initialized = true;
    await Data.load();   // async: fetches from Supabase
    Data.snapshotPriorDay(); // lazy day_snapshot telemetry — before anything touches todayOrder
    _renderFocusRow();
    _startClock();
    _scheduleMidnight();
    renderBoard();
    _maybeSyncShifts();
    window.addEventListener('resize', _onResize);
    document.addEventListener('keydown', _onShortcutKey);
    document.addEventListener('keyup', _onShortcutKeyUp);
    document.addEventListener('beforeinput', _onStrayBeforeInput, true);
    document.addEventListener('input', _onStrayInput, true);
    document.addEventListener('compositionstart', _onStrayComposition, true);
    document.addEventListener('compositionupdate', _onStrayComposition, true);
    window.addEventListener('blur', _hideKbdHints); // ⌥-tabbing away never sends the keyup
    document.addEventListener('visibilitychange', () => {
      // Tab came back into view — re-sync the timer from the wall clock so time that
      // passed while the browser throttled setInterval is applied at once.
      if (document.visibilityState === 'visible' && timerRunning) _timerTick();
      if (document.visibilityState === 'visible') _maybeSyncShifts();
    });
  }

  // ── Render ──
  function renderBoard() {
    if (_isMobile()) { _renderPhone(); return; }
    _renderOL();
  }
  function _isMobile() { return window.matchMedia('(max-width: 640px)').matches; }
  let _resizeTimer = null;
  function _onResize() {
    clearTimeout(_resizeTimer);
    _resizeTimer = setTimeout(() => renderBoard(), 150);
  }

  // Deterministic 32-bit string hash (FNV-1a) — stable jitter/delays per id in Everything.
  function _hashStr(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }

  // recurrenceLeadDays is the "start flagging as due-soon N days ahead" window —
  // settable for both types now (was anchored-only); rolling defaults to 1 day
  // when unset so "due soon" isn't invisible on tasks that never had it configured.
  function _recurDueState(item) {
    const dateStr = item.recurrence === 'anchored' ? item.dueDate : item.scheduledDate;
    if (!dateStr) return { state: 'muted', daysUntil: null, dateStr: null };
    const daysUntil = -_daysDiff(dateStr);
    const lead = item.recurrenceLeadDays ?? (item.recurrence === 'rolling' ? 1 : 0);
    let state = 'muted';
    if (daysUntil < 0) state = 'overdue';
    else if (daysUntil <= lead) state = 'due-soon';
    return { state, daysUntil, dateStr };
  }

  // Every live recurring task currently due-soon or overdue, most urgent first —
  // feeds the Tasks-board due banner (see _renderRecurDueBanner).
  function _recurDueList() {
    return Data.get().tasks
      .filter(i => i.status === 'recurring')
      .map(item => ({ item, ...(_recurDueState(item)) }))
      .filter(d => d.state !== 'muted')
      .sort((a, b) => a.daysUntil - b.daysUntil);
  }

  // Completes a recurring task's current occurrence as of dateStr — archives it
  // directly (never touches Focus/status:'done') and spawns the next occurrence
  // from that same date, so backdating a forgotten completion also backdates the
  // next-due math instead of computing it from today.
  function _completeRecurring(id, dateStr) {
    const item = Data.findItem(id);
    if (!item || item.status !== 'recurring') return;
    const pos = Data.todayPosition(id); // before the spawn/archive change anything
    const next = _maybeSpawnRecurrence(item, dateStr);
    Data.logEvent(id, 'done', null, pos);
    Data.archiveItemWithDate(id, dateStr);
    renderBoard();
    return next;
  }

  function completeRecurringToday(id) { _recurNextShow(_recurNextNote(_completeRecurring(id, _today()))); }

  // "Log a different date" — for when a completion was forgotten and needs
  // backdating. Small non-blocking overlay (.rc-*).
  let _recurLogDateId = null;
  function openRecurLogDate(id) {
    const item = Data.findItem(id); if (!item) return;
    _recurLogDateId = id;
    document.getElementById('modal-root').innerHTML = `
      <div class="rc-overlay" onclick="App._closeRecurLogDate()">
        <div class="rc-modal" onclick="event.stopPropagation()">
          <div class="rc-title">Log completion</div>
          <div class="rc-sub">"${esc(item.title)}" — mark it done as of a specific date, for when you forgot to log it at the time.</div>
          <div class="fg"><label class="modal-label">Completed on</label>
            <input type="date" class="modal-input" id="rld-date" max="${_today()}" value="${_today()}" /></div>
          <div class="modal-footer">
            <div></div>
            <div class="modal-footer-right">
              <button class="btn-close" onclick="App._closeRecurLogDate()">Cancel</button>
              <button class="btn-save" onclick="App._confirmRecurLogDate()">Complete</button>
            </div>
          </div>
        </div>
      </div>`;
  }
  function _closeRecurLogDate() {
    _recurLogDateId = null;
    document.getElementById('modal-root').innerHTML = '';
  }
  function _confirmRecurLogDate() {
    if (!_recurLogDateId) return;
    const dateVal = document.getElementById('rld-date')?.value || _today();
    const id = _recurLogDateId;
    _recurLogDateId = null;
    document.getElementById('modal-root').innerHTML = '';
    _recurNextShow(_recurNextNote(_completeRecurring(id, dateVal)));
  }

  // ── Focus surfaces (2026-11-27) ──
  // Pop-out by default: on Chromium a session lives in the Document PiP window
  // (_focusSurface 'pip'; 'pending' while requestWindow is in flight) and the main
  // window stays on Today with a one-line "in focus" indicator. Fallback: the
  // full-screen #focus-zone overlay (_focusSurface 'overlay') when PiP isn't supported
  // or requestWindow rejects. Closing the PiP = Back to Today.
  function _overlayShown() { return _focusSurface === 'overlay'; }

  function _renderFocusRow() {
    const fz = document.getElementById('focus-zone');
    const meta = document.getElementById('focus-meta');
    const controls = document.getElementById('focus-orb-controls');
    // The orb subtree may live in the PiP window — resolve in whichever doc holds it.
    const fdoc = _focusDoc();
    const orbEl = fdoc.getElementById('focus-orb');
    const glowEl = fdoc.getElementById('focus-orb-glow');
    if (!fz || !meta || !controls) return;

    let task = _focusItem();
    if (_focusId && !task) {
      // The task vanished under the session (deleted from the detail popover) — end it.
      _endFocusSession(null);
      _focusId = null; _focusStartEventId = null; _focusSurface = null;
    }

    if (_overlayShown() && (task || _focusHandoff) && document.activeElement?.closest?.('#ol-view')) document.activeElement.blur();
    if (!task && _focusHandoff) { _renderFocusHandoff(fz, meta, controls, orbEl, glowEl); _renderFocusLine(); return; }
    fz.classList.remove('handoff');

    if (!task) {
      if (_pipWin) closeFocusPip();
      fz.style.display = 'none';
      fz.classList.remove('active', 'break');
      meta.innerHTML = '';
      controls.innerHTML = '';
      _renderFocusLine();
      _renderClock();
      return;
    }

    const isActive    = timerTask && timerTask.id === task.id;
    const isRunning   = isActive && timerRunning;
    const atBoundary  = isActive && timerAtBoundary;
    const flow        = isActive && _flowMode;
    // At a boundary, timerSegIdx has already advanced to the NEXT segment — its
    // kind drives the orb colour and copy (work just ended → break next = calm).
    // Flow keeps the orb on work whatever segment it was turned on in.
    const isBreak     = isActive && !flow ? TIMER_SEQ[timerSegIdx].kind === 'break' : false;
    const isCalm      = atBoundary && isBreak;
    const paused      = isActive && !timerRunning && !timerAtBoundary;
    const stateClass  = isBreak ? 'break' : 'work';

    // Orb visuals via class swaps on the persistent nodes (keeps colour/breathe smooth).
    if (orbEl)  orbEl.className  = `orb ${stateClass}${paused ? ' paused' : ''}`;
    if (glowEl) glowEl.className = `orb-glow ${stateClass}${paused ? ' paused' : ''}`;
    fdoc.getElementById('doing-cards-row')?.setAttribute('data-id', task.id);
    if (_pipWin) {
      // At a boundary, keep a slow settle-pulse ring on the PiP stage (the brief
      // attention grab is fired once in _timerTick). Cleared when not at a boundary.
      const stage = _pipWin.document.getElementById('pip-stage');
      stage?.classList.toggle('boundary-settle', atBoundary);
      if (!atBoundary) stage?.classList.remove('boundary-nudge');
      _renderPipExtras(task, { isActive, isRunning, atBoundary, isBreak, isCalm, flow });
    }
    _renderFocusLine();

    if (!_overlayShown()) {
      // Pop-out path: the overlay stays hidden; Today stays usable.
      fz.style.display = 'none';
      fz.classList.remove('active', 'break');
      meta.innerHTML = '';
      controls.innerHTML = '';
      _renderClock();
      return;
    }

    // ── Fallback: full-screen overlay ──
    // display:flex overrides the base .focus-zone{display:none}; mobile hides via !important
    fz.style.display = 'flex';
    requestAnimationFrame(() => fz.classList.add('active'));
    fz.classList.toggle('break', isBreak);

    // Top-left meta: label · title · big timer · sub (work/break/flow, or boundary copy)
    const boundaryMsg = isCalm
      ? '✓ Focus block done. Take five — you earned it.'
      : "Break's over. Time to get back to it.";
    const subHtml = atBoundary
      ? `<span class="fmeta-boundary ${isCalm ? 'calm' : 'pushy'}">${boundaryMsg}</span>`
      : flow ? 'flow'
      : isBreak
        ? 'break · step away'
        : `work · <span class="doing-elapsed-val">${_workMinsNow()}m</span> elapsed`;
    meta.innerHTML = `
      <p class="fmeta-label">${isBreak ? 'Breathe' : 'Flow state'}</p>
      <p class="fmeta-title">${esc(task.title)}</p>
      <div class="focus-clock-time" id="focus-clock-time">--<span class="fc-colon">:</span>--</div>
      <p class="fmeta-sub">${subHtml}</p>`;

    // Bottom controls — minimal, low contrast.
    // Layout reads spatially: Back to Today (backward) left · main action middle · Done (forward) right.
    const backBtn = `<button class="oc-btn" data-sc="back" onclick="App.removeFromDoing()">Back to Today</button>`;
    const doneBtn = `<button class="oc-btn" data-sc="done" onclick="App.markDoingDone()">Done</button>`;
    const flowBtn = task.type === 'block' ? '' : `<button class="oc-btn${flow ? ' on' : ''}" data-sc="flow" aria-pressed="${flow}" onclick="App.toggleFlow()">${flow ? 'End flow' : 'Flow'}</button>`;
    // Float ↗ — only when PiP exists (it was refused or failed when this session started).
    const floatBtn = _pipSupported && !_pipWin ? `<button class="oc-btn" data-sc="float" onclick="App.openFocusPip()">Float ↗</button>` : '';
    if (atBoundary) {
      const n = TIMER_SEQ[timerSegIdx].m;
      // Work → break boundary: Skip goes straight into the next work segment.
      const skipBtn = isCalm ? `<button class="oc-btn" onclick="App.skipSegment()">Skip</button>` : '';
      controls.innerHTML = `${backBtn}
        <button class="oc-btn primary" data-sc="playPause" onclick="App.startNextSegment()">Start ${n}-min ${isBreak ? 'break' : 'work'} ›</button>${skipBtn}${doneBtn}${floatBtn}`;
    } else if (!isActive) {
      controls.innerHTML = `${backBtn}
        <button class="oc-btn primary" data-sc="playPause" onclick="App.activateTask('${task.id}')">Start focus</button>${doneBtn}${floatBtn}`;
    } else {
      controls.innerHTML = `${backBtn}
        <button class="oc-btn primary" data-sc="playPause" onclick="App.timerTogglePlay()">${isRunning ? 'Pause' : 'Resume'}</button>
        ${flow ? '' : `<button class="oc-btn" onclick="App.skipSegment()">Skip</button>`}${flowBtn}${doneBtn}${floatBtn}`;
    }
    _renderClock();
  }

  // Today's quiet "in focus: <title> · <clock>" line (pop-out path only). Click → raise.
  function _renderFocusLine() {
    const el = document.getElementById('ol-focus-line');
    if (!el) return;
    const t = _focusId && !_overlayShown() ? _focusItem() : null;
    el.innerHTML = t
      ? `<button class="ol-focus-line" onclick="App.focusRaise()" title="Show the focus window">${_isBlock() ? 'block' : 'in focus'}: <span class="ofl-t">${esc(t.title)}</span> · <span id="ol-focus-clock" class="ofl-c"></span></button>`
      : '';
    if (t) _renderClock();
  }

  // ── PiP — the Focus surface (Document Picture-in-Picture) ──
  // Document PiP shares this JS realm, so the live timer keeps running; we just
  // relocate the orb DOM (#doing-cards-row) between #focus-zone and the PiP body.
  function _focusDoc() { return _pipWin ? _pipWin.document : document; }

  // Call synchronously inside a click/keydown: requestWindow() needs that user
  // activation. Resolves → surface 'pip'; rejects → the full-screen overlay.
  function _openPip() {
    if (!_pipSupported || _pipWin || _pipOpening) return;
    _pipOpening = true;
    let req;
    try { req = window.documentPictureInPicture.requestWindow({ width: 260, height: 240 }); }
    catch (e) { req = Promise.reject(e); }
    Promise.resolve(req).then(pip => {
      _pipOpening = false;
      if (!_focusId) { try { pip.close(); } catch (e) {} return; } // session ended meanwhile
      _mountPip(pip);
      _focusSurface = 'pip';
      _renderFocusRow();
    }).catch(() => {
      _pipOpening = false;
      if (_focusId && !_pipWin) { _focusSurface = 'overlay'; _renderFocusRow(); }
    });
  }

  function _mountPip(pip) {
    const orbArea = document.getElementById('doing-cards-row');
    _pipWin = pip;
    // Carry the stylesheet across (tokens, .orb gradients, keyframes) + compact layer.
    document.querySelectorAll('link[rel="stylesheet"], style').forEach(node => {
      pip.document.head.appendChild(node.cloneNode(true));
    });
    pip.document.body.className = 'pip-orb';
    // Inline onclick="App.*" handlers in the PiP doc resolve App via the PiP global.
    pip.App = App;
    // Stage: the relocated orb subtree + a hover overlay (title, clock, controls).
    const stage = pip.document.createElement('div');
    stage.className = 'pip-stage';
    stage.id = 'pip-stage';
    const hover = pip.document.createElement('div');
    hover.className = 'pip-hover';
    hover.id = 'pip-hover';
    if (orbArea) stage.appendChild(orbArea);   // moves the live node into the PiP document
    stage.appendChild(hover);
    pip.document.body.appendChild(stage);
    pip.addEventListener('pagehide', _onPipPagehide);
    pip.document.addEventListener('keydown', _onShortcutKey); // shortcuts work while the float has focus
    pip.document.addEventListener('keyup', _onShortcutKeyUp);
  }

  // Native close / back-to-tab = Back to Today. Our own closes null _pipWin first,
  // so this only runs once, and only for a close the app didn't make.
  function _onPipPagehide() {
    const pip = _pipWin;
    if (!pip) return;
    _pipWin = null;
    _returnOrb(pip);
    if (_focusId) removeFromDoing();
  }

  function _returnOrb(pip) {
    // Return the orb subtree to the full-screen overlay, before the controls section.
    const orbArea = pip.document.getElementById('doing-cards-row');
    const fz = document.getElementById('focus-zone');
    const anchor = document.getElementById('doing-section');
    if (orbArea && fz) fz.insertBefore(orbArea, anchor);
  }

  // Close the PiP without ending anything (callers end/re-render themselves).
  function closeFocusPip() {
    const pip = _pipWin;
    if (!pip) return;
    _pipWin = null; // null first so the pagehide it fires is a no-op
    _returnOrb(pip);
    try { pip.close(); } catch (e) {}
  }

  // Float ↗ (overlay) and ⌥F: raise the PiP, or (re)open it for the running session.
  function openFocusPip() { focusRaise(); }
  function focusRaise() {
    if (_pipWin) { try { _pipWin.focus(); } catch (e) {} return; }
    if (_focusId) _openPip();
  }

  // Render the PiP hover overlay (title, clock, state, compact controls) to current state.
  function _renderPipExtras(task, { isActive, isRunning, atBoundary, isBreak, isCalm, flow }) {
    const hover = _pipWin && _pipWin.document.getElementById('pip-hover');
    if (!hover) return;
    // Uniform buttons (no .primary emphasis) — the tiny float reads calmer, and
    // every control only brightens on hover. No Dock: closing the window = Back to Today.
    const back = `<button class="oc-btn" onclick="App.removeFromDoing()">Back to Today</button>`;
    const done = `<button class="oc-btn" onclick="App.markDoingDone()">Done</button>`;
    let mid, state;
    if (atBoundary) {
      const n = TIMER_SEQ[timerSegIdx].m;
      mid = `<button class="oc-btn" onclick="App.startNextSegment()">Start ${n}m ${isBreak ? 'break' : 'work'} ›</button>`
        + (isCalm ? `<button class="oc-btn" onclick="App.skipSegment()">Skip</button>` : '');
      state = isCalm ? 'work done' : 'break done';
    } else if (!isActive) {
      mid = `<button class="oc-btn" onclick="App.activateTask('${task.id}')">Start</button>`;
      state = '';
    } else {
      mid = `<button class="oc-btn" onclick="App.timerTogglePlay()">${isRunning ? 'Pause' : 'Resume'}</button>`
        + (flow ? '' : `<button class="oc-btn" onclick="App.skipSegment()">Skip</button>`)
        + (task.type === 'block' ? '' : `<button class="oc-btn${flow ? ' on' : ''}" aria-pressed="${flow}" onclick="App.toggleFlow()">${flow ? 'End flow' : 'Flow'}</button>`);
      state = task.type === 'block' ? 'block · flow' : flow ? 'flow' : isBreak ? 'break' : 'work';
      if (!isRunning) state += ' · paused';
    }
    hover.innerHTML = `
      <div class="pip-title">${esc(task.title)}</div>
      <div class="pip-clock" id="pip-clock-time">--<span class="fc-colon">:</span>--</div>
      ${state ? `<div class="pip-state">${state}</div>` : ''}
      <div class="pip-controls">${back}${mid}${done}</div>`;
  }

  // ── Work-time accounting (seconds, wall clock) ──
  // Work counts while a work segment runs, while in flow, and while waiting at a
  // work→break boundary (the overrun — timerSegIdx has already advanced to the break).
  // Paused time, breaks and break→work boundaries don't count. _syncCounters() closes
  // the open interval and reopens it if the new state counts; call it after every
  // timer state change.
  function _workCounts() {
    if (!timerTask) return false;
    const kind = TIMER_SEQ[timerSegIdx] && TIMER_SEQ[timerSegIdx].kind;
    if (timerRunning) return _flowMode || kind === 'work';
    return timerAtBoundary && kind === 'break';
  }
  function _syncCounters() {
    const now = Date.now();
    if (_workSince) { _workSecs += (now - _workSince) / 1000; _workSince = 0; }
    if (_workCounts()) _workSince = now;
  }
  function _workSecsNow() { return _workSecs + (_workSince ? (Date.now() - _workSince) / 1000 : 0); }
  function _workMinsNow() { return Math.round(_workSecsNow() / 60); }
  // Flow clock = everything already spent on the task: earlier sessions (event seconds,
  // or time_spent for pre-events history) + this session's work time so far (focus
  // segments, work→break overrun, earlier flow stretches).
  function _flowSecsNow() { return _priorSecs + _workSecsNow(); }
  function _taskPriorSecs(id) {
    const item = Data.findItem(id);
    if (!item) return 0; // a live block
    const evs = Data.events().filter(e => e.taskId === id && (e.seconds != null || e.minutes));
    if (!evs.length) return (item.timeSpent || 0) * 60;
    return evs.reduce((a, e) => a + (e.seconds != null ? e.seconds : (e.minutes || 0) * 60), 0);
  }

  // Ends the timer and returns this session's work time ({secs, mins, flow}); mins
  // (rounded) is also accrued onto item.timeSpent, which carries into the archive.
  function _endFocusSession(item) {
    let r = { secs: 0, mins: 0, flow: false };
    if (timerTask) {
      timerRunning = false; timerAtBoundary = false;
      _syncCounters();
      const secs = Math.round(_workSecs);
      r = { secs, mins: Math.round(secs / 60), flow: _flowUsed };
      if (item && timerTask.id === item.id) item.timeSpent = (item.timeSpent || 0) + r.mins;
      clearInterval(timerInterval);
      _stopBoundaryFlash();
      timerTask = null;
      timerSecsRemaining = 0;
    }
    _workSecs = 0; _workSince = 0; _priorSecs = 0;
    _flowMode = false; _flowUsed = false;
    return r;
  }

  // Write a session's time onto its `started` event (it ended without Done).
  function _closeStartedEvent(r) {
    if (_focusStartEventId && r.secs) Data.setEventMinutes(_focusStartEventId, r.mins || null, r.secs);
  }

  // "Back to Today" — leave Focus; the task stays on Today. Work time goes onto the
  // session's `started` event (so the Log can count it per day) and timeSpent.
  // Safe to call twice (the second call finds no session).
  function removeFromDoing() {
    _focusHandoff = null;
    let note = null;
    if (_focusId) note = _endCurrentSession();
    _focusId = null; _focusStartEventId = null; _focusSurface = null;
    _renderFocusRow();
    renderBoard();
    if (note && (olView === 'today' || olView === 'everything')) _olFlash(olView, note, 3200);
  }

  // End whatever is in Focus as "Back to Today". A task keeps its time on its `started`
  // event; a live block is written to the Log once. Returns a flash note for a block.
  function _endCurrentSession() {
    if (_isBlock()) {
      const b = _block;
      const r = _endFocusSession(null);
      _block = null;
      Data.logEntry({ kind: 'block', title: b.title, area: b.area, seconds: r.secs, meta: { flow: true } });
      return `block logged · ${b.title} · ${GFParse.fmtDuration(r.secs)} → Log`;
    }
    const item = Data.findItem(_focusId);
    const r = _endFocusSession(item);
    if (item) Data.upsertTask(item);
    _closeStartedEvent(r);
    return null;
  }

  // Done in Focus — complete (archive; recurring spawns its next occurrence), log `done`
  // with this session's work time. Pop-out: close the window + a quiet note on Today.
  // Overlay: a "✓ <title> · Nm" card with Back to Today. Nothing starts next.
  function markDoingDone() {
    const id = _focusId;
    if (!id) return;
    if (_isBlock()) { removeFromDoing(); return; } // Done on a block = end it (logged once)
    const item = Data.findItem(id);
    if (!item) { removeFromDoing(); return; }
    const overlay = _overlayShown();
    const r = _endFocusSession(item);
    Data.upsertTask(item);
    const extra = r.flow ? { flow: true } : {};
    let nextNote = '';
    if (item.status === 'recurring') {
      const pos = Data.todayPosition(id);
      nextNote = _recurNextNote(_maybeSpawnRecurrence(item, Data.localToday()));
      Data.logEvent(id, 'done', r.mins || null, { ...pos, ...extra }, r.secs || null);
      Data.archiveItemWithDate(id, Data.localToday());
    } else {
      Data.completeTask(id, { minutes: r.mins, seconds: r.secs, meta: extra });
    }
    _focusId = null; _focusStartEventId = null;
    const note = `✓ ${item.title}${r.mins ? ` · ${r.mins}m` : ''}${nextNote ? ' · ' + nextNote : ''}`;
    if (overlay) {
      _focusHandoff = { doneTitle: item.title, minutes: r.mins, next: nextNote };
    } else {
      _focusSurface = null;
      closeFocusPip();
    }
    _renderFocusRow();
    renderBoard();
    if (!overlay && (olView === 'today' || olView === 'everything')) _olFlash(olView, note, 3200);
  }

  // Overlay-only post-Done card: "✓ <title> · Nm" and Back to Today.
  function _renderFocusHandoff(fz, meta, controls, orbEl, glowEl) {
    if (_pipWin) closeFocusPip();
    fz.style.display = 'flex';
    requestAnimationFrame(() => fz.classList.add('active'));
    fz.classList.remove('break');
    fz.classList.add('handoff');
    if (orbEl)  orbEl.className  = 'orb work paused';
    if (glowEl) glowEl.className = 'orb-glow work paused';
    const h = _focusHandoff;
    meta.innerHTML = `
      <p class="fmeta-label">Done</p>
      <p class="fmeta-title">✓ ${esc(h.doneTitle)}${h.minutes ? ` · ${h.minutes}m` : ''}</p>${h.next ? `<p class="fmeta-sub">${esc(h.next)}</p>` : ''}`;
    controls.innerHTML = `
      <div class="orb-controls">
        <button class="oc-btn" data-sc="back" onclick="App.focusBackToToday()">Back to Today</button>
      </div>`;
  }

  function focusBackToToday() {
    _focusHandoff = null; _focusSurface = null;
    _renderFocusRow();
    renderBoard();
  }

  // ── Timer track ──
  // Superseded by the Focus Mode orb. Kept as a no-op so the ~9 existing call
  // sites (activate/tick/jump/boundary) don't need to change. Orb state is
  // rendered by _renderFocusRow(); segment progress lives in the orb itself.
  function _renderTimerTrack() {}

  // ── Timer logic ──
  function _startClock() {
    clearInterval(clockInterval);
    clockInterval = setInterval(_renderClock, 1000);
    _renderClock();
  }

  function _fmtClock(secs) {
    secs = Math.max(0, Math.floor(secs));
    const h = Math.floor(secs / 3600), m = Math.floor((secs % 3600) / 60), sec = secs % 60;
    const c = '<span class="fc-colon">:</span>';
    return h ? `${h}${c}${String(m).padStart(2,'0')}${c}${String(sec).padStart(2,'0')}`
             : `${String(m).padStart(2,'0')}${c}${String(sec).padStart(2,'0')}`;
  }
  function _renderClock() {
    // The readout exists on the overlay, in the PiP hover overlay (#pip-clock-time) and
    // on Today's "in focus" line (#ol-focus-clock). Write to whichever exist.
    // Flow counts up from the task's total time so far; otherwise remaining time in the segment.
    let html;
    if (timerTask && _flowMode) {
      html = _fmtClock(_flowSecsNow());
    } else if (timerTask && timerSecsRemaining >= 0) {
      html = _fmtClock(timerSecsRemaining);
    } else {
      const now = new Date();
      const m = String(now.getHours()).padStart(2,'0');
      const s = String(now.getMinutes()).padStart(2,'0');
      html = `${m}<span class="fc-colon">:</span>${s}`;
    }
    const el = document.getElementById('focus-clock-time');
    if (el) el.innerHTML = html;
    const pipEl = _pipWin && _pipWin.document.getElementById('pip-clock-time');
    if (pipEl) pipEl.innerHTML = html;
    const line = document.getElementById('ol-focus-clock');
    if (line) line.innerHTML = timerTask ? (timerAtBoundary ? 'break time' : html) : '';
    const ev = document.querySelector('.doing-elapsed-val');
    if (ev && timerTask) ev.textContent = `${_workMinsNow()}m`;
  }

  // Open Focus on a task (Today item 1's "start", ⌥S, ⌥⇧S). Any other task already in
  // Focus is ended as "Back to Today" first, keeping its minutes. The task already in
  // Focus just raises the pop-out (⌥⇧S also turns flow on). opts.flow = start in flow.
  // On Chromium this opens the PiP synchronously, inside the click/keydown gesture.
  function startTask(id, opts = {}) {
    const item = Data.findItem(id);
    if (!item || item.type === 'project') return;
    const pos = Data.todayPosition(id); // telemetry: where it sat on Today when started
    if (_focusId === id && timerTask && timerTask.id === id) {
      if (opts.flow && !_flowMode && !timerAtBoundary) toggleFlow();
      focusRaise();
      return;
    }
    _beginSession(id, !!opts.flow);
    _focusStartEventId = Data.logEvent(id, 'started', null, { ...pos, ...(_flowMode ? { flow: true } : {}) }).id;
    _openSurface(id);
  }

  // Start a live time block (entry bar "block"): Focus in flow, nothing logged until it
  // ends. Call inside the keydown, like startTask (the pop-out needs the gesture).
  function startBlock({ title, area }) {
    const id = 'blk' + Date.now();
    _beginSession(id, true);
    _block = { id, type: 'block', title, area: area || null };
    _focusStartEventId = null;
    _openSurface(id);
  }

  // End anything in Focus (as Back to Today) and set up a new session on `id`.
  function _beginSession(id, flow) {
    _focusHandoff = null;
    let note = null;
    if (_focusId) note = _endCurrentSession();
    else _endFocusSession(null); // clear any stray timer state
    if (note && (olView === 'today' || olView === 'everything')) _olFlash(olView, note, 3200);
    _focusId = id;
    _flowMode = flow; _flowUsed = flow;
    _priorSecs = _taskPriorSecs(id); // before this session's `started` event exists
  }
  function _openSurface(id) {
    const wantPip = _pipSupported && !_isMobile();
    _focusSurface = !wantPip ? 'overlay' : _pipWin ? 'pip' : 'pending';
    if (wantPip && !_pipWin) _openPip(); // must stay synchronous with the gesture
    activateTask(id);
  }

  function activateTask(id) {
    const item = _focusItem(id); if (!item) return;
    if (timerTask && timerTask.id === id) { timerAtBoundary = false; _startTimer(); _renderFocusRow(); _renderTimerTrack(); return; }
    clearInterval(timerInterval);
    _workSecs = 0; _workSince = 0;
    timerTask = { ...item };
    timerSegIdx = 0;
    timerSecsRemaining = TIMER_SEQ[0].m * 60;
    timerAtBoundary = false;
    timerRunning = true;
    _requestNotifPermission();
    _startTimer();
    _renderFocusRow(); _renderTimerTrack(); renderBoard();
  }

  // Flow on: the current work segment never ends (no boundary, chime, notification or
  // nudge), the clock counts up from the task's time so far, Skip hides. Off: start small — the first
  // 5-minute work segment of TIMER_SEQ. Running state only (not at a boundary).
  function toggleFlow() {
    if (!timerTask || timerAtBoundary || _isBlock()) return; // a block is always flow
    if (!_flowMode) {
      _flowMode = true;
      if (!_flowUsed && _focusStartEventId) Data.patchEventMeta(_focusStartEventId, { flow: true });
      _flowUsed = true;
      if (timerRunning) _syncCounters(); else _startTimer();
    } else {
      _flowMode = false;
      timerSegIdx = 0;
      timerSecsRemaining = TIMER_SEQ[0].m * 60;
      _startTimer();
    }
    _renderFocusRow();
  }

  function _playStartChime() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const play = () => {
        const gain = ctx.createGain();
        gain.connect(ctx.destination);
        gain.gain.setValueAtTime(0.25, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.9);
        [880, 1100].forEach((freq, i) => {
          const osc = ctx.createOscillator();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, ctx.currentTime + i * 0.13);
          osc.connect(gain);
          osc.start(ctx.currentTime + i * 0.13);
          osc.stop(ctx.currentTime + i * 0.13 + 0.6);
        });
      };
      if (ctx.state === 'suspended') { ctx.resume().then(play); } else { play(); }
    } catch(e) {}
  }

  // Descending two-tone chime — distinct from the ascending start chime so the user
  // can tell by sound alone whether a segment just started or just ended.
  function _playEndChime() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const play = () => {
        const gain = ctx.createGain();
        gain.connect(ctx.destination);
        gain.gain.setValueAtTime(0.22, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 1.1);
        [1100, 770].forEach((freq, i) => {
          const osc = ctx.createOscillator();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, ctx.currentTime + i * 0.18);
          osc.connect(gain);
          osc.start(ctx.currentTime + i * 0.18);
          osc.stop(ctx.currentTime + i * 0.18 + 0.75);
        });
      };
      if (ctx.state === 'suspended') { ctx.resume().then(play); } else { play(); }
    } catch(e) {}
  }

  // Alternates the orb between amber and blue while waiting at a boundary — reuses
  // the existing 1.6s background transition so the crossfade is smooth.
  function _startBoundaryFlash() {
    _stopBoundaryFlash();
    let flash = false;
    _boundaryFlashInterval = setInterval(() => {
      flash = !flash;
      const orbEl  = _focusDoc().getElementById('focus-orb');
      const glowEl = _focusDoc().getElementById('focus-orb-glow');
      if (!orbEl) { _stopBoundaryFlash(); return; }
      const a = flash ? 'break' : 'work';
      const b = flash ? 'work'  : 'break';
      orbEl.classList.replace(a, b);
      if (glowEl) glowEl.classList.replace(a, b);
    }, 2000); // 2s per colour — matches the 1.6s CSS crossfade with a beat of rest
  }

  function _stopBoundaryFlash() {
    if (_boundaryFlashInterval) { clearInterval(_boundaryFlashInterval); _boundaryFlashInterval = null; }
  }

  function _fireStartNotification() {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const isBreak = TIMER_SEQ[timerSegIdx].kind === 'break';
    const body = isBreak ? 'Break started — step away for a bit.' : 'Work session started — get after it.';
    try { new Notification('Grind & Flow', { body, icon: 'icon-192.png' }); } catch(e) {}
  }

  function _startTimer() {
    clearInterval(timerInterval);
    _stopBoundaryFlash(); // clear any amber↔blue flash from the previous boundary
    timerRunning = true;
    timerAtBoundary = false;
    _playStartChime();
    // Snapshot wall-clock so background throttling can't cause drift
    _timerStartedAt = Date.now();
    _timerStartSecs = timerSecsRemaining;
    timerInterval = setInterval(_timerTick, 1000);
    _syncCounters();
  }

  function _timerTick() {
    if (_flowMode) { _renderClock(); return; } // flow: the segment never ends
    // Derive remaining time from wall clock — immune to interval throttling in background tabs
    const wallElapsed = Math.floor((Date.now() - _timerStartedAt) / 1000);
    timerSecsRemaining = Math.max(0, _timerStartSecs - wallElapsed);
    if (timerSecsRemaining > 0) {
      _renderClock();
      _updateSegFill();
    } else {
      // Segment complete — stop and wait for user to start the next one
      clearInterval(timerInterval);
      timerRunning = false;
      timerAtBoundary = true;
      // Advance index to the next segment (loop back to 0 at the end)
      timerSegIdx = (timerSegIdx + 1) % TIMER_SEQ.length;
      timerSecsRemaining = TIMER_SEQ[timerSegIdx].m * 60;
      _syncCounters(); // work→break: the wait keeps counting as work (overrun)
      _fireSegmentNotification();
      _playEndChime();
      _renderTimerTrack(); _renderFocusRow();
      _startBoundaryFlash();
      _pipBoundaryNudge();
    }
  }

  // Boundary cue while floating: a brief attention grab (one raise + stronger pulse)
  // that then settles into the slow ring-pulse from _renderFocusRow — a nudge to move
  // on, not a sustained alarm. The user can ignore it and finish their thought.
  function _pipBoundaryNudge() {
    if (!_pipWin) return;
    const stage = _pipWin.document.getElementById('pip-stage');
    if (!stage) return;
    try { _pipWin.focus(); } catch (e) {}
    stage.classList.add('boundary-nudge');
    setTimeout(() => stage.classList.remove('boundary-nudge'), 2600);
  }

  function timerTogglePlay() {
    if (!timerTask) return;
    if (timerAtBoundary) { startNextSegment(); return; }
    if (timerRunning) {
      clearInterval(timerInterval);
      timerRunning = false;
      _syncCounters();
    } else { _startTimer(); }
    _renderFocusRow();
  }

  function startNextSegment() {
    if (!timerTask) return;
    timerAtBoundary = false;
    _startTimer();
    _renderFocusRow();
  }

  // Skip the current segment and start the next one immediately. At a work→break
  // boundary timerSegIdx already points at the break, so this skips the break.
  function skipSegment() {
    if (!timerTask || _flowMode) return;
    if (timerAtBoundary && TIMER_SEQ[timerSegIdx].kind !== 'break') return; // break→work: just Start
    timerSegIdx = (timerSegIdx + 1) % TIMER_SEQ.length;
    timerSecsRemaining = TIMER_SEQ[timerSegIdx].m * 60;
    timerAtBoundary = false;
    _startTimer();
    _renderFocusRow();
  }

  function _updateSegFill() {
    const fillEl = document.querySelector('.tseg.current .fill');
    if (!fillEl) return;
    const seg = TIMER_SEQ[timerSegIdx];
    fillEl.style.transform = `scaleX(${Math.max(0, 1 - timerSecsRemaining / (seg.m * 60))})`;
  }

  function _requestNotifPermission() {
    if (_notifPermissionAsked || !('Notification' in window)) return;
    _notifPermissionAsked = true;
    if (Notification.permission === 'default') Notification.requestPermission();
  }

  function _fireSegmentNotification() {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    // timerSegIdx has already advanced — if the next seg is a break, work just finished (calm);
    // if it's a work seg, the break just finished (pushy)
    const nextKind = TIMER_SEQ[timerSegIdx].kind;
    const isBreakNext = nextKind === 'break';
    const title = 'Grind & Flow';
    const body  = isBreakNext
      ? '✓ Focus block done. Take five — you earned it.'
      : "Break's over. Time to get back to it.";
    try {
      new Notification(title, { body, icon: 'icon-192.png' });
    } catch(e) {}
  }

  function _showDelConfirm(id) {
    document.getElementById('del-zone').innerHTML = `
      <div class="del-confirm">
        <span>Sure?</span>
        <button class="btn-danger-confirm" onclick="App._deleteItem('${id}')">Delete</button>
        <button class="btn-close" onclick="App._resetDelZone('${id}')">Cancel</button>
      </div>`;
  }
  function _resetDelZone(id) {
    document.getElementById('del-zone').innerHTML = `<button class="btn-danger" onclick="App._showDelConfirm('${id}')">Delete</button>`;
  }
  function _deleteItem(id) {
    Data.deleteItem(id); openItemId = null;
    document.getElementById('modal-root').innerHTML = ''; renderBoard();
  }

  // ── Recurring modal shared bits ──
  const _RECUR_DOW = ['MON','TUE','WED','THU','FRI','SAT','SUN'];

  // Past occurrences of a recurring series, shown in the dedicated Recurring modal.
  function _recurHistoryHtml(item) {
    if (!item.recurrenceSeriesId) return '';
    const past = (Data.get().archive || [])
      .filter(a => a.recurrenceSeriesId === item.recurrenceSeriesId && a.id !== item.id)
      .sort((a, b) => (b.archivedAt || '').localeCompare(a.archivedAt || ''));
    if (!past.length) return '';
    return `<div class="modal-section">
      <label class="modal-label">Past occurrences</label>
      <div class="recur-history">
        ${past.slice(0, 12).map(a => `<div class="recur-history-row">
          <span class="recur-history-date">${_fmtDate(a.archivedAt)}</span>
          ${a.timeSpent ? `<span class="recur-history-time">${a.timeSpent}m</span>` : ''}
        </div>`).join('')}
      </div>
    </div>`;
  }

  // ── Recurring task modal (edit; create path kept but unused — recurring tasks are
  // created from the entry bar with `every …`). Opened from the inline detail
  // popover's "edit recurrence…". Tags are retired; area is edited in the popover.
  let _recurModalType = 'rolling'; // 'rolling' | 'anchored' — current toggle state

  function openRecurringModal(id) {
    const item = id ? Data.findItem(id) : null;
    _recurModalType = item?.recurrence === 'anchored' ? 'anchored' : 'rolling';

    const n = item?.recurrenceIntervalN || 1;
    const unit = item?.recurrenceIntervalUnit || 'days';
    const due = item?.dueDate || '';
    const lead = item?.recurrenceLeadDays ?? 0;
    const leadRolling = item?.recurrenceLeadDays ?? 1;
    const days = item?.recurrenceWeekdays || [];
    const monthDay = item?.recurrenceMonthDay || '';
    const nth = item?.recurrenceNth || [];
    // Which weeks of the month (only with weekdays). A 5th can come in from the entry
    // bar ("every 5th mon"); it gets a chip only when set, so saving keeps it.
    const nthOpts = [1, 2, 3, 4, ...(nth.includes(5) ? [5] : []), -1];
    const ruleType = days.length ? 'weekly' : monthDay ? 'monthly' : '';

    // Alternating pair (rolling only) — the alternate side is a jsonb snapshot.
    const alt = item?.recurrenceAlternate || null;
    const altEnabled = !!alt;

    _showModal(`
      <div class="modal-title">${item ? 'Edit' : 'New'} Recurring Task</div>
      <div class="modal-section">
        <div class="fg"><label class="modal-label">Title</label>
          <input type="text" class="modal-input" id="rm-title" value="${esc(item?.title || '')}" placeholder="Name..." /></div>
        <div class="fg"><label class="modal-label">Type</label>
          <div class="type-toggle" id="rm-type-seg">
            <button type="button" class="type-opt${_recurModalType === 'rolling' ? ' active' : ''}" data-t="rolling" onclick="App._recurModalSetType('rolling')">Rolling</button>
            <button type="button" class="type-opt${_recurModalType === 'anchored' ? ' active' : ''}" data-t="anchored" onclick="App._recurModalSetType('anchored')">Date-anchored</button>
          </div>
        </div>
        <div id="rm-rolling" style="display:${_recurModalType === 'rolling' ? 'block' : 'none'}">
          <div class="fg">
            <span class="recur-inline-label">every</span>
            <input type="number" class="modal-input recur-num" id="rm-n" min="1" value="${n}" />
            <select class="modal-input recur-unit" id="rm-unit">
              <option value="days"${unit === 'days' ? ' selected' : ''}>days</option>
              <option value="weeks"${unit === 'weeks' ? ' selected' : ''}>weeks</option>
              <option value="months"${unit === 'months' ? ' selected' : ''}>months</option>
            </select>
            <span class="recur-inline-label">after completing</span>
          </div>
          <div class="fg"><label class="modal-label">Flag as due-soon</label>
            <input type="number" class="modal-input recur-num" id="rm-lead-rolling" min="0" value="${leadRolling}" />
            <span class="recur-inline-label">days before the expected date</span>
          </div>
          <label class="rm-alt-toggle">
            <input type="checkbox" id="rm-alt-enabled" ${altEnabled ? 'checked' : ''} onchange="App._recurModalToggleAlt(this)" />
            Alternate with a second task
          </label>
          <div id="rm-alt-block" style="display:${altEnabled ? 'block' : 'none'}">
            <div class="fg"><label class="modal-label">Alternate title</label>
              <input type="text" class="modal-input" id="rm-alt-title" value="${esc(alt?.title || '')}" placeholder="Name..." /></div>
            <div class="fg"><label class="modal-label">Alternate notes</label>
              <textarea class="modal-input" id="rm-alt-notes">${esc(alt?.notes || '')}</textarea></div>
          </div>
        </div>
        <div id="rm-anchored" style="display:${_recurModalType === 'anchored' ? 'block' : 'none'}">
          <div class="field-row">
            <div class="fg"><label class="modal-label">Due date</label>
              <input type="date" class="modal-input" id="rm-due" value="${due}" /></div>
            <div class="fg"><label class="modal-label">Lead days</label>
              <input type="number" class="modal-input" id="rm-lead" min="0" value="${lead}" /></div>
          </div>
          <div class="rm-rule-toggle" onclick="App._recurModalToggleRule()">
            <span id="rm-rule-caret">${ruleType ? '▾' : '▸'}</span> Default repeat rule <span class="modal-label-hint">suggestion only, not enforced</span>
          </div>
          <div id="rm-rule-block" style="display:${ruleType ? 'block' : 'none'}">
            <select class="modal-input" id="rm-rule-type" onchange="App._recurModalRuleTypeChange(this)">
              <option value=""${ruleType === '' ? ' selected' : ''}>None</option>
              <option value="weekly"${ruleType === 'weekly' ? ' selected' : ''}>Weekly</option>
              <option value="monthly"${ruleType === 'monthly' ? ' selected' : ''}>Monthly</option>
            </select>
            <div id="rm-rule-weekly" class="recur-sub" style="display:${ruleType === 'weekly' ? 'flex' : 'none'}">
              ${_RECUR_DOW.map((d, i) => `<button type="button" class="recur-day-btn${days.includes(i) ? ' active' : ''}" data-d="${i}" onclick="this.classList.toggle('active');App._recurModalDaysChanged()">${d[0]}</button>`).join('')}
            </div>
            <div id="rm-rule-nth" class="recur-sub rm-nth" style="display:${ruleType === 'weekly' && days.length ? 'flex' : 'none'}">
              ${nthOpts.map(k => `<button type="button" class="recur-day-btn rm-nth-btn${nth.includes(k) ? ' active' : ''}" data-n="${k}" onclick="this.classList.toggle('active')">${k < 0 ? 'last' : k + ['th','st','nd','rd','th','th'][k]}</button>`).join('')}
              <span class="recur-inline-label">none = every week</span>
            </div>
            <div id="rm-rule-monthly" class="recur-sub" style="display:${ruleType === 'monthly' ? 'flex' : 'none'}">
              <span class="recur-inline-label">on day</span>
              <input type="number" class="modal-input recur-num" id="rm-rule-monthday" min="1" max="31" value="${monthDay || 1}" />
              <span class="recur-inline-label">of the month</span>
            </div>
          </div>
        </div>
        <div class="fg"><label class="modal-label">Notes</label>
          <textarea class="modal-input" id="rm-notes">${esc(item?.notes || '')}</textarea></div>
      </div>
      ${item ? _recurHistoryHtml(item) : ''}
      <div class="modal-footer">
        <div id="del-zone">${item ? `<button class="btn-danger" onclick="App._showDelConfirm('${id}')">Delete</button>` : ''}</div>
        <div class="modal-footer-right">
          <button class="btn-close" onclick="App._closeRecurModal()">Cancel</button>
          ${item ? `<button class="btn-close" onclick="App.openRecurLogDate('${id}')">Mark complete…</button>` : ''}
          <button class="btn-save" onclick="App._saveRecurModal('${id || ''}')">${item ? 'Save' : 'Add'}</button>
        </div>
      </div>`, null);
    setTimeout(() => document.getElementById('rm-title')?.focus(), 50);
  }

  function _recurModalSetType(t) {
    _recurModalType = t;
    document.querySelectorAll('#rm-type-seg .type-opt').forEach(b => b.classList.toggle('active', b.dataset.t === t));
    document.getElementById('rm-rolling').style.display = t === 'rolling' ? 'block' : 'none';
    document.getElementById('rm-anchored').style.display = t === 'anchored' ? 'block' : 'none';
  }

  function _recurModalToggleAlt(cb) {
    const block = document.getElementById('rm-alt-block');
    if (block) block.style.display = cb.checked ? 'block' : 'none';
  }

  function _recurModalToggleRule() {
    const block = document.getElementById('rm-rule-block');
    const caret = document.getElementById('rm-rule-caret');
    const open = block.style.display !== 'none';
    block.style.display = open ? 'none' : 'block';
    if (caret) caret.textContent = open ? '▸' : '▾';
  }

  function _recurModalRuleTypeChange(sel) {
    const type = sel.value;
    document.getElementById('rm-rule-weekly').style.display = type === 'weekly' ? 'flex' : 'none';
    document.getElementById('rm-rule-monthly').style.display = type === 'monthly' ? 'flex' : 'none';
    _recurModalDaysChanged();
  }

  // The 1st/2nd/3rd/4th/last chip row only shows once a weekday is picked.
  function _recurModalDaysChanged() {
    const row = document.getElementById('rm-rule-nth'); if (!row) return;
    const weekly = document.getElementById('rm-rule-type')?.value === 'weekly';
    const anyDay = !!document.querySelector('#rm-rule-weekly .recur-day-btn.active');
    row.style.display = weekly && anyDay ? 'flex' : 'none';
  }

  function _closeRecurModal() {
    openItemId = null;
    document.getElementById('modal-root').innerHTML = '';
    renderBoard();
  }

  function _saveRecurModal(id) {
    const title = document.getElementById('rm-title')?.value.trim(); if (!title) return;
    const notes = document.getElementById('rm-notes')?.value || '';
    const isAnchored = _recurModalType === 'anchored';
    let fields;
    if (isAnchored) {
      const due  = document.getElementById('rm-due')?.value || '';
      const lead = Math.max(0, +(document.getElementById('rm-lead')?.value || 0));
      const ruleType = document.getElementById('rm-rule-type')?.value || '';
      const ruleDays = ruleType === 'weekly'
        ? [...document.querySelectorAll('#rm-rule-weekly .recur-day-btn.active')].map(b => +b.dataset.d) : null;
      const ruleNth = ruleDays && ruleDays.length
        ? [...document.querySelectorAll('#rm-rule-nth .rm-nth-btn.active')].map(b => +b.dataset.n) : [];
      const ruleMonthDay = ruleType === 'monthly'
        ? Math.min(31, Math.max(1, +(document.getElementById('rm-rule-monthday')?.value || 1))) : null;
      fields = {
        recurrence: 'anchored', dueDate: due, scheduledDate: '', recurrenceLeadDays: lead,
        recurrenceWeekdays: ruleDays, recurrenceMonthDay: ruleMonthDay,
        recurrenceNth: ruleNth.length ? ruleNth.sort((a, b) => (a < 0 ? 9 : a) - (b < 0 ? 9 : b)) : null,
        recurrenceIntervalN: null, recurrenceIntervalUnit: null,
        recurrenceAlternate: null, // alternating pairs are rolling-only
      };
    } else {
      const n = Math.max(1, +(document.getElementById('rm-n')?.value || 1));
      const unit = document.getElementById('rm-unit')?.value || 'days';
      const leadRolling = Math.max(0, +(document.getElementById('rm-lead-rolling')?.value ?? 1) || 0);
      // Alternate side is a jsonb snapshot, not a live task — saving updates only this
      // stored side; the primary title/tags/notes above are read and applied separately
      // (as the live task's own fields), untouched by whatever's in the alternate form.
      const altEnabled = document.getElementById('rm-alt-enabled')?.checked;
      let recurrenceAlternate = null;
      if (altEnabled) {
        const altTitle = document.getElementById('rm-alt-title')?.value.trim();
        if (altTitle) {
          recurrenceAlternate = {
            title: altTitle,
            notes: document.getElementById('rm-alt-notes')?.value || '',
            tags: [],
          };
        }
      }
      fields = {
        recurrence: 'rolling', dueDate: '', recurrenceLeadDays: leadRolling,
        recurrenceIntervalN: n, recurrenceIntervalUnit: unit,
        recurrenceWeekdays: null, recurrenceMonthDay: null, recurrenceNth: null,
        recurrenceAlternate,
      };
    }

    if (id) {
      const item = Data.findItem(id); if (!item) return;
      item.title = title; item.notes = notes;
      Object.assign(item, fields);
      if (!item.recurrenceSeriesId) item.recurrenceSeriesId = item.id;
      Data.upsertTask(item);
    } else {
      const newId = 't' + Date.now();
      Data.upsertTask({
        id: newId, type: 'standalone', title, status: 'recurring', tags: [], parentProject: null,
        notes, dateAdded: _today(), backlogEnteredAt: '', laterCount: 0, blocked: false,
        scheduledTime: '', recurrenceSeriesId: newId, ...fields,
      });
    }
    openItemId = null;
    document.getElementById('modal-root').innerHTML = '';
    renderBoard();
  }

  // ═══ Phone (≤640px) — Today + gestures + Plan sheet (2026-12-07) ═══
  // Numbered Today (same order as desktop, quiet line after 10, no start). Gestures on a
  // row: swipe right = done, swipe left = not today (both with a 4s undo), long-press
  // ~300ms then drag = reorder (Data.reorderToday, like desktop). A "Plan · N offered"
  // handle opens a slide-up sheet with the same list as desktop's Offered (_olOffered);
  // + adds to the end of Today through the desktop olPull path (same telemetry).
  // Capture = a floating + (bottom-right) → an entry sheet above the keyboard (2026-12-07,
  // replaced the one-line capture bar). See .claude/rules/mobile.md.
  let _phGest = null;          // the row gesture in progress (see _phTouchStart)
  let _phUndo = null;          // toast timer
  let _phSheetOpen = false;    // Plan sheet
  let _phOfferAll = false;     // "+ n more" in the sheet
  let _phSheetDrag = null;     // sheet / handle drag in progress
  const PH_LONG_MS = 300, PH_SLOP = 8, PH_COMMIT = 0.35;
  const _phReduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function _renderPhone() {
    const root = document.getElementById('mobile-app');
    if (!root) return;
    if (!root.querySelector('.ph-fab')) {
      root.innerHTML = `
        <header class="ph-head">
          <nav class="ph-nav" aria-label="Views">
            <button type="button" class="ph-nav-b" data-v="today" onclick="App._phGo('today')">Today</button>
            <span class="ph-nav-dot" aria-hidden="true">·</span>
            <button type="button" class="ph-nav-b" data-v="log" onclick="App._phGo('log')">Log</button>
          </nav>
          <button class="ph-signout" onclick="Auth.handleLogout()" aria-label="Sign out">sign out</button>
        </header>
        <div class="ph-sub"><span class="ph-date"></span></div>
        <div class="ph-scroll" id="ph-scroll"></div>
        <div class="ph-dock">
          <button type="button" class="ph-handle" id="ph-handle" aria-controls="ph-sheet" aria-expanded="false"
            onclick="App._phSheetToggle()" ontouchstart="App._phSheetTouchStart(event,'handle')" ontouchmove="App._phSheetTouchMove(event)" ontouchend="App._phSheetTouchEnd(event)">
            <span class="ph-grabber" aria-hidden="true"></span><span class="ph-handle-label"></span>
          </button>
        </div>
        <div class="ph-scrim" id="ph-scrim" onclick="App._phSheetToggle(false)"></div>
        <section class="ph-sheet" id="ph-sheet" role="dialog" aria-label="Plan — offered for today" aria-hidden="true" inert>
          <button type="button" class="ph-sheet-grab" onclick="App._phSheetToggle(false)"
            ontouchstart="App._phSheetTouchStart(event,'sheet')" ontouchmove="App._phSheetTouchMove(event)" ontouchend="App._phSheetTouchEnd(event)">
            <span class="ph-grabber" aria-hidden="true"></span>
            <span class="ph-sheet-title">Plan</span><span class="ph-sheet-sub" id="ph-sheet-sub"></span>
          </button>
          <div class="ph-sheet-body" id="ph-sheet-body"></div>
        </section>
        <button type="button" class="ph-fab" id="ph-fab" aria-label="Add a task" onclick="App._phCapOpen()"><span aria-hidden="true">+</span></button>
        <div class="ph-cap-scrim" id="ph-cap-scrim" onclick="App._phCapClose()"></div>
        <section class="ph-cap" id="ph-cap" role="dialog" aria-label="Add a task" aria-hidden="true" inert>
          <div class="ph-cap-grab" aria-hidden="true" ontouchstart="App._phCapTouchStart(event)" ontouchmove="App._phCapTouchMove(event)" ontouchend="App._phCapTouchEnd(event)"><span class="ph-grabber"></span></div>
          <form class="ph-cap-form" onsubmit="event.preventDefault();App._phCapSave()">
            <div class="ph-cap-line">
              <label class="ol-sr" for="ph-cap-title">Task title</label>
              <input id="ph-cap-title" class="ph-cap-input" placeholder="add a task…" autocomplete="off" autocapitalize="sentences" enterkeyhint="enter" />
              <button type="submit" class="ph-cap-save" onmousedown="event.preventDefault()">save</button>
            </div>
            <div class="ph-cap-time" id="ph-cap-time" hidden>
              <label class="ol-sr" for="ph-cap-secs">Time spent</label>
              <input id="ph-cap-secs" class="ph-cap-secs" placeholder="time · 45m, 1h (optional)" autocomplete="off" enterkeyhint="enter" />
            </div>
            <div class="ph-cap-chips" id="ph-cap-chips"></div>
          </form>
          <input type="date" id="ph-cap-date" class="ph-date-pick" tabindex="-1" aria-hidden="true" onchange="App._phCapPickDate(this.value)" />
        </section>`;
    }
    root.classList.toggle('ph-v-log', _phView === 'log');
    root.querySelectorAll('.ph-nav-b').forEach(b => {
      const on = b.dataset.v === _phView;
      b.classList.toggle('on', on);
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    if (_phView === 'log') { _phRenderLog(root); return; }
    root.querySelector('.ph-date').textContent = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
    _phCapChips();
    const today = Data.todayList();
    const row = (t, i) => `
      ${i === 10 ? '<li class="ph-ten" aria-hidden="true"></li>' : ''}
      <li class="ph-row${i >= 10 ? ' past-ten' : ''}" data-id="${t.id}" oncontextmenu="return false"
        ontouchstart="App._phTouchStart(event,'${t.id}')" ontouchmove="App._phTouchMove(event)" ontouchend="App._phTouchEnd(event)" ontouchcancel="App._phTouchEnd(event,true)">
        <div class="ph-under" aria-hidden="true"><span class="ph-u-done">✓ done</span><span class="ph-u-back">not today →</span></div>
        <div class="ph-fg">
          <span class="ph-num">${i + 1}</span>
          <div class="ph-body"><div class="ph-title">${esc(t.title)}</div>${_olMeta(t) ? `<div class="ph-meta">${esc(_olMeta(t))}</div>` : ''}</div>
          <button class="ph-done" onclick="App._phDone('${t.id}')" aria-label="Done: ${esc(t.title)}"></button>
        </div>
      </li>`;
    document.getElementById('ph-scroll').innerHTML = today.length
      ? `<ol class="ph-list" id="ph-list">${today.map(row).join('')}</ol>`
      : `<p class="ph-empty">Nothing on Today yet. Open Plan below to pick.</p>`;
    _phRenderSheet();
  }

  // ── Phone views (2026-12-07): text nav at the top — Today · Log. Everything isn't on the
  // phone yet, so it's left out rather than shown as "coming soon". Plan handle, + and the
  // sheets belong to Today only (hidden on the Log by .ph-v-log).
  let _phView = 'today';         // 'today' | 'log'
  function _phGo(v) {
    if (v === _phView) return;
    if (_phSheetOpen) _phSheetToggle(false);
    if (_capOpen) _phCapClose();
    if (v === 'log') _logWeek = 0;   // the Log always opens on this week
    _phView = v;
    _renderPhone();
    const sc = document.getElementById('ph-scroll'); if (sc) sc.scrollTop = 0;
  }
  function _phLogWeek(d) { _logWeek = Math.min(0, _logWeek + d); _renderPhone(); }
  // Read-only Log: week ‹ › · big total + areas line (same as desktop) · finished rows by day, newest first.
  function _phRenderLog(root) {
    const L = _logData(_logWeek);
    root.querySelector('.ph-date').textContent = '';
    const days = [...L.days].reverse().filter(d => L.byDay[d].length).map(d => {
      const rows = L.byDay[d].sort((a, b) => b.m - a.m);
      const tot = rows.reduce((n, r) => n + r.m, 0);
      const name = new Date(d + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
      return `<section class="ph-lg-day">
        <div class="ph-lg-dh"><span>${name}</span><span>${r0(tot)}</span></div>
        ${rows.map(r => `<div class="ph-lg-row${r.block ? ' lg-block' : ''}" data-id="${r.id}">
          <div class="ph-lg-t">${esc(r.title)}${_logRowNote(r)}</div>
          <div class="ph-lg-meta"><span>${esc(r.area || '')}</span><span>${r.m ? _logFmtMin(r.m) : ''}</span></div>
        </div>`).join('')}
      </section>`;
    }).join('');
    function r0(x) { return x ? _logFmtMin(x) : ''; }
    document.getElementById('ph-scroll').innerHTML = `
      <div class="ph-lg-week">
        <button type="button" class="ph-lg-nav" onclick="App._phLogWeek(-1)" aria-label="Previous week">‹</button>
        <span class="ph-lg-lbl">week of ${L.mon.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span>
        <button type="button" class="ph-lg-nav" onclick="App._phLogWeek(1)" aria-label="Next week" ${_logWeek >= 0 ? 'disabled' : ''}>›</button>
      </div>
      ${_logTopHtml(L)}
      ${days || '<p class="ph-empty">Nothing logged this week.</p>'}`;
  }

  // ── Plan sheet ──
  function _phRenderSheet() {
    const { pinned, ranked } = _olOffered();
    const n = pinned.length + ranked.length;
    const lab = document.querySelector('.ph-handle-label');
    if (lab) lab.textContent = `Plan · ${n} offered`;
    const sub = document.getElementById('ph-sheet-sub');
    if (sub) sub.textContent = `${n} offered · ${Data.todayList().length} on Today`;
    const body = document.getElementById('ph-sheet-body');
    if (!body || !_phSheetOpen) return; // rows (and `offered` telemetry) only while it's open
    const shown = _phOfferAll ? ranked : ranked.slice(0, Math.max(0, OFFER_LIMIT - pinned.length));
    const more = ranked.length - shown.length;
    _olLogOffered([...pinned, ...shown]);
    const row = (o) => {
      const t = o.item;
      const why = [t.area, t.effort === 'S' ? 'quick' : '', o.why].filter(Boolean).join(' · ');
      return `<div class="ph-off-row" data-id="${t.id}">
        <button type="button" class="ph-add" onclick="App._phPull('${t.id}')" aria-label="Add to Today: ${esc(t.title)}">+</button>
        <div class="ph-off-body"><div class="ph-off-title">${esc(t.title)}</div><div class="ph-off-why${o.hot ? ' hot' : ''}">${esc(why)}</div></div>
        ${o.pinned ? `<button type="button" class="ph-off-check" onclick="App._phDone('${t.id}')" aria-label="Done: ${esc(t.title)}">✓</button>` : ''}
      </div>`;
    };
    body.innerHTML = n
      ? [...pinned, ...shown].map(row).join('')
        + (more > 0 ? `<button type="button" class="ph-more" onclick="App._phOfferMore(true)">+ ${more} more</button>` : '')
        + (_phOfferAll && ranked.length > OFFER_LIMIT ? `<button type="button" class="ph-more" onclick="App._phOfferMore(false)">show fewer</button>` : '')
      : `<p class="ph-empty">Nothing waiting. Anything you capture lands here.</p>`;
  }
  function _phOfferMore(v) { _phOfferAll = v; _phRenderSheet(); }

  function _phSheetToggle(open) {
    if (_phSheetDrag && _phSheetDrag.moved) return; // the drag already decided (click after touchend)
    _phSheetOpen = open === undefined ? !_phSheetOpen : !!open;
    if (!_phSheetOpen) _phOfferAll = false;
    const sheet = document.getElementById('ph-sheet');
    const root = document.getElementById('mobile-app');
    if (!sheet || !root) return;
    sheet.style.transform = '';
    root.classList.toggle('sheet-open', _phSheetOpen);
    sheet.setAttribute('aria-hidden', String(!_phSheetOpen));
    sheet.inert = !_phSheetOpen;
    document.getElementById('ph-handle').setAttribute('aria-expanded', String(_phSheetOpen));
    if (_phSheetOpen) document.getElementById('ph-sheet-body').scrollTop = 0;
    _phRenderSheet();
  }

  // + in the sheet → end of Today (pullToToday appends), same meta/telemetry as desktop's
  // olPull (rank read at tap time). The sheet stays open.
  function _phPull(id) {
    const meta = _olPullMeta(id, 'offered');
    const el = document.querySelector(`.ph-off-row[data-id="${id}"]`);
    const go = () => { Data.pullToToday(id, meta); renderBoard(); };
    if (el && !_phReduced()) { el.classList.add('leaving'); setTimeout(go, 180); } else go();
  }

  // Drag the handle up to open, the sheet's top bar down to close. A plain tap falls
  // through to the button's onclick (toggle).
  function _phSheetTouchStart(e, from) {
    const t = e.touches[0];
    _phSheetDrag = { from, y: t.clientY, dy: 0, moved: false };
  }
  function _phSheetTouchMove(e) {
    const d = _phSheetDrag; if (!d) return;
    d.dy = e.touches[0].clientY - d.y;
    if (!d.moved && Math.abs(d.dy) < PH_SLOP) return;
    d.moved = true;
    e.preventDefault();
    if (d.from === 'sheet') document.getElementById('ph-sheet').style.transform = `translateY(${Math.max(0, d.dy)}px)`;
  }
  function _phSheetTouchEnd(e) {
    const d = _phSheetDrag; if (!d) return;
    if (d.moved) {
      e.preventDefault(); // no click after a drag
      const sheet = document.getElementById('ph-sheet');
      _phSheetDrag = null;
      if (d.from === 'handle' && d.dy < -30) _phSheetToggle(true);
      else if (d.from === 'sheet' && d.dy > Math.min(140, sheet.offsetHeight * 0.2)) _phSheetToggle(false);
      else sheet.style.transform = '';
      return;
    }
    _phSheetDrag = null;
  }

  // ── Capture: floating + → entry sheet (2026-12-07) ──
  // Plain title (no parsing — only normalizeCase, like every new title) + tap chips that set
  // the fields directly. Saves through the same Data calls as the desktop entry bar:
  //   task → Data.addTask (asap/soonish = urgency · in 3d / in 1w / a picked date = dueDate ·
  //          idea · quick = effort 'S' · + Today = toToday, appended like Shift+Enter)
  //   done → Data.logEntry({kind:'done', seconds}) — the desktop "done 1h" path (+ meta.source 'phone';
  //          archive has no source column).
  // idea wins over + Today / quick; done ignores priority/date/+ Today/quick (as on desktop).
  // The sheet keeps the title focused between saves; it sits on top of the keyboard by
  // tracking visualViewport while open.
  const _CAP_WHEN = [['asap', 'asap'], ['soonish', 'soonish'], ['3d', 'in 3d'], ['1w', 'in 1w'], ['date', 'pick date'], ['idea', 'idea']];
  const _capEmpty = () => ({ area: null, when: null, dueDate: '', quick: false, today: false, done: false });
  let _cap = _capEmpty();
  let _capOpen = false;
  let _capDrag = null;

  function _capDis(k) {
    if (_cap.done) return k !== 'area' && k !== 'done';
    if (_cap.when === 'idea') return k === 'today' || k === 'quick';
    return false;
  }
  function _phCapChips() {
    const el = document.getElementById('ph-cap-chips'); if (!el) return;
    // mousedown is prevented so a tap never moves focus off the title (keeps the keyboard up)
    const c = (label, on, kind, val) => {
      const dis = _capDis(kind);
      return `<button type="button" class="ph-cc${on ? ' on' : ''}${dis ? ' dis' : ''}" aria-pressed="${on}"${dis ? ' aria-disabled="true"' : ''}
        onmousedown="event.preventDefault()" onclick="App._phCapChip('${kind}','${val}')"><span>${esc(label)}</span></button>`;
    };
    const dateLab = _cap.when === 'date' && _cap.dueDate ? 'by ' + _fmtDate(_cap.dueDate) : 'pick date';
    el.innerHTML =
      `<div class="ph-cc-row" role="group" aria-label="Area">${Data.AREAS.map(a => c(a, _cap.area === a, 'area', a)).join('')}</div>` +
      `<div class="ph-cc-row" role="group" aria-label="Priority or date">${_CAP_WHEN.map(([v, l]) => c(v === 'date' ? dateLab : l, _cap.when === v, 'when', v)).join('')}</div>` +
      `<div class="ph-cc-row" role="group" aria-label="Options">${c('+ Today', _cap.today, 'today', '')}${c('quick', _cap.quick, 'quick', '')}${c('done', _cap.done, 'done', '')}</div>`;
    const time = document.getElementById('ph-cap-time');
    if (time) time.hidden = !_cap.done;
  }
  function _phCapChip(kind, val) {
    if (_capDis(kind)) return;
    if (kind === 'area') _cap.area = _cap.area === val ? null : val;
    else if (kind === 'when') {
      if (val === 'date' && _cap.when !== 'date') {
        const pick = document.getElementById('ph-cap-date');
        pick.value = _cap.dueDate || '';
        try { pick.showPicker(); } catch (e) { pick.focus(); pick.click(); }
        return; // set on change
      }
      _cap.when = _cap.when === val ? null : val;
      _cap.dueDate = _cap.when === '3d' || _cap.when === '1w' ? GFParse.parseWhen('in ' + _cap.when, Data.localToday()).dueDate : '';
      if (_cap.when === 'idea') { _cap.today = false; _cap.quick = false; }
    }
    else if (kind === 'today') _cap.today = !_cap.today;
    else if (kind === 'quick') _cap.quick = !_cap.quick;
    else if (kind === 'done') {
      _cap.done = !_cap.done;
      if (_cap.done) { _cap.when = null; _cap.dueDate = ''; _cap.today = false; _cap.quick = false; }
      else document.getElementById('ph-cap-secs').value = '';
    }
    _phCapChips();
  }
  function _phCapPickDate(v) {
    if (v) { _cap.when = 'date'; _cap.dueDate = v; }
    _phCapChips();
    document.getElementById('ph-cap-title')?.focus();
  }

  function _phCapOpen() {
    const sheet = document.getElementById('ph-cap'), root = document.getElementById('mobile-app');
    if (!sheet || !root) return;
    _capOpen = true;
    sheet.inert = false; sheet.setAttribute('aria-hidden', 'false'); sheet.style.transform = '';
    root.classList.add('cap-open');
    _phCapChips();
    _phCapPlace();
    // Synchronous with the tap: iOS only raises the keyboard for a focus() inside the gesture.
    document.getElementById('ph-cap-title').focus({ preventScroll: true });
    const vv = window.visualViewport;
    if (vv) { vv.addEventListener('resize', _phCapPlace); vv.addEventListener('scroll', _phCapPlace); }
  }
  function _phCapClose() {
    const sheet = document.getElementById('ph-cap'), root = document.getElementById('mobile-app');
    if (!sheet || !root || !_capOpen) return;
    _capOpen = false;
    document.activeElement?.blur?.();
    root.classList.remove('cap-open');
    sheet.style.transform = ''; sheet.style.bottom = '';
    sheet.setAttribute('aria-hidden', 'true'); sheet.inert = true;
    const vv = window.visualViewport;
    if (vv) { vv.removeEventListener('resize', _phCapPlace); vv.removeEventListener('scroll', _phCapPlace); }
  }
  // Keep the sheet's bottom edge on the top of the keyboard: position:fixed is laid out
  // against the layout viewport, the keyboard only shrinks/scrolls the visual one.
  function _phCapPlace() {
    const sheet = document.getElementById('ph-cap'); if (!sheet || !_capOpen) return;
    const vv = window.visualViewport;
    const kb = vv ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0;
    sheet.style.bottom = kb + 'px';
    sheet.classList.toggle('kb-up', kb > 40);
    const toast = document.querySelector('.ph-toast');
    if (toast) _phToastPlace(toast);
  }

  function _phCapSave() {
    const inp = document.getElementById('ph-cap-title');
    const raw = (inp.value || '').trim();
    if (!raw) { inp.focus(); return; }
    const title = GFParse.normalizeCase(raw);
    const c = _cap;
    let msg;
    if (c.done) {
      const tIn = document.getElementById('ph-cap-secs');
      const tRaw = tIn.value.trim();
      const secs = tRaw ? GFParse.parseDuration(tRaw) : 0;
      if (secs == null) { _phToast('Time: try 45m, 1h or 1h30'); tIn.focus(); return; }
      Data.logEntry({ kind: 'done', title, area: c.area, seconds: secs, meta: { logged: true, source: 'phone' } });
      msg = ['Logged done', c.area, secs ? GFParse.fmtDuration(secs) : ''];
      tIn.value = '';
    } else {
      const isIdea = c.when === 'idea';
      const urgency = c.when === 'asap' || c.when === 'soonish' ? c.when : null;
      Data.addTask({
        title, isIdea, area: c.area, source: 'phone', urgency,
        dueDate: isIdea ? '' : c.dueDate, toToday: c.today && !isIdea,
        effort: c.quick && !isIdea ? 'S' : null,
      });
      msg = [isIdea ? 'Idea saved' : 'Added', c.area, urgency || (c.dueDate ? 'by ' + _fmtDate(c.dueDate) : ''),
        c.quick && !isIdea ? 'quick' : '', c.today && !isIdea ? 'Today' : ''];
    }
    inp.value = '';
    _cap = _capEmpty();
    _renderPhone(); // list + Plan count + chips
    _phToast(msg.filter(Boolean).join(' · '));
    inp.focus({ preventScroll: true });
  }

  // Swipe the sheet's top bar down to close.
  function _phCapTouchStart(e) { _capDrag = { y: e.touches[0].clientY, dy: 0 }; }
  function _phCapTouchMove(e) {
    if (!_capDrag) return;
    _capDrag.dy = Math.max(0, e.touches[0].clientY - _capDrag.y);
    e.preventDefault();
    document.getElementById('ph-cap').style.transform = `translateY(${_capDrag.dy}px)`;
  }
  function _phCapTouchEnd() {
    const d = _capDrag; _capDrag = null; if (!d) return;
    if (d.dy > 50) _phCapClose();
    else document.getElementById('ph-cap').style.transform = '';
  }

  // ── Done / not today, both undoable ──
  function _phLeave(id, dir, go) {
    const li = document.querySelector(`.ph-row[data-id="${id}"], .ph-off-row[data-id="${id}"]`);
    if (li && !_phReduced()) { li.classList.add('leaving', dir); setTimeout(go, 180); } else go();
  }
  // Same as desktop's ✓: recurring → _completeRecurring (spawns the next occurrence);
  // else Data.completeTask. Undo puts the snapshot back (and removes the spawned
  // occurrence); the logged `done` event stays, like before.
  function _phDone(id) {
    const t = Data.findItem(id); if (!t) return;
    const snap = JSON.parse(JSON.stringify(t));
    _phLeave(id, 'right', () => {
      if (t.status === 'recurring') {
        const next = _completeRecurring(id, Data.localToday());
        const n = _recurNextNote(next);
        _phToast(n ? 'Done · ' + n : 'Done', () => {
          if (next) Data.deleteItem(next.id);
          Data.deleteFromArchive(id); Data.upsertTask(snap); renderBoard();
        });
        return;
      }
      Data.completeTask(id);
      renderBoard();
      _phToast('Done', () => { Data.deleteFromArchive(id); Data.upsertTask(snap); renderBoard(); });
    });
  }
  // Same as desktop's "not today →" (Data.sendBack). Undo restores the Today slot.
  function _phSendBack(id) {
    const t = Data.findItem(id); if (!t) return;
    const was = { todayDate: t.todayDate, todayOrder: t.todayOrder };
    _phLeave(id, 'left', () => {
      Data.sendBack(id);
      renderBoard();
      _phToast('Not today', () => {
        const x = Data.findItem(id); if (!x) return;
        x.todayDate = was.todayDate; x.todayOrder = was.todayOrder;
        Data.upsertTask(x); renderBoard();
      });
    });
  }

  function _phToast(msg, undo) {
    document.querySelector('.ph-toast')?.remove();
    clearTimeout(_phUndo);
    const el = document.createElement('div');
    el.className = 'ph-toast'; el.setAttribute('role', 'status');
    el.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button type="button">Undo</button>' : ''}`;
    if (undo) el.querySelector('button').onclick = () => { el.remove(); clearTimeout(_phUndo); undo(); };
    document.body.appendChild(el);
    _phToastPlace(el);
    _phUndo = setTimeout(() => el.remove(), undo ? 4000 : 2000);
  }
  // While the entry sheet is open the toast sits just above it (and so above the keyboard).
  function _phToastPlace(el) {
    const sheet = document.getElementById('ph-cap');
    el.style.bottom = _capOpen && sheet ? (window.innerHeight - sheet.getBoundingClientRect().top + 8) + 'px' : '';
  }

  // ── Row gestures ──
  // touchstart arms a PH_LONG_MS timer. Moving > PH_SLOP first decides: mostly vertical →
  // hand back to native scrolling (gesture dropped), mostly horizontal → swipe. If the
  // finger stays put until the timer fires → reorder mode (horizontal ignored, no scroll).
  // Once decided, a gesture never turns into the other one.
  function _phTouchStart(e, id) {
    if (e.touches.length > 1 || _phGest) { _phGestReset(); return; }
    const t = e.touches[0];
    const li = e.currentTarget;
    const g = _phGest = { id, li, fg: li.querySelector('.ph-fg'), x: t.clientX, y: t.clientY, dx: 0, dy: 0, mode: null };
    g.timer = setTimeout(() => { if (_phGest === g && !g.mode) _phLiftStart(g); }, PH_LONG_MS);
  }
  function _phTouchMove(e) {
    const g = _phGest; if (!g) return;
    const t = e.touches[0];
    g.dx = t.clientX - g.x; g.dy = t.clientY - g.y;
    if (!g.mode) {
      if (Math.abs(g.dx) < PH_SLOP && Math.abs(g.dy) < PH_SLOP) return;
      clearTimeout(g.timer);
      if (Math.abs(g.dy) >= Math.abs(g.dx)) { _phGest = null; return; } // a scroll
      g.mode = 'swipe';
      g.li.classList.add('swiping');
    }
    e.preventDefault();
    if (g.mode === 'swipe') {
      const w = g.li.offsetWidth;
      g.fg.style.transform = `translateX(${g.dx}px)`;
      g.li.classList.toggle('sw-right', g.dx > 0);
      g.li.classList.toggle('sw-left', g.dx < 0);
      g.li.classList.toggle('arming', Math.abs(g.dx) > w * PH_COMMIT);
    } else if (g.mode === 'lift') _phLiftMove(g, t.clientY);
  }
  function _phTouchEnd(e, cancelled) {
    const g = _phGest; if (!g) return;
    clearTimeout(g.timer);
    _phGest = null;
    if (g.mode === 'swipe') {
      const commit = !cancelled && Math.abs(g.dx) > g.li.offsetWidth * PH_COMMIT;
      if (commit && g.dx > 0) { _phDone(g.id); return; }
      if (commit && g.dx < 0) { _phSendBack(g.id); return; }
      g.fg.style.transform = '';
      g.li.classList.remove('swiping', 'sw-right', 'sw-left', 'arming');
      return;
    }
    if (g.mode === 'lift') { if (e && e.cancelable) e.preventDefault(); _phLiftEnd(g, cancelled); }
  }
  function _phGestReset() {
    const g = _phGest; _phGest = null;
    if (g) { clearTimeout(g.timer); if (g.mode === 'lift') _phLiftEnd(g, true); }
  }

  // Long-press reorder: the row follows the finger; the others slide to open a gap.
  // On release the new order goes through Data.reorderToday(ids, movedId) — the same
  // call as desktop drag-reorder (logs `reordered` when the slot changed).
  function _phLiftStart(g) {
    g.mode = 'lift';
    const rows = [...document.querySelectorAll('#ph-list .ph-row')];
    g.rows = rows.map(li => { const r = li.getBoundingClientRect(); return { li, id: li.dataset.id, top: r.top, h: r.height }; });
    g.from = g.rows.findIndex(r => r.id === g.id);
    g.to = g.from;
    g.scroll = document.getElementById('ph-scroll');
    g.scroll0 = g.scroll.scrollTop;
    g.li.classList.add('lifted');
    document.getElementById('mobile-app').classList.add('reordering');
    try { navigator.vibrate && navigator.vibrate(10); } catch (err) {}
  }
  function _phLiftMove(g, clientY) {
    // gentle auto-scroll near the list's edges
    const sr = g.scroll.getBoundingClientRect();
    if (clientY < sr.top + 56) g.scroll.scrollTop -= 8;
    else if (clientY > sr.bottom - 56) g.scroll.scrollTop += 8;
    const scrolled = g.scroll.scrollTop - g.scroll0;
    const dy = clientY - g.y + scrolled;
    g.li.style.transform = `translateY(${dy}px)`;
    const me = g.rows[g.from];
    const mid = me.top + dy + me.h / 2;
    let to = g.from;
    g.rows.forEach((r, i) => {
      if (i < g.from && mid < r.top + r.h / 2) to = Math.min(to, i);
      if (i > g.from && mid > r.top + r.h / 2) to = Math.max(to, i);
    });
    g.to = to;
    g.rows.forEach((r, i) => {
      if (i === g.from) return;
      const shift = (g.from < to && i > g.from && i <= to) ? -me.h : (to < g.from && i >= to && i < g.from) ? me.h : 0;
      r.li.style.transform = shift ? `translateY(${shift}px)` : '';
    });
  }
  function _phLiftEnd(g, cancelled) {
    document.getElementById('mobile-app')?.classList.remove('reordering');
    const changed = !cancelled && g.to !== g.from;
    if (changed) {
      const ids = g.rows.map(r => r.id).filter(x => x !== g.id);
      ids.splice(g.to, 0, g.id);
      Data.reorderToday(ids, g.id);
      renderBoard();
      return;
    }
    g.rows.forEach(r => { r.li.style.transform = ''; });
    g.li.classList.remove('lifted');
  }

  // ═══════════════════════════════════════════════════════════
  // ONE LIST (2026-11-25) — Today home, Offered ranking, entry bar.
  // See ONE-LIST-BRIEF.md + .claude/rules/one-list.md.
  // ═══════════════════════════════════════════════════════════

  let olView = 'today';            // 'today' | 'everything' | 'log'
  let _offerHiddenDate = null;     // "I'm set ✓" — hidden for the rest of that day only
  let _offerShowAll = false;       // "+ n more" expands past OFFER_LIMIT
  let _offerFilter = null;         // {kind:'quick'|'ideas', date} — one at a time, that day only (resets like I'm set ✓)
  function _filterOn() { return _offerFilter?.date === Data.localToday() ? _offerFilter.kind : null; }
  function _filterMeta() { const k = _filterOn(); return k === 'quick' ? { quickFilter: true } : k === 'ideas' ? { ideasFilter: true } : {}; }
  const _isIdea = t => t.status === 'open' && t.urgency === 'idea'; // lowest priority level (2026-12-16)
  let _olDragId = null;            // Today drag-reorder
  const OFFER_LIMIT = 12;

  // Ranking weights — the one place to tune the Offered order. No ML.
  const RANK_WEIGHTS = {
    asap: 50,
    overdue: 60, due2d: 40, due7d: 25, dueLater: 10,
    recentToday: 30,   // was on Today in the last 3 days and not done
    recentAdd: 15,     // added in the last 3 days
    agePerWeek: 1, ageMax: 10,
    soonish: 20,       // urgency 'soonish' (asap → soonish → blank)
  };

  function _emptyEntry() { return { step: 0, title: '', when: null, whenRaw: '', field: '' }; }
  const _entry = { today: _emptyEntry(), everything: _emptyEntry() };

  function _olFmtLongDate() {
    return new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  }
  function _olDaysBetween(a, b) { // b - a in whole days, local dates
    return Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 86400000);
  }
  function _olDayName(ds) {
    const n = _olDaysBetween(ds, Data.localToday());
    if (n === 1) return 'yesterday';
    return new Date(ds + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'long' });
  }
  function _olAddedLabel(ds) {
    if (!ds) return '';
    const n = _olDaysBetween(ds, Data.localToday());
    if (n <= 0) return 'added today';
    if (n === 1) return 'added yesterday';
    if (n < 14) return `added ${n} days ago`;
    if (n < 60) return `added ${Math.round(n / 7)} weeks ago`;
    return `added ${Math.round(n / 30)} months ago`;
  }
  function _olRecurWhen(item) {
    const d = _recurDueState(item);
    if (d.daysUntil == null) return '↻';
    if (d.daysUntil < 0) return `↻ ${-d.daysUntil}d overdue`;
    if (d.daysUntil === 0) return '↻ due today';
    if (d.daysUntil === 1) return '↻ due tomorrow';
    return `↻ in ${d.daysUntil}d`;
  }
  function _olCadence(item) {
    if (item.recurrence === 'rolling') {
      const n = item.recurrenceIntervalN || 1, u = item.recurrenceIntervalUnit || 'days';
      return `every ${n === 1 ? '' : n + ' '}${n === 1 ? u.replace(/s$/, '') : u}`;
    }
    if (item.recurrence === 'anchored') {
      if (item.recurrenceWeekdays?.length && item.recurrenceNth?.length) return GFParse.nthLabel(item.recurrenceWeekdays, item.recurrenceNth);
      if (item.recurrenceWeekdays?.length) return 'every ' + item.recurrenceWeekdays.map(d => ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'][d]).join(' ');
      if (item.recurrenceMonthDay) return `every ${item.recurrenceMonthDay} of the month`;
      return 'date-anchored';
    }
    return '';
  }

  // Score one open task. Returns { score, why, hot, parts } — `why` is the single strongest
  // reason; `parts` = the per-weight breakdown (RANK_WEIGHTS keys, plus `age`) that sums to
  // `score`, logged as ranking telemetry. Only non-zero parts are included.
  function _olScore(t, today) {
    const W = RANK_WEIGHTS;
    const reasons = []; // [points, text, hot, key]
    if (t.urgency === 'asap') reasons.push([W.asap, 'asap', true, 'asap']);
    if (t.urgency === 'soonish') reasons.push([W.soonish, 'soonish', false, 'soonish']);
    if (t.dueDate) {
      const d = _olDaysBetween(today, t.dueDate);
      if (d < 0) reasons.push([W.overdue, `overdue · was ${_fmtDate(t.dueDate)}`, true, 'overdue']);
      else if (d <= 2) reasons.push([W.due2d, d === 0 ? 'due today' : `by ${_fmtDate(t.dueDate)}`, true, 'due2d']);
      else if (d <= 7) reasons.push([W.due7d, `by ${_fmtDate(t.dueDate)}`, false, 'due7d']);
      else reasons.push([W.dueLater, `by ${_fmtDate(t.dueDate)}`, false, 'dueLater']);
    }
    if (t.todayDate && t.todayDate < today && _olDaysBetween(t.todayDate, today) <= 3) {
      reasons.push([W.recentToday, `on Today ${_olDayName(t.todayDate)}`, false, 'recentToday']);
    }
    const age = t.dateAdded ? _olDaysBetween(t.dateAdded, today) : 0;
    if (age <= 3) reasons.push([W.recentAdd, _olAddedLabel(t.dateAdded), false, 'recentAdd']);
    const parts = {};
    reasons.forEach(r => { parts[r[3]] = r[0]; });
    const agePts = Math.min(W.ageMax, Math.floor(age / 7) * W.agePerWeek);
    if (agePts) parts.age = agePts;
    const score = Object.values(parts).reduce((s, v) => s + v, 0);
    const best = reasons.sort((a, b) => b[0] - a[0])[0];
    const why = best ? best[1] : _olAddedLabel(t.dateAdded);
    return { score, why, hot: best ? best[2] : false, parts };
  }

  // Carry-over tiebreak: taskId → Today slot from its most recent `day_snapshot` whose
  // date is within the last 3 days (the recentToday window). A `sent_back` logged after
  // that snapshot cancels it — sending back is a deliberate demotion. sent_back's own
  // position is never used. Tiebreak only: scores and `why` don't change.
  function _olCarryPositions(today) {
    const snap = new Map(), back = new Map();
    Data.events().forEach(e => {
      if (e.event === 'sent_back') { if (!back.has(e.taskId) || e.at > back.get(e.taskId)) back.set(e.taskId, e.at); return; }
      if (e.event !== 'day_snapshot' || !e.meta?.date || e.meta.position == null) return;
      const d = e.meta.date;
      if (d >= today || _olDaysBetween(d, today) > 3) return;
      const cur = snap.get(e.taskId);
      if (!cur || d > cur.date || (d === cur.date && e.at > cur.at)) snap.set(e.taskId, { date: d, at: e.at, position: e.meta.position });
    });
    const out = new Map();
    snap.forEach((v, id) => { if (!(back.get(id) > v.at)) out.set(id, v.position); });
    return out;
  }

  // Offered = due/overdue recurring (pinned) + ranked open tasks not already on Today.
  // Order: score desc → last carry-over position asc (none = last) → older first → id.
  function _olOffered() {
    const today = Data.localToday();
    const onToday = new Set(Data.todayList().map(t => t.id));
    const pinned = _recurDueList()
      .filter(d => !onToday.has(d.item.id))
      .map(d => ({ item: d.item, pinned: true, why: _olRecurWhen(d.item), hot: d.daysUntil <= 0 }));
    const carry = _olCarryPositions(today);
    const ranked = Data.openTasks()
      .filter(t => !onToday.has(t.id) && !_isIdea(t))
      .map(t => ({ item: t, ..._olScore(t, today), carry: carry.get(t.id) ?? Infinity }))
      .sort((a, b) => b.score - a.score || (a.carry === b.carry ? 0 : a.carry - b.carry) || (a.item.dateAdded || '').localeCompare(b.item.dateAdded || '') || a.item.id.localeCompare(b.item.id));
    // Quick filter (2026-12-01): only effort 'S' — pinned recurring too, so a quick due
    // chore still shows. Same order; the caller shows all of them (no OFFER_LIMIT).
    const isQ = o => o.item.effort === 'S';
    const quickCount = pinned.filter(isQ).length + ranked.filter(isQ).length;
    const allCount = pinned.length + ranked.length;
    // Ideas filter (2026-12-16): ideas are never ranked or offered otherwise. Newest first, no score.
    const ideas = Data.ideas().filter(t => !onToday.has(t.id))
      .sort((a, b) => (b.dateAdded || '').localeCompare(a.dateAdded || '') || b.id.localeCompare(a.id))
      .map(t => ({ item: t, why: _olAddedLabel(t.dateAdded), hot: false, score: null, parts: null }));
    const filter = _filterOn();
    const counts = { quickCount, ideaCount: ideas.length, allCount, filter };
    if (filter === 'quick') return { pinned: pinned.filter(isQ), ranked: ranked.filter(isQ), ...counts };
    if (filter === 'ideas') return { pinned: [], ranked: ideas, ...counts };
    return { pinned, ranked, ...counts };
  }

  // Log an `offered` event once per task per day (for later ranking tuning). items are in
  // display order: meta { rank, score, parts }, or { rank, pinned:true } for due recurring.
  function _olLogOffered(items) {
    const today = Data.localToday();
    const seen = new Set(Data.events()
      .filter(e => e.event === 'offered' && Data.localToday(new Date(e.at)) === today)
      .map(e => e.taskId));
    const qf = _filterMeta(); // rank is within the filtered list
    items.forEach((o, i) => {
      if (seen.has(o.item.id)) return;
      Data.logEvent(o.item.id, 'offered', null, o.pinned ? { rank: i + 1, pinned: true, ...qf } : { rank: i + 1, score: o.score, parts: o.parts, ...qf });
    });
  }

  // Telemetry for a pull: rank in Offered right now (only when pulled from there), score, parts.
  function _olPullMeta(id, from) {
    const t = Data.findItem(id);
    const base = { from, offeredRank: null, score: null, parts: null };
    if (!t) return base;
    if (from === 'offered') {
      const { pinned, ranked } = _olOffered();
      const i = [...pinned, ...ranked].findIndex(o => o.item.id === id);
      if (i >= 0) base.offeredRank = i + 1;
      if (pinned.some(o => o.item.id === id)) base.pinned = true;
      Object.assign(base, _filterMeta());
    }
    if (t.status !== 'recurring' && !_isIdea(t)) { const sc = _olScore(t, Data.localToday()); base.score = sc.score; base.parts = sc.parts; }
    return base;
  }

  // Short meta line for a task row: area · reason.
  function _olMeta(t) {
    const parts = [];
    if (t.area) parts.push(t.area);
    if (t.effort === 'S') parts.push('quick');
    if (t.status === 'recurring') parts.push(_olRecurWhen(t));
    else {
      if (t.urgency === 'asap') parts.push('asap');
      if (t.urgency === 'soonish') parts.push('soonish');
      if (t.urgency === 'idea') parts.push('idea');
      if (t.dueDate) parts.push(t.dueDate < Data.localToday() ? `overdue · was ${_fmtDate(t.dueDate)}` : `by ${_fmtDate(t.dueDate)}`);
    }
    return parts.join(' · ');
  }

  // ── Shell ──
  function _renderOL() {
    const root = document.getElementById('ol-view');
    if (!root) return;
    document.body.dataset.olView = olView;
    if (olView === 'everything') { root.innerHTML = _renderEverything(); _afterEverythingRender(); return; }
    if (olView === 'log') { root.innerHTML = _renderLog(); return; }
    root.innerHTML = _renderTodayView();
    _renderTodayList();
    _renderOffered();
    _entrySync('today');
    _renderFocusLine();
    const inp = document.getElementById('ol-input-today');
    if (inp && !_focusOpen() && !document.getElementById('modal-root').innerHTML && document.activeElement?.tagName !== 'INPUT') inp.focus({ preventScroll: true });
  }

  function olGo(v) {
    const from = olView;
    olCloseDetail();
    if (v === 'everything' && from !== 'everything') _evZoomed = false; // zoom out on entry
    if (v === 'log' && from !== 'log') _logWeek = 0;                    // the Log always opens on this week
    olView = v;
    renderBoard();
    window.scrollTo(0, 0);
    if (v === 'today' && from === 'everything') {
      const w = document.querySelector('.ol-today-wrap');
      if (w) { w.classList.add('ol-zoom-in'); setTimeout(() => w.classList.remove('ol-zoom-in'), 700); }
    }
  }

  const _OL_ZOOM_ICON = `<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="11" cy="11" r="7"></circle><path d="M8 11h6M21 21l-5-5"></path></svg>`;
  const _OL_SIGNOUT_ICON = `<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>`;

  function _renderTodayView() {
    return `
      <header class="ol-header">
        <span class="ol-date">${_olFmtLongDate()}</span>
        <nav class="ol-nav" aria-label="Views">
          <button class="ol-navbtn" data-sc="everything" onclick="App.olGo('everything')">${_OL_ZOOM_ICON}zoom out</button>
          <button class="ol-navbtn" data-sc="log" onclick="App.olGo('log')">log</button>
          <button class="ol-navbtn ol-kbd-hint" data-sc="help" onclick="App.toggleShortcuts()" title="Keyboard shortcuts">${_comboText(_HELP_KEY)} shortcuts</button>
          <button class="ol-navbtn ol-signout" onclick="Auth.handleLogout()" title="Sign out" aria-label="Sign out">${_OL_SIGNOUT_ICON}</button>
        </nav>
      </header>
      <div class="ol-today-wrap">
        <main class="ol-today-main">
          <div id="ol-focus-line"></div>
          ${_entryBarHtml('today')}
          <div id="ol-today-list"></div>
        </main>
        <div id="ol-offered" class="ol-offered-col"></div>
      </div>`;
  }

  // ── Today list ──
  function _renderTodayList() {
    const el = document.getElementById('ol-today-list');
    if (!el) return;
    const list = Data.todayList();
    if (!list.length) {
      el.innerHTML = `<p class="ol-empty">Nothing yet. Pick from the right, or just start typing.</p>`;
      return;
    }
    el.innerHTML = `<ol class="ol-today" ondragover="App._olListDragOver(event)" ondrop="App._olDrop(event)">${list.map((t, i) => `
      <li class="ol-li" data-id="${t.id}" draggable="true"
        ondragstart="App._olDragStart(event,'${t.id}')" ondragend="App._olDragEnd()">
        ${i === 10 ? '<div class="ol-ten-line" aria-hidden="true"></div>' : ''}
        <div class="ol-row${i >= 10 ? ' past-ten' : ''}">
          <span class="ol-num">${i + 1}</span>
          <div class="ol-row-body">
            <div class="ol-row-title" onclick="App.olOpenDetail('${t.id}')">${esc(t.title)}</div>
            ${_olMeta(t) ? `<div class="ol-row-meta">${esc(_olMeta(t))}</div>` : ''}
          </div>
          <button class="ol-hv ol-start"${i === 0 ? ' data-sc="start"' : ''} onclick="App.olStart('${t.id}')"><span class="ol-start-dot" aria-hidden="true"></span>start</button>
          <button class="ol-hv ol-notoday" onclick="App.olSendBack('${t.id}')">not today →</button>
          <button class="ol-hv ol-done" aria-label="Mark done" title="Done" onclick="App.olDone('${t.id}')"></button>
        </div>
      </li>`).join('')}</ol>
      ${list.length > 1 ? '<p class="ol-drag-hint">drag to reorder</p>' : ''}`;
  }

  function _olLeave(id, then) {
    const li = document.querySelector(`.ol-li[data-id="${id}"], .ol-off-row[data-id="${id}"]`);
    if (li && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      li.classList.add('ol-leaving');
      setTimeout(then, 200);
    } else then();
  }

  function olDone(id) {
    const t = Data.findItem(id); if (!t) return;
    if (id === _focusId) { markDoingDone(); return; } // ticking off the task in Focus = Done
    _olLeave(id, () => {
      let note = '';
      if (t.status === 'recurring') note = _recurNextNote(_completeRecurring(id, Data.localToday()));
      else Data.completeTask(id);
      renderBoard();
      _recurNextShow(note);
    });
  }
  function olSendBack(id) { _olLeave(id, () => { Data.sendBack(id); renderBoard(); }); }
  function olPull(id) {
    const meta = _olPullMeta(id, 'offered'); // rank at the moment of the click, before the fade
    _olLeave(id, () => { Data.pullToToday(id, meta); renderBoard(); });
  }
  function olStart(id) { startTask(id); }

  // Drag-reorder within Today
  function _olDragStart(e, id) {
    _olDragId = id;
    try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', id); } catch (err) {}
    setTimeout(() => document.querySelector(`.ol-li[data-id="${id}"]`)?.classList.add('dragging'), 0);
  }
  function _olDragEnd() {
    _olDragId = null;
    document.querySelectorAll('.ol-li').forEach(li => li.classList.remove('dragging', 'drop-above', 'drop-below'));
  }
  function _olDropTarget(e) {
    const lis = [...document.querySelectorAll('.ol-li:not(.dragging)')];
    for (const li of lis) {
      const r = li.getBoundingClientRect();
      if (e.clientY < r.top + r.height / 2) return { li, before: true };
    }
    return lis.length ? { li: lis[lis.length - 1], before: false } : null;
  }
  function _olListDragOver(e) {
    if (!_olDragId) return;
    e.preventDefault();
    document.querySelectorAll('.ol-li').forEach(li => li.classList.remove('drop-above', 'drop-below'));
    const tgt = _olDropTarget(e);
    if (tgt) tgt.li.classList.add(tgt.before ? 'drop-above' : 'drop-below');
  }
  function _olDrop(e) {
    if (!_olDragId) return;
    e.preventDefault();
    const tgt = _olDropTarget(e);
    const ids = Data.todayList().map(t => t.id).filter(x => x !== _olDragId);
    if (tgt) {
      let idx = ids.indexOf(tgt.li.dataset.id);
      if (!tgt.before) idx += 1;
      ids.splice(idx, 0, _olDragId);
    } else ids.push(_olDragId);
    Data.reorderToday(ids, _olDragId);
    _olDragEnd();
    _renderTodayList();
  }

  // ── Offered column ──
  function _renderOffered() {
    const el = document.getElementById('ol-offered');
    if (!el) return;
    const { pinned, ranked, quickCount, ideaCount, allCount, filter } = _olOffered();
    const total = pinned.length + ranked.length;
    if (_offerHiddenDate === Data.localToday()) {
      el.innerHTML = `<button class="ol-show-off" onclick="App.olShowOffer()">+ show offered (${allCount})</button>`;
      return;
    }
    const shown = filter || _offerShowAll ? ranked : ranked.slice(0, Math.max(0, OFFER_LIMIT - pinned.length));
    const more = ranked.length - shown.length;
    _olLogOffered([...pinned, ...shown]);
    const row = (o) => {
      const t = o.item;
      const why = [t.area, t.effort === 'S' ? 'quick' : '', o.why].filter(Boolean).join(' · ');
      return `<div class="ol-off-row" data-id="${t.id}">
        <button class="ol-add" onclick="App.olPull('${t.id}')" aria-label="Add to Today" title="Add to Today">+</button>
        <div class="ol-off-body">
          <div class="ol-off-title" onclick="App.olOpenDetail('${t.id}')">${esc(t.title)}</div>
          <div class="ol-off-why${o.hot ? ' hot' : ''}">${esc(why)}</div>
        </div>
        ${o.pinned ? `<button class="ol-off-check" onclick="App.olDone('${t.id}')" aria-label="Done — complete this occurrence" title="Done">✓</button>` : ''}
      </div>`;
    };
    const fbtn = (kind, n, title) => n || filter === kind ? `<button class="ol-qf${filter === kind ? ' on' : ''}" data-filter="${kind}" aria-pressed="${filter === kind}" onclick="App.olFilter('${kind}')" title="${title}">${kind} <span>${n}</span></button>` : '';
    el.innerHTML = `
      <aside class="ol-offered" aria-labelledby="ol-off-h">
        <div class="ol-off-head">
          <h2 id="ol-off-h">Offered</h2>
          <div class="ol-off-tools">
            ${fbtn('quick', quickCount, 'Only quick tasks')}
            ${fbtn('ideas', ideaCount, 'Only ideas')}
            <button class="ol-set" onclick="App.olHideOffer()">I'm set ✓</button>
          </div>
        </div>
        ${total ? [...pinned, ...shown].map(row).join('') : filter ? `<p class="ol-off-empty">No ${filter === 'quick' ? 'quick tasks' : 'ideas'} waiting.</p>` : `<p class="ol-off-empty">Nothing waiting. Anything you add lands here.</p>`}
        ${more > 0 ? `<button class="ol-more" onclick="App.olOfferAll(true)">+ ${more} more</button>` : ''}
        ${!filter && _offerShowAll && ranked.length > OFFER_LIMIT ? `<button class="ol-more" onclick="App.olOfferAll(false)">show fewer</button>` : ''}
      </aside>`;
  }
  function olHideOffer() { _offerHiddenDate = Data.localToday(); _renderOffered(); }
  function olShowOffer() { _offerHiddenDate = null; _renderOffered(); }
  function olOfferAll(v) { _offerShowAll = !!v; _renderOffered(); }
  function olFilter(kind) { _offerFilter = _filterOn() === kind ? null : { kind, date: Data.localToday() }; _renderOffered(); }

  // Re-render whatever lists the current view shows (not the entry bar — keeps focus).
  function _olRefreshLists() {
    if (olView === 'today') { _renderTodayList(); _renderOffered(); }
    else if (olView === 'everything') _refreshEverything();
  }

  // ── Entry bar (shared by Today + Everything) ──
  // title → Tab → priority/date → Tab → area. Enter saves at any step (→ Offered /
  // Everything); Shift+Enter → straight onto Today. Backspace on an empty field steps
  // back; Esc clears. Parsing lives in parse.js (GFParse). Step 2 takes asap · soonish ·
  // idea · a date — idea (i / idea, or the `idea:` title prefix) wins over urgency/date.
  const _OL_WHEN_HINTS = ['asap', 'soonish', 'quick', 'idea', 'block', 'done 45m', 'every 2w', 'in 3d'];
  // block / done (2026-11-29) are log-only: "block" starts a flow block on Enter, "block 45m"
  // logs one that already happened, "done [45m]" logs a finished task — all today, never tasks.
  const _isLogWhen = w => !!(w && !w.invalid && (w.block || w.done));
  function _logWhenHint(w) {
    return w.block && !w.seconds ? 'enter → start block (flow · logged when it ends)'
      : w.block ? 'enter → log block to the Log' : 'enter → log as done (→ Log)';
  }

  function _entryBarHtml(ctx) {
    return `<div class="ol-entry ol-entry-${ctx}" id="ol-entry-${ctx}">
      <div class="ol-entry-line">
        <span class="ol-tok ol-tok-title" hidden></span>
        <span class="ol-tok ol-tok-when" hidden></span>
        <label class="ol-sr" for="ol-input-${ctx}">Add a task</label>
        <input id="ol-input-${ctx}" class="ol-input" autocomplete="off" spellcheck="false"
          onkeydown="App._olKey(event,'${ctx}')" oninput="App._olInput(event,'${ctx}')" />
      </div>
      <div class="ol-entry-sub">
        <span class="ol-hints"></span>
        <span class="ol-keyhint"></span>
      </div>
      <div class="ol-dup" hidden></div>
    </div>`;
  }

  function _entrySync(ctx) {
    const S = _entry[ctx];
    const box = document.getElementById('ol-entry-' + ctx);
    if (!box) return;
    const inp = box.querySelector('.ol-input');
    if (inp.value !== S.field) inp.value = S.field;
    box.classList.toggle('stepped', S.step > 0);
    const tTok = box.querySelector('.ol-tok-title'), wTok = box.querySelector('.ol-tok-when');
    tTok.hidden = S.step === 0; tTok.textContent = S.title;
    wTok.hidden = !(S.step === 2 && S.when); wTok.textContent = S.when ? S.when.label : '';
    const today = Data.localToday();
    inp.placeholder = S.step === 0 ? (ctx === 'today' ? "what's on your mind…" : 'add to everything…')
      : S.step === 1 ? 'priority or date (optional)' : 'area (optional) · type a letter';
    const chip = (t, on, val) => `<button type="button" class="ol-chip${on ? ' on' : ''}" tabindex="-1" onmousedown="event.preventDefault()" onclick="App._olChip('${ctx}','${val}')">${esc(t)}</button>`;
    let hints = '', keyhint = '';
    if (S.step === 0) {
      const pt = S.field.trim() ? GFParse.parseTitle(S.field, today) : null;
      const bits = [];
      if (pt?.isIdea) bits.push('idea');
      if (pt?.area) bits.push(pt.area);
      if (pt?.when) bits.push(pt.when.label);
      if (pt?.quick && !pt.isIdea) bits.push('quick');
      hints = bits.map(b => `<span class="ol-chip on static">${esc(b)}</span>`).join('');
      keyhint = S.field.trim() ? 'tab → priority / date   ·   enter → save' + (ctx === 'today' ? '   ·   shift+enter → Today' : '') : '';
    } else if (S.step === 1) {
      const cur = GFParse.parseWhen(S.field, today);
      // quick stacks with the rest, so its chip lights on cur.quick and the others
      // compare against the label without " · quick".
      const base = cur && !cur.invalid ? cur.label.replace(/ · quick$/, '') : null;
      hints = _OL_WHEN_HINTS.map(h => {
        if (h === 'quick') return chip(h, !!cur?.quick, h);
        const hv = GFParse.parseWhen(h, today);
        return chip(h, !!base && hv && base === hv.label, h);
      }).join('');
      if (base && base !== 'quick' && !_OL_WHEN_HINTS.some(h => GFParse.parseWhen(h, today)?.label === base)) hints += `<span class="ol-chip on static">${esc(base)}</span>`;
      keyhint = cur && cur.invalid ? 'try asap, soonish, quick, idea, block, done 45m, fri, every 2w'
        : _isLogWhen(cur) ? 'tab → area   ·   ' + _logWhenHint(cur) : 'tab → area   ·   enter → save';
    } else {
      const cur = GFParse.parseArea(S.field);
      hints = Data.AREAS.map(a => chip(a, cur === a, a)).join('');
      keyhint = (_isLogWhen(S.when) ? _logWhenHint(S.when)
        : S.when?.idea ? 'enter → save idea (→ Everything)'
        : 'enter → save' + (ctx === 'today' ? '   ·   shift+enter → straight onto Today' : '')).replace(/^enter/, 'enter / tab');
    }
    box.querySelector('.ol-hints').innerHTML = hints;
    const kh = box.querySelector('.ol-keyhint');
    if (!kh.dataset.flash) kh.textContent = keyhint;
    _olDupHint(ctx);
  }

  function _olFlash(ctx, msg, ms = 1600) {
    const kh = document.querySelector(`#ol-entry-${ctx} .ol-keyhint`);
    if (!kh) return;
    kh.dataset.flash = '1'; kh.textContent = msg; kh.classList.add('flash');
    clearTimeout(kh._t);
    kh._t = setTimeout(() => { delete kh.dataset.flash; kh.classList.remove('flash'); _entrySync(ctx); }, ms);
  }

  function _olInput(e, ctx) { _entry[ctx].field = e.target.value; _entrySync(ctx); }

  function _olChip(ctx, val) {
    const S = _entry[ctx];
    if (S.step === 1) { // the quick chip toggles the word; other chips keep it
      const words = S.field.trim().split(/\s+/).filter(Boolean);
      const hasQ = words.some(w => /^(quick|q)$/i.test(w));
      const rest = words.filter(w => !/^(quick|q)$/i.test(w)).join(' ');
      if (val === 'quick') val = hasQ ? rest : [rest, 'quick'].filter(Boolean).join(' ');
      else if (hasQ) val = val + ' quick';
    }
    S.field = val;
    _entrySync(ctx);
    document.getElementById('ol-input-' + ctx)?.focus();
  }

  function _olStepBack(ctx) {
    const S = _entry[ctx];
    if (S.step === 2) { S.step = 1; S.field = S.whenRaw; S.when = null; }
    else if (S.step === 1) { S.step = 0; S.field = S.title; S.title = ''; }
    _entrySync(ctx);
  }

  function _olKey(e, ctx) {
    const S = _entry[ctx];
    const today = Data.localToday();
    if (e.key === 'Tab') {
      e.preventDefault();
      if (e.shiftKey) { _olStepBack(ctx); return; }
      if (S.step === 0 && S.field.trim()) { S.title = S.field.trim(); S.field = ''; S.step = 1; }
      else if (S.step === 1) {
        const w = GFParse.parseWhen(S.field, today);
        if (w && w.invalid) { _olFlash(ctx, "didn't catch that — try asap, soonish, idea, block, done 45m, fri, every 2w"); return; }
        S.whenRaw = S.field; S.when = w; S.field = ''; S.step = 2;
      } else if (S.step === 2) {
        // Tab past the last step = Enter (2026-11-29). A held Tab (repeat) never saves.
        if (!e.repeat) _olSave(ctx, false);
        return;
      }
      _entrySync(ctx);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      _olSave(ctx, e.shiftKey);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      _entry[ctx] = _emptyEntry();
      _entrySync(ctx);
    } else if (e.key === 'Backspace' && !S.field && S.step > 0) {
      e.preventDefault();
      _olStepBack(ctx);
    }
  }

  // Resolve what the bar holds → { pt, when, area } or null (with a flash) when it can't save.
  function _olResolve(ctx) {
    const S = _entry[ctx];
    const today = Data.localToday();
    const rawTitle = S.step === 0 ? S.field : S.title;
    if (!rawTitle.trim()) return null;
    const pt = GFParse.parseTitle(rawTitle, today);
    let when = pt.when;
    if (S.step === 1 && S.field.trim()) when = GFParse.parseWhen(S.field, today);
    else if (S.step === 2 && S.when) when = S.when;
    if (when && when.invalid) { _olFlash(ctx, "didn't catch that — fix it or clear it"); return null; }
    let area = pt.area;
    if (S.step === 2 && S.field.trim()) {
      area = GFParse.parseArea(S.field);
      if (!area) { _olFlash(ctx, 'area: r, a, e, h or c'); return null; }
    }
    const quick = !!(pt.quick || when?.quick); // title "… quick" or step 2 "quick" / "q"
    return { pt, when, area, quick };
  }

  function _olSave(ctx, toToday) {
    const res = _olResolve(ctx);
    if (!res) return;
    const { pt, when, area, quick } = res;
    if (_isLogWhen(when)) { _olLogEntry(ctx, pt, when, area); return; }
    if (ctx === 'today' && toToday === undefined) toToday = false;
    // Idea wins: urgency 'idea', no date, no recurrence, never straight onto Today.
    const isIdea = pt.isIdea || !!when?.idea;
    const task = Data.addTask({
      title: GFParse.normalizeCase(pt.title), isIdea, area, source: 'app',
      urgency: isIdea ? null : when?.urgency || null, dueDate: isIdea ? '' : when?.dueDate || '',
      recur: isIdea ? null : when?.recur || null, toToday: !!toToday && !isIdea,
      effort: quick && !isIdea ? 'S' : null,
    });
    if (!task) return;
    _entry[ctx] = _emptyEntry();
    if (!task.todayDate && !isIdea && olView === 'today') _offerHiddenDate = null; // show where it went
    _entrySync(ctx);
    _olRefreshLists();
    _olFlash(ctx, isIdea ? 'idea saved → Everything' : task.todayDate ? 'saved → Today' : task.status === 'recurring' ? 'saved → recurring' : `saved → ${ctx === 'today' ? 'Offered' : 'Everything'}`);
    if (ctx === 'everything') _olHighlight(task.id);
  }

  // block / done from the bar: log-only, never a task. Urgency/date don't apply.
  function _olLogEntry(ctx, pt, when, area) {
    const title = GFParse.normalizeCase(pt.title);
    _entry[ctx] = _emptyEntry();
    _entrySync(ctx);
    if (when.block && !when.seconds) {
      startBlock({ title, area }); // synchronous with the keydown — the pop-out needs it
      _olFlash(ctx, `block started · ${title} (flow)`);
      return;
    }
    Data.logEntry({ kind: when.block ? 'block' : 'done', title, area, seconds: when.seconds, meta: { logged: true } });
    const dur = when.seconds ? ` · ${GFParse.fmtDuration(when.seconds)}` : '';
    _olFlash(ctx, when.block ? `block logged${dur} → Log` : `✓ ${title}${dur} → Log`);
  }

  // ⌥S / ⌥⇧S with something typed in the bar (2026-11-29). Returns false when the bar is
  // empty (the caller then starts Today item 1). block / done → same as Enter. Otherwise a
  // close match among open + recurring tasks starts that task; else the task is created
  // (normal parse) at the TOP of Today and started. The bar is cleared either way.
  function _olStartFromBar(flow) {
    const ctx = olView === 'everything' ? 'everything' : olView === 'today' ? 'today' : null;
    if (!ctx) return false;
    const S = _entry[ctx];
    if (!(S.step === 0 ? S.field : S.title).trim()) return false;
    const res = _olResolve(ctx);
    if (!res) return true;
    const { pt, when, area, quick } = res;
    if (_isLogWhen(when)) { _olLogEntry(ctx, pt, when, area); return true; }
    if (pt.isIdea || when?.idea) { _olFlash(ctx, 'ideas can\'t be started — enter saves it'); return true; }
    const pool = Data.get().tasks.filter(t => t.status === 'open' || t.status === 'recurring');
    const hit = GFParse.closeMatch(pt.title, pool);
    let id, note;
    if (hit) { id = hit.id; note = `starting ${hit.title}`; }
    else {
      const task = Data.addTask({
        title: GFParse.normalizeCase(pt.title), area, source: 'app',
        urgency: when?.urgency || null, dueDate: when?.dueDate || '', recur: when?.recur || null,
        toToday: true, todayTop: true, effort: quick ? 'S' : null,
      });
      if (!task) return true;
      id = task.id; note = `saved → top of Today · starting`;
    }
    _entry[ctx] = _emptyEntry();
    _entrySync(ctx);
    startTask(id, { flow: !!flow }); // synchronous with the keydown — the pop-out needs it
    _olRefreshLists();
    _olFlash(ctx, note);
    return true;
  }

  // Duplicate hint: on a close title match with an open task / idea / recurring task,
  // show "already have: …" with keep both (dismiss for this title) or open existing.
  function _olDupHint(ctx) {
    const S = _entry[ctx];
    const box = document.querySelector(`#ol-entry-${ctx} .ol-dup`);
    if (!box) return;
    const raw = S.step === 0 ? S.field : S.title;
    const logOnly = _isLogWhen(S.step === 1 ? GFParse.parseWhen(S.field, Data.localToday()) : S.when);
    const title = raw.trim() && !logOnly ? GFParse.parseTitle(raw, Data.localToday()).title : '';
    const pool = Data.get().tasks.filter(t => t.status === 'open' || t.status === 'recurring');
    const hit = title && S.dupKeep !== title ? GFParse.closeMatch(title, pool) : null;
    if (!hit) { box.hidden = true; box.innerHTML = ''; return; }
    box.hidden = false;
    box.innerHTML = `<span>already have: <strong>${esc(hit.title)}</strong></span>
      <button type="button" class="od-link" onmousedown="event.preventDefault()" onclick="App._olDupKeep('${ctx}')">keep both</button>
      <button type="button" class="od-link" onmousedown="event.preventDefault()" onclick="App._olDupOpen('${ctx}','${hit.id}')">open existing</button>`;
  }
  function _olDupKeep(ctx) {
    const S = _entry[ctx];
    const raw = S.step === 0 ? S.field : S.title;
    S.dupKeep = GFParse.parseTitle(raw, Data.localToday()).title;
    _olDupHint(ctx);
    document.getElementById('ol-input-' + ctx)?.focus();
  }
  function _olDupOpen(ctx, id) {
    _entry[ctx] = _emptyEntry();
    _entrySync(ctx);
    olOpenDetail(id);
  }

  // ── Stubs filled by later prompts (Everything = P5, Log = P6, detail = P5) ──
  function _olBackHeader(right) {
    return `<header class="ol-header">
      <button class="ol-navbtn" data-sc="today" onclick="App.olGo('today')">← today</button>
      <span>${right || ''}</span>
    </header>`;
  }
  // ── Log — week (Mon–Sun), hours by area at the top, then days → rows → time. ──
  // Time is attributed to the day it was WORKED (2026-12-07): every task_events row with
  // seconds counts on its own `at` day. A finished row carries only this week's seconds of
  // its task (archive.time_spent × 60 when the task has no events at all — pre-events
  // history); time this week on a task finished in another week shows as a read-only
  // "· finished <date>" row on the day it was logged, still-open tasks as "· still open".
  // Desktop and phone share _logData + _logTopHtml. The Log always opens on this week.
  let _logWeek = 0;
  // Takes seconds; rounds once, for display (never sum rounded minutes).
  function _logFmtMin(secs) {
    const m = Math.round((secs || 0) / 60);
    if (!m) return '—';
    const h = Math.floor(m / 60), r = m % 60;
    return h ? `${h}h ${String(r).padStart(2, '0')}m` : `${r}m`;
  }
  function _logMonday(offset) {
    const d = new Date(Data.localToday() + 'T00:00:00');
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + offset * 7);
    return d;
  }
  function _logData(offset) {
    const mon = _logMonday(offset);
    const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(mon); d.setDate(mon.getDate() + i); return Data.localToday(d); });
    const inWeek = new Set(days);
    // Seconds per event: exact `seconds` when logged (2026-11-27+), else minutes × 60.
    const evSecs = e => e.seconds != null ? e.seconds : (e.minutes || 0) * 60;
    const allSecs = {};   // taskId → seconds, all time
    const wk = {};        // taskId → { secs, byDay: {date: secs} } for this week only
    Data.events().forEach(e => {
      const v = evSecs(e); if (!v) return;
      allSecs[e.taskId] = (allSecs[e.taskId] || 0) + v;
      const d = Data.localToday(new Date(e.at));
      if (!inWeek.has(d)) return;
      const w = wk[e.taskId] || (wk[e.taskId] = { secs: 0, byDay: {} });
      w.secs += v; w.byDay[d] = (w.byDay[d] || 0) + v;
    });
    const byDay = {}; days.forEach(d => { byDay[d] = []; });
    const archive = (Data.get().archive || []).filter(a => a.type !== 'project');
    const archById = new Map(archive.map(a => [a.id, a]));
    archive.forEach(a => {
      if (!inWeek.has(a.archivedAt)) return;
      const has = allSecs[a.id] != null;
      const m = has ? (wk[a.id] ? wk[a.id].secs : 0) : (a.timeSpent || 0) * 60;
      // other = this task's seconds outside this week (kept when the row's time is edited)
      byDay[a.archivedAt].push({ id: a.id, title: a.title, area: a.area || '', m, other: has ? allSecs[a.id] - m : 0, block: a.type === 'block' });
      delete wk[a.id];
    });
    // Time worked this week on tasks not finished this week, on the day it was logged.
    Object.keys(wk).forEach(id => {
      const a = archById.get(id), t = a ? null : Data.findItem(id);
      const base = a ? { title: a.title, area: a.area || '', later: a.archivedAt, block: a.type === 'block' }
        : t ? { title: t.title, area: t.area || '', open: true }
        : { title: 'deleted task', area: '', gone: true };
      Object.keys(wk[id].byDay).forEach(d => byDay[d].push({ id, ...base, m: wk[id].byDay[d], ro: true }));
    });
    let total = 0; const areas = {};
    days.forEach(d => byDay[d].forEach(r => { total += r.m; const k = r.area || 'No area'; areas[k] = (areas[k] || 0) + r.m; }));
    // Clinical shifts (2026-12-07): kept apart — never in total / areas. A shift belongs to
    // the week (local) it starts in, all of it; it counts only once it has ended.
    const nowMs = Date.now();
    const shiftSecs = Data.shifts().reduce((s, x) => {
      const a = Date.parse(x.startAt), b = Date.parse(x.endAt);
      return inWeek.has(Data.localToday(new Date(a))) && b <= nowMs && b > a ? s + (b - a) / 1000 : s;
    }, 0);
    return { mon, days, byDay, total, areas, shiftSecs };
  }
  // Top of the Log (desktop + phone): big week total, then one line of areas with time.
  // withShifts: desktop only — shifts never show on the phone.
  function _logTopHtml(L, withShifts) {
    const sh = withShifts && L.shiftSecs ? `<span class="lg-shifts">shifts · ${Math.round(L.shiftSecs / 360) / 10}h</span>` : '';
    return `<div class="lg-total"><span class="lg-big">${L.total ? _logFmtMin(L.total) : '0m'}</span><span class="lg-sub">focused ${_logWeek === 0 ? 'this week' : 'that week'}</span>${sh}</div>
        <div class="lg-areas">${[...Data.AREAS, 'No area'].filter(a => L.areas[a] != null).map(a => `<span>${esc(a)} ${_logFmtMin(L.areas[a])}</span>`).join('') || '<span class="lg-none">nothing finished yet</span>'}</div>`;
  }
  function _logRowNote(r) {
    if (r.open) return ' <span class="lg-open">· still open</span>';
    if (r.gone) return '';
    if (r.later) return ` <span class="lg-open">· ${r.block ? 'block · ' : ''}finished ${new Date(r.later + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span>`;
    return r.block ? ' <span class="lg-open">· block</span>' : '';
  }
  function _renderLog() {
    const L = _logData(_logWeek);
    const dayHtml = [...L.days].reverse().filter(d => L.byDay[d].length).map(d => {
      const rows = L.byDay[d].sort((a, b) => b.m - a.m);
      const tot = rows.reduce((s, r) => s + r.m, 0);
      const name = new Date(d + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
      return `<section class="lg-day">
        <div class="lg-day-head"><span>${name}</span><span>${_logFmtMin(tot)}</span></div>
        ${rows.map(r => `<div class="lg-row${r.block ? ' lg-block' : ''}${r.ro ? ' lg-ro' : ''}" data-id="${r.id}">
          <span class="lg-mk" aria-hidden="true">${r.ro || r.block ? '' : '✓'}</span>
          <span class="lg-t">${esc(r.title)}${_logRowNote(r)}</span>
          ${r.ro ? `<span class="lg-a">${esc(r.area)}</span>`
            : `<button type="button" class="lg-a lg-a-edit${r.area ? '' : ' lg-a-none'}" id="lg-a-${r.id}" title="Edit area" onclick="App.logEditArea('${r.id}')">${r.area ? esc(r.area) : 'no area'}</button>`}
          ${r.ro ? `<span class="lg-m">${_logFmtMin(r.m)}</span>`
            : `<button type="button" class="lg-m lg-m-edit" id="lg-m-${r.id}" title="Edit time" onclick="App.logEditMin('${r.id}')">${_logFmtMin(r.m)}</button>`}
          ${r.ro ? '<span class="lg-acts"></span>' : `<span class="lg-acts" id="lg-acts-${r.id}">
            ${r.block ? '' : `<button class="od-link" onclick="App.logRestore('${r.id}')">restore</button>`}
            <button class="od-link danger" onclick="App.logDelAsk('${r.id}')">delete</button></span>`}
        </div>`).join('')}
      </section>`;
    }).join('');
    return `
      <header class="ol-header">
        <button class="ol-navbtn" data-sc="today" onclick="App.olGo('today')">← today</button>
        <span class="lg-week">
          <button class="ol-navbtn" onclick="App.logWeek(-1)" aria-label="Previous week">‹</button>
          <span>week of ${L.mon.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span>
          <button class="ol-navbtn" onclick="App.logWeek(1)" aria-label="Next week" ${_logWeek >= 0 ? 'disabled' : ''}>›</button>
        </span>
      </header>
      <main class="lg-main">
        ${_logTopHtml(L, true)}
        ${dayHtml || '<p class="ol-empty">No finished tasks this week.</p>'}
      </main>`;
  }
  function logWeek(d) { _logWeek = Math.min(0, _logWeek + d); renderBoard(); }
  function logRestore(id) {
    Data.restoreFromArchive(id);
    const t = Data.findItem(id);
    if (t) {
      // Archive rows keep no live scheduling state — a restored task comes back as a plain open task.
      Object.assign(t, { status: 'open', recurrence: null, recurrenceSeriesId: null, recurrenceNth: null, todayDate: '', todayOrder: null });
      Data.upsertTask(t);
    }
    renderBoard();
  }
  function logDelAsk(id) {
    const z = document.getElementById('lg-acts-' + id); if (!z) return;
    z.classList.add('asking');
    z.innerHTML = `<span class="od-confirm">delete for good?</span>
      <button class="od-link danger" onclick="App.logDel('${id}')">yes</button>
      <button class="od-link" onclick="App.olGo('log')">no</button>`;
  }
  function logDel(id) { Data.deleteFromArchive(id); renderBoard(); }
  // Inline time edit on a finished row or block (2026-11-29): the minutes turn into a
  // small field; Enter / blur saves (45 · 45m · 1h30 · 1.5h), Esc cancels. Writes the
  // row's done-event seconds via Data.setLoggedSeconds.
  function logEditMin(id) {
    const btn = document.getElementById('lg-m-' + id); if (!btn) return;
    const L = _logData(_logWeek);
    const row = Object.values(L.byDay).flat().find(r => r.id === id && !r.ro);
    const cur = row ? Math.round(row.m / 60) : 0;
    const inp = document.createElement('input');
    inp.className = 'lg-m lg-m-input'; inp.value = cur ? String(cur) : ''; inp.placeholder = 'min';
    inp.setAttribute('aria-label', 'Minutes');
    let done = false;
    const finish = save => {
      if (done) return; done = true;
      if (save) {
        const v = inp.value.trim();
        const secs = v === '' || v === '0' ? 0 : GFParse.parseDuration(v);
        // The field shows this week's time; the task's time from other weeks is kept.
        if (secs != null && secs !== (row ? row.m : 0)) Data.setLoggedSeconds(id, secs + (row ? row.other : 0));
      }
      renderBoard();
    };
    inp.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    });
    inp.addEventListener('blur', () => finish(true));
    btn.replaceWith(inp);
    inp.focus(); inp.select();
  }
  // Inline area edit (2026-12-02): the area on a finished row / block opens a small chip
  // picker (Data.AREAS + none). A pick saves straight away; Esc or a click outside cancels.
  let _lgAreaClose = null;
  function logEditArea(id) {
    if (_lgAreaClose) _lgAreaClose();
    const btn = document.getElementById('lg-a-' + id); if (!btn) return;
    const row = btn.closest('.lg-row'); if (!row) return;
    const a = (Data.get().archive || []).find(x => x.id === id); if (!a) return;
    const cur = a.area || '';
    const pick = document.createElement('div');
    pick.className = 'lg-apick'; pick.setAttribute('role', 'menu');
    pick.style.left = btn.offsetLeft + 'px';
    pick.style.top = (btn.offsetTop + btn.offsetHeight + 4) + 'px';
    pick.innerHTML = [...Data.AREAS, ''].map(v =>
      `<button type="button" class="ol-chip${v === cur ? ' on' : ''}" data-area="${v}">${v ? esc(v) : 'none'}</button>`).join('');
    const close = () => {
      document.removeEventListener('mousedown', outside, true);
      document.removeEventListener('keydown', onKey, true);
      pick.remove(); row.classList.remove('lg-picking');
      if (_lgAreaClose === close) _lgAreaClose = null;
    };
    const outside = e => { if (!pick.contains(e.target) && e.target !== btn) close(); };
    const onKey = e => {
      if (e.key !== 'Escape') return;
      e.preventDefault(); e.stopPropagation(); close(); btn.focus();
    };
    pick.addEventListener('click', e => {
      const b = e.target.closest('button[data-area]'); if (!b) return;
      close();
      if (b.dataset.area !== cur) Data.setArchiveArea(id, b.dataset.area || null);
      renderBoard();
    });
    document.addEventListener('mousedown', outside, true);
    document.addEventListener('keydown', onKey, true);
    _lgAreaClose = close;
    row.classList.add('lg-picking');
    row.appendChild(pick);
    const first = pick.querySelector('.on') || pick.querySelector('button');
    if (first) first.focus();
  }
  // ── Everything (zoom out) — Prompt 5 ──
  // Every open task, recurring task and idea floats in labeled clusters. Regroup by
  // area / urgency / date entered; items keep stable DOM nodes keyed by id so a regroup
  // just changes left/top and CSS transitions glide them to their new cluster.
  let _evMode = 'area';           // 'area' | 'urgency' | 'entered' | 'size'
  let _evZoomed = false;          // false → first paint scaled up, then zooms out
  let _evHighlightId = null;

  function _evItems() {
    return Data.get().tasks.filter(t => t.status === 'open' || t.status === 'recurring');
  }

  // Urgency bucket (2026-11-29) by days from today to the task's date (overdue = Now):
  //   Now      — asap (any date), or dated ≤1d / overdue
  //   Soonish  — urgency soonish (undated), or dated 2–7d
  //   Whenever — undated, no urgency
  //   Later    — dated 8d+
  // Recurring uses the same date rules (anchored dueDate / rolling scheduledDate); a
  // rolling task with no date yet → Whenever.
  function _evUrgency(t, today) {
    if (_isIdea(t)) return 'Ideas';
    const rec = t.status === 'recurring';
    if (!rec && t.urgency === 'asap') return 'Now';
    const ds = rec ? (t.recurrence === 'anchored' ? t.dueDate : t.scheduledDate) : t.dueDate;
    if (!ds) return !rec && t.urgency === 'soonish' ? 'Soonish' : 'Whenever';
    const n = _olDaysBetween(today, ds);
    return n <= 1 ? 'Now' : n <= 7 ? 'Soonish' : 'Later';
  }

  const _EV_GROUPS = {
    area:    ['Research', 'AMD', 'EDBA', 'Home', 'Clinical', 'No area', 'Ideas'],
    urgency: ['Now', 'Soonish', 'Whenever', 'Later', 'Ideas'],
    entered: ['This week', 'This month', 'Last 3 months', 'Older', 'Ideas'],
    size:    ['Quick', 'Everything else', 'Ideas'],
  };
  function _evGroupOf(t, today) {
    if (_evMode === 'area') return _isIdea(t) ? 'Ideas' : (t.area || 'No area');
    if (_evMode === 'urgency') return _evUrgency(t, today);
    if (_isIdea(t)) return 'Ideas';
    if (_evMode === 'size') return t.effort === 'S' ? 'Quick' : 'Everything else';
    const age = t.dateAdded ? _olDaysBetween(t.dateAdded, today) : 999;
    return age <= 7 ? 'This week' : age <= 30 ? 'This month' : age <= 90 ? 'Last 3 months' : 'Older';
  }
  const _AREA_VAR = { Research: '--area-research', AMD: '--area-amd', EDBA: '--area-edba', Home: '--area-home', Clinical: '--area-clinical' };

  function _renderEverything() {
    const modes = [['area', 'area'], ['urgency', 'urgency'], ['entered', 'date entered'], ['size', 'size']];
    return `
      <header class="ol-header ev-header">
        <button class="ol-navbtn" data-sc="today" onclick="App.olGo('today')"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="11" cy="11" r="7"></circle><path d="M8 11h6M11 8v6M21 21l-5-5"></path></svg>back to today</button>
        <div class="ev-modes" role="group" aria-label="Group by">
          ${modes.map(([id, label]) => `<button class="ev-mode${_evMode === id ? ' on' : ''}" aria-pressed="${_evMode === id}" onclick="App.evMode('${id}')">${label}</button>`).join('')}
        </div>
        <span class="ev-count" id="ev-count"></span>
      </header>
      <div class="ev-entry-wrap">${_entryBarHtml('everything')}</div>
      <div class="ev-canvas${_evZoomed ? ' zoomed' : ''}" id="ev-canvas" onclick="App._evCanvasClick(event)"
        ondragover="App._evDragOver(event)" ondragleave="App._evDragLeave(event)" ondrop="App._evDrop(event)"></div>`;
  }

  function _afterEverythingRender() {
    _entrySync('everything');
    _refreshEverything();
    if (!_evZoomed) {
      requestAnimationFrame(() => requestAnimationFrame(() => {
        document.getElementById('ev-canvas')?.classList.add('zoomed');
        _evZoomed = true;
      }));
    }
    document.getElementById('ol-input-everything')?.focus({ preventScroll: true });
  }

  function evMode(m) {
    _evMode = m;
    document.querySelectorAll('.ev-mode').forEach(b => {
      const on = b.getAttribute('onclick').includes(`'${m}'`);
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', on);
    });
    _refreshEverything();
  }

  // Lays out clusters as columns across the canvas. A crowded cluster splits into
  // sub-columns; when the whole set can't fit, rows get denser (smaller line height +
  // type), and as a last resort the canvas grows taller and the page scrolls.
  function _refreshEverything() {
    const canvas = document.getElementById('ev-canvas');
    if (!canvas) return;
    const today = Data.localToday();
    const onToday = new Set(Data.todayList().map(t => t.id));
    const items = _evItems();
    const countEl = document.getElementById('ev-count');
    if (countEl) countEl.textContent = `${items.length} open`;

    const groups = {};
    _EV_GROUPS[_evMode].forEach(g => { groups[g] = []; });
    items.forEach(t => { const g = _evGroupOf(t, today); (groups[g] || (groups[g] = [])).push(t); });
    const rank = t => (onToday.has(t.id) ? 1000 : 0) + (t.status === 'recurring' ? 0 : _olScore(t, today).score);
    Object.keys(groups).forEach(g => {
      if (_evMode === 'entered') groups[g].sort((a, b) => (b.dateAdded || '').localeCompare(a.dateAdded || '') || a.id.localeCompare(b.id));
      else groups[g].sort((a, b) => rank(b) - rank(a) || a.id.localeCompare(b.id));
    });
    const keys = Object.keys(groups).filter(g => groups[g].length);

    const W = canvas.clientWidth || 1200;
    // offsetTop, not getBoundingClientRect — the canvas is scaled during the zoom-out.
    const viewH = Math.max(380, window.innerHeight - canvas.offsetTop - 24);
    const LABEL_H = 40, ROW_GAP = 36, MIN_SUB_W = 200, MAX_SUB_W = 360, GAP_F = 0.3;
    // Try 1–3 rows of clusters × normal/dense line heights; keep the layout whose
    // narrowest column is widest (titles stay readable). If nothing reaches MIN_SUB_W,
    // the canvas grows taller and the page scrolls.
    const layoutFor = (rows, lineH, H) => {
      const per = Math.ceil(keys.length / rows);
      const rowKeys = Array.from({ length: rows }, (_, r) => keys.slice(r * per, r * per + per)).filter(r => r.length);
      const rowH = (H - rowKeys.length * LABEL_H - (rowKeys.length - 1) * ROW_GAP) / rowKeys.length;
      const perCol = Math.max(3, Math.floor(rowH / lineH));
      let minSub = Infinity;
      const rowsPlan = rowKeys.map(rk => {
        const plan = rk.map(k => ({ key: k, n: groups[k].length, per: perCol, cols: Math.max(1, Math.ceil(groups[k].length / perCol)) }));
        const units = plan.reduce((s, p) => s + p.cols, 0) + Math.max(0, rk.length - 1) * GAP_F;
        const subW = Math.min(MAX_SUB_W, W / Math.max(1, units));
        minSub = Math.min(minSub, subW);
        return { plan, subW, rowH };
      });
      return { rowsPlan, minSub, lineH, H };
    };
    let best = null;
    for (let H = viewH; !best || best.minSub < MIN_SUB_W; H = Math.round(H * 1.25)) {
      for (const lineH of [34, 27]) for (const rows of [1, 2, 3]) {
        if (rows > keys.length) continue;
        const L = layoutFor(rows, lineH, H);
        const better = !best || L.minSub > best.minSub + 4 || (Math.abs(L.minSub - best.minSub) <= 4 && (L.lineH > best.lineH || (L.lineH === best.lineH && L.rowsPlan.length < best.rowsPlan.length)));
        if (better) best = L;
      }
      if (H > viewH * 6 || !keys.length) break;
    }
    const canvasH = best ? best.H : viewH;
    canvas.style.height = canvasH + 'px';
    canvas.classList.toggle('dense', !!best && best.lineH < 34);

    const pos = {}; const labels = []; const zones = []; // zones = each cluster's drop area
    let rowTop = 0;
    (best ? best.rowsPlan : []).forEach(R => {
      const lineH = best.lineH, subW = R.subW, gapW = subW * GAP_F;
      const usedW = R.plan.reduce((s, p) => s + p.cols * subW, 0) + Math.max(0, R.plan.length - 1) * gapW;
      let x = Math.max(0, (W - usedW) / 2);
      R.plan.forEach(p => {
        const g = groups[p.key];
        const stackH = Math.min(p.n, p.per) * lineH;
        const slack = R.rowH - stackH;
        // Each cluster floats at a slightly different height — loose, not a grid.
        const jy = slack > 0 ? ((_hashStr(p.key) % 100) / 100 - 0.5) * Math.min(slack, 80) : 0;
        const top = rowTop + LABEL_H + Math.max(0, slack / 2 + jy);
        labels.push({ key: p.key, n: p.n, x: x + 6, y: top - LABEL_H + 8 });
        zones.push({ key: p.key, x: x - gapW / 2, y: rowTop, w: p.cols * subW + gapW, h: LABEL_H + R.rowH });
        g.forEach((t, i) => {
          const col = Math.floor(i / p.per), row = i % p.per;
          const h = _hashStr(t.id);
          pos[t.id] = { x: x + col * subW + (h % 14) - 2, y: top + row * lineH, w: subW - 24 };
        });
        x += p.cols * subW + gapW;
      });
      rowTop += LABEL_H + R.rowH + ROW_GAP;
    });

    _evZones = zones;

    // Labels (rebuilt — they fade in)
    let lblLayer = canvas.querySelector('.ev-labels');
    if (!lblLayer) { lblLayer = document.createElement('div'); lblLayer.className = 'ev-labels'; canvas.appendChild(lblLayer); }
    lblLayer.innerHTML = labels.map(l => {
      const v = _evMode === 'area' && _AREA_VAR[l.key] ? `color:var(${_AREA_VAR[l.key]})` : '';
      return `<div class="ev-label" style="left:${l.x}px;top:${l.y}px;${v}">${esc(l.key)} <span>${l.n}</span></div>`;
    }).join('');

    // Items — stable nodes keyed by id
    let itLayer = canvas.querySelector('.ev-items');
    if (!itLayer) { itLayer = document.createElement('div'); itLayer.className = 'ev-items'; canvas.appendChild(itLayer); }
    const existing = new Map([...itLayer.children].map(el => [el.dataset.id, el]));
    items.forEach(t => {
      const p = pos[t.id]; if (!p) return;
      let el = existing.get(t.id);
      const fresh = !el;
      if (fresh) {
        el = document.createElement('div');
        el.className = 'ev-it';
        el.dataset.id = t.id;
        el.draggable = true;
        el.addEventListener('dragstart', _evDragStart);
        el.addEventListener('dragend', _evDragEnd);
        // first appearance: start at the cluster position (no glide from 0,0)
        el.style.transition = 'none';
      }
      const isToday = onToday.has(t.id), isIdea = _isIdea(t);
      const areaVar = t.area && _AREA_VAR[t.area] ? `var(${_AREA_VAR[t.area]})` : 'var(--ol-faint)';
      const dot = isToday ? 'ev-dot today' : isIdea ? 'ev-dot idea' : 'ev-dot';
      const h = _hashStr(t.id);
      el.className = `ev-it${isToday ? ' on-today' : ''}${isIdea ? ' is-idea' : ''}${t.id === _evHighlightId ? ' hilite' : ''}`;
      el.innerHTML = `<button class="ev-drift" style="animation-delay:-${h % 9}s;max-width:${Math.round(p.w)}px" onclick="event.stopPropagation();App.olOpenDetail('${t.id}', this)" title="${esc(t.title)}">
          <span class="${dot}" style="${isToday || isIdea ? '' : `background:${areaVar}`}" aria-hidden="true"></span>
          <span class="ev-title">${t.status === 'recurring' ? '↻ ' : ''}${esc(t.title)}</span>${t.effort === 'S' && !isIdea ? '<span class="ev-quick">quick</span>' : ''}
        </button>`;
      el.style.left = p.x + 'px';
      el.style.top = p.y + 'px';
      if (fresh) { itLayer.appendChild(el); el.offsetHeight; el.style.transition = ''; }
      existing.delete(t.id);
    });
    existing.forEach(el => el.remove());
    if (!items.length) lblLayer.innerHTML = `<p class="ol-empty ev-empty">Nothing here yet — type above to add.</p>`;
  }

  function _olHighlight(id) {
    _evHighlightId = id;
    _refreshEverything();
    setTimeout(() => {
      if (_evHighlightId !== id) return;
      _evHighlightId = null;
      document.querySelector(`.ev-it[data-id="${id}"]`)?.classList.remove('hilite');
    }, 1800);
  }

  // ── Dragging an item to another cluster (2026-12-16) ──
  // Dropping sets whatever the current group-by sorts on, so the item really belongs where
  // it lands: _evMovePatch gives the fields, and a target counts only if the patched task
  // would be grouped there. Facts can't be dragged: date entered, and a recurring task's
  // dates (its schedule decides its urgency bucket).
  let _evZones = [];
  let _evDragId = null, _evDragGrab = null;

  // → fields to set · 'ask' (Later needs a date we don't have) · null (can't go there)
  function _evMovePatch(t, key, today) {
    if (_evGroupOf(t, today) === key) return null;
    const rec = t.status === 'recurring';
    let p = {};
    if (key === 'Ideas') p = { urgency: 'idea', dueDate: '', effort: null };
    else {
      if (_isIdea(t)) p.urgency = null;
      if (_evMode === 'area') p.area = key === 'No area' ? null : key;
      if (_evMode === 'size') p.effort = key === 'Quick' ? 'S' : null;
      if (_evMode === 'urgency') {
        if (rec) return null;
        const n = t.dueDate ? _olDaysBetween(today, t.dueDate) : null;
        if (key === 'Now') p.urgency = 'asap';
        if (key === 'Soonish') { p.urgency = 'soonish'; if (n != null && (n < 2 || n > 7)) p.dueDate = ''; }
        if (key === 'Whenever') { p.urgency = null; p.dueDate = ''; }
        if (key === 'Later') { if (n == null || n < 8) return 'ask'; p.urgency = null; }
      }
    }
    return _evGroupOf({ ...t, ...p }, today) === key ? p : null;
  }

  function _evDragStart(e) {
    const id = e.currentTarget.dataset.id, t = Data.findItem(id);
    if (!t) { e.preventDefault(); return; }
    olCloseDetail();
    const r = e.currentTarget.getBoundingClientRect();
    _evDragId = id; _evDragGrab = { x: e.clientX - r.left, y: e.clientY - r.top };
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('application/x-gf-task', id); // not text/plain: the entry bar would take it
    // Changing the page inside dragstart can cancel the drag in Chrome.
    setTimeout(() => { if (_evDragId === id) _evShowTargets(t); }, 0);
  }

  // Clusters with nothing in them aren't laid out, so they show as chips while dragging.
  function _evShowTargets(t) {
    const canvas = document.getElementById('ev-canvas'); if (!canvas) return;
    const today = Data.localToday();
    document.querySelector(`.ev-it[data-id="${t.id}"]`)?.classList.add('dragging');
    canvas.insertAdjacentHTML('afterbegin', `<div class="ev-zones">${_evZones.map(z =>
      `<div class="ev-zone" data-key="${z.key}" style="left:${z.x}px;top:${z.y}px;width:${z.w}px;height:${z.h}px"></div>`).join('')}</div>`);
    const shown = new Set(_evZones.map(z => z.key));
    const empty = _EV_GROUPS[_evMode].filter(k => !shown.has(k) && _evMovePatch(t, k, today));
    if (empty.length) canvas.insertAdjacentHTML('afterend', `<div class="ev-empties">${empty.map(k =>
      `<div class="ev-empty-zone" data-key="${k}" ondragover="App._evDragOver(event)" ondragleave="App._evDragLeave(event)" ondrop="App._evDrop(event)">${k}</div>`).join('')}</div>`);
    if (_evMode === 'urgency' && t.status === 'recurring') _olFlash('everything', '↻ goes by its schedule — click it to change that', 3200);
    else if (_evMode === 'entered') _olFlash('everything', _isIdea(t) ? "date entered doesn't change — drop on its own date to make it a task" : "date entered doesn't change — only Ideas takes a drop", 3200);
  }

  function _evTargetKey(e) {
    const chip = e.target.closest?.('.ev-empty-zone');
    if (chip) return chip.dataset.key;
    const canvas = document.getElementById('ev-canvas'); if (!canvas) return null;
    const r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    return _evZones.find(z => x >= z.x && x < z.x + z.w && y >= z.y && y < z.y + z.h)?.key || null;
  }
  function _evMarkTarget(key) {
    document.querySelectorAll('.ev-zone, .ev-empty-zone').forEach(z => z.classList.toggle('over', z.dataset.key === key));
  }
  function _evDragOver(e) {
    const t = _evDragId && Data.findItem(_evDragId); if (!t) return;
    const key = _evTargetKey(e);
    const ok = key && _evMovePatch(t, key, Data.localToday());
    _evMarkTarget(ok ? key : null);
    if (ok) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }
  }
  function _evDragLeave(e) { if (!e.currentTarget.contains(e.relatedTarget)) _evMarkTarget(null); }
  function _evDragEnd() {
    _evDragId = null;
    document.querySelectorAll('.ev-zones, .ev-empties').forEach(el => el.remove());
    document.querySelector('.ev-it.dragging')?.classList.remove('dragging');
  }

  function _evDrop(e) {
    const t = _evDragId && Data.findItem(_evDragId), key = _evTargetKey(e);
    const today = Data.localToday();
    const p = t && key && _evMovePatch(t, key, today);
    const grab = _evDragGrab;
    _evDragEnd();
    if (!p) return;
    e.preventDefault();
    if (p === 'ask') { // nothing is saved until a date is typed
      olOpenDetail(t.id);
      const inp = document.getElementById('od-when');
      inp.focus(); inp.select();
      _odWhenHint('Later needs a date more than a week out — dec 28, in 2w…');
      return;
    }
    const before = {}; Object.keys(p).forEach(k => { before[k] = t[k]; });
    const lost = [
      _isIdea(t) && 'now a task',
      before.dueDate && p.dueDate === '' && `${GFParse.whenText({ dueDate: before.dueDate }, today)} removed`,
      key === 'Ideas' && before.effort === 'S' && 'quick removed',
    ].filter(Boolean);
    Object.assign(t, p);
    Data.upsertTask(t);
    // Glide on from where it was let go, not from its old cluster.
    const el = document.querySelector(`.ev-it[data-id="${t.id}"]`), canvas = document.getElementById('ev-canvas');
    if (el && canvas) {
      const r = canvas.getBoundingClientRect();
      el.style.transition = 'none';
      el.style.left = (e.clientX - r.left - grab.x) + 'px'; el.style.top = (e.clientY - r.top - grab.y) + 'px';
      el.offsetHeight; el.style.transition = '';
    }
    _olHighlight(t.id);
    _olFlash('everything', ['→ ' + key, ...lost].join(' · ') + '  ', 6000);
    const kh = document.querySelector('#ol-entry-everything .ol-keyhint');
    if (!kh) return;
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'ev-undo'; b.textContent = 'undo';
    b.onclick = () => {
      const cur = Data.findItem(t.id);
      if (cur) { Object.assign(cur, before); Data.upsertTask(cur); _olHighlight(cur.id); }
      _olFlash('everything', cur ? 'undone' : 'that task is gone');
    };
    kh.appendChild(b);
  }

  function _evCanvasClick(e) { if (e.target.id === 'ev-canvas') olCloseDetail(); }

  // ── Inline detail popover (Everything + Today/Offered titles) ──
  let _detailId = null;
  function olOpenDetail(id, anchorEl) {
    const t = Data.findItem(id); if (!t) return;
    _detailId = id;
    let pop = document.getElementById('ol-detail');
    if (!pop) {
      pop = document.createElement('div');
      pop.id = 'ol-detail'; pop.className = 'ol-detail'; pop.setAttribute('role', 'dialog');
      pop.setAttribute('aria-label', 'Task detail');
      pop.addEventListener('keydown', e => { if (e.key === 'Escape') olCloseDetail(); });
      document.body.appendChild(pop);
      setTimeout(() => document.addEventListener('mousedown', _olDetailOutside), 0);
    }
    pop.innerHTML = _olDetailHtml(t);
    const a = anchorEl || document.querySelector(`[data-id="${id}"] .ol-row-title, [data-id="${id}"] .ol-off-title, .ev-it[data-id="${id}"] .ev-drift`);
    const r = a ? a.getBoundingClientRect() : { left: window.innerWidth / 2 - 170, bottom: 120, top: 120 };
    const pw = 340, ph = pop.offsetHeight || 380;
    let left = Math.min(window.innerWidth - pw - 16, Math.max(16, r.left));
    let top = r.bottom + 8;
    if (top + ph > window.innerHeight - 16) top = Math.max(16, r.top - ph - 8);
    pop.style.left = left + 'px'; pop.style.top = top + 'px';
    pop.querySelector('.od-title')?.focus();
  }
  function _olDetailOutside(e) {
    const pop = document.getElementById('ol-detail');
    if (pop && !pop.contains(e.target) && !e.target.closest('.ev-drift, .ol-row-title, .ol-off-title')) olCloseDetail();
  }
  function olCloseDetail() {
    const pop = document.getElementById('ol-detail');
    if (pop) {
      if (_detailId) _odWhenSave(_detailId); // a bad value is dropped
      const ti = pop.querySelector('.od-title');
      if (ti && _detailId) _odSet(_detailId, 'title', ti.value, true);
      pop.remove();
    }
    document.removeEventListener('mousedown', _olDetailOutside);
    _detailId = null;
  }

  function _olDetailHtml(t) {
    const today = Data.localToday();
    const onToday = t.todayDate === today;
    const isRec = t.status === 'recurring';
    const chip = (label, on, call) => `<button type="button" class="ol-chip${on ? ' on' : ''}" onclick="${call}">${label}</button>`;
    return `
      <input class="od-title" value="${esc(t.title)}" aria-label="Title" onkeydown="if(event.key==='Enter')this.blur()" onchange="App._odSet('${t.id}','title',this.value)" />
      <div class="od-row"><label class="od-lab" for="od-when">when</label>
        <input id="od-when" class="od-when" value="${esc(_odWhenText(t))}" placeholder="${isRec ? 'every …' : 'asap, idea, fri, every 2w…'}" autocomplete="off" spellcheck="false"
          aria-describedby="od-when-hint" onkeydown="App._odWhenKey(event,'${t.id}')" onblur="App._odWhenSave('${t.id}')" />
        <div class="od-when-hint" id="od-when-hint" role="status" hidden></div></div>
      <div id="od-rec-slot">${_odRecHtml(t)}</div>
      <div class="od-row"><span class="od-lab">area</span><div class="od-chips">
        ${Data.AREAS.map(a => chip(a, t.area === a, `App._odSet('${t.id}','area','${a}')`)).join('')}
        ${chip('none', !t.area, `App._odSet('${t.id}','area','')`)}
      </div></div>
      <textarea class="od-notes" placeholder="notes" aria-label="Notes" onchange="App._odSet('${t.id}','notes',this.value)">${esc(t.notes || '')}</textarea>
      <div class="od-actions">
        ${onToday ? `<button type="button" class="od-btn" onclick="App._odToday('${t.id}',false)">on Today · take off</button>`
          : `<button type="button" class="od-btn primary" onclick="App._odToday('${t.id}',true)">add to Today</button>`}
        <span class="od-del" id="od-del"><button type="button" class="od-link danger" onclick="App._odDelAsk('${t.id}')">delete</button></span>
      </div>`;
  }

  function _odSet(id, field, val, silent) {
    const t = Data.findItem(id); if (!t) return;
    if (field === 'title') { val = (val || '').trim(); if (!val || val === t.title) return; }
    if (field === 'area') val = val || null;
    if ((t[field] ?? '') === (val ?? '')) return;
    t[field] = val;
    Data.upsertTask(t);
    if (silent) { _olRefreshLists(); return; }
    if (field !== 'notes' && field !== 'title') {
      const pop = document.getElementById('ol-detail');
      if (pop) { const notes = pop.querySelector('.od-notes')?.value; pop.innerHTML = _olDetailHtml(t); if (notes != null) pop.querySelector('.od-notes').value = notes; }
    }
    _olRefreshLists();
  }
  function _odToday(id, on) {
    if (on) Data.pullToToday(id, _olPullMeta(id, olView === 'everything' ? 'everything' : 'detail'));
    else Data.sendBack(id);
    const t = Data.findItem(id);
    const pop = document.getElementById('ol-detail');
    if (pop && t) pop.innerHTML = _olDetailHtml(t);
    _olRefreshLists();
  }

  // ── "when" field (2026-12-16): the entry bar's step 2 for an existing task. The value
  // replaces urgency + dueDate + quick. Recurring tasks take only every … (± quick), so
  // clearing the field can't silently end a series.
  function _odWhenText(t) {
    let cadence = '';
    if (t.status === 'recurring' && _recurHasRule(t)) { cadence = _olCadence(t); if (!/^every /.test(cadence)) cadence = 'every ' + cadence; }
    const rec = t.status === 'recurring';
    return GFParse.whenText({ urgency: rec ? null : t.urgency, dueDate: rec ? '' : t.dueDate, cadence, quick: t.effort === 'S' }, Data.localToday());
  }
  function _recurHasRule(t) { return t.recurrence === 'rolling' || !!(t.recurrenceWeekdays?.length || t.recurrenceMonthDay); }
  function _recurRuleKey(t) {
    return JSON.stringify(t.recurrence === 'rolling' ? ['r', t.recurrenceIntervalN || 1, t.recurrenceIntervalUnit || 'days']
      : ['a', t.recurrenceWeekdays || [], t.recurrenceNth || [], t.recurrenceMonthDay || null]);
  }
  function _odRecHtml(t) {
    if (t.status !== 'recurring') return '';
    return `<div class="od-row od-rec"><span>↻ ${esc(_olCadence(t))} · ${esc(_olRecurWhen(t).replace(/^↻ /, ''))}</span>
        <button type="button" class="od-link" onclick="App.olCloseDetail();App.openRecurringModal('${t.id}')">edit recurrence…</button></div>`;
  }
  function _odWhenHint(msg) {
    const h = document.getElementById('od-when-hint'); if (!h) return;
    h.textContent = msg || ''; h.hidden = !msg;
  }
  function _odWhenKey(e, id) {
    const inp = e.target;
    if (e.isComposing) return;
    if (e.key === 'Enter') { e.preventDefault(); if (_odWhenSave(id)) inp.blur(); }
    else if (e.key === 'Escape' && inp.value !== inp.defaultValue) { // revert first; a second Esc closes
      e.preventDefault(); e.stopPropagation();
      inp.value = inp.defaultValue; _odWhenHint('');
    }
  }
  // Returns false (nothing saved, hint shown) on input that doesn't apply.
  function _odWhenSave(id) {
    const inp = document.getElementById('od-when'), t = Data.findItem(id);
    if (!inp || !t || _detailId !== id) return true; // a late blur from a replaced popover
    const raw = inp.value.trim();
    if (raw === inp.defaultValue) { inp.value = raw; _odWhenHint(''); return true; }
    const isRec = t.status === 'recurring';
    const w = /^none$/i.test(raw) ? {} : GFParse.parseWhen(raw, Data.localToday()) || {};
    if (w.invalid || _isLogWhen(w)) { _odWhenHint("didn't catch that — try asap, soonish, quick, idea, fri, every 2w"); return false; }
    // (an anchored task with no rule has no cadence to show, so quick / empty is its whole value)
    if (isRec && !w.recur && (_recurHasRule(t) || w.urgency || w.dueDate || w.idea)) { _odWhenHint('this repeats — use every …, or edit recurrence'); return false; }
    t.effort = w.quick ? 'S' : null;
    if (w.recur) {
      if (!isRec || _recurRuleKey(w.recur) !== _recurRuleKey(t)) { // same cadence → keep its next date
        Object.assign(t, {
          dueDate: '', scheduledDate: '', recurrenceWeekdays: null, recurrenceNth: null, recurrenceMonthDay: null,
          recurrenceIntervalN: null, recurrenceIntervalUnit: null,
        }, w.recur, {
          status: 'recurring', urgency: null, recurrenceSeriesId: (isRec && t.recurrenceSeriesId) || t.id,
          recurrenceLeadDays: isRec ? t.recurrenceLeadDays ?? w.recur.recurrenceLeadDays : w.recur.recurrenceLeadDays,
          recurrenceAlternate: isRec && w.recur.recurrence === 'rolling' ? t.recurrenceAlternate || null : null,
        });
      }
    } else if (!isRec) {
      t.urgency = w.idea ? 'idea' : w.urgency || null;
      t.dueDate = w.dueDate || '';
    }
    Data.upsertTask(t);
    // Patch in place: a blur fires between mousedown and click, so rebuilding the popover
    // here would swallow the click on whatever button the user was pressing.
    inp.defaultValue = inp.value = _odWhenText(t);
    _odWhenHint('');
    const slot = document.getElementById('od-rec-slot');
    const line = slot?.querySelector('.od-rec span');
    if (line && t.status === 'recurring') line.textContent = `↻ ${_olCadence(t)} · ${_olRecurWhen(t).replace(/^↻ /, '')}`;
    else if (slot) slot.innerHTML = _odRecHtml(t);
    _olRefreshLists();
    return true;
  }
  function _odDelAsk(id) {
    const z = document.getElementById('od-del'); if (!z) return;
    z.innerHTML = `<span class="od-confirm">delete for good?</span>
      <button type="button" class="od-link danger" onclick="App._odDel('${id}')">yes</button>
      <button type="button" class="od-link" onclick="App.olOpenDetail('${id}')">no</button>`;
  }
  function _odDel(id) {
    _detailId = null;
    document.getElementById('ol-detail')?.remove();
    document.removeEventListener('mousedown', _olDetailOutside);
    Data.deleteItem(id);
    _olRefreshLists();
  }

  // ── Keyboard shortcuts (desktop only) ──
  // The one key map. A combo is the physical key's `e.code` (KeyT, Slash, Enter, Space,
  // Escape…), prefixed with the held modifiers in a fixed order: 'mod+' (⌘/Ctrl),
  // 'alt+' (⌥/Alt), 'shift+' — see _keyCombo. Matching on e.code, not e.key, because on
  // a Mac ⌥+letter types a special character and ⌥E/⌥N/⌥U/⌥I are dead keys.
  // ⌥ combos also fire while the entry bar has focus (it autofocuses on Today and
  // Everything); plain keys (Space/Esc) only when nothing editable has focus.
  // Scopes: 'global' (no session, or the main window during a pop-out session) and
  // 'focus' (a session: the PiP document or the fallback overlay — plain Space/Esc only
  // there; from the main window during a pop-out session only the ⌥ focus combos fire).
  // The cheat sheet renders from this list.
  const SHORTCUTS = [
    { scope: 'global',  keys: ['alt+KeyT'],  action: 'today',      label: 'Today' },
    { scope: 'global',  keys: ['alt+KeyE'],  action: 'everything', label: 'Everything (zoom out)' },
    { scope: 'global',  keys: ['alt+KeyL'],  action: 'log',        label: 'Log' },
    { scope: 'global',  keys: ['alt+KeyS'],  action: 'start',      label: 'Start what\'s typed in the bar (match or new, top of Today), else Today item 1' },
    { scope: 'global',  keys: ['alt+shift+KeyS'], action: 'startFlow', label: 'Same, in flow (no breaks)' },
    { scope: 'global',  keys: ['alt+Slash'], action: 'help',       label: 'Show / hide this list' },
    { scope: 'focus',   keys: ['Space'],     action: 'playPause',  label: 'Pause / resume (start the next segment at a boundary)' },
    { scope: 'focus',   keys: ['Escape'],    action: 'back',       label: 'Back to Today' },
    { scope: 'focus',   keys: ['alt+Enter'], action: 'done',       label: 'Done' },
    { scope: 'focus',   keys: ['alt+KeyW'],  action: 'flow',       label: 'Flow on / off (no breaks; off restarts at 5 min)' },
    { scope: 'focus',   keys: ['alt+KeyF'],  action: 'float',      label: 'Raise the focus window (reopen it if closed)', pip: true },
  ];
  const _HELP_KEY = SHORTCUTS.find(s => s.action === 'help').keys[0];
  // Entry-bar syntax for the cheat sheet: [what you type, what it does].
  const _ENTRY_SYNTAX = [
    ['asap · soonish (s)', 'priority (step 2, or trailing in the title)'],
    ['asap by fri · soonish dec 4', 'priority and a date together'],
    ['fri · dec 4 · 12/4 · in 3d · tomorrow', 'a by-date (step 2, or "by …" in the title)'],
    ['every 5d · every 2w · every month', 'repeat, counted from when it\'s done'],
    ['every mon thu · every 15th', 'repeat on fixed days'],
    ['every 2nd and 4th mon · every last fri', 'repeat on certain weeks of the month'],
    ['quick (q) · asap quick · q fri', 'a quick win — stacks with priority, a date or every … (or trailing "quick" in the title)'],
    ['idea (i) · idea: …', 'the lowest priority — an idea → Everything, and "ideas" in Offered'],
    ['#amd · #r', 'area inline (step 3: r, a, e, h, c)'],
    ['block', 'start a time block now, in flow — logged when it ends, never a task'],
    ['block 45m · block 1h30', 'log a block you already did, today'],
    ['done · done 1h', 'log a finished task straight to the Log, today'],
    ['45m · 90m · 1h · 1.5h · 1 hour', 'durations'],
  ];
  const _IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  let _shortcutsOpen = false;
  let _shortcutsReturnFocus = null; // the element to give focus back to when the sheet closes

  function _keyCombo(e) {
    return ((e.metaKey || e.ctrlKey) ? 'mod+' : '') + (e.altKey ? 'alt+' : '') + (e.shiftKey ? 'shift+' : '') + (e.code || '');
  }
  // The fallback overlay (or its post-Done card) is covering the main window.
  function _focusOpen() { return !!((_focusId && _overlayShown()) || _focusHandoff); }
  function _isTypingTarget(el) {
    if (!el || !el.tagName) return false;
    return /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable;
  }
  // Something else owns the keyboard: recurring modal / confirm overlays (#modal-root),
  // or the inline detail popover.
  function _overlayOpen() {
    return !!(document.getElementById('modal-root')?.innerHTML.trim() || document.getElementById('ol-detail'));
  }

  // Hold ⌥ (alone) for _HINT_DELAY ms → faint key labels on the controls they trigger
  // (body.kbd-hints + data-kbd on every [data-sc]). Any other key, letting go of ⌥, or
  // leaving the window hides them; the delay keeps a quick ⌥T from flashing them.
  const _HINT_DELAY = 400;
  let _hintTimer = null;
  function _showKbdHints() {
    _hintTimer = null;
    if (_isMobile() || _overlayOpen() || _shortcutsOpen) return;
    document.querySelectorAll('[data-sc]').forEach(el => {
      const sc = SHORTCUTS.find(s => s.action === el.dataset.sc);
      if (sc) el.dataset.kbd = _comboText(sc.keys[0]);
    });
    document.body.classList.add('kbd-hints');
  }
  function _hideKbdHints() {
    clearTimeout(_hintTimer); _hintTimer = null;
    document.body.classList.remove('kbd-hints');
  }
  function _onShortcutKeyUp(e) {
    if (e.key === 'Alt') _hideKbdHints();
    if (_swallow && e.code === _swallow.code) _swallow.until = Math.min(_swallow.until, performance.now() + 100);
  }

  // Mac Chrome delivers ⌥+key text (†, ß…) and dead-key accents (⌥E ´, ⌥U ¨…) to the
  // field through the IME, separately from keydown — preventDefault can't stop it, and
  // a view switch has just focused the new view's entry bar mid-keystroke. So for a
  // short window after an ⌥ shortcut, text arriving in an entry bar is cancelled
  // (beforeinput) or reverted to the entry state (input / composition). The window
  // ends on the shortcut key's keyup (+100ms), the next real keydown, or after 1s.
  let _swallow = null; // { code, until }
  function _swallowing(t) {
    if (!_swallow || !t || !t.classList || !t.classList.contains('ol-input')) return false;
    if (performance.now() > _swallow.until) { _swallow = null; return false; }
    return true;
  }
  function _entryCtxOf(el) { return (el.id || '').replace('ol-input-', ''); }
  function _revertEntry(el) { const ctx = _entryCtxOf(el); if (_entry[ctx]) { el.value = ''; _entrySync(ctx); } }
  function _onStrayBeforeInput(e) {
    if (!_swallowing(e.target)) return;
    if (e.cancelable) e.preventDefault();
  }
  function _onStrayInput(e) {
    if (!_swallowing(e.target)) return;
    e.stopImmediatePropagation(); // keep _olInput from writing the stray char into _entry
    _revertEntry(e.target);
  }
  function _onStrayComposition(e) {
    if (!_swallowing(e.target)) return;
    e.stopImmediatePropagation();
    const el = e.target;
    _swallow.until = performance.now() + 1000; // cover the commit that ending it fires
    setTimeout(() => { // end the dead-key composition, then put the text back
      el.blur(); el.focus({ preventScroll: true }); _revertEntry(el);
    }, 0);
  }

  function _onShortcutKey(e) {
    if (e.key === 'Alt' && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      if (!e.repeat && !_hintTimer && !document.body.classList.contains('kbd-hints')) _hintTimer = setTimeout(_showKbdHints, _HINT_DELAY);
      return;
    }
    _hideKbdHints();
    if (_swallow && e.code !== _swallow.code && !e.repeat) _swallow = null; // real typing resumes
    if (e.defaultPrevented || e.isComposing || _isMobile() || _overlayOpen()) return;
    const combo = _keyCombo(e);
    // Plain keys never fire from an editable field; ⌥ combos do (the entry bar autofocuses).
    if (_isTypingTarget(e.target) && !combo.startsWith('alt+')) return;
    if (_shortcutsOpen) {
      if (combo === 'Escape' || combo === _HELP_KEY) { e.preventDefault(); toggleShortcuts(false); }
      return;
    }
    // Which surface the key came from: the PiP document, the overlay, or Today.
    const fromPip = !!(_pipWin && e.target && e.target.ownerDocument === _pipWin.document);
    const plain = !combo.startsWith('alt+');
    let scopes;
    if (fromPip || _focusOpen()) scopes = ['focus'];
    else if (_focusId) scopes = plain ? ['global'] : ['focus', 'global']; // pop-out session, key on Today
    else scopes = ['global'];
    let sc = null;
    for (const scope of scopes) { sc = SHORTCUTS.find(s => s.scope === scope && s.keys.includes(combo)); if (sc) break; }
    if (!sc || (sc.pip && !_pipSupported)) return;
    e.preventDefault(); // also on repeats, so a held ⌥T never types into the entry bar
    if (e.altKey) _swallow = { code: e.code, until: performance.now() + 1000 };
    if (e.repeat) return;
    _runShortcut(sc.action);
  }

  function _runShortcut(action) {
    const handoff = _focusHandoff && !_focusId;
    switch (action) {
      case 'today': case 'everything': case 'log': olGo(action); break;
      case 'start': { if (_olStartFromBar(false)) break; const first = Data.todayList()[0]; if (first) olStart(first.id); break; }
      case 'startFlow': { if (_olStartFromBar(true)) break; const first = Data.todayList()[0]; if (first) startTask(first.id, { flow: true }); break; }
      case 'help': toggleShortcuts(); break;
      case 'playPause': {
        if (handoff || !_focusId) break;
        if (!timerTask || timerTask.id !== _focusId) activateTask(_focusId);
        else if (timerAtBoundary) startNextSegment();
        else timerTogglePlay();
        break;
      }
      case 'back': handoff ? focusBackToToday() : removeFromDoing(); break;
      case 'done': if (!handoff && _focusId) markDoingDone(); break;
      case 'flow': if (!handoff && _focusId) toggleFlow(); break;
      case 'float': if (!handoff) focusRaise(); break;
    }
  }

  function _codeLabel(code) {
    if (code.startsWith('Key') || code.startsWith('Digit')) return code.replace(/^(Key|Digit)/, '');
    return { Slash: '/', Escape: 'Esc', Space: 'Space', Enter: 'Enter' }[code] || code;
  }
  function _comboParts(c) {
    return c.split('+').map(p => p === 'mod' ? (_IS_MAC ? '⌘' : 'Ctrl') : p === 'alt' ? (_IS_MAC ? '⌥' : 'Alt')
      : p === 'shift' ? (_IS_MAC ? '⇧' : 'Shift') : _codeLabel(p));
  }
  function _comboLabel(c) { return _comboParts(c).map(k => `<kbd>${esc(k)}</kbd>`).join(' '); }
  // Plain-text form for the header hint, e.g. "⌥/" on a Mac, "Alt+/" elsewhere.
  function _comboText(c) { return _comboParts(c).join(_IS_MAC ? '' : '+'); }

  function toggleShortcuts(force) {
    const open = force === undefined ? !_shortcutsOpen : !!force;
    _shortcutsOpen = open;
    document.getElementById('ol-shortcuts')?.remove();
    if (!open) {
      // Give the entry bar its focus back (if it had it), so typing just continues.
      const back = _shortcutsReturnFocus; _shortcutsReturnFocus = null;
      if (back && back.isConnected && !_focusOpen()) back.focus({ preventScroll: true });
      return;
    }
    // Take focus out of the entry bar while the sheet is up, so a plain Esc closes the
    // sheet instead of clearing what's typed.
    const a = document.activeElement;
    _shortcutsReturnFocus = a && _isTypingTarget(a) ? a : null;
    if (_shortcutsReturnFocus) a.blur();
    const rows = scope => SHORTCUTS.filter(s => scope.includes(s.scope) && (!s.pip || _pipSupported))
      .map(s => `<div class="ks-row"><span class="ks-keys">${s.keys.map(_comboLabel).join(' <span class="ks-or">or</span> ')}</span><span class="ks-label">${esc(s.label)}</span></div>`).join('');
    const el = document.createElement('div');
    el.id = 'ol-shortcuts'; el.className = 'ks-overlay';
    el.innerHTML = `
      <div class="ks-card" role="dialog" aria-label="Keyboard shortcuts">
        <p class="ks-head">Keyboard shortcuts</p>
        ${rows(['global'])}
        <p class="ks-sub">In Focus</p>
        ${rows(['focus'])}
        <p class="ks-sub">Entry bar</p>
        ${_ENTRY_SYNTAX.map(([k, v]) => `<div class="ks-row"><span class="ks-keys ks-syn">${esc(k)}</span><span class="ks-label">${esc(v)}</span></div>`).join('')}
        <p class="ks-foot">${_IS_MAC ? '⌥' : 'Alt'} shortcuts work while you're typing. In the entry bar: Tab steps (title → priority/date → area) · Enter saves · Shift+Enter → Today · Esc clears.</p>
      </div>`;
    el.addEventListener('mousedown', ev => { if (ev.target === el) toggleShortcuts(false); });
    document.body.appendChild(el);
  }

  // ── Modal shell (used by the recurring modal) ──
  function _showModal(content, itemId) {
    openItemId = itemId || null;
    const root = document.getElementById('modal-root');
    root.innerHTML = `<div class="modal-overlay" id="moverlay"><div class="modal">${content}</div></div>`;
    document.getElementById('moverlay').addEventListener('click', e => {
      if (e.target.id === 'moverlay') { openItemId = null; root.innerHTML = ''; }
    });
  }

  // ── Helpers ──
  function _today() { return Data.localToday(); } // local date (never toISOString → UTC)
  function _daysDiff(ds) { if (!ds) return 0; return Math.floor((new Date() - new Date(ds + 'T00:00:00')) / 86400000); }
  function _fmtDate(ds) { if (!ds) return ''; return new Date(ds+'T00:00:00').toLocaleDateString('en-US', { month:'short', day:'numeric' }); }
  function _ymd(d) {
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  }
  function esc(str) {
    if (!str) return '';
    return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  return {
    get _initialized() { return _initialized; },
    set _initialized(v) { _initialized = v; },
    init,
    // Recurring
    openRecurringModal, _recurModalSetType, _recurModalToggleRule, _recurModalRuleTypeChange, _recurModalDaysChanged, _recurModalToggleAlt,
    _closeRecurModal, _saveRecurModal,
    completeRecurringToday, openRecurLogDate, _closeRecurLogDate, _confirmRecurLogDate,
    _showDelConfirm, _resetDelZone, _deleteItem,
    // Focus
    toggleShortcuts,
    startTask, activateTask, timerTogglePlay, startNextSegment, skipSegment, toggleFlow,
    openFocusPip, closeFocusPip, focusRaise, removeFromDoing, markDoingDone, focusBackToToday,
    // One List (desktop)
    olGo, olDone, olSendBack, olPull, olStart, olOpenDetail, olCloseDetail, olHideOffer, olShowOffer, olOfferAll, olFilter,
    _olDragStart, _olDragEnd, _olListDragOver, _olDrop, _olKey, _olInput, _olChip, _olDupKeep, _olDupOpen,
    evMode, _evCanvasClick, _evDragOver, _evDragLeave, _evDrop, _odSet, _odToday, _odWhenKey, _odWhenSave, _odDelAsk, _odDel,
    logWeek, logRestore, logEditMin, logEditArea, logDelAsk, logDel,
    // Phone
    _phCapOpen, _phCapClose, _phCapSave, _phCapChip, _phCapPickDate, _phCapTouchStart, _phCapTouchMove, _phCapTouchEnd, _phDone, _phTouchStart, _phTouchMove, _phTouchEnd,
    _phGo, _phLogWeek, _phSheetToggle, _phSheetTouchStart, _phSheetTouchMove, _phSheetTouchEnd, _phPull, _phOfferMore,
  };
})();

// App.init() is called by auth.js once a valid session is confirmed.
// Do NOT add a DOMContentLoaded auto-init here — auth.js owns that gate.
