/* Produce pricing (owner, 2026-12-03): type a code, its price now comes live (only when the code changed), type the new
   price, Enter -> next row. Shows the change %, the last cost and margin, the same code priced differently. Price field
   also takes +10% / -5% / +0.25. Paste codes (and prices) from Excel. Filters, rounding, refresh, print. Saved (shared
   sheet, migration 111; also kept on this device), exported as Code + New price. Public API: window.Produce = { show }. */
(function () {
  const panel = document.getElementById('panel-produce');
  const KEY = 'produceSheet', BIG = 25, cache = new Map();
  let rows = [], started = false, dirty = false, filter = 'all', query = '';
  const el = id => document.getElementById(id);
  const blank = () => ({ code: '', desc: '', old: null, price: '', looked: '', cost: null, costDate: '', cur: '$', stock: null });
  const num = v => { const s = String(v).trim().replace(',', '.'); return /^\d*\.?\d+$/.test(s) ? Number(s) : null; };
  const money = (v, cur) => v === null || v === undefined ? '' : cur === 'LBP' ? Math.round(v).toLocaleString('en-US') + ' L' : v.toFixed(2);
  const change = r => { const n = num(r.price); return n !== null && r.old > 0 ? (n - r.old) / r.old * 100 : null; };
  const margin = r => { const p = num(r.price) ?? r.old; return r.cost > 0 && p > 0 ? (p - r.cost) / p * 100 : null; };
  const conflicts = () => { const m = new Map(); rows.forEach(r => { if (!r.code) return; const k = r.code.toUpperCase(), x = m.get(k) || { n: 0, p: new Set() }; x.n++; if (num(r.price) !== null) x.p.add(num(r.price)); m.set(k, x); }); return m; };
  const FILTERS = [['all', 'All', () => true], ['todo', 'Not priced', r => num(r.price) === null], ['up', 'Increases', r => change(r) > 0], ['down', 'Decreases', r => change(r) < 0],
    ['warn', 'Check', (r, d) => (margin(r) !== null && margin(r) <= 0) || Math.abs(change(r) || 0) >= BIG || d.get(r.code.toUpperCase())?.p.size > 1], ['dup', 'Repeated', (r, d) => d.get(r.code.toUpperCase())?.n > 1]];

  function keep() { localStorage.setItem(KEY, JSON.stringify(rows)); localStorage.setItem(KEY + 'Dirty', '1'); dirty = true; }
  async function load() {
    try { rows = JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { rows = []; }
    dirty = localStorage.getItem(KEY + 'Dirty') === '1';
    if (!dirty) { const { data } = await sb.from('produce_sheet').select('rows').eq('id', 1).maybeSingle(); if (data && Array.isArray(data.rows)) rows = data.rows; }
    rows = rows.map(r => Object.assign(blank(), r));
    if (!rows.length || rows[rows.length - 1].code) rows.push(blank());
  }
  function shell() {
    panel.innerHTML = `
      <div class="prd-stats" id="prdStats"></div>
      <div class="card prd-card">
        <div class="prd-bar">
          <button class="btn" id="prdSave">Save</button><button class="btn secondary" id="prdXls">Export Excel</button>
          <button class="btn ghost" id="prdRefresh" title="Read every price again">Refresh prices</button>
          <select id="prdRound" title="Round every new price"><option value="">Round…</option><option value="0.05">to 0.05</option><option value="0.1">to 0.10</option><option value="0.25">to 0.25</option><option value="end9">to end in .x9</option></select>
          <button class="btn ghost" id="prdPrint">Print</button><button class="btn ghost" id="prdClear">New sheet</button>
          <span style="flex:1"></span><span class="prd-state" id="prdState"></span>
        </div>
        <div class="prd-bar"><div class="filter-row prd-filters" id="prdFilters"></div><span style="flex:1"></span><input id="prdSearch" type="search" placeholder="Search code or item…"></div>
        <div id="ppDup"></div>
        <div class="items-scroll"><table class="prd-table"><thead><tr><th>#</th><th>Code</th><th>Item</th><th class="num">Stock</th><th class="num">Last cost</th><th class="num">Price now</th><th>New price</th><th class="num">Change</th><th class="num">Margin</th><th></th></tr></thead><tbody id="ppBody"></tbody></table></div>
        <p class="muted-note prd-help"><kbd>Enter</kbd> code → new price → next row · <kbd>↑</kbd><kbd>↓</kbd> move · price also takes <b>+10%</b>, <b>-5%</b>, <b>+0.25</b> · paste a column of codes (or codes + prices) from Excel</p>
      </div>`;
    el('prdSave').onclick = save; el('prdXls').onclick = exportXls; el('prdRefresh').onclick = refresh;
    el('prdPrint').onclick = print;
    el('prdRound').onchange = e => { round(e.target.value); e.target.value = ''; };
    el('prdSearch').oninput = e => { query = e.target.value.trim().toLowerCase(); apply(); };
    el('prdFilters').onclick = e => { const b = e.target.closest('[data-flt]'); if (b) { filter = b.dataset.flt; apply(); } };
    el('prdClear').onclick = async () => { if (!(await showConfirm('Start a new sheet? The current one is cleared.', 'Clear'))) return; rows = [blank()]; filter = 'all'; keep(); paint(); focus(0, 'code'); };
    const body = el('ppBody');
    body.addEventListener('keydown', onKey);
    body.addEventListener('paste', onPaste);
    body.addEventListener('input', e => { const t = e.target, i = +t.closest('tr').dataset.i, r = rows[i];
      if (t.dataset.f === 'price') r.price = t.value; else Object.assign(r, blank(), { code: t.value.trim() });
      keep(); paintRow(i); summary(); });
    body.addEventListener('change', e => { const i = +e.target.closest('tr').dataset.i; if (e.target.dataset.f === 'code') lookup([rows[i]]); else relative(i); });
    body.addEventListener('click', e => { const b = e.target.closest('[data-del]'); if (!b) return; rows.splice(+b.closest('tr').dataset.i, 1); if (!rows.length) rows.push(blank()); keep(); paint(); });
  }
  const rowHtml = (r, i) => `<tr data-i="${i}"><td class="prd-n">${i + 1}</td><td><input data-f="code" value="${escapeHtml(r.code)}" autocomplete="off" placeholder="Code"></td>
    <td class="prd-desc"></td><td class="num prd-stock"></td><td class="num prd-cost"></td><td class="num prd-old"></td>
    <td><input data-f="price" value="${escapeHtml(r.price)}" inputmode="decimal" autocomplete="off" placeholder="New"></td><td class="num prd-diff"></td><td class="num prd-margin"></td>
    <td><button class="prd-del" data-del title="Remove" aria-label="Remove" tabindex="-1">×</button></td></tr>`;
  function paint() { el('ppBody').innerHTML = rows.map(rowHtml).join(''); rows.forEach((_, i) => paintRow(i)); summary(); apply(); }
  function paintRow(i) {
    const tr = document.querySelector(`#ppBody tr[data-i="${i}"]`); if (!tr) return; const r = rows[i], q = s => tr.querySelector(s);
    if (r.looked) q('[data-f="code"]').value = r.code;
    if (q('[data-f="price"]').value !== r.price) q('[data-f="price"]').value = r.price;
    q('.prd-desc').textContent = r.desc || '';
    q('.prd-stock').textContent = r.stock === null ? '' : Math.round(r.stock * 100) / 100;
    q('.prd-cost').textContent = money(r.cost, r.cur); q('.prd-cost').title = r.costDate ? 'Last purchase ' + r.costDate : '';
    q('.prd-old').textContent = money(r.old, r.cur);
    const d = change(r), m = margin(r);
    q('.prd-diff').innerHTML = d === null ? '' : `<span class="prd-pill ${d > 0 ? 'up' : d < 0 ? 'down' : ''}">${d > 0 ? '▲ +' : d < 0 ? '▼ ' : ''}${d.toFixed(1)}%</span>${Math.abs(d) >= BIG ? '<small class="prd-flag">big change</small>' : ''}`;
    q('.prd-margin').innerHTML = m === null ? '' : `<span class="${m <= 0 ? 'prd-bad' : ''}">${m.toFixed(0)}%</span>${m <= 0 ? '<small class="prd-flag">under cost</small>' : ''}`;
  }
  // totals, the filter chips, and the repeated codes (gold; red when priced differently)
  function summary() {
    const d = conflicts(), items = rows.filter(r => r.code), ch = items.map(change).filter(v => v !== null);
    const stat = (v, l, c = '') => `<div class="prd-stat ${c}"><b>${v}</b><span>${l}</span></div>`;
    const avg = ch.length ? ch.reduce((a, b) => a + b, 0) / ch.length : 0;
    el('prdStats').innerHTML = stat(items.length, 'items') + stat(items.filter(r => num(r.price) !== null).length, 'priced') + stat(ch.filter(v => v > 0).length, 'increases', 'up')
      + stat(ch.filter(v => v < 0).length, 'decreases', 'down') + stat((avg > 0 ? '+' : '') + avg.toFixed(1) + '%', 'average change') + stat(items.filter(r => FILTERS[4][2](r, d)).length, 'to check', 'warn');
    el('prdFilters').innerHTML = FILTERS.map(([k, l, f]) => `<button type="button" data-flt="${k}" class="${k === filter ? 'active' : ''}">${l}${k === 'all' ? '' : ` <small>${items.filter(r => f(r, d)).length}</small>`}</button>`).join('');
    let bad = 0;
    document.querySelectorAll('#ppBody tr').forEach(tr => { const r = rows[+tr.dataset.i], x = r.code && d.get(r.code.toUpperCase()), dup = !!x && x.n > 1;
      tr.classList.toggle('dup', dup && x.p.size <= 1); tr.classList.toggle('clash', dup && x.p.size > 1); });
    const list = [...d].filter(([, x]) => x.p.size > 1); bad = list.length;
    el('ppDup').innerHTML = bad ? `<div class="prd-alert"><b>${bad} code(s) priced differently:</b> ${list.map(([k, x]) => `${escapeHtml(k)} (${[...x.p].join(' / ')})`).join(', ')}</div>` : '';
    el('prdState').textContent = dirty ? '● Not saved' : '✓ Saved'; el('prdState').classList.toggle('dirty', dirty);
  }
  function apply() {
    const d = conflicts(), f = FILTERS.find(x => x[0] === filter)[2];
    document.querySelectorAll('#ppBody tr').forEach(tr => { const r = rows[+tr.dataset.i];
      tr.hidden = !!r.code && (!f(r, d) || (!!query && !(r.code + ' ' + r.desc).toLowerCase().includes(query))); });
    document.querySelectorAll('#prdFilters button').forEach(b => b.classList.toggle('active', b.dataset.flt === filter));
  }
  // live price (one call for all the rows asked), then the last cost without holding the typing
  async function lookup(list, force) {
    const want = list.filter(r => r.code && (force || r.looked !== r.code)); if (!want.length) return;
    want.forEach(r => { r.looked = r.code; r.desc = '…'; paintRow(rows.indexOf(r)); });
    const codes = [...new Set(want.map(r => r.code))], ask = codes.filter(c => force || !cache.has(c.toUpperCase()));
    try {
      for (let i = 0; i < ask.length; i += 100) {
        const { data, error } = await sb.functions.invoke('lv-dashboard', { body: { action: 'items_lookup', tokens: ask.slice(i, i + 100) } });
        if (error) throw error;
        ask.slice(i, i + 100).forEach(c => cache.set(c.toUpperCase(), (data.items || {})[c] || null));
      }
    } catch (e) { want.forEach(r => { r.looked = ''; r.desc = 'Not read — ' + friendlyError(e); paintRow(rows.indexOf(r)); }); return; }
    want.forEach(r => { const it = cache.get(r.code.toUpperCase()); if (it === undefined) return;
      r.desc = it ? it.description : 'Not found'; r.old = it && it.salePrice != null ? Number(it.salePrice) : null; r.stock = it && it.stock != null ? Number(it.stock) : null; r.cur = it?.currency || '$';
      if (it?.code) r.code = r.looked = it.code; });
    keep(); want.forEach(r => paintRow(rows.indexOf(r))); summary();
    costs(want.filter(r => r.old !== null));
  }
  async function costs(list) {
    const codes = [...new Set(list.map(r => r.code))];
    for (let i = 0; i < codes.length; i += 30) {
      try {
        const { data } = await sb.functions.invoke('lv-dashboard', { body: { action: 'last_cost', codes: codes.slice(i, i + 30) } });
        list.forEach(r => { const c = data?.costs?.[r.code], doc = c?.docs?.[0]; if (!doc || doc.realCost == null) return;
          if (/LBP|L\.?L/i.test(doc.currency) !== (r.cur === 'LBP')) return;   // another currency: not compared
          r.cost = Number(doc.realCost); r.costDate = c.date; paintRow(rows.indexOf(r)); });
        keep(); summary();
      } catch (e) { console.warn('produce cost', e); }
    }
  }
  // "+10%", "-5%", "+0.25": counted from the price now
  function relative(i) {
    const r = rows[i], m = /^\s*([+-])\s*(\d+(?:[.,]\d+)?)\s*(%?)\s*$/.exec(r.price); if (!m || !(r.old > 0)) return;
    const v = Number(m[2].replace(',', '.')) * (m[1] === '-' ? -1 : 1), n = m[3] ? r.old * (1 + v / 100) : r.old + v;
    r.price = String(Math.round(Math.max(0, n) * 100) / 100); keep(); paintRow(i); summary();
  }
  function round(how) {
    if (!how) return; let n = 0;
    rows.forEach(r => { const p = num(r.price); if (p === null || r.cur === 'LBP') return;
      const v = how === 'end9' ? Math.ceil(p * 10 - 0.0001) / 10 - 0.01 : Math.round(p / Number(how)) * Number(how), s = String(Math.round(Math.max(0, v) * 100) / 100); if (s !== r.price) { r.price = s; n++; } });
    keep(); paint(); showToast(`${n} price(s) rounded.`);
  }
  function focus(i, f) { const x = document.querySelector(`#ppBody tr[data-i="${i}"] input[data-f="${f}"]`); if (x) { x.focus(); x.select(); } }
  function step(i, by, f) { let j = i + by; while (document.querySelector(`#ppBody tr[data-i="${j}"]`)?.hidden) j += by; focus(j, f); }
  function onKey(e) {
    if (!['Enter', 'ArrowDown', 'ArrowUp'].includes(e.key)) return;
    e.preventDefault();
    const t = e.target, i = +t.closest('tr').dataset.i, f = t.dataset.f;
    if (e.key !== 'Enter') return step(i, e.key === 'ArrowDown' ? 1 : -1, f);
    if (f === 'code') { if (!rows[i].code) return; lookup([rows[i]]); return focus(i, 'price'); }
    relative(i);
    if (i === rows.length - 1) { rows.push(blank()); el('ppBody').insertAdjacentHTML('beforeend', rowHtml(rows[i + 1], i + 1)); summary(); }
    step(i, 1, 'code');
  }
  function onPaste(e) {
    const text = (e.clipboardData || window.clipboardData).getData('text'); if (!/[\n\t]/.test(text.trim())) return;
    e.preventDefault();
    const i = +e.target.closest('tr').dataset.i, lines = text.split(/\r?\n/).map(l => l.split('\t').map(s => s.trim())).filter(c => c[0]);
    if (e.target.dataset.f === 'price') lines.forEach((c, k) => { if (rows[i + k]) rows[i + k].price = c[0]; });
    else lines.forEach((c, k) => { rows[i + k] = Object.assign(blank(), { code: c[0], price: c[1] || '' }); });
    if (rows[rows.length - 1].code) rows.push(blank());
    keep(); paint(); lookup(rows.slice(i, i + lines.length));
  }
  async function refresh() { cache.clear(); await lookup(rows.filter(r => r.code), true); showToast('Prices read again.'); }
  function print() {
    let root = el('auditPrintRoot'); if (!root) { root = document.createElement('div'); root.id = 'auditPrintRoot'; document.body.appendChild(root); }
    root.innerHTML = `<h2>Produce prices — ${new Date().toLocaleDateString('en-GB')}</h2><table class="prd-print"><thead><tr><th>Code</th><th>Item</th><th>Old</th><th>New</th><th>Change</th></tr></thead><tbody>${
      rows.filter(r => num(r.price) !== null && r.code).map(r => `<tr><td>${escapeHtml(r.code)}</td><td>${escapeHtml(r.desc)}</td><td>${money(r.old, r.cur)}</td><td><b>${escapeHtml(r.price)}</b></td><td>${change(r) === null ? '' : change(r).toFixed(1) + '%'}</td></tr>`).join('')}</tbody></table>`;
    document.body.classList.add('printing-audit');
    window.addEventListener('afterprint', () => document.body.classList.remove('printing-audit'), { once: true });
    window.print();
  }
  async function save() {
    const list = rows.filter(r => r.code);
    const { error } = await sb.from('produce_sheet').upsert({ id: 1, rows: list, updated_at: new Date().toISOString() });
    if (error) return showToast('Not saved — ' + friendlyError(error), true);
    dirty = false; localStorage.removeItem(KEY + 'Dirty'); summary(); showToast('Saved.');
    logActivity('produce', 'save', { type: 'produce_sheet', id: '1' }, `Saved the produce prices (${list.length} items)`);
  }
  function exportXls() {
    const list = rows.filter(r => r.code && num(r.price) !== null);
    if (!list.length) return showToast('No new prices to export.', true);
    const ws = XLSX.utils.aoa_to_sheet([['ItemCode', 'NewPrice'], ...list.map(r => [String(r.code), num(r.price)])]);
    list.forEach((_, n) => { const c = ws[XLSX.utils.encode_cell({ r: n + 1, c: 0 })]; if (c) { c.t = 's'; c.z = '@'; } });
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Prices');
    XLSX.writeFile(wb, `produce-prices-${new Date().toLocaleDateString('en-CA')}.xlsx`);
    logActivity('produce', 'export', { type: 'produce_sheet', id: '1' }, `Exported ${list.length} produce prices`);
  }
  document.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && panel.classList.contains('active')) { e.preventDefault(); save(); } });
  window.Produce = { async show() { if (!started) { started = true; shell(); await load(); } paint(); focus(rows.length - 1, 'code'); } };
})();
