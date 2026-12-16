// Everything → urgency buckets (Now · Soonish · Whenever · Later · Ideas) + the soonish label (2026-11-29).
// Now: asap (any date) or dated ≤1d / overdue · Soonish: soonish undated, or dated 2–7d ·
// Whenever: undated, no urgency · Later: dated 8d+. Recurring: same date rules; rolling with no date → Whenever.
const UID = '00000000-0000-0000-0000-000000000001';
const ymd = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const inD = n => { const d = new Date(); d.setDate(d.getDate() + n); return ymd(d); };
const T = (id, title, o = {}) => ({ id, type: 'standalone', title, status: 'open', tags: [], user_id: UID, date_added: inD(-3), ...o });
const A = (id, n) => T(id, 'Anchored ' + id, { status: 'recurring', recurrence: 'anchored', due_date: inD(n), recurrence_weekdays: [0] });
const R = (id, n) => T(id, 'Rolling ' + id, { status: 'recurring', recurrence: 'rolling', recurrence_interval_n: 5, recurrence_interval_unit: 'days', scheduled_date: n == null ? null : inD(n) });
const EXPECT = {
  Now:      ['n-asap', 'n-over', 'n-today', 'n-tmrw', 'n-asap-dated', 'ra0', 'ra1', 'rr-1'],
  Soonish:  ['s-2', 's-4', 's-7', 's-soonish', 's-soonish-3', 'ra4', 'rr3'],
  Whenever: ['w-plain', 'rr-none'],
  Later:    ['l-8', 'l-30', 'l-soonish-20', 'ra9', 'rr10'],
  Ideas:    ['i1'],
};
module.exports = {
  seed: () => ({ tasks: [
    T('n-asap', 'Asap undated', { urgency: 'asap' }), T('n-over', 'Overdue', { due_date: inD(-2) }),
    T('n-today', 'Due today', { due_date: inD(0) }), T('n-tmrw', 'Due tomorrow', { due_date: inD(1) }),
    T('n-asap-dated', 'Asap far', { urgency: 'asap', due_date: inD(20) }),
    A('ra0', 0), A('ra1', 1), R('rr-1', -1),
    T('s-2', 'Due in 2', { due_date: inD(2) }), T('s-4', 'Due in 4', { due_date: inD(4) }), T('s-7', 'Due in 7', { due_date: inD(7) }),
    T('s-soonish', 'Poster plan', { urgency: 'soonish', date_added: inD(-40) }),
    T('s-soonish-3', 'Soonish dated', { urgency: 'soonish', due_date: inD(3) }),
    A('ra4', 4), R('rr3', 3),
    T('w-plain', 'Undated plain'), R('rr-none', null),
    T('l-8', 'Due in 8', { due_date: inD(8) }), T('l-30', 'Due in 30', { due_date: inD(30) }),
    T('l-soonish-20', 'Soonish far', { urgency: 'soonish', due_date: inD(20) }),
    A('ra9', 9), R('rr10', 10),
    T('i1', 'An idea', { urgency: 'idea' }),
  ] }),
  run: async (page) => {
    const expect = (c, m) => { if (!c) throw new Error('assert: ' + m); };
    const txt = (await page.textContent('#ol-view')).toLowerCase();
    expect(!txt.includes('no rush') && !txt.includes('whenever'), 'no "no rush"/"whenever" left on Today');
    const more = await page.$('.ol-more'); if (more) { await more.click(); await page.waitForTimeout(150); }
    expect(await page.$$eval('.ol-off-row[data-id="s-soonish"]', e => e.length ? e[0].textContent : '').then(t => t.includes('soonish')), 'Offered why = soonish');
    // soonish +20 in the score parts
    const sc = await page.evaluate(() => Data.events().find(e => e.event === 'offered' && e.taskId === 's-soonish')?.meta?.parts);
    expect(sc && sc.soonish === 20 && sc.norush === undefined, 'soonish part +20: ' + JSON.stringify(sc));
    await page.click('#ol-input-today'); await page.keyboard.type('Water the plants'); await page.keyboard.press('Tab');
    const hints = await page.$$eval('#ol-entry-today .ol-hints .ol-chip', e => e.map(x => x.textContent));
    expect(hints.includes('soonish') && !hints.includes('whenever') && hints.includes('in 3d'), 'step-2 hint chips: ' + hints);
    await page.keyboard.type('w'); await page.keyboard.press('Tab');
    expect((await page.textContent('#ol-entry-today .ol-keyhint')).includes("didn't catch"), '"w" no longer parses');
    await page.keyboard.press('Backspace'); await page.keyboard.type('s'); await page.keyboard.press('Tab'); await page.keyboard.press('Enter'); await page.waitForTimeout(200);
    const saved = await page.evaluate(() => Data.get().tasks.find(t => t.title === 'Water the plants'));
    expect(saved && saved.urgency === 'soonish', '"s" saves urgency soonish: ' + JSON.stringify(saved && saved.urgency));
    // Everything → urgency
    await page.click('text=zoom out'); await page.waitForTimeout(1200);
    await page.click('.ev-mode >> text=urgency'); await page.waitForTimeout(1100);
    const labels = await page.$$eval('.ev-label', e => e.map(x => x.textContent.trim().replace(/\s+/g, ' ')));
    const order = labels.map(l => l.split(' ')[0]);
    expect(JSON.stringify(order) === JSON.stringify(['Now', 'Soonish', 'Whenever', 'Later', 'Ideas']), 'bucket order: ' + labels);
    EXPECT.Soonish.push('(new)');
    for (const [k, ids] of Object.entries(EXPECT)) {
      expect(labels.includes(`${k} ${ids.length}`), `${k} count ${ids.length}: ${labels}`);
    }
    const buckets = await page.evaluate(() => {
      const lbl = [...document.querySelectorAll('.ev-label')].map(l => ({ k: l.textContent.trim().split(/\s/)[0], x: parseFloat(l.style.left), y: parseFloat(l.style.top) }));
      const out = {};
      document.querySelectorAll('.ev-it').forEach(el => {
        const x = parseFloat(el.style.left), y = parseFloat(el.style.top);
        const c = lbl.filter(l => Math.abs(l.x - x) < 60 && l.y <= y).sort((a, b) => b.y - a.y);
        out[el.dataset.id] = c.length ? c[0].k : null;
      });
      return out;
    });
    for (const [k, ids] of Object.entries(EXPECT)) for (const id of ids) {
      if (id === '(new)') continue;
      expect(buckets[id] === k, `${id} → ${k} (got ${buckets[id]})`);
    }
    // detail popover "when" field
    await page.click('.ev-it[data-id="s-soonish"] .ev-drift', { force: true }); await page.waitForTimeout(150);
    expect(await page.inputValue('#od-when') === 'soonish', 'when shows soonish');
    const dtxt = await page.textContent('#ol-detail');
    expect(!dtxt.includes('no rush') && !dtxt.includes('whenever'), 'no old labels in detail');
    const when = async v => { await page.fill('#od-when', v); await page.press('#od-when', 'Enter'); await page.waitForTimeout(80); };
    const item = () => page.evaluate(() => ({ ...Data.findItem('s-soonish') }));
    await when('none');
    expect((await item()).urgency === null && await page.inputValue('#od-when') === '', 'none clears urgency');
    // value replaces both; dates shown so they parse back
    await when('asap by ' + inD(3));
    let it = await item();
    expect(it.urgency === 'asap' && it.dueDate === inD(3), 'priority + date: ' + JSON.stringify([it.urgency, it.dueDate]));
    const dow = new Date(inD(3) + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short' });
    expect(await page.inputValue('#od-when') === `asap · by ${dow}`, 'shows: ' + await page.inputValue('#od-when'));
    await when('in 3d');
    it = await item(); expect(it.urgency === null && it.dueDate === inD(3), 'a date alone drops asap');
    // bad input / block / done: hint, nothing saved; Esc reverts and keeps the popover
    for (const bad of ['gibberish', 'block', 'done 1h']) {
      await when(bad);
      expect((await page.textContent('#od-when-hint')).includes("didn't catch that"), bad + ' → hint');
      expect((await item()).dueDate === inD(3), bad + ' saved nothing');
    }
    await page.screenshot({ path: (process.env.SHOT_DIR || '.') + '/when-field.png' });
    await page.press('#od-when', 'Escape');
    expect(await page.$('#ol-detail') && await page.inputValue('#od-when') === `by ${dow}`, 'Esc reverts, popover stays');
    expect(await page.isHidden('#od-when-hint'), 'hint gone');
    // typing then clicking another control: blur saves and the click still lands
    await page.fill('#od-when', 'soonish'); await page.click('#ol-detail >> text=add to Today'); await page.waitForTimeout(150);
    it = await item(); expect(it.urgency === 'soonish' && !it.dueDate && it.todayDate === inD(0), 'blur saves + click lands');
    // outside click: a bad value is dropped, a good one saved
    await page.fill('#od-when', 'nope'); await page.mouse.click(5, 890); await page.waitForTimeout(100);
    expect(!(await page.$('#ol-detail')) && (await item()).urgency === 'soonish', 'bad value dropped on close');
    await page.evaluate(() => App.olOpenDetail('s-soonish'));
    await page.fill('#od-when', 'idea'); await page.mouse.click(5, 890); await page.waitForTimeout(100);
    expect((await item()).urgency === 'idea', 'good value saved on close');
    await page.screenshot({ path: (process.env.SHOT_DIR || '.') + '/everything-urgency.png' });
  },
};
