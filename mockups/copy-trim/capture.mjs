// Capture current LUMEN and the copy-trimmed version at 1600x1000.
// Only explanatory copy is removed; controls, KPIs, fields and table data stay intact.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, sleep } from './cdp.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const BEFORE = join(HERE, 'assets', 'before');
mkdirSync(BEFORE, { recursive: true });
const TRIM = readFileSync(join(HERE, 'trim-pages.js'), 'utf8');
const PAGES = [
  { key: 'instances', file: '01-instances', route: '?tab=instances', wait: 5200 },
  { key: 'firewalls', file: '02-firewalls', route: '?tab=firewalls', wait: 5200 },
  { key: 'loadbalancer-create', file: '03-loadbalancer-create', route: '?tab=nodebalancers', wait: 4800, openLb: true, waitForm: 3000, focusCert: true },
  { key: 'kubernetes-create', file: '04-kubernetes-create', route: '?tab=lke', wait: 4800, openLke: true, waitForm: 2800 },
];
const session = await launch({ port: 9333, width: 1600, height: 1000 });
const metrics = { capturedAt: new Date().toISOString(), viewport: { width: 1600, height: 1000 }, pages: {} };
function pageFunction(fn) { return `(${fn.toString()})()`; }
function scrollCertFunction() {
  const target = document.querySelector('.lbcertsec');
  if (!target) throw new Error('certificate section missing');
  const candidates = [...document.querySelectorAll('*')].filter(el => {
    const st = getComputedStyle(el);
    return el.scrollHeight > el.clientHeight + 30 && /(auto|scroll)/.test(st.overflowY) && el.contains(target);
  });
  const scroller = candidates[candidates.length - 1] || document.scrollingElement;
  const y = target.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - 92;
  scroller.scrollTop = Math.max(0, y);
  return { scroller: scroller.className || scroller.tagName, scrollTop: scroller.scrollTop, targetTop: Math.round(target.getBoundingClientRect().top) };
}
try {
  console.log('login:', await session.login());
  const measure = async () => session.cdp.eval(`(() => { const t = (document.body.innerText || '').replace(/\\s+/g, ''); return { chars: t.length, text: t }; })()`);
  async function load(page) {
    await session.goto(page.route, page.wait);
    if (page.openLb) {
      const clicked = await session.cdp.eval(`(() => { const b = document.querySelector('.nb-createbar .btn.p'); if (!b) return false; b.click(); return true; })()`);
      if (!clicked) throw new Error('create load balancer button missing');
      await sleep(page.waitForm);
    }
    if (page.openLke) {
      const clicked = await session.cdp.eval(`(() => { const bs = [...document.querySelectorAll('.lke-app button, .main button')]; const b = bs.find(x => (x.innerText || '').trim() === '创建集群'); if (!b) return false; b.click(); return true; })()`);
      if (!clicked) throw new Error('create cluster button missing');
      await sleep(page.waitForm);
    }
    if (page.focusCert) {
      // The real create view ends just below a 1000px viewport. Extra scroll room lets
      // both captures frame the same HTTPS section without changing its rendered layout.
      await session.cdp.eval(`(() => { const s = document.createElement('style'); s.textContent = '.lbcreate { padding-bottom: 720px !important; }'; document.head.appendChild(s); return true; })()`);
      console.log('scroll before:', await session.cdp.eval(pageFunction(scrollCertFunction)));
    }
    await session.cdp.eval('document.fonts.ready.then(() => true)');
    await sleep(300);
  }
  for (const page of PAGES) {
    await load(page);
    const before = await measure();
    const beforeFile = join(BEFORE, page.key + '.png');
    await session.shot(beforeFile);
    copyFileSync(beforeFile, join(HERE, page.file + '-before.png'));
    console.log('before', page.key, before.chars);

    if (!(await session.cdp.eval('!!window.__copyTrim'))) await session.cdp.eval(TRIM);
    const audit = await session.cdp.eval(`window.__copyTrim.apply(${JSON.stringify(page.key)})`);
    if (page.focusCert) console.log('scroll after:', await session.cdp.eval(pageFunction(scrollCertFunction)));
    await sleep(350);
    const after = await measure();
    const afterFile = join(HERE, page.file + '-after.png');
    await session.shot(afterFile);
    const removed = before.chars - after.chars;
    console.log('after ', page.key, after.chars, 'removed', removed, 'items', audit.items.length);
    metrics.pages[page.key] = {
      file: page.file,
      route: page.route,
      state: page.openLb ? '创建负载均衡 · HTTPS 终止' : page.openLke ? '创建 Kubernetes 集群 · 第一步' : '默认列表页',
      beforeChars: before.chars,
      afterChars: after.chars,
      removedChars: removed,
      reductionPct: +(100 * removed / before.chars).toFixed(1),
      items: audit.items,
    };
  }
  const totals = Object.values(metrics.pages).reduce((acc, p) => ({
    before: acc.before + p.beforeChars,
    after: acc.after + p.afterChars,
    removed: acc.removed + p.removedChars,
    items: acc.items + p.items.length,
  }), { before: 0, after: 0, removed: 0, items: 0 });
  metrics.total = { ...totals, reductionPct: +(100 * totals.removed / totals.before).toFixed(1) };
  writeFileSync(join(HERE, 'assets', 'copy-metrics.json'), JSON.stringify(metrics, null, 2));
  console.log('TOTAL', metrics.total);
} finally {
  await session.close();
}
