// Quick tasks (2026-12-01): effort 'S' = a size flag, not a priority. Entry forms (step 2
// "quick"/"q" stacking with asap / a date / every …, trailing "quick" in the title, the
// quick chip toggling), idea wins, recurring keeps quick on its next occurrence, the
// Offered quick filter (count, only quick incl. pinned recurring, normal order, no
// OFFER_LIMIT, telemetry flag, resets the next day), the "quick" marker on Today /
// Offered / Everything, the detail toggle, Everything's size grouping, and (--mobile)
// the phone chip.
const UID = '00000000-0000-0000-0000-000000000001';
const ymd = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const inD = n => { const d = new Date(); d.setDate(d.getDate() + n); return ymd(d); };
const T = (id, title, o = {}) => ({ id, type: 'standalone', title, status: 'open', tags: [], user_id: UID, date_added: inD(-3), ...o });
const FILL = Array.from({ length: 11 }, (_, i) => T('qf' + i, 'Quick filler ' + i, { effort: 'S', date_added: inD(-20 - i) }));
module.exports = {
  before: page => page.clock.install(),
  seed: () => ({ tasks: [
    T('q-asap', 'Quick asap', { effort: 'S', urgency: 'asap' }),
    T('q-due', 'Quick due tomorrow', { effort: 'S', due_date: inD(1) }),
    T('q-plain', 'Quick plain', { effort: 'S' }),
    T('q-today', 'Quick on today', { effort: 'S', today_date: inD(0), today_order: 1 }),
    T('q-rec', 'Quick chore', { effort: 'S', status: 'recurring', recurrence: 'anchored', recurrence_weekdays: [0], due_date: inD(0), recurrence_lead_days: 1 }),
    T('big-rec', 'Big chore', { status: 'recurring', recurrence: 'anchored', recurrence_weekdays: [0], due_date: inD(0), recurrence_lead_days: 1 }),
    ...FILL,
    ...Array.from({ length: 6 }, (_, i) => T('n' + i, 'Normal ' + i, { urgency: i < 2 ? 'asap' : null })),
  ] }),
  run: async (page, { mobile } = {}) => {
    const expect = (c, m) => { if (!c) throw new Error('assert: ' + m); };
    const get = id => page.evaluate(id => Data.findItem(id), id);
    if (mobile) return phone(page, expect, get);

    // ── Offered: chip count, filter on/off ──
    const ids = () => page.$$eval('#ol-offered .ol-off-row', e => e.map(x => x.dataset.id));
    const before = await ids();
    expect(before.length === 12, 'OFFER_LIMIT applies with the filter off: ' + before.length);
    expect(before.includes('big-rec'), 'non-quick pinned recurring shown normally');
    // 3 named + 11 fillers ranked (q-today is on Today) + q-rec pinned = 15
    expect((await page.textContent('.ol-qf[data-filter=quick]')).replace(/\s+/g, ' ').trim() === 'quick 15', 'chip count: ' + await page.textContent('.ol-qf[data-filter=quick]'));
    expect((await page.textContent('.ol-off-row[data-id="q-asap"] .ol-off-why')).includes('quick'), 'Offered marker');
    await page.click('.ol-qf[data-filter=quick]');
    const on = await ids();
    expect(on.length === 15, 'all quick tasks, past OFFER_LIMIT: ' + on.length);
    expect(!on.includes('big-rec') && !on.some(i => /^n\d/.test(i)), 'only quick: ' + on);
    expect(on.slice(0, 3).join() === 'q-rec,q-asap,q-due', 'pinned quick first, then by score: ' + on.slice(0, 4));
    expect(!(await page.$('#ol-offered .ol-more')), 'no "+ more" while filtered');
    expect(await page.getAttribute('.ol-qf[data-filter=quick]', 'aria-pressed') === 'true', 'pressed');
    await page.waitForTimeout(300);
    // tasks first offered under the filter carry quickFilter + their filtered rank
    const fresh = on.filter(i => !before.includes(i));
    expect(fresh.length >= 3, 'some tasks first appear under the filter');
    const offMeta = await page.evaluate(ids => ids.map(id => Data.events().filter(e => e.event === 'offered' && e.taskId === id).map(e => e.meta)), fresh);
    expect(offMeta.every((m, k) => m.length === 1 && m[0].quickFilter === true && m[0].rank === on.indexOf(fresh[k]) + 1), 'offered meta in filter: ' + JSON.stringify(offMeta));
    await page.evaluate(() => App.olPull('q-plain'));
    await page.waitForTimeout(400);
    const pm = await page.evaluate(() => Data.events().find(e => e.event === 'pulled' && e.taskId === 'q-plain').meta);
    expect(pm.quickFilter === true && pm.offeredRank === 4, 'pulled meta: ' + JSON.stringify(pm));
    expect((await page.textContent('.ol-li[data-id="q-plain"] .ol-row-meta')).includes('quick'), 'Today marker');
    expect((await page.$$eval('#ol-offered .ol-off-row', e => e.length)) === 14, 'pulled one → 14 shown');
    await page.click('.ol-qf[data-filter=quick]');
    expect((await ids()).includes('big-rec'), 'filter off → everything back');
    await page.click('.ol-qf[data-filter=quick]');

    // ── Entry bar ──
    const save = async (title, step2, shift) => {
      await page.click('#ol-input-today');
      await page.keyboard.type(title);
      if (step2 != null) { await page.keyboard.press('Tab'); await page.keyboard.type(step2); }
      await page.keyboard.press(shift ? 'Shift+Enter' : 'Enter');
      await page.waitForTimeout(150);
      return page.evaluate(t => Data.get().tasks.find(x => x.title === t), title.replace(/ quick$/, '').replace(/^\w/, c => c.toUpperCase()));
    };
    let t = await save('renew permit quick');
    expect(t && t.title === 'Renew permit' && t.effort === 'S' && !t.urgency, 'trailing quick: ' + JSON.stringify(t && [t.title, t.effort]));
    t = await save('call the bank', 'asap q');
    expect(t.effort === 'S' && t.urgency === 'asap', 'asap q stacks');
    t = await save('pay the fee', 'q fri');
    expect(t.effort === 'S' && /^\d{4}-\d\d-\d\d$/.test(t.dueDate), 'q fri stacks: ' + t.dueDate);
    t = await save('soonish thing', 'quick soonish');
    expect(t.effort === 'S' && t.urgency === 'soonish', 'quick soonish');
    t = await save('a fun idea', 'idea q');
    expect(t.urgency === 'idea' && t.effort === null, 'idea wins over quick');
    t = await save('plain normal', null);
    expect(t.effort === null, 'no flag by default');
    // chip: quick toggles the word, other chips keep it
    await page.click('#ol-input-today'); await page.keyboard.type('chip test'); await page.keyboard.press('Tab');
    await page.click('#ol-entry-today .ol-chip:has-text("quick")');
    expect(await page.inputValue('#ol-input-today') === 'quick', 'quick chip → quick');
    await page.click('#ol-entry-today .ol-chip:has-text("asap")');
    expect(await page.inputValue('#ol-input-today') === 'asap quick', 'asap chip keeps quick: ' + await page.inputValue('#ol-input-today'));
    const lit = await page.$$eval('#ol-entry-today .ol-chip.on', e => e.map(x => x.textContent));
    expect(lit.includes('asap') && lit.includes('quick'), 'both chips lit: ' + lit);
    await page.click('#ol-entry-today .ol-chip:has-text("quick")');
    expect(await page.inputValue('#ol-input-today') === 'asap', 'quick chip toggles off');
    await page.keyboard.press('Escape');
    // recurring can be quick, and the next occurrence keeps it
    t = await save('water the plants', 'every 2w quick');
    expect(t.status === 'recurring' && t.effort === 'S', 'recurring quick: ' + JSON.stringify([t.status, t.effort]));
    await page.evaluate(id => App.completeRecurringToday(id), t.id);
    const nx = await page.evaluate(id => Data.get().tasks.find(x => x.title === 'Water the plants' && x.id !== id), t.id);
    expect(nx && nx.effort === 'S', 'next occurrence keeps quick');
    // ⌥S from the bar with a new task
    await page.click('#ol-input-today'); await page.keyboard.type('quick start test quick');
    await page.keyboard.press('Alt+KeyS');
    await page.waitForTimeout(200);
    const st = await page.evaluate(() => Data.get().tasks.find(x => x.title === 'Quick start test'));
    expect(st && st.effort === 'S', '⌥S new task keeps quick');
    await page.evaluate(() => App.removeFromDoing());
    await page.evaluate(() => App.focusBackToToday && App.focusBackToToday());

    // ── Detail popover toggle ──
    await page.evaluate(() => App.olOpenDetail('n3'));
    await page.fill('#od-when', 'quick'); await page.press('#od-when', 'Enter');
    expect((await get('n3')).effort === 'S', 'detail toggle on');
    await page.waitForTimeout(400);
    expect(await page.evaluate(() => window.__FAKE_DB.tasks.find(r => r.id === 'n3').effort) === 'S', 'effort synced to the DB');
    await page.fill('#od-when', 'none'); await page.press('#od-when', 'Enter');
    expect((await get('n3')).effort === null, 'detail toggle off');
    await page.evaluate(() => App.olOpenDetail('q-rec'));
    expect(await page.inputValue('#od-when') === 'every Mon · quick', 'recurring shows cadence + quick: ' + await page.inputValue('#od-when'));
    const due0 = (await get('q-rec')).dueDate;
    await page.fill('#od-when', 'every mon'); await page.press('#od-when', 'Enter');
    expect((await get('q-rec')).effort === null && (await get('q-rec')).dueDate === due0, 'same cadence without quick keeps the next date');
    await page.evaluate(() => App.olCloseDetail());

    // ── Everything: size grouping + marker ──
    await page.evaluate(() => App.olGo('everything'));
    await page.waitForTimeout(400);
    await page.evaluate(() => App.evMode('size'));
    await page.waitForTimeout(400);
    const labels = await page.$$eval('.ev-label', e => e.map(x => x.textContent.replace(/\s+/g, ' ').trim()));
    const quickN = await page.evaluate(() => Data.get().tasks.filter(t => (t.status === 'open' || t.status === 'recurring') && t.effort === 'S').length);
    const ideaN = await page.evaluate(() => Data.get().tasks.filter(t => t.urgency === 'idea').length);
    const restN = await page.evaluate(() => Data.get().tasks.filter(t => (t.status === 'open' || t.status === 'recurring') && t.effort !== 'S' && t.urgency !== 'idea').length);
    expect(labels.join('|') === `Quick ${quickN}|Everything else ${restN}|Ideas ${ideaN}`, 'size labels: ' + labels.join('|'));
    expect(await page.$('.ev-it[data-id="q-asap"] .ev-quick'), 'Everything marker');
    expect(!(await page.$('.ev-it[data-id="n1"] .ev-quick')), 'no marker on normal');
    await page.evaluate(() => App.olGo('today'));
    await page.waitForTimeout(300);

    // ── One filter at a time (there's one idea from the entry-bar block) ──
    await page.click('.ol-qf[data-filter=ideas]');
    expect(await page.getAttribute('.ol-qf[data-filter=quick]', 'aria-pressed') === 'false', 'ideas turns quick off');
    await page.click('.ol-qf[data-filter=quick]');
    expect(await page.getAttribute('.ol-qf[data-filter=ideas]', 'aria-pressed') === 'false', 'quick turns ideas off');

    // ── Filter resets the next day ──
    expect(await page.getAttribute('.ol-qf[data-filter=quick]', 'aria-pressed') === 'true', 'still on today');
    await page.clock.setSystemTime(Date.now() + 86400000);
    await page.evaluate(() => App.olGo('today'));
    await page.waitForTimeout(200);
    expect(await page.getAttribute('.ol-qf[data-filter=quick]', 'aria-pressed') === 'false', 'filter resets the next day');
    console.log('  quick assertions passed');
  },
};

async function phone(page, expect, get) {
  expect((await page.textContent('.ph-row[data-id="q-today"] .ph-meta')).includes('quick'), 'phone marker');
  const chip = l => page.tap(`#ph-cap-chips .ph-cc:has(span:text-is("${l}"))`, { force: true });
  await page.tap('#ph-fab'); await page.waitForTimeout(300); // let the sheet finish sliding up
  await page.fill('#ph-cap-title', 'phone quick thing');
  await chip('asap'); await chip('quick');
  const lit = await page.$$eval('#ph-cap-chips .ph-cc.on span', e => e.map(x => x.textContent));
  expect(lit.join() === 'asap,quick', 'quick stacks with a when-chip: ' + lit);
  await page.tap('.ph-cap-save');
  let t = await page.evaluate(() => Data.get().tasks.find(x => x.title === 'Phone quick thing'));
  expect(t && t.effort === 'S' && t.urgency === 'asap' && t.source === 'phone', 'phone save: ' + JSON.stringify(t && [t.effort, t.urgency]));
  expect(!(await page.$$eval('#ph-cap-chips .ph-cc.on', e => e.length)), 'chips reset');
  await page.fill('#ph-cap-title', 'phone idea'); await chip('idea'); await chip('quick'); await page.tap('.ph-cap-save');
  t = await page.evaluate(() => Data.get().tasks.find(x => x.title === 'Phone idea'));
  expect(t.urgency === 'idea' && t.effort === null, 'phone: idea wins');
  // the phone title is plain text since 2026-12-07 — a trailing "quick" stays a word
  await page.fill('#ph-cap-title', 'typed it quick'); await page.tap('.ph-cap-save');
  t = await page.evaluate(() => Data.get().tasks.find(x => x.title === 'Typed it quick'));
  expect(t && !t.effort, 'phone: no title parsing');
  console.log('  quick (phone) assertions passed');
}
