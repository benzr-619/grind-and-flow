// Everything → drag an item to another cluster (2026-12-16). Real mouse drags (native DnD).
const UID = '00000000-0000-0000-0000-000000000001';
const ymd = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const inD = n => { const d = new Date(); d.setDate(d.getDate() + n); return ymd(d); };
const T = (id, title, o = {}) => ({ id, type: 'standalone', title, status: 'open', tags: [], user_id: UID, date_added: inD(-3), ...o });
module.exports = {
  seed: () => ({ tasks: [
    T('a', 'Alpha task', { area: 'Research', urgency: 'asap' }),
    T('b', 'Bravo task', { area: 'AMD', due_date: inD(0) }),
    T('c', 'Charlie task', { area: 'AMD', effort: 'S', due_date: inD(20) }),
    T('d', 'Delta task'),
    T('i', 'India idea', { urgency: 'idea', area: 'Home' }),
    T('r', 'Romeo repeats', { area: 'Home', status: 'recurring', recurrence: 'anchored', due_date: inD(4), recurrence_weekdays: [0] }),
  ] }),
  run: async (page) => {
    const expect = (c, m) => { if (!c) throw new Error('assert: ' + m); };
    const item = id => page.evaluate(i => ({ ...Data.findItem(i) }), id);
    const db = id => page.evaluate(i => window.__FAKE_DB.tasks.find(t => t.id === i), id);
    const flash = () => page.textContent('#ol-entry-everything .ol-keyhint');
    const mode = async m => { await page.click(`.ev-mode >> text="${m}"`); await page.waitForTimeout(1000); };
    // picks the item up, moves to the target, optionally drops
    const drag = async (id, key, { drop = true, shot } = {}) => {
      const s = await (await page.$(`.ev-it[data-id="${id}"] .ev-title`)).boundingBox();
      await page.mouse.move(s.x + 20, s.y + 8); await page.mouse.down();
      await page.mouse.move(s.x + 30, s.y + 14, { steps: 3 }); await page.waitForTimeout(60);
      const z = await page.$(`.ev-zone[data-key="${key}"], .ev-empty-zone[data-key="${key}"]`);
      const hit = z && await z.boundingBox();
      if (hit) await page.mouse.move(hit.x + hit.width / 2, hit.y + Math.min(60, hit.height / 2), { steps: 6 });
      await page.waitForTimeout(60);
      const over = await page.$$eval('.ev-zone.over, .ev-empty-zone.over', e => e.map(x => x.dataset.key));
      if (shot) await page.screenshot({ path: (process.env.SHOT_DIR || '.') + '/' + shot });
      if (!drop) await page.keyboard.press('Escape');
      await page.mouse.up(); await page.waitForTimeout(1000);
      expect(!(await page.$('.ev-zones, .ev-empties, .ev-it.dragging')), 'drag UI cleaned up: ' + id + ' → ' + key);
      return { found: !!z, over: over[0] || null };
    };
    await page.click('text=zoom out'); await page.waitForTimeout(1300);

    // area
    let r = await drag('a', 'AMD', { shot: 'ev-drag-area.png' });
    expect(r.over === 'AMD' && (await item('a')).area === 'AMD' && (await item('a')).urgency === 'asap', 'area → AMD, priority kept: ' + JSON.stringify(r));
    expect((await db('a')).area === 'AMD', 'synced');
    expect(!(await page.$('#ol-detail')), 'a drag does not open the popover');
    expect((await flash()).includes('→ AMD'), 'flash: ' + await flash());
    await page.click('.ev-undo'); await page.waitForTimeout(1000);
    expect((await item('a')).area === 'Research' && (await db('a')).area === 'Research', 'undo');
    r = await drag('a', 'Clinical', { shot: 'ev-drag-empty.png' }); // nothing in Clinical → chip
    expect((await item('a')).area === 'Clinical', 'empty cluster takes a drop');
    await drag('a', 'No area'); expect(!(await item('a')).area, 'No area clears it');
    await drag('r', 'AMD'); expect((await item('r')).area === 'AMD' && (await item('r')).dueDate === inD(4), 'recurring area');
    r = await drag('r', 'Ideas'); expect(!r.over && (await item('r')).status === 'recurring' && (await item('r')).urgency !== 'idea', 'recurring never becomes an idea');
    r = await drag('b', 'Ideas', { drop: false }); expect(r.over === 'Ideas' && (await item('b')).urgency !== 'idea', 'Esc cancels');
    await drag('i', 'AMD'); let t = await item('i');
    expect(t.area === 'AMD' && !t.urgency && (await flash()).includes('now a task'), 'idea → area = a task');
    await drag('i', 'Ideas'); t = await item('i'); expect(t.urgency === 'idea' && t.area === 'AMD', 'back to Ideas, area kept');

    // urgency
    await mode('urgency');
    await drag('b', 'Soonish'); t = await item('b');
    expect(t.urgency === 'soonish' && !t.dueDate && (await flash()).includes('by') === false && (await flash()).includes('today removed'), 'due today → Soonish drops the date: ' + await flash());
    await page.click('.ev-undo'); await page.waitForTimeout(1000);
    t = await item('b'); expect(!t.urgency && t.dueDate === inD(0), 'undo restores the date');
    await drag('c', 'Now'); t = await item('c'); expect(t.urgency === 'asap' && t.dueDate === inD(20) && t.effort === 'S', 'Now = asap, date + quick kept');
    await drag('c', 'Later'); t = await item('c'); expect(!t.urgency && t.dueDate === inD(20), 'Later keeps a far date');
    await drag('d', 'Now'); expect((await item('d')).urgency === 'asap', 'Whenever → Now');
    await drag('d', 'Whenever'); expect(!(await item('d')).urgency, 'Now → Whenever');
    r = await drag('d', 'Later');
    expect(r.over === 'Later' && await page.evaluate(() => document.activeElement.id) === 'od-when', 'Later without a date asks for one');
    expect((await page.textContent('#od-when-hint')).includes('needs a date') && !(await item('d')).dueDate, 'nothing saved yet');
    await page.fill('#od-when', 'in 2w'); await page.press('#od-when', 'Enter'); await page.mouse.click(5, 890); await page.waitForTimeout(1000);
    expect((await item('d')).dueDate === inD(14), 'typed date saved');
    r = await drag('r', 'Now'); expect(!r.over && (await item('r')).dueDate === inD(4) && (await flash()).includes('schedule'), 'recurring stays on its schedule');

    // size
    await mode('size');
    await drag('a', 'Quick'); expect((await item('a')).effort === 'S', 'quick on');
    await drag('a', 'Everything else'); expect(!(await item('a')).effort, 'quick off');
    await drag('c', 'Ideas'); t = await item('c'); expect(t.urgency === 'idea' && !t.effort && !t.dueDate, 'to Ideas drops date + quick');
    expect((await flash()).includes('quick removed'), 'says so');

    // date entered: a fact
    await mode('date entered');
    r = await drag('a', 'Older'); expect(!r.found && (await item('a')).dateAdded === inD(-3), 'no date-entered targets');
    await drag('c', 'This week'); expect(!(await item('c')).urgency, 'idea → its own date group = a task');

    // a plain click still opens the popover; nothing lands in the entry bar
    await page.click('.ev-it[data-id="a"] .ev-drift', { force: true });
    expect(await page.$('#ol-detail'), 'click opens detail');
    expect(await page.inputValue('#ol-input-everything') === '', 'entry bar untouched');
  },
};
