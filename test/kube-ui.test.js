import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const read = rel => readFileSync(new URL(rel, import.meta.url), 'utf8');
const tlsSrc = read('../web/views/lke-service-tls.js');
const pvcSrc = read('../web/views/lke-pvc-create.js');
const explorerSrc = read('../web/views/lke-explorer.js');
const cssSrc = read('../web/lke-console.css');

// The pure merge helpers live in one dependency-free block so they can be exercised without Vue.
const blockMatch = tlsSrc.match(/\/\* PURE_TLS_HELPERS_START \*\/([\s\S]*?)\/\* PURE_TLS_HELPERS_END \*\//);
assert.ok(blockMatch, 'pure TLS helper block must exist');
const h = new Function(blockMatch[1] + '\nreturn { TLS_ANNOTATION_DEFAULT_PROTOCOL, TLS_ANNOTATION_PORT_443, tlsSecretNameError, tlsTargetPortError, defaultTlsSecretName, defaultTlsTargetPort, findTcpPort, parseTlsSecretAnnotation, buildTlsAnnotations, buildServiceTlsUpdate };')();
const DEF = 'service.beta.kubernetes.io/linode-loadbalancer-default-protocol';
const P443 = 'service.beta.kubernetes.io/linode-loadbalancer-port-443';

test('TLS merge adds 443 while preserving port 80, nodePort/targetPort, labels, annotations, finalizers, RV and status', () => {
  const original = {
    apiVersion: 'v1', kind: 'Service',
    metadata: {
      name: 'web', namespace: 'default', uid: 'uid-web', resourceVersion: '42',
      labels: { app: 'web' }, annotations: { 'lumen.e2e/test': 'keep-me' },
      finalizers: ['service.kubernetes.io/load-balancer-cleanup'],
    },
    spec: {
      type: 'LoadBalancer', clusterIP: '10.96.0.10', selector: { app: 'web' }, sessionAffinity: 'None', externalTrafficPolicy: 'Cluster',
      ports: [{ name: 'http', protocol: 'TCP', port: 80, targetPort: 8080, nodePort: 31080 }],
    },
    status: { loadBalancer: { ingress: [{ ip: '172.104.88.31' }] } },
  };
  const snapshot = structuredClone(original);
  const result = h.buildServiceTlsUpdate(original, 'web-tls', 8080);
  assert.equal(result.addedPort, true);
  assert.equal(result.existing443, false);
  const updated = result.service;

  // Existing port kept byte-for-byte and 443 appended with the chosen backend targetPort.
  assert.deepEqual(updated.spec.ports, [
    { name: 'http', protocol: 'TCP', port: 80, targetPort: 8080, nodePort: 31080 },
    { name: 'https', protocol: 'TCP', port: 443, targetPort: 8080 },
  ]);
  assert.equal(updated.spec.clusterIP, '10.96.0.10');
  assert.deepEqual(updated.spec.selector, { app: 'web' });
  assert.equal(updated.spec.type, 'LoadBalancer');
  assert.equal(updated.spec.externalTrafficPolicy, 'Cluster');
  assert.deepEqual(updated.status, original.status);
  assert.equal(updated.metadata.uid, 'uid-web');
  assert.equal(updated.metadata.resourceVersion, '42');
  assert.deepEqual(updated.metadata.labels, { app: 'web' });
  assert.deepEqual(updated.metadata.finalizers, ['service.kubernetes.io/load-balancer-cleanup']);
  assert.equal(updated.metadata.annotations['lumen.e2e/test'], 'keep-me');
  assert.equal(updated.metadata.annotations[DEF], 'http');
  assert.equal(updated.metadata.annotations[P443], '{"protocol":"https","tls-secret-name":"web-tls"}');
  assert.deepEqual(JSON.parse(updated.metadata.annotations[P443]), { protocol: 'https', 'tls-secret-name': 'web-tls' });
  // Pure helper does not mutate its input.
  assert.deepEqual(original, snapshot);
});

test('TLS merge on a Service that already has 443 preserves the existing 443 port (targetPort/nodePort/name) and only updates annotations', () => {
  const original = {
    metadata: { name: 'edge', namespace: 'prod', resourceVersion: '7', annotations: { 'lumen.e2e/test': 'keep', [P443]: '{"protocol":"https","tls-secret-name":"old-secret"}' } },
    spec: { type: 'LoadBalancer', selector: { app: 'edge' }, ports: [
      { name: 'http', protocol: 'TCP', port: 80, targetPort: 80, nodePort: 30238 },
      { name: 'https', protocol: 'TCP', port: 443, targetPort: 8443, nodePort: 30264, appProtocol: 'https' },
    ] },
    status: { loadBalancer: { ingress: [{ ip: '172.237.88.186', hostname: 'lb.example' }] } },
  };
  const result = h.buildServiceTlsUpdate(original, 'edge-tls', 9999);
  assert.equal(result.addedPort, false);
  assert.equal(result.existing443, true);
  assert.deepEqual(result.service.spec.ports, original.spec.ports, 'existing 443 must not be replaced by targetPort 9999');
  assert.equal(result.service.spec.ports[1].targetPort, 8443);
  assert.equal(result.service.spec.ports[1].nodePort, 30264);
  assert.equal(result.service.spec.ports[0].nodePort, 30238);
  assert.equal(result.service.metadata.annotations[DEF], 'http');
  assert.deepEqual(JSON.parse(result.service.metadata.annotations[P443]), { protocol: 'https', 'tls-secret-name': 'edge-tls' });
  assert.equal(result.service.metadata.annotations['lumen.e2e/test'], 'keep');
  assert.deepEqual(result.service.status, original.status);
});

test('TLS merge avoids port-name clashes, picks a unique https-N name and handles UDP 443 separately', () => {
  const original = {
    metadata: { name: 'clash', namespace: 'default', annotations: {} },
    spec: { type: 'LoadBalancer', ports: [
      { name: 'https', protocol: 'TCP', port: 8443, targetPort: 8443 },
      { name: 'dns', protocol: 'UDP', port: 443, targetPort: 53 },
    ] },
  };
  const result = h.buildServiceTlsUpdate(original, 'clash-tls', 8080);
  assert.equal(result.addedPort, true);
  assert.equal(result.existing443, false, 'a UDP 443 port is not the HTTPS TCP listener');
  assert.deepEqual(result.service.spec.ports.map(p => p.name), ['https', 'dns', 'https-2']);
  assert.deepEqual(result.service.spec.ports[2], { name: 'https-2', protocol: 'TCP', port: 443, targetPort: 8080 });
  assert.deepEqual(result.service.spec.ports.slice(0, 2), original.spec.ports);
});

test('TLS merge names a previously unnamed single port when adding 443 (Kubernetes requires names on multi-port Services)', () => {
  const original = { metadata: { name: 'unnamed', namespace: 'default', annotations: {} }, spec: { type: 'LoadBalancer', ports: [{ protocol: 'TCP', port: 80, targetPort: 8080 }] } };
  const result = h.buildServiceTlsUpdate(original, 'unnamed-tls', 8080);
  assert.equal(result.addedPort, true);
  assert.deepEqual(result.service.spec.ports, [
    { name: 'port-80', protocol: 'TCP', port: 80, targetPort: 8080 },
    { name: 'https', protocol: 'TCP', port: 443, targetPort: 8080 },
  ]);
  assert.equal(original.spec.ports[0].name, undefined, 'input port objects are not mutated');
});

test('TLS helper defaults and validation: secret name, targetPort, annotation parsing', () => {
  assert.equal(h.defaultTlsSecretName('web'), 'web-tls');
  assert.equal(h.defaultTlsSecretName('').endsWith('-tls'), true);
  const long = h.defaultTlsSecretName('a'.repeat(253));
  assert.equal(long.length, 253);
  assert.ok(long.endsWith('-tls'));

  assert.equal(h.defaultTlsTargetPort({ spec: { ports: [{ port: 80, targetPort: 8080 }] } }), 8080);
  assert.equal(h.defaultTlsTargetPort({ spec: { ports: [{ port: 443, targetPort: 8443 }] } }), 8443);
  assert.equal(h.defaultTlsTargetPort({ spec: { ports: [] } }), 80);
  assert.equal(h.defaultTlsTargetPort({}), 80);

  assert.equal(h.tlsSecretNameError('web-tls'), '');
  assert.equal(h.tlsSecretNameError('web.tls'), '');
  assert.match(h.tlsSecretNameError(''), /请填写/);
  assert.match(h.tlsSecretNameError('Bad_Name'), /DNS-1123/);
  assert.match(h.tlsSecretNameError('a'.repeat(254)), /DNS-1123/);
  assert.match(h.tlsSecretNameError('bad name'), /DNS-1123/);

  assert.equal(h.tlsTargetPortError(8080), '');
  assert.equal(h.tlsTargetPortError('443'), '');
  assert.match(h.tlsTargetPortError(0), /1–65535/);
  assert.match(h.tlsTargetPortError(65536), /1–65535/);
  assert.match(h.tlsTargetPortError('abc'), /1–65535/);

  assert.equal(h.parseTlsSecretAnnotation({}), null);
  assert.equal(h.parseTlsSecretAnnotation({ [P443]: 'not-json' }), null);
  assert.equal(h.parseTlsSecretAnnotation({ [P443]: '[]' }), null);
  assert.deepEqual(h.parseTlsSecretAnnotation({ [P443]: '{"protocol":"https","tls-secret-name":"old"}' }), { protocol: 'https', 'tls-secret-name': 'old' });

  const svc = { spec: { ports: [{ name: 'http', protocol: 'TCP', port: 80 }, { name: 'dns', protocol: 'UDP', port: 443 }, { name: 'https', protocol: 'TCP', port: 443, targetPort: 8443 }] } };
  assert.equal(h.findTcpPort(svc, 443).name, 'https');
  assert.equal(h.findTcpPort(svc, 80).name, 'http');
  assert.equal(h.findTcpPort(svc, 1234), null);
  assert.deepEqual(h.buildTlsAnnotations({ a: '1' }, 's'), { a: '1', [DEF]: 'http', [P443]: '{"protocol":"https","tls-secret-name":"s"}' });
});

test('Service TLS UI: credentials → tls-secrets POST → fresh Service GET → existing-Service PUT; no DELETE and no key material', () => {
  assert.match(tlsSrc, /\/credentials\?type=tls&accountId=\$\{encodeURIComponent\(props\.accountId\)\}&usableFor=lb/);
  assert.match(tlsSrc, /\/tls-secrets\?namespace=\$\{encodeURIComponent\(ns\)\}/);
  assert.match(tlsSrc, /method: 'POST', body: \{ name: secretName, certificateId \}/);
  const submitIdx = tlsSrc.indexOf('async function submit()');
  assert.ok(submitIdx > 0);
  const submitSrc = tlsSrc.slice(submitIdx, tlsSrc.indexOf('onMounted(', submitIdx));
  const secretAt = submitSrc.indexOf('/tls-secrets?namespace=');
  const getAt = submitSrc.indexOf('await api(`${kbase}/services/');
  const putAt = submitSrc.indexOf("method: 'PUT'", getAt);
  assert.ok(secretAt >= 0 && getAt > secretAt, 'Secret write must come before reading the fresh Service');
  assert.ok(putAt > getAt, 'PUT must come after the fresh Service read');
  assert.match(submitSrc, /const fresh = r\.resource \|\| r/);
  assert.match(submitSrc, /buildServiceTlsUpdate\(fresh, secretName, Number\(form\.targetPort\)\)/);
  assert.match(submitSrc, /method: 'PUT', body/);
  assert.equal(submitSrc.includes("method: 'DELETE'"), false, 'TLS flow must never delete the Service');
  assert.equal(/privateKeyPem|chainPem|certificatePem|BEGIN (RSA )?PRIVATE KEY/.test(tlsSrc), false, 'browser component must never handle PEM/private key material');
  assert.match(tlsSrc, /aria-label="TLS Secret 名称"/);
  assert.match(tlsSrc, /aria-label="平台证书"/);
  assert.match(tlsSrc, /class="btn primary" :disabled="!canSubmit" @click="submit"/);
  // It must target only LoadBalancer rows and only handle writable accounts.
  assert.match(explorerSrc, /<button v-if="s\.spec\?\.type === 'LoadBalancer'" type="button" class="lk-textbtn tls-rowlink" :disabled="!writable" title="为现有 LoadBalancer Service 配置 TLS \/ 注入证书（不新建 NodeBalancer）" @click\.stop="openServiceTls\(s\)"><Icon name="lock" size="xs" \/>配置 TLS<\/button>/);
  assert.match(explorerSrc, /<button v-if="s\.spec\?\.type === 'LoadBalancer'" type="button" :disabled="!writable" @click="openServiceTls\(s\)"><Icon name="lock" size="xs" \/>配置 TLS/);
  assert.match(explorerSrc, /function openServiceTls\(s\) \{ menuKey\.value = ''; if \(!writable\.value \|\| s\?\.spec\?\.type !== 'LoadBalancer'\) return; tlsTarget\.value = s; \}/);
  assert.match(explorerSrc, /<LkeServiceTls v-if="tlsTarget" :account-id="cluster\.accountId" :cluster-id="cluster\.id" :service="tlsTarget" @close="closeServiceTls" @saved="onTlsSaved" \/>/);
  assert.match(explorerSrc, /async function onTlsSaved\(\) \{ tlsTarget\.value = null; listCache\.clear\(\); await loadCounts\(\); await loadData\(activeView\.value\); \}/);
});

test('PVC create UI: writable-gated entry, dynamic StorageClass list, explicit selection, POST /pvc and refresh on created', () => {
  assert.match(pvcSrc, /api\(kbase \+ '\/storageclasses'\)/);
  assert.match(pvcSrc, /<select v-model="form\.storageClassName"[^>]*aria-label="StorageClass"/);
  assert.match(pvcSrc, /form\.storageClassName = ''/);
  assert.match(pvcSrc, /请显式选择一个 StorageClass/);
  assert.match(pvcSrc, /请选择 StorageClass（必选）/);
  assert.match(pvcSrc, /aria-label="PVC 名称"/);
  assert.match(pvcSrc, /aria-label="命名空间"/);
  assert.match(pvcSrc, /aria-label="容量"/);
  assert.match(pvcSrc, /v-model="form\.accessModes"/);
  assert.match(pvcSrc, /api\(`\$\{kbase\}\/pvc\?namespace=\$\{encodeURIComponent\(ns\)\}`, \{ method: 'POST', body \}\)/);
  assert.match(pvcSrc, /emit\('created', made\)/);
  assert.equal(/storageClassName:\s*['"]default['"]/.test(pvcSrc), false, 'must not assume a default StorageClass');
  assert.equal(/storageClassName:\s*classes\.value\[0\]/.test(pvcSrc), false, 'must not auto-pick the first StorageClass');
  assert.match(explorerSrc, /import LkePvcCreate from '\.\/lke-pvc-create\.js'/);
  assert.match(explorerSrc, /<LkePvcCreate v-else-if="createMode === 'pvc'" :account-id="cluster\.accountId" :cluster-id="cluster\.id" :namespaces="namespaceNames" :initial-namespace="namespace" @close="createMode = null" @created="onCreated" \/>/);
  assert.match(explorerSrc, /<button v-if="activeView === 'pvc' && writable" type="button" class="btn primary" @click="createMode = 'pvc'"><Icon name="plus" size="s" \/>创建 PVC<\/button>/);
  assert.match(explorerSrc, /import LkeServiceTls from '\.\/lke-service-tls\.js'/);
  assert.match(explorerSrc, /LkeServiceTls, LkePvcCreate|LkePvcCreate, LkeServiceTls/);
  assert.match(explorerSrc, /openServiceTls, closeServiceTls, onTlsSaved/);
  assert.match(cssSrc, /\.lke-app \.lk-tls-modal/);
  assert.match(cssSrc, /\.lke-app \.pvc-modes/);
});

test('D-09: openDashboard only opens an absolute http(s) URL and never pre-opens about:blank', async () => {
  const { normalizeDashboardUrl } = await import('../web/lke-version.js');
  assert.equal(normalizeDashboardUrl(''), '');
  assert.equal(normalizeDashboardUrl(null), '');
  assert.equal(normalizeDashboardUrl('javascript:alert(1)'), '');
  assert.equal(normalizeDashboardUrl('/relative/dashboard'), '');
  assert.equal(normalizeDashboardUrl('https://dashboard.example.test/?token=abc'), 'https://dashboard.example.test/?token=abc');
  assert.match(explorerSrc, /import \{ normalizeDashboardUrl \} from '\.\.\/lke-version\.js'/);
  assert.match(explorerSrc, /const url = normalizeDashboardUrl\(r\?\.url\)/);
  assert.match(explorerSrc, /if \(!url\) \{ toast\.push\(\{ type: 'warn', title: 'Dashboard 地址不可用'/);
  assert.equal(explorerSrc.includes("window.open('about:blank'"), false);
  assert.equal(explorerSrc.includes('w.location.href = r.url'), false);
  assert.equal((explorerSrc.match(/window\.open\(/g) || []).length, 1, 'only the validated URL may be passed to window.open');
  assert.match(explorerSrc, /window\.open\(url, '_blank'\)/);
});

test('all changed browser/server modules parse with node --check', () => {
  const files = ['server/kube.js', 'test/mock-kube.js', 'web/views/lke-explorer.js', 'web/views/lke-pvc-create.js', 'web/views/lke-service-tls.js'];
  for (const rel of files) {
    const r = spawnSync(process.execPath, ['--check', fileURLToPath(new URL('../' + rel, import.meta.url))], { encoding: 'utf8' });
    assert.equal(r.status, 0, rel + ' syntax error: ' + r.stderr);
  }
});

test('LKE persisted detail loads immediately when the module is re-entered', () => {
  const lkeSrc = read('../web/views/lke.js');
  assert.match(
    lkeSrc,
    /watch\(\(\) => store\.details\.lke, v => \{ if \(v\) \{ detailError\.value = ''; detailTab\.value = 'overview'; loadDetail\(\); \} \}, \{ immediate: true \}\);/,
    '重进 LKE 模块时，已保存的集群选择必须立即触发详情加载',
  );
});

test('LKE UI omits developer API references while keeping product guidance and resource risks', () => {
  const lkeSrc = read('../web/views/lke.js');
  const createSrc = read('../web/views/lke-create.js');
  const serviceCreateSrc = read('../web/views/lke-service-create.js');
  const combined = lkeSrc + '\n' + createSrc + '\n' + explorerSrc + '\n' + serviceCreateSrc;

  for (const removed of [
    '节点池操作与 API', 'LKE POOL API', 'REQUEST PREVIEW', 'API BOUNDARY',
    'GET /lke/clusters', '/v4/lke/clusters', 'LKE 的 ACL 只保护控制平面 API 端点',
    'Deployment 操作对应什么', 'Service 类型与 Kubernetes 行为', 'Pending 不等于失败',
    'CPU / 内存 requests 不是实时使用率', '查看日志是只读操作', 'Secret 值不会下发浏览器',
    'class="bottom-hints"', 'class="side-foot"', 'class="dash-note"',
  ]) {
    assert.equal(combined.includes(removed), false, `不应再在 LKE 页面展示开发说明：${removed}`);
  }

  // The real, copyable cluster API server endpoint is product data and stays.
  assert.match(lkeSrc, /class="endpointbox"[\s\S]*?apiEndpoint/);
  // Keep concise product expectations and resource-risk guidance.
  assert.match(createSrc, /开启后无法关闭。若之后为已有集群开启，Linode 会逐台替换全部节点并清空节点本地存储/);
  assert.match(createSrc, /启用 ACL 是不可撤销的操作/);
  assert.match(lkeSrc, /节点本地存储（hostPath、local PV、emptyDir）会被清空/);
  assert.match(createSrc, /创建成功后可查看集群详情、下载 kubeconfig 或使用 LKE Explorer/);
  assert.match(createSrc, /控制平面与节点就绪通常需要 2–5 分钟/);
  assert.match(explorerSrc, /CPU \/ 内存为 requests 汇总，不是实时使用率/);
  assert.match(explorerSrc, /若回收策略为 Retain，PV 与底层 Linode 块存储仍可能保留并继续计费/);
  assert.match(serviceCreateSrc, /LoadBalancer 会由 Linode CCM 申请 NodeBalancer，可能产生独立费用/);
});
