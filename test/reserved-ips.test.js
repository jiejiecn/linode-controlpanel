import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createReservedIpService, validateReserveInput, validateRdnsValue, validateTagsValue, isValidReservedAddress,
} from '../server/reserved-ips.js';

const jsonResponse = (status, payload) => new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } });
const reserved = (address, extra = {}) => ({
  address, region: 'ap-northeast', tags: [], gateway: '203.0.113.1', subnet_mask: '255.255.255.0', prefix: 24,
  type: 'ipv4', public: true, reserved: true, rdns: '', linode_id: null, interface_id: null, vpc_nat_1_1: null, assigned_entity: null, ...extra,
});
const accounts = [
  { id: 'write', name: '写账号', token: 'tok-write', scopes: { ips: 'read_write', linodes: 'read_write' } },
  { id: 'ro', name: '只读账号', token: 'tok-ro', scopes: { ips: 'read_only', linodes: 'read_write' } },
  { id: 'nolin', name: '缺 Linode 写权限', token: 'tok-nolin', scopes: { ips: 'read_write', linodes: 'read_only' } },
];
const svc = () => createReservedIpService({ loadAccounts: () => accounts, getMeta: async () => ({ regions: { 'ap-northeast': 'Tokyo, JP' } }) });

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

test('Reserved IP validators: region, tags, RDNS and address', () => {
  assert.equal(isValidReservedAddress('203.0.113.40'), true);
  assert.equal(isValidReservedAddress('192.0.2.1'), true);
  assert.equal(isValidReservedAddress('256.0.0.1'), false);
  assert.equal(isValidReservedAddress('203.0.113.040'), false);
  assert.equal(isValidReservedAddress('203.0.113.40/24'), false);

  const ok = validateReserveInput({ region: ' AP-NORTHEAST ', tags: [' web ', 'web', 'prod'] });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.value, { region: 'ap-northeast', tags: ['web', 'prod'] });
  assert.equal(validateReserveInput({}).ok, false);
  assert.match(validateReserveInput({ region: 'bad region' }).errors.join(' '), /地域/);
  assert.match(validateReserveInput({ region: 'us-east', tags: 'web' }).errors.join(' '), /标签/);
  assert.equal(validateReserveInput({ region: 'us-east' }).value.tags.length, 0);
  assert.equal(validateReserveInput({ region: 'us-east', tags: Array.from({ length: 21 }, (_, i) => `t${i}`) }).ok, false);

  assert.deepEqual(validateRdnsValue(''), { ok: true, value: null });
  assert.deepEqual(validateRdnsValue('  web.example.org  '), { ok: true, value: 'web.example.org' });
  assert.equal(validateRdnsValue('a b').ok, false);
  assert.equal(validateRdnsValue('x'.repeat(254)).ok, false);
  assert.equal(validateTagsValue(['ok']).ok, true);
  assert.equal(validateTagsValue(['bad tag']).ok, false);
});

test('Reserved IP create/assign/tag writes enforce scope before touching Linode', async t => {
  const calls = withFetch(t, () => jsonResponse(200, {}));
  await assert.rejects(() => svc().reserve({ accountId: 'ro', region: 'ap-northeast' }), e => e.status === 403 && /读写/.test(e.message));
  await assert.rejects(() => svc().updateTags('ro', '203.0.113.40', { tags: [] }), e => e.status === 403);
  await assert.rejects(() => svc().assign('nolin', '203.0.113.42', { linodeId: 102 }), e => e.status === 403 && /Linode/.test(e.message));
  await assert.rejects(() => svc().reserve({ accountId: 'nope', region: 'ap-northeast' }), e => e.status === 404);
  assert.equal(calls.length, 0, 'rejected calls must not reach Linode');
});

test('Reserve posts documented { region, tags } and decorates the new address', async t => {
  const calls = withFetch(t, () => jsonResponse(200, reserved('203.0.113.99', { tags: ['web'] })));
  const out = await svc().reserve({ accountId: 'write', region: ' AP-NORTHEAST ', tags: ['web', 'web'] });
  assert.equal(out.ok, true);
  assert.equal(out.reservedIp.address, '203.0.113.99');
  assert.equal(out.reservedIp.accountId, 'write');
  assert.equal(out.reservedIp.id, '203.0.113.99');
  assert.equal(out.reservedIp.label, '203.0.113.99');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'POST');
  assert.match(calls[0].url, /\/networking\/reserved\/ips$/);
  assert.deepEqual(calls[0].body, { region: 'ap-northeast', tags: ['web'] });
});

test('RDNS is rejected for unbound / NodeBalancer / NAT Gateway addresses before PUT', async t => {
  for (const entity of [null, { type: 'nodebalancer', id: 3, label: 'lb' }, { type: 'natgateway', id: 4, label: 'gw' }]) {
    const calls = withFetch(t, () => jsonResponse(200, reserved('203.0.113.40', { assigned_entity: entity, linode_id: entity?.type === 'linode' ? entity.id : null })));
    await assert.rejects(() => svc().updateRdns('write', '203.0.113.40', { rdns: 'web.example.org' }), e => e.status === 400 && /RDNS|反向/.test(e.message));
    assert.equal(calls.length, 1, 'only the read preflight should happen');
    assert.equal(calls[0].method, 'GET');
  }
});

test('RDNS for a Linode-bound address uses PUT /networking/ips/{address} and returns the fresh reserved object', async t => {
  let state = reserved('203.0.113.40', { assigned_entity: { type: 'linode', id: 101, label: 'web-prod-01' }, linode_id: 101 });
  const calls = withFetch(t, ({ url, method, body }) => {
    if (method === 'GET' && url.includes('/networking/reserved/ips/')) return jsonResponse(200, state);
    if (method === 'PUT' && url.includes('/networking/ips/')) { state = { ...state, rdns: body?.rdns ?? '' }; return jsonResponse(200, state); }
    return jsonResponse(404, { errors: [{ reason: 'Not found' }] });
  });
  const out = await svc().updateRdns('write', '203.0.113.40', { rdns: ' web.example.org ' });
  assert.equal(out.reservedIp.rdns, 'web.example.org');
  const put = calls.find(c => c.method === 'PUT');
  assert.ok(put);
  assert.match(put.url, /\/networking\/ips\/203\.0\.113\.40$/);
  assert.deepEqual(put.body, { rdns: 'web.example.org' });
  // Clearing sends null (the API resets to the default RDNS value).
  const calls2 = withFetch(t, ({ url, method, body }) => {
    if (method === 'PUT') { state = { ...state, rdns: body?.rdns ?? '' }; return jsonResponse(200, state); }
    return jsonResponse(200, state);
  });
  await svc().updateRdns('write', '203.0.113.40', { rdns: '  ' });
  const put2 = calls2.find(c => c.method === 'PUT');
  assert.deepEqual(put2.body, { rdns: null });
});

test('Assign passes region + { address, linode_id }, rejects mismatched regions and NodeBalancer addresses', async t => {
  let current = reserved('203.0.113.42', { region: 'ap-northeast' });
  const target = { id: 102, label: 'web-prod-02', region: 'ap-northeast' };
  const calls = withFetch(t, ({ url, method }) => {
    if (method === 'GET' && url.includes('/networking/reserved/ips/')) return jsonResponse(200, current);
    if (method === 'GET' && url.includes('/linode/instances/')) return jsonResponse(200, target);
    if (method === 'POST' && url.includes('/networking/ips/assign')) {
      current = { ...current, linode_id: 102, assigned_entity: { type: 'linode', id: 102, label: 'web-prod-02' } };
      return jsonResponse(200, {});
    }
    return jsonResponse(404, { errors: [{ reason: 'Not found' }] });
  });
  const out = await svc().assign('write', '203.0.113.42', { linodeId: 102 });
  assert.equal(out.reservedIp.assigned_entity.id, 102);
  const post = calls.find(c => c.method === 'POST');
  assert.deepEqual(post.body, { region: 'ap-northeast', assignments: [{ address: '203.0.113.42', linode_id: 102 }] });

  const calls2 = withFetch(t, ({ url, method }) => {
    if (method === 'GET' && url.includes('/networking/reserved/ips/')) return jsonResponse(200, reserved('203.0.113.42', { region: 'ap-northeast' }));
    if (method === 'GET' && url.includes('/linode/instances/')) return jsonResponse(200, { ...target, region: 'eu-central' });
    return jsonResponse(200, {});
  });
  await assert.rejects(() => svc().assign('write', '203.0.113.42', { linodeId: 9 }), e => e.status === 400 && /地域/.test(e.message));
  assert.equal(calls2.filter(c => c.method === 'POST').length, 0);

  const nb = reserved('203.0.113.41', { assigned_entity: { type: 'nodebalancer', id: 301, label: 'lb-web-prod' } });
  const calls3 = withFetch(t, () => jsonResponse(200, nb));
  await assert.rejects(() => svc().assign('write', '203.0.113.41', { linodeId: 102 }), e => e.status === 400 && /NodeBalancer/.test(e.message));
  assert.equal(calls3.filter(c => c.method === 'POST').length, 0);
});

test('Release blocks NAT Gateway and deletes otherwise; previous entity is returned', async t => {
  const nat = reserved('198.51.100.32', { assigned_entity: { type: 'natgateway', id: 4, label: 'gw' } });
  const calls = withFetch(t, () => jsonResponse(200, nat));
  await assert.rejects(() => svc().release('write', '198.51.100.32'), e => e.status === 409 && /NAT Gateway/.test(e.message));
  assert.equal(calls.filter(c => c.method === 'DELETE').length, 0);

  const free = reserved('203.0.113.42');
  const calls2 = withFetch(t, ({ method }) => method === 'GET' ? jsonResponse(200, free) : jsonResponse(200, {}));
  const out = await svc().release('write', '203.0.113.42');
  assert.equal(out.ok, true);
  assert.equal(out.previous.address, '203.0.113.42');
  assert.equal(calls2.filter(c => c.method === 'DELETE').length, 1);
});

test('Convert toggles reserved=true via PUT /networking/ips/{address} and checks it is public IPv4', async t => {
  const ephemeral = { address: '172.104.88.21', region: 'ap-northeast', type: 'ipv4', public: true, reserved: false, rdns: 'web.example.org', assigned_entity: { type: 'linode', id: 101, label: 'web-prod-01' }, linode_id: 101 };
  const calls = withFetch(t, ({ url, method }) => {
    if (method === 'GET' && url.includes('/networking/ips/')) return jsonResponse(200, ephemeral);
    if (method === 'PUT' && url.includes('/networking/ips/')) return jsonResponse(200, { ...ephemeral, reserved: true });
    if (method === 'GET' && url.includes('/networking/reserved/ips/')) return jsonResponse(200, reserved('172.104.88.21', { rdns: 'web.example.org' }));
    return jsonResponse(404, { errors: [{ reason: 'Not found' }] });
  });
  const out = await svc().convert({ accountId: 'write', address: '172.104.88.21' });
  assert.equal(out.ok, true);
  assert.equal(out.reservedIp.address, '172.104.88.21');
  assert.equal(out.reservedIp.reserved, true);
  assert.deepEqual(calls.find(c => c.method === 'PUT').body, { reserved: true });

  const calls2 = withFetch(t, () => jsonResponse(200, { ...ephemeral, reserved: true }));
  await assert.rejects(() => svc().convert({ accountId: 'write', address: '172.104.88.21' }), e => e.status === 400 && /已经是 Reserved IP/.test(e.message));
  assert.equal(calls2.filter(c => c.method === 'PUT').length, 0);
});

test('Options normalizes pricing, capabilities and regions', async t => {
  const calls = withFetch(t, ({ url }) => {
    assert.match(url, /\/networking\/reserved\/ips\/types$/);
    return jsonResponse(200, { data: [{ id: 'reserved-ipv4', label: 'Reserved IPv4', price: { hourly: 0.0068, monthly: null }, region_prices: [], transfer: 0 }] });
  });
  const out = await svc().options();
  assert.equal(out.pricing.hourly, 0.0068);
  assert.equal(out.pricing.monthly, null);
  assert.deepEqual(out.regions, [{ id: 'ap-northeast', label: 'Tokyo, JP' }]);
  const byId = Object.fromEntries(out.accounts.map(a => [a.id, a]));
  assert.equal(byId.write.canWrite, true);
  assert.equal(byId.write.canAssign, true);
  assert.equal(byId.ro.canWrite, false);
  assert.equal(byId.ro.canAssign, false);
  assert.equal(byId.nolin.canWrite, true);
  assert.equal(byId.nolin.canAssign, false);
  assert.equal(calls.length, 1);
});
