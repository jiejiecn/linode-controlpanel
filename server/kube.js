// LKE Explorer BFF — talks to Kubernetes with the cluster's kubeconfig on the server only.
// No third-party dependencies: a small kubeconfig YAML reader + Node http(s) client.
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import { LinodeError, linodeFetch, scopeAllows } from './linode.js';

// The kubeconfig format is a small, stable YAML subset (maps, lists, scalars). This parser is
// deliberately not a general YAML implementation; it never evaluates tags or expressions.
export function parseSimpleYaml(text) {
  const lines = [];
  for (const raw of String(text).replace(/^\uFEFF/, '').split(/\r?\n/)) {
    if (!raw.trim() || raw.trimStart().startsWith('#')) continue;
    const indent = raw.match(/^ */)[0].length;
    lines.push({ indent, s: raw.slice(indent).trimEnd() });
  }
  let i = 0;
  const pair = s => {
    const m = /^("[^"]*"|'[^']*'|[^:]+):(?:\s+(.*))?$/.exec(s);
    if (!m) return null;
    let key = m[1].trim();
    if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) key = key.slice(1, -1);
    return [key, m[2] === undefined ? '' : m[2]];
  };
  const scalar = v => {
    const s = v.trim();
    if (s === '{}') return {};
    if (s === '[]') return [];
    if (s === 'true') return true;
    if (s === 'false') return false;
    if (s === 'null' || s === '~') return null;
    if (s.startsWith('"') && s.endsWith('"')) { try { return JSON.parse(s); } catch { return s.slice(1, -1); } }
    if (s.startsWith("'") && s.endsWith("'")) return s.slice(1, -1).replace(/''/g, "'");
    return s;
  };
  function block(indent) {
    if (i >= lines.length) return null;
    if (lines[i].s.startsWith('- ')) return seq(indent);
    const obj = {};
    while (i < lines.length && lines[i].indent === indent && !lines[i].s.startsWith('- ')) {
      const p = pair(lines[i].s);
      if (!p) throw new Error('kubeconfig YAML 格式不正确');
      i++;
      if (p[1] !== '') obj[p[0]] = scalar(p[1]);
      else if (i < lines.length && (lines[i].indent > indent || (lines[i].indent === indent && lines[i].s.startsWith('- ')))) obj[p[0]] = block(lines[i].indent);
      else obj[p[0]] = null;
    }
    return obj;
  }
  function seq(indent) {
    const arr = [];
    while (i < lines.length && lines[i].indent === indent && lines[i].s.startsWith('- ')) {
      const rest = lines[i].s.slice(2).trim();
      i++;
      if (!rest) { arr.push(i < lines.length && lines[i].indent > indent ? block(lines[i].indent) : null); continue; }
      const p = pair(rest);
      if (!p) { arr.push(scalar(rest)); continue; }
      // A list item that starts a map, e.g. "- cluster:" or "- name: x".
      const itemIndent = indent + 2;
      const obj = {};
      if (p[1] !== '') obj[p[0]] = scalar(p[1]);
      else if (i < lines.length && lines[i].indent > itemIndent) obj[p[0]] = block(lines[i].indent);
      else obj[p[0]] = null;
      while (i < lines.length && lines[i].indent === itemIndent && !lines[i].s.startsWith('- ')) {
        const q = pair(lines[i].s);
        if (!q) throw new Error('kubeconfig YAML 格式不正确');
        i++;
        if (q[1] !== '') obj[q[0]] = scalar(q[1]);
        else if (i < lines.length && lines[i].indent > itemIndent) obj[q[0]] = block(lines[i].indent);
        else obj[q[0]] = null;
      }
      arr.push(obj);
    }
    return arr;
  }
  if (!lines.length) return null;
  return block(lines[0].indent);
}

function decodeB64(value, what) {
  try { return Buffer.from(String(value), 'base64'); } catch { throw new LinodeError(502, `kubeconfig 的 ${what} 无法解码`); }
}

export function parseKubeconfig(text) {
  let doc;
  try { doc = parseSimpleYaml(text); } catch (e) { throw new LinodeError(502, '无法解析 kubeconfig：' + e.message); }
  if (!doc || typeof doc !== 'object') throw new LinodeError(502, 'kubeconfig 内容为空或格式不正确');
  const contexts = Array.isArray(doc.contexts) ? doc.contexts : [];
  const current = contexts.find(c => c.name === doc['current-context']) || contexts[0];
  const ctx = current?.context || {};
  const clusterEntry = (Array.isArray(doc.clusters) ? doc.clusters : []).find(c => c.name === ctx.cluster);
  const userEntry = (Array.isArray(doc.users) ? doc.users : []).find(u => u.name === ctx.user);
  const cluster = clusterEntry?.cluster || {};
  const user = userEntry?.user || {};
  if (!cluster.server) throw new LinodeError(502, 'kubeconfig 中缺少 API server 地址');
  let server;
  try { server = new URL(cluster.server); } catch { throw new LinodeError(502, 'kubeconfig 中的 API server 地址无效'); }
  if (!['http:', 'https:'].includes(server.protocol)) throw new LinodeError(502, 'kubeconfig 中的 API server 协议无效');
  if (user.exec) throw new LinodeError(502, '当前版本不支持需要 exec 插件认证的 kubeconfig');
  const cred = { server: server.href.replace(/\/$/, ''), insecureSkipTlsVerify: cluster['insecure-skip-tls-verify'] === true, token: user.token || null };
  if (cluster['certificate-authority-data']) cred.ca = decodeB64(cluster['certificate-authority-data'], '证书');
  else if (cluster['certificate-authority']) { try { cred.ca = fs.readFileSync(cluster['certificate-authority']); } catch { throw new LinodeError(502, 'kubeconfig 的证书文件不可读'); } }
  if (user['client-certificate-data']) cred.cert = decodeB64(user['client-certificate-data'], '客户端证书');
  if (user['client-key-data']) cred.key = decodeB64(user['client-key-data'], '客户端私钥');
  if (user.username) { cred.username = user.username; cred.password = user.password || ''; }
  if (!cred.token && !cred.cert && !cred.username) throw new LinodeError(502, 'kubeconfig 中没有可用的访问凭据');
  return cred;
}

function joinKubeUrl(server, apiPath) {
  const base = server.endsWith('/') ? server : server + '/';
  return new URL(String(apiPath).replace(/^\//, ''), base);
}

function kubeHttp(cred, method, apiPath, { body, contentType = 'application/json', raw = false, timeout = 15000 } = {}) {
  return new Promise((resolve, reject) => {
    let url;
    try { url = joinKubeUrl(cred.server, apiPath); } catch { reject(new LinodeError(502, 'Kubernetes API 地址无效')); return; }
    const isHttps = url.protocol === 'https:';
    const headers = { Accept: raw ? 'text/plain, */*' : 'application/json' };
    if (cred.token) headers.Authorization = `Bearer ${cred.token}`;
    else if (cred.username) headers.Authorization = 'Basic ' + Buffer.from(`${cred.username}:${cred.password || ''}`).toString('base64');
    const payload = body === undefined ? null : (typeof body === 'string' ? body : JSON.stringify(body));
    if (payload != null) { headers['Content-Type'] = contentType; headers['Content-Length'] = Buffer.byteLength(payload); }
    const options = { method, headers, timeout, ...(isHttps ? {
      rejectUnauthorized: !cred.insecureSkipTlsVerify,
      ...(cred.ca ? { ca: cred.ca } : {}), ...(cred.cert ? { cert: cred.cert } : {}), ...(cred.key ? { key: cred.key } : {}),
    } : {}) };
    let settled = false;
    const finish = (fn, value) => { if (settled) return; settled = true; fn(value); };
    const request = (isHttps ? https : http).request(url, options, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        if (res.statusCode >= 400) {
          let data = {}; try { data = JSON.parse(text); } catch {}
          let msg = data.message || data.reason || `Kubernetes API 返回 HTTP ${res.statusCode}`;
          if (res.statusCode === 401) msg = 'Kubernetes 拒绝了当前凭据（401），可能已被重新生成或撤销';
          else if (res.statusCode === 403) msg = msg || 'Kubernetes RBAC 拒绝了此操作';
          else if (res.statusCode === 429) msg = 'Kubernetes API 请求过于频繁（429），请稍后重试';
          const err = new LinodeError(res.statusCode, msg); err.kube = true; err.reason = data.reason || null; err.code = data.code || null;
          finish(reject, err); return;
        }
        if (raw) { finish(resolve, text); return; }
        if (!text) { finish(resolve, {}); return; }
        try { finish(resolve, JSON.parse(text)); } catch { finish(reject, new LinodeError(502, 'Kubernetes API 返回了无法解析的响应')); }
      });
    });
    request.on('timeout', () => request.destroy(new LinodeError(504, '连接 Kubernetes API 超时')));
    request.on('error', e => finish(reject, e instanceof LinodeError ? e : new LinodeError(502, `无法连接 Kubernetes API：${e.code || e.message}`)));
    if (payload != null) request.write(payload);
    request.end();
  });
}

export const KUBE_KINDS = {
  namespaces: { apiVersion: 'v1', kind: 'Namespace', base: '/api/v1/namespaces', clusterScoped: true, label: 'Namespaces' },
  nodes: { apiVersion: 'v1', kind: 'Node', base: '/api/v1/nodes', clusterScoped: true, label: 'Nodes', readonly: true },
  events: { apiVersion: 'v1', kind: 'Event', base: '/api/v1/events', template: '/api/v1/namespaces/{namespace}/events', label: 'Events' },
  deployments: { apiVersion: 'apps/v1', kind: 'Deployment', base: '/apis/apps/v1/deployments', template: '/apis/apps/v1/namespaces/{namespace}/deployments', label: 'Deployments', writable: true },
  statefulsets: { apiVersion: 'apps/v1', kind: 'StatefulSet', base: '/apis/apps/v1/statefulsets', template: '/apis/apps/v1/namespaces/{namespace}/statefulsets', label: 'StatefulSets' },
  daemonsets: { apiVersion: 'apps/v1', kind: 'DaemonSet', base: '/apis/apps/v1/daemonsets', template: '/apis/apps/v1/namespaces/{namespace}/daemonsets', label: 'DaemonSets' },
  pods: { apiVersion: 'v1', kind: 'Pod', base: '/api/v1/pods', template: '/api/v1/namespaces/{namespace}/pods', label: 'Pods' },
  jobs: { apiVersion: 'batch/v1', kind: 'Job', base: '/apis/batch/v1/jobs', template: '/apis/batch/v1/namespaces/{namespace}/jobs', label: 'Jobs' },
  cronjobs: { apiVersion: 'batch/v1', kind: 'CronJob', base: '/apis/batch/v1/cronjobs', template: '/apis/batch/v1/namespaces/{namespace}/cronjobs', label: 'CronJobs' },
  services: { apiVersion: 'v1', kind: 'Service', base: '/api/v1/services', template: '/api/v1/namespaces/{namespace}/services', label: 'Services', writable: true },
  ingresses: { apiVersion: 'networking.k8s.io/v1', kind: 'Ingress', base: '/apis/networking.k8s.io/v1/ingresses', template: '/apis/networking.k8s.io/v1/namespaces/{namespace}/ingresses', label: 'Ingresses' },
  pvc: { apiVersion: 'v1', kind: 'PersistentVolumeClaim', base: '/api/v1/persistentvolumeclaims', template: '/api/v1/namespaces/{namespace}/persistentvolumeclaims', label: 'PersistentVolumeClaims' },
  pv: { apiVersion: 'v1', kind: 'PersistentVolume', base: '/api/v1/persistentvolumes', clusterScoped: true, label: 'PersistentVolumes', readonly: true },
  storageclasses: { apiVersion: 'storage.k8s.io/v1', kind: 'StorageClass', base: '/apis/storage.k8s.io/v1/storageclasses', clusterScoped: true, label: 'StorageClasses', readonly: true },
  configmaps: { apiVersion: 'v1', kind: 'ConfigMap', base: '/api/v1/configmaps', template: '/api/v1/namespaces/{namespace}/configmaps', label: 'ConfigMaps' },
  secrets: { apiVersion: 'v1', kind: 'Secret', base: '/api/v1/secrets', template: '/api/v1/namespaces/{namespace}/secrets', label: 'Secrets', readonly: true },
};

const enc = encodeURIComponent;
const kindOf = key => { const k = KUBE_KINDS[key]; if (!k) throw new LinodeError(404, '不支持的 Kubernetes 资源类型'); return k; };
const meta = o => o?.metadata || {};
const sanitizeSecret = o => {
  const copy = { ...o, metadata: { ...meta(o) }, data: undefined, stringData: undefined };
  if (o?.type === 'kubernetes.io/service-account-token') copy.dataKeys = [];
  else copy.dataKeys = Object.keys(o?.data || {});
  delete copy.data; delete copy.stringData;
  return copy;
};
const clean = (kind, obj) => kind === 'secrets' ? sanitizeSecret(obj) : obj;

export function createKubeService({ loadAccounts, fetchKubeconfig } = {}) {
  const creds = new Map(); // `${accountId}:${clusterId}` -> { at, cred }
  const credential = a => {
    if (!scopeAllows(a.scopes, 'lke', 'read_write')) throw new LinodeError(403, '连接集群并查看资源需要账号 Token 的 Kubernetes 读写权限（用于获取 kubeconfig）');
  };
  function account(id) { const a = loadAccounts().find(x => x.id === id); if (!a) throw new LinodeError(404, '账号不存在'); credential(a); return a; }
  async function getCred(a, clusterId, { refresh = false } = {}) {
    const key = `${a.id}:${clusterId}`;
    const c = creds.get(key);
    if (!refresh && c && Date.now() - c.at < 5 * 60_000) return c.cred;
    let b64;
    if (fetchKubeconfig) b64 = await fetchKubeconfig(a, clusterId);
    else { const r = await linodeFetch(a.token, `/lke/clusters/${enc(clusterId)}/kubeconfig`); b64 = r.kubeconfig; }
    let text;
    try { text = Buffer.from(String(b64 || ''), 'base64').toString('utf8'); } catch { throw new LinodeError(502, 'kubeconfig 无法解码'); }
    const cred = parseKubeconfig(text);
    creds.set(key, { at: Date.now(), cred });
    return cred;
  }
  function invalidateCluster(accountId, clusterId) { if (clusterId == null) { for (const k of creds.keys()) if (k.startsWith(accountId + ':')) creds.delete(k); } else creds.delete(`${accountId}:${clusterId}`); }
  async function request(a, clusterId, method, path, opts = {}) {
    const cred = await getCred(a, clusterId);
    try { return await kubeHttp(cred, method, path, opts); }
    catch (e) {
      if (e.status === 401) {
        creds.delete(`${a.id}:${clusterId}`);
        const fresh = await getCred(a, clusterId, { refresh: true });
        return await kubeHttp(fresh, method, path, opts);
      }
      throw e;
    }
  }
  function base(key, namespace) {
    const d = kindOf(key);
    if (d.clusterScoped) return d.base;
    if (namespace && namespace !== '_all') return (d.template || d.base).replace('{namespace}', enc(namespace));
    return d.base;
  }
  function one(key, namespace, name) {
    const d = kindOf(key);
    if (d.clusterScoped) return `${d.base}/${enc(name)}`;
    return `${base(key, namespace)}/${enc(name)}`;
  }
  function assertNamespace(key, namespace) {
    if (!kindOf(key).clusterScoped && (!namespace || namespace === '_all')) throw new LinodeError(400, '此操作需要指定命名空间');
  }
  async function list(accountId, clusterId, key, { namespace = '' } = {}) {
    const a = account(accountId); const d = kindOf(key);
    const ns = d.clusterScoped ? '' : (namespace === '_all' || !namespace ? '' : namespace);
    const data = await request(a, clusterId, 'GET', base(key, ns));
    const items = Array.isArray(data.items) ? data.items.map(it => clean(key, it)) : [];
    return { kind: key, resourceVersion: data.metadata?.resourceVersion || null, namespace: ns || null, items };
  }
  async function get(accountId, clusterId, key, namespace, name) {
    const a = account(accountId); kindOf(key);
    return { resource: clean(key, await request(a, clusterId, 'GET', one(key, namespace, name))) };
  }
  function objectName(body) { const n = String(body?.metadata?.name || body?.name || ''); if (!/^[a-z0-9]([-a-z0-9]*[a-z0-9])?(\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*$/.test(n) || n.length > 253) throw new LinodeError(400, '资源名称需要符合 Kubernetes DNS-1123 规则'); return n; }
  function validateDeployment(body) {
    const spec = body.spec || {};
    const labels = spec.template?.metadata?.labels || {};
    const selector = spec.selector?.matchLabels || {};
    if (!Object.keys(selector).length) throw new LinodeError(400, 'Deployment 的 selector.matchLabels 不能为空');
    if (Object.keys(selector).some(k => labels[k] !== selector[k])) throw new LinodeError(400, 'Deployment 的 selector 必须匹配 Pod template 的 labels');
    if (spec.replicas !== undefined && (!Number.isInteger(spec.replicas) || spec.replicas < 0 || spec.replicas > 1000)) throw new LinodeError(400, '副本数必须是 0–1000 的整数');
    const containers = spec.template?.spec?.containers;
    if (!Array.isArray(containers) || !containers.length) throw new LinodeError(400, '至少需要配置一个容器');
    for (const c of containers) {
      if (!c?.name || !c?.image) throw new LinodeError(400, '每个容器都需要 name 与 image');
      for (const p of (c.ports || [])) if (!Number.isInteger(p.containerPort) || p.containerPort < 1 || p.containerPort > 65535) throw new LinodeError(400, '容器端口必须是 1–65535');
    }
  }
  function validateService(body, namespace) {
    const spec = body.spec || {};
    if (!Array.isArray(spec.ports) || !spec.ports.length) throw new LinodeError(400, 'Service 至少需要一个端口');
    if (!spec.selector || !Object.keys(spec.selector).length) throw new LinodeError(400, 'Service 需要 selector');
    for (const p of spec.ports) {
      if (!Number.isInteger(p.port) || p.port < 1 || p.port > 65535) throw new LinodeError(400, 'Service port 必须是 1–65535');
      if (p.targetPort !== undefined && typeof p.targetPort === 'number' && (p.targetPort < 1 || p.targetPort > 65535)) throw new LinodeError(400, 'targetPort 必须是 1–65535 或端口名');
      if (p.nodePort !== undefined && (!Number.isInteger(p.nodePort) || p.nodePort < 30000 || p.nodePort > 32767)) throw new LinodeError(400, 'nodePort 通常需要在 30000–32767 之间');
      if (p.protocol && !['TCP', 'UDP', 'SCTP'].includes(p.protocol)) throw new LinodeError(400, '端口协议只能是 TCP、UDP 或 SCTP');
    }
  }
  async function create(accountId, clusterId, key, namespace, input) {
    const a = account(accountId); const d = kindOf(key);
    if (d.readonly || ['pods', 'namespaces', 'nodes'].includes(key)) throw new LinodeError(405, '此资源类型不支持在面板中创建');
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new LinodeError(400, '请求体必须是 Kubernetes 对象');
    const ns = d.clusterScoped ? '' : namespace;
    if (!d.clusterScoped) assertNamespace(key, ns);
    const name = objectName(input);
    const body = { ...input, apiVersion: d.apiVersion, kind: d.kind, metadata: { ...(input.metadata || {}), name, ...(d.clusterScoped ? {} : { namespace: ns }) } };
    delete body.status;
    if (body.metadata) { delete body.metadata.managedFields; delete body.metadata.resourceVersion; delete body.metadata.uid; delete body.metadata.creationTimestamp; }
    if (key === 'deployments') validateDeployment(body);
    if (key === 'services') validateService(body, ns);
    const out = await request(a, clusterId, 'POST', base(key, ns), { body });
    return { resource: clean(key, out) };
  }
  async function deleteResource(accountId, clusterId, key, namespace, name) {
    const a = account(accountId); const d = kindOf(key);
    if (d.readonly || !['deployments', 'pods', 'services', 'persistentvolumeclaims', 'configmaps', 'jobs', 'cronjobs'].includes(key)) throw new LinodeError(405, '此资源类型不支持在面板中删除');
    if (!d.clusterScoped) assertNamespace(key, namespace);
    await request(a, clusterId, 'DELETE', one(key, namespace, name), { body: { apiVersion: 'v1', kind: 'DeleteOptions', propagationPolicy: 'Background' } });
    return { ok: true };
  }
  async function replace(accountId, clusterId, key, namespace, name, input) {
    const a = account(accountId); const d = kindOf(key);
    if (d.readonly) throw new LinodeError(405, '此资源为只读，不能编辑 YAML');
    if (!d.clusterScoped) assertNamespace(key, namespace);
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new LinodeError(400, '请求体必须是 Kubernetes 对象');
    const body = structuredClone(input);
    if (objectName(body) !== String(name)) throw new LinodeError(400, 'YAML 中的 metadata.name 不能修改');
    if (body.metadata.namespace && body.metadata.namespace !== namespace) throw new LinodeError(400, 'YAML 中的 metadata.namespace 不能修改');
    body.apiVersion = d.apiVersion; body.kind = d.kind;
    body.metadata = { ...(body.metadata || {}), name: String(name), ...(d.clusterScoped ? {} : { namespace }) };
    delete body.metadata.managedFields; delete body.metadata.uid; delete body.metadata.creationTimestamp;
    delete body.status;
    if (key === 'deployments') validateDeployment(body);
    if (key === 'services') validateService(body, namespace);
    const cur = await request(a, clusterId, 'GET', one(key, namespace, name));
    body.metadata.resourceVersion = body.metadata.resourceVersion || cur.metadata?.resourceVersion;
    const out = await request(a, clusterId, 'PUT', one(key, namespace, name), { body });
    return { resource: clean(key, out) };
  }
  async function scaleDeployment(accountId, clusterId, namespace, name, replicas) {
    const a = account(accountId); assertNamespace('deployments', namespace);
    const n = Number(replicas);
    if (!Number.isInteger(n) || n < 0 || n > 1000) throw new LinodeError(400, '副本数必须是 0–1000 的整数');
    const out = await request(a, clusterId, 'PATCH', `/apis/apps/v1/namespaces/${enc(namespace)}/deployments/${enc(name)}/scale`, { body: { spec: { replicas: n } }, contentType: 'application/merge-patch+json' });
    return { resource: out };
  }
  async function patchDeployment(accountId, clusterId, namespace, name, patch) {
    const a = account(accountId); assertNamespace('deployments', namespace);
    const out = await request(a, clusterId, 'PATCH', `/apis/apps/v1/namespaces/${enc(namespace)}/deployments/${enc(name)}`, { body: patch, contentType: 'application/merge-patch+json' });
    return { resource: out };
  }
  async function restartDeployment(accountId, clusterId, namespace, name) {
    const a = account(accountId); assertNamespace('deployments', namespace);
    const cur = await request(a, clusterId, 'GET', one('deployments', namespace, name));
    const annotations = { ...(cur.spec?.template?.metadata?.annotations || {}), 'kubectl.kubernetes.io/restartedAt': new Date().toISOString() };
    const out = await request(a, clusterId, 'PATCH', one('deployments', namespace, name), { body: { spec: { template: { metadata: { annotations } } } }, contentType: 'application/merge-patch+json' });
    return { resource: out };
  }
  async function pauseDeployment(accountId, clusterId, namespace, name, paused) {
    if (typeof paused !== 'boolean') throw new LinodeError(400, 'paused 必须是布尔值');
    return patchDeployment(accountId, clusterId, namespace, name, { spec: { paused } });
  }
  async function podLogs(accountId, clusterId, namespace, name, { container = '', tailLines = 200, timestamps = true, previous = false } = {}) {
    const a = account(accountId); assertNamespace('pods', namespace);
    const tail = Number(tailLines);
    if (!Number.isInteger(tail) || tail < 1 || tail > 2000) throw new LinodeError(400, 'tailLines 必须是 1–2000');
    const sp = new URLSearchParams({ tailLines: String(tail), timestamps: timestamps ? 'true' : 'false' });
    if (container) sp.set('container', String(container));
    if (previous) sp.set('previous', 'true');
    const text = await request(a, clusterId, 'GET', `/api/v1/namespaces/${enc(namespace)}/pods/${enc(name)}/log?${sp}`, { raw: true, timeout: 20000 });
    return { logs: text, container: container || null, tailLines: tail };
  }
  async function getYaml(accountId, clusterId, key, namespace, name) {
    const r = await get(accountId, clusterId, key, namespace, name);
    return r;
  }
  return { list, get, create, replace, deleteResource, scaleDeployment, restartDeployment, pauseDeployment, podLogs, invalidateCluster, clear: () => creds.clear(), _internals: { base, one, sanitizeSecret } };
}
