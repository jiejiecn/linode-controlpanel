import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  validateFirewallLabel, normalizeTags, normalizeIPv4Cidr, normalizeIPv6Cidr, normalizePorts,
  normalizeRuleInput, normalizeRuleSetInput, fwRisks, fwRiskDelta, fwRuleSummary, protocolSupportsPorts, ruleFingerprint,
} from '../web/firewall.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'linode-firewalls-test-'));
const MOCK_PORT = 19251, PORT = 18251;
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

const safeRule = (protocol, ports, ipv4, label) => ({
  protocol, ...(ports ? { ports } : {}), addresses: { ipv4: [ipv4] }, action: 'ACCEPT', ...(label ? { label } : {}),
});
const validRules = () => ({
  inbound_policy: 'DROP', outbound_policy: 'ACCEPT',
  inbound: [
    { protocol: 'TCP', ports: '443', addresses: { ipv4: ['0.0.0.0/0'], ipv6: ['::/0'] }, action: 'ACCEPT', label: 'https-public', description: '公开 HTTPS' },
    { protocol: 'TCP', ports: '22', addresses: { ipv4: ['203.0.113.10'] }, action: 'ACCEPT', label: 'ssh-office' },
  ],
  outbound: [],
});

test('firewall validation helpers mirror documented Linode constraints', () => {
  for (const ok of ['web-public', 'checkout-edge', 'a1b', 'A_B.C']) assert.equal(validateFirewallLabel(ok), null, ok);
  for (const bad of ['', 'ab', '-abc', 'abc-', 'a--b', 'a__b', 'a..b', 'bad name', 'a'.repeat(33), 'admin@example']) assert.ok(validateFirewallLabel(bad), bad);

  assert.deepEqual(normalizeTags(['prod', 'web', 'prod', '  ']), { tags: ['prod', 'web'], errors: [] });
  assert.match(normalizeTags(['bad tag']).errors[0], /格式无效/);
  assert.match(normalizeTags(Array.from({ length: 21 }, (_, i) => `t${i}`)).errors[0], /最多 20/);

  assert.equal(normalizeIPv4Cidr('203.0.113.10'), '203.0.113.10/32');
  assert.equal(normalizeIPv4Cidr('203.0.113.7/24'), '203.0.113.0/24');
  assert.equal(normalizeIPv4Cidr('0.0.0.0/0'), '0.0.0.0/0');
  for (const bad of ['256.1.1.1', '1.2.3', '1.2.3.4/33', '01.2.3.4', '1.2.3.4/024', 'example.com']) assert.equal(normalizeIPv4Cidr(bad), null, bad);

  assert.equal(normalizeIPv6Cidr('2001:DB8:0:0:0:0:0:1'), '2001:db8::1/128');
  assert.equal(normalizeIPv6Cidr('2001:db8:1:2:3:4:5:6/64'), '2001:db8:1:2::/64');
  assert.equal(normalizeIPv6Cidr('::1'), '::1/128');
  assert.equal(normalizeIPv6Cidr('::ffff:192.0.2.1'), '::ffff:c000:201/128');
  for (const bad of ['2001:db8::/129', '2001:db8:::1', '::1::2', '2001:db8::g', '203.0.113.1']) assert.equal(normalizeIPv6Cidr(bad), null, bad);

  assert.deepEqual(normalizePorts('22, 80, 443-445'), { ok: true, value: '22, 80, 443-445' });
  assert.deepEqual(normalizePorts(''), { ok: true, value: null });
  assert.match(normalizePorts('080').error, /前导零/);
  assert.match(normalizePorts('443-443').error, /结束值必须大于起始值/);
  assert.match(normalizePorts('0').error, /1–65535/);
  assert.match(normalizePorts('70000').error, /1–65535/);
  assert.match(normalizePorts('1,2,3,4,5,6,7,8,9,10,11,12,13,14,15-16').error, /最多 15/);
  assert.match(normalizePorts('80,,443').error, /端口格式无效/);

  const icmp = normalizeRuleInput({ protocol: 'ICMP', addresses: { ipv4: ['0.0.0.0/0'] }, action: 'ACCEPT' });
  assert.equal(icmp.rule.protocol, 'ICMP'); assert.ok(!('ports' in icmp.rule));
  assert.match(normalizeRuleInput({ protocol: 'ICMP', ports: '22', addresses: { ipv4: ['0.0.0.0/0'] }, action: 'ACCEPT' }).errors[0], /不支持填写端口/);
  const numeric6 = normalizeRuleInput({ protocol: '6', ports: '22', addresses: { ipv4: ['0.0.0.0/0'] }, action: 'ACCEPT' });
  assert.equal(numeric6.rule.protocol, '6'); assert.equal(protocolSupportsPorts(numeric6.rule.protocol), true);
  assert.equal(normalizeRuleInput({ protocol: '50', addresses: { ipv4: ['0.0.0.0/0'] }, action: 'DROP' }).rule.protocol, '50');

  const many = normalizeRuleInput({ protocol: 'TCP', ports: '80', addresses: { ipv4: ['10.0.0.1', '10.0.0.2', '10.0.0.3/24'] }, action: 'ACCEPT' }).rule;
  assert.deepEqual(many.addresses.ipv4, ['10.0.0.1/32', '10.0.0.2/32', '10.0.0.0/24']);
  assert.match(normalizeRuleInput({ protocol: 'TCP', ports: '80', addresses: {}, action: 'ACCEPT' }).errors[0], /至少填写一个/);
  const prefix = normalizeRuleInput({ protocol: 'TCP', ports: '80', addresses: { ipv4: ['pl::vpcs:1234'] }, action: 'ACCEPT' }).rule;
  assert.deepEqual(prefix.addresses, { ipv4: ['pl::vpcs:1234'] });
  assert.deepEqual(normalizeRuleInput({ ruleset: 123 }).rule, { ruleset: 123 });
  for (const bad of ['ab', 'a'.repeat(33)]) assert.match(normalizeRuleInput({ protocol: 'TCP', addresses: { ipv4: ['10.0.0.1'] }, action: 'ACCEPT', label: bad }).errors[0], /3–32/);
  assert.match(normalizeRuleInput({ protocol: 'TCP', addresses: { ipv4: ['10.0.0.1'] }, action: 'ACCEPT', description: 'x'.repeat(101) }).errors[0], /100/);

  const set25 = normalizeRuleSetInput({ inbound_policy: 'DROP', outbound_policy: 'ACCEPT', inbound: Array.from({ length: 20 }, () => safeRule('TCP', '443', '10.0.0.1')), outbound: Array.from({ length: 5 }, () => safeRule('TCP', '443', '10.0.0.1')) });
  assert.equal(set25.errors.length, 0); assert.equal(set25.rules.inbound.length, 20); assert.equal(set25.rules.outbound.length, 5);
  const set26 = normalizeRuleSetInput({ inbound_policy: 'DROP', outbound_policy: 'ACCEPT', inbound: Array.from({ length: 21 }, () => safeRule('TCP', '443', '10.0.0.1')), outbound: Array.from({ length: 5 }, () => safeRule('TCP', '443', '10.0.0.1')) });
  assert.match(set26.errors[0], /合计最多 25 条/);
  assert.match(normalizeRuleSetInput({ inbound_policy: 'MAYBE', outbound_policy: 'ACCEPT', inbound: [], outbound: [] }).errors[0], /策略/);
  assert.ok(ruleFingerprint(normalizeRuleInput(safeRule('TCP', '443', '0.0.0.0/0')).rule).includes('"protocol":"TCP"'));
  assert.match(fwRuleSummary(normalizeRuleInput({ protocol: 'TCP', ports: '22', addresses: { ipv4: ['0.0.0.0/0'] }, action: 'ACCEPT', label: 'ssh' }).rule), /允许 来自 所有 IPv4 的 TCP \/ 22 流量/);

  // Risk detection understands numeric protocols too, and only flags widened/new exposure.
  const any = { ipv4: ['0.0.0.0/0'], ipv6: ['::/0'] };
  assert.deepEqual(fwRisks({ rules: { inbound_policy: 'DROP', inbound: [{ protocol: '6', ports: '22', addresses: { ipv4: ['0.0.0.0/0'] }, action: 'ACCEPT' }] } }).map(r => r.key), ['ssh']);
  const baseline = { inbound_policy: 'DROP', outbound_policy: 'ACCEPT', inbound: [], outbound: [] };
  assert.deepEqual(fwRiskDelta(baseline, { ...baseline, inbound: [{ protocol: 'TCP', ports: '22', addresses: { ipv4: ['0.0.0.0/0'] }, action: 'ACCEPT' }] }), ['ssh']);
  const ssh4 = { ...baseline, inbound: [{ protocol: 'TCP', ports: '22', addresses: { ipv4: ['0.0.0.0/0'] }, action: 'ACCEPT' }] };
  assert.deepEqual(fwRiskDelta(ssh4, { ...ssh4, inbound: [...ssh4.inbound, { protocol: 'TCP', ports: '22', addresses: { ipv6: ['::/0'] }, action: 'ACCEPT' }] }), ['ssh']);
  assert.deepEqual(fwRiskDelta(ssh4, { ...ssh4, inbound: [...ssh4.inbound, { protocol: 'TCP', ports: '22', addresses: { ipv4: ['203.0.113.10/32'] }, action: 'ACCEPT' }] }), []);
  assert.deepEqual(fwRiskDelta(baseline, { ...baseline, inbound: [{ protocol: 'ICMP', addresses: { ipv4: ['0.0.0.0/0'] }, action: 'ACCEPT' }] }), []);
  assert.deepEqual(fwRiskDelta(baseline, { ...baseline, inbound_policy: 'ACCEPT' }), ['open']);
  assert.deepEqual(fwRiskDelta(ssh4, { ...ssh4, inbound: [{ protocol: 'TCP', ports: '22', addresses: any, action: 'ACCEPT' }] }), ['ssh']);
});

test('firewalls: options, create, scoped edit, rule replacement, permissions and partial retry', async t => {
  const tokens = [
    { id: 'prod-account', name: '生产账号', email: 'prod@example.com', username: 'prod-admin', token: 'fw-prod-token', scopes: null },
    { id: 'test-account', name: '测试账号', email: 'dev@example.com', username: 'dev-ops', token: 'fw-dev-token', scopes: null },
    { id: 'readonly-account', name: '只读防火墙', email: 'readonly@example.com', username: 'readonly', token: 'fw-global-rofw', scopes: null },
  ];
  const dataFile = path.join(dir, 'tokens.json'); fs.writeFileSync(dataFile, JSON.stringify(tokens));
  await start('test/mock-api.js', {
    MOCK_PORT: String(MOCK_PORT),
    MOCK_FW_REJECT_RULES_LABELS: 'partial-fw',
  }, `mock linode api on ${MOCK_PORT}`);
  await start('server/index.js', {
    PORT: String(PORT), HOST: '127.0.0.1', LINODE_API_URL: mockBase, DATA_FILE: dataFile,
    AUTH_FILE: path.join(dir, 'auth.json'), PANEL_USER: 'fwadmin', PANEL_PASSWORD: 'FwPass#2026',
  }, 'Linode Panel:');
  t.after(() => { for (const c of children) c.kill(); try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });

  const login = await fetch(base + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'fwadmin', password: 'FwPass#2026' }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const api = async (p, { method = 'GET', body } = {}) => {
    const res = await fetch(base + '/api' + p, {
      method, headers: { cookie, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let json = null; try { json = await res.json(); } catch {}
    return { status: res.status, json };
  };

  // options: all accounts, write visibility, and fresh edit data
  let r = await api('/firewall-options');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.accounts.length, 3);
  assert.equal(r.json.accounts.find(a => a.id === 'prod-account').canWrite, true);
  assert.equal(r.json.accounts.find(a => a.id === 'readonly-account').canWrite, false);
  assert.equal(r.json.can.write, true);
  r = await api('/firewall-options?accountId=prod-account&firewallId=173115897');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.firewall.label, 'web-public');
  assert.equal(r.json.firewall.rules.version, 7);
  assert.equal(r.json.firewall.entities.length, 3);
  assert.equal(r.json.can.write, true);
  assert.equal((await api('/firewall-options?accountId=prod-account&firewallId=999999')).status, 404);

  // validation & permission on create
  const createBody = over => ({ accountId: 'prod-account', label: 'checkout-edge', tags: ['prod', 'web'], rules: validRules(), ...over });
  r = await api('/firewalls', { method: 'POST', body: createBody({ accountId: 'readonly-account' }) });
  assert.equal(r.status, 403, JSON.stringify(r.json)); assert.match(r.json.error, /读写权限/);
  r = await api('/firewalls', { method: 'POST', body: createBody({ label: 'ab' }) }); assert.equal(r.status, 400); assert.match(r.json.error, /3–32/);
  r = await api('/firewalls', { method: 'POST', body: createBody({ label: 'web-public' }) }); assert.equal(r.status, 400); assert.match(r.json.error, /已存在/);
  const badPortRules = validRules(); badPortRules.inbound[0].ports = '080';
  r = await api('/firewalls', { method: 'POST', body: createBody({ rules: badPortRules }) }); assert.equal(r.status, 400); assert.match(r.json.error, /前导零/);
  const tooMany = validRules(); tooMany.inbound = Array.from({ length: 26 }, () => safeRule('TCP', '443', '10.0.0.1'));
  r = await api('/firewalls', { method: 'POST', body: createBody({ rules: tooMany }) }); assert.equal(r.status, 400); assert.match(r.json.error, /合计最多 25 条/);

  // create: bare IP normalised, tag stored, version starts at 1
  r = await api('/firewalls', { method: 'POST', body: createBody() });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.ok, true); assert.equal(r.json.partial, false);
  assert.equal(r.json.firewall.accountId, 'prod-account'); assert.equal(r.json.firewall.accountName, '生产账号');
  assert.equal(r.json.firewall.rules.version, 1); assert.match(r.json.firewall.rules.fingerprint, /^[0-9a-f]{8}$/);
  assert.equal(r.json.firewall.rules.inbound[1].addresses.ipv4[0], '203.0.113.10/32');
  assert.deepEqual(r.json.firewall.tags, ['prod', 'web']);
  assert.deepEqual(r.json.steps.map(s => s.key), ['create']);
  const created = r.json.firewall;
  r = await api('/firewalls'); assert.ok(r.json.items.some(f => f.id === created.id && f.label === 'checkout-edge'));

  // metadata only: one PUT, rules untouched, versions unchanged
  const metaBody = { label: 'checkout-edge-prod', tags: ['prod', 'web', 'edge'], status: 'disabled', rules: created.rules };
  r = await api(`/firewalls/prod-account/${created.id}`, { method: 'PUT', body: metaBody });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.ok, true); assert.equal(r.json.partial, false);
  assert.deepEqual(r.json.steps.map(s => s.key), ['details']);
  assert.equal(r.json.firewall.label, 'checkout-edge-prod'); assert.equal(r.json.firewall.status, 'disabled');
  assert.deepEqual(r.json.firewall.tags, ['prod', 'web', 'edge']); assert.equal(r.json.firewall.rules.version, 1);

  // re-enable only -> again metadata only
  const enabled = { ...metaBody, status: 'enabled' };
  r = await api(`/firewalls/prod-account/${created.id}`, { method: 'PUT', body: enabled });
  assert.equal(r.status, 200); assert.equal(r.json.ok, true); assert.deepEqual(r.json.steps.map(s => s.key), ['details']); assert.equal(r.json.firewall.rules.version, 1);

  // no-change update must not call any upstream write
  r = await api(`/firewalls/prod-account/${created.id}`, { method: 'PUT', body: enabled });
  assert.equal(r.status, 200); assert.equal(r.json.ok, true); assert.deepEqual(r.json.steps, []); assert.equal(r.json.changes.count, 0);

  // whole rule set: add outbound rule and a restricted inbound rule; version increments once
  const nextRules = { ...validRules(), inbound: [...validRules().inbound, { protocol: 'TCP', ports: '9100', addresses: { ipv4: ['10.0.1.0/24'] }, action: 'ACCEPT', label: 'metrics-vpc', description: 'Prometheus 抓取' }], outbound: [{ protocol: 'TCP', ports: '443', addresses: { ipv4: ['0.0.0.0/0'], ipv6: ['::/0'] }, action: 'ACCEPT', label: 'https-out' }] };
  r = await api(`/firewalls/prod-account/${created.id}`, { method: 'PUT', body: { label: enabled.label, tags: enabled.tags, status: 'enabled', rules: nextRules } });
  assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.json.ok, true); assert.equal(r.json.partial, false);
  assert.deepEqual(r.json.steps.map(s => s.key), ['rules']);
  assert.equal(r.json.firewall.rules.version, 2); assert.equal(r.json.firewall.rules.inbound.length, 3); assert.equal(r.json.firewall.rules.outbound.length, 1);
  assert.notEqual(r.json.firewall.rules.fingerprint, created.rules.fingerprint);

  // locked account, validation and read-only permissions
  r = await api(`/firewalls/prod-account/${created.id}`, { method: 'PUT', body: { accountId: 'test-account', label: 'checkout-edge-prod' } });
  assert.equal(r.status, 400); assert.match(r.json.error, /账号.*不可更换/);
  r = await api(`/firewalls/prod-account/${created.id}`, { method: 'PUT', body: { label: 'bad--name' } }); assert.equal(r.status, 400);
  r = await api('/firewalls/readonly-account/175300112', { method: 'PUT', body: { label: 'readonly-renamed' } });
  assert.equal(r.status, 403, JSON.stringify(r.json)); assert.match(r.json.error, /读写权限/);

  // partial failure: metadata succeeds, rules rejected once. The response keeps the real state.
  r = await api('/firewalls', { method: 'POST', body: { accountId: 'test-account', label: 'partial-initial', tags: [], rules: validRules() } });
  assert.equal(r.status, 201, JSON.stringify(r.json)); const partial = r.json.firewall;
  const partialRules = { ...validRules(), inbound: [...validRules().inbound, safeRule('TCP', '8080', '203.0.113.10', 'metrics-dev')] };
  const partialBody = { label: 'partial-fw', tags: ['dev'], status: 'enabled', rules: partialRules };
  r = await api(`/firewalls/test-account/${partial.id}`, { method: 'PUT', body: partialBody });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.ok, false); assert.equal(r.json.partial, true);
  assert.equal(r.json.steps.find(s => s.key === 'details').ok, true);
  assert.equal(r.json.steps.find(s => s.key === 'rules').ok, false);
  assert.match(r.json.steps.find(s => s.key === 'rules').message, /live migration/);
  assert.equal(r.json.firewall.label, 'partial-fw'); assert.equal(r.json.firewall.tags[0], 'dev');
  assert.equal(r.json.firewall.rules.inbound.length, 2); assert.equal(r.json.firewall.rules.version, 1);
  // retry the same full draft: metadata is already equal, so only rules are sent; the one-shot hook is consumed.
  r = await api(`/firewalls/test-account/${partial.id}`, { method: 'PUT', body: partialBody });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.ok, true); assert.equal(r.json.partial, false);
  assert.deepEqual(r.json.steps.map(s => s.key), ['rules']);
  assert.equal(r.json.firewall.rules.version, 2); assert.equal(r.json.firewall.rules.inbound.length, 3);
});
