// Capture real, mock-backed LUMEN screens for the social feature cards.
// Usage: node marketing/social/capture.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const screensDir = path.join(here, 'screens');
fs.mkdirSync(screensDir, { recursive: true });

const BASE = process.env.DEMO_BASE || 'http://127.0.0.1:18080';
const USER = process.env.DEMO_USER || 'demo';
const PASS = process.env.DEMO_PASS || 'SocialDemo#2026';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const DEBUG_PORT = 9333;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitFor(url, timeout = 15000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try {
      const res = await fetch(url);
      if (res.ok) return res;
    } catch (err) { last = err; }
    await sleep(150);
  }
  throw last || new Error(`timeout waiting for ${url}`);
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-social-chrome-'));
const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${DEBUG_PORT}`, `--user-data-dir=${profile}`,
  '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars',
  '--window-size=1600,1000', '--force-device-scale-factor=1', '--lang=zh-CN',
  'about:blank',
], { stdio: 'ignore' });

let ws;
try {
  await waitFor(`http://127.0.0.1:${DEBUG_PORT}/json/version`);
  const targets = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`)).json();
  const target = targets.find(t => t.type === 'page');
  if (!target) throw new Error('No Chrome page target');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });

  let seq = 0;
  const pending = new Map();
  ws.onmessage = ev => {
    const msg = JSON.parse(ev.data);
    if (!msg.id) return;
    const entry = pending.get(msg.id);
    if (!entry) return;
    pending.delete(msg.id);
    if (msg.error) entry.reject(new Error(`${entry.method}: ${msg.error.message}`));
    else entry.resolve(msg.result);
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject, method });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression, awaitPromise = true) => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text || 'Evaluation failed');
    return result.result.value;
  };
  const waitForExpression = async (expression, label, timeout = 20000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      try { if (await evaluate(expression)) return; } catch {}
      await sleep(200);
    }
    try {
      console.error('DEBUG', label, await evaluate(`JSON.stringify({ href: location.href, title: document.title, text: (document.body?.innerText || '').slice(0, 900), html: document.body?.innerHTML.slice(0, 300) })`));
    } catch {}
    throw new Error(`Timed out waiting for ${label}`);
  };
  const settle = async (ms = 900) => { await sleep(ms); await evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))'); };
  const shot = async name => {
    await settle();
    const { data } = await send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
    fs.writeFileSync(path.join(screensDir, `${name}.png`), Buffer.from(data, 'base64'));
    console.log(`captured ${name}.png`);
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Log.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });

  const login = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: USER, password: PASS }),
  });
  if (!login.ok) throw new Error(`Login failed: ${login.status} ${await login.text()}`);
  for (const raw of login.headers.getSetCookie()) {
    const [pair, ...attrs] = raw.split(';').map(part => part.trim());
    const idx = pair.indexOf('=');
    const cookie = { name: pair.slice(0, idx), value: pair.slice(idx + 1), url: BASE, path: '/' };
    for (const attr of attrs) {
      const [k, v] = attr.split('=');
      if (k.toLowerCase() === 'httponly') cookie.httpOnly = true;
      if (k.toLowerCase() === 'secure') cookie.secure = true;
      if (k.toLowerCase() === 'samesite') cookie.sameSite = v;
    }
    await send('Network.setCookie', cookie);
  }

  const go = async (tab, ready, label) => {
    await send('Page.navigate', { url: `${BASE}/?tab=${tab}` });
    await waitForExpression(`document.querySelector('.lum-brand') && ${ready}`, label);
    await settle(1200);
  };

  await go('overview', `document.body.innerText.includes('待付账单合计') && !document.querySelector('.lum-loading')`, 'overview');
  await shot('01-overview');

  await go('lke', `document.body.innerText.includes('Kubernetes 集群')`, 'lke list');
  await shot('02-lke-list');
  await evaluate(`(() => {
    const target = [...document.querySelectorAll('button,a,[role=button],tr')].find(el => /prod-k8s/.test(el.innerText || '') && (el.onclick || el.tagName === 'TR'));
    const row = target || [...document.querySelectorAll('*')].filter(el => el.children.length === 0 && el.textContent.trim() === 'prod-k8s').pop();
    const clickable = row?.closest('button,a,[role=button],tr') || row;
    clickable?.click();
    return !!clickable;
  })()`);
  await waitForExpression(`document.body.innerText.includes('集群拓扑') || document.body.innerText.includes('集群概况')`, 'lke detail', 15000);
  await settle(1400);
  await shot('02-lke-detail');

  await go('billing', `document.body.innerText.includes('历史账单') && document.querySelectorAll('canvas,svg').length > 0`, 'billing');
  await settle(1600);
  await shot('03-billing');

  await go('transfer', `document.body.innerText.includes('流量使用') && document.querySelectorAll('svg').length > 0`, 'transfer');
  await settle(2200);
  await shot('04-transfer');

  await go('tickets', `document.body.innerText.includes('支持工单') && document.body.innerText.includes('回复')`, 'tickets');
  await settle(1500);
  await shot('05-tickets');

  await go('overview', `document.body.innerText.includes('待付账单合计') && !document.querySelector('.lum-loading')`, 'overview for accounts');
  const opened = await evaluate(`(() => {
    const btn = [...document.querySelectorAll('button')].find(b => (b.textContent || '').includes('添加账号'));
    if (!btn) return false;
    btn.click();
    return true;
  })()`);
  if (!opened) throw new Error('Could not find the 添加账号 button');
  await waitForExpression(`document.body.innerText.includes('账号与 Token 管理') && !!document.querySelector('.modal')`, 'accounts modal', 10000);
  // Frame the account manager a little closer so its permission chips stay legible in the social card.
  await evaluate(`(() => {
    const modal = document.querySelector('.modal');
    if (!modal) return false;
    modal.style.transition = 'none';
    modal.style.transform = 'scale(1.24)';
    return true;
  })()`);
  await settle(1400);
  await shot('06-accounts');

  await go('events', `document.body.innerText.includes('事件总数') && document.querySelectorAll('table.evt tbody tr').length > 0`, 'events');
  await settle(1600);
  await shot('07-events');

  console.log('done');
} finally {
  try { ws?.close(); } catch {}
  try { chrome.kill(); } catch {}
}
