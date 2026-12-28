// Minimal Chrome DevTools Protocol harness used by the CONCISE audit.
// Requires a local Chrome and a running LUMEN instance (mock API recommended).
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
export const APP = process.env.LUMEN_APP || 'http://127.0.0.1:18080/';
export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export class CDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    ws.addEventListener('message', event => {
      const msg = JSON.parse(event.data);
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
    const result = await this.send('Runtime.evaluate', { expression, awaitPromise, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
}

export async function launch({ width = 1600, height = 1000, port = 9321 } = {}) {
  const profile = mkdtempSync(join(tmpdir(), 'lumen-concise-cdp-'));
  const chrome = spawn(CHROME, [
    '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
    `--window-size=${width},${height}`, '--hide-scrollbars', '--force-device-scale-factor=1',
    '--disable-gpu', '--no-first-run', '--disable-extensions', '--disable-background-networking',
    'about:blank',
  ], { stdio: 'ignore' });
  let target;
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      target = list.find(item => item.type === 'page');
      if (target) break;
    } catch {}
    await sleep(250);
  }
  if (!target) {
    chrome.kill();
    rmSync(profile, { recursive: true, force: true });
    throw new Error('Chrome CDP did not start');
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve);
    ws.addEventListener('error', reject);
  });
  const cdp = new CDP(ws);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });

  const goto = async (path, wait = 2400) => {
    await cdp.send('Page.navigate', { url: APP + path });
    await sleep(wait);
  };
  const login = async (username = 'admin', password = 'ConcisePass#2026') => {
    await goto('login.html', 800);
    return cdp.eval(`fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(${JSON.stringify({ username, password })}) }).then(r => r.status + ' ' + r.statusText)`);
  };
  const shot = async (file, options = {}) => {
    const result = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false, ...options });
    writeFileSync(file, Buffer.from(result.data, 'base64'));
  };
  const close = async () => {
    ws.close();
    chrome.kill();
    await sleep(350);
    rmSync(profile, { recursive: true, force: true });
  };
  return { cdp, goto, login, shot, close };
}
