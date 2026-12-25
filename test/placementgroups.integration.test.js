import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validatePlacementLabel, normalizeIdList, policyLimit, placementRegions } from '../server/placementgroups.js';
import { pgLabelProblem, pgLimitFor, pgInitialRegion } from '../web/placementgroup.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'linode-placement-groups-test-'));
const MOCK_PORT = 19241, PORT = 18241;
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

test('placement group helpers mirror Linode constraints on both server and browser', () => {
  assert.equal(validatePlacementLabel('a'), null);
  assert.equal(validatePlacementLabel('prod-DB_01.v2'), null);
  assert.match(validatePlacementLabel(''), /请填写/);
  assert.match(validatePlacementLabel('-bad'), /开头和结尾/);
  assert.match(validatePlacementLabel('bad name'), /开头和结尾/);
  assert.match(validatePlacementLabel('a'.repeat(256)), /255/);
  assert.deepEqual(normalizeIdList(['3', 3, 4]), { ids: [3, 4], invalid: [] });
  assert.deepEqual(normalizeIdList([0, 'x', 2.5]), { ids: [], invalid: [0, 'x', 2.5] });
  assert.equal(policyLimit('strict', {}), 5);
  assert.equal(policyLimit('flexible', {}), 250);
  assert.equal(policyLimit('strict', { maximum_linodes_per_pg: 3, maximum_linodes_per_flexible_pg: 40 }), 3);
  assert.equal(policyLimit('flexible', { maximum_linodes_per_pg: 3, maximum_linodes_per_flexible_pg: 40 }), 40);
  const meta = {
    regions: { 'us-east': 'Newark, NJ', 'id-cgk': 'Jakarta, ID', 'us-west': 'Fremont, CA' },
    regionCaps: { 'us-east': ['Linodes', 'Placement Groups'], 'id-cgk': ['Linodes'], 'us-west': ['Placement Group'] },
    placementGroupLimits: {
      'us-east': { maximum_linodes_per_pg: 4, maximum_linodes_per_flexible_pg: 40 },
      'id-cgk': null,
      'us-west': null,
    },
  };
  const regions = placementRegions(meta);
  assert.deepEqual(regions.map(r => r.id).sort(), ['us-east', 'us-west']);
  assert.deepEqual(regions.find(r => r.id === 'us-east').limits, { strict: 4, flexible: 40 });
  assert.deepEqual(regions.find(r => r.id === 'us-west').limits, { strict: 5, flexible: 250 });

  assert.equal(pgLabelProblem('ok-name'), null);
  assert.match(pgLabelProblem(''), /请填写/);
  assert.match(pgLabelProblem('a.'), /开头和结尾/);
  assert.equal(pgLimitFor({ limits: { strict: 3, flexible: 20 } }, 'strict'), 3);
  assert.equal(pgLimitFor({}, 'flexible'), 250);
  assert.equal(pgInitialRegion([{ id: 'a' }, { id: 'b' }], [{ region: 'a', placementGroup: { id: 1 } }, { region: 'b', placementGroup: null }]), 'b');
  assert.equal(pgInitialRegion([], []), '');
});

test('placement groups: options, validation, create, edit, members, permissions and partial failures', async t => {
  const tokens = [
    { id: 'prod-account', name: '生产账号', email: 'prod@example.com', username: 'prod-admin', token: 'pg-prod-token', scopes: null },
    { id: 'test-account', name: '测试账号', email: 'dev@example.com', username: 'dev-ops', token: 'pg-dev-token', scopes: null },
    { id: 'global-account', name: '海外业务', email: 'global@example.com', username: 'global-admin', token: 'pg-global-token', scopes: null },
    { id: 'readonly-account', name: '只读测试', email: 'readonly@example.com', username: 'readonly', token: 'pg-readonly-rolin', scopes: null },
  ];
  const dataFile = path.join(dir, 'tokens.json'); fs.writeFileSync(dataFile, JSON.stringify(tokens));
  await start('test/mock-api.js', {
    MOCK_PORT: String(MOCK_PORT),
    MOCK_PG_REJECT_ASSIGN_LABELS: 'partial-create-pg',
    MOCK_PG_REJECT_ASSIGN_IDS: '799628',
  }, `mock linode api on ${MOCK_PORT}`);
  await start('server/index.js', {
    PORT: String(PORT), HOST: '127.0.0.1', LINODE_API_URL: mockBase, DATA_FILE: dataFile,
    AUTH_FILE: path.join(dir, 'auth.json'), PANEL_USER: 'pgadmin', PANEL_PASSWORD: 'PgPass#2026',
  }, 'Linode Panel:');
  t.after(() => { for (const c of children) c.kill(); try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });

  const login = await fetch(base + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'pgadmin', password: 'PgPass#2026' }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const api = async (p, { method = 'GET', body, headers = {} } = {}) => {
    const res = await fetch(base + '/api' + p, {
      method, headers: { cookie, 'Content-Type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let json = null; try { json = await res.json(); } catch {}
    return { status: res.status, json };
  };

  // ---------- options & scope visibility ----------
  let opt = await api('/placement-group-options?accountId=prod-account');
  assert.equal(opt.status, 200, JSON.stringify(opt.json));
  assert.equal(opt.json.account.name, '生产账号');
  assert.equal(opt.json.can.write, true);
  assert.equal(opt.json.regions.length, 6);
  assert.deepEqual(opt.json.regions.find(r => r.id === 'ap-northeast').limits, { strict: 5, flexible: 250 });
  assert.equal(opt.json.instances.find(i => i.label === 'web-prod-01').placementGroup.label, 'web-anti-affinity');
  assert.equal(opt.json.instances.find(i => i.label === 'cache-redis').placementGroup, null);

  let optEdit = await api('/placement-group-options?accountId=prod-account&groupId=799628');
  assert.equal(optEdit.status, 200, JSON.stringify(optEdit.json));
  assert.equal(optEdit.json.group.label, 'web-anti-affinity');
  assert.equal(optEdit.json.group.members.length, 2);
  assert.equal((await api('/placement-group-options?accountId=prod-account&groupId=999999')).status, 404);

  const optDev = await api('/placement-group-options?accountId=test-account');
  assert.equal(optDev.status, 200, JSON.stringify(optDev.json));
  const freeDev = optDev.json.instances.filter(i => i.region === 'ap-south' && !i.placementGroup);
  assert.ok(freeDev.length >= 6);
  for (const label of ['staging-api', 'staging-worker-04', 'ci-runner']) assert.ok(freeDev.some(i => i.label === label));
  const optReadonly = await api('/placement-group-options?accountId=readonly-account');
  assert.equal(optReadonly.status, 200, JSON.stringify(optReadonly.json));
  assert.equal(optReadonly.json.can.write, false);

  // ---------- validation & permissions ----------
  let r = await api('/placement-groups', { method: 'POST', body: { accountId: 'readonly-account', label: 'readonly-pg', region: 'ap-northeast', policy: 'strict', memberIds: [] } });
  assert.equal(r.status, 403, JSON.stringify(r.json));
  assert.match(r.json.error, /读写权限/);

  const createProd = (over = {}) => api('/placement-groups', { method: 'POST', body: { accountId: 'prod-account', label: 'valid-name', region: 'ap-northeast', policy: 'strict', memberIds: [], ...over } });
  r = await createProd({ label: '-bad' }); assert.equal(r.status, 400); assert.match(r.json.error, /开头和结尾/);
  r = await createProd({ policy: 'weird' }); assert.equal(r.status, 400); assert.match(r.json.error, /策略/);
  r = await createProd({ type: 'affinity:local' }); assert.equal(r.status, 400); assert.match(r.json.error, /反亲和/);
  r = await createProd({ region: 'id-cgk' }); assert.equal(r.status, 400); assert.match(r.json.error, /地域/);
  r = await createProd({ memberIds: [105] }); assert.equal(r.status, 400); assert.match(r.json.error, /不在所选地域/);
  r = await createProd({ memberIds: [101] }); assert.equal(r.status, 400); assert.match(r.json.error, /已属于置放群组/);
  r = await createProd({ label: 'web-anti-affinity' }); assert.equal(r.status, 400); assert.match(r.json.error, /已存在/);
  r = await api('/placement-groups', { method: 'POST', body: { accountId: 'test-account', label: 'too-many', region: 'ap-south', policy: 'strict', memberIds: [201, 202, 203, 204, 205, 206] } });
  assert.equal(r.status, 400); assert.match(r.json.error, /最多 5 台/);

  // ---------- create empty + create with initial members ----------
  r = await api('/placement-groups', { method: 'POST', body: { accountId: 'test-account', label: 'dev-empty-pg', region: 'ap-south', policy: 'strict', memberIds: [] } });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.ok, true); assert.equal(r.json.partial, false); assert.equal(r.json.groupCreated, true);
  assert.equal(r.json.group.members.length, 0); assert.deepEqual(r.json.steps.map(s => s.key), ['create']);
  const devEmptyId = r.json.group.id;

  r = await api('/placement-groups', { method: 'POST', body: { accountId: 'test-account', label: 'dev-pg-ha', region: 'ap-south', policy: 'strict', memberIds: [201, 202] } });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.ok, true); assert.equal(r.json.partial, false);
  assert.deepEqual(r.json.group.members.map(m => m.linode_id), [201, 202]);
  assert.deepEqual(r.json.steps.map(s => [s.key, s.ok]), [['create', true], ['assign', true]]);
  const devGroupId = r.json.group.id;
  assert.ok(devGroupId && devGroupId !== devEmptyId);
  r = await api('/placement-groups', { method: 'POST', body: { accountId: 'test-account', label: 'dev-pg-ha', region: 'ap-south', policy: 'strict', memberIds: [] } });
  assert.equal(r.status, 400); assert.match(r.json.error, /已存在/);

  // ---------- edit: name, immutable fields, remove + add ----------
  optEdit = await api(`/placement-group-options?accountId=test-account&groupId=${devGroupId}`);
  assert.equal(optEdit.json.group.members.length, 2);
  r = await api(`/placement-groups/test-account/${devGroupId}`, { method: 'PUT', body: { label: 'dev-pg-renamed' } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.ok, true); assert.deepEqual(r.json.steps.map(s => s.key), ['label']);
  assert.equal(r.json.group.label, 'dev-pg-renamed');
  r = await api(`/placement-groups/test-account/${devGroupId}`, { method: 'PUT', body: { label: 'x', policy: 'flexible', region: 'us-east', placementGroupType: 'affinity:local' } });
  assert.equal(r.status, 400); assert.match(r.json.error, /不可更改/); assert.match(r.json.error, /策略/); assert.match(r.json.error, /地域/); assert.match(r.json.error, /类型/);
  r = await api(`/placement-groups/test-account/${devGroupId}`, { method: 'PUT', body: { label: 'dev-pg-renamed', removeMemberIds: [202], addMemberIds: [203] } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.ok, true); assert.equal(r.json.partial, false);
  assert.deepEqual(r.json.steps.map(s => s.key), ['unassign', 'assign']);
  assert.deepEqual(r.json.group.members.map(m => m.linode_id), [201, 203]);
  assert.equal(r.json.group.is_compliant, true);
  optEdit = await api(`/placement-group-options?accountId=test-account&groupId=${devGroupId}`);
  assert.equal(optEdit.json.instances.find(i => i.id === 202).placementGroup, null);
  assert.equal(optEdit.json.instances.find(i => i.id === 203).placementGroup.id, devGroupId);
  r = await api(`/placement-groups/test-account/${devGroupId}`, { method: 'PUT', body: { label: 'dev-pg-renamed', addMemberIds: [202, 204, 205, 206] } });
  assert.equal(r.status, 400); assert.match(r.json.error, /最多 5 台/);
  r = await api(`/placement-groups/test-account/${devGroupId}`, { method: 'PUT', body: { label: 'dev-pg-renamed', removeMemberIds: [202] } });
  assert.equal(r.status, 400); assert.match(r.json.error, /不在当前群组/);
  r = await api(`/placement-groups/test-account/${devGroupId}`, { method: 'PUT', body: { label: 'not valid name' } });
  assert.equal(r.status, 400); assert.match(r.json.error, /开头和结尾/);

  // ---------- update partial failure: label applies, strict assign rejection stays truthful ----------
  r = await api('/placement-groups/prod-account/799628', { method: 'PUT', body: { label: 'web-anti-affinity-v2', addMemberIds: [104] } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.ok, false); assert.equal(r.json.partial, true);
  assert.deepEqual(r.json.steps.map(s => [s.key, s.ok]), [['label', true], ['assign', false]]);
  assert.match(r.json.steps.find(s => s.key === 'assign').message, /placement group policy/i);
  assert.equal(r.json.group.label, 'web-anti-affinity-v2');
  assert.deepEqual(r.json.group.members.map(m => m.linode_id), [101, 102], 'a rejected assign must not change membership');
  assert.equal((await api('/placement-group-options?accountId=prod-account&groupId=799628')).json.group.label, 'web-anti-affinity-v2');

  // remove-only still works and updates compliance / membership
  r = await api('/placement-groups/prod-account/799628', { method: 'PUT', body: { label: 'web-anti-affinity-v2', removeMemberIds: [102] } });
  assert.equal(r.json.ok, true, JSON.stringify(r.json));
  assert.deepEqual(r.json.group.members.map(m => m.linode_id), [101]);
  assert.equal((await api('/placement-group-options?accountId=prod-account')).json.instances.find(i => i.id === 102).placementGroup, null);

  // flexible group can gain a free member
  r = await api('/placement-groups/prod-account/799702', { method: 'PUT', body: { label: 'db-spread', addMemberIds: [104] } });
  assert.equal(r.json.ok, true, JSON.stringify(r.json));
  assert.deepEqual(r.json.group.members.map(m => m.linode_id), [103, 104]);
  r = await api('/placement-groups/prod-account/799702', { method: 'PUT', body: { label: 'db-spread', addMemberIds: [104] } });
  assert.equal(r.status, 400); assert.match(r.json.error, /已在当前群组/);
  r = await api('/placement-groups/prod-account/799628', { method: 'PUT', body: { label: 'web-anti-affinity-v2', addMemberIds: [104] } });
  assert.equal(r.status, 400); assert.match(r.json.error, /已属于置放群组/);

  // ---------- partial create: group exists even when initial assign is rejected ----------
  r = await api('/placement-groups', { method: 'POST', body: { accountId: 'test-account', label: 'partial-create-pg', region: 'ap-south', policy: 'strict', memberIds: [204] } });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.ok, false); assert.equal(r.json.partial, true); assert.equal(r.json.groupCreated, true);
  assert.equal(r.json.group.label, 'partial-create-pg');
  assert.equal(r.json.group.members.length, 0);
  assert.deepEqual(r.json.steps.map(s => [s.key, s.ok]), [['create', true], ['assign', false]]);
  const partialId = r.json.group.id;
  const partialOptions = await api(`/placement-group-options?accountId=test-account&groupId=${partialId}`);
  assert.equal(partialOptions.json.group.members.length, 0);
  assert.ok((await api('/placement-group-options?accountId=test-account')).json.instances.find(i => i.id === 204).placementGroup === null);
  r = await api(`/placement-groups/test-account/${partialId}`, { method: 'PUT', body: { label: 'partial-create-fixed', addMemberIds: [204] } });
  assert.equal(r.json.ok, true, JSON.stringify(r.json));
  assert.deepEqual(r.json.steps.map(s => s.key), ['label', 'assign']);
  assert.deepEqual(r.json.group.members.map(m => m.linode_id), [204]);

  // ---------- read-only token cannot edit a group ----------
  r = await api('/placement-groups/readonly-account/799628', { method: 'PUT', body: { label: 'should-not-work' } });
  assert.equal(r.status, 403, JSON.stringify(r.json));
  assert.match(r.json.error, /读写权限/);
});
