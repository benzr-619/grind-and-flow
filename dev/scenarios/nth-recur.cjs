// nth-weekday recurrence: "every 2st and 4rd monday" (typo suffixes) through the entry bar,
// then check it off early: the next occurrence (no prompt) skips past the current one.
// Also every completion path (Today ✓, rolling, Focus Done, backdated, no-rule anchored)
// removes the completed row from the fake DB's tasks, with a simulated getUser() delay.
// Also: the entry-bar preview chip, the detail popover cadence, and the edit window's
// 1st/2nd/3rd/4th/last chip row. Expected dates come from an independent brute force
// below (not parse.js), using the real local date.
module.exports = {
  seed: () => ({ tasks: [] }),
  run: async (page, { mobile } = {}) => {
    if (mobile) return phone(page);
    const expect = (c, m) => { if (!c) throw new Error('assert: ' + m); };
    const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    // nth Monday check by counting Mondays in the month (independent of parse.js).
    const isNthMon = (d, ks) => {
      if (d.getDay() !== 1) return false;
      let k = 0; for (let x = 1; x <= d.getDate(); x++) if (new Date(d.getFullYear(), d.getMonth(), x).getDay() === 1) k++;
      return ks.includes(k);
    };
    const nextMon = (fromStr, ks, inclusive) => {
      const d = new Date(fromStr + 'T00:00:00'); if (!inclusive) d.setDate(d.getDate() + 1);
      while (!isNthMon(d, ks)) d.setDate(d.getDate() + 1);
      return ymd(d);
    };
    const today = await page.evaluate(() => Data.localToday());
    const firstDue = nextMon(today, [2, 4], true);
    const nextDue = nextMon(firstDue, [2, 4], false); // completing early → the occurrence after

    // Entry bar: inline "every …" with typo suffixes → preview chip, then Enter.
    await page.click('#ol-input-today');
    await page.keyboard.type('neuro consult data every 2st and 4rd monday');
    const preview = await page.textContent('#ol-entry-today');
    expect(preview.includes('↻ 2nd & 4th Mon'), 'entry-bar preview chip: ' + preview);
    await page.keyboard.press('Enter');
    const t = await page.evaluate(() => Data.get().tasks.find(x => x.title === 'Neuro consult data'));
    expect(t, 'task created (title stripped + sentence-cased)');
    expect(t.status === 'recurring' && t.recurrence === 'anchored', 'anchored recurring: ' + JSON.stringify(t));
    expect(JSON.stringify(t.recurrenceWeekdays) === '[0]' && JSON.stringify(t.recurrenceNth) === '[2,4]', 'weekdays + nth: ' + JSON.stringify(t));
    expect(t.dueDate === firstDue, `first due ${t.dueDate} = ${firstDue}`);
    await page.waitForTimeout(400);
    const db = await page.evaluate(id => (window.__FAKE_DB.tasks || []).find(r => r.id === id), t.id);
    expect(db && JSON.stringify(db.recurrence_nth) === '[2,4]', 'recurrence_nth synced: ' + JSON.stringify(db && db.recurrence_nth));

    // Detail popover shows the cadence.
    await page.evaluate(id => App.olOpenDetail(id), t.id);
    const rec = await page.textContent('#ol-detail .od-rec');
    expect(rec.includes('↻ 2nd & 4th Mon'), 'detail cadence: ' + rec);
    // "when" field: shows the cadence in bar syntax; only every … (± quick) applies.
    const get = () => page.evaluate(id => ({ ...Data.findItem(id) }), t.id);
    const when = async v => { await page.fill('#od-when', v); await page.press('#od-when', 'Enter'); await page.waitForTimeout(60); };
    expect(await page.inputValue('#od-when') === 'every 2nd & 4th Mon', 'field cadence: ' + await page.inputValue('#od-when'));
    for (const bad of ['', 'none', 'asap', 'idea', 'fri', 'quick']) {
      await when(bad);
      expect((await page.textContent('#od-when-hint')).includes('repeats'), `"${bad}" rejected on a recurring task`);
    }
    let g = await get();
    expect(g.status === 'recurring' && g.dueDate === firstDue, 'series untouched');
    await when('every 2nd & 4th mon quick'); g = await get();
    expect(g.effort === 'S' && g.dueDate === firstDue, 'adding quick keeps the date');
    await page.evaluate(id => { const x = Data.findItem(id); x.recurrenceLeadDays = 3; }, t.id);
    await when('every 2w'); g = await get();
    const plus14 = (() => { const d = new Date(today + 'T00:00:00'); d.setDate(d.getDate() + 14); return ymd(d); })();
    expect(g.recurrence === 'rolling' && g.scheduledDate === plus14 && !g.dueDate && g.recurrenceWeekdays === null && g.recurrenceNth === null && g.effort === null, 'cadence → rolling: ' + JSON.stringify(g));
    expect(g.recurrenceLeadDays === 3 && g.recurrenceSeriesId === t.recurrenceSeriesId, 'lead days + series kept');
    expect((await page.textContent('#ol-detail .od-rec')).includes('every 2 weeks · in 14d'), 'recurrence line updated');
    await page.evaluate(id => { const x = Data.findItem(id); x.recurrenceLeadDays = 1; }, t.id);
    await when('every 2nd and 4th mon'); g = await get();
    expect(g.recurrence === 'anchored' && g.dueDate === firstDue && g.recurrenceIntervalN === null && !g.scheduledDate, 'back to anchored');
    await page.evaluate(() => App.olCloseDetail());
    // a plain task on Today → recurring, keeps its place
    const pid = await page.evaluate(() => Data.addTask({ title: 'Plain chore', urgency: 'asap', toToday: true }).id);
    await page.evaluate(id => App.olOpenDetail(id), pid);
    await when('every last fri quick');
    g = await page.evaluate(id => ({ ...Data.findItem(id) }), pid);
    expect(g.status === 'recurring' && g.urgency === null && g.effort === 'S' && JSON.stringify(g.recurrenceNth) === '[-1]' && g.dueDate && g.recurrenceSeriesId === pid && g.todayDate === today, 'plain → recurring: ' + JSON.stringify(g));
    expect(await page.$('#ol-detail .od-rec'), 'recurrence line appears');
    await page.evaluate(id => { App.olCloseDetail(); Data.deleteItem(id); }, pid);
    await page.evaluate(() => { const d = document.getElementById('ol-detail'); if (d) d.remove(); });

    // Edit window: weekly rule, Monday active, 2nd + 4th chips active.
    await page.evaluate(id => App.openRecurringModal(id), t.id);
    expect(await page.isVisible('#rm-rule-nth'), 'nth chip row visible with a weekday picked');
    const on = await page.$$eval('#rm-rule-nth .rm-nth-btn.active', e => e.map(x => x.textContent));
    expect(on.join() === '2nd,4th', 'nth chips: ' + on);
    expect((await page.$$eval('#rm-rule-nth .rm-nth-btn', e => e.map(x => x.textContent))).join() === '1st,2nd,3rd,4th,last', 'chip labels');
    // Unpicking Monday hides the row.
    await page.click('#rm-rule-weekly .recur-day-btn[data-d="0"]');
    expect(!(await page.isVisible('#rm-rule-nth')), 'row hidden with no weekday');
    await page.click('#rm-rule-weekly .recur-day-btn[data-d="0"]');
    expect(await page.isVisible('#rm-rule-nth'), 'row back');
    await page.evaluate(id => App._saveRecurModal(id), t.id);
    expect(JSON.stringify(await page.evaluate(id => Data.findItem(id).recurrenceNth, t.id)) === '[2,4]', 'save keeps nth');

    // Completed occurrences must leave `tasks` in the DB (2026-12-01 bug: an upsert queued
    // behind auth.getUser() landed after the delete and recreated the row). Simulate the
    // real round trip so the race would show up here.
    await page.evaluate(() => { window.__FAKE_UID_DELAY = 150; });
    const gone = async (id, label) => {
      await page.waitForTimeout(900);
      const r = await page.evaluate(id => ({
        task: (window.__FAKE_DB.tasks || []).some(x => x.id === id),
        arch: (window.__FAKE_DB.archive || []).some(x => x.id === id),
        mem: !!Data.findItem(id),
      }), id);
      expect(!r.task && !r.mem, `${label}: completed id gone from tasks (db ${r.task}, memory ${r.mem})`);
      expect(r.arch, `${label}: archive row written`);
    };
    const fmt = ds => new Date(ds + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }).replace(',', '');
    const hint = () => page.textContent('#ol-entry-today .ol-keyhint');

    // Check it off today (early, Offered pinned ✓ path) → no prompt; the next occurrence
    // is the one after the due date, and the bar flashes it.
    await page.evaluate(id => App.completeRecurringToday(id), t.id);
    expect(await page.evaluate(() => document.getElementById('modal-root').innerHTML.trim() === ''), 'no confirm prompt');
    expect((await hint()).includes('↻ next: ' + fmt(nextDue)), 'flash: ' + await hint());
    const next = await page.evaluate(() => Data.get().tasks.filter(x => x.title === 'Neuro consult data'));
    expect(next.length === 1 && next[0].id !== t.id, 'one live occurrence, a new one');
    expect(next[0].dueDate === nextDue && JSON.stringify(next[0].recurrenceNth) === '[2,4]', 'next occurrence: ' + JSON.stringify(next[0]));
    expect(next[0].recurrenceLastCompletedAt === today, 'last completed = today');
    expect(next[0].recurrenceLeadDays === 1, 'lead days kept: ' + next[0].recurrenceLeadDays);
    await gone(t.id, 'anchored ✓');

    // Today ✓ on an anchored task with no rule → next occurrence undated (Whenever).
    const mk = (id, extra) => page.evaluate(([id, extra]) => Data.upsertTask({ id, type: 'standalone', status: 'recurring',
      notes: '', tags: [], dateAdded: Data.localToday(), todayDate: Data.localToday(), todayOrder: 1, ...extra }), [id, extra]);
    await mk('tnorule', { title: 'No rule thing', recurrence: 'anchored', recurrenceSeriesId: 'snorule', dueDate: today, recurrenceLeadDays: 2 });
    await page.waitForTimeout(400);
    await page.evaluate(() => App.olDone('tnorule'));
    await page.waitForTimeout(300);
    const nr = await page.evaluate(() => Data.get().tasks.find(x => x.recurrenceSeriesId === 'snorule'));
    expect(nr && nr.id !== 'tnorule' && !nr.dueDate && nr.recurrenceLeadDays === 2 && nr.recurrenceLastCompletedAt === today, 'undated next: ' + JSON.stringify(nr));
    expect((await hint()).includes('↻ next: no date yet'), 'flash undated: ' + await hint());
    await gone('tnorule', 'no-rule Today ✓');

    // Rolling ✓ → gone from tasks too.
    await mk('troll', { title: 'Water plants', recurrence: 'rolling', recurrenceSeriesId: 'sroll', recurrenceIntervalN: 5, recurrenceIntervalUnit: 'days', scheduledDate: today });
    await page.waitForTimeout(400);
    await page.evaluate(() => App.olDone('troll'));
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => Data.get().tasks.some(x => x.recurrenceSeriesId === 'sroll' && x.id !== 'troll')), 'rolling spawned');
    await gone('troll', 'rolling ✓');

    // Focus Done on an anchored task (the path that hit the live bug: upsertTask → archive).
    await mk('tfocus', { title: 'Mortality review', recurrence: 'anchored', recurrenceSeriesId: 'sfocus', recurrenceWeekdays: [1], dueDate: today });
    await page.waitForTimeout(400);
    await page.evaluate(() => App.startTask('tfocus'));
    await page.waitForTimeout(200);
    await page.evaluate(() => App.markDoingDone());
    expect(await page.evaluate(() => document.getElementById('modal-root').innerHTML.trim() === ''), 'no prompt after Focus Done');
    const fn = await page.evaluate(() => Data.get().tasks.find(x => x.recurrenceSeriesId === 'sfocus'));
    const nextTue = (() => { const d = new Date(today + 'T00:00:00'); do d.setDate(d.getDate() + 1); while (d.getDay() !== 2); return ymd(d); })();
    expect(fn && fn.dueDate === nextTue && fn.recurrenceLastCompletedAt === today, 'focus next: ' + JSON.stringify(fn));
    expect((await page.textContent('#focus-meta')).includes('↻ next: ' + fmt(nextTue)), 'handoff shows next: ' + await page.textContent('#focus-meta'));
    await page.evaluate(() => App.focusBackToToday());
    await gone('tfocus', 'Focus Done');

    // Backdated "Mark complete…" → the next date counts from the backdated day.
    const back = (() => { const d = new Date(today + 'T00:00:00'); d.setDate(d.getDate() - 10); return ymd(d); })();
    await mk('tback', { title: 'Prep ops meeting', recurrence: 'anchored', recurrenceSeriesId: 'sback', recurrenceMonthDay: 1,
      dueDate: (() => { const d = new Date(back + 'T00:00:00'); d.setDate(d.getDate() - 1); return ymd(d); })(), todayDate: '' });
    await page.waitForTimeout(400);
    await page.evaluate(() => App.openRecurLogDate('tback'));
    await page.fill('#rld-date', back);
    await page.click('.rc-modal .btn-save');
    const bn = await page.evaluate(() => Data.get().tasks.find(x => x.recurrenceSeriesId === 'sback'));
    const exp1st = (() => { const d = new Date(back + 'T00:00:00'); return ymd(new Date(d.getFullYear(), d.getMonth() + 1, 1)); })();
    expect(bn && bn.dueDate === exp1st && bn.recurrenceLastCompletedAt === back, `backdated next ${bn && bn.dueDate} = ${exp1st}`);
    expect(await page.evaluate(id => Data.get().archive.find(a => a.id === id).archivedAt, 'tback') === back, 'archived on the backdated day');
    await gone('tback', 'backdated');
    await page.evaluate(() => { window.__FAKE_UID_DELAY = 0; });

    // Turning the nth chips off → every Monday (today's behavior).
    await page.evaluate(id => App.openRecurringModal(id), next[0].id);
    for (const b of await page.$$('#rm-rule-nth .rm-nth-btn.active')) await b.click();
    await page.evaluate(id => App._saveRecurModal(id), next[0].id);
    const plain = await page.evaluate(id => Data.findItem(id), next[0].id);
    expect(plain.recurrenceNth === null && JSON.stringify(plain.recurrenceWeekdays) === '[0]', 'no chips → nth null: ' + JSON.stringify(plain.recurrenceNth));
    console.log('  nth-recur assertions passed');
  },
};

// --mobile: phone ✓ on an anchored task → toast with the next date, no sheet, row gone.
async function phone(page) {
  const expect = (c, m) => { if (!c) throw new Error('assert: ' + m); };
  await page.evaluate(() => { window.__FAKE_UID_DELAY = 150; });
  const today = await page.evaluate(() => Data.localToday());
  await page.evaluate(t => { Data.upsertTask({ id: 'tph', type: 'standalone', status: 'recurring', title: 'Phone anchored', notes: '', tags: [],
    dateAdded: t, todayDate: t, todayOrder: 1, recurrence: 'anchored', recurrenceSeriesId: 'sph', recurrenceMonthDay: 15, dueDate: t }); App._phDone('tph'); }, today);
  await page.waitForTimeout(400);
  const toast = await page.textContent('.ph-toast');
  expect(/Done · ↻ next: \w{3} \w{3} 15/.test(toast), 'phone toast: ' + toast);
  expect(await page.evaluate(() => document.getElementById('modal-root').innerHTML.trim() === ''), 'no sheet');
  await page.waitForTimeout(900);
  expect(!(await page.evaluate(() => window.__FAKE_DB.tasks.some(x => x.id === 'tph'))), 'phone: gone from tasks');
  console.log('  nth-recur (phone) assertions passed');
}
