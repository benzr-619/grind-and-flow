// Phone Today + gestures + Plan sheet (2026-12-07). Run with --mobile.
// Swipe left/right (commit + snap back + undo), recurring by swipe (+ undo removes the
// spawned occurrence), long-press reorder (+ no swipe after a lift), Plan sheet: open by
// tap / drag up, + adds to the END of Today with desktop's pulled telemetry, close by drag
// down / tap. Screenshots land in SHOT_DIR.
const UID = '00000000-0000-0000-0000-000000000001';
const d0 = new Date();
const ymd = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const today = ymd(d0);
const ago = n => { const d = new Date(d0); d.setDate(d.getDate() - n); return ymd(d); };
const T = (id, title, order, extra) => ({ id, type: 'standalone', title, status: 'open', date_added: today, tags: [], user_id: UID, today_date: today, today_order: order, area: 'AMD', ...extra });
const titles = ['RME one-pager', 'Reply to cardiology', 'COVID analysis plan', 'Email Mo', 'Sign charts', 'Poster draft', 'Budget sheet', 'Read paper', 'Call pharmacy', 'Order supplies', 'File expenses'];
module.exports = {
  seed: () => ({ tasks: [
    ...titles.map((t, i) => T('t' + (i + 1), t, i + 1)),
    // anchored weekly on today's weekday, on Today → swipe right rolls it to next week
    { id: 'rt', type: 'standalone', title: 'Prep ops meeting', status: 'recurring', recurrence: 'anchored', recurrence_weekdays: [(d0.getDay() + 6) % 7], due_date: today, recurrence_lead_days: 0, today_date: today, today_order: 12, area: 'Clinical', tags: [], user_id: UID },
    // offered: two open tasks + one due recurring (pinned)
    { id: 'o1', type: 'standalone', title: 'Renew badge', status: 'open', urgency: 'asap', date_added: ago(2), area: 'Home', tags: [], user_id: UID },
    { id: 'o2', type: 'standalone', title: 'Draft abstract', status: 'open', date_added: ago(20), area: 'Research', tags: [], user_id: UID },
    { id: 'r', type: 'standalone', title: 'Clean cat fountain', status: 'recurring', recurrence: 'rolling', recurrence_interval_n: 5, recurrence_interval_unit: 'days', scheduled_date: today, area: 'Home', tags: [], user_id: UID },
  ] }),
  run: async (page) => {
    const SHOT = (process.env.SHOT_DIR || '.') + '/';
    const expect = (c, m) => { if (!c) throw new Error('assert: ' + m); };
    const order = () => page.evaluate(() => Data.todayList().map(t => t.id));
    const rowBox = id => page.$eval(`.ph-row[data-id="${id}"]`, el => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top + r.height / 2, w: r.width, h: r.height }; });
    // fire touch events on a row (or any selector); pts = [[x,y], …]: first = start, last = end
    const touch = (sel, type, x, y) => page.evaluate(({ sel, type, x, y }) => {
      const el = document.querySelector(sel);
      const t = new Touch({ identifier: 1, target: el, clientX: x, clientY: y });
      el.dispatchEvent(new TouchEvent(type, { touches: type === 'touchend' ? [] : [t], changedTouches: [t], bubbles: true, cancelable: true }));
    }, { sel, type, x, y });
    const swipe = async (id, frac) => {
      const b = await rowBox(id); const sel = `.ph-row[data-id="${id}"]`;
      const x0 = b.x + b.w / 2, x1 = x0 + frac * b.w;
      await touch(sel, 'touchstart', x0, b.y);
      for (let i = 1; i <= 5; i++) await touch(sel, 'touchmove', x0 + (x1 - x0) * i / 5, b.y);
      return { sel, x1, y: b.y };
    };
    const swipeEnd = async s => { await touch(s.sel, 'touchend', s.x1, s.y); await page.waitForTimeout(350); };

    // ── layout ──
    expect(await page.isVisible('#mobile-app') && !(await page.isVisible('#ol-app')), 'phone shell');
    const nums = await page.$$eval('.ph-row .ph-num', e => e.map(x => x.textContent));
    expect(nums.join() === '1,2,3,4,5,6,7,8,9,10,11,12', 'numbered: ' + nums);
    expect(await page.$eval('.ph-ten', el => el.nextElementSibling.dataset.id) === 't11', 'quiet line after item 10');
    expect(!(await page.$('#mobile-app .ol-start, #mobile-app [class*="start"]')), 'no start button on phone');
    expect(!(await page.$('.ph-due')), 'no inline due list (it is in Plan)');
    expect((await page.textContent('.ph-handle-label')) === 'Plan · 3 offered', 'handle count: ' + await page.textContent('.ph-handle-label'));
    const handle = await page.$eval('.ph-handle', el => { const r = el.getBoundingClientRect(); return { right: r.right, h: r.height }; });
    expect(handle.right < 390 - 80 && handle.h >= 44, 'handle leaves bottom-right clear and is ≥44px: ' + JSON.stringify(handle));
    const small = await page.$$eval('.ph-done, .ph-handle', els => els.filter(e => { const r = e.getBoundingClientRect(); return r.width < 44 || r.height < 44; }).length);
    expect(small === 0, 'touch targets ≥44px');
    await page.screenshot({ path: SHOT + 'phone-today.png' });

    // ── swipe left: snap back under 35%, commit past it, undo ──
    let s = await swipe('t2', -0.2);
    expect(await page.$eval('.ph-row[data-id="t2"]', el => el.classList.contains('sw-left') && !el.classList.contains('arming')), 'left strip showing, not armed');
    await swipeEnd(s);
    expect((await order())[1] === 't2' && await page.$eval('.ph-row[data-id="t2"] .ph-fg', el => el.style.transform === ''), 'short swipe snaps back');
    s = await swipe('t2', -0.6);
    expect(await page.$eval('.ph-row[data-id="t2"]', el => el.classList.contains('arming')), 'armed past 35%');
    await page.screenshot({ path: SHOT + 'phone-swipe-left.png' });
    await swipeEnd(s);
    expect(!(await order()).includes('t2') && !(await page.$('.ph-row[data-id="t2"]')), 'swipe left = not today');
    expect(await page.evaluate(() => Data.findItem('t2').status === 'open' && Data.events().some(e => e.taskId === 't2' && e.event === 'sent_back' && e.meta.position === 2)), 'sent_back logged like desktop');
    expect((await page.textContent('.ph-toast')).includes('Not today'), 'not-today toast');
    expect((await page.textContent('.ph-handle-label')) === 'Plan · 4 offered', 'sent back → offered');
    await page.click('.ph-toast >> text=Undo'); await page.waitForTimeout(100);
    expect((await order())[1] === 't2', 'undo puts it back in slot 2');

    // ── swipe right: done + undo ──
    s = await swipe('t1', 0.6);
    await page.screenshot({ path: SHOT + 'phone-swipe-right.png' });
    await swipeEnd(s);
    expect(await page.evaluate(() => !Data.findItem('t1') && Data.get().archive.some(a => a.id === 't1')), 'swipe right = done (archived)');
    await page.click('.ph-toast >> text=Undo'); await page.waitForTimeout(100);
    expect(await page.evaluate(() => Data.findItem('t1') && !Data.get().archive.some(a => a.id === 't1')) && (await order())[0] === 't1', 'done undo');

    // ── recurring by swipe: rolls to next week; undo removes the spawned occurrence ──
    s = await swipe('rt', 0.6); await swipeEnd(s);
    const nextDue = await page.evaluate(() => { const n = Data.recurringTasks().find(t => t.title === 'Prep ops meeting'); return n && n.id !== 'rt' ? n.dueDate : null; });
    const wk = new Date(d0); wk.setDate(wk.getDate() + 7);
    expect(nextDue === ymd(wk), 'recurring rolled to next due: ' + nextDue);
    expect((await page.textContent('.ph-toast')).includes('↻ next'), 'toast shows next date');
    await page.click('.ph-toast >> text=Undo'); await page.waitForTimeout(100);
    expect(await page.evaluate(() => Data.recurringTasks().filter(t => t.title === 'Prep ops meeting').map(t => t.id).join() === 'rt' && !Data.get().archive.some(a => a.id === 'rt')), 'recurring undo removes the spawn');
    s = await swipe('rt', 0.6); await swipeEnd(s);
    await page.waitForTimeout(4200); // toast expires — completion stands
    expect(await page.evaluate(() => !Data.findItem('rt') && Data.recurringTasks().some(t => t.title === 'Prep ops meeting')), 'recurring completion stands');

    // ── long-press reorder: t3 (slot 3) → slot 1 ──
    let b = await rowBox('t3'); const sel3 = '.ph-row[data-id="t3"]';
    await touch(sel3, 'touchstart', b.x + 60, b.y);
    await page.waitForTimeout(400);
    expect(await page.$eval(sel3, el => el.classList.contains('lifted')), 'lifted after hold');
    for (let i = 1; i <= 6; i++) await touch(sel3, 'touchmove', b.x + 60 + i * 30, b.y - (2.2 * b.h) * i / 6); // sideways drift must not swipe
    expect(await page.$eval(sel3, el => !el.classList.contains('swiping') && el.querySelector('.ph-fg').style.transform === ''), 'no swipe during a lift');
    await page.waitForTimeout(250);
    await page.screenshot({ path: SHOT + 'phone-reorder.png' });
    await touch(sel3, 'touchend', b.x + 240, b.y - 2.2 * b.h); await page.waitForTimeout(200);
    expect((await order()).slice(0, 3).join() === 't3,t1,t2', 'reordered: ' + (await order()).slice(0, 3));
    expect(await page.evaluate(() => Data.events().some(e => e.taskId === 't3' && e.event === 'reordered' && e.meta.from === 3 && e.meta.to === 1)), 'reordered event like desktop');
    expect(await page.evaluate(() => Data.get().tasks.find(t => t.id === 't3').todayOrder === 1), 'todayOrder written');
    // a quick horizontal swipe never becomes a lift
    s = await swipe('t4', 0.2); await page.waitForTimeout(400);
    expect(await page.$eval('.ph-row[data-id="t4"]', el => !el.classList.contains('lifted')), 'swipe never lifts');
    await swipeEnd(s);
    // a vertical move before the hold = scroll, nothing happens
    b = await rowBox('t5');
    await touch('.ph-row[data-id="t5"]', 'touchstart', b.x + 60, b.y);
    await touch('.ph-row[data-id="t5"]', 'touchmove', b.x + 60, b.y - 40);
    await page.waitForTimeout(400);
    expect(await page.$eval('.ph-row[data-id="t5"]', el => !el.classList.contains('lifted')), 'scroll never lifts');
    await touch('.ph-row[data-id="t5"]', 'touchend', b.x + 60, b.y - 40);

    // ── Plan sheet ──
    expect(!(await page.evaluate(() => Data.events().some(e => e.event === 'offered'))), 'no offered events while closed');
    await page.click('.ph-handle'); await page.waitForTimeout(350);
    const top = await page.$eval('#ph-sheet', el => el.getBoundingClientRect().top);
    expect(Math.abs(top - 844 * 0.15) < 4, 'sheet ≈85% tall: top ' + top);
    const offIds = await page.$$eval('.ph-off-row', e => e.map(x => x.dataset.id));
    expect(offIds[0] === 'r' && offIds.includes('o1') && offIds.includes('o2'), 'pinned recurring first: ' + offIds);
    expect(await page.evaluate(ids => ids.every(id => Data.events().some(e => e.taskId === id && e.event === 'offered')), offIds), 'offered events logged on open');
    expect(await page.$('.ph-off-row[data-id="r"] .ph-off-check'), 'pinned ✓');
    await page.screenshot({ path: SHOT + 'phone-plan.png' });
    const n0 = (await order()).length;
    const rankO1 = offIds.indexOf('o1') + 1;
    await page.click('.ph-off-row[data-id="o1"] .ph-add'); await page.waitForTimeout(300);
    let ord = await order();
    expect(ord[ord.length - 1] === 'o1' && ord.length === n0 + 1, 'added to END of Today');
    const ev = await page.evaluate(() => Data.events().find(e => e.taskId === 'o1' && e.event === 'pulled').meta);
    expect(ev.from === 'offered' && ev.offeredRank === rankO1 && ev.toPosition === n0 + 1 && typeof ev.score === 'number' && ev.parts, 'pulled telemetry: ' + JSON.stringify(ev));
    expect(await page.evaluate(() => document.getElementById('mobile-app').classList.contains('sheet-open')) && !(await page.$('.ph-off-row[data-id="o1"]')), 'sheet stays open, item left the list');
    await page.click('.ph-off-row[data-id="r"] .ph-add'); await page.waitForTimeout(300);
    ord = await order();
    expect(ord[ord.length - 1] === 'r', 'second add also at the end');
    expect(await page.evaluate(() => Data.events().find(e => e.taskId === 'r' && e.event === 'pulled').meta.pinned === true), 'pinned pull meta');
    expect((await page.textContent('.ph-handle-label')) === 'Plan · 1 offered', 'count updates: ' + await page.textContent('.ph-handle-label') + ' ' + await page.$$eval('.ph-off-row', e => e.map(x => x.dataset.id)));
    // close by dragging the top bar down
    const g = await page.$eval('.ph-sheet-grab', el => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 20 }; });
    await touch('.ph-sheet-grab', 'touchstart', g.x, g.y);
    for (let i = 1; i <= 5; i++) await touch('.ph-sheet-grab', 'touchmove', g.x, g.y + i * 50);
    await touch('.ph-sheet-grab', 'touchend', g.x, g.y + 250); await page.waitForTimeout(350);
    expect(await page.evaluate(() => !document.getElementById('mobile-app').classList.contains('sheet-open') && document.getElementById('ph-sheet').inert), 'drag down closes');
    // open by dragging the handle up, close by tapping the top bar
    const h = await page.$eval('.ph-handle', el => { const r = el.getBoundingClientRect(); return { x: r.left + 30, y: r.top + 20 }; });
    await touch('.ph-handle', 'touchstart', h.x, h.y);
    for (let i = 1; i <= 4; i++) await touch('.ph-handle', 'touchmove', h.x, h.y - i * 20);
    await touch('.ph-handle', 'touchend', h.x, h.y - 80); await page.waitForTimeout(350);
    expect(await page.evaluate(() => document.getElementById('mobile-app').classList.contains('sheet-open')), 'drag up opens');
    await page.click('.ph-sheet-grab'); await page.waitForTimeout(350);
    expect(await page.evaluate(() => !document.getElementById('mobile-app').classList.contains('sheet-open')), 'tap closes');

    // capture still works
    await page.tap('#ph-fab');
    await page.fill('#ph-cap-title', 'Renew parking permit');
    await page.tap('.ph-cap-save');
    await page.evaluate(() => App._phCapClose());
    expect(await page.evaluate(() => Data.openTasks().some(t => t.title === 'Renew parking permit' && t.source === 'phone' && !t.todayDate)), 'capture still saves to Offered');
    expect((await page.textContent('.ph-handle-label')) === 'Plan · 2 offered', 'captured item in Plan count');
    console.log('  phone-plan assertions passed');
  },
};
