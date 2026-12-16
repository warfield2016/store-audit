import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { crawl, parseRobots } from '../src/crawl.js';
import { audit, emails, phones } from '../src/rules.js';
import { report } from '../src/report.js';
import { get, isPublicAddress } from '../src/http.js';
import { createServer } from '../src/server.js';

const listen = s => new Promise(r => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${s.address().port}`)));
const filler = 'We take care of every order and want you to be happy with it. '.repeat(5);
const product = (o = {}) => ({
  handle: 'mug',
  title: 'Stoneware mug',
  body_html: 'A hand-thrown stoneware mug that holds 300 ml.',
  images: [{ src: 'a.jpg' }],
  variants: [{ price: '20.00', available: true, compare_at_price: null }],
  ...o,
});
const ppage = (price = '20.00', av = 'InStock') =>
  `<html lang="en"><script>Shopify.currency = {"active":"USD","rate":"1.0"};</script><script type="application/ld+json">{"@type":"Product","offers":{"@type":"Offer","price":"${price}","availability":"https://schema.org/${av}"}}</script><body>Stoneware mug. Fits most dishwashers.</body></html>`;
const good = () => ({
  '/robots.txt': 'User-agent: *\nDisallow: /cart\n',
  '/': `<html lang="en"><head><link href="https://cdn.shopify.com/x.css"></head><body>Welcome <footer>
    <a href="/policies/refund-policy">Refunds</a><a href="/policies/shipping-policy">Shipping</a><a href="/policies/privacy-policy">Privacy</a>
    <a href="/pages/contact">Contact</a><a href="/pages/about-us">About</a></footer></body></html>`,
  '/policies/refund-policy': `<p>${filler} Return unused items within 30 days of delivery. Email us to start a return. Refunds are issued within 5 days to the original payment method.</p>`,
  '/policies/shipping-policy': `<p>${filler} Delivery takes 3-5 business days. Shipping costs $5.</p>`,
  '/policies/privacy-policy': `<p>${filler}</p>`,
  '/policies/terms-of-service': `<p>${filler}</p>`,
  '/pages/contact':
    '<form action="/contact#x"></form><p>hello@mugs.shop</p><p>Phone: +1 415 555 0100</p><p>12 Market Street, San Francisco, CA 94105</p>',
  '/pages/about-us': '<p>About us</p>',
  '/products.json': JSON.stringify({ products: [product()] }),
  '/products/mug': ppage(),
});
async function run(edit = () => {}, opt = {}) {
  const pages = good();
  edit(pages);
  const srv = http.createServer((q, r) => {
    const p = pages[q.url.split('?')[0]];
    if (typeof p === 'number') {
      r.writeHead(p);
      return r.end();
    }
    if (p?.to) {
      r.writeHead(302, { location: p.to });
      return r.end();
    }
    r.writeHead(p == null ? 404 : 200);
    r.end(p ?? '');
  });
  const base = await listen(srv);
  try {
    const s = await crawl(base, { allowPrivate: true, delay: 0, ...opt });
    if (s.reachable) s.https = true;
    return audit(s);
  } finally {
    srv.close();
    srv.closeAllConnections();
  }
}
const ids = r => r.findings.map(f => f.id).sort();
const unk = r => r.unknown.map(f => f.id);

test('a compliant store has no findings', async () => {
  const r = await run();
  assert.deepEqual(ids(r), []);
  assert.equal(r.score, 100);
  assert.equal(r.risk, 'Low');
});
test('a missing policy is critical', async () => {
  const r = await run(p => {
    delete p['/policies/refund-policy'];
  });
  assert.ok(ids(r).includes('refund-exists'));
  assert.equal(r.risk, 'High');
});
test('a blocked policy is unknown, never missing', async () => {
  for (const code of [403, 429, 500]) {
    const r = await run(p => {
      p['/policies/refund-policy'] = code;
    });
    assert.ok(unk(r).includes('refund-exists'));
    assert.ok(!ids(r).includes('refund-exists'));
  }
});
test('a policy that redirects home counts as missing', async () => {
  const r = await run(p => {
    p['/policies/refund-policy'] = { to: '/' };
  });
  assert.ok(ids(r).includes('refund-exists'));
});
test('a blocked contact page never yields "missing" contact details', async () => {
  const r = await run(p => {
    p['/pages/contact'] = 403;
  });
  for (const i of ['contact-any', 'contact-email', 'contact-phone', 'contact-address'])
    assert.ok(!ids(r).includes(i), i);
});
test('robots.txt limits a scan unless the owner authorised it', async () => {
  const edit = p => {
    p['/robots.txt'] = 'User-agent: *\nDisallow: /policies/';
  };
  assert.ok(unk(await run(edit)).includes('refund-exists'));
  assert.deepEqual(ids(await run(edit, { owner: true })), []);
});
test('robots longest match and wildcards', () => {
  const ok = parseRobots('User-agent: *\nDisallow: /a\nAllow: /a/b\nDisallow: /*.json$');
  assert.equal(ok('/a/x'), false);
  assert.equal(ok('/a/b'), true);
  assert.equal(ok('/x.json'), false);
  assert.equal(ok('/x.json?y'), true);
});
test('price mismatch', async () =>
  assert.deepEqual(
    ids(
      await run(p => {
        p['/products/mug'] = ppage('15.00');
      }),
    ),
    ['price-match'],
  ));
test('converted currency is not called a mismatch', async () => {
  const r = await run(p => {
    p['/products/mug'] = ppage('15.00').replace('"1.0"', '"0.75"');
  });
  assert.deepEqual(ids(r), []);
  assert.ok(unk(r).includes('price-match'));
});
test('sold out but marked in stock', async () =>
  assert.deepEqual(
    ids(
      await run(p => {
        p['/products.json'] = JSON.stringify({
          products: [product({ variants: [{ price: '20.00', available: false }] })],
        });
      }),
    ),
    ['availability-match'],
  ));
test('conflicting return windows', async () =>
  assert.ok(
    ids(
      await run(p => {
        p['/products/mug'] = ppage().replace('Fits', '14-day returns. Fits');
        p['/'] = p['/'].replace('Welcome', '30-day money-back');
      }),
    ).includes('return-window'),
  ));
test('one-line no-returns policy is accepted in detail check', async () =>
  assert.ok(
    !ids(
      await run(p => {
        p['/policies/refund-policy'] = `<p>All sales are final. ${filler}</p>`;
      }),
    ).includes('refund-detail'),
  ));
test('window counted from purchase', async () =>
  assert.ok(
    ids(
      await run(p => {
        p['/policies/refund-policy'] = p['/policies/refund-policy'].replace('of delivery', 'of purchase');
      }),
    ).includes('window-start'),
  ));
test('placeholder text', async () =>
  assert.deepEqual(
    ids(
      await run(p => {
        p['/pages/about-us'] = 'Lorem ipsum dolor';
      }),
    ),
    ['placeholder'],
  ));
test('conflicting shipping origin', async () =>
  assert.ok(
    ids(
      await run(p => {
        p['/'] = p['/'].replace('Welcome', 'Ships from the USA');
        p['/policies/shipping-policy'] += 'Items ship from our warehouse in China.';
      }),
    ).includes('ship-origin'),
  ));
test('cure claims are flagged; ordinary uses of the word are not', async () => {
  const w = t =>
    run(p => {
      p['/products.json'] = JSON.stringify({ products: [product({ body_html: t })] });
    });
  assert.deepEqual(ids(await w('This oil cures arthritis and other things quickly.')), ['claims']);
  assert.deepEqual(ids(await w('Secure clasp, manicure set, resin cured under UV, dry-cured ham.')), []);
});
test('password page is incomplete, not scored on absence', async () => {
  const r = await run(p => {
    p['/'] = { to: '/password' };
    p['/password'] = '<html>Opening soon</html>';
  });
  assert.deepEqual(ids(r), ['password']);
  assert.equal(r.risk, 'Incomplete');
});
test('product list switched off', async () => {
  const r = await run(p => {
    delete p['/products.json'];
  });
  assert.deepEqual(ids(r), []);
  assert.ok(unk(r).includes('zero-price'));
});
test('broken product data does not crash', async () => {
  const r = await run(p => {
    p['/products.json'] = JSON.stringify({
      products: [{ handle: 'mug', title: 'x' }, { title: null, variants: [] }, product()],
    });
  });
  assert.equal(r.ok, true);
});
test('non-English stores skip wording checks', async () => {
  const r = await run(p => {
    p['/'] = p['/'].replace('lang="en"', 'lang="de"');
    p['/policies/refund-policy'] = `<p>${filler}</p>`;
  });
  assert.ok(unk(r).includes('refund-detail'));
});
test('unreachable store', async () =>
  assert.equal(
    (
      await run(p => {
        p['/'] = 503;
      })
    ).ok,
    false,
  ));

test('menu text on every page is not mistaken for a policy', async () => {
  const nav = `<p>${filler} 30 days returns, refunds, shipping from $5 in 3 days</p>`;
  const r = await run(p => {
    p['/'] = p['/'].replace('Welcome', nav);
    p['/policies/refund-policy'] = nav;
  });
  assert.ok(unk(r).includes('refund-exists'));
  assert.ok(!ids(r).includes('refund-detail'));
});
test('promo banner and malformed link do not hide the real policy', async () => {
  const r = await run(p => {
    p['/'] = p['/'].replace(
      'Welcome',
      '<a href="/pages/faq">Free shipping over $100 & 365-day returns</a><a href=\'"/pages/privacy-policy/"\'>Privacy</a>',
    );
    p['/pages/faq'] = '<p>Questions</p>';
  });
  assert.deepEqual(
    ids(r).filter(i => i !== 'broken-links'),
    [],
  );
});
test('script containing a comment marker stays out of the text', async () =>
  assert.deepEqual(
    ids(
      await run(p => {
        p['/'] = p['/'].replace('Welcome', '<script>var a="<!--"; // lorem ipsum</script> x <!-- y -->');
      }),
    ),
    [],
  ));
test('custom tags and code brackets are not placeholder text', async () =>
  assert.deepEqual(
    ids(
      await run(p => {
        p['/'] = p['/'].replace(
          'Welcome',
          '<svg-icon name="x"></svg-icon><script>q("<svg></svg>"); // lorem ipsum</script> button[name="add"]',
        );
      }),
    ),
    [],
  ));
test('themes that embed every policy in every page are still readable', async () => {
  const r = await run(p => {
    const all = p['/policies/refund-policy'] + p['/policies/shipping-policy'] + p['/policies/privacy-policy'];
    for (const k of Object.keys(p))
      if (k === '/' || k.startsWith('/policies/'))
        p[k] = p[k].replace('Welcome', 'Welcome' + all) + (k === '/' ? '' : all);
  });
  assert.ok(!unk(r).includes('refund-exists'));
  assert.ok(!ids(r).includes('refund-exists'));
});
test('a help index that only lists the topic is not the policy', async () => {
  const r = await run(p => {
    p['/'] = p['/'].replace('/policies/shipping-policy', '/pages/help');
    p['/pages/help'] = `<p>Shipping</p><p>${filler}</p>`;
    delete p['/policies/shipping-policy'];
  });
  assert.ok(unk(r).includes('shipping-exists'));
  assert.ok(!ids(r).includes('shipping-detail'));
});
test('a score is withheld when no core policy could be read', async () =>
  assert.equal(
    (
      await run(p => {
        for (const k of ['refund', 'shipping', 'privacy']) p[`/policies/${k}-policy`] = 403;
      })
    ).risk,
    'Incomplete',
  ));
test('prices of sibling products on the page are ignored', async () => {
  const offer = (h, p) =>
    `{"@type":"Offer","url":"https://x.shop/products/${h}?variant=1","price":${p},"availability":"InStock"}`;
  const w = o =>
    run(p => {
      p['/products/mug'] = ppage().replace(
        /<script type[\s\S]*?<\/script>/,
        `<script type="application/ld+json">{"@type":"ProductGroup","hasVariant":[${o.map(x => `{"@type":"Product","offers":${x}}`)}]}</script>`,
      );
    });
  assert.deepEqual(ids(await w([offer('mug', 20), offer('mug-blue', 35)])), []);
  assert.ok(unk(await w([offer('mug-blue', 35)])).includes('price-match'));
  assert.deepEqual(ids(await w([offer('mug', 15), offer('mug-blue', 20)])), ['price-match']);
});
test('gifts and layout items are ignored, test products are reported', async () => {
  const w = o =>
    run(p => {
      p['/products.json'] = JSON.stringify({
        products: [
          product(),
          product({ handle: 'x', images: [], body_html: '', variants: [{ price: '0.00', available: true }], ...o }),
        ],
      });
    });
  assert.deepEqual(ids(await w({ title: 'Charm', product_type: 'GWP' })), []);
  assert.deepEqual(ids(await w({ title: 'Banner', tags: ['#.hidden:true'] })), []);
  assert.deepEqual(ids(await w({ title: 'Test product (do not buy)' })), ['test-product']);
});
test('a finding reviewed by hand moves to passed and stops costing points', async () => {
  const pages = good();
  delete pages['/policies/refund-policy'];
  const srv = http.createServer((q, r) => {
      const p = pages[q.url.split('?')[0]];
      r.writeHead(p == null ? 404 : 200);
      r.end(p ?? '');
    }),
    b = await listen(srv);
  const s = await crawl(b, { allowPrivate: true, delay: 0 });
  s.https = true;
  srv.close();
  srv.closeAllConnections();
  const a = audit(s),
    c = audit(s, { skip: ['refund-exists'] });
  assert.ok(ids(a).includes('refund-exists'));
  assert.ok(!ids(c).includes('refund-exists'));
  assert.equal(c.score, a.score + 20);
  assert.ok(c.passed.some(p => p.label.includes('checked by hand')));
});
test('contact extraction', () => {
  assert.deepEqual(emails('', 'a@b.co, logo@2x.png you@example.com'), ['a@b.co']);
  assert.deepEqual(phones('<a href="tel:+44 20 7946 0000">', 'Order 12345678 placed'), ['442079460000']);
});
test('private addresses are refused', async () => {
  for (const ip of [
    '127.0.0.1',
    '10.1.1.1',
    '169.254.169.254',
    '192.168.0.1',
    '100.64.0.1',
    '::1',
    'fe80::1',
    'fd00::1',
    '::ffff:127.0.0.1',
    '2002:7f00:1::',
  ])
    assert.equal(isPublicAddress(ip), false, ip);
  for (const ip of ['8.8.8.8', '2606:4700::1111']) assert.equal(isPublicAddress(ip), true, ip);
  for (const u of [
    'http://127.0.0.1/',
    'http://2130706433/',
    'http://[::1]/',
    'http://localhost/',
    'http://localtest.me/',
    'http://a.com:22/',
    'file:///etc/passwd',
    'http://u:p@a.com/',
  ]) {
    const r = await get(u, { timeout: 4000 });
    assert.equal(r.ok, false, u);
    assert.equal(r.status, 0, u);
  }
});
test('report escapes hostile store content', async () => {
  const r = await run(p => {
    p['/products.json'] = JSON.stringify({ products: [product({ title: '<img src=x onerror=alert(1)> 50% off' })] });
  });
  const html = report(r, { full: true });
  assert.ok(html.includes('&lt;img'));
  assert.ok(!html.includes('<img'));
});
test('server: free view hides details until the secret link is used', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-'));
  const logs = [];
  const pages = good();
  delete pages['/policies/refund-policy'];
  pages['/pages/about-us'] = 'Lorem ipsum';
  const store = http.createServer((q, r) => {
      const p = pages[q.url.split('?')[0]];
      r.writeHead(p == null ? 404 : 200);
      r.end(p ?? '');
    }),
    sb = await listen(store);
  const app = createServer({
      dataDir: dir,
      log: m => logs.push(m),
      scan: () => crawl(sb, { allowPrivate: true, delay: 0 }),
    }),
    ab = await listen(app);
  const post = b =>
    fetch(ab + '/scan', {
      method: 'POST',
      redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: b,
    });
  try {
    assert.equal((await post('store=a.com')).status, 400);
    assert.equal((await post('store=&owner=yes')).status, 400);
    const r = await post('store=a.com&owner=yes');
    assert.equal(r.status, 303);
    const loc = r.headers.get('location'),
      free = await (await fetch(ab + loc)).text();
    assert.ok(free.includes('more in the full report'));
    assert.ok(!free.includes('Lorem ipsum'));
    const link = logs.join().match(/\/r\/\w+\/\w+/)[0];
    assert.ok((await (await fetch(ab + link)).text()).includes('Lorem ipsum'));
    assert.equal((await fetch(ab + loc + '/' + '0'.repeat(32))).status, 404);
    assert.equal((await fetch(ab + '/r/..%2f..%2fpackage')).status, 404);
  } finally {
    for (const s of [store, app]) {
      s.close();
      s.closeAllConnections();
    }
    fs.rmSync(dir, { recursive: true });
  }
});
