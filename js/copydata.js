/* The planner has moved to Roy's VM. This puts a button on the old pages that copies everything this
   browser holds (today, month plans, archive), to paste into the new planner's Archive page. */
(() => {
  'use strict';
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch (_) { return d; } };
  const collect = () => {
    const months = {};
    Object.keys(localStorage).filter((k) => k.startsWith('yoons-todo:month:')).forEach((k) => { months[k.slice(17)] = read(k, {}); });
    return JSON.stringify({ state: read('yoons-todo:v2', {}), plans: read('yoons-todo:plans', []), months, archive: read('yoons-todo:archive', {}) });
  };
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = 'The planner has moved. Copy my data';
  b.style.cssText = 'display:block;width:100%;min-height:48px;padding:10px 18px;border:0;background:#0a84ff;color:#fff;font-weight:600';
  b.onclick = async () => {
    const data = collect();
    try { await navigator.clipboard.writeText(data); b.textContent = 'Copied. Paste it in the new planner: Archive'; }
    catch (_) { prompt('Copy this text:', data); }
  };
  document.body.prepend(b);
})();
