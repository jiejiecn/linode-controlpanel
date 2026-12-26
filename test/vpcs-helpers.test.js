import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createVpcService,
  parseVpcCidr,
  subnetsOverlap,
  validateSubnetIpv4,
  validateSubnetLabel,
  validateVpcDescription,
  validateVpcInput,
  validateVpcLabel,
  validateVpcRegion,
} from '../server/vpcs.js';

const base = () => ({
  accountId: 'acct-a',
  label: 'prod-vpc',
  description: '生产业务内网',
  region: 'sg-sin-2',
  subnets: [
    { label: 'web', ipv4: '10.0.0.0/24' },
    { label: 'db', ipv4: '10.0.1.0/24' },
  ],
});

test('VPC label validation: 1–64 chars, alphanumeric ends, letters/digits/hyphen only, no --', () => {
  for (const ok of ['a', 'A1', 'prod-vpc', 'vpc-1', 'a-b-c', 'x'.repeat(64)]) {
    assert.equal(validateVpcLabel(ok), null, `expected valid: ${ok.length > 20 ? ok.length + ' chars' : ok}`);
  }
  assert.match(validateVpcLabel(''), /请填写 VPC 名称/);
  assert.match(validateVpcLabel('   '), /请填写 VPC 名称/);
  assert.match(validateVpcLabel('-prod'), /开头和结尾/);
  assert.match(validateVpcLabel('prod-'), /开头和结尾/);
  assert.match(validateVpcLabel('.prod'), /只能包含字母、数字和短横线/);
  assert.match(validateVpcLabel('prod--vpc'), /连续的两个短横线/);
  assert.match(validateVpcLabel('a'.repeat(65)), /不能超过 64 个字符/);
  assert.match(validateVpcLabel('has space'), /只能包含字母、数字和短横线/);
  assert.match(validateVpcLabel('中文名称'), /只能包含字母、数字和短横线/);
  assert.match(validateVpcLabel('a/b'), /只能包含字母、数字和短横线/);
  assert.match(validateVpcLabel('vpc_1'), /只能包含字母、数字和短横线/, 'underscores are not allowed by the current Linode API');
  assert.match(validateVpcLabel('vpc.1'), /只能包含字母、数字和短横线/, 'periods are not allowed by the current Linode API');
  assert.equal(validateVpcLabel('  prod-vpc  '), null, 'surrounding whitespace is normalized away');
  assert.match(validateVpcLabel(123), /请填写 VPC 名称/);
});

test('VPC description validation: optional, up to 255 characters', () => {
  assert.equal(validateVpcDescription(undefined), null);
  assert.equal(validateVpcDescription(null), null);
  assert.equal(validateVpcDescription(''), null);
  assert.equal(validateVpcDescription('x'.repeat(255)), null);
  assert.match(validateVpcDescription('x'.repeat(256)), /描述不能超过 255 个字符/);
  assert.match(validateVpcDescription({ bad: true }), /描述格式无效/);
});

test('VPC region validation requires a region-shaped code and normalizes case', () => {
  assert.equal(validateVpcRegion('sg-sin-2'), null);
  assert.equal(validateVpcRegion('us-east'), null);
  assert.match(validateVpcRegion(''), /请选择 VPC 所在的地域/);
  assert.match(validateVpcRegion('   '), /请选择/);
  assert.match(validateVpcRegion('sg sin 2'), /格式无效/);
  assert.match(validateVpcRegion('-sg-sin-2'), /格式无效/);
  const r = validateVpcInput({ ...base(), region: '  SG-SIN-2  ' });
  assert.equal(r.ok, true);
  assert.equal(r.value.region, 'sg-sin-2');
});

test('subnet labels follow Linode constraints: alphanumeric/hyphen, unique-safe characters, no --', () => {
  for (const ok of ['web', 'db-1', 'a', 'x'.repeat(64)]) assert.equal(validateSubnetLabel(ok), null);
  assert.match(validateSubnetLabel(''), /请填写子网名称/);
  assert.match(validateSubnetLabel('web-'), /开头和结尾/);
  assert.match(validateSubnetLabel('-web'), /开头和结尾/);
  assert.match(validateSubnetLabel('web--1'), /连续的两个短横线/);
  assert.match(validateSubnetLabel('web_1'), /只能包含字母、数字和短横线/);
  assert.match(validateSubnetLabel('web.1'), /只能包含字母、数字和短横线/);
  assert.match(validateSubnetLabel('x'.repeat(65)), /不能超过 64 个字符/);
  assert.match(validateSubnetLabel('子网'), /只能包含字母、数字和短横线/);
});

test('parseVpcCidr is strict: canonical host bits, valid octets, prefix 0–32', () => {
  const p = parseVpcCidr('10.0.0.0/24');
  assert.equal(p.cidr, '10.0.0.0/24');
  assert.equal(p.prefix, 24);
  assert.equal(p.canonical, true);
  assert.equal(p.size, 256);
  assert.equal(parseVpcCidr('10.0.0.1/24').canonical, false);
  assert.equal(parseVpcCidr('010.0.0.0/24'), null);
  assert.equal(parseVpcCidr('256.0.0.0/24'), null);
  assert.equal(parseVpcCidr('10.0.0.0/33'), null);
  assert.equal(parseVpcCidr('10.0.0.0/08'), null);
  assert.equal(parseVpcCidr('10.0.0.0'), null);
  assert.equal(parseVpcCidr(''), null);
});

test('subnet CIDR validation accepts RFC1918 inside default ranges and rejects reserved/foreign ranges', () => {
  for (const ok of ['10.0.0.0/24', '10.255.255.0/29', '172.16.0.0/12', '172.31.255.0/24', '192.168.0.0/24', '192.168.0.0/17', '192.168.127.0/24']) {
    assert.equal(validateSubnetIpv4(ok), null, `expected valid: ${ok}`);
  }
  assert.match(validateSubnetIpv4(''), /请填写 IPv4 网段/);
  assert.match(validateSubnetIpv4('8.8.8.0/24'), /RFC1918/);
  assert.match(validateSubnetIpv4('172.32.0.0/24'), /RFC1918/);
  assert.match(validateSubnetIpv4('192.168.128.0/24'), /192\.168\.128\.0\/17/);
  assert.match(validateSubnetIpv4('192.168.200.0/24'), /192\.168\.128\.0\/17/);
  assert.match(validateSubnetIpv4('10.0.0.1/24'), /规范 CIDR/);
  assert.match(validateSubnetIpv4('10.0.0.0/30'), /\/1–\/29/);
  assert.match(validateSubnetIpv4('10.0.0.0/33'), /格式无效/);
  assert.match(validateSubnetIpv4('10.0.0.0/7'), /RFC1918/);
  assert.match(validateSubnetIpv4('not-a-cidr'), /格式无效/);
});

test('subnetsOverlap detects overlap and containment but not adjacent ranges', () => {
  assert.equal(subnetsOverlap('10.0.0.0/24', '10.0.0.128/25'), true);
  assert.equal(subnetsOverlap('10.0.0.0/24', '10.0.0.0/24'), true);
  assert.equal(subnetsOverlap('10.0.0.0/16', '10.0.1.0/24'), true);
  assert.equal(subnetsOverlap('10.0.0.0/25', '10.0.0.128/25'), false);
  assert.equal(subnetsOverlap('10.0.0.0/24', '10.0.1.0/24'), false);
  assert.equal(subnetsOverlap('10.0.0.0/24', '172.16.0.0/24'), false);
  assert.equal(subnetsOverlap('not-a-cidr', '10.0.0.0/24'), false);
  assert.equal(subnetsOverlap('10.0.0.0/24', parseVpcCidr('10.0.0.64/26')), true);
});

test('validateVpcInput normalizes a valid payload to the POST /vpcs body', () => {
  const r = validateVpcInput({
    accountId: 'acct-a',
    label: '  prod-vpc  ',
    description: '  生产业务内网  ',
    region: ' SG-SIN-2 ',
    subnets: [
      { label: ' web ', ipv4: ' 10.0.0.0/24 ' },
      { label: 'db', ipv4: '10.0.1.0/24' },
    ],
  });
  assert.equal(r.ok, true);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.value, {
    label: 'prod-vpc',
    description: '生产业务内网',
    region: 'sg-sin-2',
    subnets: [{ label: 'web', ipv4: '10.0.0.0/24' }, { label: 'db', ipv4: '10.0.1.0/24' }],
  });
  // VPC fields only: accountId is bound separately by the service / route.
  assert.equal('accountId' in r.value, false);
  assert.equal(r.value.description, '生产业务内网');
});

test('validateVpcInput treats an omitted description as empty and rejects invalid fields with clear reasons', () => {
  const ok = validateVpcInput({ label: 'vpc-1', region: 'us-east', subnets: [{ label: 'default', ipv4: '192.168.1.0/24' }] });
  assert.equal(ok.ok, true);
  assert.equal(ok.value.description, '');

  const emptyLabel = validateVpcInput({ ...base(), label: '   ' });
  assert.equal(emptyLabel.ok, false);
  assert.equal(emptyLabel.value, null);
  assert.match(emptyLabel.errors.join('；'), /请填写 VPC 名称/);

  const badLabel = validateVpcInput({ ...base(), label: 'bad--label' });
  assert.equal(badLabel.ok, false);
  assert.match(badLabel.errors.join('；'), /连续的两个短横线/);

  const badRegion = validateVpcInput({ ...base(), region: 'bad region' });
  assert.equal(badRegion.ok, false);
  assert.match(badRegion.errors.join('；'), /地域代码.*格式无效/);

  const longDescription = validateVpcInput({ ...base(), description: 'x'.repeat(256) });
  assert.equal(longDescription.ok, false);
  assert.match(longDescription.errors.join('；'), /描述不能超过 255 个字符/);
});

test('validateVpcInput enforces 1–4 subnets, unique labels, valid CIDRs and non-overlap', () => {
  const noSubnets = validateVpcInput({ ...base(), subnets: [] });
  assert.equal(noSubnets.ok, false);
  assert.match(noSubnets.errors.join('；'), /至少添加 1 个子网/);

  const missingSubnets = validateVpcInput({ ...base(), subnets: undefined });
  assert.equal(missingSubnets.ok, false);
  assert.match(missingSubnets.errors.join('；'), /至少添加 1 个子网/);

  const five = validateVpcInput({
    ...base(),
    subnets: ['10.0.0.0/24', '10.0.1.0/24', '10.0.2.0/24', '10.0.3.0/24', '10.0.4.0/24'].map((ipv4, i) => ({ label: `s${i}`, ipv4 })),
  });
  assert.equal(five.ok, false);
  assert.match(five.errors.join('；'), /最多可创建 4 个子网/);

  const four = validateVpcInput({
    ...base(),
    subnets: ['10.0.0.0/24', '10.0.1.0/24', '10.0.2.0/24', '10.0.3.0/24'].map((ipv4, i) => ({ label: `s${i}`, ipv4 })),
  });
  assert.equal(four.ok, true, 'four subnets is the allowed upper bound');
  assert.equal(four.value.subnets.length, 4);

  const duplicateLabels = validateVpcInput({
    ...base(),
    subnets: [{ label: 'web', ipv4: '10.0.0.0/24' }, { label: 'WEB', ipv4: '10.0.1.0/24' }],
  });
  assert.equal(duplicateLabels.ok, false);
  assert.match(duplicateLabels.errors.join('；'), /第 2 个子网的名称「WEB」与第 1 个子网重复/);

  const badLabel = validateVpcInput({ ...base(), subnets: [{ label: 'web--1', ipv4: '10.0.0.0/24' }] });
  assert.equal(badLabel.ok, false);
  assert.match(badLabel.errors.join('；'), /第 1 个子网：子网名称不能包含连续的两个短横线/);

  const badCidr = validateVpcInput({ ...base(), subnets: [{ label: 'web', ipv4: '8.8.8.0/24' }] });
  assert.equal(badCidr.ok, false);
  assert.match(badCidr.errors.join('；'), /第 1 个子网：IPv4 网段必须属于 RFC1918/);

  const nonCanonical = validateVpcInput({ ...base(), subnets: [{ label: 'web', ipv4: '10.0.0.5/24' }] });
  assert.equal(nonCanonical.ok, false);
  assert.match(nonCanonical.errors.join('；'), /规范 CIDR/);

  const overlap = validateVpcInput({
    ...base(),
    subnets: [{ label: 'web', ipv4: '10.0.0.0/24' }, { label: 'db', ipv4: '10.0.0.128/25' }],
  });
  assert.equal(overlap.ok, false);
  assert.match(overlap.errors.join('；'), /第 1 个子网（10\.0\.0\.0\/24）与第 2 个子网（10\.0\.0\.128\/25）的 IPv4 网段重叠/);

  const adjacent = validateVpcInput({
    ...base(),
    subnets: [{ label: 'web', ipv4: '10.0.0.0/25' }, { label: 'db', ipv4: '10.0.0.128/25' }],
  });
  assert.equal(adjacent.ok, true, 'adjacent /25 ranges do not overlap');

  const malformed = validateVpcInput({ ...base(), subnets: ['nope'] });
  assert.equal(malformed.ok, false);
  assert.match(malformed.errors.join('；'), /第 1 个子网：请填写子网名称/);
  assert.match(malformed.errors.join('；'), /第 1 个子网：请填写 IPv4 网段/);
});

test('validateVpcInput returns null value on error and tolerates non-object input', () => {
  assert.equal(validateVpcInput(null).ok, false);
  assert.equal(validateVpcInput(undefined).value, null);
  assert.equal(validateVpcInput('nope').value, null);
  assert.equal(validateVpcInput([]).value, null);
});

// ----- createVpcService -----

function withFetch(t, handler) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || 'GET', headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : null });
    return handler({ url: String(url), init, calls });
  };
  t.after(() => { globalThis.fetch = original; });
  return calls;
}

const jsonResponse = (status, payload) => new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } });
const accounts = [
  { id: 'acct-a', name: '生产账号', token: 'tok-write', scopes: { vpc: 'read_write' } },
  { id: 'acct-ro', name: '只读账号', token: 'tok-ro', scopes: { vpc: 'none' } },
  { id: 'acct-legacy', name: '旧记录账号', token: 'tok-legacy', scopes: null },
  { id: 'acct-no-vpc', name: '无 vpc key 账号', token: 'tok-old-scopes', scopes: { linodes: 'read_write' } },
];
const service = () => createVpcService({ loadAccounts: () => accounts });

test('createVpcService resolves accounts and enforces vpc read_write scope before validating', async (t) => {
  const calls = withFetch(t, () => jsonResponse(200, {}));
  const svc = service();

  await assert.rejects(() => svc.create({ ...base(), accountId: 'missing' }), (e) => e.status === 404 && /账号不存在/.test(e.message));
  await assert.rejects(() => svc.create({ ...base(), accountId: '' }), (e) => e.status === 400 && /请选择/.test(e.message));
  await assert.rejects(() => svc.create({ ...base(), accountId: 'acct-ro' }), (e) => e.status === 403 && /VPC.*读写权限/.test(e.message));

  // Scope is checked before input validation: a scope-less/denied account gets 403, not 400.
  await assert.rejects(() => svc.create({ accountId: 'acct-ro' }), (e) => e.status === 403);
  assert.equal(calls.length, 0, 'no upstream request for rejected accounts');
});

test('createVpcService rejects invalid input with 400 before calling Linode', async (t) => {
  const calls = withFetch(t, () => jsonResponse(200, {}));
  const svc = service();

  await assert.rejects(() => svc.create({ ...base(), label: 'bad--label' }), (e) => e.status === 400 && /连续的两个短横线/.test(e.message));
  await assert.rejects(() => svc.create({ ...base(), subnets: [] }), (e) => e.status === 400 && /至少添加 1 个子网/.test(e.message));
  await assert.rejects(
    () => svc.create({ ...base(), subnets: [{ label: 'web', ipv4: '10.0.0.0/24' }, { label: 'db', ipv4: '10.0.0.0/25' }] }),
    (e) => e.status === 400 && /网段重叠/.test(e.message),
  );
  await assert.rejects(() => svc.create({ ...base(), subnets: [{ label: 'web', ipv4: '8.8.8.0/24' }] }), (e) => e.status === 400 && /RFC1918/.test(e.message));
  assert.equal(calls.length, 0, 'invalid input never reaches the Linode API');
});

test('createVpcService POSTs the normalized body to /vpcs and annotates the created VPC with its account', async (t) => {
  const created = {
    id: 961245, label: 'prod-vpc', description: '生产业务内网', region: 'sg-sin-2',
    ipv4: [{ range: '10.0.0.0/8' }], created: '2026-12-26T00:00:00', updated: '2026-12-26T00:00:00',
    subnets: [{ id: 1313274, label: 'web', ipv4: '10.0.0.0/24' }],
  };
  const calls = withFetch(t, () => jsonResponse(200, created));
  const result = await service().create({
    ...base(),
    label: '  prod-vpc  ',
    region: ' SG-SIN-2 ',
    subnets: [{ label: ' web ', ipv4: ' 10.0.0.0/24 ' }],
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'POST');
  assert.match(calls[0].url, /\/vpcs$/);
  assert.equal(calls[0].headers.Authorization, 'Bearer tok-write');
  assert.deepEqual(calls[0].body, {
    label: 'prod-vpc',
    description: '生产业务内网',
    region: 'sg-sin-2',
    subnets: [{ label: 'web', ipv4: '10.0.0.0/24' }],
  });
  assert.equal('accountId' in calls[0].body, false, 'accountId selects the token, it is not sent to Linode');
  assert.deepEqual(result, {
    ok: true,
    vpc: { ...created, accountId: 'acct-a', accountName: '生产账号' },
  });
});

test('createVpcService allows accounts whose scopes are unknown or lack the vpc key', async (t) => {
  const calls = withFetch(t, () => jsonResponse(200, { id: 7, label: 'legacy-vpc', region: 'us-east', subnets: [] }));
  const subnets = [{ label: 'web', ipv4: '10.0.0.0/24' }];
  const legacy = await service().create({ ...base(), accountId: 'acct-legacy', subnets });
  const oldScopes = await service().create({ ...base(), accountId: 'acct-no-vpc', subnets });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].headers.Authorization, 'Bearer tok-legacy');
  assert.equal(calls[1].headers.Authorization, 'Bearer tok-old-scopes');
  assert.equal(legacy.vpc.accountId, 'acct-legacy');
  assert.equal(legacy.vpc.accountName, '旧记录账号');
  assert.equal(oldScopes.vpc.accountId, 'acct-no-vpc');
  assert.equal(oldScopes.vpc.accountName, '无 vpc key 账号');
});

test('createVpcService preserves official Linode reasons and maps upstream statuses', async (t) => {
  const cases = [
    {
      status: 400,
      payload: { errors: [{ field: 'label', reason: 'Label is already in use' }] },
      expectStatus: 400,
      expectMessage: /创建 VPC 失败：label: Label is already in use/,
    },
    {
      status: 401,
      payload: { errors: [{ reason: 'Invalid Token' }] },
      expectStatus: 401,
      expectMessage: /Token 无效.*Invalid Token/,
    },
    {
      status: 403,
      payload: { errors: [{ reason: 'Forbidden' }] },
      expectStatus: 403,
      expectMessage: /没有 VPC 的写入权限（Forbidden）/,
    },
    {
      status: 429,
      payload: { errors: [{ reason: 'Too many requests' }] },
      expectStatus: 429,
      expectMessage: /请求过于频繁/,
    },
    {
      status: 500,
      payload: { errors: [{ reason: 'Internal server error' }] },
      expectStatus: 502,
      expectMessage: /创建 VPC 失败：Internal server error/,
    },
    {
      status: 200,
      payload: { label: 'no-id' },
      expectStatus: 502,
      expectMessage: /没有返回新建 VPC 的 ID/,
    },
  ];
  let current = cases[0];
  const calls = withFetch(t, () => jsonResponse(current.status, current.payload));
  for (const c of cases) {
    current = c;
    calls.length = 0;
    await assert.rejects(
      () => service().create(base()),
      (e) => e.status === c.expectStatus && c.expectMessage.test(e.message),
      `status ${c.status}: expected ${c.expectStatus} ${c.expectMessage}`,
    );
    assert.equal(calls.length, 1);
  }
});

test('createVpcService reports network failures as 502 with a clear Chinese message', async (t) => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => { throw new TypeError('fetch failed'); };
  t.after(() => { globalThis.fetch = original; });
  await assert.rejects(() => service().create(base()), (e) => e.status === 502 && /创建 VPC 失败：无法连接 Linode API/.test(e.message));
});

test('VPC view keeps the list/detail/topology flows and exposes the create workbench contract', () => {
  const src = readFileSync(new URL('../web/views/vpcs.js', import.meta.url), 'utf8');
  // Existing list + detail + topology are untouched.
  assert.match(src, /openDetail\('vpcs', v\)/);
  assert.match(src, /vpcSummary\(d\.value, d\.value\.ips \|\| \[\]\)/);
  assert.match(src, /accounts\/\$\{sel\.accountId\}\/vpcs\/\$\{sel\.id\}/);
  assert.match(src, /<GroupList :list="list" :modes="modes" unit="个" resource="vpcs">/);

  // Create entry point in the list header.
  assert.match(src, /<Teleport to="#page-head-actions">/);
  assert.match(src, /新建 VPC/);
  assert.match(src, /@click="openCreate"/);

  // Only writable accounts and VPC-capable regions are offered.
  assert.match(src, /store\.accounts\.filter\(a => canWrite\(a\.id, 'vpc'\)\)/);
  assert.match(src, /regionCaps/);
  assert.match(src, /includes\('VPCs'\)/);
  assert.match(src, /canCreate = computed\(\(\) => writableAccounts\.value\.length > 0 && eligibleRegions\.value\.length > 0\)/, 'create entry requires both a writable account and a VPC-capable region');

  // Modal + subnet rows add/remove + submit to POST /api/vpcs via api().
  assert.match(src, /components: \{ Icon, Pill, Kpi, GroupList, Modal \}/);
  assert.match(src, /<Modal :show="create\.show" title="新建 VPC"/);
  assert.match(src, /@click="addSubnet"/);
  assert.match(src, /@click="removeSubnet\(i\)"/);
  assert.match(src, /api\('\/vpcs', \{ method: 'POST', body: payload \}\)/);
  assert.match(src, /loadResource\('vpcs', \{ force: true \}\)/);

  // Setup must return every handler/ref the template uses (Vue only resolves returned bindings).
  for (const name of ['create', 'canCreate', 'createTitle', 'writableAccounts', 'eligibleRegions', 'clientCheck', 'openCreate', 'closeCreate', 'pickAccount', 'addSubnet', 'removeSubnet', 'submitCreate']) {
    assert.match(src, new RegExp(`\\b${name}\\b`), `template binding ${name} should be declared`);
  }
  const ret = src.slice(src.lastIndexOf('return { list, modes'));
  for (const name of ['create', 'canCreate', 'createTitle', 'writableAccounts', 'eligibleRegions', 'clientCheck', 'openCreate', 'closeCreate', 'pickAccount', 'addSubnet', 'removeSubnet', 'submitCreate']) {
    assert.match(ret, new RegExp(`\\b${name}\\b`), `${name} must be returned from setup()`);
  }
});
