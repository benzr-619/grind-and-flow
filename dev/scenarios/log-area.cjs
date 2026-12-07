// Log area edit (2026-12-02): the area on a finished row / block opens a chip picker
// (Data.AREAS + none). A pick saves at once (archive row in the fake DB), the area totals
// move; none puts it back under "No area"; Esc and a click outside cancel with no write;
// "still open" rows have no editor; the minute edit still works next to it.
const UID = '00000000-0000-0000-0000-000000000001';
const today = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; })();
module.exports = {
  seed: () => ({
    tasks: [{ id: 'o1', type: 'standalone', title: 'Still going', status: 'open', date_added: today, tags: [], user_id: UID }],
    task_events: [{ id: 'eo', user_id: UID, task_id: 'o1', event: 'started', at: new Date().toISOString(), minutes: 10, seconds: 600 }],
  }),
  run: async (page) => {
    const expect = (c, m) => { if (!c) throw new Error('assert: ' + m); };
    const wait = (ms = 150) => page.waitForTimeout(ms);
    const bar = '#ol-input-today';
    const entry = async (title, when) => {
      await page.click(bar); await page.keyboard.type(title); await page.keyboard.press('Tab');
      await page.keyboard.type(when); await page.keyboard.press('Enter'); await wait();
    };
    // Two log-only entries with no area.
    await entry('Ops meeting', 'block 45m');
    await entry('Called pharmacy', 'done 20m');
    const arch = () => page.evaluate(() => Data.get().archive.map(a => ({ id: a.id, title: a.title, area: a.area })));
    const dbArea = title => page.evaluate(t => { const r = window.__FAKE_DB.archive.find(x => x.title === t); return r ? r.area : 'MISSING'; }, title);
    const writes = () => page.evaluate(() => window.__FAKE_LOG.filter(l => l.table === 'archive').length);
    let a = await arch();
    const ops = a.find(x => x.title === 'Ops meeting'), call = a.find(x => x.title === 'Called pharmacy');
    expect(ops && ops.area === null && call && call.area === null, 'start with no area: ' + JSON.stringify(a));

    await page.click('text=log'); await wait(300);
    const row = t => `.lg-row:has-text("${t}")`;
    let areas = await page.$$eval('.lg-sum-row:not(.lg-sum-total):not(.zero)', e => e.map(r => r.querySelector('.lg-sum-a').textContent + ' ' + r.querySelector('.lg-sum-v').textContent).join(' | '));
    expect(areas.includes('No area 1h 15m'), 'No area total incl. still open: ' + areas);
    // "no area" is there (faint), still-open rows have no editor
    expect((await page.textContent(row('Ops meeting') + ' .lg-a-edit')).trim() === 'no area', 'no area label');
    expect(!(await page.$(row('Still going') + ' .lg-a-edit')), 'still-open row has no area editor');
    expect(!(await page.$(row('Still going') + ' .lg-m-edit')), 'still-open row has no minute editor');

    // block → AMD
    await page.hover(row('Ops meeting'));
    await page.click(row('Ops meeting') + ' .lg-a-edit'); await wait(50);
    const chips = await page.$$eval('.lg-apick .ol-chip', e => e.map(x => x.textContent));
    expect(JSON.stringify(chips) === JSON.stringify(['Research', 'AMD', 'EDBA', 'Home', 'Clinical', 'none']), 'chips: ' + chips);
    expect((await page.textContent('.lg-apick .ol-chip.on')) === 'none', 'current = none');
    await page.click('.lg-apick .ol-chip >> text=AMD'); await wait(300);
    expect(!(await page.$('.lg-apick')), 'picker closed after pick');
    expect((await arch()).find(x => x.id === ops.id).area === 'AMD', 'state → AMD');
    expect(await dbArea('Ops meeting') === 'AMD', 'fake DB → AMD: ' + await dbArea('Ops meeting'));
    // done → Clinical
    await page.click(row('Called pharmacy') + ' .lg-a-edit'); await wait(50);
    await page.click('.lg-apick .ol-chip >> text=Clinical'); await wait(300);
    expect(await dbArea('Called pharmacy') === 'Clinical', 'fake DB → Clinical');
    areas = await page.$$eval('.lg-sum-row:not(.lg-sum-total):not(.zero)', e => e.map(r => r.querySelector('.lg-sum-a').textContent + ' ' + r.querySelector('.lg-sum-v').textContent).join(' | '));
    expect(areas.includes('AMD 45m') && areas.includes('Clinical 20m') && areas.includes('No area 10m'), 'totals after: ' + areas);
    expect((await page.textContent(row('Ops meeting') + ' .lg-a-edit')).trim() === 'AMD', 'row shows AMD');

    // Esc cancels, no write
    let w0 = await writes();
    await page.click(row('Ops meeting') + ' .lg-a-edit'); await wait(50);
    expect((await page.textContent('.lg-apick .ol-chip.on')) === 'AMD', 'current = AMD');
    await page.keyboard.press('Escape'); await wait(200);
    expect(!(await page.$('.lg-apick')), 'Esc closes');
    expect(await writes() === w0 && await dbArea('Ops meeting') === 'AMD', 'Esc: no write');
    expect(await page.evaluate(() => document.body.dataset.olView) === 'log', 'Esc stays on the Log');
    // click outside cancels, no write
    await page.click(row('Ops meeting') + ' .lg-a-edit'); await wait(50);
    await page.mouse.click(5, 5); await wait(200);
    expect(!(await page.$('.lg-apick')) && await writes() === w0, 'outside click: closed, no write');
    // picking the current area writes nothing
    await page.click(row('Ops meeting') + ' .lg-a-edit'); await wait(50);
    await page.click('.lg-apick .ol-chip >> text=AMD'); await wait(200);
    expect(await writes() === w0, 'same area: no write');

    // back to none
    await page.click(row('Ops meeting') + ' .lg-a-edit'); await wait(50);
    await page.click('.lg-apick .ol-chip >> text=none'); await wait(300);
    expect(await dbArea('Ops meeting') === null, 'fake DB → null: ' + await dbArea('Ops meeting'));
    areas = await page.$$eval('.lg-sum-row:not(.lg-sum-total):not(.zero)', e => e.map(r => r.querySelector('.lg-sum-a').textContent + ' ' + r.querySelector('.lg-sum-v').textContent).join(' | '));
    expect(!areas.includes('AMD') && areas.includes('No area 55m'), 'totals after none: ' + areas);

    // minute edit still works alongside
    await page.click(row('Called pharmacy') + ' .lg-m-edit'); await page.keyboard.type('30'); await page.keyboard.press('Enter'); await wait(200);
    areas = await page.$$eval('.lg-sum-row:not(.lg-sum-total):not(.zero)', e => e.map(r => r.querySelector('.lg-sum-a').textContent + ' ' + r.querySelector('.lg-sum-v').textContent).join(' | '));
    expect(areas.includes('Clinical 30m'), 'minute edit moves the area total: ' + areas);
    // events untouched by the area edits
    const evAreas = await page.evaluate(() => Data.events().filter(e => e.meta && 'area' in e.meta).length);
    expect(evAreas === 0, 'no event meta written');

    await page.click(row('Called pharmacy') + ' .lg-a-edit'); await wait(50);
    await page.screenshot({ path: (process.env.SHOT_DIR || '.') + '/log-area.png' });
    console.log('  log-area assertions passed');
  },
};
