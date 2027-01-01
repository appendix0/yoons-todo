/* Yoon's To-Do — rows and the edit sheet, shared by Home and Sort. Global `Sheet`. */
window.Sheet = (() => {
  'use strict';
  const { el, btn } = P;

  function chips(list, on, pick) {
    const box = el('div', 'chips');
    list.forEach(([v, hint]) => {
      const b = btn(`chip${on(v) ? ' chip--on' : ''}${/^P\d$/.test(v) ? ` chip--${v}` : ''}`, v, () => { pick(v); b.classList.toggle('chip--on', on(v)); });
      if (hint) b.title = hint;
      box.append(b);
    });
    return box;
  }
  function field(label, type, value, props = {}) {
    const w = el('label', 'field'), i = el(type === 'area' ? 'textarea' : 'input');
    if (type !== 'area') i.type = type;
    i.value = value ?? '';
    Object.assign(i, props);
    w.append(el('span', 'field__label', label), i);
    return [w, i];
  }

  /* One line of a list. opts.type shows the kind; opts.quick adds "Today". */
  function row(it, opts = {}) {
    const r = el('div', `row${it.done ? ' row--done' : ''}`);
    const c = btn('box', '', (e) => { e.stopPropagation(); P.put(it.id, { done: !it.done }); });
    c.setAttribute('aria-pressed', String(it.done));
    c.setAttribute('aria-label', `${it.done ? 'Mark not done' : 'Mark done'}: ${it.text}`);
    const main = btn('row__main', '', () => open(it));
    main.append(el('span', 'row__text', it.text));
    const meta = el('span', 'row__meta');
    if (opts.type && it.type) meta.append(el('span', `tag tag--${it.type}`, P.TYPES[it.type]));
    it.tags.forEach((t) => meta.append(el('span', `tag tag--${/^P\d$/.test(t) ? t : 'plain'}`, t)));
    if (it.who) meta.append(el('span', 'row__who', `→ ${it.who}`));
    if (it.time) meta.append(el('span', '', it.time));
    if (it.date && !(opts.today && it.date === P.state.day)) {
      const late = !it.done && it.date < P.state.day;
      meta.append(el('span', late ? 'late' : '', late ? `from ${P.when(it.date)}` : P.when(it.date)));
    }
    if (it.due) meta.append(el('span', !it.done && it.due <= P.state.day ? 'late' : 'due', `due ${P.when(it.due)}`));
    if (it.by === 'eva') meta.append(el('span', 'row__who', 'by Eva'));
    main.append(meta);
    r.append(c, main);
    if (opts.quick && !it.today) r.append(btn('btn btn--sm', 'Today', () => P.put(it.id, { date: P.state.day })));
    return r;
  }

  function open(it) {
    const back = el('div', 'sheet'), panel = el('div', 'sheet__panel card');
    panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'Edit task');
    const v = { type: it.type, tags: [...it.tags] };
    const [fText, iText] = field('Task', 'text', it.text);
    const [fDate, iDate] = field('Do on', 'date', it.date);
    const [fTime, iTime] = field('At', 'time', it.time);
    const [fDue, iDue] = field('Deadline', 'date', it.due);
    const [fMins, iMins] = field('Minutes', 'number', it.mins, { min: 5, step: 5, inputMode: 'numeric' });
    const [fWho, iWho] = field('Who has it', 'text', it.who, { placeholder: 'Eva, a person, a system' });
    const [fBook, iBook] = field('Memex Book', 'text', it.book, { placeholder: 'projects/…', autocapitalize: 'off' });
    const [fNote, iNote] = field('Note', 'area', it.note);
    const types = el('div', 'chips');
    const show = () => {
      types.replaceChildren(...[['', 'Dump'], ...Object.entries(P.TYPES)].map(([k, name]) =>
        btn(`chip chip--t-${k || 'dump'}${v.type === k ? ' chip--on' : ''}`, name, () => { v.type = k; show(); })));
      fWho.hidden = v.type !== 'delegated';
    };
    show();
    const close = () => { back.remove(); document.removeEventListener('keydown', esc); };
    const esc = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', esc);
    const grid = el('div', 'fields');
    grid.append(fDate, fTime, fDue, fMins);
    const acts = el('div', 'sheet__acts');
    acts.append(btn('btn btn--danger', 'Delete', async () => { if (await P.del(it.id)) close(); }), el('span', 'grow'),
      btn('btn', 'Cancel', close),
      btn('btn btn--primary', 'Save', async () => {
        const ok = await P.put(it.id, { text: iText.value.trim(), note: iNote.value, type: v.type, tags: v.tags, date: iDate.value,
          time: iTime.value, due: iDue.value, mins: Math.max(5, Math.round(+iMins.value) || 30), who: v.type === 'delegated' ? iWho.value.trim() : '',
          book: iBook.value.trim().replace(/^\[\[|\]\]$/g, '') });
        if (ok) close();
      }));
    panel.append(fText, types, chips(P.TAGS, (t) => v.tags.includes(t),
      (t) => { v.tags = v.tags.includes(t) ? v.tags.filter((x) => x !== t) : [...v.tags, t]; }), grid, fWho, fBook, fNote, acts);
    back.append(panel);
    back.onclick = (e) => { if (e.target === back) close(); };
    document.body.append(back);
  }
  return { row, open, chips, field };
})();
