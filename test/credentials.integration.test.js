import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeCertChain, encryptPrivateKey } from './cert-helper.js';
import { makeDemoEd25519Key, parseOpenSshPublicKey } from '../server/credentials.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'linode-credentials-test-'));
const MOCK_PORT = 19221, PORT = 18221;
const base = `http://127.0.0.1:${PORT}`, mockBase = `http://127.0.0.1:${MOCK_PORT}`;
const children = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));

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

test('SSH keys and HTTPS certificates: upload, validation, lifecycle, guards and use in host / LB creation', async t => {
  const tokens = [
    { id: 'prod-account', name: '生产账号', email: 'prod@example.com', username: 'prod-admin', token: 'cred-prod-token', scopes: null },
    { id: 'test-account', name: '测试账号', email: 'dev@example.com', username: 'dev-ops', token: 'cred-dev-token', scopes: null },
    { id: 'global-account', name: '海外业务', email: 'global@example.com', username: 'global-admin', token: 'cred-global-token', scopes: null },
  ];
  // Pre-generate certificate chains. The trusted-root file is test configuration only; production
  // validates against the system trust store via tls.rootCertificates.
  const certA = makeCertChain({ domains: ['app.example.test', 'www.app.example.test'], days: 90 });
  const certA2 = makeCertChain({ domains: ['app.example.test', 'www.app.example.test'], days: 180 });
  const certSoon = makeCertChain({ domains: ['soon.example.test'], days: 20 });
  const certExpired = makeCertChain({ domains: ['expired.example.test'], days: -10, notBeforeDays: -30 });
  const certFuture = makeCertChain({ domains: ['future.example.test'], days: 30, notBeforeDays: 5 });
  const certUntrusted = makeCertChain({ domains: ['untrusted.example.test'], days: 90 });
  const rootsFile = path.join(dir, 'trusted-roots.pem');
  fs.writeFileSync(rootsFile, [certA.rootPem, certA2.rootPem, certSoon.rootPem, certExpired.rootPem, certFuture.rootPem].join('\n'));

  const dataFile = path.join(dir, 'tokens.json'); fs.writeFileSync(dataFile, JSON.stringify(tokens));
  await start('test/mock-api.js', { MOCK_PORT: String(MOCK_PORT), MOCK_CREATE_MS: '30', MOCK_BOOT_MS: '60' }, `mock linode api on ${MOCK_PORT}`);
  await start('server/index.js', {
    PORT: String(PORT), HOST: '127.0.0.1', LINODE_API_URL: mockBase, DATA_FILE: dataFile, AUTH_FILE: path.join(dir, 'auth.json'),
    PANEL_USER: 'credadmin', PANEL_PASSWORD: 'CredPass#2026', BOOT_POLL_MS: '15', BOOT_TIMEOUT_MS: '8000',
    CREDENTIAL_TRUSTED_ROOTS_FILE: rootsFile, CREDENTIALS_FILE: path.join(dir, 'credentials.json'),
  }, 'Linode Panel:');
  t.after(() => { for (const c of children) c.kill(); try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });

  const login = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'credadmin', password: 'CredPass#2026' }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const api = async (p, { method = 'GET', body, headers = {} } = {}) => {
    const res = await fetch(base + '/api' + p, { method, headers: { cookie, 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    let json = null; try { json = await res.json(); } catch {}
    return { status: res.status, json };
  };

  // ---------- pure SSH parser sanity ----------
  const demoKey = makeDemoEd25519Key('ops-platform');
  const parsedKey = parseOpenSshPublicKey(`${demoKey} ops@lumen`);
  assert.equal(parsedKey.keyType, 'ssh-ed25519');
  assert.equal(parsedKey.keyBits, 256);
  assert.match(parsedKey.fingerprint, /^SHA256:[A-Za-z0-9+/]{43}$/);
  assert.equal(parsedKey.comment, 'ops@lumen');
  assert.throws(() => parseOpenSshPublicKey('-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n-----END OPENSSH PRIVATE KEY-----'), /不能上传私钥/);
  assert.throws(() => parseOpenSshPublicKey('ssh-ed25519 not-base64 !!!'), /格式不正确/);

  // ---------- empty library ----------
  let view = await api('/credentials');
  assert.equal(view.status, 200, JSON.stringify(view.json));
  assert.equal(view.json.stats.total, 0);
  assert.equal(view.json.sshKeys.length, 0);
  assert.equal(view.json.certificates.length, 0);
  assert.deepEqual(view.json.accounts.map(a => a.id).sort(), ['global-account', 'prod-account', 'test-account']);

  // ---------- SSH upload + validation ----------
  const keyBody = { publicKey: `${demoKey} ops@lumen`, name: 'platform-ops', description: '核心平台运维', accountIds: ['prod-account', 'test-account'] };
  let made = await api('/credentials/ssh-keys', { method: 'POST', body: keyBody });
  assert.equal(made.status, 201, JSON.stringify(made.json));
  let sshKey = made.json.key;
  assert.equal(sshKey.name, 'platform-ops');
  assert.equal(sshKey.status, 'active');
  assert.equal(sshKey.usage.total, 0);
  assert.equal(sshKey.publicKey, `${demoKey} ops@lumen`);
  assert.ok(!JSON.stringify(sshKey).includes('PRIVATE KEY'));
  assert.equal((await api('/credentials/ssh-keys', { method: 'POST', body: { ...keyBody, name: 'duplicate-fp' } })).status, 409);
  assert.equal((await api('/credentials/ssh-keys', { method: 'POST', body: { ...keyBody, name: 'platform-ops', publicKey: makeDemoEd25519Key('other') } })).status, 409);
  assert.equal((await api('/credentials/ssh-keys', { method: 'POST', body: { ...keyBody, name: 'bad-private', publicKey: '-----BEGIN OPENSSH PRIVATE KEY-----\nxx\n-----END OPENSSH PRIVATE KEY-----' } })).status, 400);
  assert.equal((await api('/credentials/ssh-keys', { method: 'POST', body: { ...keyBody, name: 'bad-account', publicKey: makeDemoEd25519Key('acct'), accountIds: ['missing-account'] } })).status, 400);
  assert.equal((await api('/credentials/ssh-keys', { method: 'POST', body: { ...keyBody, name: '', publicKey: makeDemoEd25519Key('name') } })).status, 400);

  let upd = await api(`/credentials/ssh-keys/${sshKey.id}`, { method: 'PUT', body: { name: 'platform-ops', description: '更新后的备注', accountIds: ['prod-account'] } });
  assert.equal(upd.status, 200, JSON.stringify(upd.json));
  assert.equal(upd.json.key.description, '更新后的备注');
  assert.deepEqual(upd.json.key.accountIds, ['prod-account']);
  assert.equal((await api(`/credentials/ssh-keys/${sshKey.id}/status`, { method: 'PATCH', body: { status: 'disabled' } })).json.key.status, 'disabled');
  let usable = await api('/credentials?type=ssh&accountId=prod-account&usableFor=host');
  assert.equal(usable.json.sshKeys.length, 0, 'disabled keys must not be usable for new hosts');
  assert.equal((await api(`/credentials/ssh-keys/${sshKey.id}/status`, { method: 'PATCH', body: { status: 'active' } })).json.key.status, 'active');

  // ---------- boot template referencing only a platform key ----------
  let catalog = await api('/boot-templates');
  assert.equal(catalog.status, 200);
  const opts = (await api('/boot-options?accountId=prod-account')).json;
  assert.equal(opts.credentialSshKeys.length, 1);
  assert.equal(opts.credentialSshKeys[0].id, sshKey.id);
  const tplBody = {
    accountId: 'prod-account', name: '平台密钥主机', description: 'credential integration test', osId: 'linode/debian12',
    sshKeyIds: [], credentialKeyIds: [sshKey.id], passwordPolicy: 'disabled', ipMode: 'public_only', vpcId: null, subnetId: null,
    firewallId: String(opts.firewalls[0].id), bootstrapId: 'none', tags: ['cred-test'],
  };
  const tplMade = await api('/boot-templates', { method: 'POST', body: tplBody });
  assert.equal(tplMade.status, 201, JSON.stringify(tplMade.json));
  const tpl = tplMade.json;
  assert.deepEqual(tpl.credentialKeyIds, [sshKey.id]);
  let pre = await api(`/boot-templates/${encodeURIComponent(tpl.id)}/preflight`, { method: 'POST', body: { configId: 'general', region: 'ap-northeast', quantity: 1, namingPattern: 'cred-plat-{n:02}' } });
  assert.equal(pre.status, 200, JSON.stringify(pre.json));
  assert.equal(pre.json.ok, true, JSON.stringify(pre.json.errors));
  assert.equal(pre.json.resolved.credentialKeys[0].id, sshKey.id);
  assert.equal(pre.json.resolved.sshKeys.length, 1);

  // overrides: fall back to a legacy Linode account key for this creation only
  pre = await api(`/boot-templates/${encodeURIComponent(tpl.id)}/preflight`, { method: 'POST', body: { configId: 'general', region: 'ap-northeast', quantity: 1, namingPattern: 'cred-legacy-{n:02}', sshKeyIds: ['7101'], credentialKeyIds: [] } });
  assert.equal(pre.json.ok, true, JSON.stringify(pre.json.errors));
  assert.equal(pre.json.resolved.sshKeys.length, 1);
  assert.equal(pre.json.resolved.sshKeys[0].source, 'linode');

  // disabled referenced key must fail preflight, but disabling itself is allowed
  await api(`/credentials/ssh-keys/${sshKey.id}/status`, { method: 'PATCH', body: { status: 'disabled' } });
  pre = await api(`/boot-templates/${encodeURIComponent(tpl.id)}/preflight`, { method: 'POST', body: { configId: 'general', region: 'ap-northeast', quantity: 1, namingPattern: 'cred-plat-{n:02}' } });
  assert.equal(pre.json.ok, false);
  assert.match(pre.json.errors.join('；'), /已停用/);
  await api(`/credentials/ssh-keys/${sshKey.id}/status`, { method: 'PATCH', body: { status: 'active' } });

  // delete guard while referenced by a template
  let guard = await api(`/credentials/ssh-keys/${sshKey.id}`, { method: 'DELETE' });
  assert.equal(guard.status, 409);
  assert.match(guard.json.error, /不能删除/);

  // actual quick create: the platform public key is injected into authorized_keys
  const jobRes = await api('/boot-jobs', { method: 'POST', body: { templateId: tpl.id, configId: 'general', region: 'ap-northeast', quantity: 1, namingPattern: 'cred-plat-{n:02}', idempotencyKey: 'cred-boot-1' } });
  assert.equal(jobRes.status, 202, JSON.stringify(jobRes.json));
  let job = jobRes.json;
  for (let i = 0; i < 120 && !['completed', 'partial', 'failed'].includes(job.status); i++) { await sleep(60); job = (await api('/boot-jobs/' + jobRes.json.id)).json; }
  assert.equal(job.status, 'completed', JSON.stringify(job));
  assert.equal(job.hosts[0].status, 'ready');
  assert.deepEqual(job.credentialKeyIds, [sshKey.id]);
  const insts = (await api('/instances')).json.items;
  const newHost = insts.find(i => i.label === 'cred-plat-01');
  assert.ok(newHost, 'new host should appear in the instances list');
  assert.equal(newHost.authorized_keys, 1, 'exactly one platform key should be injected');
  sshKey = (await api('/credentials')).json.sshKeys.find(k => k.id === sshKey.id);
  assert.equal(sshKey.usage.templates, 1);
  assert.equal(sshKey.usage.hosts, 1);
  assert.equal(sshKey.usage.total, 2);
  assert.ok(sshKey.usage.lastUsedAt);

  // ---------- HTTPS preview validation ----------
  const preview = await api('/credentials/certificates/preview', { method: 'POST', body: { certificateChain: certA.certificateChain, privateKey: certA.privateKey } });
  assert.equal(preview.status, 200, JSON.stringify(preview.json));
  assert.equal(preview.json.ok, true);
  assert.equal(preview.json.certificate.primaryDomain, 'app.example.test');
  assert.deepEqual(preview.json.certificate.sans, ['app.example.test', 'www.app.example.test']);
  assert.equal(preview.json.certificate.chainLength, 2);
  assert.equal(preview.json.certificate.daysLeft, 90);
  assert.equal(preview.json.warnings.length, 0);
  assert.ok(!JSON.stringify(preview.json).includes('PRIVATE KEY'));

  const soonPrev = await api('/credentials/certificates/preview', { method: 'POST', body: { certificateChain: certSoon.certificateChain, privateKey: certSoon.privateKey } });
  assert.equal(soonPrev.status, 200);
  assert.equal(soonPrev.json.checks.soonExpiring, true);
  assert.match(soonPrev.json.warnings[0], /20 天后到期/);
  assert.equal((await api('/credentials/certificates/preview', { method: 'POST', body: { certificateChain: certA.certificateChain, privateKey: certA2.privateKey } })).status, 400);
  assert.equal((await api('/credentials/certificates/preview', { method: 'POST', body: { certificateChain: certA.intermediatePem + certA.leafPem, privateKey: certA.privateKey } })).status, 400);
  assert.equal((await api('/credentials/certificates/preview', { method: 'POST', body: { certificateChain: certExpired.certificateChain, privateKey: certExpired.privateKey } })).status, 400);
  assert.equal((await api('/credentials/certificates/preview', { method: 'POST', body: { certificateChain: certFuture.certificateChain, privateKey: certFuture.privateKey } })).status, 400);
  assert.equal((await api('/credentials/certificates/preview', { method: 'POST', body: { certificateChain: certUntrusted.certificateChain, privateKey: certUntrusted.privateKey } })).status, 400);
  assert.equal((await api('/credentials/certificates/preview', { method: 'POST', body: { certificateChain: certA.privateKey, privateKey: certA.privateKey } })).status, 400);

  const encKey = encryptPrivateKey(certA.privateKey, 'test-passphrase');
  assert.equal((await api('/credentials/certificates/preview', { method: 'POST', body: { certificateChain: certA.certificateChain, privateKey: encKey } })).status, 400);
  assert.equal((await api('/credentials/certificates/preview', { method: 'POST', body: { certificateChain: certA.certificateChain, privateKey: encKey, passphrase: 'wrong' } })).status, 400);
  assert.equal((await api('/credentials/certificates/preview', { method: 'POST', body: { certificateChain: certA.certificateChain, privateKey: encKey, passphrase: 'test-passphrase' } })).status, 200);

  // ---------- certificate upload + lifecycle ----------
  const certBody = { certificateChain: certA.certificateChain, privateKey: certA.privateKey, name: 'app-prod', description: '生产应用证书', accountIds: ['prod-account', 'global-account'] };
  const certRes = await api('/credentials/certificates', { method: 'POST', body: certBody });
  assert.equal(certRes.status, 201, JSON.stringify(certRes.json));
  let cert = certRes.json.certificate;
  assert.equal(cert.name, 'app-prod');
  assert.equal(cert.primaryDomain, 'app.example.test');
  assert.equal(cert.state, 'valid');
  assert.equal(cert.version, 1);
  assert.equal(cert.usage.total, 0);
  assert.equal(cert.keyProtected, true);
  const serialized = JSON.stringify(certRes.json);
  assert.ok(!serialized.includes('PRIVATE KEY'));
  assert.ok(!serialized.includes('encryptedPrivateKey'));
  assert.ok(!serialized.includes('BEGIN CERTIFICATE'));
  const onDisk = fs.readFileSync(path.join(dir, 'credentials.json'), 'utf8');
  assert.ok(!onDisk.includes('BEGIN PRIVATE KEY'), 'private key must never be stored in plaintext');
  assert.ok(onDisk.includes('encryptedPrivateKey'));

  assert.equal((await api('/credentials/certificates', { method: 'POST', body: { ...certBody, name: 'different-name' } })).status, 409);
  assert.equal((await api('/credentials/certificates', { method: 'POST', body: { certificateChain: certSoon.certificateChain, privateKey: certSoon.privateKey, name: 'app-prod', accountIds: ['test-account'] } })).status, 409);
  assert.equal((await api('/credentials/certificates', { method: 'POST', body: { certificateChain: certSoon.certificateChain, privateKey: certSoon.privateKey, name: 'soon-cert', accountIds: [] } })).status, 400);
  upd = await api(`/credentials/certificates/${cert.id}`, { method: 'PUT', body: { name: 'app-prod', description: '已编辑', accountIds: ['prod-account'] } });
  assert.equal(upd.status, 200, JSON.stringify(upd.json));
  assert.equal(upd.json.certificate.description, '已编辑');
  assert.deepEqual(upd.json.certificate.accountIds, ['prod-account']);
  await api(`/credentials/certificates/${cert.id}/status`, { method: 'PATCH', body: { status: 'disabled' } });
  assert.equal((await api('/credentials?type=tls&accountId=prod-account&usableFor=lb')).json.certificates.length, 0);
  await api(`/credentials/certificates/${cert.id}/status`, { method: 'PATCH', body: { status: 'active' } });
  assert.equal((await api('/credentials?type=tls&accountId=prod-account&usableFor=lb')).json.certificates.length, 1);
  assert.equal((await api('/credentials?type=tls&accountId=test-account&usableFor=lb')).json.certificates.length, 0);

  // ---------- create NodeBalancer using the certificate ----------
  const nbOpts = await api('/nodebalancer-options?accountId=prod-account');
  assert.equal(nbOpts.status, 200, JSON.stringify(nbOpts.json));
  assert.ok(nbOpts.json.regions.some(r => r.id === 'ap-northeast'));
  assert.equal(nbOpts.json.can.nodebalancersWrite, true);
  assert.equal(nbOpts.json.sniSupported, false);
  const n1 = nbOpts.json.instances.find(i => i.label === 'web-prod-01'), n2 = nbOpts.json.instances.find(i => i.label === 'web-prod-02');
  // The mock mirrors the current API: VPC addresses are only in /instances/{id}/ips,
  // so NodeBalancer options/preflight must resolve web-prod-01's VPC IPv4.
  assert.equal(n1.privateIPv4, '10.0.1.2');
  assert.equal(n1.vpcId, 850703);
  assert.equal(n1.subnetId, 1203577);
  const lbBody = { accountId: 'prod-account', label: 'lb-cred-test', region: 'ap-northeast', type: 'common', nodes: [String(n1.id), String(n2.id)],
    backendPort: 8443, httpEnabled: true, httpPort: 80, httpBackendPort: 80, healthPath: '/healthz', certificateId: cert.id };
  let lbPre = await api('/nodebalancers/preflight', { method: 'POST', body: lbBody });
  assert.equal(lbPre.status, 200, JSON.stringify(lbPre.json));
  assert.equal(lbPre.json.ok, true, JSON.stringify(lbPre.json.errors));
  assert.equal(lbPre.json.resolved.nodes.length, 2);
  assert.equal(lbPre.json.resolved.certificate.id, cert.id);
  // D-01/D-02: resolve VPC address + subnet, reserve a free /30 and expose it.
  assert.equal(lbPre.json.resolved.vpc.vpcId, 850703);
  assert.equal(lbPre.json.resolved.vpc.subnetId, 1203577);
  assert.equal(lbPre.json.resolved.vpc.ipv4Range, '10.0.1.244/30');
  assert.ok(lbPre.json.resolved.nodes.every(n => n.privateIPv4.startsWith('10.0.1.') && n.subnetId === 1203577));
  assert.equal((await api('/nodebalancers/preflight', { method: 'POST', body: { ...lbBody, certificateId: '' } })).json.ok, false);
  assert.equal((await api('/nodebalancers/preflight', { method: 'POST', body: { ...lbBody, nodes: [String(nbOpts.json.instances.find(i => i.label === 'staging-api')?.id || 201)] } })).json.ok, false);

  const created = await api('/nodebalancers', { method: 'POST', body: { ...lbBody, idempotencyKey: 'lb-cred-idem-1' } });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  const nbId = created.json.id;
  assert.ok(nbId >= 600);
  assert.equal(created.json.record.certificateId, cert.id);
  assert.equal(created.json.nodebalancer.label, 'lb-cred-test');
  assert.equal(created.json.record.vpc.subnetId, 1203577);
  assert.equal(created.json.record.vpc.ipv4Range, '10.0.1.244/30');
  assert.equal(created.json.record.listeners.length, 2);
  const again = await api('/nodebalancers', { method: 'POST', body: { ...lbBody, idempotencyKey: 'lb-cred-idem-1' } });
  assert.equal(again.status, 201);
  assert.equal(again.json.id, nbId, 'idempotency key must not create a second LB');
  let nbs = (await api('/nodebalancers')).json.items.filter(n => n.label === 'lb-cred-test');
  assert.equal(nbs.length, 1);
  let detail = await api(`/accounts/prod-account/nodebalancers/${nbId}`);
  assert.equal(detail.status, 200, JSON.stringify(detail.json));
  assert.equal(detail.json.configs.length, 2);
  const httpsCfg = detail.json.configs.find(c => c.protocol === 'https');
  assert.equal(httpsCfg.port, 443);
  assert.equal(httpsCfg.cipher_suite, 'recommended');
  assert.equal(httpsCfg.nodes.length, 2);
  assert.ok(httpsCfg.nodes.every(n => n.address.endsWith(':8443')));
  assert.ok(httpsCfg.nodes.every(n => n.address.startsWith('10.0.1.') && n.subnet_id === 1203577));
  assert.ok(!JSON.stringify(detail.json).includes('BEGIN PRIVATE KEY'));
  const httpCfg = detail.json.configs.find(c => c.protocol === 'http');
  assert.equal(httpCfg.port, 80);
  assert.ok(httpCfg.nodes.every(n => n.address.endsWith(':80')));

  // D-01 regression: instance detail and destroy-impact must also see the VPC IP
  // (inst.ipv4 from the list no longer contains it), and impact must include LB nodes.
  const instDetail = await api(`/accounts/prod-account/instances/${n1.id}`);
  assert.ok(instDetail.json.ipv4.includes('10.0.1.2'));
  assert.equal(instDetail.json.network.vpcIPv4, '10.0.1.2');
  assert.equal(instDetail.json.network.subnetId, 1203577);
  const impact = await api(`/accounts/prod-account/instances/${n1.id}/impact`);
  assert.equal(impact.status, 200, JSON.stringify(impact.json));
  assert.ok(impact.json.ipv4.includes('10.0.1.2'));
  assert.ok(impact.json.nbNodes.some(x => x.nodebalancer === 'lb-cred-test' && x.address.startsWith('10.0.1.2:')), JSON.stringify(impact.json.nbNodes));

  let after = (await api('/credentials')).json.certificates.find(c => c.id === cert.id);
  assert.equal(after.usage.total, 1);
  assert.equal(after.usage.refs[0].label, 'lb-cred-test');
  assert.equal(after.usage.refs[0].versionMatch, true);

  // D-07: an HTTPS listener created outside the platform (CCM / external) with
  // the same leaf certificate must be reconciled into the usage list, even though
  // it has no lb-records entry, and it must block deletion.
  const extCreate = await fetch(mockBase + '/v4/nodebalancers', {
    method: 'POST', headers: { Authorization: 'Bearer cred-prod-token', 'Content-Type': 'application/json' },
    body: JSON.stringify({ label: 'external-cred-lb', region: 'ap-northeast', type: 'common', configs: [
      { protocol: 'https', port: 443, algorithm: 'roundrobin', check: 'connection', nodes: [{ label: 'web-prod-01', address: '10.0.1.2:8443', weight: 100, mode: 'accept' }],
        ssl_cert: certA.certificateChain, ssl_key: certA.privateKey },
    ] }),
  });
  assert.equal(extCreate.status, 200);
  const extNb = await extCreate.json();
  after = (await api('/credentials')).json.certificates.find(c => c.id === cert.id);
  assert.equal(after.usage.total, 2, JSON.stringify(after.usage));
  const extRef = after.usage.refs.find(r => r.label === 'external-cred-lb');
  assert.ok(extRef, 'external HTTPS listener should be recognized');
  assert.equal(extRef.external, true);
  assert.equal(extRef.versionMatch, true);
  assert.equal((await api(`/credentials/certificates/${cert.id}`, { method: 'DELETE' })).status, 409, 'externally referenced certificate must not be deleted');
  assert.equal((await fetch(mockBase + `/v4/nodebalancers/${extNb.id}`, { method: 'DELETE', headers: { Authorization: 'Bearer cred-prod-token' } })).status, 200);
  after = (await api('/credentials')).json.certificates.find(c => c.id === cert.id);
  assert.equal(after.usage.total, 1);
  assert.equal((await api(`/credentials/certificates/${cert.id}`, { method: 'DELETE' })).status, 409, 'referenced certificate must not be deleted');

  // disable a referenced certificate: existing LB record remains, new preflight is refused
  await api(`/credentials/certificates/${cert.id}/status`, { method: 'PATCH', body: { status: 'disabled' } });
  assert.equal((await api('/nodebalancers/preflight', { method: 'POST', body: { ...lbBody, label: 'lb-cred-test-2' } })).json.ok, false);
  await api(`/credentials/certificates/${cert.id}/status`, { method: 'PATCH', body: { status: 'active' } });

  // replace certificate: v2, existing LB is NOT auto-switched, usage shows a version mismatch
  const rep = await api(`/credentials/certificates/${cert.id}/replace`, { method: 'POST', body: { certificateChain: certA2.certificateChain, privateKey: certA2.privateKey } });
  assert.equal(rep.status, 200, JSON.stringify(rep.json));
  assert.equal(rep.json.certificate.version, 2);
  assert.equal(rep.json.certificate.previousVersions[0].version, 1);
  after = (await api('/credentials')).json.certificates.find(c => c.id === cert.id);
  assert.equal(after.usage.total, 1);
  assert.equal(after.usage.refs[0].versionMatch, false);
  assert.ok(!JSON.stringify(rep.json).includes('PRIVATE KEY'));
  assert.equal((await api(`/credentials/certificates/${cert.id}/replace`, { method: 'POST', body: { certificateChain: certA2.certificateChain, privateKey: certA2.privateKey } })).status, 409);
  // the encryption key is service-side only; disk still must not contain a PEM private key after replace
  assert.ok(!fs.readFileSync(path.join(dir, 'credentials.json'), 'utf8').includes('BEGIN PRIVATE KEY'));
  // explicitly apply the new version to the existing LB: this is the "confirm switch" step
  const applied = await api(`/accounts/prod-account/nodebalancers/${nbId}/certificate`, { method: 'POST', body: { certificateId: cert.id } });
  assert.equal(applied.status, 200, JSON.stringify(applied.json));
  assert.equal(applied.json.certificate.version, 2);
  after = (await api('/credentials')).json.certificates.find(c => c.id === cert.id);
  assert.equal(after.usage.refs[0].versionMatch, true);
  assert.equal(applied.json.record.certificateVersion, 2);

  // deleting the LB removes the reference and lets the certificate be deleted
  const delLb = await api(`/accounts/prod-account/nodebalancers/${nbId}`, { method: 'DELETE' });
  assert.equal(delLb.status, 200, JSON.stringify(delLb.json));
  after = (await api('/credentials')).json.certificates.find(c => c.id === cert.id);
  assert.equal(after.usage.total, 0);
  const delCert = await api(`/credentials/certificates/${cert.id}`, { method: 'DELETE' });
  assert.equal(delCert.status, 200, JSON.stringify(delCert.json));
  assert.equal((await api('/credentials')).json.certificates.some(c => c.id === cert.id), false);

  // remove the template, then SSH key deletion still guards on hosts that were created with it
  assert.equal((await api(`/boot-templates/${encodeURIComponent(tpl.id)}`, { method: 'DELETE' })).status, 200);
  sshKey = (await api('/credentials')).json.sshKeys.find(k => k.id === sshKey.id);
  assert.equal(sshKey.usage.templates, 0);
  assert.equal(sshKey.usage.hosts, 1);
  assert.equal((await api(`/credentials/ssh-keys/${sshKey.id}`, { method: 'DELETE' })).status, 409);

  // D-07: after the host is destroyed, refresh live usage; the BootJob remains
  // historical but it must no longer inflate key usage or block deletion.
  assert.equal((await api(`/accounts/prod-account/instances/${newHost.id}`, { method: 'DELETE' })).status, 200);
  view = await api('/credentials');
  sshKey = view.json.sshKeys.find(k => k.id === sshKey.id);
  assert.equal(sshKey.usage.hosts, 0, 'destroyed host must not keep using the SSH key');
  assert.equal(sshKey.usage.total, 0);
  assert.equal((await api(`/credentials/ssh-keys/${sshKey.id}`, { method: 'DELETE' })).status, 200);

  // final summary is still internally consistent
  view = await api('/credentials');
  assert.equal(view.json.stats.ssh.total, 0);
  assert.equal(view.json.stats.tls.total, 0);
  assert.equal(view.json.stats.resourceRefs, 0);
});
