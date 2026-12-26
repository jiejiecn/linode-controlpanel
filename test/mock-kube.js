// In-memory fake Kubernetes API used only by the mock Linode API for local UI / integration tests.
// The real server talks to a real LKE API server with the kubeconfig returned by Linode.

const CREATED = '2026-12-21T08:00:00Z';
const rv = '101';

function meta(name, namespace, labels = {}, extra = {}) {
  const uid = 'uid-' + String(namespace || 'cluster') + '-' + name;
  return { name, ...(namespace ? { namespace } : {}), uid, resourceVersion: rv, creationTimestamp: CREATED, labels: { ...labels }, annotations: {}, ...extra };
}
function timestampNow() { return new Date().toISOString(); }
const isBase64 = s => typeof s === 'string' && s.length > 0 && s.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(s);
function deepMerge(a, b) {
  if (Array.isArray(b) || b === null || typeof b !== 'object') return structuredClone(b);
  const out = { ...(a && typeof a === 'object' && !Array.isArray(a) ? a : {}) };
  for (const [k, v] of Object.entries(b)) out[k] = v && typeof v === 'object' && !Array.isArray(v) ? deepMerge(out[k], v) : structuredClone(v);
  return out;
}

function deployment({ name, ns, replicas, ready, image, available, progressing = false, app = name, labels = {}, requests = { cpu: '100m', memory: '128Mi' }, limits = { cpu: '500m', memory: '512Mi' }, env = [] }) {
  const selector = { app };
  return {
    apiVersion: 'apps/v1', kind: 'Deployment', metadata: meta(name, ns, { app, ...labels }),
    spec: {
      replicas, selector: { matchLabels: selector }, strategy: { type: 'RollingUpdate', rollingUpdate: { maxSurge: '25%', maxUnavailable: '25%' } },
      template: {
        metadata: { labels: { app, ...labels } },
        spec: { containers: [{ name: app, image, ports: [{ name: 'http', containerPort: 8080, protocol: 'TCP' }], env, resources: { requests, limits } }] },
      },
    },
    status: {
      observedGeneration: 1, replicas, updatedReplicas: replicas, readyReplicas: ready, availableReplicas: ready,
      conditions: [
        { type: 'Available', status: available ? 'True' : 'False', reason: available ? 'MinimumReplicasAvailable' : 'MinimumReplicasUnavailable', message: available ? 'Deployment has minimum availability.' : 'Deployment does not have minimum availability.' },
        { type: 'Progressing', status: progressing ? 'True' : 'True', reason: progressing ? 'ReplicaSetUpdated' : 'NewReplicaSetAvailable', message: progressing ? 'ReplicaSet is progressing.' : 'ReplicaSet has successfully progressed.' },
      ],
    },
  };
}

function service({ name, ns, type = 'ClusterIP', clusterIP, ports, selector = {}, externalIP = null, labels = {} }) {
  const svc = {
    apiVersion: 'v1', kind: 'Service', metadata: meta(name, ns, { app: name, ...labels }),
    spec: { type, clusterIP, selector, ports: ports.map((p, i) => ({ name: p.name || (i ? `port-${i}` : 'http'), protocol: p.protocol || 'TCP', port: p.port, ...(p.targetPort != null ? { targetPort: p.targetPort } : {}), ...(p.nodePort != null ? { nodePort: p.nodePort } : {}) })) },
    status: type === 'LoadBalancer' ? { loadBalancer: externalIP ? { ingress: [{ ip: externalIP }] } : {} } : { loadBalancer: {} },
  };
  return svc;
}

function pvc({ name, ns, storage, size, storageClass = 'linode-block-storage-retain', phase = 'Bound', volumeName, accessModes = ['ReadWriteOnce'] }) {
  const out = {
    apiVersion: 'v1', kind: 'PersistentVolumeClaim', metadata: meta(name, ns, { app: name }),
    spec: { accessModes, resources: { requests: { storage: size } }, storageClassName: storageClass, volumeMode: 'Filesystem', ...(volumeName ? { volumeName } : {}) },
    status: phase === 'Bound' ? { phase, accessModes, capacity: { storage: size } } : { phase },
  };
  out.metadata.creationTimestamp = phase === 'Bound' ? CREATED : timestampNow();
  return out;
}

function makeNodes() {
  const base = [
    ['lke312451-501-4df617', '192.168.131.11', '4', '8Gi', 'general', 'g6-standard-4', true],
    ['lke312451-501-4e1506', '192.168.130.12', '4', '8Gi', 'general', 'g6-standard-4', true],
    ['lke312451-501-4e33f5', '192.168.131.13', '4', '8Gi', 'general', 'g6-standard-4', true],
    ['lke312451-502-4e52e4', '192.168.133.14', '2', '24Gi', 'highmem', 'g7-highmem-2', true],
    ['lke312451-502-4e71d3', '192.168.135.15', '2', '24Gi', 'highmem', 'g7-highmem-2', true],
    ['lke312451-503-4e90c2', '192.168.134.16', '8', '16Gi', 'compute', 'g6-dedicated-8', true],
    ['lke312451-503-4eafb1', '192.168.135.17', '8', '16Gi', 'compute', 'g6-dedicated-8', false],
  ];
  return base.map(([name, ip, cpu, memory, pool, type, ready]) => ({
    apiVersion: 'v1', kind: 'Node', metadata: meta(name, undefined, { 'kubernetes.io/hostname': name, 'kubernetes.io/role': 'worker', 'lke.linode.com/pool': pool, 'node.kubernetes.io/instance-type': type }),
    spec: { taints: pool === 'compute' ? [{ key: 'dedicated', value: 'compute', effect: 'NoSchedule' }] : [], unschedulable: false },
    status: {
      capacity: { cpu, memory, pods: '110' }, allocatable: { cpu, memory, pods: '110' },
      addresses: [{ type: 'InternalIP', address: ip }, { type: 'Hostname', address: name }],
      nodeInfo: { kubeletVersion: ready ? 'v1.37.4' : 'v1.37.4', operatingSystem: 'linux', architecture: 'amd64', containerRuntimeVersion: 'containerd://1.7.24', osImage: 'Debian GNU/Linux 12 (bookworm)' },
      conditions: [{ type: 'Ready', status: ready ? 'True' : 'False', reason: ready ? 'KubeletReady' : 'KubeletNotReady', message: ready ? 'kubelet is posting ready status' : 'kubelet has not posted ready status' }],
    },
  }));
}

function makePods(deployments) {
  const nodes = ['lke312451-501-4df617', 'lke312451-501-4e1506', 'lke312451-501-4e33f5', 'lke312451-502-4e52e4', 'lke312451-502-4e71d3', 'lke312451-503-4e90c2'];
  const pods = [];
  let ip = 20;
  for (const d of deployments) {
    const count = d.spec.replicas;
    for (let i = 0; i < count; i++) {
      const pending = d.metadata.name === 'image-puller' || (d.metadata.name === 'worker' && i === count - 1);
      const suffix = d.metadata.name === 'api-gateway' && i === 0 ? '2xqk7' : `${(i + 1).toString(36)}${d.metadata.name.slice(0, 2)}7k${i}`;
      const name = `${d.metadata.name}-7d9f9b5c8f-${suffix}`;
      const nodeName = nodes[(ip + i) % nodes.length];
      const app = d.metadata.name;
      pods.push({
        apiVersion: 'v1', kind: 'Pod', metadata: meta(name, d.metadata.namespace, { ...d.spec.template.metadata.labels, 'pod-template-hash': '7d9f9b5c8f' }, { ownerReferences: [{ apiVersion: 'apps/v1', kind: 'ReplicaSet', name: `${app}-7d9f9b5c8f`, uid: 'uid-rs-' + app, controller: true, blockOwnerDeletion: true }] }),
        spec: { nodeName: pending ? undefined : nodeName, containers: d.spec.template.spec.containers.map(c => ({ ...c, imagePullPolicy: 'IfNotPresent' })), serviceAccountName: 'default', restartPolicy: 'Always', ...(pending && app === 'worker' ? { nodeSelector: { workload: 'gpu' } } : {}) },
        status: pending
          ? { phase: 'Pending', qosClass: 'Burstable', conditions: [{ type: 'PodScheduled', status: 'False', reason: app === 'image-puller' ? 'Unschedulable' : 'Unschedulable', message: '0/7 nodes are available: 3 Insufficient cpu.' }], containerStatuses: [{ name: app, ready: false, restartCount: 0, image: d.spec.template.spec.containers[0].image, state: { waiting: { reason: 'ContainerCreating' } } }] }
          : { phase: 'Running', podIP: `10.244.1.${ip + i + 1}`, hostIP: '192.168.130.11', qosClass: 'Burstable', startTime: CREATED, conditions: [{ type: 'Ready', status: 'True' }, { type: 'ContainersReady', status: 'True' }, { type: 'Initialized', status: 'True' }], containerStatuses: [{ name: app, ready: true, started: true, restartCount: 0, image: d.spec.template.spec.containers[0].image, containerID: 'containerd://' + name, state: { running: { startedAt: CREATED } } }] },
      });
      ip++;
    }
  }
  return pods;
}

function makeEvents() {
  return [
    { reason: 'ScalingReplicaSet', message: 'Scaled up replica set worker-7c9f to 1', type: 'Normal', involvedObject: { kind: 'Deployment', namespace: 'prod', name: 'worker' }, lastTimestamp: CREATED, count: 1 },
    { reason: 'FailedScheduling', message: '0/7 nodes are available: 3 Insufficient cpu.', type: 'Warning', involvedObject: { kind: 'Pod', namespace: 'staging', name: 'image-puller-7d9f9b5c8f-1im7k0' }, lastTimestamp: timestampNow(), count: 9 },
    { reason: 'ProvisioningFailed', message: 'waiting for a volume to be created, either by external provisioner linodebs.csi.linode.com or manually created by system administrator', type: 'Warning', involvedObject: { kind: 'PersistentVolumeClaim', namespace: 'staging', name: 'uploads-staging' }, lastTimestamp: timestampNow(), count: 4 },
    { reason: 'Scheduled', message: 'Successfully assigned prod/api-gateway to lke312451-501-4e1506', type: 'Normal', involvedObject: { kind: 'Pod', namespace: 'prod', name: 'api-gateway-7d9f9b5c8f-2xqk7' }, lastTimestamp: CREATED, count: 1 },
  ].map((e, i) => ({ apiVersion: 'v1', kind: 'Event', metadata: meta(`event-${i + 1}`, e.involvedObject.namespace, {}, { creationTimestamp: e.lastTimestamp }), ...e }));
}

function richStore() {
  const deployments = [
    deployment({ name: 'api-gateway', ns: 'prod', replicas: 3, ready: 3, image: 'ghcr.io/acme/api:v2.4.1', available: true, labels: { tier: 'api' }, env: [{ name: 'DB_HOST', value: 'postgres.data.svc.cluster.local' }, { name: 'LOG_LEVEL', value: 'info' }] }),
    deployment({ name: 'worker', ns: 'prod', replicas: 3, ready: 2, image: 'ghcr.io/acme/worker:v1.8.0', available: false, progressing: true }),
    deployment({ name: 'frontend', ns: 'prod', replicas: 2, ready: 2, image: 'nginx:1.27-alpine', available: true }),
    deployment({ name: 'orders-api', ns: 'prod', replicas: 4, ready: 4, image: 'ghcr.io/acme/orders:v3.2.0', available: true, labels: { tier: 'api' } }),
    deployment({ name: 'payments-worker', ns: 'data', replicas: 2, ready: 2, image: 'ghcr.io/acme/payments:v1.4.2', available: true, labels: { env: 'prod' } }),
    deployment({ name: 'image-puller', ns: 'staging', replicas: 1, ready: 0, image: 'ghcr.io/acme/image-sync:v0.9.4', available: false, progressing: true, labels: { env: 'staging' } }),
  ];
  const pods = makePods(deployments);
  // Use the exact pending image-puller name referenced in the overview / event fixture.
  const puller = pods.find(p => p.metadata.name.startsWith('image-puller-'));
  if (puller) puller.metadata.name = 'image-puller-7d9f9b5c8f-1im7k0';
  const services = [
    service({ name: 'api-gateway', ns: 'prod', clusterIP: '10.96.142.18', ports: [{ name: 'http', port: 80, targetPort: 8080 }], selector: { app: 'api-gateway' } }),
    service({ name: 'api-gateway-lb', ns: 'prod', type: 'LoadBalancer', clusterIP: '10.96.44.12', externalIP: '172.104.88.31', ports: [{ name: 'https', port: 443, targetPort: 8443 }], selector: { app: 'api-gateway' } }),
    service({ name: 'postgres', ns: 'data', clusterIP: '10.96.51.7', ports: [{ name: 'postgres', port: 5432, targetPort: 5432 }], selector: { app: 'postgres' } }),
    service({ name: 'redis-headless', ns: 'data', clusterIP: 'None', ports: [{ name: 'redis', port: 6379, targetPort: 6379 }], selector: { app: 'redis' } }),
    service({ name: 'metrics-nodeport', ns: 'staging', type: 'NodePort', clusterIP: '10.96.31.44', ports: [{ name: 'metrics', port: 9090, targetPort: 9090, nodePort: 30090 }], selector: { app: 'metrics' } }),
    service({ name: 'kubernetes', ns: 'default', clusterIP: '10.96.0.1', ports: [{ name: 'https', port: 443, targetPort: 6443 }], selector: {}, labels: { component: 'apiserver' } }),
  ];
  const claims = [
    pvc({ name: 'postgres-data', ns: 'data', size: '20Gi', phase: 'Bound', volumeName: 'pv-postgres-data' }),
    pvc({ name: 'redis-data', ns: 'data', size: '10Gi', phase: 'Bound', volumeName: 'pv-redis-data' }),
    pvc({ name: 'uploads-staging', ns: 'staging', size: '50Gi', phase: 'Pending' }),
  ];
  const namespaces = ['default', 'kube-system', 'prod', 'data', 'staging'].map(n => ({ apiVersion: 'v1', kind: 'Namespace', metadata: meta(n, undefined, n === 'prod' ? { 'env': 'prod' } : {}), status: { phase: 'Active' } }));
  const nodes = makeNodes();
  const pvs = [
    { metadata: meta('pv-postgres-data', undefined, {}, { finalizers: ['kubernetes.io/pv-protection'] }), spec: { capacity: { storage: '20Gi' }, accessModes: ['ReadWriteOnce'], storageClassName: 'linode-block-storage-retain', persistentVolumeReclaimPolicy: 'Retain', claimRef: { namespace: 'data', name: 'postgres-data' }, csi: { driver: 'linodebs.csi.linode.com' } }, status: { phase: 'Bound' } },
    { metadata: meta('pv-redis-data', undefined, {}, { finalizers: ['kubernetes.io/pv-protection'] }), spec: { capacity: { storage: '10Gi' }, accessModes: ['ReadWriteOnce'], storageClassName: 'linode-block-storage-retain', persistentVolumeReclaimPolicy: 'Retain', claimRef: { namespace: 'data', name: 'redis-data' }, csi: { driver: 'linodebs.csi.linode.com' } }, status: { phase: 'Bound' } },
  ].map(o => ({ apiVersion: 'v1', kind: 'PersistentVolume', ...o }));
  const storageclasses = [{ apiVersion: 'storage.k8s.io/v1', kind: 'StorageClass', metadata: meta('linode-block-storage-retain'), provisioner: 'linodebs.csi.linode.com', reclaimPolicy: 'Retain', volumeBindingMode: 'WaitForFirstConsumer', allowVolumeExpansion: true }];
  const statefulsets = [
    { apiVersion: 'apps/v1', kind: 'StatefulSet', metadata: meta('postgres', 'data', { app: 'postgres' }), spec: { replicas: 1, serviceName: 'postgres' }, status: { replicas: 1, readyReplicas: 1, currentReplicas: 1, updatedReplicas: 1 } },
    { apiVersion: 'apps/v1', kind: 'StatefulSet', metadata: meta('redis', 'data', { app: 'redis' }), spec: { replicas: 1, serviceName: 'redis-headless' }, status: { replicas: 1, readyReplicas: 1, currentReplicas: 1, updatedReplicas: 1 } },
  ];
  const daemonsets = ['node-exporter', 'cilium'].map((name, i) => ({ apiVersion: 'apps/v1', kind: 'DaemonSet', metadata: meta(name, 'kube-system', { app: name }), spec: { selector: { matchLabels: { app: name } }, template: { metadata: { labels: { app: name } }, spec: { containers: [{ name, image: i ? 'quay.io/cilium/cilium:v1.16.4' : 'quay.io/prometheus/node-exporter:v1.8.2' }] } } }, status: { desiredNumberScheduled: 7, currentNumberScheduled: 7, numberReady: i ? 7 : 6, updatedNumberScheduled: 7, numberAvailable: i ? 7 : 6 } }));
  const jobs = ['migrate-2026-12-20', 'backup-postgres'].map((name, i) => ({ apiVersion: 'batch/v1', kind: 'Job', metadata: meta(name, i ? 'data' : 'prod', { app: name }), spec: { completions: 1, parallelism: 1 }, status: { succeeded: 1, active: 0, failed: 0, startTime: CREATED, completionTime: CREATED } }));
  const cronjobs = ['nightly-backup', 'report-rollup'].map((name, i) => ({ apiVersion: 'batch/v1', kind: 'CronJob', metadata: meta(name, i ? 'data' : 'prod', { app: name }), spec: { schedule: i ? '15 2 * * *' : '0 1 * * *', suspend: false }, status: { lastScheduleTime: CREATED, active: [] } }));
  const ingresses = [{ apiVersion: 'networking.k8s.io/v1', kind: 'Ingress', metadata: meta('api-gateway', 'prod', { app: 'api-gateway' }), spec: { ingressClassName: 'nginx', rules: [{ host: 'api.example.test', http: { paths: [{ path: '/', pathType: 'Prefix', backend: { service: { name: 'api-gateway', port: { number: 80 } } } }] } }], tls: [{ hosts: ['api.example.test'], secretName: 'api-gateway-tls' }] } }];
  const configmaps = [{ apiVersion: 'v1', kind: 'ConfigMap', metadata: meta('api-gateway-config', 'prod'), data: { LOG_LEVEL: 'info', DB_HOST: 'postgres.data.svc.cluster.local' } }];
  const secrets = [{ apiVersion: 'v1', kind: 'Secret', metadata: meta('api-gateway-tls', 'prod'), type: 'kubernetes.io/tls', data: { 'tls.crt': 'ZHVtbXk=', 'tls.key': 'ZHVtbXk=' } }, { apiVersion: 'v1', kind: 'Secret', metadata: meta('postgres-credentials', 'data'), type: 'Opaque', data: { password: 'ZHVtbXk=' } }];
  return {
    namespaces, nodes, events: makeEvents(), deployments, pods, services, pvc: claims, pv: pvs, storageclasses, statefulsets, daemonsets,
    jobs, cronjobs, ingresses, configmaps, secrets,
  };
}

export function createKubeMock() {
  const stores = new Map();
  const rich = () => { const s = richStore(); return s; };
  function storeFor(clusterId) {
    if (String(clusterId) === '312451') { if (!stores.has(clusterId)) stores.set(clusterId, rich()); return stores.get(clusterId); }
    if (!stores.has(clusterId)) stores.set(clusterId, { namespaces: ['default', 'kube-system', 'prod', 'data'].map(n => ({ apiVersion: 'v1', kind: 'Namespace', metadata: meta(n), status: { phase: 'Active' } })), nodes: [], events: [], deployments: [], pods: [], services: [], pvc: [], pv: [], storageclasses: [], statefulsets: [], daemonsets: [], jobs: [], cronjobs: [], ingresses: [], configmaps: [], secrets: [] });
    return stores.get(clusterId);
  }
  const pluralToKey = { persistentvolumeclaims: 'pvc', persistentvolumes: 'pv', storageclasses: 'storageclasses', deployments: 'deployments', statefulsets: 'statefulsets', daemonsets: 'daemonsets', pods: 'pods', jobs: 'jobs', cronjobs: 'cronjobs', services: 'services', ingresses: 'ingresses', configmaps: 'configmaps', secrets: 'secrets', namespaces: 'namespaces', nodes: 'nodes', events: 'events' };
  const kindInfo = {
    pvc: ['v1', 'PersistentVolumeClaim'], pv: ['v1', 'PersistentVolume'], storageclasses: ['storage.k8s.io/v1', 'StorageClass'], deployments: ['apps/v1', 'Deployment'], statefulsets: ['apps/v1', 'StatefulSet'], daemonsets: ['apps/v1', 'DaemonSet'], pods: ['v1', 'Pod'], jobs: ['batch/v1', 'Job'], cronjobs: ['batch/v1', 'CronJob'], services: ['v1', 'Service'], ingresses: ['networking.k8s.io/v1', 'Ingress'], configmaps: ['v1', 'ConfigMap'], secrets: ['v1', 'Secret'], namespaces: ['v1', 'Namespace'], nodes: ['v1', 'Node'], events: ['v1', 'Event'],
  };
  const fail = (status, reason, message, details) => ({ status, body: { kind: 'Status', apiVersion: 'v1', metadata: {}, status: 'Failure', message, reason, ...(details ? { details } : {}), code: status } });
  const ok = (status, body) => ({ status, body });
  function parsePath(rest) {
    let i = 0; const group = rest[0] === 'apis' ? rest[1] : 'core'; if (rest[0] === 'apis') i = 3; else if (rest[0] === 'api') i = 2; else return null;
    let namespace = null;
    if (rest[i] === 'namespaces' && rest[i + 2] !== undefined) { namespace = rest[i + 1]; i += 2; }
    const plural = rest[i]; const name = rest[i + 1] || null; const action = rest[i + 2] || null;
    return { group, namespace, key: pluralToKey[plural], plural, name, action, tail: rest.slice(i + 3) };
  }
  function listItems(db, key, namespace) { return (db[key] || []).filter(o => !namespace || o.metadata?.namespace === namespace); }
  function cleanForReturn(o) { return structuredClone(o); }
  // The mock only enables Secret writes for TLS secrets created by the platform certificate flow.
  // Existing secrets (including the Opaque seed) remain read-only so a wrong name can never clobber them.
  function tlsSecretWriteProblem(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return fail(400, 'BadRequest', 'Secret body must be an object');
    if (input.type !== 'kubernetes.io/tls') return fail(400, 'BadRequest', 'mock only allows writing type=kubernetes.io/tls Secrets');
    if (input.stringData !== undefined) return fail(400, 'BadRequest', 'TLS Secret writes must use base64 data (stringData is not enabled in the mock)');
    const data = input.data;
    if (!data || typeof data !== 'object' || !isBase64(data['tls.crt']) || !isBase64(data['tls.key'])) return fail(400, 'BadRequest', 'TLS Secret requires base64 data["tls.crt"] and data["tls.key"]');
    return null;
  }
  function handle(method, clusterId, rest, query, body, token) {
    if (token !== 'mock-kube-token') return fail(401, 'Unauthorized', 'Unauthorized');
    const parsed = parsePath(rest);
    if (!parsed || !parsed.key) return fail(404, 'NotFound', 'the server could not find the requested resource');
    const db = storeFor(clusterId); const { key, namespace, name, action, plural } = parsed;
    if (name === 'log' || action === 'log') { /* handled below via name/path parse; not reached normally */ }
    if (!name) {
      if (method === 'GET') return ok(200, { apiVersion: 'v1', kind: 'List', metadata: { resourceVersion: rv }, items: listItems(db, key, namespace).map(cleanForReturn) });
      if (method === 'POST') {
        const input = body && typeof body === 'object' ? structuredClone(body) : {};
        const nm = input.metadata?.name;
        if (!nm) return fail(422, 'Invalid', 'metadata.name is required');
        if (key === 'secrets') { const problem = tlsSecretWriteProblem(input); if (problem) return problem; }
        if (!Array.isArray(db[key])) db[key] = [];
        if (listItems(db, key, namespace).some(x => x.metadata.name === nm)) return fail(409, 'AlreadyExists', `${key} "${nm}" already exists`, { name: nm, kind: kindInfo[key][1] });
        const [apiVersion, kind] = kindInfo[key];
        input.apiVersion = apiVersion; input.kind = kind;
        input.metadata = { ...(input.metadata || {}), name: nm, ...(namespace ? { namespace } : {}), uid: 'uid-' + Date.now() + '-' + Math.random().toString(36).slice(2), resourceVersion: '1', creationTimestamp: timestampNow() };
        if (key === 'deployments') { const r = input.spec?.replicas ?? 1; input.status ||= { replicas: r, readyReplicas: Math.min(r, 0), availableReplicas: 0, updatedReplicas: r, observedGeneration: 1, conditions: [{ type: 'Available', status: r === 0 ? 'True' : 'False', reason: r === 0 ? 'MinimumReplicasAvailable' : 'MinimumReplicasUnavailable' }, { type: 'Progressing', status: 'True', reason: 'ReplicaSetUpdated' }] }; }
        if (key === 'services') { input.spec ||= {}; if (!input.spec.clusterIP) input.spec.clusterIP = `10.96.${50 + db.services.length}.${20 + db.services.length}`; if (input.spec.type === 'LoadBalancer') input.status = { loadBalancer: { ingress: [{ ip: `172.104.${88 + db.services.length}.${31 + db.services.length}` }] } }; else input.status ||= { loadBalancer: {} }; if (input.spec.type === 'NodePort' && !input.spec.ports?.some(p => p.nodePort)) { const p = input.spec.ports?.[0]; if (p) p.nodePort = 30000 + db.services.length; } }
        if (key === 'pvc') input.status = { phase: 'Pending' };
        db[key].push(input);
        return ok(201, cleanForReturn(input));
      }
      return fail(405, 'MethodNotAllowed', 'method not allowed');
    }
    // Special subresources: deployment scale and pod log
    if (key === 'deployments' && action === 'scale') {
      const d = db.deployments.find(x => x.metadata.namespace === namespace && x.metadata.name === name);
      if (!d) return fail(404, 'NotFound', `deployments.apps "${name}" not found`);
      if (method === 'GET') return ok(200, { apiVersion: 'autoscaling/v1', kind: 'Scale', metadata: { name, namespace, resourceVersion: rv }, spec: { replicas: d.spec.replicas }, status: { replicas: d.spec.replicas } });
      if (method === 'PATCH' || method === 'PUT') {
        const n = Number(body?.spec?.replicas);
        if (!Number.isInteger(n) || n < 0) return fail(422, 'Invalid', 'spec.replicas must be a non-negative integer');
        d.spec.replicas = n; d.status.replicas = n; d.status.readyReplicas = Math.min(n, d.status.readyReplicas || 0); d.status.availableReplicas = d.status.readyReplicas; d.metadata.resourceVersion = String(Number(rv) + 1);
        return ok(200, { apiVersion: 'autoscaling/v1', kind: 'Scale', metadata: { name, namespace, resourceVersion: rv }, spec: { replicas: n }, status: { replicas: n } });
      }
    }
    if (key === 'pods' && action === 'log' || (key === 'pods' && parsed.plural === 'pods' && name && rest[rest.length - 1] === 'log' && false)) {
      const pod = db.pods.find(x => x.metadata.namespace === namespace && x.metadata.name === name);
      if (!pod) return fail(404, 'NotFound', `pods "${name}" not found`);
      const waiting = pod.status?.phase !== 'Running';
      if (waiting) return fail(400, 'BadRequest', 'container is waiting to start: ContainerCreating');
      const container = query.container || pod.spec?.containers?.[0]?.name || 'main';
      if (!pod.spec?.containers?.some(c => c.name === container)) return fail(400, 'BadRequest', `container ${container} is not valid for pod ${name}`);
      const lines = kubeLogs(name, container, query.tailLines, query.timestamps !== 'false');
      return { status: 200, raw: true, body: lines };
    }
    // Pod log path arrives as .../pods/:namespace/:name/log because the namespace segment in the
    // Kubernetes API sits before the resource, so parsePath's action is null for the real route.
    // The BFF uses the canonical path /api/v1/namespaces/{ns}/pods/{name}/log; check the raw tail.
    if (key === 'pods' && rest[rest.length - 1] === 'log') {
      const ns = parsed.namespace || rest[rest.indexOf('pods') - 1]; const nm = rest[rest.indexOf('pods') + 1]; const pod = db.pods.find(x => x.metadata.namespace === ns && x.metadata.name === nm);
      if (!pod) return fail(404, 'NotFound', `pods "${nm}" not found`);
      if (pod.status?.phase !== 'Running') return fail(400, 'BadRequest', 'container is waiting to start: ContainerCreating');
      const container = query.container || pod.spec?.containers?.[0]?.name || 'main';
      if (!pod.spec?.containers?.some(c => c.name === container)) return fail(400, 'BadRequest', `container ${container} is not valid for pod ${nm}`);
      return { status: 200, raw: true, body: kubeLogs(nm, container, query.tailLines, query.timestamps !== 'false') };
    }
    const item = listItems(db, key, namespace).find(x => x.metadata.name === name);
    if (!item) return fail(404, 'NotFound', `${key} "${name}" not found`);
    if (method === 'GET') return ok(200, cleanForReturn(item));
    if (method === 'DELETE') {
      db[key] = db[key].filter(x => x !== item);
      return ok(200, { kind: 'Status', apiVersion: 'v1', metadata: {}, status: 'Success', details: { name, group: '', kind: kindInfo[key][1] } });
    }
    if (method === 'PATCH' || method === 'PUT') {
      const patch = body && typeof body === 'object' ? body : {};
      if (key === 'secrets') {
        if (method === 'PATCH') return fail(405, 'MethodNotAllowed', 'Secret PATCH is not enabled in the mock; use PUT on a kubernetes.io/tls Secret');
        if (item.type !== 'kubernetes.io/tls') return fail(409, 'Conflict', `Secret "${name}" has immutable type ${item.type || 'Opaque'}; the mock only updates kubernetes.io/tls Secrets`);
        const problem = tlsSecretWriteProblem(patch); if (problem) return problem;
        if (item.immutable === true) return fail(422, 'Invalid', 'field is immutable');
        const rv = patch.metadata?.resourceVersion;
        if (rv && String(rv) !== String(item.metadata.resourceVersion)) return fail(409, 'Conflict', `Operation cannot be fulfilled on secrets "${name}": the object has been modified; please apply your changes to the latest version and try again`);
        const replacement = { ...item, ...structuredClone(patch) };
        replacement.apiVersion = item.apiVersion; replacement.kind = item.kind;
        replacement.metadata = { ...item.metadata, ...(patch.metadata || {}), name: item.metadata.name, namespace: item.metadata.namespace, resourceVersion: String(Number(item.metadata.resourceVersion || 0) + 1) };
        delete replacement.status;
        for (const k of Object.keys(item)) delete item[k];
        Object.assign(item, replacement);
        return ok(200, item);
      }
      if (method === 'PATCH' && key === 'deployments' && patch.spec?.template?.metadata?.annotations) {
        item.spec.template.metadata.annotations = { ...(item.spec.template.metadata.annotations || {}), ...patch.spec.template.metadata.annotations };
        item.status.conditions = item.status.conditions.map(c => c.type === 'Progressing' ? { ...c, status: 'True', reason: 'ReplicaSetUpdated' } : c);
        item.metadata.resourceVersion = String(Number(rv) + 1);
        return ok(200, item);
      }
      if (method === 'PATCH' && key === 'deployments' && patch.spec?.paused !== undefined) { item.spec.paused = !!patch.spec.paused; return ok(200, item); }
      Object.assign(item, deepMerge(item, patch));
      return ok(200, item);
    }
    return fail(405, 'MethodNotAllowed', 'method not allowed');
  }

  function kubeLogs(podName, container, tailLines = 200, timestamps = true) {
    const now = new Date(); const h = now.getHours(), m = now.getMinutes();
    const base = [
      'api-gateway v2.4.1 starting go=1.24.2 cpus=4',
      'loaded config from env profile=prod region=ap-northeast',
      'connected to postgres 10.96.51.7:5432 pool=10/10',
      'connected to redis 10.96.83.24:6379 pool=5/5',
      'server listening on :8080 readiness=/healthz',
      'GET /healthz 200 2ms',
      'GET /v1/orders 200 48ms req=7f1c user=u_2041',
      'POST /v1/orders 201 112ms req=7f1d user=u_1182',
      'WARN slow query 412ms SELECT orders WHERE customer_id = $1',
      'GET /v1/orders/8492 200 19ms req=7f1e',
      'GET /healthz 200 1ms',
      'POST /v1/orders 201 96ms req=7f1f user=u_0876',
      'cache hit key=customer:1182 ttl=237s',
      'WARN upstream latency high payments.internal:8443 318ms',
      'GET /v1/orders?status=open 200 71ms req=7f20',
      `readiness probe /healthz → 200 kubelet 10.244.1.1`,
      'GET /v1/orders/8511 200 22ms req=7f21',
      'GET /metrics 200 3ms scrape=prometheus',
      'POST /v1/orders 201 104ms req=7f22',
      'GET /healthz 200 1ms',
    ];
    const n = Math.max(1, Math.min(Number(tailLines) || 200, 2000));
    const use = Array.from({ length: n }, (_, i) => {
      const line = base[i % base.length];
      const lvl = line.startsWith('WARN') ? 'WARN' : 'INFO';
      const msg = lvl === 'WARN' ? line.slice(5) : line;
      const sec = String(1 + (i % 50)).padStart(2, '0');
      const ts = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${sec}.${String(100 + i).slice(-3)}`;
      return `${timestamps ? ts + ' ' : ''}${lvl} ${msg}`;
    });
    return use.join('\n') + '\n';
  }
  return { handle, storeFor, _internals: { richStore } };
}
