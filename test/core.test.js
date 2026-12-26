import test from 'node:test';
import assert from 'node:assert/strict';
import { groupInstances, groupItems } from '../web/group.js';
import { fetchAll, linodeFetch, listAll, validateResize, parseScopes, scopeAllows, classifyError, nodeMatchesIps, eventsFilter, eventsFilterForEntity, slimEvent, slimMaintenance, summarizePools, upgradeTarget, versionCmp } from '../server/linode.js';
import { actionName } from '../web/eventvocab.js';
import { maintenanceGroup, sortMaintenance } from '../web/maintenance.js';
import { hashPassword, verifyPassword, signSession, readSession, parseCookies, createThrottle, passwordProblem, usernameProblem } from '../server/auth.js';
import { vpcSummary, gatewayOf } from '../web/vpc.js';
import { fwSummary, fwRisks, portsInclude } from '../web/firewall.js';
import { transferUsage, accountTransfer, fmtBytes, fmtTransfer, fmtUSD } from '../web/format.js';
import { monthWindow, addMonths, periodOf, periodText, invoiceMonth, bucket, billingSummary, niceScale, money, pctChange, toCsv, categoryOf, summarizeItems, usageText } from '../web/billing.js';
import { slimInvoice, slimInvoiceItem } from '../server/linode.js';
import { normalizeSeverity, severityNumber, slimTicket, slimReply, validateTicketInput, validateReplyInput, ticketCreateBody, sortTicketsNewestFirst, sortRepliesOldestFirst } from '../server/tickets.js';
import { ticketStats, filterTickets, ticketStatus, ticketSeverity, canReplyTicket, latestTicket, ticketEntityText, ticketDescriptionPreview } from '../web/tickets.js';
import { base32Encode, base32Decode, randomTotpSecret, totpCode, verifyTotp, buildOtpauthUri, generateRecoveryCodes, normalizeRecoveryCode } from '../server/totp.js';
import { loadConfig } from '../server/config.js';
import os from 'node:os';
import path from 'node:path';

test('parseScopes handles *, explicit levels and missing header', () => {
  const all = { linodes: 'read_write', nodebalancers: 'read_write', volumes: 'read_write', events: 'read_write', lke: 'read_write', images: 'read_write', firewall: 'read_write', account: 'read_write', vpc: 'read_write', ips: 'read_write', domains: 'read_write' };
  const none = Object.fromEntries(Object.keys(all).map(k => [k, 'none']));
  assert.deepEqual(parseScopes('*'), all);
  assert.deepEqual(parseScopes('linodes:read_write volumes:read_only events:read_only account:read_only'), { ...none, linodes: 'read_write', vpc: 'read_write', volumes: 'read_only', events: 'read_only', account: 'read_only' });
  assert.deepEqual(parseScopes('linodes:read_only,linodes:read_write'), { ...none, linodes: 'read_write', vpc: 'read_write' });
  // Current OAuth headers don't advertise vpc; VPC follows linodes unless vpc is explicit.
  assert.equal(parseScopes('linodes:read_only').vpc, 'read_only');
  assert.equal(parseScopes('linodes:read_write vpc:read_only').vpc, 'read_only');
  assert.equal(scopeAllows({ linodes: 'read_write', vpc: 'none' }, 'vpc', 'read_write'), true);
  assert.equal(scopeAllows({ linodes: 'read_only', vpc: 'none' }, 'vpc', 'read_write'), false);
  assert.equal(scopeAllows({ linodes: 'read_write', vpc: 'read_only' }, 'vpc', 'read_write'), false);
  assert.equal(scopeAllows({ linodes: 'read_only', vpc: 'read_write' }, 'vpc', 'read_write'), true);
  // some endpoints answer "unknown" (or an empty value): that is not a scope list, so permissions stay unknown
  assert.equal(parseScopes('unknown'), null);
  assert.equal(parseScopes(''), null);
  // firewall scope is singular in X-OAuth-Scopes
  assert.equal(parseScopes('firewall:read_only').firewall, 'read_only');
  // VPC has its own OAuth scope
  assert.equal(parseScopes('vpc:read_write').vpc, 'read_write');
  assert.equal(scopeAllows(parseScopes('vpc:read_only'), 'vpc', 'read_write'), false);
  assert.equal(scopeAllows(parseScopes('vpc:read_write'), 'vpc', 'read_write'), true);
  // Reserved IPs and Domains use their own OAuth scopes.
  assert.deepEqual(parseScopes('ips:read_only domains:read_write'), { ...none, ips: 'read_only', domains: 'read_write' });
  assert.equal(scopeAllows(parseScopes('ips:read_only'), 'ips', 'read_write'), false);
  assert.equal(scopeAllows(parseScopes('domains:read_write'), 'domains', 'read_write'), true);
  // scopes recorded before a key existed count as unknown -> allowed
  assert.equal(scopeAllows({ linodes: 'read_only' }, 'events'), true);
  assert.equal(parseScopes(null), null);
  assert.equal(scopeAllows(null, 'volumes', 'read_write'), true);
  assert.equal(scopeAllows(parseScopes('volumes:read_only'), 'volumes', 'read_write'), false);
});

test('support tickets: normalize API severity, status and entity fields', () => {
  assert.equal(normalizeSeverity(1), 'major');
  assert.equal(normalizeSeverity('2'), 'moderate');
  assert.equal(normalizeSeverity(3), 'low');
  assert.equal(normalizeSeverity('unknown'), 'moderate');
  assert.equal(severityNumber('major'), 1);
  assert.equal(severityNumber('low'), 3);
  const t = slimTicket({ id: 31024, summary: '计费咨询', description: '...', status: 'new', severity: 2, created: '2026-12-21T01:00:00', entity: { id: 5, type: 'linode', label: 'box' }, attachments: [{}, {}] });
  assert.deepEqual(t, { id: 31024, summary: '计费咨询', status: 'new', severity: 'moderate', description: '...', entity: { id: 5, type: 'linode', label: 'box', url: null }, created: '2026-12-21T01:00:00', updated: null, closed: null, opened_by: null, attachments: 2 });
  assert.equal(slimReply({ id: 1, description: 'hi', created_by: 'Linode Support' }).created_by, 'Linode Support');
});

test('support tickets: validate create and reply input before hitting the API', () => {
  assert.match(validateTicketInput({ summary: '', description: 'x' }), /主题/);
  assert.match(validateTicketInput({ summary: 'x', description: '  ' }), /描述/);
  assert.match(validateTicketInput({ summary: 'x'.repeat(256), description: 'y' }), /255/);
  assert.equal(validateTicketInput({ summary: '无法 SSH', description: '详细描述', severity: 'low' }), null);
  assert.deepEqual(ticketCreateBody({ summary: ' 无法 SSH ', description: ' 详细描述 ', severity: 'major' }), { summary: '无法 SSH', description: '详细描述', severity: 1 });
  assert.match(validateReplyInput({ description: '  ' }), /不能为空/);
  assert.equal(validateReplyInput({ description: '已收到，我们正在排查。' }), null);
});

test('support tickets: sorting, stats, filters and reply availability', () => {
  const list = [
    { id: 3, status: 'closed', summary: '账单格式', description: '', accountId: 'a', updated: '2026-12-01T00:00:00' },
    { id: 2, status: 'open', summary: '节点启动中', description: 'k8s', accountId: 'b', updated: '2026-12-20T10:00:00' },
    { id: 1, status: 'new', summary: '无法 SSH', description: '', accountId: 'a', created: '2026-12-21T01:00:00', updated: '2026-12-21T01:00:00' },
  ];
  assert.deepEqual(sortTicketsNewestFirst(list).map(t => t.id), [1, 2, 3]);
  assert.deepEqual(sortRepliesOldestFirst([{ id: 8, created: '2026-12-21T02:00:00' }, { id: 7, created: '2026-12-20T02:00:00' }]).map(t => t.id), [7, 8]);
  assert.deepEqual(ticketStats(list), { total: 3, new: 1, open: 1, closed: 1, active: 2 });
  assert.deepEqual(filterTickets(list, { status: 'new' }).map(t => t.id), [1]);
  assert.deepEqual(filterTickets(list, { accountId: 'a' }).map(t => t.id), [1, 3]);
  assert.deepEqual(filterTickets(list, { keyword: 'k8s' }).map(t => t.id), [2]);
  assert.deepEqual(filterTickets(list, { keyword: '#3' }).map(t => t.id), [3]);
  assert.equal(latestTicket(list).id, 1);
  assert.equal(canReplyTicket(list[0]), false);
  assert.equal(canReplyTicket(list[1]), true);
  assert.equal(ticketStatus('new').label, '待处理');
  assert.equal(ticketSeverity('major').tone, 'bad');
  assert.equal(ticketEntityText({ entity: { type: 'linode', label: 'db-master' } }), '云主机 · db-master');
  assert.equal(ticketDescriptionPreview('a'.repeat(130), 20).length, 20);
});

test('classifyError tells invalid tokens from missing scopes', () => {
  const s = parseScopes('linodes:read_write');
  assert.equal(classifyError({ status: 401, message: 'Invalid Token' }, s, 'volumes'), 'auth');
  assert.equal(classifyError({ status: 401, message: 'Unauthorized' }, s, 'volumes'), 'scope');
  assert.equal(classifyError({ status: 401, message: 'Unauthorized' }, s, 'linodes'), 'auth');
  assert.equal(classifyError({ status: 500, message: 'boom' }, s, 'linodes'), 'other');
});

test('listAll skips accounts whose scopes exclude the resource and reports scopes seen', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; return { ok: true, status: 200, headers: { get: () => '*' }, text: async () => JSON.stringify({ data: [{ id: 1 }], pages: 1 }) }; };
  const d = await listAll([
    { id: 'A', name: '甲', token: 't1', scopes: parseScopes('linodes:read_write') },
    { id: 'B', name: '乙', token: 't2' },
  ], '/nodebalancers', { scopeKey: 'nodebalancers', fetchImpl });
  assert.equal(calls, 1);
  assert.equal(d.accounts[0].errorKind, 'scope');
  assert.deepEqual(d.items.map(i => i.accountId), ['B']);
  assert.equal(d.scopes.B.nodebalancers, 'read_write');
});

test('nodeMatchesIps compares the address host part', () => {
  assert.equal(nodeMatchesIps('192.168.1.5:80', ['45.1.1.1', '192.168.1.5']), true);
  assert.equal(nodeMatchesIps('192.168.1.50:80', ['192.168.1.5']), false);
  assert.equal(nodeMatchesIps('192.168.1.5:80', ['192.168.1.5/17']), true);
});

test('nodebalancer group by type defaults to common', () => {
  const nbs = [{ id: 1, type: 'premium', accountId: 'A' }, { id: 2, accountId: 'A' }, { id: 3, type: 'common', accountId: 'B' }];
  const g = groupItems(nbs, 'type', { typeOf: i => i.type || 'common', typeLabel: k => ({ common: '普通', premium: '高级' })[k] });
  assert.deepEqual(g.map(x => [x.label, x.items.map(i => i.id)]), [['高级', [1]], ['普通', [2, 3]]]);
});

test('volume group by attach status, unattached last', () => {
  const vols = [
    { id: 1, accountId: 'A', linode_id: null },
    { id: 2, accountId: 'A', linode_id: 10 },
    { id: 3, accountId: 'B', linode_id: 10, linode_label: 'b-web' },
    { id: 4, accountId: 'A', linode_id: 10 },
  ];
  const g = groupItems(vols, 'attach', { linodeLabel: (acc, id) => (acc === 'A' && id === 10 ? 'a-web' : undefined) });
  assert.deepEqual(g.map(x => [x.label, x.items.map(i => i.id)]), [
    ['已挂载到 a-web', [2, 4]], ['已挂载到 b-web', [3]], ['未挂载', [1]],
  ]);
});

test('listAll isolates a failing account', async () => {
  const fetchImpl = async (url, init) => init.headers.Authorization.endsWith('bad')
    ? { ok: false, status: 403, text: async () => JSON.stringify({ errors: [{ reason: 'Unauthorized' }] }) }
    : { ok: true, status: 200, text: async () => JSON.stringify({ data: [{ id: 7 }], pages: 1 }) };
  const d = await listAll([{ id: 'A', name: '甲', token: 'good' }, { id: 'B', name: '乙', token: 'bad' }], '/volumes', { fetchImpl });
  assert.deepEqual(d.items, [{ id: 7, accountId: 'A', accountName: '甲' }]);
  assert.equal(d.accounts[0].error, undefined);
  assert.equal(d.accounts[1].error, 'Unauthorized');
});

test('validateResize only allows growth', () => {
  assert.match(validateResize(20, 20), /大于/);
  assert.match(validateResize(20, 10), /大于/);
  assert.match(validateResize(20, 'x'), /整数/);
  assert.match(validateResize(20, 20000), /16384/);
  assert.equal(validateResize(20, 30), null);
});

const inst = [
  { id: 1, label: 'a', region: 'us-east', type: 'g6-nanode-1', accountId: 'A', accountName: '甲' },
  { id: 2, label: 'b', region: 'ap-south', type: 'g6-nanode-1', accountId: 'B', accountName: '乙' },
  { id: 3, label: 'c', region: 'us-east', type: 'g6-standard-2', accountId: 'A', accountName: '甲' },
];

test('group by account keeps empty/error accounts', () => {
  const g = groupInstances(inst, 'account', {}, [{ id: 'A', name: '甲' }, { id: 'B', name: '乙' }, { id: 'C', name: '丙', error: 'bad' }]);
  assert.deepEqual(g.map(x => [x.label, x.items.length]), [['甲', 2], ['乙', 1], ['丙', 0]]);
  assert.equal(g[2].error, 'bad');
});

test('group by region / type uses meta labels', () => {
  const meta = { regions: { 'us-east': 'Newark', 'ap-south': 'Singapore' }, types: { 'g6-nanode-1': 'Nanode 1GB', 'g6-standard-2': 'Linode 4GB' } };
  assert.deepEqual(groupInstances(inst, 'region', meta).map(x => [x.label, x.items.length]), [['Newark', 2], ['Singapore', 1]]);
  assert.deepEqual(groupInstances(inst, 'type', meta).map(x => [x.label, x.items.length]), [['Linode 4GB', 1], ['Nanode 1GB', 2]]);
});

test('fetchAll merges pages', async () => {
  const calls = [];
  const fetchImpl = async url => {
    calls.push(url);
    const page = Number(new URL(url).searchParams.get('page'));
    return { ok: true, status: 200, text: async () => JSON.stringify({ data: [page], pages: 3 }) };
  };
  assert.deepEqual(await fetchAll('t', '/linode/instances', { fetchImpl }), [1, 2, 3]);
  assert.equal(calls.length, 3);
});

test('linodeFetch surfaces API error reasons', async () => {
  const fetchImpl = async () => ({ ok: false, status: 401, text: async () => JSON.stringify({ errors: [{ reason: 'Invalid Token' }] }) });
  await assert.rejects(linodeFetch('t', '/account', { fetchImpl }), e => e.status === 401 && e.message === 'Invalid Token');
});

test('eventsFilter builds a UTC time-range X-Filter, newest first', () => {
  const f = JSON.parse(eventsFilter(7, Date.UTC(2026, 11, 1, 6, 0, 0)));
  assert.deepEqual(f, { created: { '+gte': '2026-11-24T06:00:00' }, '+order_by': 'created', '+order': 'desc' });
});

test('fetchAll honours maxPages and forwards extra headers', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => { seen.push([new URL(url).searchParams.get('page'), init.headers['X-Filter']]); return { ok: true, status: 200, text: async () => JSON.stringify({ data: [1], pages: 9 }) }; };
  const out = await fetchAll('t', '/account/events', { maxPages: 2, headers: { 'X-Filter': 'f' }, fetchImpl });
  assert.equal(out.length, 2);
  assert.deepEqual(seen, [['1', 'f'], ['2', 'f']]);
});

test('slimEvent keeps the fields the log needs; actionName translates', () => {
  const e = slimEvent({ id: 1, action: 'linode_delete', created: '2026-11-14T06:55:08', status: 'finished', username: 'u', entity: { id: 5, type: 'linode', label: 'web', url: '/x' }, extra: 1 });
  assert.deepEqual(e.entity, { id: 5, type: 'linode', label: 'web' });
  assert.equal(e.extra, undefined);
  assert.equal(actionName('linode_delete'), '删除主机');
  assert.equal(actionName('some_new_action'), 'some new action');
});
test('summarizePools totals nodes, readiness, vCPU and memory per pool and cluster', () => {
  const specs = { 'g6-standard-4': { label: 'Linode 8GB', vcpus: 4, memory: 8192 }, 'g6-dedicated-8': { label: 'Dedicated 16GB', vcpus: 8, memory: 16384 } };
  const s = summarizePools([
    { id: 1, type: 'g6-standard-4', count: 3, nodes: [{ status: 'ready' }, { status: 'ready' }, { status: 'ready' }], tags: ['general'], autoscaler: { enabled: false } },
    { id: 2, type: 'g6-dedicated-8', count: 2, nodes: [{ status: 'ready' }, { status: 'not_ready' }], autoscaler: { enabled: true, min: 2, max: 5 } },
    { id: 3, type: 'unknown-type', count: 1, nodes: [] },
  ], specs);
  assert.equal(s.nodes, 6); assert.equal(s.ready, 4);
  assert.equal(s.vcpu, 3 * 4 + 2 * 8); assert.equal(s.memory, 3 * 8192 + 2 * 16384);
  assert.deepEqual(s.pools[1].autoscaler, { min: 2, max: 5 });
  assert.equal(s.pools[0].autoscaler, null);
  assert.equal(s.pools[2].vcpuTotal, 0); // unknown type contributes nothing rather than NaN
  assert.equal(s.pools[0].typeLabel, 'Linode 8GB');
});

test('eventsFilterForEntity filters one entity (id + type) within a time range', () => {
  const f = JSON.parse(eventsFilterForEntity('linode', '58476907', 30, Date.UTC(2026, 11, 1, 6, 0, 0)));
  assert.deepEqual(f, { 'entity.id': 58476907, 'entity.type': 'linode', created: { '+gte': '2026-11-01T06:00:00' }, '+order_by': 'created', '+order': 'desc' });
});

test('maintenance grouping: active / upcoming / done (canceled counts as done), timestamp fallback, ordering', () => {
  const g = s => maintenanceGroup({ status: s });
  assert.deepEqual(['pending', 'scheduled', 'started', 'in_progress', 'in-progress', 'completed', 'canceled'].map(g), ['upcoming', 'upcoming', 'active', 'active', 'active', 'done', 'done']);
  assert.equal(maintenanceGroup({ status: 'weird', complete_time: '2026-01-01T00:00:00' }), 'done');
  assert.equal(maintenanceGroup({ start_time: '2026-01-01T00:00:00' }), 'active');
  assert.equal(maintenanceGroup({}), 'upcoming');
  const up = sortMaintenance([{ when: '2026-12-10' }, { when: '2026-12-04' }], 'upcoming');
  assert.deepEqual(up.map(m => m.when), ['2026-12-04', '2026-12-10']);
  const done = sortMaintenance([{ complete_time: '2026-09-01' }, { complete_time: '2026-11-20' }], 'done');
  assert.equal(done[0].complete_time, '2026-11-20');
  const s = slimMaintenance({ status: 'canceled', type: 'reboot', maintenance_policy_set: 'linode/power_off_on', entity: { id: 1, type: 'linode', label: 'a', url: '/x' } });
  assert.equal(s.policy, 'linode/power_off_on');
  assert.deepEqual(s.entity, { id: 1, type: 'linode', label: 'a' });
});

test('vpcSummary counts subnets and unique hosts, merges VPC IPs', () => {
  const vpc = { ipv4: [{ range: '10.0.0.0/8' }], subnets: [
    { id: 1, label: 'web', ipv4: '10.0.1.0/24', linodes: [{ id: 11, interfaces: [{ id: 5, active: true }] }, { id: 12, interfaces: [] }], nodebalancers: [{ id: 7 }] },
    { id: 2, label: 'db', ipv4: '10.0.2.0/24', linodes: [{ id: 11, interfaces: [] }] },
    { id: 3, label: 'empty', ipv4: '10.0.9.0/24', linodes: [] },
  ] };
  const s = vpcSummary(vpc, [{ subnet_id: 1, linode_id: 11, address: '10.0.1.2', nat_1_1: '1.2.3.4', gateway: '10.0.1.1' }]);
  assert.equal(s.subnetCount, 3); assert.equal(s.hostCount, 2); assert.equal(s.emptySubnets, 1); assert.equal(s.nodebalancers, 1);
  assert.deepEqual(s.ranges, ['10.0.0.0/8']);
  assert.equal(s.subnets[0].hosts[0].ip, '10.0.1.2'); assert.equal(s.subnets[0].hosts[0].nat, '1.2.3.4');
  assert.equal(s.subnets[0].hosts[1].ip, null);
  assert.equal(s.subnets[2].gateway, '10.0.9.1'); // derived when no IP rows
  assert.equal(gatewayOf('172.16.0.0/12'), '172.16.0.1');
  assert.equal(vpcSummary({}).hostCount, 0);
});

test('firewall summary, device binding and risk detection', () => {
  const any = { ipv4: ['0.0.0.0/0'], ipv6: ['::/0'] };
  const fw = { status: 'enabled', entities: [{ id: 1, type: 'linode', label: 'a' }, { id: 2, type: 'nodebalancer', label: 'lb' }],
    rules: { inbound_policy: 'DROP', outbound_policy: 'ACCEPT', version: 3, fingerprint: 'ab', inbound: [
      { protocol: 'TCP', ports: '443', addresses: any, action: 'ACCEPT' }, { protocol: 'TCP', ports: '20-25', addresses: any, action: 'ACCEPT' }], outbound: [] } };
  const s = fwSummary(fw);
  assert.equal(s.ruleCount, 2); assert.equal(s.bindKey, '__mixed__'); assert.equal(s.devices.length, 2);
  assert.deepEqual(s.risks.map(r => r.key), ['ssh']);
  assert.equal(portsInclude('8050, 8080, 8443', 8080), true); assert.equal(portsInclude('80', 22), false); assert.equal(portsInclude('', 22), true);
  assert.deepEqual(fwRisks({ rules: { inbound_policy: 'DROP', inbound: [{ protocol: 'ALL', addresses: any, action: 'ACCEPT' }] } }).map(r => r.key), ['open']);
  assert.deepEqual(fwRisks({ rules: { inbound_policy: 'DROP', inbound: [{ protocol: 'TCP', ports: '22', addresses: { ipv4: ['203.0.113.0/24'] }, action: 'ACCEPT' }] } }), []);
  assert.equal(fwSummary({ entities: [], rules: {} }).bindKey, '__none__');
});

test('transfer helpers: instance used is bytes, quota is GB; account transfer all GB', () => {
  const t = transferUsage(847301301, 5000);
  assert.ok(Math.abs(t.usedGB - 0.847) < 0.001); assert.equal(t.over, false);
  const o = transferUsage(6000e9, 5000);
  assert.equal(o.over, true); assert.equal(o.pct, 100); assert.equal(Math.round(o.overGB), 1000);
  assert.equal(transferUsage(5, 0).pct, 0);
  assert.equal(accountTransfer({ used: 41, quota: 41000, billable: 0 }).rawPct, 0.1);
  assert.equal(accountTransfer(null), null);
  assert.equal(fmtBytes(847301301), '808 MB'); assert.equal(fmtBytes(0), '0 B');
  assert.equal(fmtTransfer(1137680024), '1.14 GB'); assert.equal(fmtTransfer(847301301), '847 MB'); assert.equal(fmtTransfer(3.657e12), '3.66 TB');
  assert.equal(fmtUSD(5.2), '$5.20'); assert.equal(fmtUSD(-20), '-$20.00');
});

test('group by status honours statusOrder', () => {
  const g = groupItems([{ id: 1, ok: true }, { id: 2, ok: false }], 'status', { statusOf: i => (i.ok ? 'ok' : 'bad'), statusLabel: k => k, statusOrder: ['bad', 'ok'] });
  assert.deepEqual(g.map(x => x.key), ['bad', 'ok']);
});

test('auth: scrypt hash, signed sessions (tamper / expiry / password change), throttle, rules', () => {
  const h = hashPassword('secret123');
  assert.ok(h.startsWith('scrypt$'));
  assert.equal(verifyPassword('secret123', h), true);
  assert.equal(verifyPassword('secret124', h), false);
  assert.equal(verifyPassword('x', 'garbage'), false);
  const now = Date.UTC(2026, 11, 1);
  const tok = signSession('k', { user: 'admin', ver: 1, ttl: 1000, now });
  assert.deepEqual(readSession('k', tok, { ver: 1, now }), { user: 'admin', exp: now + 1000 });
  assert.equal(readSession('k', tok, { ver: 1, now: now + 2000 }), null);   // expired
  assert.equal(readSession('k', tok, { ver: 2, now }), null);               // password changed
  assert.equal(readSession('other', tok, { ver: 1, now }), null);           // wrong secret
  const [body, sig] = tok.split('.');
  const forged = Buffer.from(JSON.stringify({ u: 'admin', v: 1, e: now + 9e9 })).toString('base64url');
  assert.equal(readSession('k', `${forged}.${sig}`, { ver: 1, now }), null); // tampered body
  assert.equal(readSession('k', body, { ver: 1, now }), null);
  assert.deepEqual(parseCookies('a=1; lp_session=x.y; b=%20'), { a: '1', lp_session: 'x.y', b: ' ' });
  const t = createThrottle({ max: 3, lockMs: 1000 });
  assert.equal(t.fail('ip', 0).left, 2); t.fail('ip', 0);
  assert.equal(t.fail('ip', 0).lockedFor, 1000);
  assert.equal(t.lockedFor('ip', 500), 500); assert.equal(t.lockedFor('ip', 1500), 0);
  t.ok('ip'); assert.equal(t.lockedFor('ip', 0), 0);
  assert.match(passwordProblem('short1'), /8/); assert.match(passwordProblem('onlyletters'), /字母和数字/);
  assert.match(passwordProblem('admin2026x', 'admin'), /用户名/); assert.equal(passwordProblem('Linode2026!'), null);
  assert.equal(usernameProblem('ad'), '用户名为 3–32 位字母、数字或 _ . @ -'); assert.equal(usernameProblem('ops.admin'), null);
});

test('upgradeTarget picks the next minor version only', () => {
  assert.ok(versionCmp('1.10', '1.9') > 0);
  assert.equal(upgradeTarget('1.35', ['1.37', '1.36', '1.35']), '1.36');
  assert.equal(upgradeTarget('1.37', ['1.37', '1.36', '1.35']), null);
  assert.equal(upgradeTarget('1.33', []), null);
});

test('billing months: window, usage period, buckets and summary', () => {
  // Dec 1 23:43 UTC (still Dec 1 in Los Angeles): the window ends with December
  const months = monthWindow(new Date('2026-12-01T23:43:00Z'));
  assert.equal(months.length, 12);
  assert.equal(months[0], '2026-01'); assert.equal(months[11], '2026-12');
  assert.deepEqual(monthWindow(new Date('2026-02-15T00:00:00Z'), 3), ['2025-12', '2026-01', '2026-02']);
  assert.equal(addMonths('2026-01', -1), '2025-12'); assert.equal(addMonths('2025-12', 13), '2027-01');
  // the invoice dated 2026-03-01 covers February
  assert.deepEqual(periodOf('2026-03'), { month: '2026-02', from: '2026-02-01', to: '2026-02-28' });
  assert.equal(periodOf('2024-03').to, '2024-02-29');
  assert.equal(periodText('2026-12'), '2026/11/01 – 2026/11/30');
  // the month comes from the UTC string, not the local time zone
  assert.equal(invoiceMonth({ date: '2026-12-01T05:49:58' }), '2026-12');

  const inv = (accountId, date, total) => ({ accountId, date, total, id: date + accountId });
  const list = [
    inv('a', '2025-12-01T05:00:00', 100), inv('a', '2026-01-01T05:00:00', 120), inv('a', '2026-02-01T05:00:00', 90),
    inv('b', '2026-02-01T05:00:00', 0), inv('b', '2026-02-15T05:00:00', 10), inv('c', '2026-01-01T05:00:00', 50),
  ];
  const ms = ['2026-01', '2026-02', '2026-03'];
  const b = bucket(list.filter(x => x.accountId === 'b'), ms);
  assert.equal(b[0], null); assert.equal(b[1].total, 10); assert.equal(b[1].invoices.length, 2);
  const s = billingSummary(list, ms, ['a', 'b']);
  assert.deepEqual(s.totals, [120, 100, null]);
  assert.equal(s.change[0], 20); // vs Dec 2025 (outside the window)
  assert.equal(s.change[1].toFixed(2), '-16.67');
  assert.equal(s.change[2], null);
  assert.equal(s.sum, 220); assert.equal(s.count, 2); assert.equal(s.avg, 110); assert.equal(s.last, 1);
  assert.equal(s.max, 120); assert.equal(s.min, 100);
  assert.equal(s.invoiceCount, 4); // c is not included, Dec 2025 is outside the window
  assert.deepEqual(s.accTotals, { a: 210, b: 10 });
  assert.equal(billingSummary([], ms, ['a']).last, -1);
});

test('billing axis scale, money format and CSV', () => {
  assert.deepEqual(niceScale(3300), { top: 4000, step: 1000 });
  assert.deepEqual(niceScale(450), { top: 500, step: 100 });
  assert.deepEqual(niceScale(0), { top: 1, step: 0.25 });
  assert.equal(money(1254.29), '$1,254.29'); assert.equal(money(-60), '-$60.00'); assert.equal(money(30082.4, 0), '$30,082'); assert.equal(money(-0.001), '$0.00');
  assert.equal(pctChange(110, 100).toFixed(1), '10.0'); assert.equal(pctChange(5, 0), null);
  assert.equal(toCsv([['a', 'b,c'], ['x"y', 1]]), '\ufeffa,"b,c"\r\n"x""y",1\r\n');
});

test('invoice items are categorized from real Linode labels', () => {
  const cat = l => categoryOf(l).key;
  assert.equal(cat('Linode 2GB - hellospike-20260107-1 (89628384)'), 'compute');
  assert.equal(cat('Nanode 1GB - tb713375787-20260109-2 (89712399)'), 'compute');
  assert.equal(cat('Dedicated 4GB - api365-openresty1 (106214444)'), 'compute');
  assert.equal(cat('G7 Dedicated 4x2 - ubuntu-sg-sin-3 (110585705)'), 'compute');
  assert.equal(cat('Premium 64GB - deepseek-sg-sin-2 (71541223)'), 'compute');
  assert.equal(cat('RTX4000 Ada x2 Medium - ubuntu-us-ord (94109596)'), 'gpu');
  assert.equal(cat('Dedicated 32GB + RTX6000 GPU x1 - ubuntu-ap-south (86894797)'), 'gpu');
  assert.equal(cat('Backup Service - Linode 4GB - zx.origin (59177338)'), 'backup');
  assert.equal(cat('Storage Volume - zx-test (7896913) - 10 GiB'), 'volume');
  assert.equal(cat('NodeBalancer - ccm-3c5742e77ccf (1223733)'), 'nodebalancer');
  assert.equal(cat('LKE Standard Availability - zx-k8s (319987)'), 'lke');
  assert.equal(cat('Network Transfer (94109596)'), 'transfer');
  assert.equal(cat('Object Storage'), 'objstorage');
  assert.equal(cat('Images Storage'), 'images');
  assert.equal(cat('VPC - zx-vpc (141014)'), 'network');
  assert.equal(cat('Promotion Credits'), 'credit');
  assert.equal(cat('Something new'), 'other');

  const s = summarizeItems([
    { label: 'Linode 2GB - a (1)', total: 12 }, { label: 'Linode 4GB - b (2)', total: 24 }, { label: 'Object Storage', amount: 5 },
    { label: 'Promotion Credits', total: -10 }, { label: 'VPC - v (3)', total: 0 },
  ]);
  assert.deepEqual(s.groups.map(g => g.key), ['compute', 'objstorage', 'network', 'credit']); // credits last
  assert.equal(s.groups[0].items[0].label, 'Linode 4GB - b (2)'); // biggest first
  assert.equal(s.positive, 41); assert.equal(s.credit, -10); assert.equal(s.count, 5);
  assert.equal(usageText({ quantity: 189, unit_price: '0.054', type: 'hourly' }), '189 小时 × $0.054');
  assert.equal(usageText({ quantity: null, unit_price: null }), '');
  assert.equal(slimInvoiceItem({ label: 'Promotion Credits', unit_price: 'None', amount: -1379.94, quantity: null }).unit_price, null);
  assert.equal(slimInvoice({ id: 7, date: '2026-12-01T05:49:58', subtotal: '165.77', tax: 0, total: 165.77 }).subtotal, 165.77);
});
// ---------- network transfer ----------
import { parseTransferPrices, buildTransferPools, transferMonths, isTransferItem, GIB } from '../server/linode.js';
import { cycleOf, poolView, accountStatus, composition, fmtGB, historySeries, MIN_PROJ_HOURS } from '../web/transfer.js';

test('transfer prices and pools: special regions get their own pool', () => {
  const prices = parseTransferPrices([
    { id: 'distributed_network_transfer', price: { hourly: 0.01 }, region_prices: [] },
    { id: 'network_transfer', price: { hourly: 0.005 }, region_prices: [{ id: 'id-cgk', hourly: 0.015 }, { id: 'br-gru', hourly: 0.007 }] },
  ]);
  assert.deepEqual(prices, { global: 0.005, regions: { 'id-cgk': 0.015, 'br-gru': 0.007 } });
  assert.deepEqual(parseTransferPrices([]).regions, { 'id-cgk': 0.015, 'br-gru': 0.007 }); // fallback
  const pools = buildTransferPools({
    acct: { used: 9620, quota: 16000, billable: 0, region_transfers: [{ id: 'id-cgk', used: 2850, quota: 4000, billable: 0 }] },
    prices,
    instances: [{ region: 'ap-northeast', used: 4310 * GIB }, { region: 'ap-northeast', used: 3080 * GIB }, { region: 'id-cgk', used: 2850 * GIB }],
    nbs: [{ region: 'ap-northeast', transfer: { out: 1120 * 1024 } }],
    obj: { used: 595 * GIB, region_transfers: [] }, buckets: 3,
  });
  assert.deepEqual(pools.map(p => [p.id, p.used, p.quota, p.price]), [['global', 9620, 16000, 0.005], ['id-cgk', 2850, 4000, 0.015]]);
  assert.deepEqual(pools[0].groups, { inst: { count: 2, used: 7390 }, obj: { count: 3, used: 595 }, nb: { count: 1, used: 1120 } });
  assert.deepEqual(pools[1].groups.inst, { count: 1, used: 2850 });
  // no object storage: no object storage group
  const p2 = buildTransferPools({ acct: { used: 9, quota: 38989, billable: 0, region_transfers: [] }, prices, instances: [{ region: 'ap-south', used: 9394309522 }] });
  assert.equal(p2.length, 1); assert.equal(p2[0].groups.obj.count, 0); assert.equal(p2[0].groups.inst.used, 8.75);
  assert.deepEqual(transferMonths(new Date('2026-12-01T10:00:00Z'), 3), ['2026-09', '2026-10', '2026-11']);
  assert.deepEqual(transferMonths(new Date('2026-01-05T00:00:00Z'), 2), ['2025-11', '2025-12']);
  assert.ok(isTransferItem({ label: 'Network Transfer (98582540)' }) && !isTransferItem({ label: 'Linode 4GB - x (1)' }));
});

test('transfer pool view: projection, status, composition', () => {
  const mid = cycleOf(new Date('2026-12-18T08:00:00Z'));
  assert.equal(mid.month, '2026-12'); assert.equal(mid.hours, 744); assert.equal(mid.elapsed, 416); assert.equal(mid.daysLeft, 13);
  const g = poolView({ used: 9620, quota: 16000, billable: 0, price: 0.005 }, mid);
  assert.equal(g.proj, Math.round(9620 / (416 / 744))); assert.equal(g.status, 'warn'); assert.equal(g.projCost, Math.round((g.proj - 16000) * 0.005 * 100) / 100);
  const over = poolView({ used: 12340, quota: 11000, billable: 1340, price: 0.005 }, mid);
  assert.equal(over.status, 'over'); assert.equal(over.cost, 6.7);
  const ok = poolView({ used: 180, quota: 3000, billable: 0, price: 0.005 }, mid);
  assert.equal(ok.status, 'ok'); assert.equal(ok.projCost, 0);
  // first days of the month: no projection
  const early = poolView({ used: 185, quota: 41000, billable: 0, price: 0.005 }, cycleOf(new Date('2026-12-02T00:00:00Z')));
  assert.equal(early.proj, null); assert.equal(early.projCost, null); assert.equal(early.status, 'ok');
  assert.ok(MIN_PROJ_HOURS === 72);
  assert.equal(accountStatus([ok, g]), 'warn'); assert.equal(accountStatus([g, over]), 'over'); assert.equal(accountStatus([ok]), 'ok');

  const c = composition({ used: 9620, groups: { inst: { count: 2, used: 7390 }, obj: { count: 3, used: 595 }, nb: { count: 1, used: 1120 } } });
  assert.deepEqual(c.map(x => x.key), ['inst', 'obj', 'nb', 'other']); // 515 GB unexplained
  assert.equal(Math.round(c.reduce((s, x) => s + x.share, 0)), 100);
  const c2 = composition({ used: 9, groups: { inst: { count: 8, used: 8.75 }, obj: { count: 0, used: 0 }, nb: { count: 0, used: 0 } } });
  assert.deepEqual(c2.map(x => x.key), ['inst']); // rounding to whole GB is not "other"
  assert.equal(fmtGB(590), '590 GB'); assert.equal(fmtGB(9620), '9.62 TB'); assert.equal(fmtGB(16000), '16 TB'); assert.equal(fmtGB(0.4), '< 1 GB'); assert.equal(fmtGB(null), '—');

  const hist = { months: ['2026-10', '2026-11'], items: [
    { accountId: 'a', pools: { global: [10, 20], 'id-cgk': [1, 2] }, overage: [0, 9] },
    { accountId: 'b', pools: { global: [5, 5] }, overage: [0, 0.5] },
    { accountId: 'x', error: 'boom' },
  ] };
  const byAcc = historySeries(hist, ['a', 'b', 'x']);
  assert.deepEqual(byAcc.series, [{ id: 'a', values: [11, 22] }, { id: 'b', values: [5, 5] }]);
  assert.deepEqual(byAcc.overage, [0, 9.5]);
  assert.deepEqual(historySeries(hist, ['a'], 'pool').series.map(s => s.id), ['global', 'id-cgk']);
});

test('2FA: RFC 6238 vectors, replay protection, recovery codes and default config', () => {
  const secret = base32Encode(Buffer.from('12345678901234567890'));
  assert.equal(secret, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  assert.equal(base32Decode(secret).toString(), '12345678901234567890');
  assert.equal(totpCode(secret, { now: 59000 }), '287082');
  assert.equal(totpCode(secret, { now: 1111111109000 }), '081804');
  const first = verifyTotp(secret, '287082', { now: 59000 });
  assert.deepEqual(first, { ok: true, step: 1 });
  // same code cannot be replayed after it was accepted once
  assert.equal(verifyTotp(secret, '287082', { now: 59000, lastUsedStep: first.step }).ok, false);
  // ±1 time step is accepted
  assert.equal(verifyTotp(secret, '287082', { now: 89000 }).ok, true);
  assert.equal(verifyTotp(secret, '287082', { now: 119000 }).ok, false);
  assert.equal(verifyTotp(secret, '12345', { now: 59000 }).ok, false);
  const generated = randomTotpSecret();
  assert.equal(generated.length, 32);
  const uri = buildOtpauthUri({ secret, account: 'admin@example.com' });
  assert.match(uri, /^otpauth:\/\/totp\/Linode%20Console:admin%40example\.com\?secret=/);
  assert.match(uri, /issuer=Linode%20Console/);
  const codes = generateRecoveryCodes(10);
  assert.equal(new Set(codes).size, 10);
  assert.ok(codes.every(c => /^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(c)));
  assert.equal(normalizeRecoveryCode(' abcd-ef23 '), 'ABCDEF23');
  // missing config / missing key is the documented default: 2FA is opt-in, off by default
  assert.equal(loadConfig(path.join(os.tmpdir(), `lumen-missing-config-${process.pid}-${Date.now()}.json`)).security.require2fa, false);
});
