/* ============================================================
   Public cashier page (PLAN §8.5). No login, no database access:
   everything goes through the cashier-view edge function, which
   checks the PIN and returns only this cashier's data.
   With "Remember me on this phone" (owner, 2026-09-30) the name and
   PIN are kept in this browser, so the page opens straight on the
   person's schedule, until they press Log out. Without it the PIN is
   kept in memory only, and forgotten after 2 minutes without activity.
   ============================================================ */
(function () {
  const FN_URL = 'https://sezjqcbkiydckhirycjb.supabase.co/functions/v1/cashier-view';
  const PUBLISHABLE_KEY = 'sb_publishable_LRI-MmDPYE_IjrHG-LZ7Xg_mQovg24F';
  const IDLE_MS = 2 * 60 * 1000;
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  window.escapeHtml = window.escapeHtml || esc;   // the shared scanner (js/core/scanner.js) uses escapeHtml
  // Amounts in the app's cash currency (settings): LBP in whole pounds, USD with cents.
  let currency = 'LBP';
  const money = n => currency === 'USD'
    ? (n < 0 ? '-' : '') + '$' + Math.abs(Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : Math.round(Number(n) || 0).toLocaleString('en-US') + ' LBP';
  const monthLabel = ym => new Date(ym + '-01T00:00:00').toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  const SHIFTS = { am: ['AM', '07:30 – 14:30'], pm: ['PM', '14:30 – 22:00'], full: ['Full day', '07:30 – 22:00'] };
  const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const addDays = (s, n) => { const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + n); return d; };
  let session = null, idleTimer = null;
  // Notifications on this phone (migration 023): the push-alerts function sends them, cashier-view registers the phone.
  const VAPID_PUBLIC_KEY = 'BMG7Z2phSxCqVWAVaXv0Al16YLNNwbBXMZYfrkFc7FmYkcM9FTxqIzhxTcDpnM7BO-_qDILf0m-7pys_XnAbd4o';
  const PUSH_KEY = 'lv:cashierPush';   // which cashier this phone gets notifications for
  const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const pushFor = () => { try { return localStorage.getItem(PUSH_KEY); } catch (e) { return null; } };
  const setPushFor = v => { try { v ? localStorage.setItem(PUSH_KEY, v) : localStorage.removeItem(PUSH_KEY); } catch (e) { /* ignore */ } };
  const b64uBytes = str => Uint8Array.from(atob(str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4)), c => c.charCodeAt(0));
  // Icons (SVG, no emojis — owner, 2026-10-03).
  const icon = d => `<svg class="cp-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const IC = { bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>', check: '<path d="M20 6 9 17l-5-5"/>' };
  const SAVED = 'lv:cashierLogin';
  const saved = () => { try { const v = JSON.parse(localStorage.getItem(SAVED)); return v && v.cashier_id && v.pin ? v : null; } catch (e) { return null; } };
  const setSaved = v => { try { v ? localStorage.setItem(SAVED, JSON.stringify(v)) : localStorage.removeItem(SAVED); } catch (e) { /* storage blocked */ } };   // { cashier_id, pin, name, data }

  async function call(body) {
    // once unlocked with the biometric, every call carries the short-lived token (the PIN alone is refused by the server)
    if (session && session.token && body && body.token === undefined && body.cashier_id === session.cashier_id) body = { ...body, token: session.token };
    const res = await fetch(FN_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: PUBLISHABLE_KEY }, body: JSON.stringify(body) });
    let data = {};
    try { data = await res.json(); } catch (e) { /* not JSON */ }
    if (!res.ok) { const err = new Error(data.error || 'Something went wrong. Try again.'); Object.assign(err, data, { status: res.status }); throw err; }
    return data;
  }

  /* ---------------- biometric login (owner, 2026-10-25; migration 101) ----------------
     The cashier signs in with their PIN, then unlocks with their phone's Face ID / fingerprint / passcode (a WebAuthn
     passkey). Once set up, the PIN alone can't open the account — the server demands the biometric. Uses the browser's
     native WebAuthn (no library); the fingerprint/face never leaves the phone. */
  const webauthnOK = () => !!(window.PublicKeyCredential && navigator.credentials && navigator.credentials.create);
  const b64urlToBuf = s => { s = String(s).replace(/-/g, '+').replace(/_/g, '/'); const pad = s.length % 4 ? '='.repeat(4 - s.length % 4) : ''; const bin = atob(s + pad); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u.buffer; };
  const bufToB64url = b => { const u = new Uint8Array(b); let s = ''; for (const x of u) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
  const regJSON = c => ({ id: c.id, rawId: bufToB64url(c.rawId), type: c.type, clientExtensionResults: c.getClientExtensionResults ? c.getClientExtensionResults() : {}, authenticatorAttachment: c.authenticatorAttachment || undefined, response: { clientDataJSON: bufToB64url(c.response.clientDataJSON), attestationObject: bufToB64url(c.response.attestationObject), transports: c.response.getTransports ? c.response.getTransports() : [] } });
  const authJSON = c => ({ id: c.id, rawId: bufToB64url(c.rawId), type: c.type, clientExtensionResults: c.getClientExtensionResults ? c.getClientExtensionResults() : {}, authenticatorAttachment: c.authenticatorAttachment || undefined, response: { clientDataJSON: bufToB64url(c.response.clientDataJSON), authenticatorData: bufToB64url(c.response.authenticatorData), signature: bufToB64url(c.response.signature), userHandle: c.response.userHandle ? bufToB64url(c.response.userHandle) : undefined } });

  async function biometricUnlock(cashier_id, pin) {
    const { options } = await call({ action: 'auth_begin', cashier_id, pin });
    const pub = { ...options, challenge: b64urlToBuf(options.challenge), allowCredentials: (options.allowCredentials || []).map(c => ({ ...c, id: b64urlToBuf(c.id) })) };
    const cred = await navigator.credentials.get({ publicKey: pub });
    if (!cred) throw new Error('No fingerprint / Face ID.');
    const r = await call({ action: 'auth_finish', cashier_id, pin, response: authJSON(cred) });
    return r.token;
  }
  async function enrollBiometric(cashier_id, pin) {
    const begin = { action: 'passkey_register_begin', cashier_id };
    if (session && session.token) begin.token = session.token; else begin.pin = pin;
    const { options } = await call(begin);
    const pub = { ...options, challenge: b64urlToBuf(options.challenge), user: { ...options.user, id: b64urlToBuf(options.user.id) }, excludeCredentials: (options.excludeCredentials || []).map(c => ({ ...c, id: b64urlToBuf(c.id) })) };
    const cred = await navigator.credentials.create({ publicKey: pub });
    if (!cred) throw new Error('Setup cancelled.');
    const fin = { action: 'passkey_register_finish', cashier_id, response: regJSON(cred), label: (navigator.platform || 'phone').slice(0, 40) };
    if (session && session.token) fin.token = session.token; else fin.pin = pin;
    const r = await call(fin);
    if (r.token && session) session.token = r.token;
  }
  // PIN sign-in, then the biometric gate; `offerEnroll` invites a not-yet-protected cashier to set it up.
  async function openSession(cashier_id, pin, offerEnroll) {
    session = { cashier_id, pin };
    const r = await call({ action: 'login', cashier_id, pin });
    if (r.need_biometric) session.token = await biometricUnlock(cashier_id, pin);
    else if (r.token) session.token = r.token;
    await load();
    if (offerEnroll && !r.need_biometric && r.enroll && webauthnOK()) {
      try { if (confirm('Protect your account: set up Face ID / fingerprint on this phone, so no one can open it with your PIN alone?')) await enrollBiometric(cashier_id, pin); }
      catch (e) { /* they can set it up later */ }
    }
  }

  /* ---------------- confirm a cash count on the cashier's phone (migration 102) ----------------
     Reached by push or by scanning the QR shown on the counting device (#sign=<id>). The cashier reviews what was
     counted ONCE (blanked when the app loses focus, with their name/time watermarked), then confirms with Face ID
     (PIN as a fallback for a not-yet-protected cashier). */
  let pendingSignRoute = (location.hash.match(/^#sign=([0-9a-f-]{36})$/i) || [])[1] || null;
  const sgDate = d => { try { return new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); } catch (e) { return d; } };
  const sgNum = n => Number(n || 0).toLocaleString('en-US');
  // a fresh biometric (enrol on this phone the first time), returns a token
  async function bioToken() {
    try { return await biometricUnlock(session.cashier_id, session.pin); }
    catch (e) { if (e && e.no_passkey) { await enrollBiometric(session.cashier_id, session.pin); return await biometricUnlock(session.cashier_id, session.pin); } throw e; }
  }
  async function checkPending() {
    if (!session) return;
    try { const r = await call({ action: 'count_pending', cashier_id: session.cashier_id, pin: session.pin }); renderPendingBanner(r.counts || []); }
    catch (e) { /* ignore */ }
  }
  let knownPending = new Set();
  function renderPendingBanner(counts) {
    let b = $('cpSignBanner');
    if (!counts.length) { if (b) b.remove(); knownPending = new Set(); return; }
    // a count that wasn't there a moment ago = instant alert (vibrate), even with the app open
    const ids = new Set(counts.map(c => c.id));
    const isNew = counts.some(c => !knownPending.has(c.id));
    knownPending = ids;
    if (!b) { b = document.createElement('div'); b.id = 'cpSignBanner'; b.className = 'cp-signbanner'; const v = $('cpView'); if (v && v.parentNode) v.parentNode.insertBefore(b, v); else document.body.appendChild(b); }
    b.innerHTML = `<b>You have ${counts.length} cash count${counts.length > 1 ? 's' : ''} to confirm</b>`
      + counts.map(c => `<button type="button" data-cc="${esc(c.id)}">${esc(sgDate(c.count_date))} · POS ${esc(c.pos)} · ${esc(String(c.shift).toUpperCase())}</button>`).join('');
    b.querySelectorAll('[data-cc]').forEach(x => x.onclick = () => openConfirm(x.dataset.cc));
    if (isNew) { try { navigator.vibrate && navigator.vibrate([120, 60, 120]); } catch (e) { /* no vibrate */ } b.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
  }
  // Instant even when the app stays open: poll for new confirmation requests (and when the app comes back to the front).
  let pendTimer = null;
  function startPending() { stopPending(); if (session) pendTimer = setInterval(() => { if (document.visibilityState === 'visible' && !$('ccOv')) checkPending(); }, 12000); }
  function stopPending() { if (pendTimer) { clearInterval(pendTimer); pendTimer = null; } }
  async function openConfirm(id) {
    if (!session) return;
    let data;
    try { data = await call({ action: 'count_view', cashier_id: session.cashier_id, pin: session.pin, count_id: id }); }
    catch (e) { alert(e.need_biometric ? 'Unlock your account with Face ID first.' : (e.message || 'Could not open the count.')); return; }
    if (data.signed) { alert('This count is already confirmed.'); checkPending(); return; }
    showConfirm(id, data.count);
  }
  function ccStyles() {
    if ($('ccOvStyle')) return;
    const s = document.createElement('style'); s.id = 'ccOvStyle';
    s.textContent = `.cc-ov{position:fixed;inset:0;background:rgba(15,23,42,.92);z-index:9999;display:flex;align-items:flex-start;justify-content:center;overflow:auto;padding:18px;}
      .cc-ovcard{background:#fff;color:#14223b;border-radius:16px;max-width:460px;width:100%;padding:20px;position:relative;overflow:hidden;}
      .cc-ovcard h2{margin:0 0 2px;font:700 20px/1.2 system-ui,sans-serif;} .cc-ovsub{margin:0 0 12px;color:#64748b;font-size:13px;}
      .cc-ovamt{position:relative;transition:filter .15s,opacity .15s;}
      .cc-ov.cc-hide .cc-ovamt{filter:blur(22px);opacity:.15;}
      .cc-ovwm{position:absolute;inset:0;pointer-events:none;display:flex;align-items:center;justify-content:center;transform:rotate(-24deg);font:700 15px system-ui;color:rgba(20,34,59,.10);white-space:nowrap;letter-spacing:1px;}
      .cc-ovt{width:100%;border-collapse:collapse;margin:8px 0;font-size:14px;} .cc-ovt th{text-align:left;color:#64748b;font-weight:600;font-size:12px;} .cc-ovt td,.cc-ovt th{padding:4px 6px;border-bottom:1px solid #eef2f7;} .cc-ovt .num{text-align:right;font-variant-numeric:tabular-nums;}
      .cc-ovh{font:700 13px system-ui;margin:12px 0 2px;color:#334155;}
      .cc-ovact{display:flex;flex-direction:column;gap:8px;margin-top:16px;}
      .cc-ovbtn{padding:14px;border-radius:12px;border:1px solid #cbd5e1;background:#f8fafc;font:600 16px system-ui;cursor:pointer;}
      .cc-ovbtn.primary{background:#1943AF;border-color:#1943AF;color:#fff;}
      .cc-ovbtn:disabled{opacity:.5;}
      .cc-ovx{background:none;border:0;color:#64748b;padding:8px;font-size:14px;cursor:pointer;}
      .cc-overr{color:#b4232a;font-size:13px;margin:8px 0 0;min-height:16px;text-align:center;}
      .cp-signbanner{background:#fff7e6;border:1px solid #e9c46a;border-radius:12px;padding:12px;margin:0 0 12px;display:flex;flex-direction:column;gap:8px;}
      .cp-signbanner button{padding:12px;border-radius:10px;border:1px solid #1943AF;background:#1943AF;color:#fff;font:600 15px system-ui;cursor:pointer;}`;
    document.head.appendChild(s);
  }
  function showConfirm(id, c) {
    ccStyles();
    const wm = `${session.name || ''} · ${new Date().toLocaleString('en-GB')}`;
    const lbp = Object.entries(c.lbp || {}).filter(([, n]) => +n > 0).sort((a, b) => +b[0] - +a[0]);
    const usd = Object.entries(c.usd || {}).filter(([, n]) => +n > 0).sort((a, b) => +b[0] - +a[0]);
    const cards = (c.card_items || []), exps = (c.expense_items || []);
    const tbl = (rows, unit) => rows.length ? `<table class="cc-ovt"><thead><tr><th>Note</th><th class="num">How many</th><th class="num">Amount</th></tr></thead><tbody>${rows.map(([d, n]) => `<tr><td>${sgNum(d)} ${unit}</td><td class="num">${n}</td><td class="num">${sgNum(d * n)}</td></tr>`).join('')}</tbody></table>` : '';
    const list = (arr, label) => arr && arr.length ? `<div class="cc-ovh">${label}</div><table class="cc-ovt"><tbody>${arr.map(x => `<tr><td>${esc(x.label || x.type || x.note || '')}</td><td class="num">${sgNum(x.amount)} ${esc(x.currency === 'usd' ? 'USD' : 'LBP')}</td></tr>`).join('')}</tbody></table>` : '';
    const o = document.createElement('div'); o.className = 'cc-ov'; o.id = 'ccOv';
    o.innerHTML = `<div class="cc-ovcard"><h2>Confirm your cash count</h2>
      <p class="cc-ovsub">POS ${esc(c.pos)} · ${esc(String(c.shift).toUpperCase())} · ${esc(sgDate(c.count_date))}</p>
      <div class="cc-ovamt">
        ${lbp.length ? '<div class="cc-ovh">Cash LBP</div>' + tbl(lbp, 'LBP') : ''}
        ${usd.length ? '<div class="cc-ovh">Cash USD</div>' + tbl(usd, 'USD') : ''}
        ${list(cards, 'Cards / slips')}${list(exps, 'Expenses')}
        ${!lbp.length && !usd.length && !cards.length && !exps.length ? '<p class="cc-ovsub">No cash or slips recorded.</p>' : ''}
        <div class="cc-ovwm">${esc(wm)}</div>
      </div>
      <div class="cc-ovact">
        <button type="button" class="cc-ovbtn primary" id="ccOvBio">I counted this — confirm</button>
        <button type="button" class="cc-ovbtn" id="ccOvPin">Confirm with my PIN</button>
        <button type="button" class="cc-ovx" id="ccOvCancel">Cancel</button>
      </div>
      <p class="cc-overr" id="ccOvErr"></p></div>`;
    document.body.appendChild(o);
    const vis = () => o.classList.toggle('cc-hide', document.visibilityState === 'hidden');
    const blur = () => o.classList.add('cc-hide'), focus = () => o.classList.remove('cc-hide');
    document.addEventListener('visibilitychange', vis); window.addEventListener('blur', blur); window.addEventListener('focus', focus);
    const close = () => { o.remove(); document.removeEventListener('visibilitychange', vis); window.removeEventListener('blur', blur); window.removeEventListener('focus', focus); };
    const err = m => { const e = $('ccOvErr'); if (e) e.textContent = m || ''; };
    $('ccOvCancel').onclick = close;
    $('ccOvBio').onclick = async () => {
      err(''); $('ccOvBio').disabled = true;
      try { const token = await bioToken(); await call({ action: 'count_confirm', cashier_id: session.cashier_id, pin: session.pin, count_id: id, token }); close(); alert('Confirmed. Thank you.'); checkPending(); }
      catch (e) { err(e && e.message ? e.message : 'Face ID did not work — try again or use your PIN.'); $('ccOvBio').disabled = false; }
    };
    $('ccOvPin').onclick = async () => {
      err('');
      try { await call({ action: 'count_confirm', cashier_id: session.cashier_id, pin: session.pin, count_id: id }); close(); alert('Confirmed. Thank you.'); checkPending(); }
      catch (e) { err(e && e.need_biometric ? 'Your account uses Face ID — tap “I counted this”.' : (e && e.message ? e.message : 'Could not confirm.')); }
    };
  }

  function forget() {
    session = null;
    stopPending(); $('cpSignBanner')?.remove(); knownPending = new Set();
    clearTimeout(idleTimer);
    $('cpPin').value = '';
    $('cpView').hidden = true;
    $('cpCountView').hidden = true;   // a count in progress stays on this phone (lv:ccDraft)
    $('cpLogin').hidden = false;
    $('cpPin').focus();
  }
  function touch() { clearTimeout(idleTimer); if (session && !saved()) idleTimer = setTimeout(forget, IDLE_MS); }
  ['click', 'keydown', 'touchstart'].forEach(ev => document.addEventListener(ev, touch, { passive: true }));

  // The person's shifts for this week and next (published weeks only).
  // "am:front|08:30-13:00": shift, station, and the exact times when someone arrives late / leaves early.
  // Several shifts in one day (migration 104): joined by ";" — parseCode reads the first one, segsOf all of them.
  const segsOf = code => String(code || '').split(';').filter(Boolean);
  const parseCode = code => {
    const [main, t] = (segsOf(code)[0] || '').split('|');
    const [shift, station] = main.split(':');
    const [start, end] = (t || '').split('-');
    return { shift: shift || '', station: station || '', times: start && end ? `${start} – ${end}` : '' };
  };
  // Stations: "front", "back", or for a full day "front/back" = AM at the front, PM at the back (owner, 2026-10-02).
  const ST = s => s === 'front' ? 'Front' : s === 'back' ? 'Back' : '';
  const halves = st => { const [a, b] = String(st || '').split('/'); return [a || '', b || a || '']; };
  const isSplit = st => { const [a, b] = halves(st); return !!a && a !== b; };
  const joinSt = (a, b) => a === b ? a : `${a}/${b}`;
  const stLabel = st => isSplit(st) ? `AM ${ST(halves(st)[0])} · PM ${ST(halves(st)[1])}` : ST(halves(st)[0]);
  const stationsOf = st => [...new Set(halves(st).filter(Boolean))];
  function renderSchedule(weeks) {
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Beirut' });
    const one = c => { const { shift, station, times } = parseCode(c); return SHIFTS[shift] ? `<b>${SHIFTS[shift][0]}${station ? ' · ' + stLabel(station) : ''}</b><small class="${times ? 'cp-custom' : ''}">${times || SHIFTS[shift][1]}</small>` : ''; };
    const cell = (code, date) => {
      const { shift } = parseCode(code);
      const iso = date.toLocaleDateString('en-CA'), day = date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
      // A day with several shifts: each one with its times, one under the other.
      const what = shift === 'off' ? '<b>Off</b>' : SHIFTS[shift] ? segsOf(code).map(one).filter(Boolean).join('<span class="cp-and"></span>') : '<span class="muted-note">—</span>';
      return `<li class="cp-day cp-${shift || 'none'}${iso === today ? ' today' : ''}${iso < today ? ' past' : ''}"><span>${DAYS[(date.getDay() + 6) % 7]}<small>${day}</small></span><div>${what}</div></li>`;
    };
    $('cpSchedule').innerHTML = '<h3 class="cp-sec">My schedule</h3>' + (weeks && weeks.length
      ? weeks.map((w, i) => `<div class="card cp-week"><p class="cp-week-t">${w.week_start <= today ? 'This week' : 'Next week'} · from ${addDays(w.week_start, 0).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</p>
          <ul>${DAYS.map((_, d) => cell(w.days[d], addDays(w.week_start, d))).join('')}</ul></div>`).join('')
      : '<div class="card"><p class="empty-note" style="margin:0;">No schedule published yet.</p></div>');
  }

  // Supervisors: the whole team's published week as a calendar (owner, 2026-10-01):
  // week tabs, a strip of 7 days, and who works that day — AM, PM, Full day, Off.
  const team = { weeks: [], w: 0, d: null };
  function renderTeam(weeks) {
    const box = $('cpTeam');
    if (weeks !== undefined) {
      team.weeks = weeks || [];
      if (team.w >= team.weeks.length) team.w = 0;
    }
    if (!team.weeks.length) { box.innerHTML = ''; return; }
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Beirut' });
    const w = team.weeks[team.w];
    const dates = DAYS.map((_, i) => addDays(w.week_start, i));
    const isoOf = d => d.toLocaleDateString('en-CA');
    if (team.d === null || team.d > 6) { const t = dates.findIndex(d => isoOf(d) === today); team.d = t >= 0 ? t : 0; }
    const day = team.d;
    const groups = { am: [], pm: [], full: [], off: [] };
    // Someone with several shifts that day shows under each of them, with that shift's times.
    w.people.forEach(p => {
      const xs = segsOf(p.days[day]).map(parseCode);
      xs.forEach(x => { if (SHIFTS[x.shift]) groups[x.shift].push({ ...p, ...x }); });
      if (xs[0]?.shift === 'off') groups.off.push(p);
    });
    const sortSup = list => list.sort((x, y) => (y.position === 'supervisor') - (x.position === 'supervisor'));
    const person = p => `<li><span class="cp-cal-name">${esc(p.name)}${p.position === 'supervisor' ? '<em>Supervisor</em>' : ''}</span>
        ${p.times ? `<span class="cp-custom">${p.times}</span>` : ''}
        ${p.station ? (isSplit(p.station) ? halves(p.station).map((s, k) => `<span class="cp-st cp-st-${s}">${k ? 'PM' : 'AM'} ${ST(s)}</span>`).join('') : `<span class="cp-st cp-st-${p.station}">${ST(p.station)}</span>`) : ''}</li>`;
    const section = (key, title, time) => groups[key].length ? `<div class="cp-cal-sec cp-cal-${key}">
        <div class="cp-cal-head"><b>${title}</b><span>${time}</span><i>${groups[key].length}</i></div>
        <ul>${sortSup(groups[key]).map(person).join('')}</ul></div>` : '';
    const dLabel = dates[day].toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
    box.innerHTML = `<h3 class="cp-sec">Full schedule</h3>
      <div class="card cp-cal">
        ${team.weeks.length > 1 ? `<div class="cp-cal-weeks">${team.weeks.map((x, i) => `<button type="button" data-tw="${i}" class="${i === team.w ? 'on' : ''}">${x.week_start <= today ? 'This week' : 'Next week'}</button>`).join('')}</div>` : ''}
        <div class="cp-cal-strip">${dates.map((d, i) => `<button type="button" data-td="${i}" class="${i === day ? 'on' : ''}${isoOf(d) === today ? ' today' : ''}"><span>${DAYS[i]}</span><b>${d.getDate()}</b></button>`).join('')}</div>
        <p class="cp-cal-date">${dLabel}</p>
        ${section('am', 'AM', '07:30 – 14:30')}${section('full', 'Full day', '07:30 – 22:00')}${section('pm', 'PM', '14:30 – 22:00')}
        ${groups.off.length ? `<p class="cp-cal-off"><b>Off:</b> ${groups.off.map(p => esc(p.name)).join(', ')}</p>` : ''}
        ${!groups.am.length && !groups.pm.length && !groups.full.length ? '<p class="empty-note" style="margin:6px 0;">Nobody is scheduled this day.</p>' : ''}
      </div>`;
  }
  // ---- Supervisors: the shared draft (cashier-view draft_*; migration 024). All supervisors edit the
  // same unpublished week, one cell at a time; "Send to HR", and HR publishes it in the app.
  const draft = { on: false, weeks: [], week: null, staff: [], canCopy: false, w: null, d: 0, busy: false, mode: 'day', p: null };
  const WEEK_NAMES = ['This week', 'Next week', 'In 2 weeks', 'In 3 weeks'];
  // HR sets the supervisors' shifts (migration 105) — unless HR lifted that lock (migration 110: draft.supOpen)
  const isSupRow = p => p.position === 'supervisor' && !draft.supOpen;
  const STATUS = { none: 'Not started', draft: 'Draft', sent: 'Sent to HR', published: 'Published' };
  async function loadDraft(week) {
    if (!session) return;
    try {
      const ask = w => call({ action: 'draft_get', cashier_id: session.cashier_id, pin: session.pin, week_start: w });
      let r = await ask(week || draft.w || undefined);
      if (!week && !draft.w) {     // first time: open the first week that is not published yet
        const first = r.weeks.find(x => x.status !== 'published') || r.weeks[0];
        draft.w = first.week_start;
        if (first.week_start !== r.weeks[0].week_start) r = await ask(draft.w);
      }
      draft.on = true; draft.weeks = r.weeks; draft.week = r.week; draft.staff = r.staff; draft.canCopy = r.can_copy; draft.requests = r.requests || []; draft.supOpen = !!r.sup_open;
      renderDraft();
    } catch (err) { draft.on = false; $('cpDraft').innerHTML = ''; }
  }
  // Same rules as the HR page: a shift keeps the station (or takes the usual one); Front / Back keep the shift and times.
  // A day with several shifts (set by HR): Front / Back go on all of them; another shift replaces the day.
  function applyTool(p, cur, tool) {
    const x = parseCode(cur);
    if (tool === 'front' || tool === 'back') return SHIFTS[x.shift] ? segsOf(cur).map(s => { const y = parseCode(s), t = s.split('|')[1];
      return SHIFTS[y.shift] ? `${y.shift}:${tool}${t ? '|' + t : ''}` : s; }).join(';') : cur;
    if (!SHIFTS[tool]) return tool;
    if (x.shift === tool) return cur;
    let st = x.station || p.default_station || '';
    if (isSplit(st) && tool !== 'full') st = halves(st)[tool === 'am' ? 0 : 1];
    return tool + (st ? ':' + st : '');
  }
  // A full day's AM or PM station (the other half keeps its own).
  function setHalf(p, cur, half, st) {
    const x = parseCode(cur); if (x.shift !== 'full') return cur;
    const times = (segsOf(cur)[0] || '').split('|')[1];
    const [a, b] = halves(x.station || p.default_station || st);
    return [`full:${half === 'am' ? joinSt(st, b) : joinSt(a, st)}${times ? '|' + times : ''}`, ...segsOf(cur).slice(1)].join(';');
  }
  // ---- My requests (migration 027): what I'd like for an upcoming week — sent here instead of WhatsApp.
  // Per day: Any / AM / PM / Full / Off, and a note. Can be changed until the week is published.
  const req = { weeks: [], w: null, edit: null };
  const REQ_NAMES = ['Next week', 'In 2 weeks', 'In 3 weeks'];
  const REQ_OPTS = [['', 'Any'], ['am', 'AM'], ['pm', 'PM'], ['full', 'Full'], ['off', 'Off']];
  async function loadReq(sent) {
    if (!session) return;
    try {
      const r = await call({ action: 'req_get', cashier_id: session.cashier_id, pin: session.pin });
      req.weeks = r.weeks;
      if (!req.w || !req.weeks.some(x => x.week_start === req.w)) req.w = (req.weeks.find(x => !x.published) || req.weeks[0]).week_start;
      if (sent) req.edit = null;      // keep unsent choices when the page just refreshes
      renderReq();
    } catch (e) { $('cpReq').innerHTML = ''; }
  }
  function renderReq() {
    const box = $('cpReq');
    if (!req.weeks.length) { box.innerHTML = ''; return; }
    const w = req.weeks.find(x => x.week_start === req.w);
    if (!req.edit || req.edit.w !== w.week_start) req.edit = { w: w.week_start, days: (w.days || ['', '', '', '', '', '', '']).slice(), note: w.note || '' };
    const tabs = `<div class="cp-dr-weeks cp-rq-weeks">${req.weeks.map((x, i) => `<button type="button" data-rw="${x.week_start}" class="${x.week_start === req.w ? 'on' : ''}"><b>${REQ_NAMES[i]}</b><span class="cp-dr-st ${x.published ? 'cp-dr-published' : x.updated_at ? 'cp-dr-sent' : ''}">${x.published ? 'Closed' : x.updated_at ? 'Sent' : 'Not sent'}</span></button>`).join('')}</div>`;
    let body;
    if (w.published) body = '<p class="muted-note cp-dr-note">This week is already published — see My schedule. Ask your supervisor for a change.</p>';
    else body = `<p class="muted-note cp-dr-note">From ${addDays(w.week_start, 0).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}. Tap what you would like each day; leave "Any" when it does not matter.</p>
      <ul class="cp-dr-list">${DAYS.map((d, i) => `<li data-rd="${i}"><div class="cp-dr-who"><b>${d}</b><em>${addDays(w.week_start, i).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</em></div>
        <div class="cp-dr-seg cp-rq-seg">${REQ_OPTS.map(([v, l]) => `<button type="button" data-rset="${v}" class="${req.edit.days[i] === v ? 'on' : ''} cp-dr-${v || 'none'}">${l}</button>`).join('')}</div></li>`).join('')}</ul>
      <label class="cp-rq-note-l" for="cpReqNote">Note <span class="muted-note">(optional)</span></label>
      <textarea id="cpReqNote" class="cp-rq-note" maxlength="300" placeholder="e.g. I have university on Tuesday morning">${esc(req.edit.note)}</textarea>
      <div class="cp-dr-send"><button type="button" class="btn" id="cpReqSend">${w.updated_at ? 'Update my requests' : 'Send my requests'}</button>
        <span class="muted-note">${w.updated_at ? 'Sent ' + new Date(w.updated_at).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) + ' — HR and the supervisors see it.' : 'HR and the supervisors see it when they make the schedule.'}</span></div>
      <p class="login-err" id="cpReqErr"></p>`;
    box.innerHTML = `<h3 class="cp-sec">My requests</h3><div class="card cp-dr">${tabs}${body}</div>`;
  }
  $('cpReq').addEventListener('input', e => { if (e.target.id === 'cpReqNote' && req.edit) req.edit.note = e.target.value; });
  $('cpReq').addEventListener('click', async e => {
    const t = e.target.closest('button'); if (!t) return;
    if (t.dataset.rw) { req.w = t.dataset.rw; req.edit = null; return renderReq(); }
    if (t.dataset.rset !== undefined) { req.edit.days[Number(t.closest('li').dataset.rd)] = t.dataset.rset; return renderReq(); }
    if (t.id === 'cpReqSend') {
      t.disabled = true;
      try {
        await call({ action: 'req_save', cashier_id: session.cashier_id, pin: session.pin, week_start: req.w, days: req.edit.days, note: req.edit.note });
        await loadReq(true);
        const p = $('cpReqErr'); if (p) { p.style.color = 'var(--pine)'; p.innerHTML = 'Sent ' + icon(IC.check); }
      } catch (x) { t.disabled = false; const p = $('cpReqErr'); if (p) p.textContent = x.message; }
    }
  });

  // By person: what the week already has, e.g. 2 AM · 1 PM · 1 Full · 2 Off · 3 Front · 1 Back (owner, 2026-10-01).
  function weekSummary(p, a) {
    const n = { am: 0, pm: 0, full: 0, off: 0, front: 0, back: 0, none: 0 };
    for (let d = 0; d < 7; d++) {
      const xs = segsOf((a[p.id] || [])[d]).map(parseCode), work = xs.filter(x => SHIFTS[x.shift]);
      if (work.length) { work.forEach(x => n[x.shift]++); new Set(work.flatMap(x => stationsOf(x.station || p.default_station))).forEach(st => { if (st in n) n[st]++; }); }
      else if (xs[0]?.shift === 'off') n.off++; else n.none++;
    }
    const chip = (k, l) => `<span class="cp-sum-chip cp-sum-${k} ${n[k] ? '' : 'zero'}"><b>${n[k]}</b> ${l}</span>`;
    return `<div class="cp-sum">${chip('am', 'AM')}${chip('pm', 'PM')}${chip('full', 'Full')}${chip('off', 'Off')}${chip('front', 'Front')}${chip('back', 'Back')}${n.none ? `<span class="cp-sum-left">${n.none} not set</span>` : ''}</div>`;
  }
  function renderDraft() {
    const box = $('cpDraft');
    if (!draft.on) { box.innerHTML = ''; return; }
    const info = draft.weeks.find(x => x.week_start === draft.w) || draft.weeks[0];
    const tabs = `<div class="cp-dr-weeks">${draft.weeks.map((x, i) => `<button type="button" data-dw="${x.week_start}" class="${x.week_start === draft.w ? 'on' : ''}"><b>${WEEK_NAMES[i]}</b><span class="cp-dr-st cp-dr-${x.status}">${STATUS[x.status]}</span></button>`).join('')}</div>`;
    let body = '';
    if (info.status === 'published') {
      body = '<p class="muted-note cp-dr-note">HR has published this week — staff can see it. To change it, ask HR to unpublish it.</p>';
    } else if (!draft.week) {
      body = `<p class="muted-note cp-dr-note">Nobody has started this week yet.</p>
        <div class="cp-dr-start">${draft.canCopy ? '<button type="button" class="btn small" data-dstart="copy">Start — copy the week before</button>' : ''}
        <button type="button" class="btn ${draft.canCopy ? 'ghost' : ''} small" data-dstart="empty">Start empty</button></div>`;
    } else {
      const wk = draft.week, a = wk.assignments || {};
      const dates = DAYS.map((_, i) => addDays(draft.w, i));
      const day = draft.d;
      const cnt = { am: 0, pm: 0, front: 0, back: 0 };
      // A day with several shifts counts the person once in the AM / PM and once per station.
      const workOf = (p, d) => segsOf((a[p.id] || [])[d]).map(parseCode).filter(x => SHIFTS[x.shift]);
      draft.staff.forEach(p => { const xs = workOf(p, day); if (!xs.length) return; if (xs.some(x => x.shift !== 'pm')) cnt.am++; if (xs.some(x => x.shift !== 'am')) cnt.pm++; new Set(xs.flatMap(x => stationsOf(x.station || p.default_station))).forEach(st => { if (st === 'front') cnt.front++; else if (st === 'back') cnt.back++; }); });
      // One line: a person on a day (By day: everyone on draft.d; By person: draft.p on each day).
      const line = (p, d, who) => {
        const code = (a[p.id] || [])[d] || '', x = parseCode(code), working = !!SHIFTS[x.shift];
        // The supervisors' shifts are set by HR only (owner, 2026-11-19; migration 105): shown, not editable.
        const ro = isSupRow(p) ? 'disabled' : '';
        const seg = [['', '—'], ['am', 'AM'], ['pm', 'PM'], ['full', 'Full'], ['off', 'Off']].map(([v, l]) => `<button type="button" data-dset="${v}" class="${x.shift === v ? 'on' : ''} cp-dr-${v || 'none'}" ${ro}>${l}</button>`).join('');
        const st = [['front', 'Front'], ['back', 'Back']].map(([v, l]) => `<button type="button" data-dset="${v}" class="${working && x.station === v ? 'on' : ''}" ${working && !ro ? '' : 'disabled'}>${l}</button>`).join('');
        // A full day: a station for the AM half and one for the PM half.
        const half = (h, k) => `<div class="cp-dr-seg cp-dr-stn cp-dr-half"><span>${h.toUpperCase()}</span>${[['front', 'Front'], ['back', 'Back']].map(([v, l]) => `<button type="button" data-dset="half:${h}:${v}" class="${halves(x.station || p.default_station)[k] === v ? 'on' : ''}" ${ro}>${l}</button>`).join('')}</div>`;
        const asked = ((draft.requests || []).find(q => q.cashier_id === p.id)?.days || [])[d];
        // The day's other shifts (HR sets them in the app): shown, kept by Front / Back, replaced by another shift.
        const more = segsOf(code).slice(1).map(parseCode).filter(y => SHIFTS[y.shift]).map(y => `<span class="cp-custom cp-more">+ ${SHIFTS[y.shift][0]}${y.station ? ' ' + stLabel(y.station) : ''} ${y.times || SHIFTS[y.shift][1]}</span>`).join('');
        return `<li data-pid="${p.id}" data-day="${d}" class="${ro ? 'cp-dr-ro' : ''}"><div class="cp-dr-who">${who}${ro ? '<span class="cp-hronly">set by HR</span>' : ''}${x.times ? `<span class="cp-custom">${x.times}</span>` : ''}${more}${asked ? `<span class="cp-ask ${asked === x.shift ? 'ok' : ''}">asked ${asked === 'full' ? 'Full' : asked === 'off' ? 'Off' : asked.toUpperCase()}</span>` : ''}</div>
          <div class="cp-dr-seg">${seg}</div>${x.shift === 'full' ? half('am', 0) + half('pm', 1) : `<div class="cp-dr-seg cp-dr-stn">${st}</div>`}</li>`;
      };
      const row = p => line(p, day, `<b>${esc(p.name)}</b>${p.position === 'supervisor' ? '<em>Supervisor</em>' : ''}`);
      const sups = draft.staff.filter(p => p.position === 'supervisor'), cash = draft.staff.filter(p => p.position !== 'supervisor');
      const everyone = [...sups, ...cash];
      if (!draft.p || !everyone.some(p => p.id === draft.p)) draft.p = everyone[0]?.id || null;
      const modes = `<div class="cp-dr-modes">${[['day', 'By day'], ['person', 'By person']].map(([v, l]) => `<button type="button" data-dmode="${v}" class="${draft.mode === v ? 'on' : ''}">${l}</button>`).join('')}</div>`;
      const note = `<p class="muted-note cp-dr-note">${info.status === 'sent' ? `Sent to HR by ${esc(info.submitted_by || '')} — you can still change it until HR publishes it.` : 'Draft — staff cannot see it yet.'}${draft.supOpen ? '' : ' The supervisors’ shifts are set by HR.'}${wk.last_editor ? ` Last change by ${esc(wk.last_editor)}.` : ''}</p>`;
      const send = `<div class="cp-dr-send"><button type="button" class="btn" id="cpDraftSend">${info.status === 'sent' ? 'Send to HR again' : 'Send to HR'}</button>
          <span class="muted-note">HR reviews it and publishes it to everyone.</span></div>`;
      if (draft.mode === 'person') {
        const p = everyone.find(x => x.id === draft.p);
        const i = everyone.indexOf(p);
        body = note + modes + (p ? `<div class="cp-dr-person">
            <button type="button" class="cp-dr-step" data-dp="${everyone[i - 1]?.id || ''}" ${i <= 0 ? 'disabled' : ''} aria-label="Previous person">‹</button>
            <select id="cpDraftPerson" aria-label="Person">${sups.length ? `<optgroup label="Supervisors">${sups.map(x => `<option value="${x.id}" ${x.id === p.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</optgroup>` : ''}${cash.length ? `<optgroup label="Cashiers">${cash.map(x => `<option value="${x.id}" ${x.id === p.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</optgroup>` : ''}</select>
            <button type="button" class="cp-dr-step" data-dp="${everyone[i + 1]?.id || ''}" ${i >= everyone.length - 1 ? 'disabled' : ''} aria-label="Next person">›</button></div>
          ${weekSummary(p, a)}
          ${(() => { const q = (draft.requests || []).find(r => r.cashier_id === p.id); return q?.note ? `<p class="cp-ask-note">“${esc(q.note)}”</p>` : ''; })()}
          <ul class="cp-dr-list">${dates.map((dt, d) => line(p, d, `<b>${DAYS[d]}</b><em>${dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</em>`)).join('')}</ul>` : '<p class="empty-note">No staff.</p>') + send;
      } else body = note + modes + `
        <div class="cp-cal-strip">${dates.map((d, i) => `<button type="button" data-dd="${i}" class="${i === day ? 'on' : ''}"><span>${DAYS[i]}</span><b>${d.getDate()}</b></button>`).join('')}</div>
        <p class="cp-dr-count"><b>${dates[day].toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</b></p>
        <p class="cp-dr-counts">${(() => {
          // Per group (owner, 2026-10-01): "Supervisors 1 AM · 1 PM | Cashiers 3 AM · 3 PM".
          const k = list => { const n = { am: 0, pm: 0 }; list.forEach(p => { const xs = workOf(p, day); if (!xs.length) return; if (xs.some(x => x.shift !== 'pm')) n.am++; if (xs.some(x => x.shift !== 'am')) n.pm++; }); return n; };
          const g = (label, list) => { if (!list.length) return ''; const n = k(list); return `<span><b>${label}</b> ${n.am} AM · ${n.pm} PM</span>`; };
          return g('Supervisors', sups) + g('Cashiers', cash) + `<span>Front ${cnt.front} · Back ${cnt.back}</span>`;
        })()}</p>
        ${sups.length ? `<p class="cp-dr-grp">Supervisors</p><ul class="cp-dr-list">${sups.map(row).join('')}</ul>` : ''}
        ${cash.length ? `<p class="cp-dr-grp">Cashiers</p><ul class="cp-dr-list">${cash.map(row).join('')}</ul>` : ''}` + send;
    }
    box.innerHTML = `<h3 class="cp-sec">Draft schedule <span class="muted-note">(supervisors)</span></h3><div class="card cp-dr">${tabs}${body}<p class="login-err" id="cpDraftErr"></p></div>`;
  }
  $('cpDraft').addEventListener('click', async e => {
    const t = e.target.closest('button'); if (!t || draft.busy) return;
    const err = m => { const p = $('cpDraftErr'); if (p) p.textContent = m || ''; };
    if (t.dataset.dw) { draft.w = t.dataset.dw; draft.d = 0; return loadDraft(draft.w); }
    if (t.dataset.dd) { draft.d = Number(t.dataset.dd); return renderDraft(); }
    if (t.dataset.dmode) { draft.mode = t.dataset.dmode; return renderDraft(); }
    if (t.dataset.dp !== undefined) { if (t.dataset.dp) { draft.p = t.dataset.dp; renderDraft(); } return; }
    if (t.dataset.dstart) {
      draft.busy = true;
      try { await call({ action: 'draft_create', cashier_id: session.cashier_id, pin: session.pin, week_start: draft.w, copy: t.dataset.dstart === 'copy' }); }
      catch (x) { err(x.message); } finally { draft.busy = false; }
      return loadDraft(draft.w);
    }
    if (t.id === 'cpDraftSend') {
      if (!confirm('Send this week to HR? They review it and publish it to everyone.')) return;
      draft.busy = true;
      try { await call({ action: 'draft_submit', cashier_id: session.cashier_id, pin: session.pin, week_start: draft.w }); }
      catch (x) { err(x.message); } finally { draft.busy = false; }
      return loadDraft(draft.w);
    }
    if (t.dataset.dset !== undefined) {
      const li = t.closest('li[data-pid]'), p = draft.staff.find(x => x.id === li.dataset.pid), d = Number(li.dataset.day);
      if (!p || isSupRow(p)) return err('Only HR can change the supervisors’ shifts.');
      const a = draft.week.assignments, days = (a[p.id] = a[p.id] || ['', '', '', '', '', '', '']);
      const before = days[d] || '', code = t.dataset.dset.startsWith('half:') ? setHalf(p, before, ...t.dataset.dset.split(':').slice(1)) : applyTool(p, before, t.dataset.dset);
      if (code === before) return;
      days[d] = code; renderDraft();          // right away; the server confirms
      try {
        const r = await call({ action: 'draft_set', cashier_id: session.cashier_id, pin: session.pin, week_start: draft.w, staff_id: p.id, day: d, code });
        if (Array.isArray(r.days)) a[p.id] = r.days;
      } catch (x) { days[d] = before; renderDraft(); err(x.message); }
    }
  });

  $('cpDraft').addEventListener('change', e => { if (e.target.id === 'cpDraftPerson') { draft.p = e.target.value; renderDraft(); } });

  $('cpTeam').addEventListener('click', e => {
    const b = e.target.closest('[data-tw], [data-td]'); if (!b) return;
    if (b.dataset.tw !== undefined) { team.w = Number(b.dataset.tw); team.d = null; }
    else team.d = Number(b.dataset.td);
    renderTeam();
  });

  function renderNotify() {
    const box = $('cpNotify');
    if (!session) { box.hidden = true; return; }
    box.hidden = false;
    if (!pushSupported()) {
      box.innerHTML = isIOS && !isStandalone()
        ? '<p class="muted-note">To get notifications on iPhone, install the app first (steps at the bottom), then open it from the home screen.</p>'
        : '';
      box.hidden = !box.innerHTML;
      return;
    }
    const on = pushFor() === session.cashier_id && Notification.permission === 'granted';
    box.innerHTML = Notification.permission === 'denied'
      ? '<p class="muted-note">Notifications are blocked for this page. Allow them in the phone settings to be told about your schedule and differences.</p>'
      : on
        ? `<span class="cp-notify-on">${icon(IC.bell)} Notifications on</span><span class="muted-note">You are told when your schedule is out and when a difference is entered.</span><button type="button" class="link-btn" id="cpPushOff">Turn off</button>`
        : `<button type="button" class="btn secondary small" id="cpPushOn">${icon(IC.bell)} Turn on notifications</button><span class="muted-note">Get told when your schedule is out and when a difference is entered.</span>`;
    $('cpPushOn')?.addEventListener('click', pushOn);
    $('cpPushOff')?.addEventListener('click', async () => { await pushOff(); renderNotify(); });
  }
  async function pushOn() {
    try {
      const perm = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
      if (perm !== 'granted') return renderNotify();
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uBytes(VAPID_PUBLIC_KEY) });
      const j = sub.toJSON();
      await call({ action: 'subscribe', cashier_id: session.cashier_id, pin: session.pin, endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth });
      setPushFor(session.cashier_id);
    } catch (err) {
      $('cpNotify').insertAdjacentHTML('beforeend', `<p class="login-err">Could not turn notifications on: ${esc(err.message || err)}</p>`);
      return;
    }
    renderNotify();
  }
  // Turned off, or Log out: this phone stops getting this person's notifications.
  async function pushOff() {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = reg && await reg.pushManager.getSubscription();
      if (sub) { await call({ action: 'unsubscribe', endpoint: sub.endpoint }).catch(() => {}); await sub.unsubscribe().catch(() => {}); }
    } catch (e) { /* ignore */ }
    setPushFor(null);
  }

  // ---- Cash count by a cashier supervisor (cashier-view count_*; migration 061), on the phone, BLIND:
  // the bills (how many of each), the card slips and the expenses one by one — never a total. The cashier signs
  // with their PIN on this phone (or later in the office). Once sent, the count is gone from the phone.
  // Until then it is kept on this phone only (lv:ccDraft:<supervisor>), so a closed page loses nothing.
  const CC_LBP = [100000, 50000, 20000, 10000, 5000, 1000], CC_USD = [100, 50, 20, 10, 5, 1];
  const CC_CARDS = [['visa_bankmed', 'Visa Bankmed'], ['master_bankmed', 'Master Bankmed'], ['areeba', 'Areeba'], ['ccm_master', 'CCM Master'],
    ['ccm_visa', 'CCM Visa'], ['on_account', 'On account'], ['amex', 'Amex'], ['voucher', 'Special voucher'], ['points', 'Points']];
  const CC_SHIFTS = { am: 'AM', pm: 'PM', full: 'Full day' };
  const cc = { init: null, d: null, type: 'visa_bankmed', cur: 'lbp', ecur: 'lbp', busy: false };
  const ccKey = () => 'lv:ccDraft:' + (session && session.cashier_id);
  const ccNew = () => ({ count_date: null, pos: null, shift: null, cashier_id: '', lbp: {}, usd: {}, card_items: [], expense_items: [] });
  const ccLoad = () => { try { return JSON.parse(localStorage.getItem(ccKey())) || null; } catch (e) { return null; } };
  const ccSave = () => { try { localStorage.setItem(ccKey(), JSON.stringify(cc.d)); } catch (e) { /* storage blocked */ } };
  const ccClear = () => { try { localStorage.removeItem(ccKey()); } catch (e) { /* ignore */ } };
  const ccNum = v => Math.round(Number(v) * 100) / 100;
  const ccFmt = v => Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 });
  // "150k" = 150,000 · "1.5m" = 1,500,000 · "40u" / "$40" = USD
  function ccParse(t) {
    const x = String(t || '').trim().toLowerCase().replace(/,/g, '');
    const m = x.match(/^(\$)?(\d+(?:\.\d+)?)\s*([km])?\s*(u|usd|\$)?$/); if (!m) return null;
    return { amount: Number(m[2]) * (m[3] === 'k' ? 1e3 : m[3] === 'm' ? 1e6 : 1), usd: !!(m[1] || m[4]) };
  }
  function renderCountEntry() {
    const box = $('cpCountEntry');
    if (!session || session.data.cashier.position !== 'supervisor') { box.innerHTML = ''; return; }
    const draftOn = !!ccLoad();
    box.innerHTML = `<button type="button" class="card cp-cc-entry" id="cpCcOpen">
      ${icon('<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 10v4M18 10v4"/>')}
      <span><b>Count a drawer</b><small>${draftOn ? 'A count is in progress on this phone' : 'Bills, card slips and expenses'}</small></span>
      ${icon('<path d="M9 6l6 6-6 6"/>')}</button>`;
    $('cpCcOpen').onclick = openCount;
  }
  async function openCount() {
    $('cpView').hidden = true; $('cpCountView').hidden = false; window.scrollTo(0, 0);
    $('cpCountView').innerHTML = '<p class="muted-note">Loading…</p>';
    try { cc.init = await call({ action: 'count_init', cashier_id: session.cashier_id, pin: session.pin }); }
    catch (err) { $('cpCountView').innerHTML = `<p class="login-err">${esc(err.message)}</p><button type="button" class="btn ghost" id="cpCcBack2">Back</button>`; $('cpCcBack2').onclick = closeCount; return; }
    cc.d = ccLoad() || ccNew();
    if (!cc.d.count_date || ![cc.init.today, ccYesterday()].includes(cc.d.count_date)) cc.d.count_date = cc.init.today;
    renderCount();
  }
  const ccYesterday = () => { const d = new Date(cc.init.today + 'T00:00:00'); d.setDate(d.getDate() - 1); return d.toLocaleDateString('en-CA'); };
  function closeCount() { $('cpCountView').hidden = true; $('cpView').hidden = false; renderCountEntry(); window.scrollTo(0, 0); }
  const ccTaken = (pos, shift) => (cc.init.taken || []).some(t => t.count_date === cc.d.count_date && t.pos === pos && (t.shift === shift || t.shift === 'full' || shift === 'full'));

  function renderCount() {
    const d = cc.d, init = cc.init, yest = ccYesterday();
    const bills = (list, key, cur) => list.map(b => `<div class="cp-cc-bill">
        <span class="cp-cc-den">${ccFmt(b)}<small>${cur}</small></span>
        <button type="button" class="cp-cc-step" data-step="${key}:${b}:-1" aria-label="One less">−</button>
        <input type="text" inputmode="numeric" pattern="[0-9]*" class="cp-cc-qty" data-bill="${key}:${b}" value="${d[key][b] || ''}" placeholder="0" aria-label="${ccFmt(b)} ${cur} bills">
        <button type="button" class="cp-cc-step" data-step="${key}:${b}:1" aria-label="One more">+</button></div>`).join('');
    const label = k => (CC_CARDS.find(c => c[0] === k) || [k, k])[1];
    $('cpCountView').innerHTML = `
      <div class="cp-cc-top"><button type="button" class="btn ghost small" id="cpCcBack">${icon('<path d="M15 18l-6-6 6-6"/>')} Back</button><h2>Cash count</h2></div>
      <p class="muted-note cp-cc-blind">Count only: the totals are not shown here. Once sent, the count goes to the accountant.</p>

      <div class="card cp-cc-sec">
        <h3>Which drawer</h3>
        <div class="cp-cc-seg" data-seg="count_date"><button type="button" data-v="${init.today}" class="${d.count_date === init.today ? 'on' : ''}">Today</button><button type="button" data-v="${yest}" class="${d.count_date === yest ? 'on' : ''}">Yesterday</button></div>
        <div class="cp-cc-seg" data-seg="shift">${Object.entries(CC_SHIFTS).map(([k, l]) => `<button type="button" data-v="${k}" class="${d.shift === k ? 'on' : ''}">${l}</button>`).join('')}</div>
        <div class="cp-cc-pos">${[1, 2, 3, 4, 5, 6, 7, 8].map(p => { const t = d.shift && ccTaken(p, d.shift);
          return `<button type="button" data-pos="${p}" class="${d.pos === p ? 'on' : ''} ${t ? 'taken' : ''}" ${t ? 'disabled' : ''}>POS ${p}${t ? '<small>counted</small>' : ''}</button>`; }).join('')}</div>
        <label class="cp-cc-lbl">Cashier<select id="cpCcCashier"><option value="">Choose…</option>${init.cashiers.map(c => `<option value="${esc(c.id)}" ${d.cashier_id === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
      </div>

      <div class="card cp-cc-sec"><h3>LBP bills <small>how many of each</small></h3>${bills(CC_LBP, 'lbp', 'LBP')}</div>
      <div class="card cp-cc-sec"><h3>USD bills <small>how many of each</small></h3>${bills(CC_USD, 'usd', 'USD')}</div>

      <div class="card cp-cc-sec">
        <h3>Card slips <small>one at a time</small></h3>
        <div class="cp-cc-chips">${CC_CARDS.map(([k, l]) => `<button type="button" data-ctype="${k}" class="${cc.type === k ? 'on' : ''}">${l}</button>`).join('')}</div>
        <div class="cp-cc-add">
          <input type="text" inputmode="decimal" id="cpCcSlip" placeholder="Amount (150k)" autocomplete="off" enterkeyhint="done">
          <div class="cp-cc-cur" data-curfor="cur"><button type="button" data-v="lbp" class="${cc.cur === 'lbp' ? 'on' : ''}">LBP</button><button type="button" data-v="usd" class="${cc.cur === 'usd' ? 'on' : ''}">USD</button></div>
          <button type="button" class="btn" id="cpCcSlipAdd">Add</button>
        </div>
        <ul class="cp-cc-items">${d.card_items.length ? d.card_items.map((i, idx) => `<li><span>${esc(label(i.type))}</span><b>${ccFmt(i.amount)} ${i.cur.toUpperCase()}</b><button type="button" data-rmslip="${idx}" aria-label="Remove">${icon('<path d="M6 6l12 12M18 6L6 18"/>')}</button></li>`).reverse().join('')
          : '<li class="cp-cc-none">No slip yet</li>'}</ul>
        ${d.card_items.length ? `<p class="muted-note cp-cc-n">${d.card_items.length} slip${d.card_items.length === 1 ? '' : 's'}</p>` : ''}
      </div>

      <div class="card cp-cc-sec">
        <h3>Expenses <small>paid from the drawer</small></h3>
        <div class="cp-cc-add cp-cc-add-exp">
          <input type="text" inputmode="decimal" id="cpCcExpAmt" placeholder="Amount" autocomplete="off">
          <div class="cp-cc-cur" data-curfor="ecur"><button type="button" data-v="lbp" class="${cc.ecur === 'lbp' ? 'on' : ''}">LBP</button><button type="button" data-v="usd" class="${cc.ecur === 'usd' ? 'on' : ''}">USD</button></div>
          <input type="text" id="cpCcExpNote" placeholder="What for (e.g. water)" maxlength="120" autocomplete="off" enterkeyhint="done">
          <button type="button" class="btn" id="cpCcExpAdd">Add</button>
        </div>
        <ul class="cp-cc-items">${d.expense_items.length ? d.expense_items.map((i, idx) => `<li><span>${esc(i.note || 'Expense')}</span><b>${ccFmt(i.amount)} ${i.cur.toUpperCase()}</b><button type="button" data-rmexp="${idx}" aria-label="Remove">${icon('<path d="M6 6l12 12M18 6L6 18"/>')}</button></li>`).reverse().join('')
          : '<li class="cp-cc-none">No expense</li>'}</ul>
      </div>

      <div class="cp-cc-actions">
        <button type="button" class="btn ghost" id="cpCcReset">Start over</button>
        <button type="button" class="btn" id="cpCcSend">Send the count</button>
      </div>
      <div class="cp-cc-sheet" id="cpCcSheet" hidden></div>`;
    wireCount();
  }

  function wireCount() {
    const v = $('cpCountView'), d = cc.d;
    $('cpCcBack').onclick = closeCount;
    v.querySelectorAll('[data-seg]').forEach(g => g.onclick = e => {
      const b = e.target.closest('[data-v]'); if (!b) return;
      d[g.dataset.seg] = b.dataset.v;
      if (d.pos && d.shift && ccTaken(d.pos, d.shift)) d.pos = null;
      ccSave(); renderCount();
    });
    v.querySelectorAll('[data-pos]').forEach(b => b.onclick = () => { d.pos = Number(b.dataset.pos); ccSave(); v.querySelectorAll('[data-pos]').forEach(x => x.classList.toggle('on', x === b)); });
    $('cpCcCashier').onchange = e => { d.cashier_id = e.target.value; ccSave(); };
    // bills: + / − and typing
    const setBill = (key, b, n) => { n = Math.max(0, Math.min(99999, Math.floor(Number(n) || 0))); if (n) d[key][b] = n; else delete d[key][b]; ccSave(); return n; };
    v.querySelectorAll('[data-step]').forEach(b => b.onclick = () => {
      const [key, den, k] = b.dataset.step.split(':'), inp = v.querySelector(`[data-bill="${key}:${den}"]`);
      const n = setBill(key, den, (d[key][den] || 0) + Number(k)); inp.value = n || '';
    });
    v.querySelectorAll('[data-bill]').forEach(inp => {
      inp.oninput = () => { const [key, den] = inp.dataset.bill.split(':'); inp.value = inp.value.replace(/\D/g, '').slice(0, 5); setBill(key, den, inp.value); };
      inp.onfocus = () => inp.select();
      inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); const all = [...v.querySelectorAll('[data-bill]')]; const nx = all[all.indexOf(inp) + 1]; (nx || $('cpCcSlip')).focus(); } };
    });
    // slips
    v.querySelectorAll('[data-ctype]').forEach(b => b.onclick = () => { cc.type = b.dataset.ctype; v.querySelectorAll('[data-ctype]').forEach(x => x.classList.toggle('on', x === b)); $('cpCcSlip').focus(); });
    v.querySelectorAll('[data-curfor]').forEach(g => g.onclick = e => { const b = e.target.closest('[data-v]'); if (!b) return; cc[g.dataset.curfor] = b.dataset.v; g.querySelectorAll('[data-v]').forEach(x => x.classList.toggle('on', x === b)); });
    const err = m => { const p = $('cpCcSheet'); showSheet(`<p class="login-err" style="margin:0 0 12px;">${esc(m)}</p><button type="button" class="btn" data-close>OK</button>`); };
    const addSlip = () => {
      const a = ccParse($('cpCcSlip').value); if (!a || !a.amount) return err('Type the slip amount, e.g. 150k or 40.');
      d.card_items.push({ type: cc.type, cur: a.usd ? 'usd' : cc.cur, amount: ccNum(a.amount) }); ccSave(); renderCount(); $('cpCcSlip').focus();
    };
    $('cpCcSlipAdd').onclick = addSlip;
    $('cpCcSlip').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); addSlip(); } };
    const addExp = () => {
      const a = ccParse($('cpCcExpAmt').value); if (!a || !a.amount) return err('Type the expense amount.');
      d.expense_items.push({ cur: a.usd ? 'usd' : cc.ecur, amount: ccNum(a.amount), note: $('cpCcExpNote').value.trim().slice(0, 120) }); ccSave(); renderCount();
    };
    $('cpCcExpAdd').onclick = addExp;
    $('cpCcExpNote').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); addExp(); } };
    v.querySelectorAll('[data-rmslip]').forEach(b => b.onclick = () => { d.card_items.splice(Number(b.dataset.rmslip), 1); ccSave(); renderCount(); });
    v.querySelectorAll('[data-rmexp]').forEach(b => b.onclick = () => { d.expense_items.splice(Number(b.dataset.rmexp), 1); ccSave(); renderCount(); });
    $('cpCcReset').onclick = () => showSheet(`<p style="margin:0 0 12px;">Clear this count and start over?</p><div class="cp-cc-row"><button type="button" class="btn ghost" data-close>Cancel</button><button type="button" class="btn danger" id="cpCcResetYes">Clear</button></div>`,
      () => { $('cpCcResetYes').onclick = () => { const keep = { count_date: d.count_date }; cc.d = Object.assign(ccNew(), keep); ccSave(); renderCount(); }; });
    $('cpCcSend').onclick = askSend;
  }
  function showSheet(html, after) {
    const s = $('cpCcSheet'); s.innerHTML = `<div class="cp-cc-sheet-in card">${html}</div>`; s.hidden = false;
    s.onclick = e => { if (e.target === s || e.target.closest('[data-close]')) s.hidden = true; };
    if (after) after();
  }
  function askSend() {
    const d = cc.d, who = cc.init.cashiers.find(c => c.id === d.cashier_id);
    const miss = !d.pos ? 'Choose the POS.' : !d.shift ? 'Choose the shift.' : !who ? 'Choose the cashier.' : null;
    if (miss) return showSheet(`<p class="login-err" style="margin:0 0 12px;">${miss}</p><button type="button" class="btn" data-close>OK</button>`);
    const nothing = !Object.keys(d.lbp).length && !Object.keys(d.usd).length && !d.card_items.length;
    showSheet(`<h3 style="margin:0 0 4px;">Send the count</h3>
      <p class="muted-note" style="margin:0 0 12px;">POS ${d.pos} · ${CC_SHIFTS[d.shift]} · ${esc(who.name)} · ${d.count_date === cc.init.today ? 'today' : 'yesterday'}${nothing ? '<br><b>Nothing is counted yet.</b>' : ''}</p>
      <label class="cp-cc-lbl">${esc(who.name)} signs: their PIN
        <input type="password" id="cpCcPin" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="off" placeholder="••••" class="cp-cc-pin"></label>
      <p class="login-err" id="cpCcErr" role="alert"></p>
      <button type="button" class="btn" id="cpCcSignSend">Sign and send</button>
      <button type="button" class="btn ghost" id="cpCcLater">Send, ${esc(who.name)} signs later</button>
      <button type="button" class="link-btn" data-close style="margin-top:6px;">Back to the count</button>`, () => {
      setTimeout(() => $('cpCcPin')?.focus(), 50);
      $('cpCcSignSend').onclick = () => { const p = $('cpCcPin').value.trim(); if (!/^\d{4}$/.test(p)) { $('cpCcErr').textContent = 'The cashier types their 4-digit PIN.'; return; } sendCount(p); };
      $('cpCcPin').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('cpCcSignSend').click(); } };
      $('cpCcLater').onclick = () => sendCount('');
    });
  }
  async function sendCount(cpin) {
    if (cc.busy) return; cc.busy = true;
    const btns = ['cpCcSignSend', 'cpCcLater'].map($).filter(Boolean); btns.forEach(b => { b.disabled = true; });
    try {
      const r = await call({ action: 'count_submit', cashier_id: session.cashier_id, pin: session.pin, count: cc.d, cashier_pin: cpin });
      ccClear(); cc.d = null;
      $('cpCountView').innerHTML = `<div class="card cp-cc-done">${icon(IC.check)}<h2>Count sent</h2>
        <p class="muted-note">${r.signed ? 'Signed by the cashier.' : 'The cashier signs it later in the office.'} It is with the accountant now.</p>
        <button type="button" class="btn" id="cpCcAnother">Count another drawer</button><button type="button" class="btn ghost" id="cpCcDone">Done</button></div>`;
      $('cpCcAnother').onclick = openCount; $('cpCcDone').onclick = closeCount;
    } catch (err) {
      if ($('cpCcErr')) $('cpCcErr').textContent = err.message; else alert(err.message);
      if (err.cashier_pin === 'wrong' && $('cpCcPin')) { $('cpCcPin').value = ''; $('cpCcPin').focus(); }
      if (err.status === 409) { try { cc.init = await call({ action: 'count_init', cashier_id: session.cashier_id, pin: session.pin }); } catch (e) { /* ignore */ } }
    } finally { cc.busy = false; btns.forEach(b => { b.disabled = false; }); }
  }

  function render() {
    const d = session.data, lv = d.levels;
    renderCountEntry();
    renderNotify();
    renderSchedule(d.schedule);
    loadReq();
    renderTeam(d.team);
    if (d.cashier.position === 'supervisor') loadDraft(); else { draft.on = false; $('cpDraft').innerHTML = ''; }
    currency = lv.currency || 'LBP';
    const level = a => Math.abs(a) >= lv.danger ? 'lv-danger' : Math.abs(a) >= lv.warning ? 'lv-warn' : '';
    $('cpWho').textContent = d.cashier.name;
    $('cpMonthLabel').textContent = monthLabel(d.month);
    $('cpMonths').innerHTML = d.months.map((m, i) => `<button type="button" data-m="${m}" class="${m === d.month ? 'active' : ''}">${i === 0 ? 'This month' : 'Last month'}</button>`).join('');
    const short = d.entries.filter(e => e.amount < 0).length;
    $('cpTotal').innerHTML = `<span>Total for ${esc(monthLabel(d.month))}</span><b class="${d.total < 0 ? 'neg' : ''}">${money(d.total)}</b>
      <small>${d.entries.length} day${d.entries.length === 1 ? '' : 's'} entered · ${short} short</small>`;
    // Newest day first, so the latest difference is on top (owner, 2026-09-30).
    $('cpList').innerHTML = d.entries.length ? [...d.entries].sort((a, b) => b.day.localeCompare(a.day)).map(e => `
      <tr class="${level(e.amount)}">
        <td>${esc(new Date(e.day + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }))}</td>
        <td class="num">${money(e.amount)}</td>
      </tr>${e.note ? `<tr class="cp-note"><td colspan="2">${esc(e.note)}</td></tr>` : ''}`).join('')
      : '<tr><td colspan="2" class="empty-note">Nothing entered for this month yet.</td></tr>';
    $('cpLogin').hidden = true;
    $('cpView').hidden = false;
    touch();
  }

  async function load(month) {
    const data = await call({ action: 'view', cashier_id: session.cashier_id, pin: session.pin, month, installed: isStandalone() });
    session.data = data;
    render();
  }

  $('cpLogin').addEventListener('submit', async e => {
    e.preventDefault();
    const cashier_id = $('cpName').value, pin = $('cpPin').value.trim();
    $('cpErr').textContent = '';
    if (!cashier_id) { $('cpErr').textContent = 'Choose your name.'; return; }
    if (!/^\d{4}$/.test(pin)) { $('cpErr').textContent = 'Type your 4-digit PIN.'; return; }
    $('cpGo').disabled = true;
    try {
      await openSession(cashier_id, pin, true);
      setSaved($('cpRemember').checked ? { cashier_id, pin } : null);
      touch();
      checkPending(); startPending();
      if (pendingSignRoute) { const id = pendingSignRoute; pendingSignRoute = null; openConfirm(id); }
    } catch (err) {
      session = null;
      $('cpPin').value = '';
      $('cpErr').textContent = err.name === 'NotAllowedError' || /not allowed|timed out|abort/i.test(err.message || '')
        ? 'Face ID / fingerprint is needed to open your account. Try again.'
        : err.status === 401 && err.attempts_left != null
        ? `Wrong PIN. ${err.attempts_left} tr${err.attempts_left === 1 ? 'y' : 'ies'} left before a 15-minute lock.`
        : err.status === 423 && err.locked_until
          ? `Too many wrong PINs. Try again after ${new Date(err.locked_until).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}.`
          : err.message;
      $('cpPin').focus();
    } finally {
      $('cpGo').disabled = false;
    }
  });
  $('cpMonths').addEventListener('click', async e => {
    const b = e.target.closest('button[data-m]');
    if (!b || !session || b.dataset.m === session.data.month) return;
    try { await load(b.dataset.m); } catch (err) { forget(); $('cpErr').textContent = err.message; }
  });
  // Change my PIN (migration 038): the current PIN again, then the new one twice.
  $('cpPinForm').addEventListener('submit', async e => {
    e.preventDefault();
    const old = $('cpPinOld').value.trim(), a = $('cpPinNew').value.trim(), b = $('cpPinNew2').value.trim();
    const err = m => { $('cpPinErr').textContent = m || ''; };
    err('');
    if (!/^\d{4}$/.test(old)) return err('Type your current PIN.');
    if (!/^\d{4}$/.test(a)) return err('The new PIN is 4 digits.');
    if (a !== b) return err('The two new PINs are not the same.');
    $('cpPinSave').disabled = true;
    try {
      await call({ action: 'change_pin', cashier_id: session.cashier_id, pin: old, new_pin: a });
      session.pin = a;
      const s = saved(); if (s && s.cashier_id === session.cashier_id) setSaved({ ...s, pin: a });
      ['cpPinOld', 'cpPinNew', 'cpPinNew2'].forEach(id => { $(id).value = ''; });
      $('cpPinBox').open = false;
      err('');
      alert('Your PIN is changed. Use the new one from now on.');
    } catch (x) {
      err(x.status === 401 && x.attempts_left != null ? `Wrong current PIN. ${x.attempts_left} tr${x.attempts_left === 1 ? 'y' : 'ies'} left before a 15-minute lock.`
        : x.status === 423 ? 'Too many wrong PINs. Try again later.' : x.message);
    } finally { $('cpPinSave').disabled = false; }
  });
  $('cpDone').addEventListener('click', async () => { if (pushFor()) await pushOff(); setSaved(null); forget(); });
  // Scan the QR shown on the counting device to open that count (the count also appears by itself in the banner).
  $('cpScan')?.addEventListener('click', () => {
    if (!window.Scanner) { alert('The scanner is not available on this device.'); return; }
    let stop = null;
    stop = Scanner.open({ title: 'Scan the count’s QR code', continuous: false, onCode: code => {
      setTimeout(() => stop && stop(), 0);
      const m = String(code || '').match(/sign=([0-9a-f-]{36})/i);
      if (m) openConfirm(m[1]); else alert('That QR is not a cash-count code.');
    } });
  });
  // Remembered: refresh when the page comes back to the screen (new week published, new entries).
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && session) { if (session.data && saved()) load(session.data.month).catch(() => {}); checkPending(); }
  });

  // Opens straight on the remembered person; a changed PIN or removed name goes back to the login.
  async function autoLogin(cashiers) {
    const s = saved();
    if (!s) return false;
    if (!cashiers.some(c => c.id === s.cashier_id)) { setSaved(null); return false; }
    try { await openSession(s.cashier_id, s.pin, false); checkPending(); startPending(); if (pendingSignRoute) { const id = pendingSignRoute; pendingSignRoute = null; openConfirm(id); } return true; }
    catch (err) {
      session = null;
      if (err.name === 'NotAllowedError' || /not allowed|timed out|abort/i.test(err.message || '')) { $('cpErr').textContent = 'Unlock with your Face ID / fingerprint to open your account.'; return false; }
      if ([401, 403, 404, 423].includes(err.status)) { setSaved(null); $('cpErr').textContent = 'Please log in again.'; }
      else $('cpErr').textContent = err.message;
      return false;
    }
  }

  (async function boot() {
    try {
      const { cashiers } = await call({ action: 'cashiers' });
      $('cpName').innerHTML = '<option value="">Choose…</option>' + cashiers.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
      $('cpBoot').hidden = true;
      if (await autoLogin(cashiers)) return;
      $('cpLogin').hidden = false;
      try { const last = localStorage.getItem('lv:cashierName'); if (last && cashiers.some(c => c.id === last)) $('cpName').value = last; } catch (e) { /* storage blocked */ }
    } catch (err) {
      $('cpBoot').textContent = 'This page is not available right now. Try again later.';
    }
  })();
  // Install as an app (owner, 2026-10-01): its own manifest (LV Cashier, opens on this page) and the
  // app's service worker (sw.js: installable, opens without a connection).
  (function install() {
    const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('sw.js').catch(() => {});
    if (standalone) return;
    let evt = null;
    const box = $('cpInstall');
    if (isIOS) { box.hidden = false; $('cpInstallBtn').hidden = true; $('cpInstallIos').hidden = false; }
    window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); evt = e; box.hidden = false; });
    window.addEventListener('appinstalled', () => { box.hidden = true; });
    $('cpInstallBtn').addEventListener('click', async () => {
      if (!evt) return;
      evt.prompt();
      const r = await evt.userChoice.catch(() => null);
      if (r && r.outcome === 'accepted') box.hidden = true;
      evt = null;
    });
  })();

  // Remember only which name was picked on this device (never the PIN).
  $('cpName').addEventListener('change', () => { try { localStorage.setItem('lv:cashierName', $('cpName').value); } catch (e) { /* ignore */ } });
})();
