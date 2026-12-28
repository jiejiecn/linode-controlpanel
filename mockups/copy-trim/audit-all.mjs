// Scan every main LUMEN route for visible explanatory copy candidates.
// This is evidence for the page-by-page audit; final judgement stays manual.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, sleep } from './cdp.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'assets', 'audit-all');
mkdirSync(OUT, { recursive: true });
const PAGES = [
  ['overview', '?tab=overview'], ['instances', '?tab=instances'], ['boot', '?tab=boot'],
  ['nodebalancers', '?tab=nodebalancers'], ['volumes', '?tab=volumes'], ['lke', '?tab=lke'],
  ['images', '?tab=images'], ['credentials', '?tab=credentials'], ['vpcs', '?tab=vpcs'],
  ['firewalls', '?tab=firewalls'], ['reservedips', '?tab=reservedips'], ['domains', '?tab=domains'],
  ['placementgroups', '?tab=placementgroups'], ['events', '?tab=events'], ['maintenance', '?tab=maintenance'],
  ['tickets', '?tab=tickets'], ['billing', '?tab=billing'], ['transfer', '?tab=transfer'],
];
function collectCopy() {
  const clean = s => (s || '').replace(/\s+/g, ' ').trim();
  const main = document.querySelector('.main') || document.body;
  const sel = 'small,p,.hint,.sub,.desc,.note,.footnote,.foot,.mxfoot,.kleg,.meta,.dim,.mute,.table-foot,.cm,.tl,.form-hint,.rp-foot,.rp-note,.empty-state>div,.sec-title p,.lbsec-head .desc,.bar .dim,.subline,.copy,.lbc-foot';
  const seen = new Set();
  const items = [];
  for (const el of main.querySelectorAll(sel)) {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') continue;
    const text = clean(el.innerText);
    if (text.length < 2 || text.length > 320) continue;
    if (el.children.length && [...el.children].some(ch => clean(ch.innerText) === text)) {
      // keep the smallest node carrying the full sentence
      if ([...el.children].some(ch => clean(ch.innerText).includes(text))) continue;
    }
    const key = clean(el.className) + '|' + text;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ tag: el.tagName, cls: typeof el.className === 'string' ? el.className : '', text: text.slice(0, 320) });
    if (items.length >= 160) break;
  }
  const subtitle = clean(main.querySelector('.lum-page-title > p')?.innerText);
  return { title: clean(main.querySelector('.lum-page-title h1')?.innerText || main.querySelector('h1')?.innerText || ''), subtitle, visibleChars: clean(document.body.innerText).replace(/\s+/g, '').length, items };
}
const s = await launch({ port: 9334, width: 1600, height: 1000 });
try {
  console.log('login:', await s.login());
  const out = {};
  for (const [name, route] of PAGES) {
    await s.goto(route, 5000);
    const data = await s.cdp.eval(`(${collectCopy.toString()})()`);
    data.route = route;
    out[name] = data;
    await s.shot(join(OUT, name + '.png'));
    console.log(name, 'chars=', data.visibleChars, 'candidates=', data.items.length);
  }
  // Form states that live behind buttons.
  await s.goto('?tab=nodebalancers', 4500);
  await s.cdp.eval(`document.querySelector('.nb-createbar .btn.p')?.click()`);
  await sleep(3200);
  out['lb-create'] = await s.cdp.eval(`(${collectCopy.toString()})()`);
  out['lb-create'].route = '?tab=nodebalancers → 创建负载均衡';
  await s.shot(join(OUT, 'lb-create.png'));
  await s.goto('?tab=lke', 4500);
  await s.cdp.eval(`([...document.querySelectorAll('button')].find(b => (b.innerText||'').trim() === '创建集群'))?.click()`);
  await sleep(3000);
  out['lke-create'] = await s.cdp.eval(`(${collectCopy.toString()})()`);
  out['lke-create'].route = '?tab=lke → 创建集群';
  await s.shot(join(OUT, 'lke-create.png'));
  writeFileSync(join(OUT, 'candidates.json'), JSON.stringify(out, null, 2));
  console.log('wrote', Object.keys(out).length, 'pages');
} finally {
  await s.close();
}
