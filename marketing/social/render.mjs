// Render the five 1080×1350 social cards from cards.html through headless Chrome.
// Usage: node marketing/social/render.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const exportDir = path.join(here, 'export');
fs.mkdirSync(exportDir, { recursive: true });
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const DEBUG_PORT = Number(process.env.CHROME_DEBUG_PORT || 9334);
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

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-social-render-'));
const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${DEBUG_PORT}`, `--user-data-dir=${profile}`,
  '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars',
  '--window-size=1080,1350', '--force-device-scale-factor=1', '--allow-file-access-from-files',
  '--font-render-hinting=none', '--disable-lcd-text', '--lang=zh-CN', 'about:blank',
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
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text || 'Evaluation failed');
    return result.result.value;
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1080, height: 1350, deviceScaleFactor: 1, mobile: false });
  const url = pathToFileURL(path.join(here, 'cards.html')).href;
  await send('Page.navigate', { url });
  const end = Date.now() + 20000;
  while (Date.now() < end) {
    const ready = await evaluate(`document.readyState === 'complete' && window.__CARD_COUNT__ > 0 && document.querySelectorAll('.card').length === window.__CARD_COUNT__ && [...document.images].every(i => i.complete && i.naturalWidth > 0) && document.fonts.status === 'loaded'`);
    if (ready) break;
    await sleep(200);
  }
  await evaluate(`document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))`);
  await sleep(400);

  const layout = await evaluate(`[...document.querySelectorAll('.card')].map(card => {
    const r = el => el.getBoundingClientRect();
    const cr = r(card);
    const rel = el => { const b = r(el); return { left: b.left - cr.left, top: b.top - cr.top, right: b.right - cr.left, bottom: b.bottom - cr.top, width: b.width, height: b.height }; };
    return {
      id: card.id,
      h1: rel(card.querySelector('h1')),
      sub: rel(card.querySelector('.sub')),
      caps: rel(card.querySelector('.caps')),
      screen: rel(card.querySelector('.screen')),
      foot: rel(card.querySelector('.foot')),
    };
  })`);
  for (const row of layout) {
    console.log(`${row.id}: h1 ${row.h1.width.toFixed(0)}px, caps ends ${row.caps.bottom.toFixed(0)}px, screen ${row.screen.top.toFixed(0)}–${row.screen.bottom.toFixed(0)}px, foot starts ${row.foot.top.toFixed(0)}px`);
    if (row.h1.right > 1080 - 55 || row.sub.right > 1080 - 55 || row.caps.right > 1080 - 55) throw new Error(`${row.id}: hero content overflows horizontally`);
    if (row.caps.bottom + 18 > row.screen.top) throw new Error(`${row.id}: capability strip collides with screenshot`);
    if (row.screen.bottom + 12 > row.foot.top) throw new Error(`${row.id}: screenshot collides with footer`);
    if (row.foot.bottom > 1350 - 24) throw new Error(`${row.id}: footer is too close to the bottom edge`);
  }

  const ids = await evaluate(`[...document.querySelectorAll('.card')].map(el => el.id)`);
  const boxes = await evaluate(`[...document.querySelectorAll('.card')].map(el => { const r = el.getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height }; })`);
  for (let i = 0; i < ids.length; i++) {
    const { data } = await send('Page.captureScreenshot', {
      format: 'png', fromSurface: true, captureBeyondViewport: true,
      clip: { x: boxes[i].x, y: boxes[i].y, width: boxes[i].width, height: boxes[i].height, scale: 1 },
    });
    const out = path.join(exportDir, `${ids[i]}.png`);
    fs.writeFileSync(out, Buffer.from(data, 'base64'));
    console.log(`rendered ${path.relative(process.cwd(), out)}`);
  }
} finally {
  try { ws?.close(); } catch {}
  try { chrome.kill(); } catch {}
}
