import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { toYaml, parseYaml, ageText } from '../web/views/lke-yaml.js';
import { parseKubeconfig, createKubeService } from '../server/kube.js';
import { normalizeAclAddresses, normalizeLabels, normalizeTaints, validLabelKey } from '../server/lke.js';

test('YAML editor roundtrips a Kubernetes Deployment subset', () => {
  const d = { apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: 'api-gateway', namespace: 'prod', labels: { app: 'api-gateway', tier: 'api' }, annotations: { 'kubectl.kubernetes.io/restartedAt': '2026-12-25T03:00:00Z' } }, spec: { replicas: 3, paused: false, selector: { matchLabels: { app: 'api-gateway' } }, strategy: { type: 'RollingUpdate', rollingUpdate: { maxSurge: '25%', maxUnavailable: '25%' } }, template: { metadata: { labels: { app: 'api-gateway' } }, spec: { containers: [{ name: 'app', image: 'ghcr.io/acme/api:v2.4.1', ports: [{ name: 'http', containerPort: 8080, protocol: 'TCP' }], env: [{ name: 'DB_HOST', value: 'postgres.data.svc.cluster.local' }], resources: { requests: { cpu: '100m', memory: '128Mi' } } }] } } } };
  const text = toYaml(d);
  assert.match(text, /paused: false/);
  assert.deepEqual(parseYaml(text), d);
  assert.throws(() => parseYaml('apiVersion: v1\nnot a mapping'));
  assert.equal(ageText(new Date().toISOString()), '刚刚');
});

test('kubeconfig parser reads token, CA, client cert / key and endpoint', () => {
  const ca = Buffer.from('FAKE-CA').toString('base64');
  const cert = Buffer.from('FAKE-CERT').toString('base64');
  const key = Buffer.from('FAKE-KEY').toString('base64');
  const yaml = [
    'apiVersion: v1', 'kind: Config', 'clusters:', '- cluster:', '    certificate-authority-data: ' + ca, '    server: https://abc.linodelke.net:443', '  name: lke1', 'contexts:', '- context:', '    cluster: lke1', '    namespace: prod', '    user: admin', '  name: lke1-ctx', 'current-context: lke1-ctx', 'users:', '- name: admin', '  user:', '    client-certificate-data: ' + cert, '    client-key-data: ' + key, '    token: sample-token', '',
  ].join('\n');
  const c = parseKubeconfig(yaml);
  assert.equal(c.server, 'https://abc.linodelke.net'); // URL normalises the default HTTPS port
  assert.equal(c.token, 'sample-token');
  assert.equal(c.ca.toString(), 'FAKE-CA');
  assert.equal(c.cert.toString(), 'FAKE-CERT');
  assert.equal(c.key.toString(), 'FAKE-KEY');
  assert.equal(c.insecureSkipTlsVerify, false);
  assert.throws(() => parseKubeconfig('apiVersion: v1\nkind: Config\nclusters: []'), /当前|API server/);
});

test('LKE input validation rejects bad labels, taints, CIDRs and preserves valid ones', () => {
  assert.equal(validLabelKey('workload'), true);
  assert.equal(validLabelKey('example.com/tier'), true);
  assert.equal(validLabelKey('bad key'), false);
  const errs = [];
  assert.deepEqual(normalizeLabels({ workload: 'general', tier: 'web' }, errs), { workload: 'general', tier: 'web' });
  assert.equal(errs.length, 0);
  normalizeLabels({ 'bad key': 'x' }, errs); assert.equal(errs.length, 1);
  assert.deepEqual(normalizeTaints([{ key: 'dedicated', value: 'compute', effect: 'NoSchedule' }], []), [{ key: 'dedicated', value: 'compute', effect: 'NoSchedule' }]);
  const bad = []; normalizeTaints([{ key: 'dedicated', value: '', effect: 'Nope' }], bad); assert.equal(bad.length, 1);
  const e2 = [];
  assert.deepEqual(normalizeAclAddresses({ ipv4: ['203.0.113.0/24', '198.51.100.14'], ipv6: ['2001:db8::/32'] }, e2), { ipv4: ['203.0.113.0/24', '198.51.100.14'], ipv6: ['2001:db8::/32'] });
  const e3 = []; normalizeAclAddresses({ ipv4: ['2001:db8::1', '999.1.1.1/33'] }, e3); assert.equal(e3.length, 2);
});

test('Secret sanitisation removes values and keeps only key names', () => {
  const s = createKubeService({ loadAccounts: () => [] });
  const out = s._internals.sanitizeSecret({ metadata: { name: 'db-secret', namespace: 'prod' }, type: 'Opaque', data: { password: 'c2VjcmV0', user: 'YWRtaW4=' }, stringData: { extra: 'plain' } });
  assert.equal(out.data, undefined); assert.equal(out.stringData, undefined);
  assert.deepEqual(out.dataKeys, ['password', 'user']);
  assert.equal(JSON.stringify(out).includes('c2VjcmV0'), false);
});

test('LKE create exposes account switching and option reload handlers to its template', () => {
  const src = readFileSync(new URL('../web/views/lke-create.js', import.meta.url), 'utf8');
  assert.match(src, /@click="pickAccount\(a\)"/);
  assert.match(src, /@click="loadOptions"/);
  // Vue only resolves template event handlers that setup() returns.
  assert.match(src, /\bpickAccount,\s*loadOptions,\s*next,\s*prev,/);
});
