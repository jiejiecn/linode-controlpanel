import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'linode-lumen-test-'));
const MOCK_PORT = 19109, PORT = 18109;
const base = `http://127.0.0.1:${PORT}`;
const children = [];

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

test('support tickets: live API proxy, reply, creation, scope guards and public login assets', async t => {
  const tokens = [
    { id: 'prod-account', name: '生产账号', email: 'prod@example.com', username: 'prod-admin', token: 'lumen-prod-a', scopes: null },
    { id: 'test-account', name: '测试账号', email: 'dev@example.com', username: 'dev-ops', token: 'lumen-dev-b', scopes: null },
    { id: 'global-account', name: '海外业务', email: 'global@example.com', username: 'global-admin', token: 'lumen-global-c', scopes: null },
  ];
  const dataFile = path.join(dir, 'tokens.json');
  fs.writeFileSync(dataFile, JSON.stringify(tokens));
  await start('test/mock-api.js', { MOCK_PORT: String(MOCK_PORT) }, `mock linode api on ${MOCK_PORT}`);
  await start('server/index.js', {
    PORT: String(PORT), HOST: '127.0.0.1', LINODE_API_URL: `http://127.0.0.1:${MOCK_PORT}`,
    DATA_FILE: dataFile, AUTH_FILE: path.join(dir, 'auth.json'), PANEL_USER: 'testadmin', PANEL_PASSWORD: 'TestPass#2026',
  }, 'Linode Panel:');
  t.after(() => {
    for (const c of children) c.kill();
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 }); } catch {}
  });

  // login + cookie
  const unauth = await fetch(base + '/api/tickets');
  assert.equal(unauth.status, 401);
  const login = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'testadmin', password: 'TestPass#2026' }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const api = async (p, { method = 'GET', body } = {}) => {
    const res = await fetch(base + '/api' + p, { method, headers: { cookie, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, json: await res.json() };
  };

  // list + detail
  let list = await api('/tickets');
  assert.equal(list.status, 200);
  assert.equal(list.json.accounts.length, 3);
  assert.equal(list.json.items.length, 10);
  const count = s => list.json.items.filter(t => t.status === s).length;
  assert.deepEqual([count('new'), count('open'), count('closed')], [2, 3, 5]);
  assert.ok(list.json.items.every(t => ['low', 'moderate', 'major'].includes(t.severity)));
  assert.ok(list.json.items.some(t => t.accountId === 'prod-account' && t.id === 31018));
  const detail = await api('/tickets/prod-account/31018');
  assert.equal(detail.status, 200);
  assert.equal(detail.json.id, 31018);
  assert.equal(detail.json.replies.length, 2);
  assert.equal(detail.json.replies[0].created_by, 'Linode Support');
  assert.ok(detail.json.description.includes('db-master'));

  // validation: nothing is created when summary / description is missing
  const invalid = await api('/tickets', { method: 'POST', body: { accountId: 'prod-account', summary: '  ', description: 'x' } });
  assert.equal(invalid.status, 400);
  assert.match(invalid.json.error, /主题/);
  assert.equal((await api('/tickets')).json.items.length, 10);

  // create
  const created = await api('/tickets', { method: 'POST', body: { accountId: 'test-account', summary: '集成测试：新工单', description: '请协助确认测试环境的启动行为。', severity: 'major' } });
  assert.equal(created.status, 201);
  assert.equal(created.json.status, 'new');
  assert.equal(created.json.severity, 'major');
  assert.equal(created.json.accountId, 'test-account');
  assert.ok(Number.isInteger(created.json.id));
  list = await api('/tickets');
  assert.equal(list.json.items.length, 11);
  assert.equal(list.json.items[0].id, created.json.id);
  assert.equal(count('new'), 3);
  const newDetail = await api(`/tickets/test-account/${created.json.id}`);
  assert.equal(newDetail.status, 200);
  assert.equal(newDetail.json.status, 'new');
  assert.deepEqual(newDetail.json.replies, []);

  // reply
  const reply = await api(`/tickets/test-account/${created.json.id}/replies`, { method: 'POST', body: { description: '补充：复现时间为每天凌晨 03:00 UTC。' } });
  assert.equal(reply.status, 201);
  assert.equal(reply.json.created_by, 'dev-ops');
  assert.equal(reply.json.ticketId, created.json.id);
  const repliedDetail = await api(`/tickets/test-account/${created.json.id}`);
  assert.equal(repliedDetail.json.replies.length, 1);
  assert.match(repliedDetail.json.replies[0].description, /03:00 UTC/);
  const emptyReply = await api(`/tickets/test-account/${created.json.id}/replies`, { method: 'POST', body: { description: '   ' } });
  assert.equal(emptyReply.status, 400);
  // closed tickets are read-only
  const closedReply = await api('/tickets/test-account/31009/replies', { method: 'POST', body: { description: '不应发送成功' } });
  assert.equal(closedReply.status, 400);
  assert.match(closedReply.json.error, /closed/i);

  // the login page can load its styles and fonts before authentication
  for (const p of ['/login.html', '/styles.css', '/lumen.css', '/fonts.css', '/fonts/instrument-sans-var.woff2', '/fonts/OFL.txt']) {
    const res = await fetch(base + p);
    assert.equal(res.status, 200, p);
  }
  const appUnauth = await fetch(base + '/index.html', { redirect: 'manual' });
  assert.equal(appUnauth.status, 302);
  const appAuthed = await fetch(base + '/index.html', { headers: { cookie } });
  assert.equal(appAuthed.status, 200);
  assert.match(await appAuthed.text(), /lumen\.css/);
  // secrets are not exposed by the account list
  const accounts = await fetch(base + '/api/accounts', { headers: { cookie } });
  const acctText = await accounts.text();
  assert.equal(accounts.status, 200);
  assert.ok(!acctText.includes('lumen-prod-a'));
});
