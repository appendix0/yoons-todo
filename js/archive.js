/* Yoon's To-Do — Archive: what was done on each day, past day plans, and the log of recent changes. */
(async () => {
  'use strict';
  const { el, btn } = P;
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const $ = (id) => document.getElementById(id);
  const NAMES = { roy: 'You', eva: 'Eva', daedelus: 'Daedelus' };
  const KINDS = { item: '', plan: 'Month plan: ', month: 'Month goals: ', day: 'Old day: ' };

  async function log() {
    const { changes } = await P.call('/api/changes?limit=500');
    const list = changes.filter((c) => c.kind !== 'day').slice(-60).reverse();
    $('log').replaceChildren(...list.map((c) => {
      const r = el('div', 'lrow'), t = new Date(c.at).toLocaleString('en-GB', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
      const f = Object.entries(c.fields).filter(([, v]) => typeof v !== 'object' || Array.isArray(v)).map(([k, v]) => `${k} ${Array.isArray(v) ? v.join(', ') : v === '' ? 'cleared' : v}`).join(' · ');
      const main = el('div', 'lrow__main');
      main.append(el('div', '', KINDS[c.kind] + c.text), el('div', 'hint', `${NAMES[c.who] || c.who} ${c.what}${f && c.what === 'changed' ? `: ${f}` : ''} · ${t}`));
      r.append(main, btn('btn btn--sm', 'Undo', async () => { if (await P.undo(c.n)) { P.toast('Undone'); log(); } }));
      return r;
    }));
    if (!list.length) $('log').append(el('p', 'none', 'No changes yet.'));
  }

  async function days() {
    const d = await P.call('/api/archive'), by = {};
    d.days.forEach((st) => [...(st.scheduled || []), ...(st.prioritized || [])].forEach((j) => (by[st.planDay] ??= []).push([j.title, j.done])));
    d.done.sort((a, b) => a.done_at - b.done_at).forEach((i) => (by[i.done_day] ??= []).push([i.text, true]));
    let cur = '';
    const out = [];
    Object.keys(by).sort().reverse().forEach((k) => {
      if (k.slice(0, 7) !== cur) { cur = k.slice(0, 7); out.push(el('h3', 'amonth', `${MONTHS[+cur.slice(5) - 1]} ${cur.slice(0, 4)}`)); }
      const box = el('details', 'aday'), n = by[k].filter((x) => x[1]).length, s = el('summary', 'aday__sum');
      s.append(el('b', '', `${P.wday(k)} ${+k.slice(8)}`), el('span', 'hint', `${n}${n === by[k].length ? '' : ` of ${by[k].length}`} done`));
      box.append(s, ...by[k].map(([t, ok]) => el('div', `aitem${ok ? '' : ' aitem--open'}`, `${ok ? '✓' : '–'} ${t}`)));
      out.push(box);
    });
    $('archive').replaceChildren(...(out.length ? out : [el('p', 'none', 'Nothing finished yet.')]));
  }
  $('importBtn').onclick = async () => {
    let d;
    try { d = JSON.parse($('importText').value); } catch (_) { P.toast('That is not the copied data. Copy it again on the old page.'); return; }
    const r = await P.write('/api/import', d);
    if (!r) return;
    $('importText').value = '';
    P.toast(`Brought over ${r.items} tasks, ${r.plans} plans, ${r.months} months, ${r.days} days`);
    days(); log();
  };
  P.start(() => { log().catch((e) => P.toast(e.message)); days().catch((e) => P.toast(e.message)); });
})();
