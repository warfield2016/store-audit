// Manual audits: node src/cli.js store.com [--owner]   → writes reports/<host>.html
import fs from 'node:fs';
import { crawl } from './crawl.js';
import { audit, CHECK_IDS } from './rules.js';
import { report } from './report.js';

const args = process.argv.slice(2),
  target = args.find(x => !x.startsWith('--'));
const skip = args
  .filter(x => x.startsWith('--skip='))
  .flatMap(x => x.slice(7).split(','))
  .filter(Boolean);
const bad = skip.filter(x => !CHECK_IDS.includes(x));
if (bad.length) {
  console.error('Unknown check: ' + bad.join(', '));
  process.exit(2);
}
if (!target) {
  console.error(
    'Usage: npm run audit -- store.com [--owner] [--skip=id,id]\n--skip: findings you checked by hand and found fine.\n--owner: the store owner authorised this scan, so robots.txt does not limit it.',
  );
  process.exit(2);
}
try {
  const r = audit(await crawl(target, { owner: args.includes('--owner') }), { skip });
  if (!r.ok) {
    console.error(r.error);
    process.exit(1);
  }
  fs.mkdirSync('reports', { recursive: true });
  const file = `reports/${new URL(r.store).hostname}.html`;
  fs.writeFileSync(file, report(r, { full: true }));
  console.log(
    `${r.store}  ${r.risk === 'Incomplete' ? 'incomplete' : r.score + '/100'}  ${r.risk}  ${JSON.stringify(r.counts)}`,
  );
  for (const f of r.findings) console.log(`  [${f.severity}] ${f.id}: ${f.title}`);
  if (r.unknown.length) console.log('  not checkable: ' + r.unknown.map(u => u.id).join(', '));
  console.log('Report: ' + file);
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
