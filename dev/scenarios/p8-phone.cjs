// Prompt 8 — phone (run with --mobile): numbered Today, tap/swipe complete + undo, due recurring (in the Plan sheet since 2026-12-07), capture chips.
// Gestures + Plan sheet in depth: phone-plan.cjs.
const UID = '00000000-0000-0000-0000-000000000001';
const today = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; })();
const T = (id, title, order, extra) => ({ id, type: 'standalone', title, status: 'open', date_added: today, tags: [], user_id: UID, today_date: today, today_order: order, area: 'AMD', ...extra });
module.exports = {
  seed: () => ({ tasks: [
    T('a', 'RME one-pager', 1), T('b', 'Reply to cardiology', 2), T('c', 'COVID analysis plan', 3, { area: 'Research' }),
    { id: 'r', type: 'standalone', title: 'Clean cat fountain', status: 'recurring', recurrence: 'rolling', recurrence_interval_n: 5, recurrence_interval_unit: 'days', scheduled_date: today, area: 'Home', tags: [], user_id: UID },
  ] }),
  run: async (page) => {
    const expect = (c, m) => { if (!c) throw new Error('assert: ' + m); };
    expect(await page.isVisible('#mobile-app'), 'phone visible');
    expect(!(await page.isVisible('#ol-app')), 'desktop hidden');
    const nums = await page.$$eval('.ph-list .ph-num', e => e.map(x => x.textContent));
    expect(nums.join() === '1,2,3', 'numbered: ' + nums);
    await page.click('.ph-handle'); await page.waitForTimeout(300);
    expect((await page.textContent('#ph-sheet')).includes('Clean cat fountain'), 'due recurring pinned in Plan');
    await page.click('.ph-sheet-grab'); await page.waitForTimeout(300);
    await page.screenshot({ path: (process.env.SHOT_DIR || '.') + '/phone.png' });
    // tap circle → done, then undo
    await page.click('.ph-row[data-id="a"] .ph-done'); await page.waitForTimeout(300);
    expect(!(await page.$('.ph-row[data-id="a"]')), 'completed');
    await page.click('.ph-toast >> text=Undo'); await page.waitForTimeout(100);
    expect(await page.$('.ph-row[data-id="a"]'), 'undo restored');
    expect(!(await page.evaluate(() => Data.get().archive.some(x => x.id === 'a'))), 'undo un-archived');
    // swipe right on b
    const box = await page.$eval('.ph-row[data-id="b"]', el => { const r = el.getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2, w: r.width }; });
    await page.evaluate(({ x, y, w }) => {
      const el = document.querySelector('.ph-row[data-id="b"]');
      const mk = (type, cx) => { const t = new Touch({ identifier: 1, target: el, clientX: cx, clientY: y }); el.dispatchEvent(new TouchEvent(type, { touches: type === 'touchend' ? [] : [t], changedTouches: [t], bubbles: true, cancelable: true })); };
      mk('touchstart', x); mk('touchmove', x + 20); mk('touchmove', x + w * 0.6); mk('touchend', x + w * 0.6);
    }, box);
    await page.waitForTimeout(400);
    expect(!(await page.$('.ph-row[data-id="b"]')), 'swiped done');
    // recurring circle
    await page.click('.ph-handle'); await page.waitForTimeout(300);
    await page.click('.ph-off-row[data-id="r"] .ph-off-check'); await page.waitForTimeout(400);
    expect(await page.evaluate(() => Data.recurringTasks().length) === 1 && !(await page.$('.ph-off-row[data-id="r"]')), 'recurring completed + respawned');
    await page.click('.ph-sheet-grab'); await page.waitForTimeout(300);
    // capture with chips
    await page.tap('#ph-fab');
    await page.fill('#ph-cap-title', 'Renew hospital badge');
    await page.tap('.ph-cc:has(span:text-is("asap"))');
    await page.tap('.ph-cc:has(span:text-is("EDBA"))');
    await page.tap('.ph-cap-save');
    const t = await page.evaluate(() => Data.openTasks().find(x => x.title === 'Renew hospital badge'));
    expect(t && t.urgency === 'asap' && t.area === 'EDBA' && t.source === 'phone', 'captured with chips');
    expect(await page.inputValue('#ph-cap-title') === '', 'input cleared');
    // the phone title is plain text since 2026-12-07 — "every 1w" stays in the title
    await page.fill('#ph-cap-title', 'water plants every 1w');
    await page.press('#ph-cap-title', 'Enter'); await page.waitForTimeout(100);
    expect(await page.evaluate(() => Data.openTasks().some(x => x.title === 'Water plants every 1w') && !Data.recurringTasks().some(x => x.title.startsWith('Water plants'))), 'no parsing on the phone');
    console.log('  phone assertions passed');
  },
};
