// Complete YAML parsing for the Deployment upload flow. This module is independent of the
// tiny form-preview serializer in lke-yaml.js: uploaded manifests may use the full YAML syntax.
import { LineCounter, parseAllDocuments } from '../vendor/yaml/browser/index.js';

export const MAX_YAML_BYTES = 256 * 1024;
export const MAX_YAML_ALIASES = 100;

const DNS_SUBDOMAIN = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?(\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*$/;
const DNS_LABEL = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/;
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value) && Object.prototype.toString.call(value) === '[object Object]';

function yamlError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function firstMessageLine(error) {
  return String(error?.message || error || '未知 YAML 错误').split('\n')[0]
    .replace(/ at line \d+, column \d+:?$/, '')
    .trim();
}

export function decodeYamlBytes(bytes) {
  if (bytes.byteLength > MAX_YAML_BYTES) throw yamlError('YAML 内容超过 256 KB 限制', 'size');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw yamlError('文件不是有效的 UTF-8 文本，请转换编码后重试', 'encoding');
  }
}

export function yamlFileProblem(file) {
  const name = String(file?.name || '');
  if (!/\.ya?ml$/i.test(name)) return '仅支持 .yaml 或 .yml 文件';
  if (!file || typeof file.size !== 'number' || file.size <= 0) return '文件为空，无法导入';
  if (file.size > MAX_YAML_BYTES) return '文件超过 256 KB 限制';
  return '';
}

// Parse a complete YAML stream, returning the single document's plain JavaScript value.
export function parseDeploymentYaml(text) {
  const source = String(text ?? '').replace(/^\uFEFF/, '');
  if (!source.trim()) throw yamlError('YAML 内容为空', 'empty');
  if (new TextEncoder().encode(source).byteLength > MAX_YAML_BYTES) throw yamlError('YAML 内容超过 256 KB 限制', 'size');
  const lineCounter = new LineCounter();
  let docs;
  try {
    docs = parseAllDocuments(source, { lineCounter, prettyErrors: true, strict: true, uniqueKeys: true, maxAliasCount: MAX_YAML_ALIASES });
  } catch (e) {
    throw yamlError('YAML 解析失败：' + firstMessageLine(e), 'syntax');
  }
  if (!docs.length) throw yamlError('YAML 内容为空', 'empty');
  if (docs.length > 1) throw yamlError('一次只能导入一个 Deployment 文档；检测到 ' + docs.length + ' 个 YAML 文档', 'multi-document');
  const doc = docs[0];
  if (doc.errors?.length) {
    const error = doc.errors[0];
    const position = error.linePos?.[0];
    const detail = firstMessageLine(error);
    throw yamlError(position ? `YAML 解析失败（第 ${position.line} 行，第 ${position.col} 列）：${detail}` : 'YAML 解析失败：' + detail, 'syntax');
  }
  let manifest;
  try { manifest = doc.toJS({ maxAliasCount: MAX_YAML_ALIASES }); }
  catch (e) { throw yamlError('YAML 解析失败：' + firstMessageLine(e), 'syntax'); }
  if (!isRecord(manifest)) throw yamlError('YAML 根节点必须是 Deployment 对象，不能是列表或标量', 'shape');
  return manifest;
}

export function validateDeploymentManifest(manifest, { namespaces = [], selectedNamespace = '' } = {}) {
  const issues = [];
  if (!isRecord(manifest)) return { ok: false, error: 'YAML 根节点必须是 Deployment 对象，不能是列表或标量', issues: ['根节点不是对象'] };
  if (manifest.apiVersion !== 'apps/v1' || manifest.kind !== 'Deployment') {
    const found = [manifest.apiVersion, manifest.kind].filter(Boolean).join(' ');
    return { ok: false, error: `只支持单个 apps/v1 Deployment；当前 YAML 是${found ? ' ' + found : '其他类型'}` + (manifest.kind === 'List' ? '，不支持 List' : ''), issues: ['资源类型不是 apps/v1 Deployment'] };
  }
  const metadata = manifest.metadata;
  if (!isRecord(metadata)) {
    issues.push('缺少 metadata 对象');
  } else {
    const name = metadata.name;
    if (typeof name !== 'string' || !name) issues.push('metadata.name 必填');
    else if (name.length > 253 || !DNS_SUBDOMAIN.test(name)) issues.push('metadata.name 需要符合 Kubernetes DNS-1123 名称规则（小写字母、数字、-、.，最多 253 个字符）');
    if (Object.prototype.hasOwnProperty.call(metadata, 'namespace')) {
      const namespace = metadata.namespace;
      if (typeof namespace !== 'string' || !namespace || namespace.length > 63 || !DNS_LABEL.test(namespace)) {
        issues.push('metadata.namespace 需要符合 Kubernetes DNS-1123 label 规则（最多 63 个小写字母、数字或 -）');
      } else if (!Array.isArray(namespaces) || !namespaces.includes(namespace)) {
        issues.push(`YAML 指定的 Namespace「${namespace}」不在当前集群的 Namespace 列表中；请先创建它或修改 YAML`);
      }
    } else if (!selectedNamespace || selectedNamespace === '_all') {
      issues.push('YAML 未指定 metadata.namespace，且当前选择的是「全部命名空间」；请选择具体命名空间或在 YAML 中补充');
    } else if (Array.isArray(namespaces) && namespaces.length && !namespaces.includes(selectedNamespace)) {
      issues.push(`当前选择的 Namespace「${selectedNamespace}」不在集群列表中，请重新选择`);
    }
  }
  const spec = manifest.spec;
  let containers = [];
  if (!isRecord(spec)) {
    issues.push('缺少 spec 对象');
  } else {
    if (spec.replicas !== undefined && (!Number.isInteger(spec.replicas) || spec.replicas < 0 || spec.replicas > 1000)) issues.push('spec.replicas 必须是 0–1000 的整数');
    const selector = spec.selector?.matchLabels;
    const template = spec.template;
    if (!isRecord(selector) || !Object.keys(selector).length) issues.push('spec.selector.matchLabels 不能为空');
    if (!isRecord(template)) {
      issues.push('缺少 spec.template 对象');
    } else {
      const labels = template.metadata?.labels;
      if (isRecord(selector) && Object.keys(selector).length) {
        if (!isRecord(labels)) issues.push('spec.template.metadata.labels 不能为空，必须匹配 selector');
        else if (Object.keys(selector).some(k => labels[k] !== selector[k])) issues.push('spec.selector 必须匹配 spec.template.metadata.labels');
      }
      const listed = template.spec?.containers;
      if (!Array.isArray(listed) || !listed.length) issues.push('spec.template.spec.containers 至少需要一个容器');
      else {
        containers = listed;
        listed.forEach((container, index) => {
          if (!isRecord(container) || typeof container.name !== 'string' || !container.name || typeof container.image !== 'string' || !container.image) {
            issues.push(`第 ${index + 1} 个容器必须同时提供 name 与 image`);
            return;
          }
          if (container.ports !== undefined && container.ports !== null && !Array.isArray(container.ports)) issues.push(`第 ${index + 1} 个容器的 ports 必须是数组`);
          else for (const port of container.ports || []) {
            if (!isRecord(port) || !Number.isInteger(port.containerPort) || port.containerPort < 1 || port.containerPort > 65535) {
              issues.push(`第 ${index + 1} 个容器的端口必须是 1–65535 的整数`);
              break;
            }
          }
        });
      }
    }
  }
  if (issues.length) return { ok: false, error: issues[0], issues };
  const targetNamespace = Object.prototype.hasOwnProperty.call(metadata, 'namespace') ? metadata.namespace : selectedNamespace;
  const namespaceSource = Object.prototype.hasOwnProperty.call(metadata, 'namespace') ? 'manifest' : 'selection';
  const replicas = spec.replicas === undefined ? 1 : spec.replicas;
  const firstContainer = containers[0] || {};
  const firstPort = Array.isArray(firstContainer.ports) ? firstContainer.ports[0] : null;
  const namespaceNotice = namespaceSource === 'manifest' && selectedNamespace && selectedNamespace !== '_all' && selectedNamespace !== targetNamespace
    ? `YAML 指定目标为 ${targetNamespace}，与顶部当前范围 ${selectedNamespace} 不同；将按 YAML 创建。`
    : '';
  return {
    ok: true,
    error: '',
    issues: [],
    manifest,
    summary: {
      name: metadata.name,
      namespace: targetNamespace,
      namespaceSource,
      namespaceLabel: namespaceSource === 'manifest' ? '来自 YAML' : '使用当前范围',
      namespaceNotice,
      replicas,
      containers: containers.length,
      port: firstPort ? `${firstPort.containerPort}/${firstPort.protocol || 'TCP'}` : '',
    },
  };
}

export function inspectDeploymentYaml(text, options = {}) {
  const manifest = parseDeploymentYaml(text);
  const result = validateDeploymentManifest(manifest, options);
  if (!result.ok) throw yamlError(result.error, 'validation');
  const { manifest: _manifest, ...rest } = result;
  return { ...rest, manifest };
}
