// Everything → urgency buckets (Now · Soon · Whenever · Later · Ideas) + the "whenever" label.
// One-off: asap or ≤1d → Now · 2–4d Soon · 5–7d Whenever · 8d+ Later · undated → Whenever.
// Recurring (anchored dueDate / rolling scheduledDate): ≤0d Now · 1–3d Soon · 4d+ Later · no date → Whenever.
const UID = '00000000-0000-0000-0000-000000000001';
const ymd = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const inD = n => { const d = new Date(); d.setDate(d.getDate() + n); return ymd(d); };
const T = (id, title, o = {}) => ({ id, type: 'standalone', title, status: 'open', tags: [], user_id: UID, date_added: inD(-3), ...o });
const A = (id, n) => T(id, 'Anchored ' + id, { status: 'recurring', recurrence: 'anchored', due_date: inD(n), recurrence_weekdays: [0] });
const R = (id, n) => T(id, 'Rolling ' + id, { status: 'recurring', recurrence: 'rolling', recurrence_interval_n: 5, recurrence_interval_unit: 'days', scheduled_date: n == null ? null : inD(n) });
const EXPECT = {
  Now:      ['n-asap', 'n-over', 'n-today', 'n-tmrw', 'n-asap-dated', 'ra0', 'rr-1'],
  Soon:     ['s-2', 's-4', 's-norush-3', 'ra1', 'rr3'],
  Whenever: ['w-5', 'w-7', 'w-plain', 'w-norush', 'rr-none'],
  Later:    ['l-8', 'l-30', 'ra4', 'rr10'],
  Ideas:    ['i1'],
};
module.exports = {
  seed: () => ({ tasks: [
    T('n-asap', 'Asap undated', { urgency: 'asap' }), T('n-over', 'Overdue', { due_date: inD(-2) }),
    T('n-today', 'Due today', { due_date: inD(0) }), T('n-tmrw', 'Due tomorrow', { due_date: inD(1) }),
    T('n-asap-dated', 'Asap far', { urgency: 'asap', due_date: inD(20) }),
    A('ra0', 0), R('rr-1', -1),
    T('s-2', 'Due in 2', { due_date: inD(2) }), T('s-4', 'Due in 4', { due_date: inD(4) }),
    T('s-norush-3', 'Whenever but dated', { urgency: 'norush', due_date: inD(3) }),
    A('ra1', 1), R('rr3', 3),
    T('w-5', 'Due in 5', { due_date: inD(5) }), T('w-7', 'Due in 7', { due_date: inD(7) }),
    T('w-plain', 'Undated plain'), T('w-norush', 'Someday closet', { urgency: 'norush', date_added: inD(-40) }), R('rr-none', null),
    T('l-8', 'Due in 8', { due_date: inD(8) }), T('l-30', 'Due in 30', { due_date: inD(30) }),
    A('ra4', 4), R('rr10', 10),
    T('i1', 'An idea', { status: 'idea' }),
  ] }),
  run: async (page) => {
    const expect = (c, m) => { if (!c) throw new Error('assert: ' + m); };
    // Today: hint chip + Offered reason say "whenever", never "no rush"
    expect(!(await page.textContent('#ol-view')).toLowerCase().includes('no rush'), 'no "no rush" left on Today');
    const more = await page.$('.ol-more'); if (more) { await more.click(); await page.waitForTimeout(150); }
    expect(await page.$$eval('.ol-off-row[data-id="w-norush"]', e => e.length ? e[0].textContent : '').then(t => t.includes('whenever')), 'Offered why = whenever');
    await page.click('#ol-input-today'); await page.keyboard.type('Water the plants'); await page.keyboard.press('Tab');
    expect((await page.textContent('#ol-entry-today')).includes('whenever'), 'step-2 hint chip');
    await page.keyboard.type('w'); await page.keyboard.press('Tab'); await page.keyboard.press('Enter'); await page.waitForTimeout(200);
    const saved = await page.evaluate(() => Data.get().tasks.find(t => t.title === 'Water the plants'));
    expect(saved && saved.urgency === 'norush', '"w" saves urgency norush: ' + JSON.stringify(saved && saved.urgency));
    // Everything → urgency
    await page.click('text=zoom out'); await page.waitForTimeout(1200);
    await page.click('.ev-mode >> text=urgency'); await page.waitForTimeout(1100);
    const labels = await page.$$eval('.ev-label', e => e.map(x => x.textContent.trim().replace(/\s+/g, ' ')));
    const order = labels.map(l => l.split(' ')[0]);
    expect(JSON.stringify(order) === JSON.stringify(['Now', 'Soon', 'Whenever', 'Later', 'Ideas']), 'bucket order: ' + labels);
    EXPECT.Whenever.push('(new)');
    for (const [k, ids] of Object.entries(EXPECT)) {
      expect(labels.includes(`${k} ${ids.length}`), `${k} count ${ids.length}: ${labels}`);
    }
    // each item sits with its bucket: compare an item's cluster to a known member via the bucket fn
    const buckets = await page.evaluate(() => {
      const lbl = [...document.querySelectorAll('.ev-label')].map(l => ({ k: l.textContent.trim().split(/\s/)[0], x: parseFloat(l.style.left), y: parseFloat(l.style.top) }));
      const out = {};
      document.querySelectorAll('.ev-it').forEach(el => {
        const x = parseFloat(el.style.left), y = parseFloat(el.style.top);
        // the label above the item in the same column (items drift a few px off the label's x)
        const c = lbl.filter(l => Math.abs(l.x - x) < 60 && l.y <= y).sort((a, b) => b.y - a.y);
        out[el.dataset.id] = c.length ? c[0].k : null;
      });
      return out;
    });
    for (const [k, ids] of Object.entries(EXPECT)) for (const id of ids) {
      if (id === '(new)') continue;
      expect(buckets[id] === k, `${id} → ${k} (got ${buckets[id]})`);
    }
    // detail popover priority chip
    await page.click('.ev-it[data-id="w-norush"] .ev-drift', { force: true }); await page.waitForTimeout(150);
    expect(await page.$('#ol-detail .ol-chip.on >> text=whenever'), 'detail chip "whenever" on');
    expect(!(await page.textContent('#ol-detail')).includes('no rush'), 'no "no rush" in detail');
    await page.screenshot({ path: (process.env.SHOT_DIR || '.') + '/everything-urgency.png' });
  },
};
