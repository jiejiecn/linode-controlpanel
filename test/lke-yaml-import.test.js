import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectDeploymentYaml, parseDeploymentYaml, decodeYamlBytes, yamlFileProblem, validateDeploymentManifest, MAX_YAML_BYTES } from '../web/views/lke-yaml-import.js';

const manifestYaml = (namespaceLine = '  namespace: prod\n') => [
  'apiVersion: apps/v1',
  'kind: Deployment',
  'metadata:',
  '  name: payments-api',
  namespaceLine.trimEnd(),
  '  labels: { app: payments-api }',
  '  annotations:',
  '    note: |',
  '      line one',
  '      line two',
  'spec:',
  '  replicas: 3',
  '  selector:',
  '    matchLabels: { app: payments-api }',
  '  strategy:',
  '    type: RollingUpdate',
  '  template:',
  '    metadata:',
  '      labels: { app: payments-api }',
  '    spec:',
  '      tolerations:',
  '        - key: workload',
  '          value: payments',
  '          effect: NoSchedule',
  '      containers:',
  '        - name: web',
  '          image: ghcr.io/acme/payments:v2.4.1',
  '          command: ["/bin/sh", "-c", "exec payments"]',
  '          ports:',
  '            - { name: http, containerPort: 8080, protocol: TCP }',
  '          envFrom:',
  '            - configMapRef: { name: payments-config }',
  '          readinessProbe:',
  '            httpGet: { path: /healthz, port: http }',
  '      volumes:',
  '        - name: cache',
  '          emptyDir: {}',
].filter(line => line !== '').join('\n') + '\n';

test('YAML import uses a complete parser and preserves advanced Deployment fields', () => {
  const result = inspectDeploymentYaml(manifestYaml(), { namespaces: ['default', 'prod'], selectedNamespace: 'default' });
  assert.equal(result.ok, true);
  assert.deepEqual(result.summary, {
    name: 'payments-api', namespace: 'prod', namespaceSource: 'manifest', namespaceLabel: '来自 YAML',
    namespaceNotice: 'YAML 指定目标为 prod，与顶部当前范围 default 不同；将按 YAML 创建。',
    replicas: 3, containers: 1, port: '8080/TCP',
  });
  const container = result.manifest.spec.template.spec.containers[0];
  assert.deepEqual(container.command, ['/bin/sh', '-c', 'exec payments']);
  assert.deepEqual(container.envFrom, [{ configMapRef: { name: 'payments-config' } }]);
  assert.deepEqual(container.readinessProbe, { httpGet: { path: '/healthz', port: 'http' } });
  assert.equal(result.manifest.metadata.annotations.note, 'line one\nline two\n');
  assert.deepEqual(result.manifest.spec.template.spec.tolerations, [{ key: 'workload', value: 'payments', effect: 'NoSchedule' }]);
  assert.deepEqual(result.manifest.spec.template.spec.volumes, [{ name: 'cache', emptyDir: {} }]);
  assert.equal(result.manifest.spec.strategy.type, 'RollingUpdate');
});

test('YAML import resolves the target namespace without ever using _all', () => {
  const withoutNamespace = manifestYaml('').replace('  name: payments-api\n', '  name: payments-api\n');
  const fromSelection = inspectDeploymentYaml(withoutNamespace, { namespaces: ['default', 'prod'], selectedNamespace: 'default' });
  assert.equal(fromSelection.summary.namespace, 'default');
  assert.equal(fromSelection.summary.namespaceSource, 'selection');
  assert.equal(fromSelection.summary.namespaceLabel, '使用当前范围');
  assert.equal(fromSelection.manifest.metadata.namespace, undefined, 'client must not rewrite the uploaded manifest');

  assert.throws(() => inspectDeploymentYaml(withoutNamespace, { namespaces: ['default', 'prod'], selectedNamespace: '_all' }), /全部命名空间/);
  assert.throws(() => inspectDeploymentYaml(manifestYaml(), { namespaces: ['default'], selectedNamespace: 'default' }), /不在当前集群/);
});

test('YAML import rejects empty, malformed, multi-document and non-Deployment documents', () => {
  assert.throws(() => inspectDeploymentYaml('   \n'), /YAML 内容为空/);
  assert.throws(() => inspectDeploymentYaml('apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: [broken\n'), /YAML 解析失败/);
  assert.throws(() => inspectDeploymentYaml(manifestYaml() + '\n---\napiVersion: v1\nkind: Namespace\nmetadata:\n  name: extra\n'), /一次只能导入一个 Deployment 文档/);
  assert.throws(() => inspectDeploymentYaml('apiVersion: v1\nkind: List\nitems: []\n'), /不支持 List/);
  assert.throws(() => inspectDeploymentYaml('apiVersion: v1\nkind: Service\nmetadata:\n  name: api\n'), /只支持单个 apps\/v1 Deployment/);
  assert.throws(() => parseDeploymentYaml('- just\n- a list\n'), /根节点必须是 Deployment 对象/);
});

test('YAML import validates Deployment semantics while leaving advanced fields to Kubernetes', () => {
  const base = parseDeploymentYaml(manifestYaml());
  const invalidSelector = structuredClone(base);
  invalidSelector.spec.selector.matchLabels.app = 'other';
  assert.match(validateDeploymentManifest(invalidSelector, { namespaces: ['prod'], selectedNamespace: 'prod' }).error, /必须匹配/);
  const invalidReplicas = structuredClone(base); invalidReplicas.spec.replicas = 1.5;
  assert.match(validateDeploymentManifest(invalidReplicas, { namespaces: ['prod'], selectedNamespace: 'prod' }).error, /0–1000/);
  const missingImage = structuredClone(base); delete missingImage.spec.template.spec.containers[0].image;
  assert.match(validateDeploymentManifest(missingImage, { namespaces: ['prod'], selectedNamespace: 'prod' }).error, /name 与 image/);
  const invalidPort = structuredClone(base); invalidPort.spec.template.spec.containers[0].ports[0].containerPort = 70000;
  assert.match(validateDeploymentManifest(invalidPort, { namespaces: ['prod'], selectedNamespace: 'prod' }).error, /1–65535/);
  const invalidName = structuredClone(base); invalidName.metadata.name = 'Bad_Name';
  assert.match(validateDeploymentManifest(invalidName, { namespaces: ['prod'], selectedNamespace: 'prod' }).error, /DNS-1123/);
});

test('YAML import enforces file type, size, UTF-8, unique keys and alias expansion limits', () => {
  assert.equal(yamlFileProblem({ name: 'deployment.yaml', size: 100 }), '');
  assert.equal(yamlFileProblem({ name: 'deployment.yml', size: 100 }), '');
  assert.match(yamlFileProblem({ name: 'deployment.json', size: 100 }), /仅支持/);
  assert.match(yamlFileProblem({ name: 'deployment.yaml', size: 0 }), /文件为空/);
  assert.match(yamlFileProblem({ name: 'deployment.yaml', size: MAX_YAML_BYTES + 1 }), /256 KB/);
  assert.throws(() => decodeYamlBytes(new Uint8Array([0xff, 0xfe, 0xfd])), /UTF-8/);
  assert.throws(() => decodeYamlBytes(new Uint8Array(MAX_YAML_BYTES + 1)), /256 KB/);
  assert.throws(() => parseDeploymentYaml('a: '.repeat(MAX_YAML_BYTES / 3 + 1)), /256 KB/);
  assert.throws(() => parseDeploymentYaml('apiVersion: v1\nkind: Namespace\nmetadata:\n  name: one\n  name: two\n'), /unique|重复|map key/i);
  const aliases = Array.from({ length: 101 }, () => '*a').join(', ');
  assert.throws(() => parseDeploymentYaml('base: &a { x: 1 }\ncopy: [' + aliases + ']\n'), /alias count/i);
});
