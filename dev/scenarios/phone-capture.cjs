// Phone capture (2026-12-07): floating + → entry sheet. Run with --mobile.
// + visible on Today / hidden under the Plan sheet · open focuses the title · plain title
// saves (no parsing) · every chip maps to what the desktop bar stores · pick date (stubbed
// picker) · + Today appends with the `pulled {from:'entry'}` event · idea / done disable
// the chips that don't apply · done with and without time → archive + done event, then the
// desktop Log shows them · several saves in a row keep the sheet open + focused · the
// sheet follows a simulated keyboard (visualViewport) · swipe down / tap outside close.
const UID = '00000000-0000-0000-0000-000000000001';
const d0 = new Date();
const ymd = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const today = ymd(d0);
const plus = n => { const d = new Date(d0); d.setDate(d.getDate() + n); return ymd(d); };
const T = (id, title, order) => ({ id, type: 'standalone', title, status: 'open', date_added: today, tags: [], user_id: UID, today_date: today, today_order: order });
module.exports = {
  seed: () => ({ tasks: [T('a', 'Sign charts', 1), T('b', 'Email Mo', 2),
    { id: 'o1', type: 'standalone', title: 'Renew badge', status: 'open', date_added: today, tags: [], user_id: UID }] }),
  run: async (page, { mobile }) => {
    const SHOT = (process.env.SHOT_DIR || '.') + '/';
    const expect = (c, m) => { if (!c) throw new Error('assert: ' + m); };
    if (!mobile) {
      expect(!(await page.isVisible('#ph-fab')), 'no + on desktop');
      console.log('  phone-capture (desktop: hidden) passed'); return;
    }
    const find = t => page.evaluate(t => Data.get().tasks.find(x => x.title === t) || null, t);
    const chip = l => page.tap(`#ph-cap-chips .ph-cc:has(span:text-is("${l}"))`, { force: true });
    const lit = () => page.$$eval('#ph-cap-chips .ph-cc.on span', e => e.map(x => x.textContent));
    const focused = () => page.evaluate(() => document.activeElement && document.activeElement.id);
    const save = () => page.tap('.ph-cap-save');
    const toast = () => page.textContent('.ph-toast');
    const isOpen = () => page.evaluate(() => document.getElementById('mobile-app').classList.contains('cap-open'));
    const hit = sel => page.$$eval(sel, els => els.map(e => { const r = e.getBoundingClientRect(); return Math.min(r.width, r.height); }));

    // + visible, 56px, bottom-right, clear of the Plan handle; old capture gone
    expect(!(await page.$('.ph-capture')) && !(await page.$('#ph-input')), 'old capture bar removed');
    const fab = await page.$eval('#ph-fab', e => { const r = e.getBoundingClientRect(); return { r: innerWidth - r.right, b: innerHeight - r.bottom, w: r.width }; });
    expect(fab.w >= 44 && fab.r <= 24 && fab.b <= 40, '+ bottom-right: ' + JSON.stringify(fab));
    const handle = await page.$eval('.ph-handle', e => e.getBoundingClientRect().right);
    expect(handle < 390 - 16 - 56, 'Plan handle clear of the +');
    // hidden while the Plan panel is open
    await page.tap('.ph-handle'); await page.waitForTimeout(350);
    expect(await page.$eval('#ph-fab', e => getComputedStyle(e).opacity === '0' && getComputedStyle(e).pointerEvents === 'none'), '+ hidden under Plan');
    await page.tap('.ph-sheet-grab'); await page.waitForTimeout(350);
    expect(await page.$eval('#ph-fab', e => getComputedStyle(e).opacity === '1'), '+ back after Plan closes');

    // open → title focused, sheet up
    await page.tap('#ph-fab'); await page.waitForTimeout(300);
    expect(await isOpen() && await focused() === 'ph-cap-title', 'open + title focused');
    expect(Math.min(...await hit('.ph-cc')) >= 44 && Math.min(...await hit('.ph-cap-save')) >= 44, 'targets ≥ 44px');
    const rows = await page.$$eval('.ph-cc-row', rs => rs.map(r => [...r.querySelectorAll('span')].map(s => s.textContent)));
    expect(JSON.stringify(rows) === JSON.stringify([['Research','AMD','EDBA','Home','Clinical'], ['asap','soonish','in 3d','in 1w','pick date','idea'], ['+ Today','quick','done']]), 'chip rows: ' + JSON.stringify(rows));
    await page.screenshot({ path: SHOT + 'phone-capture-open.png' });

    // 1. title only — plain text, no parsing (only capitalization)
    await page.fill('#ph-cap-title', 'water plants every 1w #amd asap');
    await save();
    let t = await find('Water plants every 1w #AMD asap');
    expect(t && t.status === 'open' && !t.area && !t.urgency && !t.dueDate && !t.todayDate && t.source === 'phone' && t.dateAdded === today, 'title only, unparsed: ' + JSON.stringify(t));
    expect((await toast()).trim() === 'Added', 'toast: ' + await toast());
    expect(await isOpen() && await focused() === 'ph-cap-title' && (await page.inputValue('#ph-cap-title')) === '', 'stays open, cleared, focused');
    expect(await page.evaluate(id => Data.events().some(e => e.taskId === id && e.event === 'added'), t.id), 'added event');

    // 2. area + soonish; chip taps keep focus on the title
    await page.fill('#ph-cap-title', 'review edba slides');
    await chip('EDBA'); await chip('soonish');
    expect(await focused() === 'ph-cap-title', 'chip tap keeps focus');
    expect((await lit()).join() === 'EDBA,soonish', 'lit: ' + await lit());
    await chip('EDBA'); expect((await lit()).join() === 'soonish', 'area tap again clears'); await chip('EDBA');
    await page.press('#ph-cap-title', 'Enter');
    t = await find('Review EDBA slides');
    expect(t && t.area === 'EDBA' && t.urgency === 'soonish', 'EDBA soonish');
    expect((await toast()).trim() === 'Added · EDBA · soonish', 'toast: ' + await toast());
    expect((await lit()).length === 0, 'chips reset');
    await page.screenshot({ path: SHOT + 'phone-capture-toast.png' });

    // 3. asap + quick, in 3d, in 1w (when chips are one choice)
    await page.fill('#ph-cap-title', 'Call pharmacy'); await chip('asap'); await chip('quick'); await chip('Clinical'); await save();
    t = await find('Call pharmacy'); expect(t.urgency === 'asap' && t.effort === 'S' && t.area === 'Clinical', 'asap quick clinical');
    await page.fill('#ph-cap-title', 'Grant draft'); await chip('asap'); await chip('in 3d');
    expect((await lit()).join() === 'in 3d', 'when chips exclusive');
    await save(); t = await find('Grant draft'); expect(t.dueDate === plus(3) && !t.urgency, 'in 3d → ' + t.dueDate);
    await page.fill('#ph-cap-title', 'Budget sheet'); await chip('in 1w'); await save();
    t = await find('Budget sheet'); expect(t.dueDate === plus(7), 'in 1w → ' + t.dueDate);

    // 4. pick date (native picker stubbed)
    await page.evaluate(d => { HTMLInputElement.prototype.showPicker = function () { this.value = d; this.dispatchEvent(new Event('change')); }; }, plus(10));
    await page.fill('#ph-cap-title', 'Renew passport'); await chip('pick date');
    expect((await lit())[0].startsWith('by '), 'date chip shows the date: ' + await lit());
    await save(); t = await find('Renew passport'); expect(t.dueDate === plus(10), 'picked date');

    // 5. idea wins: + Today / quick disabled
    await page.fill('#ph-cap-title', 'Podcast idea'); await chip('+ Today'); await chip('idea');
    expect((await lit()).join() === 'idea', 'idea clears + Today: ' + await lit());
    await chip('quick'); expect((await lit()).join() === 'idea', 'quick disabled for an idea');
    await save(); t = await find('Podcast idea'); expect(t.urgency === 'idea' && !t.todayDate && !t.effort, 'idea');
    expect((await toast()).startsWith('Idea saved'), 'idea toast');

    // 6. + Today → end of Today, desktop Shift+Enter telemetry
    await page.fill('#ph-cap-title', 'Order supplies'); await chip('+ Today'); await chip('Home'); await save();
    const list = await page.evaluate(() => Data.todayList().map(x => x.title));
    expect(list[list.length - 1] === 'Order supplies' && list.length === 3, 'end of Today: ' + list);
    t = await find('Order supplies');
    const pulled = await page.evaluate(id => Data.events().find(e => e.taskId === id && e.event === 'pulled'), t.id);
    expect(pulled && pulled.meta.from === 'entry' && pulled.meta.toPosition === 3, 'pulled meta: ' + JSON.stringify(pulled && pulled.meta));
    expect((await page.$$eval('.ph-row .ph-title', e => e.map(x => x.textContent))).pop() === 'Order supplies', 'row shown last');
    expect((await toast()).trim() === 'Added · Home · Today', 'toast: ' + await toast());

    // 7. done — time field appears, other chips off; without time, then with time
    await page.fill('#ph-cap-title', 'Signed out to night team'); await chip('asap'); await chip('done');
    expect(await page.isVisible('#ph-cap-secs') && (await lit()).join() === 'done', 'done clears + shows time');
    await chip('in 3d'); expect((await lit()).join() === 'done', 'date disabled under done');
    await save();
    await page.fill('#ph-cap-title', 'Chart review'); await chip('done'); await chip('AMD');
    await page.fill('#ph-cap-secs', 'abc'); await save();
    expect((await toast()).startsWith('Time:') && !(await page.evaluate(() => Data.get().archive.some(a => a.title === 'Chart review'))), 'bad time rejected');
    await page.fill('#ph-cap-secs', '1h30'); await save();
    expect((await toast()).trim() === 'Logged done · AMD · 1h 30m', 'done toast: ' + await toast());
    expect(!(await page.isVisible('#ph-cap-secs')), 'time field hides after save');
    const logged = await page.evaluate(() => ['Signed out to night team', 'Chart review'].map(ti => {
      const a = Data.get().archive.find(x => x.title === ti); const ev = a && Data.events().find(e => e.taskId === a.id && e.event === 'done');
      return a && { arch: a.archivedAt, type: a.type, area: a.area, secs: ev && ev.seconds, meta: ev && ev.meta, task: Data.get().tasks.some(x => x.title === ti) };
    }));
    expect(logged[0] && logged[0].secs === 0 && logged[0].arch === logged[1].arch && !logged[0].task && logged[0].type === 'standalone', 'done no time: ' + JSON.stringify(logged[0]));
    expect(logged[1] && logged[1].secs === 5400 && logged[1].area === 'AMD' && logged[1].meta.logged && logged[1].meta.source === 'phone', 'done 1h30: ' + JSON.stringify(logged[1]));

    // 8. keyboard: simulate iOS shrinking the visual viewport
    await page.evaluate(() => {
      const vv = window.visualViewport;
      Object.defineProperty(vv, 'height', { get: () => 844 - 336, configurable: true });
      Object.defineProperty(vv, 'offsetTop', { get: () => 0, configurable: true });
      vv.dispatchEvent(new Event('resize'));
    });
    const kb = await page.$eval('#ph-cap', e => ({ bottom: e.getBoundingClientRect().bottom, top: e.getBoundingClientRect().top, cls: e.className }));
    expect(Math.abs(kb.bottom - 508) <= 1 && kb.top > 0 && kb.cls.includes('kb-up'), 'sheet above the keyboard: ' + JSON.stringify(kb));
    await page.fill('#ph-cap-title', 'Reply to cardiology'); await save();
    const tb = await page.$eval('.ph-toast', e => e.getBoundingClientRect().bottom);
    expect(tb <= kb.top, 'toast above the sheet');
    await page.screenshot({ path: SHOT + 'phone-capture-keyboard.png' });
    await page.evaluate(() => { const vv = window.visualViewport; delete vv.height; delete vv.offsetTop; vv.dispatchEvent(new Event('resize')); });

    // 9. close: swipe down the grab bar, tap outside
    const g = await page.$eval('.ph-cap-grab', e => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 10 }; });
    const touch = (type, y) => page.evaluate(({ type, x, y }) => {
      const el = document.querySelector('.ph-cap-grab'); const t = new Touch({ identifier: 1, target: el, clientX: x, clientY: y });
      el.dispatchEvent(new TouchEvent(type, { touches: type === 'touchend' ? [] : [t], changedTouches: [t], bubbles: true, cancelable: true }));
    }, { type, x: g.x, y });
    await touch('touchstart', g.y); await touch('touchmove', g.y + 40); await touch('touchmove', g.y + 120); await touch('touchend', g.y + 120);
    await page.waitForTimeout(300);
    expect(!(await isOpen()) && await page.$eval('#ph-cap', e => e.inert), 'swipe down closes');
    await page.tap('#ph-fab'); await page.waitForTimeout(250);
    await page.mouse.click(195, 80); await page.waitForTimeout(300);
    expect(!(await isOpen()), 'tap outside closes');
    expect(await page.$eval('#ph-fab', e => getComputedStyle(e).opacity === '1'), '+ back');
    expect((await page.textContent('.ph-handle-label')).includes('offered'), 'Plan count still renders');

    // 10. the desktop Log shows the phone's done entries the same way as "done 1h"
    await page.setViewportSize({ width: 1360, height: 900 }); await page.waitForTimeout(400);
    await page.evaluate(() => App.olGo('log')); await page.waitForTimeout(400);
    const logRows = await page.$$eval('.lg-row', rs => rs.map(r => r.textContent.replace(/\s+/g, ' ')));
    expect(logRows.some(r => r.includes('Chart review') && r.includes('1h 30m')), 'Log row with time: ' + logRows);
    expect(logRows.some(r => r.includes('Signed out to night team')), 'Log row without time');
    console.log('  phone-capture assertions passed');
  },
};
