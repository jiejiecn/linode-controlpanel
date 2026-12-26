import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'linode-reserved-ips-test-'));
const MOCK_PORT = 19331, PORT = 18331;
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

test('Reserved IPs: list/options/convertible, reserve, tags, assign, rebind, RDNS, convert, release and scopes', async t => {
  const tokens = [
    { id: 'acct-a', name: '生产账号', email: 'a@example.com', username: 'a', token: 'rd-admin-token', scopes: null },
    { id: 'acct-a-linro', name: '缺 Linode 写权限', email: 'linro@example.com', username: 'linro', token: 'rd-admin-rolin', scopes: null },
    { id: 'acct-c-ipsro', name: '海外 IP 只读', email: 'c@example.com', username: 'c', token: 'global-rd-roips', scopes: null },
  ];
  const dataFile = path.join(dir, 'tokens.json'); fs.writeFileSync(dataFile, JSON.stringify(tokens));
  await start('test/mock-api.js', { MOCK_PORT: String(MOCK_PORT) }, `mock linode api on ${MOCK_PORT}`);
  await start('server/index.js', {
    PORT: String(PORT), HOST: '127.0.0.1', LINODE_API_URL: mockBase, DATA_FILE: dataFile,
    AUTH_FILE: path.join(dir, 'auth.json'), PANEL_USER: 'resadmin', PANEL_PASSWORD: 'ResPass#2026',
  }, 'Linode Panel:');
  t.after(() => { for (const c of children) c.kill(); try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });

  const login = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'resadmin', password: 'ResPass#2026' }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const api = async (p, { method = 'GET', body } = {}) => {
    const res = await fetch(base + '/api' + p, { method, headers: { cookie, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    let json = null; try { json = await res.json(); } catch {}
    return { status: res.status, json };
  };

  // List: all accounts aggregated; account c is read-only for IPs but can still read.
  let list = await api('/reserved-ips');
  assert.equal(list.status, 200, JSON.stringify(list.json));
  assert.equal(list.json.accounts.length, 3);
  assert.ok(list.json.accounts.every(a => !a.error));
  assert.equal(list.json.items.filter(x => x.accountId === 'acct-a').length, 3);
  assert.equal(list.json.items.filter(x => x.accountId === 'acct-c-ipsro').length, 2);
  const bound = list.json.items.find(x => x.accountId === 'acct-a' && x.address === '203.0.113.40');
  assert.equal(bound.id, '203.0.113.40');
  assert.equal(bound.label, '203.0.113.40');
  assert.equal(bound.accountName, '生产账号');
  assert.equal(bound.assigned_entity.type, 'linode');
  assert.equal(bound.assigned_entity.id, 101);
  assert.equal(bound.rdns, 'web.example.org');
  assert.deepEqual(bound.tags, ['web', 'frontend']);
  const nbBound = list.json.items.find(x => x.accountId === 'acct-a' && x.address === '203.0.113.41');
  assert.equal(nbBound.assigned_entity.type, 'nodebalancer');
  assert.equal(nbBound.linode_id, null);

  const options = await api('/reserved-ips/options');
  assert.equal(options.status, 200, JSON.stringify(options.json));
  assert.equal(options.json.pricing.hourly, 0.0068);
  assert.equal(options.json.pricing.monthly, null);
  assert.ok(options.json.regions.some(r => r.id === 'ap-northeast'));
  const optA = options.json.accounts.find(a => a.id === 'acct-a');
  const optLin = options.json.accounts.find(a => a.id === 'acct-a-linro');
  const optC = options.json.accounts.find(a => a.id === 'acct-c-ipsro');
  assert.deepEqual([optA.canWrite, optA.canAssign], [true, true]);
  assert.deepEqual([optLin.canWrite, optLin.canAssign], [true, false]);
  assert.deepEqual([optC.canWrite, optC.canAssign], [false, false]);

  // Convertible ephemeral public IPv4s: excludes reserved and private addresses and carries no tags.
  const conv = await api('/reserved-ips/convertible');
  assert.equal(conv.status, 200, JSON.stringify(conv.json));
  const ephemeral = conv.json.items.find(x => x.accountId === 'acct-a' && x.address === '172.104.88.21');
  assert.ok(ephemeral);
  assert.equal(ephemeral.reserved, false);
  assert.equal(ephemeral.public, true);
  assert.equal(ephemeral.assigned_entity.id, 101);
  assert.equal('tags' in ephemeral, false);
  assert.ok(!conv.json.items.some(x => x.address === '203.0.113.40'));
  assert.ok(!conv.json.items.some(x => x.address === '192.168.138.11'));

  // Reserve a new address; body is region + tags only (no label).
  const reserved = await api('/reserved-ips', { method: 'POST', body: { accountId: 'acct-a', region: 'ap-northeast', tags: ['ui', 'test'] } });
  assert.equal(reserved.status, 201, JSON.stringify(reserved.json));
  const address = reserved.json.reservedIp.address;
  assert.match(address, /^203\.0\.113\.\d+$/);
  assert.equal(reserved.json.reservedIp.accountId, 'acct-a');
  assert.equal(reserved.json.reservedIp.reserved, true);
  assert.deepEqual(reserved.json.reservedIp.tags, ['ui', 'test']);
  assert.equal(reserved.json.reservedIp.assigned_entity, null);

  list = await api('/reserved-ips');
  assert.ok(list.json.items.some(x => x.accountId === 'acct-a' && x.address === address));
  assert.equal(list.json.items.find(x => x.address === address && x.accountId === 'acct-a').id, address);

  // Missing region and read-only IP account are rejected before any write.
  const badRegion = await api('/reserved-ips', { method: 'POST', body: { accountId: 'acct-a', region: '' } });
  assert.equal(badRegion.status, 400);
  const roReserve = await api('/reserved-ips', { method: 'POST', body: { accountId: 'acct-c-ipsro', region: 'eu-central' } });
  assert.equal(roReserve.status, 403, JSON.stringify(roReserve.json));
  assert.match(roReserve.json.error, /权限/);

  // Tags are a full replacement; invalid tags are rejected.
  const tagged = await api(`/reserved-ips/acct-a/${encodeURIComponent(address)}/tags`, { method: 'PUT', body: { tags: ['one', 'two', 'one'] } });
  assert.equal(tagged.status, 200, JSON.stringify(tagged.json));
  assert.deepEqual(tagged.json.reservedIp.tags, ['one', 'two']);
  const badTag = await api(`/reserved-ips/acct-a/${encodeURIComponent(address)}/tags`, { method: 'PUT', body: { tags: ['bad tag'] } });
  assert.equal(badTag.status, 400);
  const roTags = await api(`/reserved-ips/acct-c-ipsro/198.51.100.32/tags`, { method: 'PUT', body: { tags: [] } });
  assert.equal(roTags.status, 403);

  // RDNS cannot be set while unassigned.
  const rdnsUnbound = await api(`/reserved-ips/acct-a/${encodeURIComponent(address)}/rdns`, { method: 'PUT', body: { rdns: 'edge.example.org' } });
  assert.equal(rdnsUnbound.status, 400, JSON.stringify(rdnsUnbound.json));
  assert.match(rdnsUnbound.json.error, /Linode|RDNS/);

  // Assign the unbound address to web-prod-02 (same region); then set RDNS.
  const assigned = await api(`/reserved-ips/acct-a/${encodeURIComponent(address)}/assign`, { method: 'POST', body: { linodeId: 102 } });
  assert.equal(assigned.status, 200, JSON.stringify(assigned.json));
  assert.equal(assigned.json.reservedIp.assigned_entity.type, 'linode');
  assert.equal(assigned.json.reservedIp.assigned_entity.id, 102);
  assert.equal(assigned.json.reservedIp.linode_id, 102);
  const rdns = await api(`/reserved-ips/acct-a/${encodeURIComponent(address)}/rdns`, { method: 'PUT', body: { rdns: 'edge.example.org' } });
  assert.equal(rdns.status, 200, JSON.stringify(rdns.json));
  assert.equal(rdns.json.reservedIp.rdns, 'edge.example.org');
  list = await api('/reserved-ips');
  assert.equal(list.json.items.find(x => x.accountId === 'acct-a' && x.address === address).rdns, 'edge.example.org');

  // Rebind to db-master (same region) moves the address to the new Linode.
  const rebind = await api(`/reserved-ips/acct-a/${encodeURIComponent(address)}/assign`, { method: 'POST', body: { linodeId: 103 } });
  assert.equal(rebind.status, 200, JSON.stringify(rebind.json));
  assert.equal(rebind.json.reservedIp.assigned_entity.id, 103);
  list = await api('/reserved-ips');
  assert.equal(list.json.items.find(x => x.accountId === 'acct-a' && x.address === address).assigned_entity.id, 103);

  // Cross-region target is rejected.
  const wrongRegion = await api(`/reserved-ips/acct-a/${encodeURIComponent(address)}/assign`, { method: 'POST', body: { linodeId: 105 } });
  assert.equal(wrongRegion.status, 400, JSON.stringify(wrongRegion.json));
  assert.match(wrongRegion.json.error, /地域/);

  // NodeBalancer-bound addresses cannot be reassigned in this module.
  const nbAssign = await api('/reserved-ips/acct-a/203.0.113.41/assign', { method: 'POST', body: { linodeId: 102 } });
  assert.equal(nbAssign.status, 400, JSON.stringify(nbAssign.json));
  assert.match(nbAssign.json.error, /NodeBalancer/);

  // Assign needs linodes:read_write in addition to ips:read_write (a-linro has the former read-only).
  const linroAssign = await api(`/reserved-ips/acct-a-linro/203.0.113.42/assign`, { method: 'POST', body: { linodeId: 102 } });
  assert.equal(linroAssign.status, 403, JSON.stringify(linroAssign.json));
  assert.match(linroAssign.json.error, /Linode/);
  list = await api('/reserved-ips');
  assert.equal(list.json.items.find(x => x.accountId === 'acct-a-linro' && x.address === '203.0.113.42').assigned_entity, null);

  // Convert an ephemeral public IPv4: address + binding stay, reserved becomes true, then it leaves convertible.
  const converted = await api('/reserved-ips/convert', { method: 'POST', body: { accountId: 'acct-a', address: '172.104.88.21' } });
  assert.equal(converted.status, 200, JSON.stringify(converted.json));
  assert.equal(converted.json.reservedIp.address, '172.104.88.21');
  assert.equal(converted.json.reservedIp.reserved, true);
  assert.equal(converted.json.reservedIp.assigned_entity.id, 101);
  const conv2 = await api('/reserved-ips/convertible');
  assert.ok(!conv2.json.items.some(x => x.accountId === 'acct-a' && x.address === '172.104.88.21'));
  const convertAgain = await api('/reserved-ips/convert', { method: 'POST', body: { accountId: 'acct-a', address: '172.104.88.21' } });
  assert.equal(convertAgain.status, 400);
  const convertPrivate = await api('/reserved-ips/convert', { method: 'POST', body: { accountId: 'acct-a', address: '192.168.138.11' } });
  assert.equal(convertPrivate.status, 400, JSON.stringify(convertPrivate.json));

  // Release: assigned Linode address becomes ephemeral; unbound and NodeBalancer-bound can also be released.
  const released = await api(`/reserved-ips/acct-a/${encodeURIComponent(address)}`, { method: 'DELETE' });
  assert.equal(released.status, 200, JSON.stringify(released.json));
  assert.equal(released.json.previous.assigned_entity.type, 'linode');
  list = await api('/reserved-ips');
  assert.ok(!list.json.items.some(x => x.accountId === 'acct-a' && x.address === address));
  const roRelease = await api('/reserved-ips/acct-c-ipsro/198.51.100.33', { method: 'DELETE' });
  assert.equal(roRelease.status, 403);
  const unboundRelease = await api('/reserved-ips/acct-a/203.0.113.42', { method: 'DELETE' });
  assert.equal(unboundRelease.status, 200, JSON.stringify(unboundRelease.json));
  assert.equal(unboundRelease.json.previous.assigned_entity, null);
  const nbRelease = await api('/reserved-ips/acct-a/203.0.113.41', { method: 'DELETE' });
  assert.equal(nbRelease.status, 200, JSON.stringify(nbRelease.json));
  assert.equal(nbRelease.json.previous.assigned_entity.type, 'nodebalancer');
  const missing = await api('/reserved-ips/acct-a/203.0.113.250', { method: 'DELETE' });
  assert.equal(missing.status, 404);
});
