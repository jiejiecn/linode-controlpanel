// Capture the real, running LUMEN app as the "before" side of the comparison.
// Usage: node capture-before.mjs [outputDir]
// Requires: Chrome, and the local mock API + app already running on :18080.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const OUT = resolve(process.argv[2] || 'assets/before');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const APP = 'http://127.0.0.1:18080/';
const PORT = 9229;
const PROFILE = mkdtempSync(join(tmpdir(), 'lumen-before-cdp-'));
mkdirSync(OUT, { recursive: true });

const sleep = ms => new Promise(r => setTimeout(r, ms));

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression, awaitPromise = true) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  }
}

const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`,
  '--window-size=1600,1000', '--hide-scrollbars', '--force-device-scale-factor=1',
  '--disable-gpu', '--no-first-run', '--disable-extensions', '--disable-background-networking',
  'about:blank',
], { stdio: 'ignore' });

try {
  let target;
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      target = list.find(t => t.type === 'page');
      if (target) break;
    } catch {}
    await sleep(250);
  }
  if (!target) throw new Error('Chrome CDP did not start');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.addEventListener('open', resolve); ws.addEventListener('error', reject); });
  const cdp = new CDP(ws);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });

  async function goto(path, wait = 2400) {
    await cdp.send('Page.navigate', { url: APP + path });
    await sleep(wait);
  }
  async function shot(name) {
    const r = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
    const file = join(OUT, name + '.png');
    writeFileSync(file, Buffer.from(r.data, 'base64'));
    console.log('captured', file);
  }
  async function clickByText(selector, text) {
    return cdp.eval(`(() => { const els = [...document.querySelectorAll(${JSON.stringify(selector)})]; const el = els.find(e => (e.innerText || '').includes(${JSON.stringify(text)})); if (!el) return 'NOT FOUND'; el.click(); return el.innerText.trim().slice(0,120); })()`);
  }

  await goto('login.html', 800);
  const login = await cdp.eval(`fetch('/api/auth/login', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({username:'admin',password:'ConcisePass#2026'})}).then(r => r.status + ' ' + r.statusText)`);
  console.log('login:', login);

  await goto('?tab=overview', 6000);
  await shot('overview-before');

  await goto('?tab=instances', 6000);
  await shot('instances-before');

  await goto('?tab=lke', 6000);
  console.log('lke text:', (await cdp.eval('document.querySelector(".main")?.innerText.slice(0,1500) || document.body.innerText.slice(0,1000)')).slice(0,1500));
  await shot('lke-list-before');
  console.log('cluster target:', await cdp.eval(`(() => { const els = [...document.querySelectorAll('*')].filter(e => e.children.length === 0 && (e.textContent || '').trim() === 'prod-k8s'); return els.map(e => e.tagName + '.' + e.className + ' | ' + (e.closest('button,a,tr')?.outerHTML || '').slice(0,350)).join('\\n'); })()`));
  console.log('cluster click:', await cdp.eval(`(() => { const els = [...document.querySelectorAll('*')].filter(e => e.children.length === 0 && (e.textContent || '').trim() === 'prod-k8s'); const el = els[0]; if (!el) return 'NOT FOUND'; (el.closest('button,a,[role="button"],tr') || el).click(); return 'clicked ' + el.tagName; })()`));
  await sleep(5000);
  console.log('lke detail text:', (await cdp.eval('document.querySelector(".main")?.innerText.slice(0,2600) || ""')).slice(0,2600));
  await shot('lke-detail-before');

  await goto('?tab=billing', 6000);
  console.log('billing text:', (await cdp.eval('document.querySelector(".main")?.innerText.slice(0,1700) || document.body.innerText.slice(0,1000)')).slice(0,1700));
  await shot('billing-before');

  ws.close();
} finally {
  chrome.kill();
  await sleep(350);
  rmSync(PROFILE, { recursive: true, force: true });
}
