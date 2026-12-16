// Pure functions: snapshot in, findings out. Nothing here touches the network.
import { isType } from './html.js';

const G = id => `https://support.google.com/merchants/answer/${id}`;
export const SOURCES = {
  misrep: { label: 'Google: Misrepresentation', url: G(6150127) },
  fix: { label: 'Google: Fix policy warnings (Shopify)', url: G(13693195) },
  guidelines: { label: 'Google: Keep your account approved', url: G(12756116) },
  landing: { label: 'Google: Landing page requirements', url: G(4752265) },
  checkout: { label: 'Google: Checkout requirements', url: G(9158778) },
  none: { label: 'Trust signal, not a written Google rule', url: null },
};
export const WEIGHT = { critical: 20, warning: 7, info: 1 };
// Inferred from wording or absence: shown as "confirm by hand" and weighted lower.
const CONFIRM = new Set([
  'policy-links',
  'refund-detail',
  'shipping-detail',
  'return-window',
  'window-start',
  'contact-any',
  'contact-email',
  'contact-phone',
  'contact-address',
  'contact-consistent',
  'ship-origin',
  'zero-price',
  'description',
  'inflated-compare',
  'claims',
  'replica',
]);
const weight = f => (f.confirm ? Math.min(WEIGHT[f.severity], f.severity === 'critical' ? 10 : 3) : WEIGHT[f.severity]);

const uniq = a => [...new Set(a)];
const excerpt = (t, i, len = 0) => {
  const s = Math.max(0, i - 50);
  return (
    (s ? '…' : '') +
    t
      .slice(s, i + len + 60)
      .replace(/\s+/g, ' ')
      .trim() +
    '…'
  );
};
const findIn = (pages, re) => {
  for (const p of pages) {
    const t = p?.body ?? p?.text,
      m = t?.match(re);
    if (m) return { url: p.url, quote: excerpt(t, m.index, m[0].length) };
  }
  return null;
};
const english = s => !s.lang || s.lang.startsWith('en');

export function emails(html, text) {
  const raw = [...html.matchAll(/mailto:([^"'?\s>]+)/gi)]
    .map(m => {
      try {
        return decodeURIComponent(m[1]);
      } catch {
        return m[1];
      }
    })
    .concat(text.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) ?? []);
  return uniq(raw.map(e => e.toLowerCase().replace(/[.,;]+$/, ''))).filter(
    e =>
      /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(e) &&
      !/\.(png|jpe?g|gif|svg|webp)$|@(example|domain|email|yourdomain|sentry)\.|@.*(sentry|wixpress)\./.test(e),
  );
}
const digits = s => s.replace(/\D/g, '').replace(/^00/, '');
export function phones(html, text) {
  const raw = [...html.matchAll(/href=["']tel:([^"']+)/gi)]
    .map(m => m[1])
    .concat(
      [
        ...text.matchAll(
          /(?:phone(?: number)?|telephone|tel|call(?: us)?(?: at| on)?|whatsapp|mobile)\b[^\d+\n]{0,15}(\+?\(?\d[\d\s().-]{6,18}\d)/gi,
        ),
      ].map(m => m[1]),
    );
  return uniq(raw.map(digits)).filter(d => d.length >= 7 && d.length <= 15);
}
const ADDRESS =
  /physical address\s*:?\s*\S{3}|\b\d{1,5}[a-z]?\s+(?:[\w.'’-]+\s+){1,4}(?:street|st|road|rd|avenue|ave|lane|ln|drive|dr|boulevard|blvd|way|court|ct|place|pl|suite|highway|hwy|parkway|pkwy|square|terrace)\b|\b[A-Z]{2}\s+\d{5}(?:-\d{4})?\b|\b[A-Z]{1,2}\d[A-Z\d]?\s\d[A-Z]{2}\b|\b[A-Z]\d[A-Z]\s\d[A-Z]\d\b|\b[\w-]*(?:straße|strasse|gasse|weg)\s+\d+|\b(?:rue|calle|via|avenida|rua|ul\.)\s+[\w.'’ -]{3,40},?\s*\d+/i;
const PLACEHOLDER =
  /lorem ipsum|\[(?:insert|your|company|store|email|address|phone|link|name)\b[^\]="'<>{}]{0,60}\]|example product title|your (?:store|brand|company) name here|use this text to share information about your brand|pair text with an image to focus on|translation missing:/i;
const CLAIMS =
  /\bmiracle (?:cure|weight|pill|cream|solution|treatment)|\bcure[sd]?\s+(?:your\s+|all\s+|for\s+)?(?:cancer|diabetes|arthritis|eczema|psoriasis|acne|anxiety|depression|disease|diseases|tinnitus|insomnia|hair loss|illness)|\blose (?:up to )?\d+\s?(?:lbs?|pounds|kgs?|kilos)\b.{0,30}\b(?:days?|weeks?)|\bguaranteed (?:results|weight loss|hair growth)|\bno side effects\b|\b100% (?:effective|cure)/i;
const REPLICA =
  /\breplicas?\b|\bknock-?offs?\b|\bAAA\+? (?:quality|grade)\b|\b1:1 (?:copy|quality|mirror)\b|\bmirror quality\b/i;
const PROMO =
  /\bfree shipping\b|\b\d{1,2}\s?% off\b|\bbest price\b|\bbuy \d+ get \d+\b|\bsale!|\blimited time\b|\bclearance\b/i;

// Each check returns: true = pass, null = could not check, or a finding (partial).
const CHECKS = [
  [
    'https',
    'Site',
    'critical',
    'Store is served over HTTPS',
    'fix',
    s =>
      s.https || {
        title: 'Store is not served over HTTPS',
        fix: 'Enable SSL for your domain in Shopify → Settings → Domains.',
        url: s.origin,
      },
  ],
  [
    'password',
    'Site',
    'critical',
    'Store is open to the public',
    'guidelines',
    s =>
      !s.passworded || {
        title: 'Store is behind a password page',
        why: 'Google cannot see products it cannot open, and customers cannot buy.',
        fix: 'Remove the password in Shopify → Online Store → Preferences.',
        url: s.home.url,
      },
  ],

  [
    'refund-exists',
    'Policies',
    'critical',
    'Return and refund policy exists',
    'fix',
    s =>
      policyExists(
        s,
        'refund',
        'return and refund policy',
        'Add one in Shopify → Settings → Policies. If you do not accept returns, the policy must say so.',
      ),
  ],
  [
    'shipping-exists',
    'Policies',
    'critical',
    'Shipping policy exists',
    'fix',
    s =>
      policyExists(
        s,
        'shipping',
        'shipping policy',
        'Add one with costs, handling time and delivery time for every country you sell to.',
      ),
  ],
  [
    'privacy-exists',
    'Policies',
    'critical',
    'Privacy policy exists',
    'fix',
    s => policyExists(s, 'privacy', 'privacy policy', 'Add one in Shopify → Settings → Policies.'),
  ],
  [
    'terms-exists',
    'Policies',
    'info',
    'Terms of service exist',
    'none',
    s => policyExists(s, 'terms', 'terms of service', 'Add terms in Shopify → Settings → Policies.'),
  ],
  [
    'policy-links',
    'Policies',
    'warning',
    'Policies are linked from the homepage',
    'fix',
    s => {
      const found = ['refund', 'shipping', 'privacy'].filter(k => s.policies[k].state === 'found');
      if (!found.length) return null;
      const miss = found.filter(k => !s.policies[k].linked);
      return (
        !miss.length || {
          title: `No homepage link seen for: ${miss.join(', ')}`,
          why: 'Google asks for clear links to these policies. Menus built by scripts are not visible to this scan.',
          fix: 'Add them to the footer menu.',
          url: s.home.url,
        }
      );
    },
  ],
  [
    'refund-detail',
    'Policies',
    'warning',
    'Refund policy covers what Google asks for',
    'guidelines',
    s => {
      const p = s.policies.refund;
      if (p.state !== 'found' || !english(s)) return null;
      if (
        /(?:do not|don['’]t|no longer|cannot) (?:accept|offer)(?: any)? (?:returns|refunds)|all sales (?:are )?final|no (?:returns|refunds)/i.test(
          p.body,
        ) &&
        p.body.length < 1200
      )
        return true;
      const want = [
        [
          'how many days customers have to return',
          /\b\d{1,3}[\s-]*(?:business |working |calendar )?days?\b|\b(?:two|three|four|six) weeks\b|\b\d+ months?\b/i,
        ],
        [
          'which items or conditions qualify',
          /\b(?:unused|unworn|original (?:packaging|condition)|same condition|eligible|non-returnable|defective|damaged|faulty|cannot be returned|satisfaction|guarantee)/i,
        ],
        [
          'what the customer must do',
          /\b(?:contact (?:us|our)|button|email us|e-mail|start a return|request a return|return (?:form|portal|label)|send (?:it|the item|your)|@)/i,
        ],
        [
          'when the refund is paid',
          /refund[^.]{0,120}(?:days?|weeks?|process|issued|original (?:method|payment|form))|(?:days?|weeks?)[^.]{0,80}refund/i,
        ],
      ]
        .filter(([, re]) => !re.test(p.body))
        .map(([n]) => n);
      return (
        !want.length || {
          title: 'Refund policy seems to leave out required details',
          why: `Not found in the text: ${want.join('; ')}.`,
          fix: 'Add a plain sentence for each missing point.',
          url: p.url,
        }
      );
    },
  ],
  [
    'shipping-detail',
    'Policies',
    'warning',
    'Shipping policy states times and cost',
    'misrep',
    s => {
      const p = s.policies.shipping;
      if (p.state !== 'found' || !english(s)) return null;
      const miss = [];
      if (
        !/\b\d{1,2}\s*(?:-|–|to)?\s*\d{0,2}\s*(?:business |working )?(?:days?|weeks?|hours?)\b|same[- ]day|next[- ]day|overnight/i.test(
          p.body,
        )
      )
        miss.push('delivery time');
      if (
        !/[$£€¥]\s?\d|\d\s?(?:usd|eur|gbp|cad|aud)\b|free (?:\w+ ){0,3}(?:shipping|delivery)|calculated at checkout|flat rate|shipping (?:cost|rate|fee|charge)s?/i.test(
          p.body,
        )
      )
        miss.push('shipping cost');
      return (
        !miss.length || {
          title: `Shipping policy does not seem to state: ${miss.join(', ')}`,
          why: 'Google treats undisclosed shipping costs and fulfilment timelines as dishonest pricing or concealed conditions.',
          fix: 'State handling time, delivery time and cost per region.',
          url: p.url,
        }
      );
    },
  ],
  [
    'return-window',
    'Policies',
    'warning',
    'Return window is the same everywhere',
    'misrep',
    s => {
      if (!english(s)) return null;
      const re =
        /\b(\d{1,3})[\s-]*days?\s+(?:(?:easy|free|hassle[- ]free|no[- ]questions[- ]asked|risk[- ]free)\s+)*(?:returns?\b|refunds?\b|money[- ]back|return (?:policy|window|period))|(?:returns?|money[- ]back|refunds?)\s+(?:within|up to)\s+(\d{1,3})\s+days?/gi;
      const hits = [];
      for (const p of [s.home, s.policies.refund, s.policies.shipping, ...(s.productPages ?? [])]) {
        const t = p?.body ?? p?.text ?? '';
        for (const m of t.matchAll(re))
          hits.push({ n: +(m[1] ?? m[2]), url: p.url, quote: excerpt(t, m.index, m[0].length) });
      }
      const ns = uniq(hits.map(h => h.n));
      if (!ns.length) return null;
      return (
        ns.length === 1 || {
          title: `Different return windows are advertised: ${ns
            .sort((a, b) => a - b)
            .map(n => n + ' days')
            .join(', ')}`,
          why: 'Can be legitimate for different item types, but reads as inconsistent.',
          fix: 'Use one number everywhere, or explain the difference next to each.',
          evidence: ns.map(n => hits.find(h => h.n === n)),
        }
      );
    },
  ],
  [
    'window-start',
    'Policies',
    'warning',
    'Return window does not start at purchase',
    'misrep',
    s => {
      const p = s.policies.refund;
      if (p.state !== 'found' || !english(s)) return null;
      const hit = findIn(
        [p],
        /days?\s+(?:of|from|after|since)\s+(?:the\s+|your\s+)?(?:date of\s+)?(?:purchase|order(?:ing)?|order date|purchase date)\b/i,
      );
      return (
        !hit || {
          title: 'Return window appears to start at purchase, not delivery',
          why: 'Google lists this as a violation for international returns.',
          fix: 'Count the window from the delivery date.',
          evidence: [hit],
        }
      );
    },
  ],

  [
    'contact-any',
    'Contact',
    'critical',
    'There is a way to contact the store',
    'guidelines',
    s => {
      const c = contactData(s);
      if (c.emails.length || c.phones.length || c.form || c.social) return true;
      return c.partial
        ? null
        : {
            title: 'No contact method found',
            fix: 'Add a contact page with at least an email address and phone number.',
            url: s.home.url,
          };
    },
  ],
  [
    'contact-email',
    'Contact',
    'warning',
    'Email address is shown',
    'fix',
    s => contactItem(s, 'emails', 'email address'),
  ],
  [
    'contact-phone',
    'Contact',
    'warning',
    'Phone number is shown',
    'fix',
    s => contactItem(s, 'phones', 'phone number'),
  ],
  [
    'contact-address',
    'Contact',
    'warning',
    'Physical address is shown',
    'fix',
    s => contactItem(s, 'address', 'physical address'),
  ],
  [
    'contact-consistent',
    'Contact',
    'info',
    'Contact details match across pages',
    'fix',
    s => {
      // Compare the sender domain only: support@ and returns@ on one domain is normal.
      const seen = new Map();
      for (const p of contactPages(s))
        for (const e of emails(p.html, p.text)) {
          const d = e.split('@')[1];
          if (!seen.has(d)) seen.set(d, { url: p.url, quote: e });
        }
      if (!seen.size) return null;
      return (
        seen.size === 1 || {
          title: `Emails from ${seen.size} different domains are shown`,
          why: 'Google wants the same business details across the store and Merchant Center. Third-party addresses in policies can be fine.',
          fix: 'Use one business email everywhere you present your own contact details.',
          evidence: [...seen.values()].slice(0, 4),
        }
      );
    },
  ],
  [
    'contact-freemail',
    'Contact',
    'info',
    'Email uses the store’s own domain',
    'none',
    s => {
      const e = contactData(s).emails;
      if (!e.length) return null;
      const free = e.filter(x => /@(gmail|yahoo|hotmail|outlook|aol|icloud|proton(mail)?)\./.test(x));
      return (
        free.length < e.length || {
          title: 'Only a free mailbox address is shown',
          fix: 'Set up an address on your own domain.',
          evidence: [{ url: s.home.url, quote: free[0] }],
        }
      );
    },
  ],

  [
    'placeholder',
    'Site',
    'critical',
    'No placeholder text left in pages',
    'fix',
    s => {
      const hit = findIn(
        [s.home, ...Object.values(s.policies), s.contact, s.about, ...(s.productPages ?? [])],
        PLACEHOLDER,
      );
      return (
        !hit || {
          title: 'Unfinished placeholder text is visible',
          why: 'Google tells merchants to remove all placeholder text.',
          fix: 'Replace or delete it.',
          evidence: [hit],
        }
      );
    },
  ],
  [
    'broken-links',
    'Site',
    'warning',
    'Homepage links work',
    'fix',
    s => {
      const done = (s.linkChecks ?? []).filter(l => l.state !== 'unknown');
      if (!done.length) return null;
      const bad = done.filter(l => l.state === 'missing');
      return (
        !bad.length || {
          title: `${bad.length} broken link${bad.length > 1 ? 's' : ''} on the homepage (${done.length} checked)`,
          fix: 'Fix or remove them.',
          evidence: bad.slice(0, 5).map(b => ({ url: b.url, quote: `HTTP ${b.status}` })),
        }
      );
    },
  ],
  [
    'about',
    'Site',
    'info',
    'There is an About page',
    'none',
    s =>
      s.about.state === 'found'
        ? true
        : s.about.state === 'unknown'
          ? null
          : { title: 'No About page found', fix: 'Say who runs the store and where it is based.', url: s.home.url },
  ],
  [
    'ship-origin',
    'Site',
    'critical',
    'Shipping origin is consistent',
    'misrep',
    s => {
      if (!english(s)) return null;
      const local = findIn(
        [s.home, ...(s.productPages ?? [])],
        /\b(?:ships?|shipped|shipping|dispatched)\s+(?:directly\s+)?from\s+(?:the\s+|our\s+)?(?:US|USA|U\.S\.|United States|UK|United Kingdom|Canada|Australia|Germany|EU)\b/i,
      );
      const abroad = findIn(
        [s.policies.shipping, s.policies.refund, s.policies.terms],
        /\b(?:ships?|shipped|shipping|dispatched|warehouses?|fulfil\w*|suppliers?)\b[^.\n]{0,60}\b(?:China|Hong Kong|Shenzhen|Guangzhou|Asia|overseas)\b/i,
      );
      if (!local) return true;
      return (
        !abroad || {
          title: 'Store claims local shipping but policies mention overseas fulfilment',
          why: 'Concealing where products ship from is a misrepresentation issue.',
          fix: 'State the true shipping origin everywhere.',
          evidence: [local, abroad],
        }
      );
    },
  ],

  [
    'price-match',
    'Products',
    'critical',
    'Structured-data price matches the product',
    'landing',
    s => {
      const bad = [];
      let n = 0;
      for (const p of pagesWithData(s)) {
        // The page may be shown in the visitor's currency; only compare when no conversion applied.
        if (!p.currency || Number(p.currency.rate) !== 1) continue;
        const shown = p.offers
          .flatMap(o => [o.price, o.lowPrice, o.highPrice])
          .filter(x => x != null && x !== '')
          .map(Number)
          .filter(Number.isFinite);
        const real = p.product.variants.map(v => Number(v.price));
        if (!shown.length || !real.length) continue;
        n++;
        const off = shown.filter(x => !real.some(r => Math.abs(r - x) < 0.011));
        if (off.length)
          bad.push({
            url: p.url,
            quote: `Structured data: ${uniq(off).slice(0, 3).join(', ')}. Store prices: ${uniq(real).slice(0, 3).join(', ')}`,
          });
      }
      return !n
        ? null
        : !bad.length || {
            title: `Price differs between structured data and store on ${bad.length} of ${n} sampled products`,
            why: 'Google compares your feed with the page. Multi-market pricing can also cause this, so check the page by hand.',
            fix: 'Update the theme or the app that writes structured data.',
            evidence: bad.slice(0, 3),
          };
    },
  ],
  [
    'availability-match',
    'Products',
    'critical',
    'Structured-data availability matches',
    'checkout',
    s => {
      const bad = [];
      let n = 0;
      for (const p of pagesWithData(s)) {
        const av = p.offers.map(o => String(o.availability ?? '')).filter(Boolean);
        if (!av.length || !p.product.variants.every(v => typeof v.available === 'boolean')) continue;
        n++;
        const says = av.some(a => /InStock|LimitedAvailability/i.test(a)),
          is = p.product.variants.some(v => v.available);
        if (says && !is) bad.push({ url: p.url, quote: 'Structured data says in stock; every variant is sold out' });
      }
      return !n
        ? null
        : !bad.length || {
            title: `${bad.length} of ${n} sampled products are marked in stock but sold out`,
            fix: 'Make structured data follow real stock.',
            evidence: bad.slice(0, 3),
          };
    },
  ],
  [
    'schema',
    'Products',
    'info',
    'Products have structured data',
    'landing',
    s => {
      const ps = pagesWithData(s);
      if (!ps.length) return null;
      const miss = ps.filter(p => !p.schema.length);
      return (
        !miss.length || {
          title: `${miss.length} of ${ps.length} sampled products have no product structured data`,
          why: 'Optional, but it helps Google confirm price and stock.',
          fix: 'Use a theme that outputs Product structured data.',
          evidence: miss.slice(0, 3).map(p => ({ url: p.url, quote: 'None found in page source' })),
        }
      );
    },
  ],
  [
    'zero-price',
    'Products',
    'warning',
    'No products priced at zero',
    'landing',
    s =>
      productCheck(
        s,
        p => p.variants.every(v => Number(v.price) === 0),
        n => ({
          title: `${n} product${n > 1 ? 's have' : ' has'} a zero price`,
          fix: 'Set a price, or keep free gifts and add-ons out of the feed.',
        }),
      ),
  ],
  [
    'images',
    'Products',
    'warning',
    'Every product has an image',
    'landing',
    s =>
      productCheck(
        s,
        p => !p.images?.length,
        n => ({ title: `${n} product${n > 1 ? 's have' : ' has'} no image`, fix: 'Add a clear product photo.' }),
      ),
  ],
  [
    'description',
    'Products',
    'warning',
    'Every product has a description',
    'landing',
    s =>
      productCheck(
        s,
        p =>
          String(p.body_html ?? '')
            .replace(/<[^>]+>/g, '')
            .trim().length < 30,
        n => ({
          title: `${n} product${n > 1 ? 's have' : ' has'} little or no description`,
          why: 'Themes can store descriptions in other fields, so check the page itself.',
          fix: 'Write a real description.',
        }),
      ),
  ],
  [
    'inflated-compare',
    'Products',
    'warning',
    'Sale prices look plausible',
    'misrep',
    s => {
      const ps = products(s);
      if (!ps || ps.length < 5) return null;
      const cut = ps.map(p => {
        const v = p.variants.find(x => Number(x.compare_at_price) > Number(x.price));
        return v ? 1 - v.price / v.compare_at_price : 0;
      });
      const deep = cut.filter(c => c >= 0.5).length;
      return (
        deep / ps.length < 0.6 || {
          title: `${Math.round((100 * deep) / ps.length)}% of products are shown at 50% off or more`,
          why: 'Permanent deep discounts look like a false original price. A genuine clearance sale would also trigger this.',
          fix: 'Only use compare-at prices you really charged.',
          url: s.origin,
        }
      );
    },
  ],
  [
    'claims',
    'Products',
    'warning',
    'No improbable health or result claims',
    'misrep',
    s => {
      if (!english(s)) return null;
      const hit = findIn([...feedText(s), s.home], CLAIMS);
      return (
        !hit || {
          title: 'Possible “unreliable claim” wording',
          why: 'Google disallows improbable results and cure claims.',
          fix: 'Remove or substantiate the claim.',
          evidence: [hit],
        }
      );
    },
  ],
  [
    'replica',
    'Products',
    'warning',
    'No replica wording',
    'misrep',
    s => {
      const hit = findIn(feedText(s), REPLICA);
      return (
        !hit || {
          title: 'Product wording suggests a replica',
          why: 'Counterfeits are banned. Licensed film-prop or antique replicas can be fine, so review by hand.',
          fix: 'Remove the product, or make its licence clear.',
          evidence: [hit],
        }
      );
    },
  ],
  [
    'test-product',
    'Products',
    'warning',
    'No test products are public',
    'fix',
    s => {
      const ps = wellFormed(s.products);
      if (!ps?.length) return null;
      const bad = ps.filter(p => TEST_ITEM.test(p.title));
      return (
        !bad.length || {
          title: `${bad.length} test product${bad.length > 1 ? 's are' : ' is'} publicly listed`,
          fix: 'Unpublish or delete it.',
          evidence: bad.slice(0, 5).map(p => ({ url: `${s.origin}/products/${p.handle}`, quote: p.title })),
        }
      );
    },
  ],
  [
    'promo-title',
    'Products',
    'warning',
    'Titles contain no promotional text',
    'landing',
    s =>
      productCheck(
        s,
        p =>
          PROMO.test(p.title) || (p.title.length > 15 && p.title === p.title.toUpperCase() && /[A-Z]{4}/.test(p.title)),
        n => ({
          title: `${n} product title${n > 1 ? 's use' : ' uses'} promotional text or all capitals`,
          why: 'Titles feed straight into Merchant Center.',
          fix: 'Describe the product only.',
        }),
      ),
  ],
];

function policyExists(s, key, label, fix) {
  const p = s.policies[key];
  if (['unknown', 'unreadable'].includes(p.state)) return null;
  if (p.state === 'missing') return { title: `No ${label} found`, fix, url: s.home.url };
  return true;
}
const contactPages = s =>
  [s.home, s.contact, s.policies.contactInfo, s.policies.refund, s.policies.shipping, s.about].filter(
    p => p?.state === 'found',
  );
function contactData(s) {
  const pages = contactPages(s),
    ld = pages.flatMap(p => p.ld);
  const html = pages.map(p => p.html).join('\n'),
    text = pages.map(p => p.text).join('\n');
  return {
    emails: emails(html, text),
    phones: uniq(
      phones(html, text).concat(
        ld
          .map(n => n.telephone)
          .filter(x => typeof x === 'string')
          .map(digits)
          .filter(d => d.length >= 7),
      ),
    ),
    address:
      ld.some(n => isType(n, ['PostalAddress']) && n.streetAddress) ||
      ADDRESS.test(
        [s.contact, s.policies.contactInfo, s.home, s.about, s.policies.refund].map(p => p?.text ?? '').join('\n'),
      )
        ? ['found']
        : [],
    form: /<form\b[^>]*action=["'][^"']*\/contact/i.test(s.contact?.html ?? ''),
    social: s.home.links.some(l => /(facebook|instagram|tiktok|linkedin)\.com\/\w/.test(l.href)),
    // Any blocked contact page means "absent" cannot be claimed.
    partial:
      [s.contact, s.policies.contactInfo].some(p => p.state === 'unknown') ||
      (s.contact.state === 'found' && s.contact.body.length < 40 && !/<form\b[^>]*\/contact/i.test(s.contact.html)),
  };
}
function contactItem(s, key, label) {
  const c = contactData(s);
  if (c[key].length) return true;
  return c.partial
    ? null
    : {
        title: `No ${label} found on the pages checked`,
        why: 'Google’s Shopify guidance asks for legal name, address, phone and email, matching Merchant Center.',
        fix: `Show your ${label} on the contact page and footer. Details drawn by scripts or shown as images are not visible to this scan.`,
        url: s.contact.state === 'found' ? s.contact.url : s.home.url,
      };
}
// Gifts, hidden items and layout placeholders live in the same list as real products.
const NOT_FOR_SALE =
  /\b(?:content|gwp|gift with purchase|free gift|hidden|sample|insurance|shipping protection|gift ?card)\b/i;
const TEST_ITEM = /\btest (?:product|item)\b|\bdo not (?:buy|order)\b/i;
const wellFormed = ps =>
  ps?.filter(p => p && Array.isArray(p.variants) && p.variants.length && typeof p.title === 'string') ?? null;
export const sellable = ps =>
  wellFormed(ps)?.filter(
    p =>
      !TEST_ITEM.test(p.title) &&
      !NOT_FOR_SALE.test([p.product_type, ...[].concat(p.tags ?? [])].join(' ')) &&
      !/^content:/i.test(p.title),
  ) ?? null;
const products = s => sellable(s.products);
const pagesWithData = s =>
  (s.productPages ?? []).filter(p => p.state === 'found' && Array.isArray(p.product?.variants));
const feedText = s =>
  (products(s) ?? []).map(p => ({
    url: `${s.origin}/products/${p.handle}`,
    text: p.title + ' — ' + String(p.body_html ?? '').replace(/<[^>]+>/g, ' '),
  }));
function productCheck(s, bad, make) {
  const ps = products(s);
  if (!ps?.length) return null;
  const hits = ps.filter(bad);
  return (
    !hits.length || {
      ...make(hits.length),
      evidence: hits.slice(0, 5).map(p => ({ url: `${s.origin}/products/${p.handle}`, quote: p.title })),
    }
  );
}

export const CHECK_IDS = CHECKS.map(c => c[0]);
const ORDER = { critical: 0, warning: 1, info: 2 };
/** `skip`: ids of findings a person reviewed and judged fine. */
export function audit(s, { skip = [] } = {}) {
  if (!s.reachable)
    return {
      ok: false,
      error:
        s.error === 'robots'
          ? 'This store asks automated visitors not to read it. Only its owner can authorise a scan.'
          : /ENOTFOUND|EAI_AGAIN/.test(s.error ?? '')
            ? 'No website was found at that address. Check the spelling.'
            : `The store could not be opened (${s.error ?? 'HTTP ' + s.home.status}).`,
    };
  const findings = [],
    passed = [],
    unknown = [];
  for (const [id, area, severity, label, src, fn] of CHECKS) {
    if (s.passworded && !['https', 'password'].includes(id)) {
      unknown.push({ id, area, label });
      continue;
    }
    const r = fn(s);
    if (r === true) passed.push({ id, area, label });
    else if (r === null) unknown.push({ id, area, label });
    else if (skip.includes(id)) passed.push({ id, area, label: label + ' (checked by hand)' });
    else
      findings.push({
        id,
        area,
        severity,
        confirm: CONFIRM.has(id),
        source: SOURCES[src],
        why: '',
        ...r,
        evidence: r.evidence ?? (r.url ? [{ url: r.url, quote: '' }] : []),
      });
  }
  findings.sort((a, b) => ORDER[a.severity] - ORDER[b.severity]);
  const count = k => findings.filter(f => f.severity === k).length;
  const checked = findings.length + passed.length;
  return {
    ok: true,
    store: s.origin,
    scannedAt: s.scannedAt,
    isShopify: s.isShopify,
    lang: s.lang,
    score: Math.max(0, 100 - findings.reduce((n, f) => n + weight(f), 0)),
    // Without the core policies a score would look better than what is known.
    risk:
      checked < CHECKS.length / 2 ||
      ['refund', 'shipping', 'privacy'].every(k => unknown.some(u => u.id === k + '-exists'))
        ? 'Incomplete'
        : count('critical')
          ? 'High'
          : findings.filter(f => f.severity === 'warning' && !f.confirm).length >= 2 || count('warning') >= 4
            ? 'Medium'
            : 'Low',
    counts: {
      critical: count('critical'),
      warning: count('warning'),
      info: count('info'),
      passed: passed.length,
      unknown: unknown.length,
    },
    coverage: { products: s.products?.length ?? null, pages: s.productPages?.length ?? 0 },
    findings,
    passed,
    unknown,
  };
}

export const MANUAL = [
  'Legal business name, address, phone and email match Merchant Center exactly.',
  'Identity verification in Merchant Center is complete.',
  'A test order reaches payment without price rises or surprise fees, as a guest, on mobile.',
  'Shipping cost and time at checkout match Merchant Center shipping settings.',
  'Return policy in Merchant Center matches the one on the site.',
  'Feed price, currency, language and stock match each landing page for the target country.',
  'The address shown is a real place of business, not a virtual office, and shipping origin is stated truthfully.',
  'You hold rights or authorisation for every brand, image, badge and review shown.',
];
