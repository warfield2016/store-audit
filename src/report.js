import { escape as h } from './html.js';
import { MANUAL } from './rules.js';

export const BRAND = process.env.BRAND || 'Store Audit';
const safeUrl = u => (/^https?:\/\//i.test(u ?? '') ? u : null);
const a = (u, t) =>
  safeUrl(u) ? `<a href="${h(u)}" rel="noopener nofollow" target="_blank">${h(t ?? u)}</a>` : h(t ?? '');
const SEV = { critical: 'Critical', warning: 'Warning', info: 'Minor' };

const CSS = `
:root{--ink:#1c2a2e;--mute:#5c6b70;--line:#d5ddde;--paper:#fff;--bg:#eef2f1;--crit:#a82a1c;--warn:#8a5a00;--info:#3d5a80;--ok:#1f6b45;--act:#14505c}
@media (prefers-color-scheme:dark){:root{--ink:#e6eceb;--mute:#9fb0b3;--line:#34444a;--paper:#1a2529;--bg:#11191c;--crit:#ff9385;--warn:#f0c060;--info:#a5c4ec;--ok:#7fd0a3;--act:#7cc5d3}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 ui-sans-serif,system-ui,"Segoe UI",sans-serif}
main{max-width:760px;margin:0 auto;padding:32px 20px 64px}a{color:var(--act)}h1{font-size:clamp(28px,5vw,40px);line-height:1.12;letter-spacing:-.02em;margin:0 0 12px;text-wrap:balance}
h2{font-size:20px;margin:36px 0 8px}h3{font-size:17px;margin:0 0 4px}p{margin:0 0 10px}.mute{color:var(--mute)}.small{font-size:14px}
.top{font-weight:650;margin-bottom:36px}.sheet{background:var(--paper);border:1px solid var(--line);border-radius:6px;padding:24px}
form.scan{display:grid;gap:14px}input[type=text]{width:100%;font:inherit;padding:12px;border:1px solid var(--mute);border-radius:4px;background:var(--bg);color:var(--ink)}
button,.btn{font:inherit;font-weight:650;background:var(--act);color:var(--paper);border:0;border-radius:4px;padding:12px 20px;cursor:pointer;display:inline-block;text-decoration:none}button:disabled{opacity:.6;cursor:wait}
:focus-visible{outline:3px solid var(--act);outline-offset:2px}label.ck{display:flex;gap:10px;align-items:flex-start;font-size:15px}label.ck input{margin-top:5px}
.score{display:flex;gap:24px;align-items:center;flex-wrap:wrap}.num{font-size:64px;font-weight:700;line-height:1;font-variant-numeric:tabular-nums}.err{color:var(--crit)}
.f{border-top:1px solid var(--line);padding:16px 0;break-inside:avoid;overflow-wrap:anywhere}.tag{font-size:13px;font-weight:700}.critical{color:var(--crit)}.warning{color:var(--warn)}.info{color:var(--info)}.ok{color:var(--ok)}
blockquote{margin:8px 0;padding:8px 12px;background:var(--bg);border-radius:4px;font-size:14px}ul{padding-left:20px;margin:6px 0}
@media print{body{background:#fff}.noprint{display:none}main{padding:0}.sheet{border:0;padding:0}}`;

const DISCLAIMER =
  'Automated check of public pages. It can miss issues or flag things that are fine. The score is ours, not Google’s. Google alone decides on suspensions and reinstatement. Not affiliated with Google or Shopify. Not legal advice.';
export const layout = (title, body) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${h(title)}</title><style>${CSS}</style></head><body><main><div class="top">${h(BRAND)}</div>${body}<p class="small mute" style="margin-top:36px">${DISCLAIMER}</p></main></body></html>`;

export const landing = (error = '', value = '') =>
  layout(
    `${BRAND}: Merchant Center check`,
    `
<h1>Find what could get your Shopify store suspended from Google Shopping</h1>
<p class="mute">We read your public pages and compare them with Google’s Merchant Center policies. The score is free and takes about a minute.</p>
<div class="sheet"><form class="scan" method="post" action="/scan">
${error ? `<p class="err" role="alert" style="margin:0">${h(error)}</p>` : ''}
<label>Store address<input type="text" name="store" placeholder="yourstore.com" autocomplete="url" required maxlength="300" value="${h(value)}"></label>
<label class="ck"><input type="checkbox" name="owner" value="yes" required><span>I own this store or have its owner’s permission to scan it.</span></label>
<div><button>Check my store</button></div></form></div>
<script src="/app.js" defer></script>`,
  );

const finding =
  f => `<section class="f"><h3>${h(f.title)}</h3><p class="small"><span class="tag ${f.severity}">${SEV[f.severity]}</span>${f.confirm ? ' (confirm by hand)' : ''} · ${h(f.area)} · ${f.source.url ? a(f.source.url, f.source.label) : h(f.source.label)}</p>
${f.why ? `<p>${h(f.why)}</p>` : ''}<p><strong>Fix:</strong> ${h(f.fix)}</p>
${f.evidence
  .filter(Boolean)
  .map(e => `<blockquote>${e.quote ? h(e.quote) + '<br>' : ''}${a(e.url)}</blockquote>`)
  .join('')}</section>`;
const list = xs => `<ul class="small">${xs.map(x => `<li>${h(x.label)}</li>`).join('')}</ul>`;

export function report(r, { full = false, payUrl = null } = {}) {
  const c = r.counts;
  const head = `<h1>${h(new URL(r.store).hostname)}</h1><p class="mute small">Checked ${h(r.scannedAt.slice(0, 16).replace('T', ' '))} UTC · ${r.coverage.products == null ? 'product list not readable' : `${r.coverage.products} products in the list, ${r.coverage.pages} pages opened`}</p>
<div class="sheet"><div class="score">${r.risk === 'Incomplete' ? '' : `<div class="num" aria-label="Score ${r.score} out of 100">${r.score}</div>`}<div><h3>${r.risk === 'Incomplete' ? 'Too little could be checked to score' : { High: 'Critical issues to fix first', Medium: 'Several issues to fix', Low: 'Few issues found' }[r.risk]}</h3>
<p style="margin:0"><span class="critical">${c.critical} critical</span> · <span class="warning">${c.warning} warnings</span> · <span class="info">${c.info} minor</span> · <span class="ok">${c.passed} passed</span> · ${c.unknown} not checkable</p></div></div>
${r.isShopify ? '' : '<p class="err" style="margin:14px 0 0">This does not look like a Shopify store, so some checks may not apply.</p>'}${r.lang && !r.lang.startsWith('en') ? '<p style="margin:14px 0 0">Wording checks only work in English and were skipped.</p>' : ''}</div>`;
  if (!full) {
    const [first, ...rest] = r.findings;
    return layout(
      `Result for ${r.store}`,
      head +
        (first
          ? `<h2>Most serious issue</h2>${finding(first)}`
          : '<h2>No issues found</h2><p>Everything this scan could check passed.</p>') +
        (rest.length
          ? `<h2>${rest.length} more in the full report</h2><div class="sheet"><p>Each one with the page it is on, the wording found, the policy behind it and how to fix it.</p>${payUrl ? `<a class="btn" href="${h(payUrl)}">Get the full report</a>` : '<p class="mute" style="margin:0">Checkout is not connected yet.</p>'}</div>`
          : '') +
        '<p style="margin-top:24px"><a href="/">Check another store</a></p>',
    );
  }
  return layout(
    `Audit of ${r.store}`,
    head +
      `<h2>Issues</h2>${r.findings.map(finding).join('') || '<p>None found.</p>'}
<h2>Check these by hand</h2><p class="mute small">No outside scan can see them, and they often decide an appeal.</p><ul>${MANUAL.map(m => `<li>${h(m)}</li>`).join('')}</ul>
<h2>Passed</h2>${list(r.passed)}<h2>Not checkable</h2><p class="mute small">Blocked, loaded by script, not in English, or not enough data. These are not failures.</p>${list(r.unknown)}`,
  );
}
