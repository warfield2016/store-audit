// Fetches pages from user-supplied URLs, so it must never reach private networks (SSRF).
// The address check runs inside `lookup`, on the exact IP the socket will connect to,
// which also defeats DNS rebinding.
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import zlib from 'node:zlib';

const MAX_BYTES = 4 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const USER_AGENT = 'Mozilla/5.0 (compatible; StoreAuditBot/0.1)';

const blocked = new net.BlockList();
for (const [a, p] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
])
  blocked.addSubnet(a, p, 'ipv4');

export function isPublicAddress(ip) {
  const fam = net.isIP(ip);
  if (fam === 4) return !blocked.check(ip, 'ipv4');
  // Only global unicast (2000::/3) is allowed, minus 6to4/Teredo/documentation, which can embed private IPv4.
  if (fam === 6) return /^[23][0-9a-f]{3}:/i.test(ip) && !/^(2002:|2001:0{0,4}:|2001:db8:)/i.test(ip);
  return false;
}

const safeLookup = (host, opts, cb) =>
  dns.lookup(host, { ...opts, all: true }, (err, addrs) => {
    if (err) return cb(err);
    const ok = addrs.filter(a => isPublicAddress(a.address));
    if (!ok.length || ok.length !== addrs.length) return cb(new Error('That address is not a public website'));
    if (opts.all) return cb(null, ok);
    cb(null, ok[0].address, ok[0].family);
  });

function checkUrl(url, allowPrivate) {
  if (!/^https?:$/.test(url.protocol)) throw new Error('Only http and https addresses are supported');
  if (allowPrivate) return;
  if (url.username || url.password) throw new Error('Addresses with a login in them are not supported');
  if (url.port) throw new Error('Only standard web ports are supported');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host)) throw new Error('Enter a domain name, not an IP address');
  if (!host.includes('.')) throw new Error('Enter a full domain name');
}

function once(url, { timeout, allowPrivate }) {
  return new Promise((resolve, reject) => {
    const mod = url.protocol === 'https:' ? https : http;
    const req = mod.get(
      url,
      {
        headers: {
          'user-agent': USER_AGENT,
          accept: 'text/html,application/json;q=0.9,*/*;q=0.5',
          'accept-language': 'en',
          'accept-encoding': 'gzip',
        },
        ...(allowPrivate ? {} : { lookup: safeLookup }),
      },
      res => {
        const chunks = [];
        let size = 0;
        res.on('data', c => {
          size += c.length;
          if (size > MAX_BYTES) req.destroy(new Error('Page too large'));
          else chunks.push(c);
        });
        res.on('error', reject);
        res.on('end', () => {
          try {
            let buf = Buffer.concat(chunks);
            if (res.headers['content-encoding'] === 'gzip' && buf.length)
              buf = zlib.gunzipSync(buf, { maxOutputLength: MAX_BYTES * 2 });
            resolve({ status: res.statusCode, headers: res.headers, body: buf.toString('utf8') });
          } catch (e) {
            reject(e);
          }
        });
      },
    );
    const timer = setTimeout(() => req.destroy(new Error('Timed out')), timeout);
    req.on('close', () => clearTimeout(timer));
    req.on('error', reject);
  });
}

/** Never throws for network trouble: returns { ok, status, url, body, error }. */
export async function get(input, { timeout = 15000, allowPrivate = false, allow } = {}) {
  let url;
  try {
    url = new URL(input);
    for (let i = 0; i <= MAX_REDIRECTS; i++) {
      checkUrl(url, allowPrivate);
      if (allow && !allow(url)) return { ok: false, status: 0, url: url.href, body: '', headers: {}, error: 'robots' };
      const r = await once(url, { timeout, allowPrivate });
      if (r.status >= 300 && r.status < 400 && r.headers.location) {
        url = new URL(r.headers.location, url);
        continue;
      }
      return { ...r, ok: r.status >= 200 && r.status < 300, url: url.href, error: null };
    }
    return { ok: false, status: 0, url: url.href, body: '', headers: {}, error: 'Too many redirects' };
  } catch (e) {
    return {
      ok: false,
      status: 0,
      url: url?.href ?? String(input),
      body: '',
      headers: {},
      error: e.message || 'Request failed',
    };
  }
}
