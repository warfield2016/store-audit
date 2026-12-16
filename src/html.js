const ENT = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
  copy: '©',
  reg: '®',
  trade: '™',
  hellip: '…',
};
export const decode = s =>
  s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => {
    if (e[0] !== '#') return ENT[e.toLowerCase()] ?? m;
    const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
  });
export const escape = s =>
  String(s ?? '').replace(
    /[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );

export const toText = html =>
  decode(
    html
      // Scripts go first: a "<!--" inside one would otherwise swallow its closing tag.
      .replace(/<(script|style)(?=[\s>])[\s\S]*?<\/\1\s*>/gi, ' ')
      .replace(/<(noscript|template|svg)(?=[\s>])[\s\S]*?<\/\1\s*>/gi, ' ') // not <svg-icon> and friends
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<head(?=[\s>])[\s\S]*?<\/head\s*>/i, ' ')
      .replace(/<\/(p|div|li|h[1-6]|tr|section|footer|address)>|<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[ \t ]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();

const attr = (tag, name) => {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  return m ? decode(m[1] ?? m[2] ?? m[3] ?? '') : '';
};

export function links(html, base) {
  const out = [];
  const body = html
    .replace(/<(script|style|template)(?=[\s>])[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');
  for (const m of body.matchAll(/<a(?=\s)([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
    const href = attr(' ' + m[1], 'href').trim();
    if (!href) continue;
    const text = toText(m[2]).replace(/\s+/g, ' ') || attr(' ' + m[1], 'aria-label');
    if (/^(mailto|tel):/i.test(href)) {
      out.push({ href, text });
      continue;
    }
    try {
      const u = new URL(href, base);
      if (/^https?:$/.test(u.protocol)) {
        u.hash = '';
        out.push({ href: u.href, text });
      }
    } catch {
      /* unusable link */
    }
  }
  return out;
}

export const lang = html => (html.match(/<html\b[^>]*\blang=["']?([a-z-]+)/i)?.[1] ?? '').toLowerCase();

export function jsonLd(html) {
  const out = [];
  const walk = n => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (n && typeof n === 'object') {
      out.push(n);
      Object.values(n).forEach(walk);
    }
  };
  for (const m of html.matchAll(/<script\b[^>]*type=["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script\s*>/gi)) {
    try {
      walk(JSON.parse(m[1].trim()));
    } catch {
      /* malformed block */
    }
  }
  return out;
}
export const isType = (n, t) => [].concat(n['@type'] ?? []).some(x => t.includes(x));
