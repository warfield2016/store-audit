// Turns a store URL into a plain snapshot object. No judgement happens here.
import { get } from './http.js';
import { sellable } from './rules.js';
import { toText, links, jsonLd, lang, isType } from './html.js';

const POLICIES = {
  refund: {
    path: '/policies/refund-policy',
    match: /^(?:\W*)(?:returns?|refunds?|exchanges?)\b|(?:return|refund|exchange)s?\W+(?:policy|&|and|\/)/i,
    slug: /return|refund/i,
  },
  shipping: {
    path: '/policies/shipping-policy',
    match: /^\W*(?:shipping|delivery)\b(?!.*\$)|(?:shipping|delivery)\W+(?:policy|info|&|and)/i,
    slug: /shipping|delivery/i,
  },
  privacy: {
    path: '/policies/privacy-policy',
    match: /privacy (?:policy|notice)|^\W*privacy\W*$/i,
    slug: /privacy-?(?:policy|notice)?$/i,
  },
  terms: { path: '/policies/terms-of-service', match: /terms (?:of|and|&|\+)|^\W*terms\W*$/i, slug: /terms/i },
  contactInfo: {
    path: '/policies/contact-information',
    match: /contact information|legal notice|imprint|impressum/i,
    slug: /contact-information|legal-notice|imprint|impressum/i,
  },
};

export function parseRobots(txt) {
  const groups = [];
  let cur = null,
    lastAgent = false;
  for (const raw of txt.split(/\r?\n/)) {
    const m = raw.replace(/#.*/, '').match(/^\s*([a-z-]+)\s*:\s*(.*?)\s*$/i);
    if (!m) continue;
    const k = m[1].toLowerCase();
    if (k === 'user-agent') {
      if (!lastAgent) groups.push((cur = { agents: [], rules: [] }));
      cur.agents.push(m[2].toLowerCase());
      lastAgent = true;
    } else {
      lastAgent = false;
      if (cur && (k === 'allow' || k === 'disallow') && m[2]) cur.rules.push({ allow: k === 'allow', path: m[2] });
    }
  }
  const mine = groups.filter(g => g.agents.includes('storeauditbot'));
  const rules = (mine.length ? mine : groups.filter(g => g.agents.includes('*')))
    .flatMap(g => g.rules)
    .map(r => ({
      ...r,
      re: new RegExp(
        '^' +
          r.path
            .replace(/[.+?^{}()|[\]\\]/g, '\\$&')
            .replace(/\*+/g, '.*')
            .replace(/\$$/, '$'),
      ),
    }));
  return path => {
    let best = null;
    for (const r of rules)
      if (
        r.re.test(path) &&
        (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow))
      )
        best = r;
    return !best || best.allow;
  };
}

async function pool(items, n, fn) {
  const out = [];
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k]);
      }
    }),
  );
  return out;
}

// 'found' | 'missing' (definite 404/410) | 'unknown' (blocked, error, rate limit)
const state = r => (r.ok ? 'found' : [404, 410].includes(r.status) ? 'missing' : 'unknown');
const page = r => ({
  url: r.url,
  status: r.status,
  state: state(r),
  error: r.error,
  html: r.body,
  text: r.ok ? toText(r.body) : '',
  ld: r.ok ? jsonLd(r.body) : [],
});

export function normalise(input) {
  const s = String(input ?? '').trim();
  if (!s || s.length > 300) throw new Error('Enter your store address');
  const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
  return u.origin;
}

/** `owner: true` means the store owner authorised the scan, so robots.txt does not limit it. */
export async function crawl(
  input,
  { owner = false, allowPrivate = false, sample = 5, linkSample = 12, delay = 150 } = {},
) {
  const start = normalise(input);
  const opt = { allowPrivate };
  let robots = () => true;
  const allow = u => owner || robots(u.pathname + u.search);
  const fetchPage = async u => {
    if (delay) await new Promise(r => setTimeout(r, delay));
    return get(u, { ...opt, allow });
  };

  const rb = await get(start + '/robots.txt', opt);
  if (rb.ok && !/^\s*</.test(rb.body)) robots = parseRobots(rb.body);
  const homeRes = await fetchPage(start + '/');
  const home = page(homeRes);
  const snap = {
    input: start,
    origin: null,
    scannedAt: new Date().toISOString(),
    owner,
    home,
    reachable: homeRes.ok,
    error: homeRes.error,
  };
  if (!homeRes.ok) return snap;

  const origin = new URL(homeRes.url).origin;
  snap.origin = origin;
  snap.https = origin.startsWith('https:');
  snap.lang = lang(homeRes.body);
  snap.isShopify =
    /cdn\.shopify\.com|Shopify\.(theme|shop)\b|\/cdn\/shop\//.test(homeRes.body) ||
    /shopify/i.test(String(homeRes.headers['powered-by'] ?? '')) ||
    'x-shopid' in homeRes.headers;
  snap.passworded = /\/password\/?$/.test(new URL(homeRes.url).pathname);
  home.links = links(homeRes.body, homeRes.url);
  if (snap.passworded) return snap;

  const internal = home.links.filter(l => {
    try {
      return new URL(l.href).origin === origin;
    } catch {
      return false;
    }
  });
  const pathOf = l => new URL(l.href).pathname;
  // Menus and footers repeat on every page; what is left after removing them is the page's own.
  // Counted, because some themes embed every policy in every page and then repeat the current one.
  const chrome = new Map();
  for (const l of home.text.split('\n')) chrome.set(l, (chrome.get(l) ?? 0) + 1);
  const own = pg => {
    const left = new Map(chrome);
    return {
      ...pg,
      body: pg.text
        .split('\n')
        .filter(l => {
          const n = left.get(l) ?? 0;
          if (n) left.set(l, n - 1);
          return !n;
        })
        .join('\n'),
    };
  };
  snap.policies = {};
  for (const [key, p] of Object.entries(POLICIES)) {
    const score = l => {
      const path = pathOf(l);
      if (/%22|["']/.test(path)) return 0; // malformed href
      if (path.endsWith(p.path)) return 4;
      if (!/\/(pages|policies)\//.test(path)) return 0;
      return (p.slug.test(path.split('/').pop()) ? 2 : 0) + (p.match.test(l.text) ? 1 : 0);
    };
    const ranked = internal
      .map(l => [score(l), l.href])
      .filter(x => x[0])
      .sort((a, b) => b[0] - a[0])
      .map(x => x[1]);
    // Help desks on a subdomain count as linked, but are not read.
    const elsewhere = home.links.some(l => {
      try {
        const u = new URL(l.href);
        return u.origin !== origin && /^https?:$/.test(u.protocol) && p.match.test(l.text);
      } catch {
        return false;
      }
    });
    let best = null;
    for (const href of [...new Set([...ranked.slice(0, 2), origin + p.path])]) {
      const pg = own(page(await fetchPage(href)));
      // A missing Shopify policy can redirect home instead of returning 404.
      if (pg.state === 'found' && new URL(pg.url).pathname === '/') {
        pg.state = 'missing';
        pg.body = '';
      }
      // Opens, but its wording is not in the page source (script-rendered, or an empty shell).
      if (pg.state === 'found' && pg.body.length < 150) pg.state = 'unreadable';
      // A help-centre index that merely lists the topic is not the policy.
      const path = new URL(pg.url).pathname,
        words = pg.body?.match(new RegExp(p.slug.source.replace(/\$$/, ''), 'gi'))?.length ?? 0;
      if (pg.state === 'found' && !path.endsWith(p.path) && !p.slug.test(path.split('/').pop()) && words < 3)
        pg.state = 'unreadable';
      const rank = { found: 3, unreadable: 2, unknown: 1, missing: 0 };
      if (!best || rank[pg.state] > rank[best.state]) best = pg;
      if (best.state === 'found') break;
    }
    if (best.state === 'missing' && elsewhere) best.state = 'unreadable';
    snap.policies[key] = { ...best, linked: ranked.length > 0 || elsewhere };
  }
  const named = async (re, fallback) => {
    const l = internal.find(x => /\/pages\//.test(pathOf(x)) && re.test(x.text + ' ' + pathOf(x)));
    return own(page(await fetchPage(l?.href ?? origin + fallback)));
  };
  snap.contact = await named(/contact/i, '/pages/contact');
  snap.about = await named(/about|our[- ]story/i, '/pages/about-us');

  const pr = await fetchPage(origin + '/products.json?limit=100');
  snap.products = null;
  if (pr.ok) {
    try {
      const j = JSON.parse(pr.body);
      if (Array.isArray(j.products)) snap.products = j.products;
    } catch {
      /* feed disabled */
    }
  }
  const list = sellable(snap.products) ?? [];
  const step = Math.max(1, Math.floor(list.length / sample));
  const picked = list.filter((_, i) => i % step === 0).slice(0, sample);
  snap.productPages = await pool(picked, 2, async p => {
    const pg = page(await fetchPage(`${origin}/products/${p.handle}`));
    const cur = pg.html.match(/Shopify\.currency\s*=\s*(\{[^}]*\})/);
    let currency = null;
    try {
      currency = cur && JSON.parse(cur[1]);
    } catch {
      /* absent */
    }
    const schema = pg.ld.filter(n => isType(n, ['Product', 'ProductGroup']));
    // Pages often list sibling products too. Keep only offers that are clearly this product's.
    const all = pg.ld.filter(n => isType(n, ['Offer', 'AggregateOffer'])),
      withUrl = all.filter(o => typeof o.url === 'string');
    const isMine = o => {
      try {
        return new URL(o.url, origin).pathname.replace(/\/$/, '').endsWith('/products/' + p.handle);
      } catch {
        return false;
      }
    };
    const offers = withUrl.length ? withUrl.filter(isMine) : new Set(schema.map(n => n.name)).size <= 1 ? all : [];
    return { ...own(pg), product: p, currency, schema, offers };
  });

  const seen = new Set();
  const toCheck = internal
    .map(l => l.href)
    .filter(h => {
      const u = new URL(h);
      const k = u.pathname;
      if (seen.has(k) || k === '/' || /^\/(cart|account|checkout|search|customer)/.test(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, linkSample);
  snap.linkChecks = await pool(toCheck, 2, async h => {
    const r = await fetchPage(h);
    return { url: h, state: state(r), status: r.status };
  });
  return snap;
}
