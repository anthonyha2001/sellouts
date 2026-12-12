/* ============================================================
   Promotions › Branches (owner, 2026-12-12): the stock of each item of the promotion in every branch
   (Ajaltoun, Mazraat Yachouh, Beit El Kikko, Achrafieh, Zalka) and the total, live from the system
   (lv-dashboard 'branch_stock': the price checker, one branch per read). Read 4 items per call, 3 calls at a time, the table
   fills in as the answers come; kept 10 minutes (Refresh reads again). 0 or less = red; a search box,
   "Out of stock somewhere" filter, sort by any column, Excel export.
   Public API: window.PromoBranches = { render(container, promo, rows) }.
   ============================================================ */
(function () {
  const esc = escapeHtml;
  const BRANCHES = ['Ajaltoun', 'Mazraat Yachouh', 'Beit El Kikko', 'Achrafieh', 'Zalka'];
  const SHORT = { 'Ajaltoun': 'Ajaltoun', 'Mazraat Yachouh': 'Mazraat Y.', 'Beit El Kikko': 'Beit El Kikko', 'Achrafieh': 'Achrafieh', 'Zalka': 'Zalka' };
  const TTL = 10 * 60e3, CHUNK = 4, PARALLEL = 3;   // 4 items per call, 3 calls at a time
  const cache = new Map();          // normalized code -> { at, stock: { branch: qty|null } }
  const S = { q: '', onlyOut: false, sort: '', dir: 1, run: 0 };
  let box = null, promoNow = null, rowsNow = [];
  const key = c => String(c || '').trim().replace(/^0+(?=\d)/, '').toUpperCase();
  const qty = v => v === null || v === undefined ? null : Math.round(Number(v) * 100) / 100;
  const fmt = v => v === null ? '—' : v.toLocaleString('en-US');
  const stockOf = r => { const c = cache.get(key(r.code)); return c && Date.now() - c.at < TTL ? c.stock : null; };
  const totalOf = s => { if (!s) return null; const v = BRANCHES.map(b => s[b]).filter(x => x !== null && x !== undefined); return v.length ? qty(v.reduce((t, x) => t + x, 0)) : null; };
  const outSomewhere = s => !!s && BRANCHES.some(b => s[b] !== null && s[b] !== undefined && s[b] <= 0);

  function render(container, promo, rows) {
    box = container; promoNow = promo; rowsNow = rows.filter(r => String(r.code || '').trim());
    if (!rowsNow.length) { box.innerHTML = '<div class="card"><p style="margin:0;">No items in this promotion yet.</p></div>'; return; }
    box.innerHTML = `
      <div class="card" style="padding:0;">
        <div class="pr-head">
          <div><b>Stock by branch</b> <span class="muted-note">· ${rowsNow.length} item${rowsNow.length === 1 ? '' : 's'} · <span id="pbStatus"></span></span><br>
            <span class="muted-note">Live from the system: the quantity in stock now in each branch. Red = 0 or less · — = not in that branch's item list · ? = the system did not answer for that branch (Refresh tries again). Click a column title to sort.</span></div>
          <button type="button" class="btn secondary small ibtn" id="pbRefresh">Refresh</button>
          <button type="button" class="btn secondary small ibtn" id="pbExport">${ICONS.excel}Export to Excel</button>
        </div>
        <div class="pb-tools">
          <input type="search" id="pbSearch" placeholder="Search code, description or supplier…" value="${esc(S.q)}">
          <label class="pb-only"><input type="checkbox" id="pbOnlyOut" ${S.onlyOut ? 'checked' : ''}> Out of stock in a branch</label>
        </div>
        <div class="items-scroll" style="margin:0;border:0;" id="pbTable"></div>
      </div>`;
    box.querySelector('#pbSearch').oninput = e => { S.q = e.target.value; paint(); };
    box.querySelector('#pbOnlyOut').onchange = e => { S.onlyOut = e.target.checked; paint(); };
    box.querySelector('#pbRefresh').onclick = () => { rowsNow.forEach(r => cache.delete(key(r.code))); load(); };
    box.querySelector('#pbExport').onclick = exportXlsx;
    box.querySelector('#pbTable').onclick = e => { const th = e.target.closest('[data-sort]'); if (!th) return; const k = th.dataset.sort; S.dir = S.sort === k ? -S.dir : (k === 'code' || k === 'description' || k === 'supplier' ? 1 : -1); S.sort = k; paint(); };
    paint();
    load();
  }

  // the items not read in the last 10 minutes, in the table's order: small batches (4 items), 3 at a time, and each row
  // shows as soon as its batch answers (owner, 2026-12-12: "faster, display them one by one")
  async function load() {
    const run = ++S.run;
    const todo = [...new Set(rowsNow.filter(r => !stockOf(r)).map(r => String(r.code).trim()))];
    let done = 0, failed = 0, next = 0;
    const status = () => { const el = box && box.querySelector('#pbStatus'); if (el) el.textContent = todo.length && done < todo.length ? `reading ${done} of ${todo.length}…` : failed ? `${failed} could not be read — Refresh to try again` : 'up to date'; };
    status();
    // the server says it reads branch by branch (multi 'none'): one call at a time, so the dashboard is not overloaded
    const worker = async i => { while (next < todo.length && (i === 0 || !S.slow)) {
      if (run !== S.run || !box || !box.isConnected) return;   // a newer load, or the tab was left
      const part = todo.slice(next, next + CHUNK); next += CHUNK;
      try {
        const { data, error } = await sb.functions.invoke('lv-dashboard', { body: { action: 'branch_stock', codes: part } });
        if (error || !data || !data.stock) throw error || new Error('no answer');
        S.slow = data.multi === 'none';
        const now = Date.now();
        part.forEach(c => {
          const s = data.stock[c];
          if (!s) { failed++; return; }
          const clean = {}, bad = (data.failed && data.failed[c]) || [];
          BRANCHES.forEach(b => { clean[b] = bad.includes(b) ? undefined : qty(s[b]); });   // undefined = could not be read
          if (bad.length) failed++;
          // a read that failed is kept 1 minute only, so the next pass (or Refresh) tries it again
          cache.set(key(c), { at: bad.length ? now - TTL + 60e3 : now, stock: clean });
        });
      } catch (e) { console.warn('branch stock', e); failed += part.length; }
      done += part.length;
      if (run === S.run) { status(); paint(); }
    } };
    await Promise.all(Array.from({ length: PARALLEL }, (_, i) => worker(i)));
    if (run === S.run) status();
  }

  function visible() {
    const q = S.q.trim().toLowerCase();
    let list = rowsNow.map((r, i) => ({ r, i, s: stockOf(r) }));
    if (q) list = list.filter(x => [x.r.code, x.r.description, x.r.supplier].some(v => String(v || '').toLowerCase().includes(q)));
    if (S.onlyOut) list = list.filter(x => outSomewhere(x.s));
    if (S.sort) {
      const val = x => S.sort === 'total' ? totalOf(x.s) : BRANCHES.includes(S.sort) ? (x.s && typeof x.s[S.sort] === 'number' ? x.s[S.sort] : null) : String(x.r[S.sort] || '').toLowerCase();
      list.sort((a, b) => { const va = val(a), vb = val(b); if (va === null && vb === null) return a.i - b.i; if (va === null) return 1; if (vb === null) return -1; return (va < vb ? -1 : va > vb ? 1 : 0) * S.dir || a.i - b.i; });
    }
    return list;
  }
  function paint() {
    const el = box && box.querySelector('#pbTable'); if (!el) return;
    const list = visible();
    const arrow = k => S.sort === k ? (S.dir > 0 ? ' ▲' : ' ▼') : '';
    const th = (k, label, num) => `<th class="${num ? 'num ' : ''}pb-sort" data-sort="${esc(k)}">${esc(label)}${arrow(k)}</th>`;
    // waiting (no answer yet) · ? = the system did not answer for that branch · — = not in that branch's list
    const cell = (s, b) => !s ? '<td class="num"><span class="pb-wait"></span></td>'
      : s[b] === undefined ? '<td class="num pb-unk" title="The system did not answer for this branch — press Refresh to try again">?</td>'
      : s[b] === null ? '<td class="num muted-note" title="Not in this branch\'s item list">—</td>'
      : `<td class="num ${s[b] <= 0 ? 'pb-zero' : ''}">${fmt(s[b])}</td>`;
    // the totals of what is shown, per branch
    const sums = BRANCHES.map(b => list.reduce((t, x) => t + (x.s && typeof x.s[b] === 'number' ? x.s[b] : 0), 0));
    el.innerHTML = `<table class="items pb-table">
      <thead><tr><th>#</th>${th('code', 'Code')}${th('description', 'Description')}${th('supplier', 'Supplier')}${BRANCHES.map(b => th(b, SHORT[b], true)).join('')}${th('total', 'Total', true)}</tr></thead>
      <tbody>${list.map(({ r, i, s }) => `<tr>
        <td class="muted-note">${i + 1}</td><td class="mono">${esc(r.code || '')}</td><td>${esc(r.description || '')}</td><td>${esc(r.supplier || '')}</td>
        ${BRANCHES.map(b => cell(s, b)).join('')}
        ${s ? `<td class="num"><b>${fmt(totalOf(s))}</b></td>` : '<td class="num"><span class="pb-wait"></span></td>'}</tr>`).join('')
        || '<tr><td colspan="10" class="empty-note">No item matches.</td></tr>'}</tbody>
      ${list.length > 1 ? `<tfoot><tr class="pb-tot"><td colspan="4"><b>Total of the ${list.length} shown</b></td>${sums.map(v => `<td class="num"><b>${fmt(qty(v))}</b></td>`).join('')}<td class="num"><b>${fmt(qty(sums.reduce((t, v) => t + v, 0)))}</b></td></tr></tfoot>` : ''}
    </table>`;
  }

  function exportXlsx() {
    const promo = promoNow, list = visible();
    const aoa = [[`${promo.name || 'Promotion'} — stock by branch · ${new Date().toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}`], [],
      ['Code', 'Description', 'Supplier', ...BRANCHES, 'Total']];
    list.forEach(({ r, s }) => aoa.push([String(r.code || ''), r.description || '', r.supplier || '', ...BRANCHES.map(b => !s ? '' : s[b] === undefined ? '?' : s[b] === null ? '' : s[b]), s ? (totalOf(s) ?? '') : '']));
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    for (let i = 3; i < aoa.length; i++) { const ref = XLSX.utils.encode_cell({ r: i, c: 0 }); if (ws[ref]) { ws[ref].t = 's'; ws[ref].v = String(ws[ref].v); ws[ref].z = '@'; } }
    ws['!cols'] = [{ wch: 12 }, { wch: 40 }, { wch: 22 }, ...BRANCHES.map(() => ({ wch: 13 })), { wch: 10 }];
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Branches');
    XLSX.writeFile(wb, `${(promo.name || 'promotion').replace(/[^\w-]+/g, '-')}-branches.xlsx`);
    logActivity('promotions', 'branches_export', { type: 'promotion', id: promo.id }, `Exported the stock by branch of ${promo.name}`);
  }

  window.PromoBranches = { render };
})();
