/* Yoon's To-Do — the page's line to the planner server on the VM. Loaded on every page as global `P`.
   P.start(draw) loads everything, draws, then keeps watching for changes made elsewhere (Eva, other devices). */
window.P = (() => {
  'use strict';
  const POLL_MS = 10000;
  const TYPES = { scheduled: 'Scheduled', next: 'Next', revisit: 'Revisit', delegated: 'Delegated', someday: 'Someday' };
  const TAGS = [['P1', 'The one thing: finishing it makes the rest easier'], ['P2', 'Leverage: keeps saving time once done'],
    ['Mindless'], ['Low battery'], ['Creative'], ['Computer'], ['Phone'], ['Home'], ['Out'], ['Office'], ['Anywhere']];
  let state = null, draw = () => {}, busy = 0;

  const bar = document.createElement('div');
  bar.className = 'toast'; bar.hidden = true; bar.setAttribute('role', 'status');
  let barTimer;
  function toast(text, action, fn) {
    bar.replaceChildren(document.createTextNode(text));
    if (action) {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = action;
      b.onclick = () => { bar.hidden = true; fn(); };
      bar.append(b);
    }
    bar.hidden = false;
    clearTimeout(barTimer);
    barTimer = setTimeout(() => { bar.hidden = true; }, action ? 7000 : 4000);
  }

  async function call(path, body) {
    let r;
    try {
      r = await fetch(path, body ? { method: 'POST', keepalive: JSON.stringify(body).length < 60000,
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' });
    } catch (_) { throw new Error('Can’t reach the VM. Is Tailscale on?'); }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `The planner answered ${r.status}`);
    return d;
  }
  async function load() {
    const s = await call('/api/state');
    if (!busy) { state = s; draw(); }
  }
  // Every write: say so if it failed, then show what the VM really has.
  async function write(path, body) {
    busy++;
    try { return await call(path, body); }
    catch (e) { toast(`Not saved. ${e.message}`); return null; }
    finally { busy--; if (!busy) load().catch(() => {}); }
  }
  const put = (id, patch, kind = 'item') => write('/api/put', { kind, id, patch });
  const undo = (n) => write('/api/undo', { n });
  async function del(id, kind = 'item') {
    const r = await write('/api/delete', { kind, id });
    if (r) toast('Deleted', 'Undo', () => undo(r.undo));
    return r;
  }
  const dump = (text) => write('/api/dump', { text });

  async function check() {
    if (document.hidden || busy || !state) return;
    try { const r = await call('/api/rev'); if (r.rev !== state.rev || r.day !== state.day) await load(); } catch (_) { /* next poll */ }
  }
  async function start(fn) {
    draw = fn;
    document.body.append(bar);
    for (;;) {
      try { await load(); break; }
      catch (e) { toast(e.message); await new Promise((ok) => setTimeout(ok, 5000)); }
    }
    setInterval(check, POLL_MS);
    document.addEventListener('visibilitychange', check);
  }

  // ── small shared pieces ──
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const btn = (cls, text, fn) => { const b = el('button', cls, text); b.type = 'button'; b.onclick = fn; return b; };
  const addDays = (k, n) => new Date(Date.parse(`${k}T00:00Z`) + n * 86400000).toISOString().slice(0, 10);
  const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const wday = (k) => WD[new Date(`${k}T00:00Z`).getUTCDay()];
  function when(k) {
    const n = Math.round((Date.parse(k) - Date.parse(state.day)) / 86400000);
    return n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : n === -1 ? 'Yesterday' : `${wday(k)} ${+k.slice(5, 7)}/${+k.slice(8)}`;
  }
  return { start, load, put, del, dump, undo, call, write, toast, el, btn, addDays, wday, when, TYPES, TAGS, get state() { return state; } };
})();
