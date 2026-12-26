import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDomainService, validateDomainCreate, validateDomainUpdate, validateRecordInput, validateCloneInput,
  validateImportInput, isValidDomainName, validateEmail, DOMAIN_TTL_VALUES, RECORD_TTL_VALUES,
} from '../server/domains.js';

const jsonResponse = (status, payload) => new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } });
const accounts = [
  { id: 'write', name: '写账号', token: 'tok-write', scopes: { domains: 'read_write' } },
  { id: 'ro', name: '只读账号', token: 'tok-ro', scopes: { domains: 'read_only' } },
];
const svc = () => createDomainService({ loadAccounts: () => accounts });

function withFetch(t, handler) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const req = { url: String(url), method: init.method || 'GET', headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : null };
    calls.push(req);
    return handler(req, calls);
  };
  t.after(() => { globalThis.fetch = original; });
  return calls;
}

test('Domain names and emails validate against documented limits', () => {
  for (const ok of ['example.com', 'lumen.example', 'sub.example.co.uk', 'xn--bcher-kva.example']) assert.equal(isValidDomainName(ok), true, ok);
  for (const bad of ['', 'localhost', 'https://example.com', 'exa mple.com', 'example..com', '-bad.example', 'bad-.example', 'a'.repeat(64) + '.com']) assert.equal(isValidDomainName(bad), false, bad);
  assert.equal(isValidDomainName('Example.COM.'), true, 'case and trailing dot are normalized');
  assert.equal(validateEmail('hostmaster@example.com'), null);
  assert.match(validateEmail('not-an-email'), /邮箱/);
  assert.match(validateEmail(''), /邮箱/);
});

test('Domain create validation: master requires SOA email, slave requires master IPs, timers are strict', () => {
  const master = validateDomainCreate({
    domain: ' Example.COM. ', type: 'master', soa_email: ' hostmaster@example.com ', ttl_sec: 86400, refresh_sec: 14400,
    retry_sec: 14400, expire_sec: 1209600, axfr_ips: ['203.0.113.10', '203.0.113.10', '2001:db8::1'], description: '  Production zone  ', tags: [' prod ', 'prod'],
  });
  assert.equal(master.ok, true, master.errors.join(';'));
  assert.equal(master.value.domain, 'example.com');
  assert.equal(master.value.soa_email, 'hostmaster@example.com');
  assert.deepEqual(master.value.axfr_ips, ['203.0.113.10', '2001:db8::1']);
  assert.equal(master.value.description, 'Production zone');
  assert.deepEqual(master.value.tags, ['prod']);

  assert.match(validateDomainCreate({ domain: 'example.com', type: 'master' }).errors.join(' '), /SOA 邮箱/);
  assert.match(validateDomainCreate({ domain: 'example.com', type: 'master', soa_email: 'bad' }).errors.join(' '), /邮箱/);
  assert.match(validateDomainCreate({ domain: 'example.com', type: 'slave' }).errors.join(' '), /主服务器 IP/);
  assert.equal(validateDomainCreate({ domain: 'example.com', type: 'slave', master_ips: ['198.51.100.10'] }).ok, true);
  assert.match(validateDomainCreate({ domain: 'example.com', type: 'slave', master_ips: ['not-an-ip'] }).errors.join(' '), /主服务器 IP/);
  assert.match(validateDomainCreate({ domain: 'bad', type: 'master', soa_email: 'a@b.co' }).errors.join(' '), /根域名/);
  assert.match(validateDomainCreate({ domain: 'example.com', type: 'other', soa_email: 'a@b.co' }).errors.join(' '), /域名类型/);
  assert.match(validateDomainCreate({ domain: 'example.com', type: 'master', soa_email: 'a@b.co', ttl_sec: 999 }).errors.join(' '), /默认 TTL/);
  assert.match(validateDomainCreate({ domain: 'example.com', type: 'master', soa_email: 'a@b.co', status: 'paused' }).errors.join(' '), /状态/);
  assert.match(validateDomainCreate({ domain: 'example.com', type: 'master', soa_email: 'a@b.co', description: 'x'.repeat(254) }).errors.join(' '), /描述/);
  assert.match(validateDomainCreate({ domain: 'example.com', type: 'master', soa_email: 'a@b.co', axfr_ips: ['not-an-ip'] }).errors.join(' '), /AXFR/);
  assert.match(validateDomainCreate({ domain: 'example.com', type: 'master', soa_email: 'a@b.co', axfr_ips: Array.from({ length: 100 }, (_, i) => `2001:db8::${i + 1}`) }).errors.join(' '), /1000/);
  assert.equal(validateDomainCreate({ domain: 'example.com', type: 'master', soa_email: 'a@b.co', ttl_sec: 0 }).ok, true, '0 is a legal default selector');
  assert.equal(validateDomainCreate({ domain: 'example.com', type: 'master', soa_email: 'a@b.co', description: '' }).value.description, null);
  assert.equal(DOMAIN_TTL_VALUES.includes(86400), true);
});

test('Domain update restricts immutable identity fields, validates subset and rejects empties', () => {
  const ok = validateDomainUpdate({ soa_email: 'new@example.com', ttl_sec: 300, refresh_sec: 7200, retry_sec: 3600, expire_sec: 604800, status: 'disabled', description: '', tags: ['a'], axfr_ips: [] });
  assert.equal(ok.ok, true, ok.errors.join(';'));
  assert.equal(ok.value.soa_email, 'new@example.com');
  assert.equal(ok.value.ttl_sec, 300);
  assert.equal(ok.value.status, 'disabled');
  assert.equal(ok.value.description, null);
  assert.deepEqual(ok.value.tags, ['a']);
  assert.deepEqual(ok.value.axfr_ips, []);

  assert.match(validateDomainUpdate({}).errors.join(' '), /没有可提交/);
  assert.match(validateDomainUpdate({ domain: 'new.example' }).errors.join(' '), /不可更改/);
  assert.match(validateDomainUpdate({ type: 'slave' }).errors.join(' '), /不可更改/);
  assert.match(validateDomainUpdate({ soa_email: 'bad' }).errors.join(' '), /邮箱/);
  assert.match(validateDomainUpdate({ master_ips: [] }).errors.join(' '), /主服务器 IP/);
  assert.match(validateDomainUpdate({ ttl_sec: 123 }).errors.join(' '), /默认 TTL/);
  assert.match(validateDomainUpdate({ status: 'paused' }).errors.join(' '), /状态/);
  assert.match(validateDomainUpdate({ tags: ['bad tag'] }).errors.join(' '), /标签/);
  assert.deepEqual(validateCloneInput({ domain: ' Clone.Example. ' }).value, { domain: 'clone.example' });
  assert.equal(validateCloneInput({ domain: 'bad' }).ok, false);
  assert.equal(validateImportInput({ domain: 'import.example', remote_nameserver: 'ns1.provider.example' }).ok, true);
  assert.equal(validateImportInput({ domain: 'import.example', remote_nameserver: '198.51.100.53' }).ok, true);
  assert.equal(validateImportInput({ domain: 'import.example', remote_nameserver: 'not a host' }).ok, false);
  assert.equal(validateImportInput({ domain: 'import.example' }).ok, false);
});

test('Record validation: @ normalizes to empty string, A/AAAA targets validate, TTL Default is omitted on create and sent on edit', () => {
  const a = validateRecordInput({ type: 'A', name: '@', target: '203.0.113.40', ttl_sec: 0 });
  assert.equal(a.ok, true, a.errors.join(';'));
  assert.deepEqual(a.value, { type: 'A', name: '', target: '203.0.113.40' });
  const a2 = validateRecordInput({ type: 'A', name: '@', target: '203.0.113.40', ttl_sec: 300 });
  assert.deepEqual(a2.value, { type: 'A', name: '', target: '203.0.113.40', ttl_sec: 300 });
  const edit = validateRecordInput({ name: '', target: '203.0.113.40', ttl_sec: 0 }, { editing: true, type: 'A' });
  assert.deepEqual(edit.value, { name: '', target: '203.0.113.40', ttl_sec: 0 });
  assert.equal('type' in edit.value, false);
  assert.match(validateRecordInput({ type: 'A', name: 'www', target: 'not-an-ip' }).errors.join(' '), /IPv4/);
  assert.match(validateRecordInput({ type: 'AAAA', name: 'www', target: '203.0.113.40' }).errors.join(' '), /IPv6/);
  assert.match(validateRecordInput({ type: 'A', target: '203.0.113.40', ttl_sec: 1 }).errors.join(' '), /TTL/);
  assert.match(validateRecordInput({ type: 'A', target: '203.0.113.40', name: 'a b' }).errors.join(' '), /主机记录/);
  const wildcard = validateRecordInput({ type: 'A', name: '*.dev', target: '203.0.113.40' });
  assert.equal(wildcard.ok, true, wildcard.errors.join(';'));
  assert.equal(validateRecordInput({ type: 'A', name: '', target: '[remote_addr]' }).ok, true);
  assert.equal(RECORD_TTL_VALUES.includes(3600), true);
});

test('Record validation: type-specific fields, CNAME/NS/MX/SRV/CAA/PTR', () => {
  assert.match(validateRecordInput({ type: 'CNAME', name: '', target: 'target.example' }).errors.join(' '), /CNAME 记录必须填写主机记录/);
  assert.match(validateRecordInput({ type: 'CNAME', name: 'www', target: 'not a host' }).errors.join(' '), /目标/);
  assert.equal(validateRecordInput({ type: 'CNAME', name: 'www', target: 'target.example' }).ok, true);
  assert.match(validateRecordInput({ type: 'NS', name: '*.sub', target: 'ns1.example' }).errors.join(' '), /通配符/);
  assert.equal(validateRecordInput({ type: 'NS', name: '', target: 'ns1.provider.example' }).ok, true);
  assert.match(validateRecordInput({ type: 'MX', name: '', target: 'mail.example', priority: -1 }).errors.join(' '), /优先级/);
  assert.equal(validateRecordInput({ type: 'MX', name: '', target: 'mail.example' }).value.priority, undefined);
  assert.equal(validateRecordInput({ type: 'MX', name: '', target: 'mail.example', priority: 10 }).value.priority, 10);
  const srv = validateRecordInput({ type: 'SRV', name: 'ignored', target: 'sip.example', service: '_sip', protocol: '_tcp', priority: 10, weight: 5, port: 5060, ttl_sec: 300 });
  assert.equal(srv.ok, true, srv.errors.join(';'));
  assert.deepEqual(srv.value, { type: 'SRV', target: 'sip.example', priority: 10, weight: 5, port: 5060, protocol: 'tcp', service: 'sip', ttl_sec: 300 });
  assert.equal('name' in srv.value, false);
  assert.match(validateRecordInput({ type: 'SRV', target: 'sip.example', service: 'sip', protocol: 'tcp', priority: 10, weight: 5, port: 70000 }).errors.join(' '), /端口/);
  assert.match(validateRecordInput({ type: 'SRV', target: 'sip.example', service: 'sip', protocol: 'tcp', priority: 10, weight: 5 }).errors.join(' '), /端口/);
  assert.match(validateRecordInput({ type: 'CAA', name: '', target: 'letsencrypt.org', tag: 'bad' }).errors.join(' '), /CAA/);
  assert.equal(validateRecordInput({ type: 'CAA', name: '', target: 'letsencrypt.org', tag: 'issue' }).ok, true);
  assert.equal(validateRecordInput({ type: 'CAA', name: '', target: 'mailto:security@example.com', tag: 'iodef' }).ok, true);
  assert.equal(validateRecordInput({ type: 'CAA', name: '', target: '*', tag: 'issuewild' }).ok, false);
  assert.equal(validateRecordInput({ type: 'TXT', name: '@', target: 'v=spf1 -all' }).value.name, '');
  assert.equal(validateRecordInput({ type: 'PTR', name: '', target: 'host.example' }).ok, true);
  assert.match(validateRecordInput({ type: 'UNKNOWN', name: '', target: 'x.example' }).errors.join(' '), /记录类型/);
  assert.match(validateRecordInput({ type: 'AAAA', name: 'www', target: '2001:db8::1' }, { editing: true, type: 'A' }).errors.join(' '), /不可修改/);
});

test('Domain list enriches business record counts via X-Filter, excluding NS, and isolates account failures', async t => {
  const calls = withFetch(t, ({ url }) => {
    if (url.includes('/domains?')) return jsonResponse(200, { data: [
      { id: 1, domain: 'a.example', type: 'master', status: 'active', ttl_sec: 3600 },
      { id: 2, domain: 'b.example', type: 'master', status: 'active', ttl_sec: 300 },
    ], page: 1, pages: 1, results: 2 });
    if (url.includes('/domains/1/records')) return jsonResponse(200, { data: [], page: 1, pages: 1, results: 14 });
    if (url.includes('/domains/2/records')) return jsonResponse(500, { errors: [{ reason: 'boom' }] });
    return jsonResponse(404, {});
  });
  const out = await svc().list();
  assert.equal(out.items.length, 4);
  const mine = out.items.filter(x => x.accountId === 'write');
  assert.equal(mine.length, 2);
  assert.equal(mine[0].recordCount, 14);
  assert.equal(mine[1].recordCount, null);
  const countCall = calls.find(c => c.url.includes('/domains/1/records'));
  assert.equal(countCall.method, 'GET');
  assert.match(countCall.url, /page_size=25/);
  assert.deepEqual(JSON.parse(countCall.headers['X-Filter'] ?? countCall.headers['x-filter']), { type: { '+neq': 'NS' } });
});

test('Domain detail splits business records and NS records; scope guards on writes precede Linode', async t => {
  const calls = withFetch(t, ({ url, method }) => {
    if (url.endsWith('/domains/7')) return jsonResponse(200, { id: 7, domain: 'detail.example', type: 'master', status: 'active' });
    if (url.includes('/domains/7/records')) return jsonResponse(200, { data: [
      { id: 1, type: 'NS', name: '', target: 'ns1.linode.com' },
      { id: 2, type: 'NS', name: '', target: 'ns2.linode.com' },
      { id: 3, type: 'A', name: '', target: '203.0.113.40' },
      { id: 4, type: 'CAA', name: '', tag: 'issue', target: 'letsencrypt.org' },
    ], page: 1, pages: 1, results: 4 });
    return jsonResponse(404, {});
  });
  const d = await svc().get('write', 7);
  assert.equal(d.accountId, 'write');
  assert.equal(d.records.length, 2);
  assert.equal(d.nsRecords.length, 2);
  assert.equal(d.recordCount, 2);
  assert.equal(d.nsCount, 2);
  assert.equal(d.records[0].type, 'A');

  const roCalls = withFetch(t, () => jsonResponse(200, {}));
  await assert.rejects(() => svc().create({ accountId: 'ro', domain: 'deny.example', type: 'master', soa_email: 'a@b.co' }), e => e.status === 403 && /读写/.test(e.message));
  await assert.rejects(() => svc().createRecord('ro', 7, { type: 'A', name: 'www', target: '203.0.113.40' }), e => e.status === 403);
  assert.equal(roCalls.length, 0);
});

test('Record writes normalize @, omit type on update, and surface IAM role hints on 403', async t => {
  const calls = withFetch(t, ({ url, method }) => {
    if (method === 'GET' && url.includes('/domains/7/records/55')) return jsonResponse(200, { id: 55, type: 'A', name: 'www', target: '203.0.113.40', ttl_sec: 300 });
    if (method === 'POST' && url.includes('/domains/7/records')) return jsonResponse(200, { id: 56, type: 'A', name: '', target: '203.0.113.41', ttl_sec: 0 });
    if (method === 'PUT' && url.includes('/domains/7/records/55')) {
      if (calls.some(c => c.body?.target === '203.0.113.99')) return jsonResponse(403, { errors: [{ reason: 'Unauthorized' }] });
      return jsonResponse(200, { id: 55, type: 'A', name: '', target: '203.0.113.42', ttl_sec: 0 });
    }
    return jsonResponse(404, {});
  });
  const created = await svc().createRecord('write', 7, { type: 'A', name: '@', target: '203.0.113.41', ttl_sec: 0 });
  assert.equal(created.ok, true);
  assert.equal(created.record.name, '');
  const post = calls.find(c => c.method === 'POST');
  assert.deepEqual(post.body, { type: 'A', name: '', target: '203.0.113.41' });

  const updated = await svc().updateRecord('write', 7, 55, { name: '@', target: '203.0.113.42', ttl_sec: 0 });
  assert.equal(updated.record.ttl_sec, 0);
  const put = calls.find(c => c.method === 'PUT');
  assert.equal('type' in put.body, false);
  assert.deepEqual(put.body, { name: '', target: '203.0.113.42', ttl_sec: 0 });

  await assert.rejects(() => svc().updateRecord('write', 7, 55, { name: 'www', target: '203.0.113.99' }), e => e.status === 403 && /domain_admin/.test(e.message));
});

test('Service create sends only normalized payload, and update forbids identity fields before upstream', async t => {
  const calls = withFetch(t, ({ url, method }) => {
    if (method === 'POST' && url.endsWith('/domains')) return jsonResponse(200, { id: 90, domain: 'new.example', type: 'master', status: 'active', soa_email: 'hostmaster@new.example' });
    return jsonResponse(404, {});
  });
  const out = await svc().create({ accountId: 'write', domain: 'New.Example.', type: 'master', soa_email: 'hostmaster@new.example', ttl_sec: 0, tags: ['prod'], description: 'x' });
  assert.equal(out.domain.accountId, 'write');
  assert.equal(out.domain.id, 90);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].body, { domain: 'new.example', type: 'master', soa_email: 'hostmaster@new.example', axfr_ips: [], ttl_sec: 0, description: 'x', tags: ['prod'] });
  const before = calls.length;
  await assert.rejects(() => svc().update('write', 90, { domain: 'changed.example' }), e => e.status === 400 && /不可更改/.test(e.message));
  assert.equal(calls.length, before, 'local validation rejects before PUT');
});
