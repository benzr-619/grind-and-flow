// Clinical (5th area, 2026-11-30): entry bar c / #clinical, Everything by area, detail chip, Log total, phone chip.
const UID = '00000000-0000-0000-0000-000000000001';
module.exports = {
  seed: () => ({ tasks: [{ id: 'c0', type: 'standalone', title: 'Sign charts', status: 'open', area: 'Clinical', tags: [], user_id: UID, date_added: '2026-11-20' }] }),
  run: async (page, { mobile }) => {
    const expect = (c, m) => { if (!c) throw new Error('assert: ' + m); };
    const find = t => page.evaluate(t => Data.get().tasks.find(x => x.title === t) || null, t);
    if (mobile) {
      await page.tap('#ph-fab');
      await page.fill('#ph-cap-title', 'call pharmacy');
      await page.tap('.ph-cc:has(span:text-is("Clinical"))');
      await page.tap('.ph-cap-save');
      expect((await find('Call pharmacy'))?.area === 'Clinical', 'phone Clinical chip');
      console.log('  clinical (phone) assertions passed'); return;
    }
    await page.click('#ol-input-today');
    await page.keyboard.type('Review EKG'); await page.keyboard.press('Tab'); await page.keyboard.press('Tab');
    expect((await page.textContent('#ol-entry-today .ol-hints')).includes('Clinical'), 'Clinical chip at step 3');
    await page.keyboard.type('c'); await page.keyboard.press('Enter');
    expect((await find('Review EKG'))?.area === 'Clinical', 'c → Clinical');
    await page.waitForTimeout(1700);
    await page.keyboard.type('Med rec #clinical'); await page.keyboard.press('Enter');
    expect((await find('Med rec'))?.area === 'Clinical', '#clinical inline');
    await page.waitForTimeout(1700);
    await page.keyboard.type('Shift notes'); await page.keyboard.press('Tab'); await page.keyboard.type('done 45m');
    await page.keyboard.press('Tab'); await page.keyboard.type('clinical'); await page.keyboard.press('Enter');
    await page.evaluate(() => App.olGo('everything')); await page.waitForTimeout(900);
    await page.evaluate(() => { const b = [...document.querySelectorAll('button, a, span')].find(e => e.textContent.trim() === 'area'); b && b.click(); });
    await page.waitForTimeout(900);
    const labels = await page.$$eval('.ev-label', els => els.map(e => e.textContent.trim()));
    expect(labels.some(l => l.startsWith('Clinical')), 'Clinical cluster: ' + labels.slice(0, 20));
    const dot = await page.$eval('.ev-it[data-id="c0"] .ev-dot', e => getComputedStyle(e).backgroundColor);
    expect(dot === 'rgb(122, 90, 140)', 'clinical dot colour: ' + dot);
    await page.screenshot({ path: (process.env.SHOT_DIR || '.') + '/clinical-everything.png' });
    await page.evaluate(() => App.olOpenDetail('c0')); await page.waitForTimeout(300);
    expect(await page.isVisible('#ol-detail >> text=Clinical'), 'detail Clinical chip');
    await page.keyboard.press('Escape');
    await page.evaluate(() => App.olGo('log')); await page.waitForTimeout(400);
    const log = await page.textContent('#ol-view');
    expect(log.includes('Clinical') && log.includes('45'), 'Log area total for Clinical');
    await page.screenshot({ path: (process.env.SHOT_DIR || '.') + '/clinical-log.png' });
    console.log('  clinical assertions passed');
  },
};
