import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'linode-cache-int-'));
const MOCK_PORT = 19231, PORT = 18231;
const base = `http://127.0.0.1:${PORT}`;
const mockBase = `http://127.0.0.1:${MOCK_PORT}`;
const children = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));

function start(file, env, ready) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [file], { cwd: root, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    children.push(child);
    let out = '', err = '';
    const timer = setTimeout(() => reject(new Error(`timeout starting ${file}: ${out} ${err}`)), 8000);
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => { out += chunk; if (out.includes(ready)) { clearTimeout(timer); resolve(child); } });
    child.stderr.on('data', chunk => { err += chunk; });
    child.on('exit', code => { if (!out.includes(ready)) { clearTimeout(timer); reject(new Error(`${file} exited ${code}: ${out} ${err}`)); } });
  });
}

test('cache integration: GET cache, force refresh, write invalidation, stats endpoint', async t => {
  const tokens = [
    { id: 'prod-account', name: '生产账号', email: 'prod@example.com', username: 'prod-admin', token: 'cache-prod-token', scopes: null },
    { id: 'test-account', name: '测试账号', email: 'dev@example.com', username: 'dev-ops', token: 'cache-dev-token', scopes: null },
    { id: 'global-account', name: '海外业务', email: 'global@example.com', username: 'global-admin', token: 'cache-global-token', scopes: null },
  ];
  const dataFile = path.join(dir, 'tokens.json'); fs.writeFileSync(dataFile, JSON.stringify(tokens));
  await start('test/mock-api.js', { MOCK_PORT: String(MOCK_PORT) }, `mock linode api on ${MOCK_PORT}`);
  await start('server/index.js', {
    PORT: String(PORT), HOST: '127.0.0.1', LINODE_API_URL: mockBase, DATA_FILE: dataFile, AUTH_FILE: path.join(dir, 'auth.json'),
    PANEL_USER: 'cacheadmin', PANEL_PASSWORD: 'CachePass#2026', CACHE_FORCE_MIN_INTERVAL_MS: '200',
    HISTORY_WARM_GAP_MS: '5',
  }, 'Linode Panel:');
  t.after(() => { for (const c of children) c.kill(); });

  const login = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'cacheadmin', password: 'CachePass#2026' }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const api = async (p, { method = 'GET', body } = {}) => {
    const res = await fetch(base + '/api' + p, { method, headers: { cookie, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    let json = null; try { json = await res.json(); } catch {}
    return { status: res.status, json };
  };
  const upstreamCalls = async () => (await api('/cache-stats')).json.upstreamCalls;

  const first = await api('/instances');
  assert.equal(first.status, 200, JSON.stringify(first.json));
  assert.equal(first.json.items.length > 0, true);
  const afterFirst = await upstreamCalls();
  const second = await api('/instances');
  assert.equal(second.status, 200);
  assert.equal(await upstreamCalls(), afterFirst, 'second list load inside TTL should not hit Linode');

  // Manual refresh force=1 bypasses fresh entries...
  await sleep(250);
  const forced = await api('/instances?refresh=1');
  assert.equal(forced.status, 200);
  const afterForce = await upstreamCalls();
  assert.ok(afterForce > afterFirst, 'force refresh should reach upstream');
  // ...but another force immediately afterwards is coalesced by the 5s force minimum.
  await api('/instances?refresh=1');
  assert.equal(await upstreamCalls(), afterForce, 'repeated force inside 5s must reuse cache');

  // A write invalidates the account's dynamic cache: next GET must reach upstream again.
  const reboot = await api('/accounts/prod-account/instances/101/reboot', { method: 'POST', body: {} });
  assert.equal(reboot.status, 200, JSON.stringify(reboot.json));
  const afterWriteBefore = await upstreamCalls();
  const afterWrite = await api('/instances');
  assert.equal(afterWrite.status, 200);
  assert.ok((await upstreamCalls()) > afterWriteBefore, 'list after a write should refetch');

  const stats = await api('/cache-stats');
  assert.equal(stats.status, 200);
  assert.ok(stats.json.hits >= 1, 'stats should record cache hits');
  assert.ok(stats.json.forceRequests >= 1, 'stats should record forced refreshes');

  // Transfer history returns cached work immediately and warms the rest in the background.
  const hist1 = await api('/transfer/history');
  assert.equal(hist1.status, 200, JSON.stringify(hist1.json).slice(0, 300));
  assert.ok(hist1.json.total > 0);
  assert.ok(hist1.json.pending > 0, 'cold history should report pending items instead of blocking');
  let hist = hist1;
  const deadline = Date.now() + 15000;
  while (hist.json.pending > 0 && Date.now() < deadline) {
    await sleep(150);
    hist = await api('/transfer/history');
    assert.equal(hist.status, 200);
  }
  assert.equal(hist.json.pending, 0, JSON.stringify(hist.json).slice(0, 500));
  const accountsWithHistory = hist.json.items.filter(x => !x.error);
  assert.ok(accountsWithHistory.length > 0);
  assert.ok(accountsWithHistory.some(x => Object.values(x.pools || {}).some(arr => arr.some(v => v > 0))));
});
