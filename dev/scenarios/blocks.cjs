// Part B (2026-11-29): time blocks, done-logging, starting from the bar, hover start, Log edits.
//   A. step-2 chips · "done" / "done 1h30" / "block 45m" → Log only (archive row + done event), never a task
//   B. "block" + Enter → pop-out (with activation) in flow, no task; 10 min → close window → logged once
//      "block" again → 3 min → Done → logged once; flow toggle hidden in a block
//   C. ⌥S with a close match → starts that task (started meta position); ⌥⇧S with a new title →
//      created at the TOP of Today, started in flow; ⌥S with "block" in the bar → starts a block
//   D. Log: blocks distinct (no ✓), in week + area totals; inline minutes edit writes the done event
const UID = '00000000-0000-0000-0000-000000000001';
const today = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; })();
const T = (id, title, o = {}) => ({ id, type: 'standalone', title, status: 'open', date_added: today, tags: [], user_id: UID, ...o });
const MIN = 60 * 1000;
module.exports = {
  pip: 'stub',
  seed: () => ({ tasks: [
    T('a', 'First thing', { today_date: today, today_order: 1 }),
    T('b', 'Second thing', { today_date: today, today_order: 2 }),
    T('g', 'Grant budget revision', { area: 'Research' }),
  ] }),
  before: async (page) => { await page.clock.install(); },
  run: async (page) => {
    const expect = (c, m) => { if (!c) throw new Error('assert: ' + m); };
    const wait = (ms = 250) => page.waitForTimeout(ms);
    const run = ms => page.clock.runFor(ms);
    const near = (v, target, tol, label) => expect(v != null && Math.abs(v - target) <= tol, `${label}: ${v} ≉ ${target}`);
    const state = () => page.evaluate(() => ({
      tasks: Data.get().tasks.map(t => ({ id: t.id, title: t.title, todayDate: t.todayDate, todayOrder: t.todayOrder })),
      archive: Data.get().archive.map(a => ({ id: a.id, type: a.type, title: a.title, area: a.area, archivedAt: a.archivedAt })),
      events: Data.events().map(e => ({ id: e.id, event: e.event, taskId: e.taskId, minutes: e.minutes, seconds: e.seconds, meta: e.meta })),
    }));
    const bar = '#ol-input-today';
    const kh = () => page.textContent('#ol-entry-today .ol-keyhint');
    const entry = async (title, when, area) => {
      await page.click(bar); await page.keyboard.type(title); await page.keyboard.press('Tab');
      await page.keyboard.type(when);
      if (area) { await page.keyboard.press('Tab'); await page.keyboard.type(area); }
    };
    const archOf = (s, title) => s.archive.find(a => a.title === title);
    const doneEv = (s, id) => s.events.filter(e => e.taskId === id && e.event === 'done');

    // ── A. chips + past entries ──
    await page.click(bar); await page.keyboard.type('Wrote discharge note'); await page.keyboard.press('Tab');
    const chips = await page.$$eval('#ol-entry-today .ol-hints .ol-chip', e => e.map(x => x.textContent));
    expect(JSON.stringify(chips) === JSON.stringify(['asap', 'soonish', 'quick', 'idea', 'block', 'done 45m', 'every 2w', 'in 3d']), 'step-2 chips: ' + chips);
    await page.click('#ol-entry-today .ol-chip >> text=done 45m'); await wait(100);
    expect(await page.inputValue(bar) === 'done 45m', 'chip inserts its text');
    expect((await kh()).includes('log as done'), 'keyhint for done: ' + await kh());
    await page.keyboard.press('Escape');
    // done (no time) → 0 seconds
    await entry('Wrote discharge note', 'done', 'a'); await page.keyboard.press('Enter'); await wait(150);
    expect((await kh()).includes('✓ Wrote discharge note'), 'done flash: ' + await kh());
    let s = await state();
    let r = archOf(s, 'Wrote discharge note');
    expect(r && r.type === 'standalone' && r.area === 'AMD' && r.archivedAt === today, 'done row: ' + JSON.stringify(r));
    let de = doneEv(s, r.id);
    expect(de.length === 1 && de[0].seconds === 0 && de[0].meta.logged === true, 'done event 0s: ' + JSON.stringify(de));
    expect(!s.tasks.some(t => t.title === 'Wrote discharge note'), 'done never a task');
    // done 1h30 · block 45m (Shift+Enter behaves the same)
    await entry('Reviewed charts', 'done 1h30', 'e'); await page.keyboard.press('Enter'); await wait(150);
    await entry('Read papers', 'block 45m', 'r'); await page.keyboard.press('Shift+Enter'); await wait(150);
    expect((await kh()).includes('block logged · 45m'), 'block flash: ' + await kh());
    s = await state();
    expect(doneEv(s, archOf(s, 'Reviewed charts').id)[0].seconds === 5400, 'done 1h30 = 5400s');
    const pb = archOf(s, 'Read papers');
    expect(pb.type === 'block' && pb.area === 'Research', 'past block row: ' + JSON.stringify(pb));
    const pbe = doneEv(s, pb.id)[0];
    expect(pbe.seconds === 2700 && pbe.minutes === 45 && pbe.meta.block && pbe.meta.logged, 'past block event: ' + JSON.stringify(pbe));
    expect(!s.tasks.some(t => /Read papers|Reviewed charts/.test(t.title)), 'never tasks');
    expect(await page.evaluate(() => window.__pipCalls.length) === 0, 'past entries start no timer');
    // a bad duration doesn't save
    await entry('Something', 'block soon'); await page.keyboard.press('Tab'); await wait(50);
    expect((await kh()).includes("didn't catch"), 'block soon is invalid');
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    // dup hint hidden for log-only entries
    await entry('Grant budget revision', 'done'); await wait(100);
    expect(await page.$eval('#ol-entry-today .ol-dup', e => e.hidden), 'no dup hint on a done entry');
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    await run(2000); await wait(50); // let the flashes expire (page.clock drives setTimeout)

    // ── B. live block ──
    await entry('Deep work on grant', 'block', 'r');
    expect((await kh()).includes('start block'), 'keyhint for block: ' + await kh());
    let pop = page.waitForEvent('popup');
    await page.keyboard.press('Enter');
    let pip = await pop; await wait(300);
    let calls = await page.evaluate(() => window.__pipCalls);
    expect(calls.length === 1 && calls[0].active === true, 'Enter opened the pop-out with activation');
    expect((await page.textContent('#ol-focus-line')).includes('block: Deep work on grant'), 'Today line says block');
    s = await state();
    expect(!s.tasks.some(t => t.title === 'Deep work on grant'), 'live block is not a task');
    expect(!s.events.some(e => e.event === 'started' && /^blk/.test(e.taskId)), 'no started event for a block');
    await pip.hover('#pip-stage'); await wait(150);
    const hov = (await pip.textContent('#pip-hover')).replace(/\s+/g, ' ');
    expect(hov.includes('block · flow') && !/\bFlow\b/.test(hov.replace('block · flow', '')) && !hov.includes('Skip'), 'block hover: ' + hov);
    await page.evaluate(() => App.toggleFlow()); // no-op in a block
    expect((await pip.textContent('.pip-state')).trim() === 'block · flow', 'still flow');
    await run(10 * MIN); await wait(100);
    expect(!(await pip.$eval('#pip-stage', el => el.classList.contains('boundary-settle'))), 'no boundary in a block');
    // not in Everything / Offered
    expect(!(await page.textContent('#ol-offered')).includes('Deep work'), 'not in Offered');
    await pip.close(); await wait(300);
    s = await state();
    const lb = s.archive.filter(a => a.title === 'Deep work on grant');
    expect(lb.length === 1 && lb[0].type === 'block' && lb[0].area === 'Research', 'live block logged once: ' + JSON.stringify(lb));
    const lbe = doneEv(s, lb[0].id);
    expect(lbe.length === 1 && lbe[0].meta.flow === true && lbe[0].meta.block === true, 'block event: ' + JSON.stringify(lbe));
    near(lbe[0].seconds, 600, 3, 'live block seconds');
    expect(!(await page.$('#ol-focus-line .ol-focus-line')), 'session ended');
    // block → Done
    await entry('Email triage', 'block'); pop = page.waitForEvent('popup'); await page.keyboard.press('Enter');
    pip = await pop; await wait(300);
    await run(3 * MIN); await wait(100);
    await pip.hover('#pip-stage'); await pip.click('.pip-controls >> text=Done'); await wait(300);
    s = await state();
    const eb = s.archive.filter(a => a.title === 'Email triage');
    expect(eb.length === 1 && eb[0].area === null, 'Done logs the block once: ' + JSON.stringify(eb));
    near(doneEv(s, eb[0].id)[0].seconds, 180, 3, 'done block seconds');
    expect(doneEv(s, eb[0].id).length === 1, 'one event');

    // ── C. ⌥S / ⌥⇧S from the bar ──
    await page.click(bar); await page.keyboard.type('grant budget');
    pop = page.waitForEvent('popup'); await page.keyboard.press('Alt+KeyS');
    pip = await pop; await wait(300);
    expect(await page.inputValue(bar) === '', 'bar cleared');
    expect((await page.textContent('#ol-focus-line')).includes('in focus: Grant budget revision'), 'close match started');
    s = await state();
    let st = s.events.filter(e => e.event === 'started' && e.taskId === 'g').pop();
    expect(st && st.meta && st.meta.position === null && st.meta.todaySize === 2, 'started meta (not on Today): ' + JSON.stringify(st && st.meta));
    expect(s.tasks.length === 3, 'no task created for a match');
    // ⌥⇧S with a new title → top of Today, flow (ends the running session first)
    await page.click(bar); await page.keyboard.type('Write abstract #r asap');
    await page.keyboard.press('Alt+Shift+KeyS'); await wait(400);
    s = await state();
    const nt = s.tasks.find(t => t.title === 'Write abstract');
    expect(nt && nt.todayDate === today, 'new task on Today: ' + JSON.stringify(nt));
    const order = await page.$$eval('.ol-row-title', e => e.map(x => x.textContent));
    expect(order[0] === 'Write abstract', 'at the top of Today: ' + order);
    st = s.events.filter(e => e.event === 'started' && e.taskId === nt.id).pop();
    expect(st.meta.position === 1 && st.meta.todaySize === 3 && st.meta.flow === true, 'started meta: ' + JSON.stringify(st.meta));
    const pulled = s.events.find(e => e.event === 'pulled' && e.taskId === nt.id);
    expect(pulled.meta.from === 'entry' && pulled.meta.toPosition === 1, 'pulled toPosition 1: ' + JSON.stringify(pulled.meta));
    const gst = s.events.filter(e => e.event === 'started' && e.taskId === 'g').pop();
    expect(gst.seconds != null || gst.minutes == null, 'previous session ended as Back');
    expect((await page.evaluate(() => Data.findItem(Data.todayList()[0].id).urgency)) === 'asap', 'normal parse (asap)');
    // ⌥S with "block" in the bar → block
    await page.click(bar); await page.keyboard.type('Admin hour'); await page.keyboard.press('Tab'); await page.keyboard.type('block');
    await page.keyboard.press('Alt+KeyS'); await wait(300);
    expect((await page.textContent('#ol-focus-line')).includes('block: Admin hour'), '⌥S with block starts a block');
    await run(2 * MIN);
    await page.evaluate(() => App.removeFromDoing()); await wait(200);
    s = await state();
    expect(s.archive.filter(a => a.title === 'Admin hour' && a.type === 'block').length === 1, 'Admin hour logged');
    // empty bar → item 1 (unchanged)
    await page.click(bar); await page.keyboard.press('Alt+KeyS'); await wait(300);
    expect((await page.textContent('#ol-focus-line')).includes('in focus: Write abstract'), 'empty bar → Today item 1');
    await page.evaluate(() => App.removeFromDoing()); await wait(200);

    // ── D. Log ──
    await page.click('text=log'); await wait(300);
    const blockRow = '.lg-row.lg-block:has-text("Read papers")';
    expect(await page.$(blockRow), 'block row in the Log');
    expect((await page.textContent(blockRow + ' .lg-mk')).trim() === '', 'block has no ✓');
    expect(!(await page.$(blockRow + ' >> text=restore')), 'no restore on a block');
    expect((await page.textContent('.lg-row:has-text("Reviewed charts") .lg-mk')).trim() === '✓', 'finished rows have ✓');
    const areas = await page.$$eval('.lg-sum-row:not(.lg-sum-total):not(.zero)', e => e.map(r => r.querySelector('.lg-sum-a').textContent + ' ' + r.querySelector('.lg-sum-v').textContent).join(' | '));
    expect(areas.includes('Research') && areas.includes('EDBA 1h 30m'), 'area totals: ' + areas);
    const total0 = await page.textContent('.lg-big');
    // inline edit: done row 0 → 20m
    await page.hover('.lg-row:has-text("Wrote discharge note")');
    await page.click('.lg-row:has-text("Wrote discharge note") .lg-m-edit'); await wait(50);
    await page.keyboard.type('20'); await page.keyboard.press('Enter'); await wait(150);
    s = await state();
    const dn = doneEv(s, archOf(s, 'Wrote discharge note').id)[0];
    expect(dn.seconds === 1200 && dn.minutes === 20, 'edit wrote the done event: ' + JSON.stringify(dn));
    expect((await page.textContent('.lg-row:has-text("Wrote discharge note") .lg-m')).trim() === '20m', 'row shows 20m');
    // edit a block: 45m → 1h30
    await page.click(blockRow + ' .lg-m-edit'); await page.keyboard.type('1h30'); await page.keyboard.press('Enter'); await wait(150);
    s = await state();
    expect(doneEv(s, pb.id)[0].seconds === 5400, 'block edit → 5400s');
    // Esc cancels
    await page.click(blockRow + ' .lg-m-edit'); await page.keyboard.type('5'); await page.keyboard.press('Escape'); await wait(150);
    expect((await state()).events.find(e => e.id === doneEv(s, pb.id)[0].id).seconds === 5400, 'Esc cancels');
    expect(total0 !== await page.textContent('.lg-big'), 'week total moved: ' + total0 + ' → ' + await page.textContent('.lg-big'));
    // synced to the fake DB
    const db = await page.evaluate(() => ({ a: window.__FAKE_DB.archive.filter(r => r.type === 'block').length }));
    expect(db.a === 4, 'block rows synced: ' + db.a);
    await page.screenshot({ path: (process.env.SHOT_DIR || '.') + '/log-blocks.png' });
    console.log('  blocks assertions passed');

  },
};
