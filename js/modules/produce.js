/* Produce pricing (owner, 2026-12-03): type a code, its price now comes live (only when the code changed), type the new
   price. Enter: code -> price; price -> confirm; again -> next row. The change in %, the same code twice with different
   prices flagged. Saved (one shared sheet, migration 111; also kept on this device), exported as Code + New price.
   Public API: window.Produce = { show }. */
(function () {
  const panel = document.getElementById('panel-produce');
  const KEY = 'produceSheet', cache = new Map();
  let rows = [], started = false, dirty = false;
  const blank = () => ({ code: '', desc: '', old: null, price: '', looked: '' });
  const num = v => { const n = parseFloat(String(v).replace(',', '.')); return Number.isFinite(n) ? n : null; };
  const keep = () => { localStorage.setItem(KEY, JSON.stringify(rows)); localStorage.setItem(KEY + 'Dirty', '1'); dirty = true; status(); };
  const status = () => { const s = document.getElementById('ppStatus'); if (s) s.textContent = dirty ? 'Not saved' : 'Saved'; };

  async function load() {
    try { rows = JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { rows = []; }
    dirty = localStorage.getItem(KEY + 'Dirty') === '1';
    if (!dirty) {   // nothing unsaved here: the shared sheet
      const { data } = await sb.from('produce_sheet').select('rows').eq('id', 1).maybeSingle();
      if (data && Array.isArray(data.rows)) rows = data.rows;
    }
    if (!rows.length || rows[rows.length - 1].code) rows.push(blank());
  }
  function shell() {
    panel.innerHTML = `<div class="card">
      <div class="actions-row" style="justify-content:flex-start;gap:8px;margin-bottom:10px;">
        <button class="btn" id="ppSave">Save</button><button class="btn secondary" id="ppXls">Export Excel</button>
        <button class="btn ghost" id="ppClear">New sheet</button><span class="muted-note" id="ppStatus"></span><span class="muted-note" id="ppDup"></span></div>
      <div class="items-scroll"><table class="pp-sheet"><thead><tr><th>#</th><th>Code</th><th>Item</th><th class="num">Price now</th><th>New price</th><th class="num">Change</th><th></th></tr></thead>
      <tbody id="ppBody"></tbody></table></div>
      <p class="muted-note" style="margin:8px 0 0;">Enter: code → new price → confirm → next row.</p></div>`;
    document.getElementById('ppSave').onclick = save;
    document.getElementById('ppXls').onclick = exportXls;
    document.getElementById('ppClear').onclick = async () => {
      if (!(await showConfirm('Start a new sheet? The current one is cleared.', 'Clear'))) return;
      rows = [blank()]; keep(); paint(); focus(0, 'code');
    };
    const body = document.getElementById('ppBody');
    body.addEventListener('keydown', onKey);
    body.addEventListener('input', e => { const t = e.target, r = rows[+t.closest('tr').dataset.i]; if (!r) return;
      if (t.dataset.f === 'price') { r.price = t.value; t.dataset.ok = ''; paintRow(+t.closest('tr').dataset.i); dups(); } else { Object.assign(r, blank(), { code: t.value.trim() }); paintRow(+t.closest('tr').dataset.i); dups(); } keep(); });
    body.addEventListener('change', e => { if (e.target.dataset.f === 'code') lookup(+e.target.closest('tr').dataset.i); });
    body.addEventListener('click', e => { const b = e.target.closest('[data-del]'); if (!b) return;
      rows.splice(+b.dataset.del, 1); if (!rows.length) rows.push(blank()); keep(); paint(); });
  }
  const rowHtml = (r, i) => `<tr data-i="${i}"><td class="muted-note">${i + 1}</td>
    <td><input data-f="code" value="${escapeHtml(r.code)}" autocomplete="off" style="width:110px"></td>
    <td class="pp-desc">${escapeHtml(r.desc || '')}</td><td class="num pp-old">${r.old === null ? '' : r.old.toFixed(2)}</td>
    <td><input data-f="price" value="${escapeHtml(r.price)}" inputmode="decimal" autocomplete="off" style="width:90px"></td>
    <td class="num pp-diff">${diffHtml(r)}</td><td><button class="icon-btn" data-del="${i}" title="Remove" aria-label="Remove" tabindex="-1">×</button></td></tr>`;
  function diffHtml(r) {
    const n = num(r.price); if (n === null || !(r.old > 0)) return '';
    const d = (n - r.old) / r.old * 100;
    return `<b style="color:${d > 0 ? 'var(--pine)' : d < 0 ? 'var(--brick)' : 'inherit'}">${d > 0 ? '+' : ''}${d.toFixed(1)}%</b>`;
  }
  function paint() { document.getElementById('ppBody').innerHTML = rows.map(rowHtml).join(''); dups(); status(); }
  function paintRow(i) { const tr = document.querySelector(`#ppBody tr[data-i="${i}"]`); if (!tr) return; const r = rows[i];
    tr.querySelector('[data-f="price"]').value = r.price; if (r.looked) tr.querySelector('[data-f="code"]').value = r.code;
    tr.querySelector('.pp-desc').textContent = r.desc || ''; tr.querySelector('.pp-old').textContent = r.old === null ? '' : r.old.toFixed(2);
    tr.querySelector('.pp-diff').innerHTML = diffHtml(r); }
  // the same code more than once: yellow; priced differently: red
  function dups() {
    const by = new Map(); rows.forEach((r, i) => { if (r.code) (by.get(r.code.toUpperCase()) || by.set(r.code.toUpperCase(), []).get(r.code.toUpperCase())).push(i); });
    let same = 0, diff = 0;
    document.querySelectorAll('#ppBody tr').forEach(tr => { tr.style.background = ''; tr.title = ''; });
    by.forEach(ix => { if (ix.length < 2) return;
      const conflict = new Set(ix.map(i => num(rows[i].price)).filter(v => v !== null)).size > 1; conflict ? diff++ : same++;
      ix.forEach(i => { const tr = document.querySelector(`#ppBody tr[data-i="${i}"]`); if (!tr) return;
        tr.style.background = conflict ? 'var(--brick-tint)' : 'var(--gold-tint)'; tr.title = conflict ? 'Entered more than once with different prices' : 'Entered more than once'; }); });
    const el = document.getElementById('ppDup');
    if (el) el.innerHTML = diff ? `<b style="color:var(--brick)">${diff} code(s) priced differently</b>` : same ? `${same} code(s) entered twice` : '';
  }
  async function lookup(i) {
    const r = rows[i]; if (!r || !r.code || r.looked === r.code) return;
    r.looked = r.code;
    const k = r.code.toUpperCase();
    let it = cache.get(k);
    if (it === undefined) {
      const td = document.querySelector(`#ppBody tr[data-i="${i}"] .pp-desc`); if (td) td.textContent = '…';
      try { const { data, error } = await sb.functions.invoke('lv-dashboard', { body: { action: 'items_lookup', tokens: [r.code] } });
        if (error) throw error; it = (data.items || {})[r.code] || null; cache.set(k, it); }
      catch (e) { r.looked = ''; r.desc = 'Not read — ' + friendlyError(e); paintRow(i); return; }
    }
    if (rows[i] !== r || r.code.toUpperCase() !== k) return;
    r.desc = it ? it.description : 'Not found'; r.old = it && it.salePrice !== null ? Number(it.salePrice) : null;
    if (it && it.code) r.code = r.looked = it.code;
    keep(); paintRow(i); dups();
  }
  function focus(i, f) { const el = document.querySelector(`#ppBody tr[data-i="${i}"] input[data-f="${f}"]`); if (el) { el.focus(); el.select(); } }
  function onKey(e) {
    if (e.key !== 'Enter' && e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const t = e.target, i = +t.closest('tr').dataset.i, f = t.dataset.f;
    if (e.key !== 'Enter') { e.preventDefault(); focus(i + (e.key === 'ArrowDown' ? 1 : -1), f); return; }
    e.preventDefault();
    if (f === 'code') { lookup(i); focus(i, 'price'); return; }
    if (!t.dataset.ok) { t.dataset.ok = '1'; paintRow(i); return; }   // 2nd Enter: the price is confirmed
    if (i === rows.length - 1) { rows.push(blank()); keep(); paint(); }  // 3rd Enter: the next row
    focus(i + 1, 'code');
  }
  async function save() {
    const list = rows.filter(r => r.code);
    const { error } = await sb.from('produce_sheet').upsert({ id: 1, rows: list, updated_at: new Date().toISOString() });
    if (error) return showToast('Not saved — ' + friendlyError(error), true);
    dirty = false; localStorage.removeItem(KEY + 'Dirty'); status(); showToast('Saved.');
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
  window.Produce = { async show() {
    if (!started) { started = true; shell(); await load(); }
    paint(); focus(rows.length - 1, 'code');
  } };
})();
