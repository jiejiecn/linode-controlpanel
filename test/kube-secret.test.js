import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createKubeService } from '../server/kube.js';
import { createKubeMock } from './mock-kube.js';

const CLUSTER = '312451';
const CERT_PEM = ['-----BEGIN CERTIFICATE-----', 'dGVzdC1jZXJ0aWZpY2F0ZS1vbmU=', '-----END CERTIFICATE-----', ''].join('\n');
const CERT_PEM_2 = ['-----BEGIN CERTIFICATE-----', 'dGVzdC1jZXJ0aWZpY2F0ZS10d28=', '-----END CERTIFICATE-----', ''].join('\n');
const KEY_PEM = ['-----BEGIN PRIVATE KEY-----', 'dGVzdC1wcml2YXRlLWtleS1vbmU=', '-----END PRIVATE KEY-----', ''].join('\n');
const KEY_PEM_2 = ['-----BEGIN RSA PRIVATE KEY-----', 'dGVzdC1wcml2YXRlLWtleS10d28=', '-----END RSA PRIVATE KEY-----', ''].join('\n');
const b64 = s => Buffer.from(s, 'utf8').toString('base64');
const ACCOUNTS = [
  { id: 'prod-account', token: 'x', scopes: { lke: 'read_write' } },
  { id: 'ro-account', token: 'x', scopes: { lke: 'read_only' } },
];

// A real local HTTP endpoint that speaks the fake Kubernetes API, so kube.js goes through its
// normal kubeconfig + node:http path (GET → POST/PUT/DELETE) exactly as it would in production.
async function startKube(accounts = ACCOUNTS) {
  const mock = createKubeMock();
  const calls = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const text = Buffer.concat(chunks).toString('utf8');
    let body;
    if (text) { try { body = JSON.parse(text); } catch { body = text; } }
    const url = new URL(req.url, 'http://127.0.0.1');
    const m = /^\/kube\/([^/]+)(?:\/(.*))?$/.exec(url.pathname);
    const clusterId = decodeURIComponent(m?.[1] || '');
    const rest = (m?.[2] || '').split('/').filter(Boolean);
    const query = Object.fromEntries(url.searchParams);
    calls.push({ method: req.method, clusterId, path: url.pathname, query, body });
    const out = mock.handle(req.method, clusterId, rest, query, body, 'mock-kube-token');
    res.writeHead(out.status, { 'Content-Type': out.raw ? 'text/plain; charset=utf-8' : 'application/json' });
    res.end(out.raw ? out.body : JSON.stringify(out.body));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const yaml = [
    'apiVersion: v1', 'kind: Config', 'clusters:', '- name: lke-test', '  cluster:',
    `    server: http://127.0.0.1:${port}/kube/${CLUSTER}`, '    insecure-skip-tls-verify: true',
    'contexts:', '- name: ctx', '  context:', '    cluster: lke-test', '    user: admin', 'current-context: ctx',
    'users:', '- name: admin', '  user:', '    token: mock-kube-token', '',
  ].join('\n');
  const svc = createKubeService({ loadAccounts: () => accounts, fetchKubeconfig: async () => Buffer.from(yaml, 'utf8').toString('base64') });
  return {
    svc, mock, calls, store: () => mock.storeFor(CLUSTER),
    close: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections?.(); }),
  };
}

async function rejection(promise, status, re) {
  await assert.rejects(promise, e => {
    assert.equal(e.status, status, `expected HTTP ${status}, got ${e.status}: ${e.message}`);
    if (re) assert.match(e.message, re);
    return true;
  });
}

test('upsertTlsSecret creates a type=kubernetes.io/tls Secret with base64 tls.crt/tls.key and only sanitized metadata comes back', async () => {
  const k = await startKube();
  try {
    const out = await k.svc.upsertTlsSecret('prod-account', CLUSTER, 'default', 'smoke-tls', CERT_PEM, KEY_PEM);
    assert.equal(out.ok, true);
    assert.equal(out.created, true);
    assert.equal(out.action, 'created');
    assert.equal(out.resource, out.secret);
    assert.equal(out.resource.type, 'kubernetes.io/tls');
    assert.equal(out.resource.metadata.name, 'smoke-tls');
    assert.equal(out.resource.metadata.namespace, 'default');
    assert.deepEqual([...out.resource.dataKeys].sort(), ['tls.crt', 'tls.key']);
    assert.equal('data' in out.resource, false);
    assert.equal('stringData' in out.resource, false);
    assert.equal(out.resource.data, undefined);
    const wire = JSON.stringify(out);
    assert.equal(wire.includes(b64(CERT_PEM)), false, 'certificate base64 must not be returned');
    assert.equal(wire.includes(b64(KEY_PEM)), false, 'private key base64 must not be returned');
    assert.equal(wire.includes('PRIVATE KEY'), false);
    assert.equal(wire.includes('BEGIN CERTIFICATE'), false);

    assert.deepEqual(k.calls.map(c => c.method), ['GET', 'POST']);
    const getCall = k.calls[0];
    assert.equal(getCall.path, `/kube/${CLUSTER}/api/v1/namespaces/default/secrets/smoke-tls`);
    const post = k.calls[1];
    assert.equal(post.path, `/kube/${CLUSTER}/api/v1/namespaces/default/secrets`);
    assert.equal(post.body.apiVersion, 'v1');
    assert.equal(post.body.kind, 'Secret');
    assert.equal(post.body.type, 'kubernetes.io/tls');
    assert.deepEqual(post.body.data, { 'tls.crt': b64(CERT_PEM), 'tls.key': b64(KEY_PEM) });
    assert.equal(post.body.stringData, undefined);
    assert.equal(post.body.metadata.name, 'smoke-tls');
    assert.equal(post.body.metadata.namespace, 'default');
    assert.equal(post.body.metadata.resourceVersion, undefined);

    // Stored object is real (has data), while the list API stays redacted like the existing secrets list.
    const stored = k.store().secrets.find(s => s.metadata.name === 'smoke-tls');
    assert.equal(stored.data['tls.crt'], b64(CERT_PEM));
    assert.equal(stored.data['tls.key'], b64(KEY_PEM));
    const listed = await k.svc.list('prod-account', CLUSTER, 'secrets', { namespace: 'default' });
    const item = listed.items.find(s => s.metadata.name === 'smoke-tls');
    assert.ok(item);
    assert.equal(item.data, undefined);
    assert.equal(item.stringData, undefined);
    assert.deepEqual([...item.dataKeys].sort(), ['tls.crt', 'tls.key']);
    assert.equal(JSON.stringify(listed).includes(b64(KEY_PEM)), false);
  } finally { await k.close(); }
});

test('upsertTlsSecret updates an existing TLS Secret with PUT and the fetched resourceVersion', async () => {
  const k = await startKube();
  try {
    const first = await k.svc.upsertTlsSecret('prod-account', CLUSTER, 'default', 'rotate-tls', CERT_PEM, KEY_PEM);
    assert.equal(first.created, true);
    const firstRv = k.store().secrets.find(s => s.metadata.name === 'rotate-tls').metadata.resourceVersion;
    assert.ok(firstRv);

    const second = await k.svc.upsertTlsSecret('prod-account', CLUSTER, 'default', 'rotate-tls', CERT_PEM_2, KEY_PEM_2);
    assert.equal(second.ok, true);
    assert.equal(second.created, false);
    assert.equal(second.action, 'updated');
    assert.equal(second.resource.data, undefined);
    assert.equal(second.resource.resourceVersion || second.resource.metadata.resourceVersion, String(Number(firstRv) + 1));
    assert.equal(JSON.stringify(second).includes(b64(KEY_PEM_2)), false);

    const put = k.calls.filter(c => c.method === 'PUT');
    assert.equal(put.length, 1);
    assert.equal(put[0].path, `/kube/${CLUSTER}/api/v1/namespaces/default/secrets/rotate-tls`);
    assert.equal(put[0].body.type, 'kubernetes.io/tls');
    assert.equal(put[0].body.metadata.resourceVersion, firstRv);
    assert.equal(put[0].body.data['tls.crt'], b64(CERT_PEM_2));
    assert.equal(put[0].body.data['tls.key'], b64(KEY_PEM_2));

    const stored = k.store().secrets.find(s => s.metadata.name === 'rotate-tls');
    assert.equal(stored.metadata.resourceVersion, String(Number(firstRv) + 1));
    assert.equal(stored.data['tls.crt'], b64(CERT_PEM_2));
    assert.equal(k.store().secrets.filter(s => s.metadata.name === 'rotate-tls').length, 1);

    // The seeded api-gateway-tls Secret is type kubernetes.io/tls and can be rotated in place too.
    const seeded = await k.svc.upsertTlsSecret('prod-account', CLUSTER, 'prod', 'api-gateway-tls', CERT_PEM_2, KEY_PEM_2);
    assert.equal(seeded.created, false);
    assert.equal(seeded.action, 'updated');
    const seededPut = k.calls.filter(c => c.method === 'PUT').at(-1);
    assert.equal(seededPut.body.metadata.resourceVersion, '101');
    assert.equal(seededPut.body.data['tls.crt'], b64(CERT_PEM_2));
    assert.equal(seededPut.body.metadata.name, 'api-gateway-tls');
    assert.equal(JSON.stringify(seeded).includes(b64(KEY_PEM_2)), false);
  } finally { await k.close(); }
});

test('upsertTlsSecret refuses to clobber a same-named non-TLS Secret or an immutable Secret', async () => {
  const k = await startKube();
  try {
    const before = structuredClone(k.store().secrets.find(s => s.metadata.name === 'postgres-credentials'));
    const n = k.calls.length;
    await rejection(k.svc.upsertTlsSecret('prod-account', CLUSTER, 'data', 'postgres-credentials', CERT_PEM, KEY_PEM), 409, /同名|非 TLS/);
    const after = k.store().secrets.find(s => s.metadata.name === 'postgres-credentials');
    assert.deepEqual(after, before, 'the Opaque Secret must stay untouched');
    assert.equal(after.type, 'Opaque');
    assert.equal(k.calls.slice(n).every(c => c.method === 'GET'), true, 'no POST/PUT may be issued for a rejected name');

    // Immutable TLS secret: also rejected before any write.
    const immortal = k.store().secrets.find(s => s.metadata.name === 'api-gateway-tls');
    immortal.immutable = true;
    const m = k.calls.length;
    await rejection(k.svc.upsertTlsSecret('prod-account', CLUSTER, 'prod', 'api-gateway-tls', CERT_PEM, KEY_PEM), 409, /immutable/);
    assert.equal(k.calls.slice(m).every(c => c.method === 'GET'), true);
    assert.equal(k.store().secrets.find(s => s.metadata.name === 'api-gateway-tls').data['tls.key'], 'ZHVtbXk=');
  } finally { await k.close(); }
});

test('upsertTlsSecret validates namespace, name, PEM material and account scope before touching Kubernetes', async () => {
  const k = await startKube();
  try {
    const cases = [
      ['Bad_NS', 'ok', CERT_PEM, KEY_PEM],
      ['_all', 'ok', CERT_PEM, KEY_PEM],
      ['', 'ok', CERT_PEM, KEY_PEM],
      ['a'.repeat(64), 'ok', CERT_PEM, KEY_PEM],
      ['default', 'Bad_Name', CERT_PEM, KEY_PEM],
      ['default', 'ok\n', CERT_PEM, KEY_PEM],
      ['default', 'a'.repeat(254), CERT_PEM, KEY_PEM],
      ['default', '', CERT_PEM, KEY_PEM],
      ['default', 'ok', '', KEY_PEM],
      ['default', 'ok', CERT_PEM, ''],
      ['default', 'ok', 'not a certificate', KEY_PEM],
      ['default', 'ok', CERT_PEM, 'not a private key'],
    ];
    for (const [ns, name, cert, key] of cases) {
      await rejection(k.svc.upsertTlsSecret('prod-account', CLUSTER, ns, name, cert, key), 400);
    }
    await rejection(k.svc.upsertTlsSecret('ro-account', CLUSTER, 'default', 'ok', CERT_PEM, KEY_PEM), 403, /读写权限/);
    await rejection(k.svc.upsertTlsSecret('missing-account', CLUSTER, 'default', 'ok', CERT_PEM, KEY_PEM), 404, /账号不存在/);
    assert.equal(k.calls.length, 0, 'invalid request must not reach the Kubernetes API');
    assert.equal(typeof k.svc.upsertTlsSecret, 'function');
    assert.equal(typeof k.svc._internals.dnsLabel, 'function');
  } finally { await k.close(); }
});

test('mock-kube only allows TLS Secret writes, enforces tls.crt/tls.key, resourceVersion conflicts and refuses non-TLS updates', () => {
  const mock = createKubeMock();
  const rest = ['api', 'v1', 'namespaces', 'default', 'secrets'];
  const call = (method, body, name) => mock.handle(method, CLUSTER, name ? [...rest, name] : rest, {}, body, 'mock-kube-token');
  const valid = () => ({ apiVersion: 'v1', kind: 'Secret', metadata: { name: 'mock-tls', namespace: 'default' }, type: 'kubernetes.io/tls', data: { 'tls.crt': 'Y2VydA==', 'tls.key': 'a2V5' } });

  assert.equal(call('POST', { ...valid(), type: 'Opaque' }).status, 400, 'non-TLS type is rejected');
  assert.equal(call('POST', { ...valid(), data: { 'tls.crt': 'Y2VydA==' } }).status, 400, 'missing tls.key is rejected');
  assert.equal(call('POST', { ...valid(), data: { 'tls.crt': 'not-base64!!', 'tls.key': 'a2V5' } }).status, 400, 'non-base64 data is rejected');
  assert.equal(call('POST', { ...valid(), stringData: { 'tls.crt': 'cert' } }).status, 400, 'stringData is rejected');
  assert.equal(call('POST', { ...valid(), metadata: {} }).status, 422, 'name is required');

  const made = call('POST', valid());
  assert.equal(made.status, 201);
  assert.equal(made.body.metadata.resourceVersion, '1');
  assert.deepEqual(call('POST', valid()).status, 409);

  // Stale resourceVersion → Kubernetes-style 409; the fresh one updates and bumps RV.
  assert.equal(call('PUT', { ...valid(), metadata: { name: 'mock-tls', resourceVersion: '999' } }, 'mock-tls').status, 409);
  const updated = call('PUT', { ...valid(), data: { 'tls.crt': 'Y2VydDI=', 'tls.key': 'a2V5Mg==' }, metadata: { name: 'mock-tls', resourceVersion: '1' } }, 'mock-tls');
  assert.equal(updated.status, 200);
  assert.equal(updated.body.metadata.resourceVersion, '2');
  assert.equal(updated.body.data['tls.crt'], 'Y2VydDI=');

  // PATCH / non-TLS seed updates are refused; the seeded Opaque Secret is unchanged.
  assert.equal(call('PATCH', { data: { 'tls.key': 'eA==' } }, 'mock-tls').status, 405);
  const opaqueBefore = structuredClone(mock.storeFor(CLUSTER).secrets.find(s => s.metadata.name === 'postgres-credentials'));
  const opaqueAttempt = mock.handle('PUT', CLUSTER, ['api', 'v1', 'namespaces', 'data', 'secrets', 'postgres-credentials'], {}, { apiVersion: 'v1', kind: 'Secret', metadata: { name: 'postgres-credentials', namespace: 'data' }, type: 'kubernetes.io/tls', data: { 'tls.crt': 'Y2VydA==', 'tls.key': 'a2V5' } }, 'mock-kube-token');
  assert.equal(opaqueAttempt.status, 409);
  assert.deepEqual(mock.storeFor(CLUSTER).secrets.find(s => s.metadata.name === 'postgres-credentials'), opaqueBefore);
});

test('D-06: deleteResource("pvc") sends a Kubernetes DELETE (no local 405) and surfaces the API 404 for a missing PVC', async () => {
  const k = await startKube();
  try {
    const out = await k.svc.deleteResource('prod-account', CLUSTER, 'pvc', 'staging', 'uploads-staging');
    assert.deepEqual(out, { ok: true });
    const del = k.calls.find(c => c.method === 'DELETE');
    assert.ok(del);
    assert.equal(del.path, `/kube/${CLUSTER}/api/v1/namespaces/staging/persistentvolumeclaims/uploads-staging`);
    assert.equal(del.body.kind, 'DeleteOptions');
    assert.equal(k.store().pvc.some(c => c.metadata.name === 'uploads-staging'), false);

    // A second delete must reach Kubernetes and come back as the mock's 404, never the old local 405.
    const n = k.calls.length;
    await rejection(k.svc.deleteResource('prod-account', CLUSTER, 'pvc', 'staging', 'uploads-staging'), 404);
    const second = k.calls.slice(n);
    assert.equal(second.length, 1);
    assert.equal(second[0].method, 'DELETE');
    assert.equal(second[0].path, `/kube/${CLUSTER}/api/v1/namespaces/staging/persistentvolumeclaims/uploads-staging`);

    // Read-only scope / unsupported kind still stop before reaching Kubernetes.
    const m = k.calls.length;
    await rejection(k.svc.deleteResource('ro-account', CLUSTER, 'pvc', 'staging', 'uploads-staging'), 403);
    await rejection(k.svc.deleteResource('prod-account', CLUSTER, 'secrets', 'prod', 'api-gateway-tls'), 405);
    await rejection(k.svc.deleteResource('prod-account', CLUSTER, 'storageclasses', 'default', 'linode-block-storage-retain'), 405);
    assert.equal(k.calls.length, m);
  } finally { await k.close(); }
});

test('legacy persistentvolumeclaims alias also reaches Kubernetes DELETE', async () => {
  const k = await startKube();
  try {
    const out = await k.svc.deleteResource('prod-account', CLUSTER, 'persistentvolumeclaims', 'staging', 'uploads-staging');
    assert.deepEqual(out, { ok: true });
    assert.equal(k.calls.at(-1).method, 'DELETE');
    assert.equal(k.calls.at(-1).path, `/kube/${CLUSTER}/api/v1/namespaces/staging/persistentvolumeclaims/uploads-staging`);
    assert.equal(k.store().pvc.some(c => c.metadata.name === 'uploads-staging'), false);
  } finally { await k.close(); }
});

test('mock-kube still deletes PVCs directly (seed deletion flow used by integration tests)', () => {
  const mock = createKubeMock();
  const res = mock.handle('DELETE', CLUSTER, ['api', 'v1', 'namespaces', 'staging', 'persistentvolumeclaims', 'uploads-staging'], {}, { kind: 'DeleteOptions', propagationPolicy: 'Background' }, 'mock-kube-token');
  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'Success');
  assert.equal(mock.storeFor(CLUSTER).pvc.some(c => c.metadata.name === 'uploads-staging'), false);
});

test('PVC creation through kube.js posts to the existing PVC route and requires an explicit storageClassName', async () => {
  const k = await startKube();
  try {
    const sc = await k.svc.list('prod-account', CLUSTER, 'storageclasses');
    assert.equal(sc.items.length, 1);
    assert.equal(sc.items[0].metadata.name, 'linode-block-storage-retain');
    assert.equal(sc.items[0].metadata.annotations?.['storageclass.kubernetes.io/is-default-class'], undefined, 'the mock cluster has no default StorageClass');

    const body = {
      apiVersion: 'v1', kind: 'PersistentVolumeClaim', metadata: { name: 'smoke-pvc' },
      spec: { accessModes: ['ReadWriteOnce'], storageClassName: 'linode-block-storage-retain', resources: { requests: { storage: '10Gi' } }, volumeMode: 'Filesystem' },
    };
    const made = await k.svc.create('prod-account', CLUSTER, 'pvc', 'default', body);
    assert.equal(made.resource.metadata.name, 'smoke-pvc');
    assert.equal(made.resource.metadata.namespace, 'default');
    assert.equal(made.resource.spec.storageClassName, 'linode-block-storage-retain');
    assert.deepEqual(made.resource.spec.accessModes, ['ReadWriteOnce']);
    assert.equal(made.resource.spec.resources.requests.storage, '10Gi');
    assert.equal(made.resource.status.phase, 'Pending');
    const post = k.calls.find(c => c.method === 'POST');
    assert.equal(post.path, `/kube/${CLUSTER}/api/v1/namespaces/default/persistentvolumeclaims`);
    assert.equal(post.query.namespace, undefined, 'namespace is carried in the Kubernetes URL path');

    // The created PVC is visible in the list and can be deleted through the fixed allow-list.
    const listed = await k.svc.list('prod-account', CLUSTER, 'pvc', { namespace: 'default' });
    assert.ok(listed.items.some(c => c.metadata.name === 'smoke-pvc'));
    const del = await k.svc.deleteResource('prod-account', CLUSTER, 'pvc', 'default', 'smoke-pvc');
    assert.deepEqual(del, { ok: true });
    assert.equal(k.store().pvc.some(c => c.metadata.name === 'smoke-pvc'), false);
  } finally { await k.close(); }
});

test('Namespace creation is create-only, cluster-scoped and preserves validated labels/annotations', async () => {
  const k = await startKube();
  try {
    const input = {
      apiVersion: 'v1', kind: 'Namespace',
      metadata: { name: 'payments-prod', labels: { env: 'payments' }, annotations: { owner: 'platform' } },
    };
    const made = await k.svc.create('prod-account', CLUSTER, 'namespaces', 'prod', input);
    assert.equal(made.resource.metadata.name, 'payments-prod');
    assert.equal(made.resource.metadata.namespace, undefined);
    assert.deepEqual(made.resource.metadata.labels, { env: 'payments' });
    assert.deepEqual(made.resource.metadata.annotations, { owner: 'platform' });
    const post = k.calls.find(c => c.method === 'POST');
    assert.equal(post.path, `/kube/${CLUSTER}/api/v1/namespaces`);
    assert.equal(post.query.namespace, undefined, 'cluster-scoped Namespace ignores a namespace query');
    assert.equal(post.body.metadata.namespace, undefined, 'the request body must not gain metadata.namespace');
    const listed = await k.svc.list('prod-account', CLUSTER, 'namespaces');
    assert.ok(listed.items.some(n => n.metadata.name === 'payments-prod'));

    await rejection(k.svc.create('prod-account', CLUSTER, 'namespaces', '', input), 409, /already exists/);
    await rejection(k.svc.replace('prod-account', CLUSTER, 'namespaces', '', 'payments-prod', input), 405, /只读/);
    await rejection(k.svc.deleteResource('prod-account', CLUSTER, 'namespaces', '', 'payments-prod'), 405, /不支持在面板中删除/);
    await rejection(k.svc.create('prod-account', CLUSTER, 'nodes', '', { apiVersion: 'v1', kind: 'Node', metadata: { name: 'node-1' } }), 405, /不支持在面板中创建/);
  } finally { await k.close(); }
});

test('Namespace creation rejects malformed objects, unsupported fields and invalid label data before calling Kubernetes', async () => {
  const k = await startKube();
  try {
    const valid = { apiVersion: 'v1', kind: 'Namespace', metadata: { name: 'safe-ns' } };
    const cases = [
      [{ ...valid, apiVersion: 'v2' }, /apiVersion 必须为 v1/],
      [{ ...valid, kind: 'Service' }, /kind 必须为 Namespace/],
      [{ ...valid, metadata: { name: 'Bad_Name' } }, /DNS-1123 label/],
      [{ ...valid, metadata: { name: 'a'.repeat(64) } }, /DNS-1123 label/],
      [{ ...valid, metadata: { name: 'safe-ns', namespace: 'prod' } }, /metadata 不支持字段/],
      [{ ...valid, metadata: { name: 'safe-ns', uid: 'fixed' } }, /metadata 不支持字段/],
      [{ ...valid, status: { phase: 'Active' } }, /创建不支持字段/],
      [{ ...valid, metadata: { name: 'safe-ns', labels: ['env=prod'] } }, /标签必须是键值对象/],
      [{ ...valid, metadata: { name: 'safe-ns', labels: { env: 'bad value!' } } }, /label value/],
      [{ ...valid, metadata: { name: 'safe-ns', labels: { 'bad key': 'prod' } } }, /标签的 key/],
      [{ ...valid, metadata: { name: 'safe-ns', annotations: { owner: 123 } } }, /注解「owner」的值必须是字符串/],
    ];
    for (const [body, pattern] of cases) await rejection(k.svc.create('prod-account', CLUSTER, 'namespaces', '', body), 400, pattern);
    assert.equal(k.calls.filter(c => c.method === 'POST').length, 0, 'invalid Namespace requests never reach the cluster');
    await rejection(k.svc.create('ro-account', CLUSTER, 'namespaces', '', valid), 403, /读写权限/);
  } finally { await k.close(); }
});
