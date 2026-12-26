import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderNamePattern, validateLabel, resolveNetworkForRegion, buildUserData } from '../server/boot.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'linode-boot-test-'));
const MOCK_PORT = 19210, PORT = 18210;
const base = `http://127.0.0.1:${PORT}`;
const mockBase = `http://127.0.0.1:${MOCK_PORT}`;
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
const sleep = ms => new Promise(r => setTimeout(r, ms));

test('boot templates, named presets, preflight, batch boot jobs, firewall/IP binding and CRUD', async t => {
  const tokens = [
    { id: 'prod-account', name: '生产账号', email: 'prod@example.com', username: 'prod-admin', token: 'boot-prod-token', scopes: null },
    { id: 'test-account', name: '测试账号', email: 'dev@example.com', username: 'dev-ops', token: 'boot-dev-token', scopes: null },
    { id: 'global-account', name: '海外业务', email: 'global@example.com', username: 'global-admin', token: 'boot-global-token', scopes: null },
  ];
  const dataFile = path.join(dir, 'tokens.json'); fs.writeFileSync(dataFile, JSON.stringify(tokens));
  await start('test/mock-api.js', { MOCK_PORT: String(MOCK_PORT), MOCK_CREATE_MS: '100', MOCK_BOOT_MS: '140' }, `mock linode api on ${MOCK_PORT}`);
  await start('server/index.js', {
    PORT: String(PORT), HOST: '127.0.0.1', LINODE_API_URL: mockBase, DATA_FILE: dataFile, AUTH_FILE: path.join(dir, 'auth.json'),
    PANEL_USER: 'bootadmin', PANEL_PASSWORD: 'BootPass#2026', BOOT_POLL_MS: '20', BOOT_TIMEOUT_MS: '8000', BOOT_CONCURRENCY: '3',
  }, 'Linode Panel:');
  t.after(() => { for (const c of children) c.kill(); });

  const login = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'bootadmin', password: 'BootPass#2026' }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const api = async (p, { method = 'GET', body, headers = {} } = {}) => {
    const res = await fetch(base + '/api' + p, { method, headers: { cookie, 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    let json = null; try { json = await res.json(); } catch {}
    return { status: res.status, json };
  };

  // ---- template catalog: four ready-to-use presets per account ----
  let catalog = await api('/boot-templates');
  assert.equal(catalog.status, 200, JSON.stringify(catalog.json));
  assert.equal(catalog.json.items.length, 12);
  assert.equal(catalog.json.stats.presets, 12);
  assert.equal(catalog.json.stats.custom, 0);
  for (const acc of tokens) {
    const own = catalog.json.items.filter(x => x.accountId === acc.id);
    assert.deepEqual(own.map(x => x.name).sort(), ['CI Runner', 'Docker 主机', 'Web 生产', '内网服务'].sort());
    assert.ok(own.every(x => x.origin === 'preset' && x.version === 1 && x.firewallId));
  }
  const web = catalog.json.items.find(x => x.accountId === 'prod-account' && x.name === 'Web 生产');
  assert.equal(web.osId, 'linode/debian12');
  assert.equal(web.passwordPolicy, 'disabled');
  assert.equal(web.sshKeyIds.length, 2);
  assert.equal(web.ipMode, 'public_private');
  assert.equal(web.slug, 'web-prod');
  const internal = catalog.json.items.find(x => x.accountId === 'prod-account' && x.name === '内网服务');
  assert.equal(internal.ipMode, 'private_only');
  // waiting another request must not duplicate seeded templates
  catalog = await api('/boot-templates'); assert.equal(catalog.json.items.length, 12);

  // ---- options ----
  const opts = await api('/boot-options?accountId=prod-account');
  assert.equal(opts.status, 200);
  assert.equal(opts.json.account.name, '生产账号');
  assert.equal(opts.json.sshKeys.length, 4);
  assert.ok(opts.json.sshKeys.every(k => !('ssh_key' in k)), 'options must not leak full public key material');
  assert.equal(opts.json.firewalls.find(f => f.label === 'web-public').status, 'enabled');
  assert.equal(opts.json.vpcs.filter(v => v.label === 'prod-vpc').length, 4);
  assert.deepEqual(opts.json.vpcs.find(v => v.id === '850703').subnets.map(s => s.label).sort(), ['app', 'db', 'mgmt', 'web']);
  assert.equal(opts.json.configs.find(c => c.id === 'general').typeId, 'g6-standard-4');
  assert.equal(opts.json.configs.find(c => c.id === 'general').priceMonthly, 58);
  assert.ok(opts.json.types.length >= 7);
  assert.ok(opts.json.regions.slice(0, 4).every(r => r.preferredRegion));
  assert.equal(opts.json.errors.length, 0);

  // ---- pure helpers ----
  assert.equal(renderNamePattern('web-prod-tyo-{n:02}', { n: 3 }), 'web-prod-tyo-03');
  assert.equal(renderNamePattern('boot-{region}-{n}', { n: 7, regionShort: 'sin' }), 'boot-sin-7');
  assert.equal(validateLabel('web-prod-tyo-01'), null);
  assert.match(validateLabel('bad--name'), /连续|格式/);
  assert.match(validateLabel('a'.repeat(65)), /3–64/);
  assert.equal(resolveNetworkForRegion(web, opts.json.vpcs, 'ap-northeast').ok, true);
  assert.equal(resolveNetworkForRegion(web, opts.json.vpcs, 'eu-central').vpc.label, 'prod-vpc');
  assert.match(buildUserData('nginx-ready', 'disabled'), /^#cloud-config\nssh_pwauth: false\n/);
  assert.match(buildUserData('nginx-ready', 'generate'), /^#cloud-config\nssh_pwauth: true\n/);

  // ---- preflight and multiple region resolution ----
  let pre = await api(`/boot-templates/${encodeURIComponent(web.id)}/preflight`, { method: 'POST', body: { configId: 'general', region: 'ap-northeast', quantity: 5, namingPattern: 'web-prod-tyo-{n:02}' } });
  assert.equal(pre.status, 200, JSON.stringify(pre.json));
  assert.equal(pre.json.ok, true, JSON.stringify(pre.json.errors));
  assert.equal(pre.json.resolved.names.length, 5);
  assert.equal(pre.json.resolved.names[4], 'web-prod-tyo-05');
  assert.equal(pre.json.resolved.network.subnetLabel, 'web');
  assert.equal(pre.json.resolved.network.vpcLabel, 'prod-vpc');
  assert.equal(pre.json.resolved.estimatedMonthly, 290);
  assert.equal(pre.json.resolved.config.vcpus, 4);
  assert.deepEqual(pre.json.availableRegions.slice().sort(), ['ap-northeast', 'ap-south', 'eu-central', 'us-east']);
  assert.ok(pre.json.checks.length === 3);
  const preEu = await api(`/boot-templates/${encodeURIComponent(web.id)}/preflight`, { method: 'POST', body: { configId: 'general', region: 'eu-central', quantity: 2, namingPattern: 'web-prod-fra-{n:02}' } });
  assert.equal(preEu.json.ok, true, JSON.stringify(preEu.json.errors));
  assert.equal(preEu.json.resolved.network.vpcId, '850723');
  assert.equal(preEu.json.resolved.network.subnetIpv4, '10.0.1.0/24');

  // ---- validation / conflicts ----
  const tooMany = await api(`/boot-templates/${encodeURIComponent(web.id)}/preflight`, { method: 'POST', body: { configId: 'general', region: 'ap-northeast', quantity: 11, namingPattern: 'q-{n:02}' } });
  assert.equal(tooMany.json.ok, false); assert.ok(tooMany.json.errors.some(e => e.includes('1–10')));
  const noCounter = await api(`/boot-templates/${encodeURIComponent(web.id)}/preflight`, { method: 'POST', body: { configId: 'general', region: 'ap-northeast', quantity: 2, namingPattern: 'same-name' } });
  assert.equal(noCounter.json.ok, false); assert.ok(noCounter.json.errors.some(e => e.includes('{n}')));
  const collide = await api(`/boot-templates/${encodeURIComponent(web.id)}/preflight`, { method: 'POST', body: { configId: 'general', region: 'ap-northeast', quantity: 1, namingPattern: 'web-prod-{n:02}' } });
  assert.equal(collide.json.ok, false); assert.ok(collide.json.errors.some(e => e.includes('名称已存在')));
  const badImmediate = await api('/boot-jobs', { method: 'POST', body: { templateId: web.id, configId: 'general', region: 'ap-northeast', quantity: 2, namingPattern: 'nope', idempotencyKey: 'bad-boot-key' } });
  assert.equal(badImmediate.status, 400);

  // ---- create a 5-host production batch, idempotently ----
  const beforeInstances = (await (await fetch(mockBase + '/linode/instances', { headers: { Authorization: 'Bearer boot-prod-token' } })).json()).data;
  const req = { templateId: web.id, configId: 'general', region: 'ap-northeast', quantity: 5, namingPattern: 'web-prod-tyo-{n:02}', idempotencyKey: 'boot-test-key-1' };
  const created = await api('/boot-jobs', { method: 'POST', body: req, headers: { 'Idempotency-Key': 'ignored-because-body-has-one' } });
  assert.equal(created.status, 202, JSON.stringify(created.json));
  assert.equal(created.json.quantity, 5);
  assert.equal(created.json.hosts.length, 5);
  assert.equal(created.json.hosts[0].name, 'web-prod-tyo-01');
  assert.equal(created.json.hosts[0].passwordEnc, undefined);
  const duplicate = await api('/boot-jobs', { method: 'POST', body: req });
  assert.equal(duplicate.json.id, created.json.id, 'idempotent replay returns the same job');
  assert.equal(duplicate.json.number, created.json.number);
  let job;
  for (let i = 0; i < 240; i++) {
    job = (await api('/boot-jobs/' + created.json.id)).json;
    if (['completed', 'partial', 'failed'].includes(job.status)) break;
    await sleep(50);
  }
  assert.equal(job.status, 'completed', JSON.stringify(job.hosts?.map(h => ({ name: h.name, status: h.status, error: h.error }))));
  assert.ok(job.hosts.every(h => h.status === 'ready' && h.steps.create === 'done' && h.steps.access === 'done' && h.steps.network === 'done' && h.steps.boot === 'done' && h.steps.ready === 'done' && h.firewallAttached));
  assert.ok(job.hosts.every(h => h.publicIPv4 && h.privateIPv4));
  assert.equal(new Set(job.hosts.map(h => h.publicIPv4)).size, 5);
  assert.equal(new Set(job.hosts.map(h => h.privateIPv4)).size, 5);
  assert.ok(job.completedAt && job.startedAt);
  assert.ok(job.hosts.every(h => h.passwordEnc === undefined && h.hasPassword === false));
  assert.equal(job.hosts[0].publicIPv4, '203.0.113.21');
  assert.equal(job.hosts[0].privateIPv4, '10.0.1.4');
  const afterInstances = (await (await fetch(mockBase + '/linode/instances', { headers: { Authorization: 'Bearer boot-prod-token' } })).json()).data;
  assert.equal(afterInstances.length, beforeInstances.length + 5);
  const made = afterInstances.filter(i => job.hosts.some(h => h.name === i.label));
  assert.equal(made.length, 5);
  assert.ok(made.every(i => i.status === 'running' && i.has_user_data === true && i.authorized_keys === 2 && i.image === 'linode/debian12' && i.type === 'g6-standard-4' && i.tags.includes('role:web')));
  const fw = (await (await fetch(mockBase + '/networking/firewalls', { headers: { Authorization: 'Bearer boot-prod-token' } })).json()).data.find(f => f.label === 'web-public');
  for (const h of job.hosts) assert.ok(fw.entities.some(e => e.type === 'linode' && e.id === h.instanceId), 'firewall device attached for ' + h.name);
  const afterCatalog = (await api('/boot-templates')).json;
  assert.equal(afterCatalog.items.find(t => t.id === web.id).usageCount, 5);
  assert.equal(afterCatalog.stats.usedThisMonth, 5);
  assert.ok(afterCatalog.stats.avgReadySeconds >= 0);

  // Two identical requests arriving together must still create only one job.
  const raceReq = { templateId: web.id, configId: 'basic', region: 'ap-northeast', quantity: 1, namingPattern: 'web-race-tyo-{n:02}', idempotencyKey: 'boot-test-race-key' };
  const [raceA, raceB] = await Promise.all([api('/boot-jobs', { method: 'POST', body: raceReq }), api('/boot-jobs', { method: 'POST', body: raceReq })]);
  assert.equal(raceA.status, 202); assert.equal(raceB.status, 202);
  assert.equal(raceA.json.id, raceB.json.id, 'concurrent idempotent replay returns one job');
  let raceJob; for (let i = 0; i < 240; i++) { raceJob = (await api('/boot-jobs/' + raceA.json.id)).json; if (['completed', 'partial', 'failed'].includes(raceJob.status)) break; await sleep(50); }
  assert.equal(raceJob.status, 'completed', JSON.stringify(raceJob.hosts?.[0]));
  const raceInstances = (await (await fetch(mockBase + '/linode/instances', { headers: { Authorization: 'Bearer boot-prod-token' } })).json()).data.filter(i => String(i.label).startsWith('web-race-tyo-'));
  assert.equal(raceInstances.length, 1, 'concurrent replay creates only one instance');

  // ---- template CRUD, clone protection, generated root password one-time reveal ----
  const customInput = { accountId: 'prod-account', name: 'Boot QA Secret', description: 'browser-less integration test', osId: 'linode/debian12', sshKeyIds: ['7101'], passwordPolicy: 'generate', ipMode: 'public_only', vpcId: null, subnetId: null, firewallId: '173115897', bootstrapId: 'internal-ready', tags: ['role:qa', 'managed:lumen'] };
  const madeCustom = await api('/boot-templates', { method: 'POST', body: customInput });
  assert.equal(madeCustom.status, 201, JSON.stringify(madeCustom.json));
  assert.equal(madeCustom.json.origin, 'custom'); assert.equal(madeCustom.json.version, 1); assert.equal(madeCustom.json.slug, 'boot-qa-secret');
  const invalidInput = await api('/boot-templates', { method: 'POST', body: { ...customInput, name: '', passwordPolicy: 'disabled', sshKeyIds: [] } });
  assert.equal(invalidInput.status, 400);
  const upd = await api('/boot-templates/' + madeCustom.json.id, { method: 'PUT', body: { ...customInput, name: 'Boot QA Secret v2', ipMode: 'public_only', tags: ['role:qa', 'managed:lumen', 'updated'] } });
  assert.equal(upd.status, 200, JSON.stringify(upd.json)); assert.equal(upd.json.version, 2); assert.equal(upd.json.name, 'Boot QA Secret v2');
  const cloned = await api(`/boot-templates/${madeCustom.json.id}/clone`, { method: 'POST' });
  assert.equal(cloned.status, 201); assert.equal(cloned.json.origin, 'custom'); assert.equal(cloned.json.version, 1); assert.match(cloned.json.name, /副本$/);
  assert.notEqual(cloned.json.slug, upd.json.slug);
  const delPreset = await api('/boot-templates/' + encodeURIComponent(web.id), { method: 'DELETE' });
  assert.equal(delPreset.status, 400);
  const delClone = await api('/boot-templates/' + cloned.json.id, { method: 'DELETE' });
  assert.equal(delClone.status, 200);
  const secretJob = await api('/boot-jobs', { method: 'POST', body: { templateId: madeCustom.json.id, configId: 'basic', region: 'ap-south', quantity: 1, namingPattern: 'boot-qa-tyo-{n:02}', idempotencyKey: 'boot-test-secret' } });
  assert.equal(secretJob.status, 202, JSON.stringify(secretJob.json));
  let sj; for (let i = 0; i < 240; i++) { sj = (await api('/boot-jobs/' + secretJob.json.id)).json; if (['completed', 'partial', 'failed'].includes(sj.status)) break; await sleep(50); }
  assert.equal(sj.status, 'completed', JSON.stringify(sj.hosts?.[0]));
  assert.equal(sj.hosts[0].hasPassword, true);
  assert.equal(sj.hosts[0].passwordRevealedAt, null);
  assert.equal(sj.hosts[0].passwordEnc, undefined);
  assert.equal(sj.hosts[0].firewallAttached, true);
  const revealed = await api(`/boot-jobs/${sj.id}/hosts/0/password`, { method: 'POST' });
  assert.equal(revealed.status, 200, JSON.stringify(revealed.json));
  assert.ok(revealed.json.password.length >= 24); assert.match(revealed.json.password, /[A-Z]/); assert.match(revealed.json.password, /[a-z]/); assert.match(revealed.json.password, /\d/);
  const again = await api(`/boot-jobs/${sj.id}/hosts/0/password`, { method: 'POST' });
  assert.equal(again.status, 410);
  const afterReveal = (await api('/boot-jobs/' + sj.id)).json;
  assert.ok(afterReveal.hosts[0].passwordRevealedAt);
  assert.equal(afterReveal.hosts[0].passwordEnc, undefined);
  const unauth = await fetch(base + '/api/boot-templates'); assert.equal(unauth.status, 401);

  // ---- removing an account removes its account-scoped templates and seed marker ----
  const delAccount = await api('/accounts/global-account', { method: 'DELETE' });
  assert.equal(delAccount.status, 200, JSON.stringify(delAccount.json));
  const afterDelete = (await api('/boot-templates')).json;
  assert.equal(afterDelete.items.some(t => t.accountId === 'global-account'), false);
  assert.equal(afterDelete.stats.presets, 8);
  assert.equal(afterDelete.stats.accounts, 2);
  const storedAfterDelete = JSON.parse(fs.readFileSync(path.join(dir, 'boot-templates.json'), 'utf8'));
  assert.equal(storedAfterDelete.templates.some(t => t.accountId === 'global-account'), false);
  assert.equal(storedAfterDelete.seeded.includes('global-account'), false);

  // A store left behind by older versions may already contain presets for accounts that are
  // no longer configured. Listing reconciles those orphans and never adds duplicates for the
  // same active account.
  const legacyId = 'retired-account';
  storedAfterDelete.templates.push({ ...storedAfterDelete.templates.find(t => t.slug === 'web-prod'), id: `${legacyId}:preset:web-prod`, accountId: legacyId });
  storedAfterDelete.seeded.push(legacyId);
  fs.writeFileSync(path.join(dir, 'boot-templates.json'), JSON.stringify(storedAfterDelete));
  const afterHeal = (await api('/boot-templates')).json;
  assert.equal(afterHeal.items.some(t => t.accountId === legacyId), false);
  assert.equal(afterHeal.stats.presets, 8);
  assert.equal(afterHeal.stats.total, afterDelete.stats.total);
  const healedOnDisk = JSON.parse(fs.readFileSync(path.join(dir, 'boot-templates.json'), 'utf8'));
  assert.equal(healedOnDisk.templates.some(t => t.accountId === legacyId), false);
  assert.equal(healedOnDisk.seeded.includes(legacyId), false);
});
