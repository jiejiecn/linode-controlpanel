// Headless visual/prototype verification for the concise LUMEN mockups.
// Usage: node verify.mjs
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9233;
const PROFILE = mkdtempSync(join(tmpdir(), 'lumen-concise-verify-'));
const sleep = ms => new Promise(r => setTimeout(r, ms));

class CDP {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map(); this.events = [];
    ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id); this.pending.delete(msg.id);
        msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
      } else if (msg.method) this.events.push(msg);
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject }); this.ws.send(JSON.stringify({ id, method, params })); });
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  }
}

const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`, '--window-size=1440,1250', '--hide-scrollbars', '--force-device-scale-factor=1', '--disable-gpu', '--no-first-run', '--disable-extensions', '--disable-background-networking', '--allow-file-access-from-files', 'about:blank'], { stdio: 'ignore' });
const result = { captionedAt: new Date().toISOString(), passed: [], failed: [] };
const pass = m => { result.passed.push(m); console.log('PASS', m); };
const fail = m => { result.failed.push(m); console.log('FAIL', m); };
try {
  let target;
  for (let i = 0; i < 60; i++) {
    try { const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); target = list.find(t => t.type === 'page'); if (target) break; } catch {}
    await sleep(250);
  }
  if (!target) throw new Error('Chrome CDP did not start');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  const cdp = new CDP(ws);
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1250, deviceScaleFactor: 1, mobile: false });

  await cdp.send('Page.navigate', { url: pathToFileURL(join(HERE, 'index.html')).href });
  await sleep(1500);
  const initial = await cdp.eval(`({ title: document.title, images: [...document.images].filter(i => i.getAttribute('src')).map(i => [i.getAttribute('src'), i.naturalWidth]), tabs: document.querySelectorAll('.page-tab').length, insights: document.querySelectorAll('.insight').length })`);
  initial.images.every(([, w]) => w > 0) ? pass('gallery images load') : fail('gallery images missing');
  initial.tabs === 4 ? pass('4 page tabs rendered') : fail('tab count ' + initial.tabs);
  initial.insights === 3 ? pass('3 insight cards on first page') : fail('insight count ' + initial.insights);

  const tabs = [];
  for (let i = 0; i < 4; i++) {
    await cdp.eval(`document.querySelectorAll('.page-tab')[${i}].click()`);
    await sleep(220);
    tabs.push(await cdp.eval(`({ active: document.querySelector('.page-tab.on').innerText.replace(/\\s+/g,' '), after: document.getElementById('after-img').getAttribute('src'), loaded: document.getElementById('after-img').naturalWidth > 0, split: getComputedStyle(document.getElementById('stage')).getPropertyValue('--split').trim(), insights: [...document.querySelectorAll('.insight h3')].map(e => e.textContent) })`));
  }
  tabs.every(t => t.loaded) ? pass('all four after images load via tabs') : fail('tab image load');
  tabs.map(t => t.after).join('|') === '01-overview-after.png|02-instances-after.png|03-kubernetes-after.png|04-billing-after.png' ? pass('tabs switch correct after images') : fail('tab image mapping ' + JSON.stringify(tabs.map(t => t.after)));
  tabs.every(t => t.split === '50%') ? pass('split resets to 50% on page switch') : fail('split reset ' + JSON.stringify(tabs.map(t => t.split)));
  tabs.every(t => t.insights.length === 3) ? pass('all tabs have three insights') : fail('tab insights missing');

  // drag test on first tab
  await cdp.eval(`document.querySelectorAll('.page-tab')[0].click()`); await sleep(220);
  const rect = await cdp.eval(`(() => { const r = document.getElementById('stage').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
  const y = Math.min(rect.y + 180, 1100);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x + rect.w * 0.5, y, button: 'left', buttons: 1, clickCount: 1 });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rect.x + rect.w * 0.74, y, button: 'left', buttons: 1 });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x + rect.w * 0.74, y, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(150);
  const dragged = await cdp.eval(`({ split: getComputedStyle(document.getElementById('stage')).getPropertyValue('--split').trim(), slider: document.getElementById('slider').value })`);
  const val = parseFloat(dragged.split);
  (val > 66 && val < 82) ? pass('pointer drag updates split (' + dragged.split + ')') : fail('drag split ' + JSON.stringify(dragged));

  // checklist links exist
  const hrefs = await cdp.eval(`[...document.querySelectorAll('a[href]')].map(a => a.getAttribute('href')).filter(h => !h.startsWith('#'))`);
  const missing = [...new Set(hrefs)].filter(h => !existsSync(join(HERE, h)));
  missing.length === 0 ? pass('all gallery links resolve to files') : fail('missing links: ' + missing.join(', '));

  // full-page preview for review
  await cdp.send('Page.navigate', { url: pathToFileURL(join(HERE, 'index.html')).href }); await sleep(1400);
  const layout = await cdp.eval(`({ w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight })`);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: Math.max(1250, layout.h), deviceScaleFactor: 1, mobile: false });
  await sleep(350);
  const full = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  mkdirSync(join(HERE, 'assets'), { recursive: true });
  writeFileSync(join(HERE, 'assets', 'gallery-full.png'), Buffer.from(full.data, 'base64'));
  result.gallery = { title: initial.title, linksChecked: [...new Set(hrefs)].length, fullHeight: layout.h, drag: dragged };
  pass('gallery full-page screenshot saved');

  // Fixed-size after pages: must render inside 1600 × 1000, no JS exceptions
  const after = [['01-overview-after.html', 'overview'], ['02-instances-after.html', 'instances'], ['03-kubernetes-after.html', 'kube'], ['04-billing-after.html', 'billing']];
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
  for (const [file, key] of after) {
    await cdp.send('Page.navigate', { url: pathToFileURL(join(HERE, file)).href }); await sleep(550);
    const stat = await cdp.eval(`(() => { const body = document.body; const overflow = [...document.querySelectorAll('body *')].filter(el => { const s = getComputedStyle(el); const r = el.getBoundingClientRect(); return s.position !== 'fixed' && (s.display !== 'none') && r.width > 0 && r.height > 0 && (r.right > 1601 || r.bottom > 1001) && !el.closest('svg'); }).slice(0, 6).map(el => el.className || el.tagName); return { innerW: innerWidth, innerH: innerHeight, scrollW: document.documentElement.scrollWidth, scrollH: document.documentElement.scrollHeight, mainText: body.innerText.replace(/\\s+/g, '').length, overflow, topbar: !!document.querySelector('.lum-topbar .lum-brand'), icons: document.querySelectorAll('.lum-topbar svg').length }; })()`);
    (stat.scrollW <= 1600 && stat.scrollH <= 1000) ? pass(key + ': page fits 1600×1000') : fail(key + ': scroll ' + stat.scrollW + '×' + stat.scrollH);
    stat.topbar ? pass(key + ': topbar mounted') : fail(key + ': topbar missing');
    stat.overflow.length === 0 ? pass(key + ': no visible overflow') : fail(key + ': overflow ' + JSON.stringify(stat.overflow));
    result[key] = stat;
  }
  // JS errors recorded from start
  const errs = cdp.events.filter(e => e.method === 'Runtime.exceptionThrown' || (e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error'));
  errs.length === 0 ? pass('no JS exceptions or console errors') : fail('JS errors: ' + errs.length);
  result.failedN = result.failed.length; result.passedN = result.passed.length;
  writeFileSync(join(HERE, 'assets', 'verification.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(`\n${result.passedN} passed, ${result.failed.length} failed`);
  ws.close();
} catch (e) {
  console.error(e);
  try { writeFileSync(join(HERE, 'assets', 'verification.json'), JSON.stringify({ ...result, error: String(e) }, null, 2) + '\n'); } catch {}
  process.exitCode = 1;
} finally {
  chrome.kill(); await sleep(350); rmSync(PROFILE, { recursive: true, force: true });
}
