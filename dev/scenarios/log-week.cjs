// Log by week (2026-12-07): hours by area at the top (desktop + phone), time attributed
// to the day it was WORKED (event `at`), every time source counted — focus session, flow
// session, live/past block, done-with-time, pre-events time_spent, no-area, deleted task.
// The Log always opens on this week; ‹ › step weeks. Phone: Today · Log nav, read-only Log,
// + / Plan handle only on Today.
const UID = '00000000-0000-0000-0000-000000000001';
const ymd = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const now = new Date();
const mon = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
const day = n => new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + n);   // n = 0 → this Monday
const at = n => new Date(day(n).getFullYear(), day(n).getMonth(), day(n).getDate(), 10).toISOString();
const today = ymd(now), lwWed = ymd(day(-5)), lwTue = ymd(day(-6));
const A = (id, title, d, extra) => ({ id, type: 'standalone', title, status: 'open', original_status: 'open', archived_at: d, tags: '[]', blocked: 'false', user_id: UID, time_spent: 0, ...extra });
const E = (id, task, event, n, secs, meta) => ({ id, user_id: UID, task_id: task, event, at: at(n), minutes: Math.round(secs / 60), seconds: secs, meta: meta || null });
const T = (id, title, area) => ({ id, type: 'standalone', title, status: 'open', area, date_added: today, tags: [], user_id: UID });
const tn = (now.getDay() + 6) % 7;   // today's index in the week
module.exports = {
  seed: () => ({
    tasks: [T('o1', 'Grant draft', 'Research'), T('o2', 'Shift notes', 'Clinical')],
    archive: [
      A('f1', 'Abstract revision', today, { area: 'AMD' }),                       // 20m + 10m this week, 40m last week
      A('b1', 'Ops block', today, { type: 'block', original_status: 'block', area: 'EDBA' }),
      A('d1', 'Fixed sink', today, { area: 'Home' }),                             // done 1h
      A('d2', 'Phone calls', today, {}),                                          // done 15m, no area
      A('f2', 'Lit review', lwWed, { area: 'Research' }),                         // 50m last week
      A('h1', 'Old history row', lwTue, { area: 'Home', time_spent: 30 }),        // no events → time_spent
    ],
    task_events: [
      E('e1', 'o1', 'started', tn, 1800, { position: 1, todaySize: 2 }),          // focus session, still open
      E('e2', 'o2', 'started', tn, 1500, { position: 2, todaySize: 2, flow: true }), // flow session
      E('e3', 'f1', 'started', tn, 1200), E('e4', 'f1', 'done', tn, 600),
      E('e5', 'f1', 'started', -4, 2400),                                         // worked last week, finished this week
      E('e6', 'b1', 'done', tn, 2700, { block: true, logged: true }),
      E('e7', 'd1', 'done', tn, 3600, { logged: true }),
      E('e8', 'd2', 'done', tn, 900, { logged: true }),
      E('e9', 'f2', 'done', -5, 3000),
      E('e10', 'gone1', 'started', -3, 600),                                      // task deleted since
    ],
  }),
  run: async (page, { mobile }) => {
    const expect = (c, m) => { if (!c) throw new Error('assert: ' + m); };
    const wait = (ms = 200) => page.waitForTimeout(ms);
    const sum = () => page.$$eval('.lg-sum-row', e => e.map(r => r.querySelector('.lg-sum-a').textContent + ' ' + r.querySelector('.lg-sum-v').textContent).join(' | '));
    const THIS = 'Research 30m | AMD 30m | EDBA 45m | Home 1h 00m | Clinical 25m | No area 15m | Total 3h 25m';
    const LAST = 'Research 50m | AMD 40m | EDBA — | Home 30m | Clinical — | No area 10m | Total 2h 10m';
    // Desktop keeps the big total + one line of areas (user's call); phone has the bar rows.
    const dsum = async () => (await page.$$eval('.lg-areas span', e => e.map(x => x.textContent))).join(' | ') + ' | Total ' + await page.textContent('.lg-big');
    const DTHIS = 'Research 30m | AMD 30m | EDBA 45m | Home 1h 00m | Clinical 25m | No area 15m | Total 3h 25m';
    const DLAST = 'Research 50m | AMD 40m | Home 30m | No area 10m | Total 2h 10m';
    if (!mobile) {
      await page.click('text=log'); await wait();
      expect(await dsum() === DTHIS, 'this week: ' + await dsum());
      expect(!(await page.$('.lg-sum')), 'no bar summary on desktop');
      expect((await page.textContent('.lg-sub')) === 'focused this week', 'sub');
      const rows = await page.$$eval('.lg-row', e => e.map(r => r.querySelector('.lg-t').textContent + '=' + r.querySelector('.lg-m').textContent));
      expect(rows.includes('Abstract revision=30m'), 'finished row = this week only: ' + rows);
      // past week
      await page.click('button[aria-label="Previous week"]'); await wait();
      expect(await dsum() === DLAST, 'last week: ' + await dsum());
      const lr = await page.$$eval('.lg-row', e => e.map(r => r.textContent.replace(/\s+/g, ' ').trim().replace(/^✓ /, '')));
      expect(lr.some(r => r.startsWith('Abstract revision · finished') && r.includes('40m')), 'cross-week row: ' + lr);
      expect(!(await page.$('.lg-row[data-id="f1"] .lg-m-edit')), 'finished-later row is read-only');
      expect(lr.some(r => r.startsWith('deleted task') && r.includes('10m')), 'deleted task row: ' + lr);
      expect(lr.some(r => r.startsWith('Old history row') && r.includes('30m')), 'time_spent fallback: ' + lr);
      // back to Today and into the Log again → this week
      await page.click('text=← today'); await wait();
      await page.keyboard.press('Alt+KeyL'); await wait();
      expect(await dsum() === DTHIS, 'reopens on this week: ' + await dsum());
      // inline edit keeps last week's 40m
      await page.click('#lg-m-f1'); await page.fill('.lg-m-input', '45'); await page.keyboard.press('Enter'); await wait();
      expect((await dsum()).includes('AMD 45m'), 'after edit: ' + await dsum());
      const f1All = await page.evaluate(() => Data.events().filter(e => e.taskId === 'f1').reduce((n, e) => n + (e.seconds ?? e.minutes * 60), 0));
      expect(f1All === 85 * 60, 'f1 all-time seconds = 45m + 40m: ' + f1All);
      await page.click('button[aria-label="Previous week"]'); await wait();
      expect((await dsum()).includes('AMD 40m'), 'last week untouched by edit: ' + await dsum());
      await page.click('button[aria-label="Next week"]'); await wait();
      return;
    }
    // ── phone ──
    const vis = sel => page.$eval(sel, el => { const s = getComputedStyle(el); return s.display !== 'none' && s.visibility !== 'hidden' && s.opacity !== '0'; }).catch(() => false);
    const navs = await page.$$eval('.ph-nav-b', e => e.map(b => b.textContent + (b.classList.contains('on') ? '*' : '')));
    expect(JSON.stringify(navs) === '["Today*","Log"]', 'nav: ' + navs);
    const nb = await page.$$eval('.ph-nav-b', e => e.map(b => b.getBoundingClientRect().height));
    expect(nb.every(h => h >= 44), 'nav targets ≥44: ' + nb);
    expect(await vis('#ph-fab') && await vis('#ph-handle'), '+ and Plan on Today');
    await page.tap('.ph-nav-b[data-v="log"]'); await wait();
    expect(!(await vis('#ph-fab')) && !(await vis('.ph-dock')), '+ and Plan hidden on Log');
    expect(await sum() === THIS, 'phone this week: ' + await sum());
    expect((await page.textContent('.ph-lg-lbl')) === 'this week', 'phone label');
    expect(!(await page.$('#ph-scroll .lg-m-edit, #ph-scroll .lg-a-edit, #ph-scroll .lg-acts')), 'read-only');
    const days = await page.$$eval('.ph-lg-dh', e => e.map(d => d.firstElementChild.textContent));
    expect(days.length === 1, 'only days with entries: ' + days);
    const prow = await page.$$eval('.ph-lg-row', e => e.map(r => r.textContent.replace(/\s+/g, ' ').trim()));
    expect(prow.some(r => r.startsWith('Fixed sink') && r.includes('Home') && r.includes('1h 00m')), 'row area + time: ' + prow);
    await page.screenshot({ path: 'dev/log-week-mobile.png' });
    await page.tap('button[aria-label="Previous week"]'); await wait();
    expect(await sum() === LAST, 'phone last week: ' + await sum());
    const ld = await page.$$eval('.ph-lg-dh', e => e.map(d => d.firstElementChild.textContent));
    expect(ld.length === 4 && new Date(ld[0] + ' 2026') >= new Date(ld[1] + ' 2026'), 'last week days, newest first: ' + ld);
    await page.tap('.ph-nav-b[data-v="today"]'); await wait();
    expect(await vis('#ph-fab') && await page.$('.ph-date') && (await page.textContent('.ph-date')).length > 0, 'back on Today: + and date');
    await page.tap('.ph-nav-b[data-v="log"]'); await wait();
    expect(await sum() === THIS, 'phone Log reopens on this week');
  },
};
