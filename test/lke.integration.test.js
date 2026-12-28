import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'linode-lke-test-'));
const MOCK_PORT = 19271, PORT = 18271;
const base = `http://127.0.0.1:${PORT}`, mockBase = `http://127.0.0.1:${MOCK_PORT}`;
const children = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));

function start(file, env, ready) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [file], { cwd: root, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    children.push(child);
    let out = '', err = '';
    const timer = setTimeout(() => reject(new Error(`timeout starting ${file}: ${out} ${err}`)), 12000);
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => { out += chunk; if (out.includes(ready)) { clearTimeout(timer); resolve(child); } });
    child.stderr.on('data', chunk => { err += chunk; });
    child.on('exit', code => { if (!out.includes(ready)) { clearTimeout(timer); reject(new Error(`${file} exited ${code}: ${out} ${err}`)); } });
  });
}

test('LKE lifecycle and Explorer BFF against real-shaped mock APIs', async t => {
  const tokens = [
    { id: 'prod-account', name: '生产账号', email: 'prod@example.com', username: 'prod-admin', token: 'lke-test-token', scopes: null },
    { id: 'dev-account', name: '测试账号', email: 'dev@example.com', username: 'dev-admin', token: 'lke-test-dev-token', scopes: null },
    { id: 'ro-account', name: '只读账号', email: 'ro@example.com', username: 'ro-user', token: 'lke-test-rolin', scopes: null },
  ];
  const dataFile = path.join(dir, 'tokens.json'); fs.writeFileSync(dataFile, JSON.stringify(tokens));
  await start('test/mock-api.js', { MOCK_PORT: String(MOCK_PORT), MOCK_LKE_MS: '50', MOCK_CREATE_MS: '30', MOCK_BOOT_MS: '60' }, `mock linode api on ${MOCK_PORT}`);
  await start('server/index.js', {
    PORT: String(PORT), HOST: '127.0.0.1', LINODE_API_URL: mockBase, DATA_FILE: dataFile, AUTH_FILE: path.join(dir, 'auth.json'),
    PANEL_USER: 'lkeadmin', PANEL_PASSWORD: 'LkePass#2026', BOOT_POLL_MS: '20', BOOT_TIMEOUT_MS: '8000',
  }, 'Linode Panel:');
  t.after(() => { for (const c of children) c.kill(); try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });

  const login = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'lkeadmin', password: 'LkePass#2026' }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const request = async (method, p, body, expect = 200) => {
    const r = await fetch(base + '/api' + p, { method, headers: { cookie, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const data = await r.json().catch(() => ({}));
    assert.equal(r.status, expect, `${method} ${p}: ${JSON.stringify(data)}`);
    return data;
  };
  const get = p => request('GET', p);
  const vendorYaml = await fetch(base + '/vendor/yaml/browser/index.js', { headers: { cookie } });
  assert.equal(vendorYaml.status, 200, 'the pinned YAML browser module must be served locally');
  assert.match(vendorYaml.headers.get('content-type') || '', /javascript/);
  assert.ok((await vendorYaml.text()).includes('./dist/index.js'), 'served module is the complete YAML browser entry');
  assert.equal((await fetch(base + '/vendor/yaml/browser/index.js')).status, 401, 'vendored modules stay behind login');

  // ----- options and preflight -----
  const opt = await get('/lke-options?accountId=prod-account');
  assert.equal(opt.canWrite, true);
  assert.ok(opt.versions.includes('1.37'));
  assert.ok(opt.regions.some(r => r.id === 'ap-northeast'));
  assert.ok(opt.nodeTypes.some(t => t.id === 'g6-standard-4' && t.vcpus === 4 && t.memory === 8192));
  assert.ok(opt.lkeTypes.find(t => t.id === 'lke-ha').price.monthly === 60);
  const roOpt = await get('/lke-options?accountId=ro-account');
  assert.equal(roOpt.canWrite, false);
  await request('POST', '/lke-clusters', { accountId: 'ro-account', label: 'forbidden', region: 'ap-northeast', k8s_version: '1.37', node_pools: [] }, 403);
  const badPre = await request('POST', '/lke-clusters/preflight', { accountId: 'prod-account', label: '', region: 'ap-northeast', k8s_version: '9.99', node_pools: [] });
  assert.equal(badPre.ok, false); assert.ok(badPre.errors.length >= 3);

  const name = 'lke-test-' + Date.now().toString(36);
  const createBody = {
    accountId: 'prod-account', label: name, region: 'ap-northeast', k8s_version: '1.37', tags: ['env:test', 'team:platform'],
    control_plane: { high_availability: true, acl: { enabled: true, addresses: { ipv4: ['203.0.113.0/24'], ipv6: ['2001:db8:4:2::/64'] } } },
    node_pools: [{ type: 'g6-standard-2', count: 2, autoscaler: { enabled: true, min: 1, max: 4 }, labels: { workload: 'general' }, taints: [] }],
  };
  const pre = await request('POST', '/lke-clusters/preflight', createBody);
  assert.equal(pre.ok, true); assert.ok(pre.estimate.nodeMonthly > 0); assert.equal(pre.estimate.haMonthly, 60);
  const badPool = await request('POST', '/lke-clusters/preflight', { ...createBody, label: 'another-name', node_pools: [{ type: 'g6-standard-2', count: 2, autoscaler: { enabled: true, min: 3, max: 1 }, labels: { 'bad key': 'x' } }] });
  assert.equal(badPool.ok, false); assert.ok(badPool.errors.some(e => e.includes('自动伸缩'))); assert.ok(badPool.errors.some(e => e.includes('命名规则')));
  await request('POST', '/lke-clusters', { ...createBody, label: 'prod-k8s' }, 409);
  const created = await request('POST', '/lke-clusters', createBody, 201);
  const cid = created.cluster.id;
  assert.equal(created.cluster.label, name); assert.equal(created.cluster.accountId, 'prod-account');
  assert.ok(created.cluster.control_plane.high_availability);
  await sleep(180);
  let detail = await get(`/accounts/prod-account/lke/${cid}`);
  assert.equal(detail.status, 'ready');
  assert.equal(detail.pools.length, 1); assert.equal(detail.pools[0].count, 2); assert.equal(detail.pools[0].labels.workload, 'general');
  assert.equal(detail.pools[0].autoscaler.max, 4);
  assert.equal(detail.control_plane.acl.enabled, true);
  assert.deepEqual(detail.control_plane.acl.addresses.ipv4, ['203.0.113.0/24']);
  assert.equal(detail.pools[0].k8sVersion, '1.37');
  assert.equal(detail.nodes, 2); assert.equal(detail.ready, 2);

  // ----- cluster update / upgrade / node pool lifecycle -----
  await request('PUT', `/accounts/prod-account/lke/${cid}`, { k8s_version: '1.36' }, 400); // downgrade
  await request('PUT', `/accounts/prod-account/lke/${cid}`, { control_plane: { high_availability: false } }, 400); // HA cannot be disabled
  const renamed = await request('PUT', `/accounts/prod-account/lke/${cid}`, { label: name + '-renamed', tags: ['env:test'] });
  assert.equal(renamed.cluster.label, name + '-renamed'); assert.deepEqual(renamed.cluster.tags, ['env:test']);
  detail = await get(`/accounts/prod-account/lke/${cid}`);
  const pid = detail.pools[0].id;
  // autoscaler + count + labels overwrite
  const up = await request('PUT', `/accounts/prod-account/lke/${cid}/pools/${pid}`, { count: 3, autoscaler: { enabled: true, min: 1, max: 5 }, labels: { workload: 'batch' }, taints: [{ key: 'dedicated', value: 'batch', effect: 'NoSchedule' }] });
  assert.equal(up.pool.count, 3); assert.equal(up.pool.autoscaler.max, 5);
  assert.equal(up.pool.labels.workload, 'batch'); assert.equal(up.pool.taints[0].effect, 'NoSchedule');
  await request('PUT', `/accounts/prod-account/lke/${cid}/pools/${pid}`, { count: 6, autoscaler: { enabled: true, min: 2, max: 5 } }, 400); // count outside auto range
  await request('PUT', `/accounts/prod-account/lke/${cid}/pools/${pid}`, { count: 3, autoscaler: { enabled: false }, taints: [] });
  await request('PUT', `/accounts/prod-account/lke/${cid}/pools/${pid}`, { type: 'g6-standard-4' }, 400); // type immutable
  const added = await request('POST', `/accounts/prod-account/lke/${cid}/pools`, { type: 'g6-standard-1', count: 1, labels: { workload: 'small' }, taints: [] }, 201);
  assert.ok(added.pool.id);
  await sleep(160);
  detail = await get(`/accounts/prod-account/lke/${cid}`);
  assert.equal(detail.pools.length, 2); assert.equal(detail.nodes, 4);
  await request('DELETE', `/accounts/prod-account/lke/${cid}/pools/${added.pool.id}`);
  await request('DELETE', `/accounts/prod-account/lke/${cid}/pools/${pid}`, undefined, 409); // last pool guard
  await request('POST', `/accounts/prod-account/lke/${cid}/pools/${pid}/recycle`, {});
  await sleep(130);
  detail = await get(`/accounts/prod-account/lke/${cid}`);
  assert.equal(detail.pools[0].k8sVersion, '1.37');
  // ACL update and validation
  await request('PUT', `/accounts/prod-account/lke/${cid}/control_plane_acl`, { enabled: true, addresses: { ipv4: ['not-an-ip'], ipv6: [] } }, 400);
  const acl = await request('PUT', `/accounts/prod-account/lke/${cid}/control_plane_acl`, { enabled: false, addresses: { ipv4: ['203.0.113.7/32'], ipv6: [] } });
  assert.equal(acl.acl.enabled, false); assert.deepEqual(acl.acl.addresses.ipv4, ['203.0.113.7/32']);
  await request('POST', `/accounts/prod-account/lke/${cid}/kubeconfig/regenerate`, {});
  const kcfg = await get(`/accounts/prod-account/lke/${cid}/kubeconfig`);
  assert.ok(kcfg.kubeconfig); assert.ok(Buffer.from(kcfg.kubeconfig, 'base64').toString().includes('apiVersion: v1'));

  // upgrade staging (1.36 -> 1.37), pools then need recycling
  await request('PUT', '/accounts/dev-account/lke/298811', { k8s_version: '1.38' }, 400);
  const upgraded = await request('PUT', '/accounts/dev-account/lke/298811', { k8s_version: '1.37' });
  assert.equal(upgraded.cluster.k8s_version, '1.37');
  let staging = await get('/accounts/dev-account/lke/298811');
  assert.equal(staging.pools[0].k8sVersion, '1.36');
  await request('POST', `/accounts/dev-account/lke/298811/pools/${staging.pools[0].id}/recycle`, {});
  await sleep(160);
  staging = await get('/accounts/dev-account/lke/298811');
  assert.equal(staging.pools[0].k8sVersion, '1.37');
  // HA can be enabled once on a standard cluster, and then cannot be disabled
  const ha = await request('PUT', '/accounts/dev-account/lke/298811', { control_plane: { high_availability: true } });
  assert.equal(ha.cluster.control_plane.high_availability, true);
  await request('PUT', '/accounts/dev-account/lke/298811', { control_plane: { high_availability: false } }, 400);

  // create new staging pool then delete cluster
  await request('POST', `/accounts/prod-account/lke/${cid}/pools`, { type: 'g6-standard-1', count: 1 }, 201);
  await request('DELETE', `/accounts/prod-account/lke/${cid}`);
  const listAfter = await get('/lke');
  assert.equal(listAfter.items.some(c => c.id === cid), false);

  // ----- Explorer BFF -----
  const ns = await get('/kube/prod-account/312451/namespaces');
  assert.deepEqual(ns.items.map(n => n.metadata.name).sort(), ['data', 'default', 'kube-system', 'prod', 'staging']);
  // Namespace creation is available through the BFF, but only creation is exposed.
  const nsBody = { apiVersion: 'v1', kind: 'Namespace', metadata: { name: 'smoke-ns', labels: { env: 'test' } } };
  const madeNs = await request('POST', '/kube/prod-account/312451/namespaces', nsBody, 201);
  assert.equal(madeNs.resource.metadata.name, 'smoke-ns');
  assert.equal(madeNs.resource.metadata.namespace, undefined);
  assert.equal(madeNs.resource.metadata.labels.env, 'test');
  assert.ok((await get('/kube/prod-account/312451/namespaces')).items.some(n => n.metadata.name === 'smoke-ns'));
  await request('POST', '/kube/prod-account/312451/namespaces', nsBody, 409);
  await request('POST', '/kube/prod-account/312451/namespaces', { ...nsBody, metadata: { name: 'Bad_Name' } }, 400);
  await request('POST', '/kube/prod-account/312451/namespaces', { ...nsBody, metadata: { name: 'another-ns', namespace: 'prod' } }, 400);
  await request('PUT', '/kube/prod-account/312451/namespaces/smoke-ns', nsBody, 405);
  await request('DELETE', '/kube/prod-account/312451/namespaces/smoke-ns', undefined, 405);
  await request('POST', '/kube/prod-account/312451/nodes', { apiVersion: 'v1', kind: 'Node', metadata: { name: 'not-allowed' } }, 405);
  await request('POST', '/kube/ro-account/312451/namespaces', { ...nsBody, metadata: { name: 'ro-ns' } }, 403);
  const deps = await get('/kube/prod-account/312451/deployments');
  assert.equal(deps.items.length, 6);
  assert.ok(deps.items.some(d => d.metadata.name === 'api-gateway' && d.spec.template.spec.containers[0].image === 'ghcr.io/acme/api:v2.4.1'));
  const pods = await get('/kube/prod-account/312451/pods');
  assert.equal(pods.items.length, 15);
  assert.equal(pods.items.filter(p => p.status.phase === 'Pending').length, 2);
  const pod = pods.items.find(p => p.metadata.name === 'api-gateway-7d9f9b5c8f-2xqk7');
  const logs = await get(`/kube/prod-account/312451/pods/prod/${pod.metadata.name}/logs?container=api-gateway&tailLines=10`);
  assert.ok(logs.logs.includes('server listening')); assert.equal(logs.logs.trimEnd().split('\n').length, 10);
  const nodes = await get('/kube/prod-account/312451/nodes');
  assert.equal(nodes.items.length, 7);
  assert.equal(nodes.items.filter(n => n.status.conditions.some(c => c.type === 'Ready' && c.status === 'True')).length, 6);
  const services = await get('/kube/prod-account/312451/services');
  assert.equal(services.items.length, 6);
  assert.equal(services.items.find(s => s.metadata.name === 'api-gateway-lb').status.loadBalancer.ingress[0].ip, '172.104.88.31');
  const claims = await get('/kube/prod-account/312451/pvc');
  assert.equal(claims.items.length, 3);
  assert.equal(claims.items.filter(c => c.status.phase === 'Bound').length, 2);
  const secrets = await get('/kube/prod-account/312451/secrets');
  assert.ok(secrets.items.length >= 2);
  for (const s of secrets.items) { assert.equal(s.data, undefined); assert.equal(s.stringData, undefined); assert.ok(Array.isArray(s.dataKeys)); }
  assert.equal(JSON.stringify(secrets).includes('ZHVtbXk'), false);
  await request('GET', '/kube/ro-account/312451/deployments', undefined, 403);
  await request('DELETE', '/kube/ro-account/312451/deployments/prod/api-gateway', undefined, 403);

  // deployment create/scale/restart/pause/edit/delete
  const dep = {
    apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: 'smoke-dep', namespace: 'default' },
    spec: { replicas: 2, selector: { matchLabels: { app: 'smoke-dep' } }, template: { metadata: { labels: { app: 'smoke-dep' } }, spec: { containers: [{ name: 'web', image: 'nginx:1.27', ports: [{ containerPort: 80 }] }] } } },
  };
  const badDep = structuredClone(dep); badDep.metadata.name = 'bad-dep'; badDep.spec.selector.matchLabels.app = 'does-not-match';
  await request('POST', '/kube/prod-account/312451/deployments?namespace=default', badDep, 400);
  const madeDep = await request('POST', '/kube/prod-account/312451/deployments?namespace=default', dep, 201);
  assert.equal(madeDep.resource.metadata.name, 'smoke-dep');
  // The YAML upload path submits a parsed object to this same endpoint. Advanced fields from
  // the uploaded manifest must survive the BFF and be visible after a fresh read.
  const importedDep = structuredClone(dep);
  importedDep.metadata.name = 'smoke-import-dep';
  importedDep.spec.strategy = { type: 'RollingUpdate', rollingUpdate: { maxSurge: 1, maxUnavailable: 0 } };
  importedDep.spec.template.spec.tolerations = [{ key: 'workload', operator: 'Equal', value: 'payments', effect: 'NoSchedule' }];
  importedDep.spec.template.spec.volumes = [{ name: 'cache', emptyDir: {} }];
  Object.assign(importedDep.spec.template.spec.containers[0], {
    command: ['/bin/sh', '-c', 'exec app'],
    envFrom: [{ configMapRef: { name: 'payments-config' } }],
    readinessProbe: { httpGet: { path: '/healthz', port: 80 } },
    volumeMounts: [{ name: 'cache', mountPath: '/var/cache/app' }],
  });
  const importMade = await request('POST', '/kube/prod-account/312451/deployments?namespace=default', importedDep, 201);
  assert.equal(importMade.resource.metadata.name, 'smoke-import-dep');
  const importRead = (await get('/kube/prod-account/312451/deployments/default/smoke-import-dep')).resource;
  assert.deepEqual(importRead.spec.strategy.rollingUpdate, { maxSurge: 1, maxUnavailable: 0 });
  assert.deepEqual(importRead.spec.template.spec.containers[0].command, ['/bin/sh', '-c', 'exec app']);
  assert.deepEqual(importRead.spec.template.spec.containers[0].envFrom, [{ configMapRef: { name: 'payments-config' } }]);
  assert.deepEqual(importRead.spec.template.spec.containers[0].readinessProbe, { httpGet: { path: '/healthz', port: 80 } });
  assert.deepEqual(importRead.spec.template.spec.tolerations, [{ key: 'workload', operator: 'Equal', value: 'payments', effect: 'NoSchedule' }]);
  assert.deepEqual(importRead.spec.template.spec.volumes, [{ name: 'cache', emptyDir: {} }]);
  const wrongNamespace = structuredClone(dep); wrongNamespace.metadata.name = 'wrong-target';
  await request('POST', '/kube/prod-account/312451/deployments?namespace=prod', wrongNamespace, 400);
  const wrongKind = structuredClone(dep); wrongKind.metadata.name = 'wrong-kind'; wrongKind.kind = 'Service';
  await request('POST', '/kube/prod-account/312451/deployments?namespace=default', wrongKind, 400);
  const missingTarget = structuredClone(dep); delete missingTarget.metadata.namespace; missingTarget.metadata.name = 'missing-target';
  await request('POST', '/kube/prod-account/312451/deployments?namespace=missing-ns', missingTarget, 400);
  await request('POST', '/kube/prod-account/312451/deployments/default/smoke-dep/scale', { replicas: 5 });
  let smoke = await get('/kube/prod-account/312451/deployments/default/smoke-dep');
  assert.equal(smoke.resource.spec.replicas, 5);
  await request('POST', '/kube/prod-account/312451/deployments/default/smoke-dep/restart', {});
  smoke = await get('/kube/prod-account/312451/deployments/default/smoke-dep');
  assert.ok(smoke.resource.spec.template.metadata.annotations['kubectl.kubernetes.io/restartedAt']);
  await request('POST', '/kube/prod-account/312451/deployments/default/smoke-dep/pause', { paused: true });
  smoke = await get('/kube/prod-account/312451/deployments/default/smoke-dep');
  assert.equal(smoke.resource.spec.paused, true);
  await request('POST', '/kube/prod-account/312451/deployments/default/smoke-dep/pause', { paused: false });
  smoke = await get('/kube/prod-account/312451/deployments/default/smoke-dep');
  assert.equal(smoke.resource.spec.paused, false);
  const next = structuredClone(smoke.resource); delete next.status; next.spec.replicas = 4;
  await request('PUT', '/kube/prod-account/312451/deployments/default/smoke-dep', next);
  smoke = await get('/kube/prod-account/312451/deployments/default/smoke-dep');
  assert.equal(smoke.resource.spec.replicas, 4);
  await request('POST', '/kube/prod-account/312451/deployments?namespace=default', { ...dep, metadata: { name: 'Bad_Name' } }, 400);
  await request('DELETE', '/kube/prod-account/312451/deployments/default/smoke-dep');
  await request('DELETE', '/kube/prod-account/312451/deployments/default/smoke-import-dep');
  await request('GET', '/kube/prod-account/312451/deployments/default/smoke-dep', undefined, 404);

  // service create/delete, pod delete
  const svc = {
    apiVersion: 'v1', kind: 'Service', metadata: { name: 'smoke-lb', namespace: 'default' },
    spec: { type: 'LoadBalancer', selector: { app: 'smoke-dep' }, ports: [{ name: 'http', port: 80, targetPort: 8080, protocol: 'TCP' }] },
  };
  const madeSvc = await request('POST', '/kube/prod-account/312451/services?namespace=default', svc, 201);
  assert.equal(madeSvc.resource.spec.type, 'LoadBalancer');
  const svcList = await get('/kube/prod-account/312451/services');
  assert.ok(svcList.items.some(s => s.metadata.name === 'smoke-lb' && s.status.loadBalancer.ingress?.[0]?.ip));
  const badSvc = structuredClone(svc); badSvc.metadata.name = 'bad-svc'; badSvc.spec.ports[0].port = 70000;
  await request('POST', '/kube/prod-account/312451/services?namespace=default', badSvc, 400);
  await request('DELETE', '/kube/prod-account/312451/services/default/smoke-lb');
  await request('GET', '/kube/prod-account/312451/services/default/smoke-lb', undefined, 404);
  await request('DELETE', '/kube/prod-account/312451/pods/prod/api-gateway-7d9f9b5c8f-2xqk7');
  await request('GET', '/kube/prod-account/312451/pods/prod/api-gateway-7d9f9b5c8f-2xqk7', undefined, 404);
  // general resources and sanitisation
  const sts = await get('/kube/prod-account/312451/statefulsets');
  assert.equal(sts.items.length, 2);
  const pv = await get('/kube/prod-account/312451/pv');
  assert.equal(pv.items.length, 2);
  const sc = await get('/kube/prod-account/312451/storageclasses');
  assert.equal(sc.items[0].provisioner, 'linodebs.csi.linode.com');
  const events = await get('/kube/prod-account/312451/events');
  assert.ok(events.items.some(e => e.reason === 'FailedScheduling'));
  await request('PUT', '/kube/prod-account/312451/nodes/lke312451-501-4df617', { metadata: { name: 'lke312451-501-4df617' } }, 405);

  // D-05/D-06: PVC creation through the BFF and deletion (previously 405) reach Kubernetes.
  const smokePvc = {
    apiVersion: 'v1', kind: 'PersistentVolumeClaim', metadata: { name: 'smoke-pvc', namespace: 'default' },
    spec: { accessModes: ['ReadWriteOnce'], storageClassName: 'linode-block-storage-retain', resources: { requests: { storage: '5Gi' } } },
  };
  const madePvc = await request('POST', '/kube/prod-account/312451/pvc?namespace=default', smokePvc, 201);
  assert.equal(madePvc.resource.metadata.name, 'smoke-pvc');
  assert.equal(madePvc.resource.spec.storageClassName, 'linode-block-storage-retain');
  const pvcAfterCreate = await get('/kube/prod-account/312451/pvc');
  assert.ok(pvcAfterCreate.items.some(x => x.metadata.name === 'smoke-pvc'));
  await request('DELETE', '/kube/prod-account/312451/pvc/default/smoke-pvc');
  await request('GET', '/kube/prod-account/312451/pvc/default/smoke-pvc', undefined, 404);
  const pvcAfterDelete = await get('/kube/prod-account/312451/pvc');
  assert.equal(pvcAfterDelete.items.some(x => x.metadata.name === 'smoke-pvc'), false);

  // A malformed TLS Secret request fails cleanly at the credential boundary and
  // never writes a Secret or leaks key material.
  const badTls = await fetch(base + '/api/kube/prod-account/312451/tls-secrets?namespace=default', {
    method: 'POST', headers: { cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'bad-tls', certificateId: 'does-not-exist' }),
  });
  assert.equal(badTls.status, 400);
  const badTlsJson = await badTls.json();
  assert.match(badTlsJson.error, /证书/);
  const secretsAfter = await get('/kube/prod-account/312451/secrets');
  assert.equal(secretsAfter.items.some(s => s.metadata.name === 'bad-tls'), false);
  assert.equal(JSON.stringify(secretsAfter).includes('PRIVATE KEY'), false);
});
