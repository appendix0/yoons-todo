/* Yoon's To-Do — Sort: one dumped thought at a time, four questions, then the next one.
   The questions follow SBOS Daily: can you act on it, is it two minutes, is it yours, has it a date. */
(() => {
  'use strict';
  const root = document.getElementById('sort');
  const { el, btn } = P;
  const skipped = new Set();
  let it = null, steps = [], sorted = 0;

  const queue = () => P.state.items.filter((i) => i.dump && !skipped.has(i.id)).sort((a, b) => a.created - b.created);

  async function file(patch, said) {
    const id = it.id, before = { text: it.text, type: it.type, tags: it.tags, date: it.date, time: it.time, due: it.due, who: it.who, done: false };
    root.classList.add('busy');
    const r = await P.put(id, patch);
    root.classList.remove('busy');
    if (!r) return;
    sorted++;
    P.toast(said, 'Undo', () => { sorted--; P.put(id, before).then(() => { it = null; next(); }); });
    it = null; skipped.add(id);          // gone from this round even before the fresh list arrives
    await P.load().catch(() => {});
    skipped.delete(id);
    next();
  }
  function next() { it = queue()[0] || null; steps = [ask1]; draw(); }
  const go = (fn) => () => { steps.push(fn); draw(); };
  const q = (n, title, ...rest) => { const b = el('section', 'q'); b.append(el('p', 'q__n', `${n} of 4`), el('h2', 'q__title', title), ...rest); return b; };
  function choice(label, hint, fn, cls = '') { const b = btn(`answer ${cls}`, '', fn); b.append(el('b', '', label), el('span', '', hint)); return b; }
  const save = (label, fn) => btn('btn btn--primary btn--lg', label, fn);

  const ask1 = () => q(1, 'Can you act on this?',
    choice('Yes', 'There is something to do', go(ask2), 'answer--yes'),
    choice('Not decided', 'Bring it back on a day you choose → Revisit', go(() => day('Revisit', 'When should it come back?', (date) => file({ type: 'revisit', date }, `Back ${P.when(date)}`)))),
    choice('Not now', 'Maybe someday → Someday', () => file({ type: 'someday' }, 'Kept in Someday')));
  const ask2 = () => q(2, 'Can you finish it in 2 minutes?',
    choice('Yes, doing it now', 'Do it, then tap here → Done', () => file({ done: true }, 'Done'), 'answer--yes'),
    choice('No', 'It takes longer', go(ask3)));
  const ask3 = () => q(3, 'Do you have to do it yourself?',
    choice('Yes, me', 'It is mine', go(ask4), 'answer--yes'),
    choice('No', 'A person, Eva or a system does it → Delegated', go(delegate)));
  const ask4 = () => q(4, 'Does it have a fixed date?',
    choice('Yes', 'A date you cannot move on your own → Scheduled', go(() => day('Scheduled', 'Which day?', (date, time) => file({ type: 'scheduled', date, time }, `Scheduled ${P.when(date)}`), true))),
    choice('No', 'Something to do within a week → Next', go(nextAction)));

  function day(kind, title, done, withTime) {
    const b = el('section', 'q'), d = P.state.day;
    const [fd, id] = Sheet.field('Date', 'date', ''), [ft, ti] = Sheet.field('Time (optional)', 'time', '');
    const quick = el('div', 'chips');
    [['Today', 0], ['Tomorrow', 1], ['In 3 days', 3], ['Next week', 7]].forEach(([n, k]) => quick.append(btn('chip', n, () => { id.value = P.addDays(d, k); })));
    b.append(el('p', 'q__n', kind), el('h2', 'q__title', title), quick, fd);
    if (withTime) b.append(ft);
    b.append(save('Save', () => (id.value ? done(id.value, ti.value) : P.toast('Pick a date first'))));
    return b;
  }
  function delegate() {
    const b = el('section', 'q');
    const [fw, iw] = Sheet.field('Who has it', 'text', it.who, { placeholder: 'Eva, a person, a system' });
    const [fd, id] = Sheet.field('Check the result on', 'date', P.addDays(P.state.day, 3));
    b.append(el('p', 'q__n', 'Delegated'), el('h2', 'q__title', 'Who, and when will you check?'), fw, fd,
      save('Save', () => (id.value ? file({ type: 'delegated', who: iw.value.trim(), date: id.value }, 'Delegated') : P.toast('Pick a check date first'))));
    return b;
  }
  function nextAction() {
    const b = el('section', 'q'), tags = new Set(it.tags);
    const [fd, id] = Sheet.field('Deadline (optional)', 'date', it.due);
    const [fm, im] = Sheet.field('Minutes', 'number', it.mins, { min: 5, step: 5, inputMode: 'numeric' });
    const put = (extra, said) => file({ type: 'next', tags: tags.size ? [...tags] : ['Anywhere'], due: id.value, mins: Math.max(5, Math.round(+im.value) || 30), ...extra }, said);
    const two = el('div', 'fields'); two.append(fd, fm);
    const acts = el('div', 'sheet__acts');
    acts.append(save('Save to Next', () => put({}, 'In Next')), btn('btn btn--lg', 'Do it today', () => put({ date: P.state.day }, 'On today')));
    b.append(el('p', 'q__n', 'Next'), el('h2', 'q__title', 'How important, and where?'),
      el('p', 'hint', 'P1: finishing it makes the rest easier. P2: it keeps saving you time.'),
      Sheet.chips(P.TAGS, (t) => tags.has(t), (t) => (tags.has(t) ? tags.delete(t) : tags.add(t))), two, acts);
    return b;
  }

  function draw() {
    const left = queue().length;
    document.getElementById('left').textContent = left ? `${left} left` : '';
    if (!it) {
      const b = el('section', 'q q--end');
      const waiting = P.state.items.filter((i) => i.dump).length;
      b.append(el('h2', 'q__title', waiting ? `${waiting} skipped for now` : 'Dump is empty'),
        el('p', 'hint', sorted ? `You sorted ${sorted}.` : 'Nothing to sort.'));
      const a = el('a', 'btn btn--primary btn--lg', 'Back to Home'); a.href = './'; b.append(a);
      if (waiting) b.append(btn('btn btn--lg', 'Go through them', () => { skipped.clear(); next(); }));
      root.replaceChildren(b);
      return;
    }
    const card = el('div', 'thing');
    const t = el('textarea', 'thing__text'); t.value = it.text; t.rows = 2; t.setAttribute('aria-label', 'Task');
    t.onchange = () => { const v = t.value.trim(); if (v && v !== it.text) { it.text = v; P.put(it.id, { text: v }); } };
    card.append(t);
    const foot = el('div', 'sheet__acts');
    if (steps.length > 1) foot.append(btn('btn', '‹ Back', () => { steps.pop(); draw(); }));
    foot.append(el('span', 'grow'), btn('btn', 'Skip', () => { skipped.add(it.id); next(); }),
      btn('btn btn--danger', 'Delete', async () => { const id = it.id; if (await P.del(id)) { skipped.add(id); next(); } }));
    root.replaceChildren(card, steps.at(-1)(), foot);
  }

  // Changes from elsewhere only matter between items, never mid-question.
  P.start(() => { if (!it) next(); else document.getElementById('left').textContent = `${queue().length} left`; });
})();
