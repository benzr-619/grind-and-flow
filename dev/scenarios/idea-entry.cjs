// Idea via the entry bar's priority/date step: title → Tab → "i" → Tab → area → Enter.
// Desktop: Tab flow, idea chip, idea wins over `idea:` + date, Shift+Enter → Everything not Today.
// --mobile: the phone's "idea" chip (mutually exclusive with asap/date/soonish).
const UID = '00000000-0000-0000-0000-000000000001';
module.exports = {
  seed: () => ({ tasks: [{ id: 'i0', type: 'standalone', title: 'Residents stats series', status: 'open', urgency: 'idea', tags: [], user_id: UID, date_added: '2026-11-01' }] }),
  run: async (page, { mobile }) => {
    const expect = (c, m) => { if (!c) throw new Error('assert: ' + m); };
    const find = t => page.evaluate(t => Data.get().tasks.find(x => x.title === t) || null, t);
    if (mobile) {
      const chip = l => page.tap(`.ph-cc:has(span:text-is("${l}"))`);
      await page.tap('#ph-fab');
      await page.fill('#ph-cap-title', 'podcast on triage for ems');
      await chip('asap'); await chip('idea');
      expect((await page.$$eval('.ph-cc.on span', e => e.map(x => x.textContent))).join() === 'idea', 'idea chip replaces asap');
      await chip('EDBA');
      await page.tap('.ph-cap-save');
      const t = await find('Podcast on triage for EMS'); // normalizeCase on the phone too
      expect(t && t.status === 'open' && t.urgency === 'idea' && t.area === 'EDBA' && t.source === 'phone' && !t.dueDate, 'phone idea saved: ' + JSON.stringify(t));
      expect((await page.textContent('.ph-toast')).includes('Idea saved · EDBA'), 'toast says idea saved');
      // soonish chip replaces whenever (2026-11-29)
      const chips = await page.$$eval('.ph-cc span', e => e.map(x => x.textContent));
      expect(chips.includes('soonish') && !chips.includes('whenever'), 'phone chips: ' + chips);
      await page.fill('#ph-cap-title', 'draft poster abstract');
      await chip('soonish');
      await page.tap('.ph-cap-save');
      const s2 = await find('Draft poster abstract');
      expect(s2 && s2.urgency === 'soonish' && s2.status === 'open', 'phone soonish saved: ' + JSON.stringify(s2 && s2.urgency));
      console.log('  idea (phone) assertions passed');
      return;
    }
    // Tab flow: title → Tab → i → Tab → area → Enter
    await page.click('#ol-input-today');
    await page.keyboard.type('Wearable ECG study');
    await page.keyboard.press('Tab');
    expect((await page.textContent('#ol-entry-today .ol-hints')).includes('idea'), 'idea hint chip in step 2');
    await page.keyboard.type('i');
    expect(await page.isVisible('#ol-entry-today .ol-chip.on >> text=idea'), 'idea chip lit for "i"');
    await page.keyboard.press('Tab');
    expect((await page.textContent('#ol-entry-today .ol-tok-when')) === 'idea', 'when token = idea');
    await page.keyboard.type('r');
    await page.keyboard.press('Enter');
    const t = await find('Wearable ECG study');
    expect(t && t.status === 'open' && t.urgency === 'idea' && t.area === 'Research' && !t.dueDate && !t.todayDate, 'idea with area: ' + JSON.stringify(t));
    expect((await page.textContent('#ol-entry-today .ol-keyhint')).includes('Everything'), 'flash says Everything');
    expect(!(await page.$(`.ol-off-row[data-id="${t.id}"]`)), 'not in Offered');
    // "in 3d" still a date in step 2
    await page.keyboard.type('Call Dana'); await page.keyboard.press('Tab');
    await page.keyboard.type('in 3d'); await page.keyboard.press('Enter');
    const d = await find('Call Dana');
    expect(d && d.status === 'open' && d.dueDate, '"in 3d" saved as a date');
    // chip click + Shift+Enter → Everything, not Today
    await page.keyboard.type('Gym playlist'); await page.keyboard.press('Tab');
    await page.click('#ol-entry-today .ol-chip >> text=idea');
    await page.keyboard.press('Shift+Enter');
    const g = await find('Gym playlist');
    expect(g && g.urgency === 'idea' && !g.todayDate, 'shift+enter idea not on Today');
    expect(!(await page.$(`.ol-li[data-id="${g.id}"]`)), 'not rendered on Today');
    // idea: prefix + step-2 value → idea wins
    await page.keyboard.type('idea: grant pitch'); await page.keyboard.press('Tab');
    await page.keyboard.type('asap'); await page.keyboard.press('Enter');
    const p = await find('Grant pitch'); // normalizeCase capitalised it
    expect(p && p.urgency === 'idea', 'idea: wins over asap');
    // capture-time capitalization: shortcuts stripped first, list words fixed, typed caps kept
    await page.keyboard.type('idea: send edba\'s pdf to LifeNet #amd'); await page.keyboard.press('Enter');
    const c = await find("Send EDBA's PDF to LifeNet");
    expect(c && c.urgency === 'idea' && c.area === 'AMD', 'normalized idea title: ' + JSON.stringify(c));
    await page.keyboard.type('RENEW STEMI BADGE'); await page.keyboard.press('Tab'); await page.keyboard.press('Enter');
    expect(await find('Renew STEMI badge'), 'caps-lock title fixed');
    // detail-popover edits save exactly what's typed
    await page.evaluate(id => App._odSet(id, 'title', 'lower case edit amd'), c.id);
    expect((await page.evaluate(id => Data.findItem(id).title, c.id)) === 'lower case edit amd', 'detail edit not normalized');
    // duplicate hint still applies to ideas
    await page.keyboard.type('residents stats series');
    expect(await page.isVisible('#ol-entry-today .ol-dup'), 'dup hint for existing idea');
    await page.keyboard.press('Escape');
    // shows in Everything as a hollow dot
    await page.evaluate(() => App.olGo('everything')); await page.waitForTimeout(900);
    expect(await page.$(`.ev-it.is-idea[data-id="${t.id}"] .ev-dot.idea`), 'idea in Everything (hollow dot)');

    // ── "when" field: idea ↔ other priorities ──
    const when = async v => { await page.fill('#od-when', v); await page.press('#od-when', 'Enter'); await page.waitForTimeout(60); };
    await page.evaluate(id => App.olOpenDetail(id), t.id);
    expect(await page.inputValue('#od-when') === 'idea', 'field shows idea');
    expect(!(await page.textContent('#ol-detail')).includes('make a task'), 'no "make a task"');
    await when('soonish q');
    let x = await page.evaluate(id => ({ ...Data.findItem(id) }), t.id);
    expect(x.urgency === 'soonish' && x.effort === 'S' && x.status === 'open', 'idea → soonish · quick');
    expect(await page.inputValue('#od-when') === 'soonish · quick', 'shown in bar syntax: ' + await page.inputValue('#od-when'));
    await when('i');
    x = await page.evaluate(id => ({ ...Data.findItem(id) }), t.id);
    expect(x.urgency === 'idea' && x.effort === null && !x.dueDate, 'back to idea drops quick');
    await page.waitForTimeout(300);
    expect(await page.evaluate(id => window.__FAKE_DB.tasks.find(r => r.id === id).urgency, t.id) === 'idea', 'urgency idea in the DB');
    await page.evaluate(() => App.olCloseDetail());

    // ── Offered "ideas (n)" filter ──
    await page.evaluate(() => App.olGo('today')); await page.waitForTimeout(400);
    const ids = () => page.$$eval('#ol-offered .ol-off-row', e => e.map(x => x.dataset.id));
    const nIdeas = await page.evaluate(() => Data.ideas().length);
    const isIdea = await page.evaluate(() => Data.ideas().map(i => i.id));
    expect(!(await ids()).some(i => isIdea.includes(i)), 'ideas never in the normal list');
    expect((await page.textContent('.ol-qf[data-filter=ideas]')).replace(/\s+/g, ' ').trim() === `ideas ${nIdeas}`, 'ideas count');
    await page.click('.ol-qf[data-filter=ideas]');
    const shown = await ids();
    expect(shown.length === nIdeas && shown.every(i => isIdea.includes(i)), 'only ideas');
    expect(shown[shown.length - 1] === 'i0', 'newest first, oldest last');
    const om = await page.evaluate(() => Data.events().filter(e => e.event === 'offered' && e.taskId === 'i0').map(e => e.meta));
    expect(om.length === 1 && om[0].ideasFilter === true && om[0].rank === nIdeas && om[0].score === null && om[0].parts === null, 'offered meta: ' + JSON.stringify(om));
    await page.screenshot({ path: (process.env.SHOT_DIR || '.') + '/ideas-filter.png' });
    await page.click('.ol-off-row[data-id="i0"] .ol-add'); await page.waitForTimeout(300);
    x = await page.evaluate(() => ({ ...Data.findItem('i0') }));
    expect(x.todayDate && x.urgency === 'idea', 'pulled onto Today, still an idea');
    expect((await page.textContent('.ol-li[data-id="i0"] .ol-row-meta')).includes('idea'), 'idea marker on Today');
    const pm = await page.evaluate(() => Data.events().find(e => e.event === 'pulled' && e.taskId === 'i0').meta);
    expect(pm.ideasFilter === true && pm.offeredRank === nIdeas && pm.score === null, 'pulled meta: ' + JSON.stringify(pm));
    expect((await ids()).length === nIdeas - 1, 'one fewer idea listed');
    console.log('  idea (desktop) assertions passed');
  },
};
