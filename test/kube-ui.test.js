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
const deploymentCreateSrc = read('../web/views/lke-deployment-create.js');
const serviceCreateSrc = read('../web/views/lke-service-create.js');
const namespaceCreateSrc = read('../web/views/lke-namespace-create.js');
const confirmSrc = read('../web/views/lke-confirm.js');
const yamlImportSrc = read('../web/views/lke-yaml-import.js');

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
  // TLS is a row action (not squeezed into the type column) and only handles writable accounts.
  assert.match(explorerSrc, /<button v-if="s\.spec\?\.type === 'LoadBalancer'" type="button" :disabled="!writable" @click="openServiceTls\(s\)"><Icon name="lock" size="xs" \/>配置 TLS/);
  assert.equal(explorerSrc.includes('class="lk-textbtn tls-rowlink"'), false);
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
  const files = ['server/kube.js', 'test/mock-kube.js', 'web/views/lke-explorer.js', 'web/views/lke-explorer-format.js', 'web/views/lke-pvc-create.js', 'web/views/lke-service-create.js', 'web/views/lke-service-tls.js', 'web/views/lke-deployment-create.js', 'web/views/lke-namespace-create.js', 'web/views/lke-confirm.js', 'web/views/lke-yaml-import.js'];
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
  assert.match(createSrc, /kubeconfig 包含集群管理员凭据，下载需要/);
  assert.match(createSrc, /异步创建 · 约 2–5 分钟/);
  assert.match(explorerSrc, /CPU \/ 内存为 requests 汇总，不是实时使用率/);
  assert.match(explorerSrc, /若回收策略为 Retain，PV 与底层 Linode 块存储仍可能保留并继续计费/);
  assert.match(serviceCreateSrc, /LoadBalancer 会由 Linode CCM 申请 NodeBalancer，可能产生独立费用/);
});

test('shared create cards scroll internally and keep their action areas fixed', () => {
  assert.match(cssSrc, /\.lke-app \.dep-form-card \{[^}]*overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain; scrollbar-gutter: stable; scrollbar-width: thin;/);
  assert.match(cssSrc, /\.lke-app \.dep-yaml-card \.codebox \{[^}]*overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin;/);
  assert.match(cssSrc, /\.lke-app \.dep-yaml-card \.codebox\.yaml-edit \{[^}]*overflow: hidden;/);
  assert.match(cssSrc, /\.lke-app \.dep-yaml-editor \{[^}]*overflow: auto; overscroll-behavior: contain; scrollbar-width: thin;/);
  const serviceSrc = read('../web/views/lke-service-create.js');
  for (const src of [deploymentCreateSrc, serviceSrc, pvcSrc]) {
    assert.match(src, /class="card dep-form-card/);
    assert.match(src, /class="card dep-yaml-card"/);
    assert.match(src, /class="codebox"/);
  }
});

test('Namespace creation UI is writable-gated, validates DNS labels and posts only to the cluster-scoped collection', () => {
  assert.match(explorerSrc, /import LkeNamespaceCreate from '\.\/lke-namespace-create\.js'/);
  assert.match(explorerSrc, /<button v-if="activeView === 'namespaces' && writable"[^>]*@click="createMode = 'namespace'"><Icon name="plus" size="s" \/>创建 Namespace<\/button>/);
  assert.match(explorerSrc, /<LkeNamespaceCreate v-if="createMode === 'namespace'" :account-id="cluster\.accountId" :cluster-id="cluster\.id" @close="createMode = null" @created="onNamespaceCreated" \/>/);
  assert.match(explorerSrc, /async function onNamespaceCreated\(made\)[\s\S]*?await loadNamespaces\(true\)[\s\S]*?namespace\.value = name/);
  assert.match(explorerSrc, /const READONLY_KINDS = new Set\(\['namespaces'/, 'namespaces must remain read-only for edit/delete');
  assert.match(namespaceCreateSrc, /const DNS_LABEL = \/\^\[a-z0-9\]\(\[-a-z0-9\]\*\[a-z0-9\]\)\?\$\//);
  assert.match(namespaceCreateSrc, /name\.length > 63 \|\| !DNS_LABEL\.test\(name\)/);
  assert.match(namespaceCreateSrc, /api\(`\/kube\/\$\{encodeURIComponent\(props\.accountId\)\}\/\$\{encodeURIComponent\(props\.clusterId\)\}\/namespaces`, \{ method: 'POST', body: payload \}\)/);
  assert.equal(namespaceCreateSrc.includes('/namespaces?namespace='), false, 'Namespace creation must not carry a namespaced route or query');
  assert.equal(namespaceCreateSrc.includes('本版本只开放创建'), false);
  assert.match(namespaceCreateSrc, /创建后名称不可修改/);
  assert.match(cssSrc, /\.lke-app \.lk-ns-modal/);
  assert.match(cssSrc, /\.lke-app \.dep-yaml-editor/);
});

test('Deployment YAML upload uses mode tabs, file/drop handling, an editable manifest and the complete parser', () => {
  assert.match(deploymentCreateSrc, /import LkeConfirm from '\.\/lke-confirm\.js'/);
  assert.match(deploymentCreateSrc, /import \{ decodeYamlBytes, yamlFileProblem, inspectDeploymentYaml \} from '\.\/lke-yaml-import\.js'/);
  assert.match(yamlImportSrc, /import \{ LineCounter, parseAllDocuments \} from '\.\.\/vendor\/yaml\/browser\/index\.js'/);
  assert.match(yamlImportSrc, /parseAllDocuments\(source, \{ lineCounter, prettyErrors: true, strict: true, uniqueKeys: true, maxAliasCount: MAX_YAML_ALIASES \}\)/);
  assert.match(yamlImportSrc, /一次只能导入一个 Deployment 文档/);
  assert.match(yamlImportSrc, /不支持 List/);
  assert.match(yamlImportSrc, /metadata\.namespace/);
  assert.match(deploymentCreateSrc, /role="tablist" aria-label="Deployment 创建方式"/);
  assert.match(deploymentCreateSrc, /<button[^>]*@click="chooseMode\('form'\)">表单创建<\/button>/);
  assert.match(deploymentCreateSrc, /<button[^>]*@click="chooseMode\('yaml'\)">上传 YAML<\/button>/);
  assert.match(deploymentCreateSrc, /<input ref="fileInput" class="dep-yaml-input" type="file" accept="\.yaml,\.yml,application\/yaml,text\/yaml"/);
  assert.match(deploymentCreateSrc, /@drop\.prevent="onYamlDrop"/);
  assert.match(deploymentCreateSrc, /async function loadYamlFile\(file\)[\s\S]*?await file\.arrayBuffer\(\)[\s\S]*?decodeYamlBytes\(buffer\)/);
  assert.match(deploymentCreateSrc, /function onYamlPick\(event\) \{[\s\S]*?event\.target\.value = '';[\s\S]*?loadYamlFile\(file\)/);
  assert.match(deploymentCreateSrc, /function resetYamlDraft\(\) \{[\s\S]*?yamlText\.value = ''; yamlOriginal\.value = ''; yamlFileName\.value = '';/);
  assert.match(deploymentCreateSrc, /class="dep-yaml-editor"[^>]*aria-label="Deployment YAML 编辑器"[^>]*placeholder=/);
  assert.match(deploymentCreateSrc, /<textarea v-model="yamlText"/);
  assert.match(deploymentCreateSrc, /v-else class="card dep-form-card dep-import-card"/);
  assert.match(deploymentCreateSrc, /v-else class="card dep-yaml-card dep-yml-edit-card"/);
  assert.match(deploymentCreateSrc, /<LkeConfirm :show="!!pendingMode" :show-eyebrow="false" title="切换创建方式？"/);
  assert.match(deploymentCreateSrc, /api\(`\/kube\/\$\{encodeURIComponent\(props\.accountId\)\}\/\$\{encodeURIComponent\(props\.clusterId\)\}\/deployments\?namespace=\$\{encodeURIComponent\(ns\)\}`, \{ method: 'POST', body \}\)/);
  assert.match(deploymentCreateSrc, /const check = yamlCheck\.value;[\s\S]*?const body = check\.manifest;[\s\S]*?const ns = check\.summary\.namespace;/);
  assert.match(cssSrc, /\.lke-app \.dep-modebar/);
  assert.match(cssSrc, /\.lke-app \.dep-yaml-drop/);
  assert.match(cssSrc, /\.lke-app \.dep-import-summary/);
  assert.match(cssSrc, /\.lke-app \.dep-yml-edit-card/);
});

test('LKE Explorer: concise list chrome, one refresh, view-specific summaries and truthful search', () => {
  const metaBlock = explorerSrc.match(/const VIEW_META = \{[\s\S]*?\n\};/)[0];
  assert.equal(/desc:/.test(metaBlock), false, 'view descriptions should not be part of VIEW_META');
  assert.equal((explorerSrc.match(/>刷新<\/button>/g) || []).length, 1, 'only the context-bar refresh remains');
  assert.match(explorerSrc, /<div class="side-glabel"><span>\{\{ g\.label \}\}<\/span><\/div>/);

  for (const removed of [
    '<p>{{ meta.desc }}</p>', '<span class="mark">', '<section class="mini-stats"',
    '已通过服务端 kubeconfig 连接集群', '按副本就绪度与 conditions', '仅显示异常资源',
    '搜索名称、命名空间、值…', '{{ meta.item?.label || activeView }} <b>{{ visibleGeneric.length }}</b>',
  ]) assert.equal(explorerSrc.includes(removed), false, `不应再渲染：${removed}`);

  assert.match(explorerSrc, /const viewSummary = computed\(\(\) => \{/);
  assert.match(explorerSrc, /副本就绪.*个更新中.*个已暂停/);
  assert.match(explorerSrc, /个有 Endpoint/);
  assert.match(explorerSrc, /绑定容量/);
  assert.match(explorerSrc, /CPU 请求 \$\{fmtCpuPair/);
  assert.match(explorerSrc, /v-if="localSearch \|\| depFilter !== 'all'"/);
  assert.match(explorerSrc, /v-if="localSearch \|\| svcFilter !== 'all'"/);
  assert.match(explorerSrc, /v-if="localSearch \|\| pvcFilter !== 'all'"/);
  assert.match(explorerSrc, /v-if="localSearch \|\| nodeFilter !== 'all'"/);
  assert.match(explorerSrc, /v-if="localSearch \|\| podFilter !== 'all'"/);
  assert.match(explorerSrc, /:placeholder="genericSearchPlaceholder"/);
  assert.match(explorerSrc, /case 'events': return '搜索类型、原因、对象、消息…'/);
  assert.match(explorerSrc, /case 'secrets': return '搜索名称、命名空间、类型…'/);
  assert.match(explorerSrc, /const labelCount = labels => Object\.keys\(labels \|\| \{\}\)\.length/);
  assert.equal(explorerSrc.includes('删除请求将直接提交'), false);
});

test('LKE Explorer: labels are reachable, row menus avoid the viewport edge, and long values stay readable', () => {
  assert.match(explorerSrc, /const labelsState = reactive\(\{ show: false, kind: '', name: '', namespace: '', labels: \{\} \}\)/);
  assert.match(explorerSrc, /function openLabels\(kind, item\)/);
  assert.match(explorerSrc, /nextTick\(\(\) => labelsClose\.value\?\.focus\(\)\)/);
  assert.match(explorerSrc, /class="lk-confirm lk-labels-modal" role="dialog" aria-modal="true" aria-labelledby="lk-labels-title"/);
  assert.match(explorerSrc, /class="lk-labelbtn" @click\.stop="openLabels\('Deployment', d\)"/);
  assert.match(explorerSrc, /class="lk-labelbtn" @click\.stop="openLabels\('Deployment', d\)" :aria-label="'查看 Deployment ' \+ d\.metadata\.name \+ ' 的 ' \+ labelCount\(d\.metadata\.labels\) \+ ' 个标签'"/);
  assert.match(explorerSrc, /class="lk-labelbtn" @click\.stop="openLabels\('Pod', p\)"/);
  assert.match(explorerSrc, /class="lk-labelbtn" @click\.stop="openLabels\('PersistentVolumeClaim', c\)"/);
  assert.equal((explorerSrc.match(/<span aria-hidden="true">⋯<\/span>/g) || []).length, 5, 'all row menus share the more affordance');
  assert.equal(explorerSrc.includes('<div class="rmhead">'), false);
  assert.equal(explorerSrc.includes('class="kshort"'), false);
  for (const target of ['deploymentKey(d)', 'svcKey(s)', 'pvcKey(c)', 'nodeKey(n)', 'podKey(p)']) {
    assert.match(explorerSrc, new RegExp(`@click\\.stop="toggleMenu\\(${target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}, \\$event\\)"`));
  }
  assert.match(explorerSrc, /async function toggleMenu\(key, event\)/);
  assert.match(explorerSrc, /menuUp\.value = rect\.bottom > limit && rect\.top - rect\.height - 8 >= top/);
  assert.match(cssSrc, /\.lke-app \.opcell\.menu-up \.rowmenu \{ top: auto; bottom: 37px; \}/);
  assert.match(cssSrc, /\.lke-app \.rowmenu \{ max-height: min\(340px, calc\(100vh - 180px\)\); overflow-x: hidden; overflow-y: auto; \}/);
  assert.match(explorerSrc, /'menu-up': menuUp && menuKey === podKey\(p\)/);
  assert.match(explorerSrc, /<b :title="d\.metadata\.name">/);
  assert.match(explorerSrc, /<div class="image-cell" :title="deploymentImage\(d\)">/);
  assert.match(explorerSrc, /<td class="cell-wrap"><span class="kv" :title="c\.spec\?\.storageClassName \|\| '默认 StorageClass'">/);
  assert.match(cssSrc, /\.lke-app \.rtable td\.cell-wrap \.kv \{[^}]*white-space: normal; overflow-wrap: anywhere;/);
  assert.equal(explorerSrc.includes('readyBars'), false, 'duplicate readiness bars were removed');
  assert.equal(explorerSrc.includes('nodeCapacity'), false, 'ambiguous raw node capacity formatter was removed');
});

test('LKE Explorer: context that changes data interpretation stays reachable without a permanent subtitle', () => {
  assert.match(explorerSrc, /secrets: '只读取并展示键名、类型与键数量；Secret 的值不会发送到浏览器。'/);
  assert.match(explorerSrc, /nodes: 'CPU \/ 内存为 requests 汇总，不是实时使用率。/);
  assert.match(explorerSrc, /pvc: 'Pending 通常表示存储供给或绑定尚未完成/);
  assert.match(explorerSrc, /class="view-help"/);
  assert.match(explorerSrc, /aria-describedby="ns-scope-help"/);
  assert.match(explorerSrc, /id="ns-scope-help" class="lk-sr-only"/);
  assert.match(explorerSrc, /role="status" aria-live="polite" :aria-label=/);
  assert.match(explorerSrc, /v-if="viewHelp" v-show="showViewHelp" id="view-help-note"/);
  assert.match(explorerSrc, /title="切换命名空间范围；会限定列表与 Dashboard 范围"/);
  assert.match(explorerSrc, /:title="connError \? connError : '通过服务端 kubeconfig 连接集群；凭据不下发到浏览器'"/);
  assert.match(explorerSrc, /showViewHelp\.value = false/);
});

test('LKE create workbenches keep truthful previews, one validation focus and readable strategy text', () => {
  for (const src of [deploymentCreateSrc, serviceCreateSrc, pvcSrc]) {
    assert.match(src, /<h3>YAML 预览<\/h3>/);
    for (const removed of ['POST apps/v1', 'POST v1', 'YAML · SYNCED TO FORM', 'class="dep-yml-meta"', 'class="dep-yml-foot"', 'class="eyebrow"']) {
      assert.equal(src.includes(removed), false, `创建流程不应再渲染：${removed}`);
    }
  }
  assert.equal(deploymentCreateSrc.includes("|| 'deployment'"), false);
  assert.equal(deploymentCreateSrc.includes("|| 'image:tag'"), false);
  assert.equal(serviceCreateSrc.includes("|| 'service'"), false);
  assert.equal(pvcSrc.includes("|| 'pvc-name'"), false);
  assert.match(serviceCreateSrc, /const name = form\.name\.trim\(\);/);
  assert.match(pvcSrc, /resources: \{ requests: \{ storage: form\.capacity\.trim\(\) \} \}/);
  assert.match(pvcSrc, /accessModes: \[\.\.\.form\.accessModes\]/);
  assert.match(deploymentCreateSrc, /<div class="head-actions"><div class="seg dep-mode-tabs" role="tablist"/);
  assert.equal(deploymentCreateSrc.includes('class="dep-modebar"'), false);
  assert.match(deploymentCreateSrc, /<textarea v-model="yamlText"[^>]*placeholder="在此粘贴 Deployment YAML…"/);
  assert.match(deploymentCreateSrc, /v-if="!yamlCheck\.empty" class="dep-sec"/);
  assert.equal(deploymentCreateSrc.includes('尚未导入 YAML'), false);
  assert.match(cssSrc, /\.lke-app \.dep-form-card \.choice-row \.acct-pick small \{[^}]*white-space: normal;/);
  assert.match(cssSrc, /\.lke-app \.dep-import-card \{ align-self: start; \}/);
  assert.match(deploymentCreateSrc, /v-if="\(Number\(form\.replicas\) \|\| 0\) === 0" class="hint"/);
  assert.match(deploymentCreateSrc, /:show-eyebrow="false"/);
  assert.equal(deploymentCreateSrc.includes('selector 固定使用'), false);
  assert.match(confirmSrc, /showEyebrow: \{ type: Boolean, default: true \}/);
  assert.match(confirmSrc, /<div v-if="showEyebrow" class="mdl-eyebrow">/);
});

test('Service TLS is a compact two-column result dialog with implementation details folded away', () => {
  for (const removed of [
    'tls-footnote', 'usableFor=lb，', 'base64', 'resourceVersion', 'PUT 更新当前 Service', '提交只 PUT',
    '<div class="mdl-eyebrow">',
  ]) assert.equal(tlsSrc.includes(removed), false, `TLS 默认层不应再出现：${removed}`);
  assert.match(tlsSrc, /<div class="lk-tls-head">[\s\S]*?<h2 id="lk-tls-title">配置 Service TLS<\/h2>/);
  assert.match(tlsSrc, /<div class="tls-layout" :class="\{ 'tls-single': serviceType !== 'LoadBalancer' \}">/);
  assert.match(tlsSrc, /<aside v-if="serviceType === 'LoadBalancer'" class="tls-side" aria-label="应用结果">/);
  assert.match(tlsSrc, /<details class="tls-advanced">/);
  assert.match(tlsSrc, /<summary>高级：CCM 注解与更新范围<\/summary>/);
  assert.match(tlsSrc, /<div class="tls-ann">/);
  assert.match(tlsSrc, /metadata\.annotations/);
  assert.match(tlsSrc, /同名非 TLS Secret 会被拒绝/);
  assert.match(tlsSrc, /旧 Secret 不会被自动删除/);
  assert.match(tlsSrc, /不会新建或删除 NodeBalancer/);
  assert.match(tlsSrc, /生效通常需要一些时间/);
  assert.match(tlsSrc, /v-if="errors\.length && !submitting && \(certs\.length \|\| serviceType !== 'LoadBalancer'\)"/);
  assert.match(tlsSrc, /<div class="tls-layout" :class="\{ 'tls-single': serviceType !== 'LoadBalancer' \}">/);
  assert.match(cssSrc, /\.lke-app \.lk-tls-modal \{ width: min\(880px, calc\(100vw - 44px\)\); \}/);
  assert.match(cssSrc, /\.lke-app \.tls-layout \{ display: grid; grid-template-columns: minmax\(0, 1fr\) 282px;/);
  assert.match(cssSrc, /@media \(max-width: 860px\) \{[\s\S]*?\.lke-app \.tls-layout \{ grid-template-columns: 1fr;/);
});
