/* Yoon's To-Do — Home: Today, Dump and Plan on one page (layout after SBOS Daily). */
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const { el, btn } = P;
  const DRAFT = 'yoons-todo:draft';
  const LISTS = [['week', 'Week'], ['scheduled', 'Scheduled'], ['next', 'Next'], ['revisit', 'Revisit'], ['delegated', 'Delegated'], ['someday', 'Someday']];
  const EMPTY = { scheduled: 'Nothing with a fixed date.', next: 'No next actions. Sort your Dump to fill this.',
    revisit: 'Nothing waiting for a decision.', delegated: 'Nobody owes you anything.', someday: 'No someday ideas yet.' };
  let tab = 'week', monday = null;

  const weight = (i) => (i.done ? 9 : i.time ? 0 : i.tags.includes('P1') ? 1 : i.tags.includes('P2') ? 2 : 3);
  const byDay = (a, b) => (a.date || '9').localeCompare(b.date || '9') || (a.time || '9').localeCompare(b.time || '9') || weight(a) - weight(b) || a.rank - b.rank;
  const fill = (box, list, opts, empty) => box.replaceChildren(...(list.length ? list.map((i) => Sheet.row(i, opts)) : [el('p', 'none', empty)]));

  function draw() {
    const all = P.state.items, dump = all.filter((i) => i.dump), today = all.filter((i) => i.today);
    $('date').textContent = `${P.wday(P.state.day)} ${+P.state.day.slice(5, 7)}/${+P.state.day.slice(8)}`;
    today.sort((a, b) => weight(a) - weight(b) || (a.time || '').localeCompare(b.time || '') || a.rank - b.rank);
    $('todayCount').textContent = today.length ? `${today.filter((i) => i.done).length} of ${today.length} done` : '';
    fill($('today'), today, { today: true }, 'Nothing for today. Pick something from Next, or enjoy it.');
    $('dumpCount').textContent = dump.length || '';
    $('sortBtn').hidden = !dump.length;
    $('sortBtn').textContent = `Sort ${dump.length}`;
    fill($('dump'), dump.sort((a, b) => b.created - a.created), { type: true }, 'Empty. Your head is clear.');
    drawPlan();
  }

  function drawPlan() {
    const open = P.state.items.filter((i) => !i.done && !i.dump && !i.past);
    $('tabs').replaceChildren(...LISTS.map(([k, name]) => {
      const n = k === 'week' ? 0 : open.filter((i) => i.type === k).length;
      const b = btn(`tab${tab === k ? ' tab--on' : ''}`, n ? `${name} ${n}` : name, () => { tab = k; drawPlan(); });
      b.setAttribute('aria-pressed', String(tab === k));
      return b;
    }));
    if (tab === 'week') { week(); return; }
    const box = el('div');
    fill(box, open.filter((i) => i.type === tab).sort(tab === 'next' ? (a, b) => weight(a) - weight(b) || byDay(a, b) : byDay), { quick: tab === 'next' }, EMPTY[tab]);
    $('plan').replaceChildren(box);
  }

  function week() {
    const d = P.state.day, thisMon = P.addDays(d, -((new Date(`${d}T00:00Z`).getUTCDay() + 6) % 7));
    const mon = monday || thisMon, sun = P.addDays(mon, 6);
    const nav = el('div', 'weeknav');
    nav.append(el('span', 'weeknav__range', `${+mon.slice(5, 7)}/${+mon.slice(8)} – ${+sun.slice(5, 7)}/${+sun.slice(8)}`), el('span', 'grow'),
      btn('btn btn--sm', '‹', () => { monday = P.addDays(mon, -7); drawPlan(); }),
      btn('btn btn--sm', 'This week', () => { monday = null; drawPlan(); }),
      btn('btn btn--sm', '›', () => { monday = P.addDays(mon, 7); drawPlan(); }));
    const grid = el('div', 'weekgrid');
    for (let n = 0; n < 7; n++) {
      const k = P.addDays(mon, n), col = el('div', `wday${k === d ? ' wday--today' : ''}`);
      col.append(el('div', 'wday__head', `${P.wday(k)} ${+k.slice(8)}`));
      P.state.plans.filter((p) => p.start <= k && p.end >= k).forEach((p) => {
        const a = el('a', `wplan${p.done ? ' wplan--done' : ''}`, p.text); a.href = 'month.html'; col.append(a);
      });
      P.state.items.filter((i) => i.date === k && !i.dump).sort(byDay).forEach((i) =>
        col.append(btn(`wtask wtask--${i.type}${i.done ? ' wtask--done' : ''}`, i.time ? `${i.time} ${i.text}` : i.text, () => Sheet.open(i))));
      P.state.items.filter((i) => i.due === k && i.date !== k && !i.done && !i.dump).forEach((i) =>
        col.append(btn('wtask wtask--due', `Due: ${i.text}`, () => Sheet.open(i))));
      grid.append(col);
    }
    $('plan').replaceChildren(nav, grid);
  }

  // The draft survives a closed page or a lost connection: it is cleared only once the VM has it.
  const ta = $('dumpText');
  try { ta.value = localStorage.getItem(DRAFT) || ''; } catch (_) { /* storage blocked */ }
  const keep = () => { try { localStorage.setItem(DRAFT, ta.value); } catch (_) { /* storage blocked */ } };
  ta.addEventListener('input', keep);
  async function send() {
    const text = ta.value;
    if (!text.trim()) return;
    $('dumpBtn').disabled = true;
    const r = await P.dump(text);
    $('dumpBtn').disabled = false;
    if (!r) return;
    if (ta.value === text) ta.value = '';
    keep(); ta.focus();
  }
  $('dumpBtn').onclick = send;
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send(); });
  P.start(draw);
})();
