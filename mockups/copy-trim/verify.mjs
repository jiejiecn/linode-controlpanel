// Smoke-check the offline gallery, tabs, slider and all rendered boards.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { launch, sleep } from './cdp.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const metrics = JSON.parse(readFileSync(join(HERE, 'assets', 'copy-metrics.json'), 'utf8'));
const report = { checks: [], metrics: metrics.total };
const s = await launch({ width: 1600, height: 1100, port: 9325 });
try {
  await s.cdp.send('Page.navigate', { url: pathToFileURL(join(HERE, 'index.html')).href });
  await sleep(1400);
  const initial = await s.cdp.eval(`(() => ({
    images: [...document.images].map(i => ({ src: i.getAttribute('src'), ok: i.complete && i.naturalWidth > 0 })),
    tabs: document.querySelectorAll('.page-tab').length,
    stat: document.getElementById('page-stat').textContent,
  }))()`);
  report.checks.push({ name: 'gallery images load', ok: initial.images.every(i => i.ok), images: initial.images.length });
  report.checks.push({ name: 'four page tabs', ok: initial.tabs === 4 });
  report.checks.push({ name: 'initial metric', ok: initial.stat === '−27 字' });

  const switched = await s.cdp.eval(`(() => {
    const tabs = [...document.querySelectorAll('.page-tab')];
    tabs[2].click();
    const slider = document.getElementById('slider');
    slider.value = '72'; slider.dispatchEvent(new Event('input', { bubbles: true }));
    return {
      src: document.getElementById('after-img').getAttribute('src'),
      stat: document.getElementById('page-stat').textContent,
      split: document.getElementById('stage').style.getPropertyValue('--split'),
      insights: document.querySelectorAll('.insight').length,
      compare: document.getElementById('link-compare').getAttribute('href'),
      source: document.getElementById('link-source').getAttribute('href'),
    };
  })()`);
  report.checks.push({ name: 'tab switch updates page', ok: switched.src === '03-loadbalancer-create-after.png' && switched.stat === '−703 字' && switched.compare === 'compare-03-loadbalancer-create.png' });
  report.checks.push({ name: 'slider moves split', ok: switched.split === '72%' });
  report.checks.push({ name: 'source link points to PNG', ok: switched.source === '03-loadbalancer-create-after.png' });
  report.checks.push({ name: 'three insights per page', ok: switched.insights === 3 });
  await s.shot(join(HERE, 'assets', 'gallery-screen.png'));

  for (const name of ['00-design-board', 'compare-01-instances', 'compare-02-firewalls', 'compare-03-loadbalancer-create', 'compare-04-kubernetes-create']) {
    await s.cdp.send('Page.navigate', { url: pathToFileURL(join(HERE, name + '.html')).href });
    await sleep(900);
    const ok = await s.cdp.eval(`(() => [...document.images].every(i => i.complete && i.naturalWidth > 0))()`);
    report.checks.push({ name: name + ' images load', ok });
  }
  report.ok = report.checks.every(c => c.ok);
  writeFileSync(join(HERE, 'assets', 'verification.json'), JSON.stringify(report, null, 2));
  console.log(report.checks.map(c => (c.ok ? 'PASS ' : 'FAIL ') + c.name).join('\n'));
  if (!report.ok) process.exitCode = 1;
} finally {
  await s.close();
}
