// One-command rebuild: start the bundled mock API + panel, capture real UI screens,
// then render the five social cards. Requires Node 22+ and Chrome.
// Usage: node marketing/social/build.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const mockPort = Number(process.env.SOCIAL_MOCK_PORT || 18998);
const panelPort = Number(process.env.SOCIAL_PANEL_PORT || 18081);
const base = `http://127.0.0.1:${panelPort}`;
const mockBase = `http://127.0.0.1:${mockPort}`;
const user = 'demo';
const pass = 'SocialDemo#2026';
const children = [];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-social-build-'));
const tokens = [
  { id: 'prod-account', name: '生产账号', email: 'prod@example.com', username: 'prod-admin', token: 'social-prod-token', scopes: null },
  { id: 'test-account', name: '测试账号', email: 'dev@example.com', username: 'dev-ops', token: 'social-dev-token', scopes: null },
  { id: 'global-account', name: '海外业务', email: 'global@example.com', username: 'global-admin', token: 'social-global-token', scopes: null },
];
fs.writeFileSync(path.join(tmp, 'tokens.json'), JSON.stringify(tokens, null, 2), 'utf8');

function start(file, env, label, readyText) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [file], { cwd: root, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    children.push(child);
    let out = '';
    let err = '';
    const timer = setTimeout(() => reject(new Error(`timeout starting ${file}\n${out}\n${err}`)), 15000);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      out += chunk;
      if (out.includes(readyText)) { clearTimeout(timer); resolve(child); }
    });
    child.stderr.on('data', chunk => { err += chunk; });
    child.on('exit', code => {
      if (!out.includes(readyText)) { clearTimeout(timer); reject(new Error(`${file} exited ${code}\n${out}\n${err}`)); }
    });
  });
}

function run(file, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(here, file)], {
      cwd: root, env: { ...process.env, DEMO_BASE: base, DEMO_USER: user, DEMO_PASS: pass, ...env }, stdio: 'inherit',
    });
    child.on('exit', code => code === 0 ? resolve() : reject(new Error(`${file} exited with ${code}`)));
  });
}

try {
  await start('test/mock-api.js', { MOCK_PORT: String(mockPort) }, 'mock', `mock linode api on ${mockPort}`);
  await start('server/index.js', {
    PORT: String(panelPort), HOST: '127.0.0.1', LINODE_API_URL: mockBase,
    DATA_FILE: path.join(tmp, 'tokens.json'), AUTH_FILE: path.join(tmp, 'auth.json'),
    PANEL_USER: user, PANEL_PASSWORD: pass,
  }, 'panel', 'Linode Panel:');
  let ready = false;
  for (let i = 0; i < 40 && !ready; i++) {
    try { ready = (await fetch(`${base}/login.html`)).ok; } catch {}
    if (!ready) await sleep(200);
  }
  if (!ready) throw new Error('panel did not become ready');
  await run('capture.mjs');
  await run('render.mjs');
} finally {
  for (const child of children) { try { child.kill(); } catch {} }
  await sleep(300);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
}
