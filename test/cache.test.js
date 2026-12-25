import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApiCache, policyFor, runWithCacheContext } from '../server/cache.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const tick = () => new Promise(r => setImmediate(r));
const ok = value => async () => ({ value, headers: { 'x-oauth-scopes': '*' } });

test('cache: policy table covers reference, immutable and dynamic endpoints', () => {
  assert.equal(policyFor('/regions').global, true);
  assert.equal(policyFor('/regions').persist, 'reference');
  assert.equal(policyFor('/regions').freshMs, DAY);
  assert.equal(policyFor('/lke/versions').freshMs, 6 * HOUR);
  assert.equal(policyFor('/images', { 'X-Filter': JSON.stringify({ is_public: true }) }).global, true);
  assert.equal(policyFor('/images', { 'X-Filter': JSON.stringify({ is_public: false }) }).global, undefined);
  assert.equal(policyFor('/account/invoices/123').persist, 'invoices');
  assert.equal(policyFor('/account/invoices/123/items?page=1&page_size=500').persist, 'invoices');
  assert.equal(policyFor('/linode/instances/7/transfer/2025/1').persist, 'monthly');
  assert.equal(policyFor('/linode/instances/7').freshMs, 15_000);
  assert.equal(policyFor('/linode/instances/7').epoch, undefined);
  assert.equal(policyFor('/profile'), null);
  assert.equal(policyFor('/account/events').freshMs, MINUTE);
});

test('cache: fresh hit, single-flight, stale-while-revalidate', async () => {
  let t = 1_000_000;
  const cache = createApiCache({ now: () => t });
  let calls = 0;
  let resolveFirst;
  const loader = async () => {
    calls++;
    if (calls === 1) await new Promise(r => { resolveFirst = r; });
    return { value: { n: calls }, headers: { 'x-oauth-scopes': '*' } };
  };
  const p1 = cache.getOrLoad('token-A', '/linode/instances?page=1&page_size=500', {}, loader);
  const p2 = cache.getOrLoad('token-A', '/linode/instances?page=1&page_size=500', {}, loader);
  await tick();
  assert.equal(calls, 1, 'concurrent requests must share one upstream call');
  resolveFirst();
  const [a, b] = await Promise.all([p1, p2]);
  assert.equal(a.value.n, 1); assert.equal(b.value.n, 1);
  assert.equal(a.cache, 'miss');

  t += 4 * MINUTE;
  let v = await cache.getOrLoad('token-A', '/linode/instances?page=1&page_size=500', {}, loader);
  assert.equal(v.cache, 'hit'); assert.equal(calls, 1, 'fresh cache must not call upstream');

  t += 2 * MINUTE; // now stale (5min fresh, 1d stale window)
  v = await cache.getOrLoad('token-A', '/linode/instances?page=1&page_size=500', {}, loader);
  assert.equal(v.cache, 'stale'); assert.equal(v.value.n, 1, 'stale response is served immediately');
  await tick(); await tick();
  assert.equal(calls, 2, 'stale response triggers exactly one background refresh');
  v = await cache.getOrLoad('token-A', '/linode/instances?page=1&page_size=500', {}, loader);
  assert.equal(v.cache, 'hit'); assert.equal(v.value.n, 2);
  cache.flush();
});

test('cache: stale-if-error, 429 cooldown, stale survives errors', async () => {
  let t = 5_000_000;
  const cache = createApiCache({ now: () => t });
  let calls = 0, fail = false;
  const loader = async () => {
    calls++;
    if (fail) {
      const e = new Error('rate limited'); e.status = 429; e.headers = { 'retry-after': '30' };
      throw e;
    }
    return { value: { ok: true, n: calls }, headers: {} };
  };
  await cache.getOrLoad('tok', '/linode/instances', {}, loader);
  t += 6 * MINUTE; // stale
  fail = true;
  let v = await cache.getOrLoad('tok', '/linode/instances', {}, loader);
  assert.equal(v.cache, 'stale');
  await tick(); await tick();
  assert.equal(calls, 2);
  // cooldown now active: subsequent stale reads must not hit upstream at all
  v = await cache.getOrLoad('tok', '/linode/instances', {}, loader);
  assert.equal(v.cache, 'stale');
  await tick();
  assert.equal(calls, 2);
  // a cold key during cooldown fails with 429 without calling upstream
  await assert.rejects(cache.getOrLoad('tok', '/nodebalancers', {}, loader), e => e.status === 429);
  assert.equal(calls, 2);
  // after Retry-After expires, upstream is tried again
  t += 31_000;
  fail = false;
  v = await cache.getOrLoad('tok', '/linode/instances', {}, loader);
  assert.equal(v.cache, 'stale'); // stale returned while the refresh runs
  await tick(); await tick();
  assert.equal(calls, 3);
  v = await cache.getOrLoad('tok', '/linode/instances', {}, loader);
  assert.equal(v.cache, 'hit'); assert.equal(v.value.n, 3);
});

test('cache: keys include token, rolling events filter is normalized, other filters differ', async () => {
  const cache = createApiCache({});
  let calls = 0;
  const loader = async () => { calls++; return { value: { n: calls }, headers: {} }; };
  await cache.getOrLoad('token-A', '/linode/instances', {}, loader);
  await cache.getOrLoad('token-B', '/linode/instances', {}, loader);
  assert.equal(calls, 2, 'different tokens must not share an account GET cache');
  await cache.getOrLoad('token-A', '/linode/instances', {}, loader);
  assert.equal(calls, 2);

  const mk = days => JSON.stringify({ created: { '+gte': new Date(Date.now() - days * DAY).toISOString().slice(0, 19) }, '+order_by': 'created', '+order': 'desc' });
  await cache.getOrLoad('token-A', '/account/events?page=1&page_size=500', { 'X-Filter': mk(7) }, loader);
  const after7 = calls;
  await cache.getOrLoad('token-A', '/account/events?page=1&page_size=500', { 'X-Filter': mk(7) }, loader);
  assert.equal(calls, after7, 'same rolling 7-day filter must hit the same cache key');
  await cache.getOrLoad('token-A', '/account/events?page=1&page_size=500', { 'X-Filter': mk(30) }, loader);
  assert.equal(calls, after7 + 1, 'a different day range must be a different key');
});

test('cache: write epoch invalidation keeps immutable invoice cache', async () => {
  const cache = createApiCache({});
  let calls = 0;
  const loader = async () => { calls++; return { value: { n: calls }, headers: {} }; };
  await cache.getOrLoad('tok', '/linode/instances', {}, loader);
  await cache.getOrLoad('tok', '/account/invoices/77', {}, loader);
  await cache.getOrLoad('tok', '/account/invoices/77/items?page=1&page_size=500', {}, loader);
  const before = calls;
  await cache.getOrLoad('tok', '/linode/instances', {}, loader);
  assert.equal(calls, before, 'fresh key should hit');
  cache.invalidateToken('tok');
  await cache.getOrLoad('tok', '/linode/instances', {}, loader);
  assert.equal(calls, before + 1, 'dynamic GET must miss after write invalidation');
  await cache.getOrLoad('tok', '/account/invoices/77', {}, loader);
  await cache.getOrLoad('tok', '/account/invoices/77/items?page=1&page_size=500', {}, loader);
  assert.equal(calls, before + 1, 'immutable invoice entries survive epoch invalidation');
});

test('cache: forced refresh bypasses fresh cache but respects the 5s minimum interval', async () => {
  let t = 9_000_000;
  const cache = createApiCache({ now: () => t });
  let calls = 0;
  const loader = async () => { calls++; return { value: { n: calls }, headers: {} }; };
  await cache.getOrLoad('tok', '/linode/instances', {}, loader);
  t += 10_000; // still fresh, but beyond the force minimum interval
  let v = await cache.getOrLoad('tok', '/linode/instances', {}, loader);
  assert.equal(v.cache, 'hit'); assert.equal(calls, 1);
  v = await runWithCacheContext({ force: true }, () => cache.getOrLoad('tok', '/linode/instances', {}, loader));
  assert.equal(v.cache, 'force-miss'); assert.equal(v.value.n, 2); assert.equal(calls, 2);
  t += 1_000;
  v = await runWithCacheContext({ force: true }, () => cache.getOrLoad('tok', '/linode/instances', {}, loader));
  assert.equal(v.cache, 'hit'); assert.equal(calls, 2, 'force inside 5s should reuse cached value');
});

test('cache: negative cache for 404 and ACL 400, expired negative refetches', async () => {
  let t = 12_000_000;
  const cache = createApiCache({ now: () => t });
  let calls = 0;
  const notFound = async () => {
    calls++;
    const e = new Error('not enabled'); e.status = 404; e.headers = {};
    throw e;
  };
  await assert.rejects(cache.getOrLoad('tok', '/object-storage/transfer', {}, notFound), e => e.status === 404);
  await assert.rejects(cache.getOrLoad('tok', '/object-storage/transfer', {}, notFound), e => e.status === 404);
  assert.equal(calls, 1, 'negative 404 should be cached');
  t += 11 * MINUTE;
  await assert.rejects(cache.getOrLoad('tok', '/object-storage/transfer', {}, notFound), e => e.status === 404);
  assert.equal(calls, 2, 'negative cache expires');

  let aclCalls = 0;
  const acl404 = async () => { aclCalls++; const e = new Error('no acl'); e.status = 404; e.headers = {}; throw e; };
  await assert.rejects(cache.getOrLoad('tok', '/lke/clusters/1/control_plane_acl', {}, acl404), e => e.status === 404);
  await assert.rejects(cache.getOrLoad('tok', '/lke/clusters/1/control_plane_acl', {}, acl404), e => e.status === 404);
  assert.equal(aclCalls, 1);
});

test('cache: persistent monthly/invoice reference data survives restart', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'linode-cache-test-'));
  try {
    let t = 20_000_000;
    const c1 = createApiCache({ dir, now: () => t });
    let calls = 0;
    const loader = async () => ({ value: { bytes_out: 1234, n: ++calls }, headers: {} });
    await c1.getOrLoad('tok', '/linode/instances/7/transfer/2025/1', {}, loader);
    await c1.getOrLoad('tok', '/account/invoices/88', {}, loader);
    await c1.getOrLoad('tok', '/account/invoices/88/items?page=1&page_size=500', {}, loader);
    await c1.getOrLoad('tok', '/regions', {}, async () => ({ value: { data: ['us-east'] }, headers: {} }));
    c1.flush();
    assert.ok(fs.existsSync(path.join(dir, 'monthly.json')));
    assert.ok(fs.existsSync(path.join(dir, 'invoices.json')));
    assert.ok(fs.existsSync(path.join(dir, 'reference.json')));

    const before = calls;
    const c2 = createApiCache({ dir, now: () => t });
    const boom = async () => { throw new Error('must not hit upstream after restart'); };
    const m = await c2.getOrLoad('tok', '/linode/instances/7/transfer/2025/1', {}, boom);
    assert.equal(m.value.bytes_out, 1234);
    const inv = await c2.getOrLoad('tok', '/account/invoices/88', {}, boom);
    assert.equal(inv.value.n, 2);
    const items = await c2.getOrLoad('tok', '/account/invoices/88/items?page=1&page_size=500', {}, boom);
    assert.equal(items.value.n, 3);
    const reg = await c2.getOrLoad('tok', '/regions', {}, boom);
    assert.deepEqual(reg.value.data, ['us-east']);
    assert.equal(calls, before);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
