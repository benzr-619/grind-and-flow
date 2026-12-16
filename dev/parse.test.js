// dev/parse.test.js — unit tests for parse.js (the entry-bar parser).
//   node dev/parse.test.js
// Fixed "today" = Wed 2026-11-25 so results are deterministic.
const assert = require('assert');
const P = require('../parse.js');
const T = '2026-11-25'; // Wednesday

let n = 0;
function eq(actual, expected, label) {
  assert.deepStrictEqual(actual, expected, label);
  n++;
}

// ── parseWhen: urgency ──
eq(P.parseWhen('asap', T), { urgency: 'asap', label: 'asap' }, 'asap');
eq(P.parseWhen('a', T).urgency, 'asap', 'a → asap');
eq(P.parseWhen('soonish', T), { urgency: 'soonish', label: 'soonish' }, 'soonish');
eq(P.parseWhen('s', T).urgency, 'soonish', 's → soonish');
eq(P.parseWhen('S', T).urgency, 'soonish', 'S case-insensitive');
eq(P.parseWhen('soon', T).urgency, 'soonish', 'soon → soonish');
eq(P.parseWhen('sat', T).dueDate, '2026-11-28', 'sat is still a weekday, not soonish');
eq(P.parseWhen('su', T).dueDate, '2026-11-29', 'su is still Sunday');
eq(P.parseWhen('whenever', T).invalid, true, 'whenever retired');
eq(P.parseWhen('w', T).invalid, true, 'w retired');
eq(P.parseWhen('no rush', T).invalid, true, 'no rush retired');
eq(P.parseWhen('n', T).invalid, true, 'n retired');
eq(P.parseWhen('norush', T).invalid, true, 'norush retired');
eq(P.parseWhen('wed', T).dueDate, '2026-11-25', 'wed is a weekday');
eq(P.parseWhen('every 2w', T).recur.recurrenceIntervalUnit, 'weeks', 'every 2w unaffected by w');
eq(P.parseWhen('', T), null, 'empty → null');
eq(P.parseWhen('i', T), { idea: true, label: 'idea' }, 'i → idea');
eq(P.parseWhen('idea', T), { idea: true, label: 'idea' }, 'idea');
eq(P.parseWhen('IDEA', T).idea, true, 'idea case-insensitive');
eq(P.parseWhen('in 3d', T).idea, undefined, 'in 3d is not an idea');
eq(P.parseWhen('in 2w', T).dueDate, '2026-12-09', 'in 2w still a date');
eq(P.parseWhen('ideas', T).invalid, true, 'longer than idea → date parser (invalid)');

// ── parseWhen: dates ──
eq(P.parseWhen('fri', T).dueDate, '2026-11-27', 'fri → this Friday');
eq(P.parseWhen('friday', T).dueDate, '2026-11-27', 'friday');
eq(P.parseWhen('wed', T).dueDate, '2026-11-25', 'same weekday → today');
eq(P.parseWhen('next wed', T).dueDate, '2026-12-02', 'next wed → a week out');
eq(P.parseWhen('mon', T).dueDate, '2026-11-30', 'mon → next Monday');
eq(P.parseWhen('dec 4', T).dueDate, '2026-12-04', 'dec 4');
eq(P.parseWhen('December 4th', T).dueDate, '2026-12-04', 'December 4th');
eq(P.parseWhen('4 dec', T).dueDate, '2026-12-04', '4 dec');
eq(P.parseWhen('12/4', T).dueDate, '2026-12-04', '12/4');
eq(P.parseWhen('by dec 4', T).dueDate, '2026-12-04', 'by prefix');
eq(P.parseWhen('jan 10', T).dueDate, '2027-01-10', 'jan rolls to next year');
eq(P.parseWhen('nov 20', T).dueDate, '2026-11-20', 'recent past stays this year (overdue)');
eq(P.parseWhen('tomorrow', T).dueDate, '2026-11-26', 'tomorrow');
eq(P.parseWhen('in 3d', T).dueDate, '2026-11-28', 'in 3d');
eq(P.parseWhen('2w', T).dueDate, '2026-12-09', '2w');
eq(P.parseWhen('dec 4', T).label, 'by Dec 4', 'date label');
eq(P.parseWhen('feb 30', T).invalid, true, 'impossible date → invalid');
eq(P.parseWhen('blah', T), { invalid: true, label: 'blah' }, 'gibberish → invalid');

// ── parseWhen: recurrence ──
const r5 = P.parseWhen('every 5d', T).recur;
eq([r5.recurrence, r5.recurrenceIntervalN, r5.recurrenceIntervalUnit, r5.scheduledDate], ['rolling', 5, 'days', '2026-11-30'], 'every 5d → rolling');
const r2w = P.parseWhen('every 2w', T).recur;
eq([r2w.recurrence, r2w.recurrenceIntervalN, r2w.recurrenceIntervalUnit], ['rolling', 2, 'weeks'], 'every 2w');
const rm = P.parseWhen('every month', T).recur;
eq([rm.recurrence, rm.recurrenceIntervalN, rm.recurrenceIntervalUnit, rm.scheduledDate], ['rolling', 1, 'months', '2026-12-25'], 'every month');
eq(P.parseWhen('every 3 months', T).recur.recurrenceIntervalN, 3, 'every 3 months');
eq(P.parseWhen('every other week', T).recur.recurrenceIntervalN, 2, 'every other week');
const rMon = P.parseWhen('every mon', T).recur;
eq([rMon.recurrence, rMon.recurrenceWeekdays, rMon.dueDate], ['anchored', [0], '2026-11-30'], 'every mon → anchored');
const rMT = P.parseWhen('every mon thu', T).recur;
eq([rMT.recurrenceWeekdays, rMT.dueDate], [[0, 3], '2026-11-26'], 'every mon thu → soonest Thu');
const r15 = P.parseWhen('every 15th', T).recur;
eq([r15.recurrence, r15.recurrenceMonthDay, r15.dueDate], ['anchored', 15, '2026-12-15'], 'every 15th');
eq(P.parseWhen('every 25th', T).recur.dueDate, '2026-11-25', 'every 25th → today');
eq(P.parseWhen('every 31st', T).recur.dueDate, '2026-11-30', 'every 31st clamps to month end');
eq(P.parseWhen('every 5d', T).label, '↻ every 5 days', 'recur label');

// ── parseDuration / block / done (2026-11-29) ──
eq(P.parseDuration('45m'), 2700, '45m');
eq(P.parseDuration('90m'), 5400, '90m');
eq(P.parseDuration('1h'), 3600, '1h');
eq(P.parseDuration('1h30'), 5400, '1h30');
eq(P.parseDuration('1h 30m'), 5400, '1h 30m');
eq(P.parseDuration('1.5h'), 5400, '1.5h');
eq(P.parseDuration('1 hour'), 3600, '1 hour');
eq(P.parseDuration('2 hours'), 7200, '2 hours');
eq(P.parseDuration('45 minutes'), 2700, '45 minutes');
eq(P.parseDuration('45 min'), 2700, '45 min');
eq(P.parseDuration('1:30'), 5400, '1:30');
eq(P.parseDuration('45'), 2700, 'bare number = minutes');
eq(P.parseDuration('0m'), null, '0m → null');
eq(P.parseDuration('soon'), null, 'gibberish → null');
eq(P.parseDuration(''), null, 'empty → null');
eq(P.fmtDuration(5400), '1h 30m', 'fmt 1h 30m');
eq(P.fmtDuration(3600), '1h', 'fmt 1h');
eq(P.fmtDuration(2700), '45m', 'fmt 45m');
eq(P.parseWhen('block', T), { block: true, label: 'block' }, 'block → live');
eq(P.parseWhen('Block', T).block, true, 'block case-insensitive');
eq(P.parseWhen('block 45m', T), { block: true, seconds: 2700, label: 'block · 45m' }, 'block 45m → past');
eq(P.parseWhen('block 1h30', T).seconds, 5400, 'block 1h30');
eq(P.parseWhen('block 1 hour', T).seconds, 3600, 'block 1 hour');
eq(P.parseWhen('block xyz', T).invalid, true, 'block + bad duration → invalid');
eq(P.parseWhen('done', T), { done: true, seconds: 0, label: 'done' }, 'done → 0s');
eq(P.parseWhen('done 45m', T), { done: true, seconds: 2700, label: 'done · 45m' }, 'done 45m');
eq(P.parseWhen('done 1.5h', T).label, 'done · 1h 30m', 'done 1.5h label');
eq(P.parseWhen('done soon', T).invalid, true, 'done + bad duration → invalid');
eq(P.parseWhen('blocks', T).invalid, true, 'blocks is not block');
eq(P.parseTitle('fix the block', T).when, null, 'block in a title is just a word');

// ── parseArea ──
eq(P.parseArea('r'), 'Research', 'r');
eq(P.parseArea('a'), 'AMD', 'a');
eq(P.parseArea('e'), 'EDBA', 'e');
eq(P.parseArea('h'), 'Home', 'h');
eq(P.parseArea('HOME'), 'Home', 'case-insensitive');
eq(P.parseArea('#amd'), 'AMD', '#amd');
eq(P.parseArea('c'), 'Clinical', 'c');
eq(P.parseArea('cl'), 'Clinical', 'cl');
eq(P.parseArea('clin'), 'Clinical', 'clin');
eq(P.parseArea('Clinical'), 'Clinical', 'clinical');
eq(P.parseArea('#clinical'), 'Clinical', '#clinical');
eq(P.parseArea('clinicals'), null, 'longer than clinical');
eq(P.parseArea('r'), 'Research', 'r still Research');
eq(P.parseArea('e'), 'EDBA', 'e still EDBA');
eq(P.parseTitle('see pt follow-up #clinical', T).area, 'Clinical', 'inline #clinical');
eq(P.parseTitle('see pt follow-up #c', T).area, 'Clinical', 'inline #c');
// block / done entries take the new area at step 3
eq(P.parseWhen('block', T).block, true, 'block → step 2');
eq(P.parseArea('c'), 'Clinical', 'block → c');
eq(P.parseWhen('done 45m', T).seconds, 2700, 'done 45m → step 2');
eq(P.parseArea('clinical'), 'Clinical', 'done 45m → clinical');
eq(P.parseArea('x'), null, 'no match');
eq(P.parseArea(''), null, 'empty');

// ── parseTitle (inline shortcuts) ──
eq(P.parseTitle('Reply to cardiology #amd asap', T), { title: 'Reply to cardiology', isIdea: false, area: 'AMD', when: { urgency: 'asap', label: 'asap' } }, '#area + asap');
eq(P.parseTitle('idea: stats series #research', T).isIdea, true, 'idea: prefix');
eq(P.parseTitle('idea: stats series #research', T).title, 'stats series', 'idea: title stripped');
eq(P.parseTitle('Idea:x', T).isIdea, true, 'idea: case/spacing');
eq(P.parseTitle('idea: grant pitch by dec 4', T).isIdea, true, 'idea: + trailing date → still idea');
eq(P.parseTitle('idea: grant pitch by dec 4', T).title, 'grant pitch', 'idea: + date title stripped');
eq(P.parseTitle('idea: grant pitch by dec 4', T).when.dueDate, '2026-12-04', 'idea: + date parsed (app ignores it)');
eq(P.parseTitle('new idea board by fri', T).isIdea, false, '"idea" mid-title is not the prefix');
eq(P.parseTitle('draft grant by dec 4', T).when.dueDate, '2026-12-04', 'by date');
eq(P.parseTitle('draft grant by dec 4', T).title, 'draft grant', 'by date stripped');
eq(P.parseTitle('reorganize closet soonish', T).when.urgency, 'soonish', 'trailing soonish');
eq(P.parseTitle('reorganize closet soonish', T).title, 'reorganize closet', 'trailing soonish stripped');
eq(P.parseTitle('reorganize closet whenever', T).when, null, 'trailing whenever no longer parsed');
eq(P.parseTitle('reorganize closet whenever', T).title, 'reorganize closet whenever', 'whenever stays in the title');
eq(P.parseTitle('clean fountain every 5d #home', T).when.recur.recurrenceIntervalN, 5, 'every in title');
eq(P.parseTitle('clean fountain every 5d #home', T).area, 'Home', 'area with every');
eq(P.parseTitle('pay rent every 1st', T).when.recur.recurrenceMonthDay, 1, 'every 1st in title');
eq(P.parseTitle('#1 priority thing', T).title, '#1 priority thing', 'non-area # kept');
eq(P.parseTitle('Write by the lake', T).title, 'Write by the lake', '"by" without a date kept');
eq(P.parseTitle('asap', T).title, 'asap', 'never strip to empty');

// ── nth-weekday recurrence: "every 2nd and 4th mon" (2026-11-26) ──
// Nov 2026 has 5 Mondays (2 9 16 23 30); Dec 2026 Mondays 7 14 21 28; Jan 2027 4 11 18 25.
const nth = q => P.parseWhen(q, T).recur;
eq(nth('every 2nd and 4th mon'), { recurrence: 'anchored', recurrenceWeekdays: [0], recurrenceNth: [2, 4], recurrenceMonthDay: null, recurrenceLeadDays: 1, dueDate: '2026-12-14' }, '2nd and 4th mon → Dec 14');
eq(P.parseWhen('every 2nd and 4th mon', T).label, '↻ 2nd & 4th Mon', 'nth label');
eq(nth('every 2st and 4rd monday').recurrenceNth, [2, 4], 'typo suffixes 2st / 4rd');
eq(nth('every 2th & 4nd mon').recurrenceNth, [2, 4], 'any suffix');
eq(nth('every 2 4 mon').recurrenceNth, [2, 4], 'bare digits');
eq(nth('every 4th and 2nd mon').recurrenceNth, [2, 4], 'ordinals sorted');
eq(nth('every 2nd & 4th monday').dueDate, '2026-12-14', '& + full weekday name');
eq(nth('every 1st, 3rd tue'), { recurrence: 'anchored', recurrenceWeekdays: [1], recurrenceNth: [1, 3], recurrenceMonthDay: null, recurrenceLeadDays: 1, dueDate: '2026-12-01' }, '1st, 3rd tue → Dec 1');
eq(P.parseWhen('every 1st, 3rd & last tue', T).label, '↻ 1st, 3rd & last Tue', 'three-ordinal label');
eq(nth('every last fri').recurrenceNth, [-1], 'last → -1');
eq(nth('every last fri').dueDate, '2026-11-27', 'last fri of Nov 2026 = Nov 27');
eq(P.parseWhen('every last fri', T).label, '↻ last Fri', 'last label');
eq(nth('every last mon').dueDate, '2026-11-30', 'last mon in a 5-Monday month = the 5th');
eq(nth('every 4th mon').dueDate, '2026-12-28', '4th mon of Nov (23) already past → Dec 28');
eq(P.parseWhen('every 2nd mon', '2026-12-14').recur.dueDate, '2026-12-14', 'due date is on-or-after today');
eq(nth('every 2w').recurrence, 'rolling', 'every 2w still rolling');
eq(nth('every 15th').recurrenceMonthDay, 15, 'every 15th still a month day');
eq(nth('every mon thu').recurrenceNth, undefined, 'plain weekdays: no nth');
eq(P.parseWhen('every 2nd 4th', T).invalid, true, 'ordinals without a weekday → invalid');
eq(P.parseWhen('every mon 2nd', T).invalid, true, 'weekday before ordinal → invalid');
// next date after a completion
const NX = P.nextNthWeekday;
eq(NX('2026-12-28', [0], [2, 4], false), '2027-01-11', 'rollover: 4th Mon Dec → 2nd Mon Jan');
eq(NX('2026-12-14', [0], [2, 4], false), '2026-12-28', '2nd → 4th Mon same month');
eq(NX('2026-11-23', [0], [-1], false), '2026-11-30', '5-Monday month: last = Nov 30');
eq(NX('2026-11-23', [0], [4], false), '2026-12-28', '5-Monday month: 4th is Nov 23, not 30');
eq(NX('2026-12-01', [0], [5], false), '2027-03-29', '5th Mon skips months without one');
eq(NX('2026-11-30', [0], [-1], false), '2026-12-28', 'last Mon → next month last Mon');
eq(NX('2026-11-25', [0, 3], null, false), '2026-11-26', 'no nth = every week');
eq(NX('2026-11-25', [0, 3], [1], true), '2026-12-03', 'two weekdays, 1st only → Thu Dec 3');
eq(P.nthLabel([0, 3], [2, 4]), '2nd & 4th Mon/Thu', 'multi-weekday label');
// inline (title step) + the phone path
const nt = P.parseTitle('Neuro consult data every 2st and 4rd monday', T);
eq(nt.title, 'Neuro consult data', 'inline nth stripped from title');
eq([nt.when.recur.recurrenceNth, nt.when.recur.dueDate], [[2, 4], '2026-12-14'], 'inline nth parsed');
eq(P.parseTitle('call x every 1st, 3rd tue #amd', T).when.recur.recurrenceNth, [1, 3], 'inline with commas + area');

// ── normalizeCase (capture-time capitalization) ──
const C = P.normalizeCase;
eq(C('reply to cardiology'), 'Reply to cardiology', 'lowercase → sentence case');
eq(C('call LifeNet re iPhone app'), 'Call LifeNet re iPhone app', 'mixed case kept');
eq(C('Order soil for the Fiddle Leaf'), 'Order soil for the Fiddle Leaf', 'typed capitals never lowered');
eq(C('RENEW HOSPITAL BADGE'), 'Renew hospital badge', 'all caps → lowercased first');
eq(C('EMAIL AMD ABOUT EKG'), 'Email AMD about EKG', 'all caps keeps list words');
eq(C('send edba\'s pdf to amd'), "Send EDBA's PDF to AMD", 'acronyms + possessive');
eq(C('budget (amd), stemi review.'), 'Budget (AMD), STEMI review.', 'acronyms inside punctuation');
eq(C('ask mo and tristen re qi'), 'Ask Mo and Tristen re QI', 'names + mixed-case list words');
eq(C('ed shift swap'), 'ED shift swap', 'list word as first word');
eq(C('Ed shift swap'), 'ED shift swap', 'list word in any case');
eq(C('call the medic'), 'Call the medic', 'list word inside a longer word untouched');
eq(C('rise early for the shift'), 'Rise early for the shift', 'rise is not a list word');
eq(C('redo cvs and emsley notes'), 'Redo cvs and emsley notes', 'no partial-word matches');
eq(C('iPhone backup'), 'iPhone backup', 'first word with an inner capital kept');
eq(C('(nyp) badge'), '(NYP) badge', 'leading punctuation');
eq(C('3 ekg reads'), '3 EKG reads', 'leading digit');
eq(C(''), '', 'empty');
eq(C('x'), 'X', 'one character');
eq(C('A'), 'A', 'one capital (not caps lock)');
eq(C('OK'), 'Ok', 'two capitals = caps lock');

// ── priority + date, "·", whenText round trips (2026-12-16; T = Wed 2026-11-25) ──
eq(P.parseWhen('asap by fri', T), { urgency: 'asap', dueDate: '2026-11-27', label: 'asap · by Nov 27' }, 'asap by fri');
eq(P.parseWhen('dec 4 soonish', T).urgency, 'soonish', 'date then priority');
eq(P.parseWhen('asap · by Fri · quick', T).quick, true, '· ignored');
eq(P.parseWhen('asap xyz', T).invalid, true, 'priority + junk');
eq(P.parseWhen('asap soonish', T).invalid, true, 'two priorities');
eq(P.parseWhen('asap idea', T).invalid, true, 'priority + idea');
eq(P.parseWhen('none', T).invalid, true, 'none is popover-only');
const W = o => P.whenText(o, T);
eq(W({}), '', 'nothing set');
eq(W({ urgency: 'idea' }), 'idea', 'idea');
eq(W({ urgency: 'soonish', quick: true }), 'soonish · quick', 'soonish · quick');
eq(W({ dueDate: '2026-11-27' }), 'by Fri', 'within the week');
eq(W({ dueDate: T }), 'today', 'today');
eq(W({ dueDate: '2026-12-02' }), 'by Dec 2', 'a week out → date');
eq(W({ dueDate: '2026-09-01' }), 'by Sep 1 2026', 'long overdue keeps its year');
eq(W({ cadence: 'every 2 weeks', quick: true }), 'every 2 weeks · quick', 'cadence');
for (let i = -400; i <= 500; i += 1) {
  const d = P.addDays(T, i), got = P.parseWhen(W({ urgency: 'asap', dueDate: d, quick: true }), T);
  if (got.dueDate !== d || got.urgency !== 'asap' || !got.quick) eq(got, d, 'round trip ' + d);
}

// ── quick (size flag, 2026-12-01) ──
eq(P.parseWhen('quick', T), { quick: true, label: 'quick' }, 'quick');
eq(P.parseWhen('q', T), { quick: true, label: 'quick' }, 'q → quick');
eq(P.parseWhen('Q', T).quick, true, 'Q case-insensitive');
eq(P.parseWhen('asap quick', T), { urgency: 'asap', label: 'asap · quick', quick: true }, 'asap quick stacks');
eq(P.parseWhen('quick asap', T).urgency, 'asap', 'either order');
eq(P.parseWhen('quick soonish', T), { urgency: 'soonish', label: 'soonish · quick', quick: true }, 'quick soonish');
eq(P.parseWhen('q s', T).urgency, 'soonish', 'q s');
eq(P.parseWhen('q fri', T), { dueDate: '2026-11-27', label: 'by Nov 27 · quick', quick: true }, 'q fri');
eq(P.parseWhen('dec 4 q', T).dueDate, '2026-12-04', 'date then q');
eq(P.parseWhen('every 2w quick', T).recur.recurrenceIntervalUnit, 'weeks', 'every 2w quick: still recurring');
eq(P.parseWhen('every 2w quick', T).quick, true, 'every 2w quick: quick');
eq(P.parseWhen('q every 2nd and 4th mon', T).recur.recurrenceNth, [2, 4], 'q + nth weekday');
eq(P.parseWhen('idea q', T), { idea: true, label: 'idea' }, 'idea drops quick');
eq(P.parseWhen('block q', T).quick, undefined, 'block ignores quick');
eq(P.parseWhen('quick xyz', T).invalid, true, 'quick + junk → invalid');
eq(P.parseWhen('qq', T).invalid, true, 'qq is not quick');
eq(P.parseWhen('quickly', T).invalid, true, 'quickly is not quick');
eq(P.parseDate('q', T), null, 'q is not a date');
eq(P.parseDate('qu', T), null, 'qu is not a date');
eq(P.parseArea('q'), null, 'q is not an area');
eq(P.parseWhen('asap', T).quick, undefined, 'plain asap has no quick');
const PT = s2 => P.parseTitle(s2, T);
eq(PT('renew permit quick').title, 'renew permit', 'trailing quick stripped');
eq(PT('renew permit quick').quick, true, 'trailing quick');
eq(PT('renew permit asap quick').when.urgency, 'asap', 'asap quick in title');
eq(PT('renew permit asap quick').quick, true, 'asap quick in title: quick');
eq(PT('renew permit quick asap').title, 'renew permit', 'quick asap in title');
eq(PT('call mo quick by fri').quick, true, 'quick before by …');
eq(PT('call mo quick by fri').title, 'call mo', 'quick before by … title');
eq(PT('water plants quick every 2w').quick, true, 'quick before every …');
eq(PT('fix x quick asap #amd').area, 'AMD', 'quick + asap + #area');
eq(!!PT('quickly reply').quick, false, 'quickly is a word');
eq(PT('quick').title, 'quick', 'never strip to nothing');
eq(!!PT('quick').quick, false, 'bare quick title is not quick');
eq(!!PT('plan b q').quick, false, 'trailing q stays in the title');
eq(PT('idea: thing quick').isIdea, true, 'idea: + quick parses (caller drops quick)');

// ── closeMatch (duplicate hint) ──
const pool = [{ id: '1', title: 'Reply to cardiology about LifeNet' }, { id: '2', title: 'Order soil for the fiddle leaf' }];
eq(P.closeMatch('reply to cardiology', pool)?.id, '1', 'substring match');
eq(P.closeMatch('Order soil for fiddle leaf', pool)?.id, '2', 'word overlap match');
eq(P.closeMatch('Write the analysis plan', pool), null, 'no match');
eq(P.closeMatch('abc', pool), null, 'too short');
eq(P.closeMatch('REPLY TO CARDIOLOGY', pool)?.id, '1', 'closeMatch is case-insensitive');

console.log(`parse.test.js — ${n} assertions passed`);
