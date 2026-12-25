// Measure visible copy on before (running app) and after (static mock) pages.
// Usage: node measure-text.mjs   (app on :18080, demo accounts loaded)
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const APP = 'http://127.0.0.1:18080/';
const PORT = 9231;
const PROFILE = mkdtempSync(join(tmpdir(), 'lumen-concise-measure-'));
const sleep = ms => new Promise(r => setTimeout(r, ms));

class CDP {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map();
    ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id); this.pending.delete(msg.id);
        msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
      }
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

const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`, '--window-size=1600,1000', '--hide-scrollbars', '--force-device-scale-factor=1', '--disable-gpu', '--no-first-run', '--disable-extensions', '--disable-background-networking', 'about:blank'], { stdio: 'ignore' });
try {
  let target;
  for (let i = 0; i < 60; i++) {
    try { const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); target = list.find(t => t.type === 'page'); if (target) break; } catch {}
    await sleep(250);
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  const cdp = new CDP(ws);
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
  const stat = async () => cdp.eval(`(() => { const text = document.body.innerText.replace(/\\s+/g, ''); const lines = document.body.innerText.split(/\\n/).map(s => s.trim()).filter(Boolean).length; const visible = [...document.querySelectorAll('body *')].filter(el => { const s = getComputedStyle(el); const r = el.getBoundingClientRect(); return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight; }).length; return { chars: text.length, lines, visibleBoxes: visible }; })()`);
  async function live(name, tab, wait = 6200, click = null) {
    await cdp.send('Page.navigate', { url: APP + '?tab=' + tab });
    await sleep(wait);
    if (click) {
      await cdp.eval(`(() => { const els = [...document.querySelectorAll('*')].filter(e => e.children.length === 0 && (e.textContent || '').trim() === ${JSON.stringify(click)}); (els[0]?.closest('tr') || els[0])?.click(); })()`);
      await sleep(4500);
    }
    return await stat();
  }
  await cdp.send('Page.navigate', { url: APP + 'login.html' }); await sleep(700);
  await cdp.eval(`fetch('/api/auth/login', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'admin',password:'ConcisePass#2026'})}).then(r=>r.status)`);
  const out = { capturedAt: new Date().toISOString(), viewport: '1600x1000', method: 'document.body.innerText; whitespace removed', pages: {} };
  out.pages.overview = { before: await live('overview', 'overview') };
  out.pages.instances = { before: await live('instances', 'instances') };
  out.pages.kubernetes = { before: await live('kubernetes', 'lke', 6200, 'prod-k8s') };
  out.pages.billing = { before: await live('billing', 'billing') };
  const after = { overview: '01-overview-after.html', instances: '02-instances-after.html', kubernetes: '03-kubernetes-after.html', billing: '04-billing-after.html' };
  for (const [key, file] of Object.entries(after)) {
    await cdp.send('Page.navigate', { url: pathToFileURL(join(HERE, file)).href });
    await sleep(1200);
    out.pages[key].after = await stat();
  }
  for (const [key, p] of Object.entries(out.pages)) {
    p.reductionPct = Math.round((1 - p.after.chars / p.before.chars) * 1000) / 10;
    p.lineReductionPct = Math.round((1 - p.after.lines / p.before.lines) * 1000) / 10;
    console.log(key.padEnd(11), 'chars', p.before.chars, '->', p.after.chars, `(-${p.reductionPct}%)`, ' lines', p.before.lines, '->', p.after.lines, `(-${p.lineReductionPct}%)`, ' boxes', p.before.visibleBoxes, '->', p.after.visibleBoxes);
  }
  const outDir = join(HERE, 'assets'); mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'text-metrics.json'), JSON.stringify(out, null, 2) + '\n');
  ws.close();
} finally {
  chrome.kill(); await sleep(350); rmSync(PROFILE, { recursive: true, force: true });
}
