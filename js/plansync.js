/* Yoon's TO-DO — sync the Month page (multi-day plans + month goals) with the private R2
   bucket, so plans Eva adds show up here and plans made here reach Eva. Same key as sync.js
   (set it on the Today/Plan page or by tapping the label); without a key it does nothing.
   Object plans.json = {plans: [{id, text, start, end, tag, done, updatedAt, deleted?}],
   months: {'YYYY-MM': {goals, notList, updatedAt}}, updatedAt}.
   Local edits are found by comparing with the last synced copy: a changed plan gets a fresh
   updatedAt, a vanished one becomes {deleted: true}. Each plan keeps its newest version. */
(() => {
  'use strict';
  const CFG_KEY = 'yoons-todo:r2';
  const OBJECT = 'plans.json';
  const PLANS_KEY = 'yoons-todo:plans';
  const SNAP_KEY = 'yoons-todo:plans:synced';   // id -> plan as last synced
  const MONTH_PREFIX = 'yoons-todo:month:';
  const POLL_MS = 60000;
  const PUSH_DELAY_MS = 1500;

  let cfg;
  try { cfg = JSON.parse(localStorage.getItem(CFG_KEY)); } catch (_) { cfg = null; }

  const badge = document.createElement('div');
  badge.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:14px;' +
    'font:13px -apple-system,system-ui,sans-serif;color:#aaa;opacity:.85;z-index:9999;' +
    'padding:4px 10px;border-radius:10px;background:rgba(127,127,127,.18);cursor:pointer';
  const status = (t) => { badge.textContent = t; };
  const mount = () => document.body && !badge.isConnected && document.body.appendChild(badge);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
  if (!cfg) { status('sync: off — set the key on the Today page'); return; }
  const hhmm = () => new Date().toTimeString().slice(0, 5);

  // ── AWS Signature V4 for R2 (same as sync.js) ──
  const enc = new TextEncoder();
  const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const sha256 = async (data) => hex(await crypto.subtle.digest('SHA-256', typeof data === 'string' ? enc.encode(data) : data));
  async function hmac(key, msg) {
    const k = await crypto.subtle.importKey('raw', typeof key === 'string' ? enc.encode(key) : key,
      { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return crypto.subtle.sign('HMAC', k, enc.encode(msg));
  }
  async function signed(method, body, extra) {
    const host = `${cfg.account}.r2.cloudflarestorage.com`;
    const path = `/${cfg.bucket}/${OBJECT}`;
    const amzDate = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const day = amzDate.slice(0, 8);
    const payloadHash = await sha256(body || '');
    const h = { host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate };
    Object.entries(extra || {}).forEach(([k, v]) => { h[k.toLowerCase()] = v; });
    const names = Object.keys(h).sort();
    const canonical = [method, path, '', ...names.map((n) => `${n}:${h[n]}`), '', names.join(';'), payloadHash].join('\n');
    const scope = `${day}/auto/s3/aws4_request`;
    const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, await sha256(canonical)].join('\n');
    let k = await hmac('AWS4' + cfg.secret, day);
    for (const part of ['auto', 's3', 'aws4_request']) k = await hmac(k, part);
    const sig = hex(await hmac(k, toSign));
    h.authorization = `AWS4-HMAC-SHA256 Credential=${cfg.keyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${sig}`;
    delete h.host;
    return fetch(`https://${host}${path}`, { method, headers: h, body: method === 'PUT' ? body : undefined, cache: 'no-store' });
  }

  // ── local state ──
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch (_) { return d; } };
  const strip = (p) => { const { updatedAt, ...rest } = p; return JSON.stringify(rest); };
  function localMonths() {
    const out = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(MONTH_PREFIX)) out[k.slice(MONTH_PREFIX.length)] = read(k, null);
    }
    return out;
  }
  // Never yank the page while Roy is editing a plan, typing, or dragging a bar.
  let pointerDown = false;
  document.addEventListener('pointerdown', () => { pointerDown = true; }, true);
  document.addEventListener('pointerup', () => { pointerDown = false; }, true);
  document.addEventListener('pointercancel', () => { pointerDown = false; }, true);
  const editing = () => pointerDown || /^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || '') ||
    (document.getElementById('sheet') && !document.getElementById('sheet').hidden);

  // Stamp local edits against the last synced copy.
  function localRecords(now) {
    const plans = read(PLANS_KEY, []);
    const snap = read(SNAP_KEY, {});
    const recs = {};
    plans.forEach((p) => {
      const old = snap[p.id];
      recs[p.id] = old && strip(old) === strip(p) ? { ...p, updatedAt: old.updatedAt || 0 } : { ...p, updatedAt: now };
    });
    Object.keys(snap).forEach((id) => { if (!recs[id]) recs[id] = { id, deleted: true, updatedAt: now }; });
    return recs;
  }

  function merge(remote, now) {
    const byId = {};
    (remote.plans || []).forEach((p) => { byId[p.id] = p; });
    Object.values(localRecords(now)).forEach((p) => {
      if (!byId[p.id] || (p.updatedAt || 0) > (byId[p.id].updatedAt || 0)) byId[p.id] = p;
    });
    const months = { ...(remote.months || {}) };
    Object.entries(localMonths()).forEach(([m, v]) => {
      if (v && (!months[m] || (v.updatedAt || 0) > (months[m].updatedAt || 0))) months[m] = v;
    });
    return { plans: Object.values(byId), months, updatedAt: now };
  }

  let busy = false;
  let timer = null;
  async function syncOnce() {
    if (busy) return;
    if (editing()) { timer = setTimeout(syncOnce, 5000); return; }
    busy = true;
    try {
      for (let attempt = 0; attempt < 4; attempt++) {
        const res = await signed('GET');
        if (res.status !== 200 && res.status !== 404) { status(`sync error ${res.status}`); return; }
        const remote = res.status === 404 ? { plans: [], months: {} } : await res.json();
        const etag = res.status === 404 ? null : res.headers.get('ETag');
        const now = Date.now();
        const merged = merge(remote, now);
        const live = merged.plans.filter((p) => !p.deleted);
        const before = JSON.stringify(read(PLANS_KEY, []).map(strip).sort());
        const after = JSON.stringify(live.map(strip).sort());
        const monthsChanged = Object.entries(merged.months).some(([m, v]) =>
          JSON.stringify(read(MONTH_PREFIX + m, null)) !== JSON.stringify(v));
        const remoteNeedsUpdate = JSON.stringify((remote.plans || []).map((p) => [p.id, p.updatedAt, !!p.deleted]).sort()) !==
          JSON.stringify(merged.plans.map((p) => [p.id, p.updatedAt, !!p.deleted]).sort()) ||
          JSON.stringify(remote.months || {}) !== JSON.stringify(merged.months);
        if (remoteNeedsUpdate) {
          // Conditional PUT first; if the browser keeps getting 412 (seen before on iPad Safari), the
          // merge we just made from a fresh GET is current enough to write unconditionally.
          const cond = attempt < 3 ? (etag ? { 'If-Match': etag } : { 'If-None-Match': '*' }) : {};
          const put = await signed('PUT', JSON.stringify(merged), { 'content-type': 'application/json', ...cond });
          if (put.status === 412) continue;
          if (!put.ok) { status(`sync error ${put.status} on save`); return; }
        }
        if (editing()) return;                  // Roy started editing meanwhile: apply next round
        localStorage.setItem(PLANS_KEY, JSON.stringify(live.map(({ updatedAt, deleted, ...p }) => p)));
        localStorage.setItem(SNAP_KEY, JSON.stringify(Object.fromEntries(live.map((p) => [p.id, p]))));
        Object.entries(merged.months).forEach(([m, v]) => { if (v) localStorage.setItem(MONTH_PREFIX + m, JSON.stringify(v)); });
        status(`synced ${hhmm()}`);
        if (before !== after || monthsChanged) location.reload();   // month.js holds plans in memory
        return;
      }
      status('sync error: plans changed elsewhere, retrying');
    } catch (e) {
      console.warn('plansync', e);
      status(`sync error: network (${e.message || e})`);
    } finally {
      busy = false;
    }
  }

  // month.js writes plans and months straight to localStorage: push shortly after each save.
  const setItem = Storage.prototype.setItem;
  Storage.prototype.setItem = function (k, v) {
    setItem.call(this, k, v);
    if (this === localStorage && (k === PLANS_KEY || k.startsWith(MONTH_PREFIX)) && !busy) {
      clearTimeout(timer);
      timer = setTimeout(syncOnce, PUSH_DELAY_MS);
    }
  };
  badge.onclick = () => { status('sync…'); syncOnce(); };
  status('sync…');
  syncOnce();
  setInterval(syncOnce, POLL_MS);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncOnce(); });
})();
