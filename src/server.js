import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { crawl, normalise } from './crawl.js';
import { audit } from './rules.js';
import { landing, report, layout } from './report.js';
import { escape } from './html.js';

const DATA = process.env.DATA_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');
const PER_HOUR = Number(process.env.SCANS_PER_HOUR || 10),
  MAX_ACTIVE = 2;
const APP_JS = `document.querySelector('form.scan').addEventListener('submit',e=>{const b=e.target.querySelector('button');b.disabled=true;b.textContent='Checking… about a minute'});addEventListener('pageshow',()=>{const b=document.querySelector('form.scan button');b.disabled=false;b.textContent='Check my store'})`;

const HEADERS = {
  'content-security-policy':
    "default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
};
const send = (res, code, body, type = 'text/html; charset=utf-8', extra = {}) => {
  res.writeHead(code, { 'content-type': type, ...HEADERS, ...extra });
  res.end(body);
};

export function createServer({ scan = crawl, dataDir = DATA, log = console.log } = {}) {
  fs.mkdirSync(dataDir, { recursive: true });
  const hits = new Map();
  let active = 0;
  const limited = ip => {
    const now = Date.now(),
      xs = (hits.get(ip) ?? []).filter(t => now - t < 36e5);
    if (xs.length >= PER_HOUR) return true;
    xs.push(now);
    hits.set(ip, xs);
    if (hits.size > 5000) hits.clear();
    return false;
  };
  const load = id => {
    try {
      return JSON.parse(fs.readFileSync(path.join(dataDir, id + '.json'), 'utf8'));
    } catch {
      return null;
    }
  };
  const payUrl = id => {
    const p = process.env.PAYMENT_LINK;
    if (!p) return null;
    const u = new URL(p);
    u.searchParams.set('client_reference_id', id);
    return u.href;
  };

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (req.method === 'GET' && url.pathname === '/') return send(res, 200, landing());
      if (req.method === 'GET' && url.pathname === '/app.js') return send(res, 200, APP_JS, 'text/javascript');
      if (req.method === 'POST' && url.pathname === '/scan') {
        let body = '';
        for await (const c of req) {
          body += c;
          if (body.length > 5000) return send(res, 413, 'Too large', 'text/plain');
        }
        const form = new URLSearchParams(body),
          store = form.get('store') ?? '';
        const fail = (code, m) => send(res, code, landing(m, store));
        if (form.get('owner') !== 'yes') return fail(400, 'Please confirm you may scan this store.');
        try {
          normalise(store);
        } catch {
          return fail(400, 'That does not look like a store address. Try yourstore.com.');
        }
        if (active >= MAX_ACTIVE) return fail(503, 'Busy with other stores. Please try again in a minute.');
        if (limited(req.socket.remoteAddress))
          return fail(429, 'Too many checks from your connection. Try again in an hour.');
        active++;
        let r;
        try {
          r = audit(await scan(store, { owner: true }));
        } finally {
          active--;
        }
        if (!r.ok) return fail(422, r.error);
        const id = crypto.randomBytes(8).toString('hex'),
          key = crypto.randomBytes(16).toString('hex');
        fs.writeFileSync(path.join(dataDir, id + '.json'), JSON.stringify({ key, r }), { mode: 0o600 });
        log(`Scan ${r.store} ${r.score}. Full report (send after payment): /r/${id}/${key}`);
        return send(res, 303, '', 'text/plain', { location: `/r/${id}` });
      }
      const m = req.method === 'GET' && url.pathname.match(/^\/r\/([0-9a-f]{16})(?:\/([0-9a-f]{32}))?$/);
      const saved = m && load(m[1]);
      if (saved) {
        const full = !!m[2] && crypto.timingSafeEqual(Buffer.from(m[2]), Buffer.from(saved.key));
        if (m[2] && !full) return send(res, 404, layout('Not found', '<h1>Report not found</h1>'));
        return send(res, 200, report(saved.r, { full, payUrl: payUrl(m[1]) }));
      }
      send(res, 404, layout('Not found', '<h1>Page not found</h1><p><a href="/">Check a store</a></p>'));
    } catch (e) {
      log('Error: ' + (e.stack ?? e));
      if (!res.headersSent)
        send(res, 500, layout('Error', `<h1>Something went wrong</h1><p>${escape('Please try again.')}</p>`));
      else res.end();
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 4173);
  createServer().listen(port, process.env.HOST || '127.0.0.1', () =>
    console.log(`Store Audit on http://localhost:${port}`),
  );
}
