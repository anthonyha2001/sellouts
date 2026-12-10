// relay — the app's road to the La Valeur Dashboard through this computer in Lebanon (owner, 2026-11-24).
// The dashboard's Cloudflare blocks the Supabase servers ("Attention Required! | Cloudflare") but lets this computer
// through. This program:
//   1. listens on 127.0.0.1:8787 and forwards ONLY /api/lavaleur/* to https://dashboard.lavaleursupermarche.com, and only for
//      a request carrying the secret key (header X-Relay-Key); nothing else is reachable;
//   2. opens a free Cloudflare quick tunnel to it (cloudflared; its https address changes at every start);
//   3. writes that address and a fresh key into public.app_relay (one row) with SUPABASE_DB_URL from .env, and checks itself
//      every 2 minutes (seen_at). The lv-dashboard function reads the row and goes through here while it is fresh
//      (15 minutes); otherwise it goes direct.
// Run:   node --env-file=.env scripts/relay.mjs        (started at Windows log-on by the "La Valeur relay" task)
// Log:   scripts/relay.log
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { appendFileSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Resolver } from 'node:dns';
import { get as httpsGet } from 'node:https';
import pg from 'pg';

const PORT = 8787, TARGET = 'https://dashboard.lavaleursupermarche.com', PREFIX = '/api/lavaleur/';
const CLOUDFLARED = process.env.CLOUDFLARED || 'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe';
const LOG = fileURLToPath(new URL('./relay.log', import.meta.url));
const KEY = randomBytes(24).toString('hex');
const PASS = ['content-type', 'accept', 'authorization', 'user-agent', 'origin', 'referer', 'accept-language'];

function log(...a) {
  const line = new Date().toISOString() + ' ' + a.join(' ') + '\n';
  try { if (existsSync(LOG) && statSync(LOG).size > 5e6) writeFileSync(LOG, ''); appendFileSync(LOG, line); } catch { /* no log */ }
  process.stdout.write(line);
}
if (!process.env.SUPABASE_DB_URL) { log('SUPABASE_DB_URL missing: run with --env-file=.env'); process.exit(2); }
const db = new pg.Pool({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false }, max: 2 });

const keyOk = k => { const a = Buffer.from(String(k || '')), b = Buffer.from(KEY); return a.length === b.length && timingSafeEqual(a, b); };

/* ---------------- the forwarder ---------------- */
let served = 0, failed = 0;
const server = createServer(async (req, res) => {
  if (req.url === '/relay-health') { res.writeHead(keyOk(req.headers['x-relay-key']) ? 200 : 403).end('ok'); return; }
  if (!keyOk(req.headers['x-relay-key'])) { res.writeHead(403).end('forbidden'); return; }
  if (!req.url.startsWith(PREFIX) || !['GET', 'POST'].includes(req.method)) { res.writeHead(404).end('not here'); return; }
  const chunks = []; for await (const c of req) chunks.push(c);
  const headers = {}; PASS.forEach(h => { if (req.headers[h]) headers[h] = req.headers[h]; });
  try {
    const r = await fetch(TARGET + req.url, { method: req.method, headers, body: req.method === 'POST' ? Buffer.concat(chunks) : undefined, signal: AbortSignal.timeout(60000) });
    const body = Buffer.from(await r.arrayBuffer());
    res.writeHead(r.status, { 'content-type': r.headers.get('content-type') || 'application/octet-stream' }).end(body);
    served++;
    if (r.status >= 400) log('dashboard answered', r.status, req.method, req.url.slice(0, 80), r.status === 401 || r.url.includes('/auth/') ? body.toString('utf8').slice(0, 160) : '');
  } catch (e) { failed++; log('forward failed', req.method, req.url.slice(0, 80), e.message); res.writeHead(502).end('relay: ' + e.message); }
});
server.listen(PORT, '127.0.0.1', () => log('relay listening on 127.0.0.1:' + PORT));

/* ---------------- the row the function reads ---------------- */
async function ensureTable() {
  await db.query(`create table if not exists public.app_relay (id int primary key check (id = 1), url text, key text, seen_at timestamptz);
    alter table public.app_relay enable row level security;
    revoke all on public.app_relay from anon, authenticated;`);
}
async function publish(url) {
  await db.query(`insert into public.app_relay (id, url, key, seen_at) values (1, $1, $2, now())
    on conflict (id) do update set url = excluded.url, key = excluded.key, seen_at = now()`, [url, KEY]);
  log('published', url);
}

/* ---------------- the tunnel ---------------- */
// gen: each tunnel started gets a number; a timer or answer from an older one is ignored. live: the address is published
// (health checks only run then — checking a brand-new tunnel failed and restarted it in a loop, 2026-12-10).
let tunnel = null, url = '', bad = 0, gen = 0, live = false, waitTimer = null;
function startTunnel() {
  const g = ++gen; url = ''; bad = 0; live = false; clearTimeout(waitTimer);
  tunnel = spawn(CLOUDFLARED, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${PORT}`], { windowsHide: true });
  const scan = d => {
    if (g !== gen) return;
    const s = String(d);
    // the tunnel's own address (cloudflared also prints https://api.trycloudflare.com in its error messages: not ours)
    const m = /https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/.exec(s);
    if (m && !url) {
      url = m[0]; log('tunnel', url);
      // no "registered" within 90 s: start a new one
      waitTimer = setTimeout(() => { if (g === gen && !live && tunnel) { log('tunnel never registered: restarting'); tunnel.kill(); } }, 90000);
    }
    // Cloudflare confirms the tunnel is connected: publish (a few seconds for its name to spread)
    if (url && !live && /Registered tunnel connection/.test(s)) { live = true; setTimeout(() => { if (g === gen) publish(url).catch(e => log('publish failed', e.message)); }, 5000); }
  };
  tunnel.stdout.on('data', scan); tunnel.stderr.on('data', scan);
  const me = tunnel;
  me.on('exit', code => { if (tunnel !== me) return; log('tunnel stopped (' + code + '): starting again in 15 s'); tunnel = null; live = false; setTimeout(startTunnel, 15000); });
}
// The tunnel's name looked up through Cloudflare's public DNS, not Windows (which remembers "no such name" for a while).
const resolver = new Resolver(); resolver.setServers(['1.1.1.1', '8.8.8.8']);
const lookup = (host, opts, cb) => resolver.resolve4(host, (e, a) => e ? cb(e) : opts && opts.all ? cb(null, a.map(x => ({ address: x, family: 4 }))) : cb(null, a[0], 4));
const health = u => new Promise((ok, no) => {
  const q = httpsGet(u + '/relay-health', { headers: { 'x-relay-key': KEY }, lookup, timeout: 20000 }, r => { r.resume(); r.statusCode === 200 ? ok() : no(new Error('status ' + r.statusCode)); });
  q.on('timeout', () => q.destroy(new Error('timeout'))); q.on('error', no);
});
// through the tunnel and back, every 2 minutes once published: check in (seen_at); 3 failures in a row = a new tunnel
async function check() {
  const g = gen, u = url;
  if (!live || !u) return;
  try { await health(u); if (g !== gen) return; bad = 0; await db.query('update public.app_relay set seen_at = now() where id = 1 and url = $1', [u]); }
  catch (e) {
    if (g !== gen) return;
    bad++; log('tunnel check failed (' + bad + '):', e.message, e.code || '');
    if (bad >= 3 && tunnel) { log('restarting the tunnel'); tunnel.kill(); }
  }
}
setInterval(() => { check(); if (served || failed) { log(`forwarded ${served}, failed ${failed} in the last 2 min`); served = failed = 0; } }, 120000);

await ensureTable();
startTunnel();
