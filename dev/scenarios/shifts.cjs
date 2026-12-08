// Shift hours in the Log (2026-12-07). Clock fixed at Thu Dec 10 2026 15:00 local.
// The fake sync-shifts (dev/fake-supabase.js) replaces last week + this week with
// __FAKE_SHIFT_FEED; older stored weeks stay. Checks: week sums, an overnight shift, a
// Sunday-night shift counted in its start week, in-progress / future shifts not counted,
// a stale shift removed, the line hidden for an empty week, week total + areas unchanged,
// one sync per 6h, silent failure, nothing on Today / Everything / the phone.
const UID = '00000000-0000-0000-0000-000000000001';
const NOW = new Date(2026, 11, 10, 15, 0);                       // Thu Dec 10, local
const L = (m, d, h, mi = 0) => new Date(2026, m, d, h, mi).toISOString();
const S = (id, title, a, b) => ({ id, user_id: UID, title, start_at: a, end_at: b, synced_at: L(11, 1, 0) });
const FEED = [
  S('lw1', 'CUIMC BLUE', L(11, 2, 7), L(11, 2, 19, 30)),          // 12.5h last week
  S('lw2', 'NYP-W Main1 PM', L(11, 6, 19), L(11, 7, 7, 30)),       // Sun night → Mon: 12.5h, last week
  S('tw1', 'CUIMC GREEN AM X', L(11, 7, 7), L(11, 7, 15, 30)),     // 8.5h
  S('tw2', 'NYP-W IC EVE', L(11, 8, 19), L(11, 9, 7, 30)),         // overnight 12.5h
  S('tw3', 'NYP-W Mid Main', L(11, 10, 12), L(11, 10, 20, 30)),    // in progress → not yet
  S('tw4', 'CUIMC MINT AM', L(11, 12, 7), L(11, 12, 15)),          // Saturday, future
];
module.exports = {
  seed: () => ({
    shifts: [
      S('old1', 'CUIMC ORANGE AM', L(10, 24, 8), L(10, 24, 18)),    // week of Nov 23: 10h, outside the sync window
      S('stale', 'CUIMC BLUE', L(11, 9, 8), L(11, 9, 17)),          // this week, dropped from the feed
    ],
    archive: [{ id: 'a1', type: 'standalone', title: 'Fixed sink', status: 'open', original_status: 'open', archived_at: '2026-12-10', area: 'Home', tags: '[]', blocked: 'false', user_id: UID, time_spent: 0 }],
    task_events: [{ id: 'e1', user_id: UID, task_id: 'a1', event: 'done', at: L(11, 10, 10), minutes: 30, seconds: 1800, meta: null }],
  }),
  before: async page => {
    await page.clock.setFixedTime(NOW);
    await page.addInitScript(f => { window.__FAKE_SHIFT_FEED = f; }, FEED);
  },
  run: async (page, { mobile }) => {
    const expect = (c, m) => { if (!c) throw new Error('assert: ' + m); };
    const wait = (ms = 250) => page.waitForTimeout(ms);
    const calls = () => page.evaluate(() => (window.__FAKE_SYNC_CALLS || []).length);
    await wait(400);
    expect(await calls() === 1, 'one sync on load');
    const body = await page.evaluate(() => window.__FAKE_SYNC_CALLS[0].body);
    expect(body.from === L(10, 30, 0) && body.to === L(11, 14, 0), 'window = last Mon → next Mon: ' + JSON.stringify(body));
    const ids = await page.evaluate(() => Data.shifts().map(s => s.id).sort().join(','));
    expect(ids === 'lw1,lw2,old1,tw1,tw2,tw3,tw4', 'stale removed, old kept: ' + ids);
    // visibility → no second sync within 6h
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await wait();
    expect(await calls() === 1, 'throttled to 6h');
    // failure is silent and keeps what's stored
    const kept = await page.evaluate(async () => {
      window.__FAKE_SYNC_FAIL = true;
      const r = await Data.syncShifts(new Date(2026, 10, 30).toISOString(), new Date(2026, 11, 14).toISOString());
      window.__FAKE_SYNC_FAIL = false;
      return r === false && Data.shifts().length === 7;
    });
    expect(kept, 'failed sync keeps stored shifts');
    const noShiftText = async where => {
      const t = await page.evaluate(() => document.body.innerText);
      expect(!/CUIMC|NYP-W|shifts ·/.test(t), 'no shifts on ' + where);
    };
    if (mobile) {
      await noShiftText('phone Today');
      await page.tap('.ph-nav-b[data-v="log"]'); await wait();
      expect(!(await page.$('.lg-shifts')), 'no shifts line on the phone Log');
      await noShiftText('phone Log');
      return;
    }
    await noShiftText('Today');
    await page.keyboard.press('Alt+KeyE'); await wait(900);
    await noShiftText('Everything');
    await page.keyboard.press('Alt+KeyL'); await wait();
    const line = async () => (await page.$('.lg-shifts')) ? await page.textContent('.lg-shifts') : null;
    expect(await line() === 'shifts · 21h', 'this week = 8.5 + 12.5 (not in progress / future): ' + await line());
    expect(await page.textContent('.lg-big') === '30m', 'week total unchanged: ' + await page.textContent('.lg-big'));
    expect((await page.textContent('.lg-areas')).trim() === 'Home 30m', 'areas unchanged: ' + await page.textContent('.lg-areas'));
    await page.screenshot({ path: 'dev/shifts.png' });
    await page.click('button[aria-label="Previous week"]'); await wait();
    expect(await line() === 'shifts · 25h', 'last week incl. the Sunday-night shift: ' + await line());
    await page.click('button[aria-label="Previous week"]'); await wait();
    expect(await line() === 'shifts · 10h', 'older stored week kept: ' + await line());
    await page.click('button[aria-label="Previous week"]'); await wait();
    expect(await line() === null, 'hidden for a week with no shifts');
  },
};
