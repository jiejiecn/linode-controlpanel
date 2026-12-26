import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'linode-vpcs-test-'));
const MOCK_PORT = 19261, PORT = 18261;
const base = `http://127.0.0.1:${PORT}`, mockBase = `http://127.0.0.1:${MOCK_PORT}`;
const children = [];

function start(file, env, ready) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [file], { cwd: root, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    children.push(child);
    let out = '', err = '';
    const timer = setTimeout(() => reject(new Error(`timeout starting ${file}: ${out} ${err}`)), 10000);
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => { out += chunk; if (out.includes(ready)) { clearTimeout(timer); resolve(child); } });
    child.stderr.on('data', chunk => { err += chunk; });
    child.on('exit', code => { if (!out.includes(ready)) { clearTimeout(timer); reject(new Error(`${file} exited ${code}: ${out} ${err}`)); } });
  });
}

test('VPC creation: validation, documented API payload/readback, scope guard and detail', async t => {
  const tokens = [
    // Production-like: linodes:read_write but no vpc entry in X-OAuth-Scopes.
    { id: 'vpc-admin', name: 'VPC 管理账号', email: 'vpc-admin@example.com', username: 'vpc-admin', token: 'vpc-admin-rofw', scopes: null },
    { id: 'vpc-reader', name: 'VPC 只读账号', email: 'vpc-reader@example.com', username: 'vpc-reader', token: 'vpc-reader-rovpc', scopes: null },
  ];
  const dataFile = path.join(dir, 'tokens.json'); fs.writeFileSync(dataFile, JSON.stringify(tokens));
  await start('test/mock-api.js', { MOCK_PORT: String(MOCK_PORT), MOCK_CREATE_MS: '20', MOCK_BOOT_MS: '40' }, `mock linode api on ${MOCK_PORT}`);
  await start('server/index.js', {
    PORT: String(PORT), HOST: '127.0.0.1', LINODE_API_URL: mockBase, DATA_FILE: dataFile,
    AUTH_FILE: path.join(dir, 'auth.json'), PANEL_USER: 'vpcadmin', PANEL_PASSWORD: 'VpcPass#2026',
  }, 'Linode Panel:');
  t.after(() => { for (const c of children) c.kill(); try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });

  const login = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'vpcadmin', password: 'VpcPass#2026' }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const api = async (p, { method = 'GET', body } = {}) => {
    const res = await fetch(base + '/api' + p, { method, headers: { cookie, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    let json = null; try { json = await res.json(); } catch {}
    return { status: res.status, json };
  };

  // Reading the list records both tokens' live scopes.  The read-only account must
  // then be rejected before any upstream write is attempted.
  const initial = await api('/vpcs');
  assert.equal(initial.status, 200, JSON.stringify(initial.json));
  assert.ok(initial.json.items.some(v => v.label === 'prod-vpc' && v.accountId === 'vpc-admin'));

  const options = await api('/vpc-options');
  assert.equal(options.status, 200, JSON.stringify(options.json));
  assert.ok(options.json.regions.some(r => r.id === 'ap-northeast' && r.label));
  assert.equal(options.json.accounts.find(a => a.id === 'vpc-admin').canWrite, true);
  assert.equal(options.json.accounts.find(a => a.id === 'vpc-reader').canWrite, false);

  const input = {
    accountId: 'vpc-admin', label: 'lumen-e2e-vpc-ui', description: 'VPC 创建 UI 回归',
    region: 'ap-northeast', subnets: [{ label: 'web-ui', ipv4: '10.50.0.0/24' }, { label: 'app-ui', ipv4: '10.50.1.0/24' }],
  };
  const created = await api('/vpcs', { method: 'POST', body: input });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  const vpc = created.json.vpc;
  assert.ok(vpc.id > 860000);
  assert.equal(vpc.accountId, 'vpc-admin');
  assert.equal(vpc.accountName, 'VPC 管理账号');
  assert.equal(vpc.label, input.label);
  assert.equal(vpc.description, input.description);
  assert.equal(vpc.region, input.region);
  assert.deepEqual(vpc.subnets.map(s => [s.label, s.ipv4]), input.subnets.map(s => [s.label, s.ipv4]));
  assert.ok(vpc.subnets.every(s => s.id && Array.isArray(s.linodes) && Array.isArray(s.nodebalancers)));
  assert.deepEqual(vpc.ipv4.map(x => x.range).sort(), ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/17'].sort());

  const list = await api('/vpcs');
  assert.ok(list.json.items.some(v => v.id === vpc.id && v.label === input.label));
  const detail = await api(`/accounts/vpc-admin/vpcs/${vpc.id}`);
  assert.equal(detail.status, 200, JSON.stringify(detail.json));
  assert.equal(detail.json.label, input.label);
  assert.equal(detail.json.subnets.length, 2);
  assert.deepEqual(detail.json.ips, []);
  assert.equal(detail.json.accountName, 'VPC 管理账号');

  // Empty subnet list, overlapping CIDRs and non-private ranges are rejected locally.
  const missingSubnets = await api('/vpcs', { method: 'POST', body: { ...input, label: 'bad-no-subnet', subnets: [] } });
  assert.equal(missingSubnets.status, 400);
  assert.match(missingSubnets.json.error, /子网/);
  const overlap = await api('/vpcs', { method: 'POST', body: { ...input, label: 'bad-overlap', subnets: [{ label: 'a', ipv4: '10.51.0.0/24' }, { label: 'b', ipv4: '10.51.0.128/25' }] } });
  assert.equal(overlap.status, 400);
  assert.match(overlap.json.error, /重叠/);
  const publicRange = await api('/vpcs', { method: 'POST', body: { ...input, label: 'bad-public', subnets: [{ label: 'a', ipv4: '8.8.8.0/24' }] } });
  assert.equal(publicRange.status, 400);

  // Duplicate label uses Linode's own reason and is kept readable.
  const duplicate = await api('/vpcs', { method: 'POST', body: input });
  assert.equal(duplicate.status, 400);
  assert.match(duplicate.json.error, /Label is already in use/i);

  // Read-only account: project scope guard (403), no upstream creation.
  const readOnly = await api('/vpcs', { method: 'POST', body: { ...input, accountId: 'vpc-reader', label: 'should-not-create' } });
  assert.equal(readOnly.status, 403, JSON.stringify(readOnly.json));
  assert.match(readOnly.json.error, /VPC|权限/);
  const after = await api('/vpcs');
  assert.equal(after.json.items.filter(v => v.label === 'should-not-create').length, 0);

  // Missing account is rejected clearly.
  const noAccount = await api('/vpcs', { method: 'POST', body: { ...input, accountId: 'nope', label: 'no-account' } });
  assert.equal(noAccount.status, 404);
});
