// Fake Linode API for manual/UI testing (no real account needed):
//   node test/mock-api.js            (listens on 127.0.0.1:18999)
//   LINODE_API_URL=http://127.0.0.1:18999 node server/index.js
// Token conventions:
//   contains "dev"    -> 测试 dataset;  contains "global" -> 海外 dataset;  otherwise -> 生产 dataset
//   ends with "bad"   -> 401 Invalid Token everywhere
//   ends with "nonb"  -> scopes without nodebalancers (NodeBalancer endpoints return 401)
//   ends with "rovol" -> volumes:read_only
//   ends with "rolin" -> linodes:read_only (placement group write endpoints return 401)
// Placement-group test hooks (optional): MOCK_PG_REJECT_ASSIGN_IDS / MOCK_PG_REJECT_ASSIGN_LABELS
// make assign fail for chosen groups so partial-success UI / API flows can be verified.
import http from 'node:http';
import crypto from 'node:crypto';
import { createKubeMock } from './mock-kube.js';
import { normalizeRuleSetInput, normalizeTags, validateFirewallLabel } from '../web/firewall.js';
import { parseIpv4Cidr } from '../server/linode.js';
import { validateVpcInput, VPC_DEFAULT_RANGES } from '../server/vpcs.js';
import { validateDomainCreate, validateDomainUpdate, validateRecordInput } from '../server/domains.js';

const kubeMock = createKubeMock();

const now = '2025-06-14T09:21:00';
const spec = (vcpus, memory, disk, transfer) => ({ vcpus, memory, disk, transfer });
const inst = (id, label, status, region, type, ipv4, image, s, extra = {}) => ({
  id, label, status, region, type, ipv4, ipv6: `2400:8902::f03c:94ff:fe1a:${id.toString(16)}/128`, image, specs: s,
  tags: [], created: now, updated: now, backups: { enabled: false, last_successful: null }, hypervisor: 'kvm', ...extra,
});
const isPrivateIPv4 = ip => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(String(ip || ''));
// NodeBalancer returns the leaf's SHA-1 fingerprint in ssl_fingerprint.  Derive
// the same value in the mock so certificate-usage reconciliation can be tested.
function sslFingerprintFromPem(pem) {
  try {
    const m = String(pem || '').match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/);
    if (!m) return 'mock-cert';
    const leaf = new crypto.X509Certificate(m[0]);
    return crypto.createHash('sha1').update(leaf.raw).digest('hex').toUpperCase().match(/../g).join(':');
  } catch { return 'mock-cert'; }
}
const vol = (id, label, size, region, linode_id, linode_label, status = 'active', extra = {}) => ({
  id, label, size, region, linode_id, linode_label, status, filesystem_path: `/dev/disk/by-id/scsi-0Linode_Volume_${label}`,
  tags: [], created: now, updated: now, hardware_type: 'nvme', encryption: 'enabled', ...extra,
});
const nb = (id, label, region, ipv4, host, throttle, total, type = 'common') => ({
  id, label, region, ipv4, ipv6: '2400:8902::99', hostname: host, client_conn_throttle: throttle, type,
  transfer: { in: total * 0.3, out: total * 0.7, total }, tags: [], created: now, updated: now,
});

const data = {
  a: {
    instances: [
      inst(101, 'web-prod-01', 'running', 'ap-northeast', 'g6-standard-2', ['172.104.88.21', '192.168.130.11'], 'linode/ubuntu24.04', spec(2, 4096, 81920, 4000), { tags: ['web', 'prod'] }),
      inst(102, 'web-prod-02', 'running', 'ap-northeast', 'g6-standard-2', ['172.104.88.22', '192.168.130.12'], 'linode/ubuntu24.04', spec(2, 4096, 81920, 4000), { tags: ['web', 'prod'] }),
      inst(103, 'db-master', 'running', 'ap-northeast', 'g6-dedicated-4', ['172.104.90.5', '192.168.130.20'], 'linode/debian12', spec(4, 8192, 163840, 5000), { tags: ['db', 'prod'], backups: { enabled: true, last_successful: '2026-11-30T03:12:00' } }),
      inst(104, 'cache-redis', 'offline', 'ap-northeast', 'g6-standard-1', ['172.104.90.9', '192.168.130.21'], 'linode/debian12', spec(1, 2048, 51200, 2000)),
      inst(105, 'jkt-edge-01', 'running', 'id-cgk', 'g6-standard-2', ['103.3.60.21'], 'linode/ubuntu24.04', spec(2, 4096, 81920, 4000), { tags: ['edge'] }),
    ],
    nodebalancers: [
      nb(301, 'lb-web-prod', 'ap-northeast', '139.162.80.10', 'nb-139-162-80-10.tokyo2.nodebalancer.linode.com', 0, 53965),
      nb(302, 'lb-api-internal', 'ap-northeast', '139.162.80.44', 'nb-139-162-80-44.tokyo2.nodebalancer.linode.com', 10, 18739, 'premium'),
    ],
    configs: {
      301: [
        { id: 1, port: 443, protocol: 'https', algorithm: 'roundrobin', stickiness: 'http_cookie', check: 'http', check_path: '/healthz' },
        { id: 2, port: 80, protocol: 'http', algorithm: 'leastconn', stickiness: 'none', check: 'connection' },
      ],
      302: [{ id: 3, port: 8443, protocol: 'tcp', algorithm: 'roundrobin', stickiness: 'table', check: 'connection' }],
    },
    nodes: {
      1: [
        { id: 11, label: 'web-prod-01', address: '192.168.130.11:80', weight: 100, mode: 'accept', status: 'UP' },
        { id: 12, label: 'web-prod-02', address: '192.168.130.12:80', weight: 100, mode: 'accept', status: 'UP' },
        { id: 13, label: 'web-prod-03', address: '192.168.130.13:80', weight: 50, mode: 'drain', status: 'DOWN' },
      ],
      2: [
        { id: 21, label: 'web-prod-01', address: '192.168.130.11:80', weight: 100, mode: 'accept', status: 'UP' },
        { id: 22, label: 'web-prod-02', address: '192.168.130.12:80', weight: 100, mode: 'accept', status: 'UP' },
      ],
      3: [
        { id: 31, label: 'db-master', address: '192.168.130.20:8443', weight: 100, mode: 'accept', status: 'UP' },
      ],
    },
    volumes: [
      vol(401, 'pg-data', 200, 'ap-northeast', 103, 'db-master'),
      vol(402, 'pg-wal', 50, 'ap-northeast', 103, 'db-master'),
      vol(403, 'static-assets', 100, 'ap-northeast', 101, 'web-prod-01'),
      vol(404, 'backup-vol', 100, 'ap-northeast', null, null),
    ],
  },
  b: {
    instances: [
      inst(201, 'staging-api', 'running', 'ap-south', 'g6-standard-1', ['139.162.12.40'], 'linode/ubuntu22.04', spec(1, 2048, 51200, 2000)),
      inst(202, 'ci-runner', 'offline', 'ap-south', 'g6-nanode-1', ['139.162.12.77'], 'linode/alpine3.20', spec(1, 1024, 25600, 1000)),
      inst(203, 'staging-worker-01', 'running', 'ap-south', 'g6-standard-1', ['139.162.12.41'], 'linode/ubuntu24.04', spec(1, 2048, 51200, 2000)),
      inst(204, 'staging-worker-02', 'running', 'ap-south', 'g6-standard-1', ['139.162.12.42'], 'linode/ubuntu24.04', spec(1, 2048, 51200, 2000)),
      inst(205, 'staging-worker-03', 'running', 'ap-south', 'g6-standard-1', ['139.162.12.43'], 'linode/ubuntu24.04', spec(1, 2048, 51200, 2000)),
      inst(206, 'staging-worker-04', 'running', 'ap-south', 'g6-standard-1', ['139.162.12.44'], 'linode/ubuntu24.04', spec(1, 2048, 51200, 2000)),
    ],
    nodebalancers: [], configs: {}, nodes: {},
    volumes: [vol(405, 'ci-cache', 40, 'ap-south', null, null)],
  },
  c: {
    instances: [
      inst(301, 'eu-gateway', 'running', 'eu-central', 'g6-standard-4', ['45.79.230.14', '192.168.200.5'], 'linode/rocky9', spec(4, 8192, 163840, 5000)),
      inst(302, 'us-edge-01', 'running', 'us-east', 'g6-standard-2', ['45.33.101.8', '192.168.140.8'], 'linode/ubuntu24.04', spec(2, 4096, 81920, 4000)),
      inst(303, 'us-backup', 'offline', 'us-east', 'g6-standard-1', ['45.33.101.9'], 'linode/debian12', spec(1, 2048, 51200, 2000)),
      inst(305, 'gru-cache-01', 'running', 'br-gru', 'g6-standard-2', ['172.233.0.21'], 'linode/ubuntu24.04', spec(2, 4096, 81920, 4000)),
    ],
    nodebalancers: [
      nb(303, 'lb-eu', 'eu-central', '45.79.240.3', 'nb-45-79-240-3.frankfurt.nodebalancer.linode.com', 0, 8090),
      nb(304, 'lb-us-edge', 'us-east', '45.33.110.7', 'nb-45-33-110-7.newark.nodebalancer.linode.com', 5, 410),
    ],
    configs: {
      303: [{ id: 4, port: 443, protocol: 'https', algorithm: 'roundrobin', stickiness: 'none', check: 'http', check_path: '/' }],
      304: [{ id: 5, port: 80, protocol: 'http', algorithm: 'source', stickiness: 'source_ip', check: 'connection' }],
    },
    nodes: {
      4: [{ id: 41, label: 'eu-gateway', address: '192.168.200.5:443', weight: 100, mode: 'accept', status: 'UP' }],
      5: [
        { id: 51, label: 'us-edge-01', address: '192.168.140.8:80', weight: 100, mode: 'accept', status: 'DOWN' },
        { id: 52, label: 'us-edge-02', address: '192.168.140.9:80', weight: 100, mode: 'accept', status: 'DOWN' },
      ],
    },
    volumes: [vol(406, 'eu-logs', 350, 'eu-central', null, null)],
  },
};

// ---- Reserved IPs and Domains / DNS Manager ----
const NS_HOSTS = ['ns1.linode.com', 'ns2.linode.com', 'ns3.linode.com', 'ns4.linode.com', 'ns5.linode.com'];
const ripGateway = address => address.split('.').slice(0, 3).join('.') + '.1';
const ripEntity = (type, id, label) => ({ id, type, label, url: type === 'linode' ? `/v4/linode/instances/${id}` : type === 'nodebalancer' ? `/v4/nodebalancers/${id}` : `/v4/vpc/natgateways/${id}` });
const reservedIp = (address, region, tags, entity = null, extra = {}) => ({
  address, region, tags: tags || [], gateway: ripGateway(address), subnet_mask: '255.255.255.0', prefix: 24,
  type: 'ipv4', public: true, reserved: true, rdns: '', linode_id: entity?.type === 'linode' ? entity.id : null,
  interface_id: null, vpc_nat_1_1: null, assigned_entity: entity, ...extra,
});
for (const [key, rows] of Object.entries({
  a: [
    reservedIp('203.0.113.40', 'ap-northeast', ['web', 'frontend'], ripEntity('linode', 101, 'web-prod-01'), { rdns: 'web.example.org' }),
    reservedIp('203.0.113.41', 'ap-northeast', ['ha', 'lb'], ripEntity('nodebalancer', 301, 'lb-web-prod')),
    reservedIp('203.0.113.42', 'ap-northeast', ['spare', 'cutover']),
  ],
  b: [
    reservedIp('192.0.2.80', 'ap-south', ['staging'], ripEntity('linode', 201, 'staging-api'), { rdns: 'api.staging.example.org' }),
    reservedIp('192.0.2.81', 'ap-south', ['staging', 'db']),
  ],
  c: [
    reservedIp('198.51.100.32', 'eu-central', ['edge', 'prod'], ripEntity('nodebalancer', 303, 'lb-eu')),
    reservedIp('198.51.100.33', 'eu-central', ['dr']),
  ],
})) data[key].reservedIps = rows;

const DOMAIN_TS = '2026-12-26T22:06:00';
let nextDomainId = 482300, nextRecordId = 900000, nextReservedSeq = 100;
const mkDomain = (key, id, domain, type, status, ttl_sec, extra = {}) => ({
  id, domain, type, status, ttl_sec, refresh_sec: extra.refresh_sec ?? 14400, retry_sec: extra.retry_sec ?? 14400, expire_sec: extra.expire_sec ?? 1209600,
  soa_email: extra.soa_email ?? null, master_ips: extra.master_ips ?? [], axfr_ips: extra.axfr_ips ?? [], group: null,
  description: extra.description ?? null, tags: extra.tags ?? [],
});
const recordSeed = (type, name, target, extra = {}) => ({
  type, name, target, priority: extra.priority ?? null, weight: extra.weight ?? null, port: extra.port ?? null,
  protocol: extra.protocol ?? null, service: extra.service ?? null, tag: extra.tag ?? null, ttl_sec: extra.ttl_sec ?? 3600,
});
const domainSeeds = {
  a: [
    mkDomain('a', 482001, 'lumen.example', 'master', 'active', 3600, { soa_email: 'hostmaster@lumen.example', description: 'Production web platform zone', tags: ['prod', 'web'] }),
    mkDomain('a', 482002, 'lumen-cdn.example', 'master', 'active', 300, { soa_email: 'hostmaster@lumen.example', description: 'Static assets and CDN', tags: ['cdn', 'edge'] }),
  ],
  b: [
    mkDomain('b', 482101, 'staging.example', 'master', 'active', 300, { soa_email: 'dns@staging.example', description: 'Staging environment', tags: ['staging'] }),
    mkDomain('b', 482102, 'legacy-staging.example', 'master', 'disabled', 3600, { soa_email: 'dns@staging.example', description: 'Legacy staging zone', tags: ['staging', 'legacy'] }),
  ],
  c: [
    mkDomain('c', 482201, 'edge.example', 'master', 'active', 300, { soa_email: 'dns@edge.example', description: 'Global edge zone', tags: ['edge', 'global'] }),
    mkDomain('c', 482202, 'secondary.example', 'slave', 'active', 3600, { master_ips: ['198.51.103.10'], description: 'Read-only replica', tags: ['secondary', 'dr'] }),
  ],
};
const domainBusinessSeeds = {
  482001: [
    recordSeed('A', '', '203.0.113.40'),
    recordSeed('A', 'www', '203.0.113.40', { ttl_sec: 300 }),
    recordSeed('A', 'api', '203.0.113.41'),
    recordSeed('AAAA', 'www', '2001:db8:3c4d:15::40'),
    recordSeed('CNAME', 'blog', 'lumen.example'),
    recordSeed('CNAME', 'docs', 'docs-lumen.example.net'),
    recordSeed('MX', '', 'mail.lumen.example', { priority: 10 }),
    recordSeed('MX', '', 'mail2.lumen.example', { priority: 20 }),
    recordSeed('SRV', '', 'sip.lumen.example', { service: 'sip', protocol: 'tcp', priority: 10, weight: 5, port: 5060, ttl_sec: 300 }),
    recordSeed('SRV', '', 'web-prod-01.lumen.example', { service: 'https', protocol: 'tcp', priority: 10, weight: 10, port: 443, ttl_sec: 300 }),
    recordSeed('TXT', '', 'v=spf1 include:spf.example.net -all'),
    recordSeed('TXT', '_dmarc', 'v=DMARC1; p=quarantine; rua=mailto:dmarc@lumen.example'),
    recordSeed('CAA', '', 'letsencrypt.org', { tag: 'issue' }),
    recordSeed('CAA', '', 'mailto:security@lumen.example', { tag: 'iodef' }),
  ],
  482002: [
    recordSeed('A', '', '203.0.113.42', { ttl_sec: 300 }), recordSeed('A', 'www', '203.0.113.42', { ttl_sec: 300 }),
    recordSeed('A', 'assets', '203.0.113.42', { ttl_sec: 300 }), recordSeed('CNAME', 'cdn', 'cdn-lumen.example.net', { ttl_sec: 300 }),
    recordSeed('TXT', '', 'v=spf1 -all'), recordSeed('CAA', '', 'letsencrypt.org', { tag: 'issue' }),
  ],
  482101: [
    recordSeed('A', '', '192.0.2.80', { ttl_sec: 300 }), recordSeed('A', 'www', '192.0.2.80', { ttl_sec: 300 }),
    recordSeed('A', 'api', '192.0.2.80', { ttl_sec: 300 }), recordSeed('AAAA', 'www', '2001:db8:3c4d:15::80', { ttl_sec: 300 }),
    recordSeed('CNAME', 'docs', 'docs-lumen.example.net', { ttl_sec: 300 }), recordSeed('MX', '', 'mail.staging.example', { priority: 10, ttl_sec: 300 }),
    recordSeed('TXT', '', 'v=spf1 -all', { ttl_sec: 300 }), recordSeed('TXT', '_dmarc', 'v=DMARC1; p=none', { ttl_sec: 300 }),
    recordSeed('CAA', '', 'letsencrypt.org', { tag: 'issue', ttl_sec: 300 }),
  ],
  482102: [
    recordSeed('A', '', '192.0.2.81'), recordSeed('A', 'www', '192.0.2.81'),
    recordSeed('CNAME', 'legacy', 'legacy-staging.example'), recordSeed('TXT', '', 'v=spf1 -all'),
  ],
  482201: [
    recordSeed('A', '', '198.51.100.32', { ttl_sec: 300 }), recordSeed('A', 'www', '198.51.100.32', { ttl_sec: 300 }),
    recordSeed('A', 'api', '198.51.100.32', { ttl_sec: 300 }), recordSeed('AAAA', 'www', '2001:db8:3c4d:15::32', { ttl_sec: 300 }),
    recordSeed('CNAME', 'cdn', 'cdn-edge.example.net', { ttl_sec: 300 }), recordSeed('CNAME', 'docs', 'docs-edge.example.net', { ttl_sec: 300 }),
    recordSeed('MX', '', 'mail.edge.example', { priority: 10, ttl_sec: 300 }), recordSeed('MX', '', 'mail2.edge.example', { priority: 20, ttl_sec: 300 }),
    recordSeed('TXT', '', 'v=spf1 include:spf.edge.example -all', { ttl_sec: 300 }), recordSeed('TXT', '_dmarc', 'v=DMARC1; p=quarantine', { ttl_sec: 300 }),
    recordSeed('CAA', '', 'letsencrypt.org', { tag: 'issue', ttl_sec: 300 }),
  ],
  482202: [
    recordSeed('A', '', '198.51.100.33'), recordSeed('A', 'www', '198.51.100.33'),
    recordSeed('MX', '', 'mail.edge.example', { priority: 20 }), recordSeed('TXT', '', 'v=spf1 -all'),
  ],
};
for (const [key, list] of Object.entries(domainSeeds)) {
  data[key].domains = list;
  data[key].domainRecords = {};
  for (const d of list) {
    const rows = [];
    for (const t of NS_HOSTS) rows.push({ type: 'NS', name: '', target: t, priority: null, weight: null, port: null, protocol: null, service: null, tag: null, ttl_sec: 300 });
    rows.push(...domainBusinessSeeds[d.id]);
    data[key].domainRecords[d.id] = rows.map((r, i) => ({
      id: ++nextRecordId, ...r, created: DOMAIN_TS, updated: DOMAIN_TS,
    }));
  }
}

// ---- Kubernetes (LKE): clusters, pools, nodes (nodes are also Linode instances, like the real API) ----
const TYPES = [
  { id: 'g6-nanode-1', label: 'Nanode 1GB', vcpus: 1, memory: 1024, disk: 25600, class: 'nanode', price: { hourly: 0.007, monthly: 5 } },
  { id: 'g6-standard-1', label: 'Linode 2GB', vcpus: 1, memory: 2048, disk: 51200, class: 'standard', price: { hourly: 0.018, monthly: 12 } },
  { id: 'g6-standard-2', label: 'Linode 4GB', vcpus: 2, memory: 4096, disk: 81920, class: 'standard', price: { hourly: 0.04, monthly: 29 } },
  { id: 'g6-standard-4', label: 'Linode 8GB', vcpus: 4, memory: 8192, disk: 163840, class: 'standard', price: { hourly: 0.08, monthly: 58 } },
  { id: 'g7-highmem-2', label: 'Linode 24GB 高内存', vcpus: 2, memory: 24576, disk: 20480, class: 'highmem', price: { hourly: 0.09, monthly: 60 } },
  { id: 'g6-dedicated-4', label: 'Dedicated 8GB', vcpus: 4, memory: 8192, disk: 163840, class: 'dedicated', price: { hourly: 0.135, monthly: 96 } },
  { id: 'g6-dedicated-8', label: 'Dedicated 16GB', vcpus: 8, memory: 16384, disk: 327680, class: 'dedicated', price: { hourly: 0.205, monthly: 148 } },
];
const typeById = Object.fromEntries(TYPES.map(t => [t.id, t]));
let lkeInstId = 7000, poolSeq = 500;
function lkeNode(db, cluster, type, status = 'ready') {
  const instId = ++lkeInstId;
  const hex = (instId * 7919).toString(16).slice(-6);
  const label = `lke${cluster.id}-${poolSeq}-${hex}`;
  const t = typeById[type];
  db.instances.push(inst(instId, label, status === 'ready' ? 'running' : 'provisioning', cluster.region, type,
    [`172.105.${instId % 250}.${(instId * 3) % 250}`, `192.168.${130 + (instId % 9)}.${10 + (instId % 200)}`],
    'linode/debian12-kube-v' + cluster.k8s_version, { vcpus: t.vcpus, memory: t.memory, disk: t.disk, transfer: 4000 },
    { lke_cluster_id: cluster.id, tags: [] }));
  return { id: `${cluster.id}-${hex}`, instance_id: instId, status };
}
function mkPool(db, cluster, type, count, { tags = [], auto = null, notReady = [] } = {}) {
  poolSeq++;
  const p = { id: poolSeq, type, count, tags, labels: tags.length ? { role: tags[0] } : {}, taints: [], disk_encryption: 'enabled', k8s_version: cluster.k8s_version,
    autoscaler: auto ? { enabled: true, min: auto[0], max: auto[1] } : { enabled: false, min: count, max: count }, nodes: [] };
  for (let i = 0; i < count; i++) p.nodes.push(lkeNode(db, cluster, type, notReady.includes(i) ? 'not_ready' : 'ready'));
  return p;
}
const clusterDefs = {
  a: [{ id: 312451, label: 'prod-k8s', region: 'ap-northeast', k8s_version: '1.37', ha: true, pools: [['g6-standard-4', 3, { tags: ['general'] }], ['g7-highmem-2', 2, { tags: ['highmem'] }], ['g6-dedicated-8', 2, { tags: ['compute'], auto: [2, 5], notReady: [1] }]] }],
  b: [{ id: 298811, label: 'staging-k8s', region: 'ap-south', k8s_version: '1.36', ha: false, pools: [['g6-standard-2', 3, {}]] }],
  c: [{ id: 330124, label: 'eu-edge', region: 'eu-central', k8s_version: '1.36', ha: false, pools: [['g6-standard-2', 2, { tags: ['edge'] }], ['g6-dedicated-4', 1, { tags: ['batch'], auto: [1, 3] }]] }],
};
for (const [key, db] of Object.entries(data)) {
  db.lke = clusterDefs[key].map(d => {
    const c = { id: d.id, label: d.label, region: d.region, k8s_version: d.k8s_version, status: 'ready', tier: 'standard',
      control_plane: { high_availability: d.ha, ...(key === 'a' ? { acl: { enabled: true, addresses: { ipv4: ['203.0.113.0/24', '198.51.100.14/32'], ipv6: ['2001:db8:4:2::/64'] } } } : {}) },
      aclAdopted: key === 'a', created: '2025-08-02T03:10:00', updated: now, tags: key === 'a' ? ['env:prod', 'team:checkout'] : [] };
    c.pools = d.pools.map(([type, count, o]) => mkPool(db, c, type, count, o));
    return c;
  });
}
const findCluster = (db, id) => db.lke.find(c => c.id == id);
const poolOut = p => ({ ...p });

// ---- images ----
const img = (id, label, description, sizeMB, regions, o = {}) => ({
  id: `private/${id}`, label, description, size: sizeMB, total_size: sizeMB * regions.length, type: 'manual', status: 'available', is_public: false,
  created: o.created || '2026-11-03T08:00:00', updated: now, created_by: o.by || 'admin', vendor: null, deprecated: false, expiry: o.expiry || null, eol: null,
  capabilities: o.cloudinit === false ? [] : ['cloud-init'], tags: o.tags || [], regions: regions.map(([region, status = 'available']) => ({ region, status })), ...o.extra,
});
const iso2 = ms => new Date(ms).toISOString().slice(0, 19);
data.a.images = [
  img(28391044, 'web-golden-2026-11', 'Nginx + Node 22 基础镜像，含监控 agent', 3277, [['ap-northeast'], ['us-east'], ['eu-central', 'replicating']], { by: 'prod-admin', tags: ['web', 'golden'] }),
  img(28012213, 'db-base-pg16', 'PostgreSQL 16 + pgbouncer', 2150, [['ap-northeast']], { by: 'prod-admin', created: '2026-09-21T02:00:00', tags: ['db'] }),
  img(28400771, 'linode-58213097-auto', '删除主机时自动生成', 6554, [['ap-northeast']], { by: 'prod-admin', created: '2026-11-25T06:55:00', cloudinit: false, expiry: iso2(Date.now() + 5 * 86400_000), extra: { type: 'automatic' } }),
];
data.b.images = [
  img(27755190, 'ci-runner-ubuntu24', 'GitHub Actions self-hosted runner', 4915, [['ap-south', 'pending']], { by: 'dev-ops', created: iso2(Date.now() - 600_000), tags: ['ci'], extra: { status: 'creating' } }),
];
data.c.images = [
  img(26990432, 'edge-proxy-v3', 'Envoy 1.31 边缘代理', 1638, [['eu-central'], ['us-east']], { by: 'global-admin', created: '2026-07-14T09:00:00', tags: ['edge'] }),
  img(26001288, 'legacy-centos7-app', '旧版业务镜像，待迁移', 6042, [['us-east']], { by: 'global-admin', created: '2025-12-30T09:00:00', cloudinit: false, tags: ['legacy'] }),
];
// some instances were deployed from a private image
data.a.instances[0].image = data.a.instances[1].image = 'private/28391044';
const PUBLIC_IMAGES = [
  ['linode/ubuntu24.04', 'Ubuntu 24.04 LTS', 'Ubuntu', 2500, '2029-05-31'], ['linode/ubuntu22.04', 'Ubuntu 22.04 LTS', 'Ubuntu', 2500, '2027-04-01'],
  ['linode/debian12', 'Debian 12', 'Debian', 1900, '2028-06-30'], ['linode/debian11', 'Debian 11', 'Debian', 1800, '2026-08-31'],
  ['linode/rocky9', 'Rocky Linux 9', 'Rocky', 2200, '2032-05-31'], ['linode/almalinux9', 'AlmaLinux 9', 'AlmaLinux', 2200, '2032-05-31'],
  ['linode/alpine3.20', 'Alpine 3.20', 'Alpine', 300, '2026-04-01'], ['linode/centos7', 'CentOS 7', 'CentOS', 2400, '2024-06-30', true],
].map(([id, label, vendor, size, eol, deprecated = false]) => ({ id, label, vendor, size, eol: eol + 'T00:00:00', deprecated, is_public: true, created: '2024-01-01T00:00:00', capabilities: ['cloud-init'] }));

// ---- VPCs / firewalls / placement groups / maintenance / account (read-only in the panel) ----
const L4 = (id, ifaceId) => ({ id, interfaces: [{ id: ifaceId, config_id: null, active: true }] });
const subnet = (id, label, ipv4, linodes = [], nodebalancers = []) => ({ id, label, ipv4, linodes, nodebalancers, databases: [], created: '2026-06-02T02:21:00', updated: now });
data.a.vpcs = [{ id: 850703, label: 'prod-vpc', description: '生产业务内网', region: 'ap-northeast', ipv4: [{ range: '10.0.0.0/8' }], created: '2026-06-02T02:21:00', updated: '2026-11-18T08:05:00',
  subnets: [subnet(1203577, 'web', '10.0.1.0/24', [L4(101, 9101), L4(102, 9102)], [{ id: 301, ipv4_range: '10.0.1.250/32' }]), subnet(1203578, 'db', '10.0.2.0/24', [L4(103, 9103), L4(104, 9104)]), subnet(1203579, 'mgmt', '10.0.9.0/24')] }];
data.b.vpcs = [{ id: 851120, label: 'staging-vpc', description: '', region: 'ap-south', ipv4: [{ range: '10.0.0.0/8' }], created: '2026-08-15T03:00:00', updated: now,
  subnets: [subnet(1204001, 'default', '10.10.0.0/24', [L4(201, 9201)])] }];
data.c.vpcs = [
  { id: 852001, label: 'eu-vpc', description: '欧洲边缘', region: 'eu-central', ipv4: [{ range: '172.16.0.0/12' }], created: '2026-07-09T05:00:00', updated: now, subnets: [subnet(1205001, 'edge', '172.16.0.0/24', [L4(301, 9301)])] },
  { id: 852077, label: 'us-vpc', description: '', region: 'us-east', ipv4: [{ range: '10.0.0.0/8' }, { range: '192.168.0.0/17' }], created: '2026-10-21T04:30:00', updated: now,
    subnets: [subnet(1205101, 'app', '10.20.1.0/24', [L4(302, 9302)]), subnet(1205102, 'backup', '10.20.2.0/24')] },
];
// The production account has the same logical network profile (prod-vpc) in its common regions.
// Boot templates bind to the VPC / subnet labels, so a region can resolve its own concrete IDs.
data.a.vpcs[0].subnets.push(subnet(1203580, 'app', '10.0.4.0/24'));
for (const [region, vpcId, base] of [['ap-south', 850713, 1203601], ['eu-central', 850723, 1203701], ['us-east', 850733, 1203801]]) {
  data.a.vpcs.push({ id: vpcId, label: 'prod-vpc', description: '生产业务内网（区域网络方案）', region, ipv4: [{ range: '10.0.0.0/8' }], created: '2026-11-26T02:20:00', updated: now,
    subnets: [subnet(base, 'web', '10.0.1.0/24'), subnet(base + 1, 'app', '10.0.4.0/24'), subnet(base + 2, 'db', '10.0.2.0/24'), subnet(base + 3, 'mgmt', '10.0.9.0/24')] });
}
// Current Linode API only exposes public addresses in instance.ipv4; VPC addresses
// come from GET /linode/instances/{id}/ips (and /vpcs/{id}/ips).  Mirror that in the
// mock so the real-API new shape is exercised by tests.
for (const db of Object.values(data)) {
  const inVpc = new Set();
  for (const v of db.vpcs || []) for (const s of v.subnets || []) for (const l of s.linodes || []) inVpc.add(l.id);
  for (const i of db.instances) if (inVpc.has(i.id)) i.ipv4 = (i.ipv4 || []).filter(ip => !isPrivateIPv4(ip));
}
function vpcIps(db, v) {
  const out = [];
  for (const s of v.subnets) {
    const base = s.ipv4.replace(/\.0\/\d+$/, '.');
    s.linodes.forEach((l, i) => {
      const inst = db.instances.find(x => x.id === l.id);
      out.push({ address: base + (i + 2), address_range: null, vpc_id: v.id, subnet_id: s.id, region: v.region, linode_id: l.id, config_id: null, interface_id: l.interfaces[0].id,
        nodebalancer_id: null, database_id: null, active: true, nat_1_1: i === 0 ? (inst?.ipv4 || [])[0] || null : null, gateway: base + '1', prefix: 24, subnet_mask: '255.255.255.0' });
    });
  }
  return out;
}
function instanceIpPayload(db, i) {
  const vpcRows = (db.vpcs || []).flatMap(v => vpcIps(db, v)).filter(x => String(x.linode_id) === String(i.id));
  const vpcAddrs = new Set(vpcRows.map(x => x.address));
  const rows = (i.ipv4 || []).map(raw => {
    const address = String(raw).split('/')[0];
    return { address, gateway: null, subnet_mask: '255.255.255.0', prefix: 24, type: 'ipv4', public: !isPrivateIPv4(address),
      rdns: null, region: i.region, linode_id: i.id, vpc_id: null, subnet_id: null };
  });
  return {
    ipv4: {
      public: rows.filter(x => x.public),
      private: rows.filter(x => !x.public && !vpcAddrs.has(x.address)),
      shared: [], reserved: [], vpc: vpcRows,
    },
    ipv6: { slaac: { address: String(i.ipv6 || '').split('/')[0], public: true, type: 'ipv6', linode_id: i.id, region: i.region } },
  };
}
const ANY = { ipv4: ['0.0.0.0/0'], ipv6: ['::/0'] };
const rule = (protocol, ports, addresses, action, label, description = null) => ({ protocol, ...(ports ? { ports } : {}), addresses, action, label, description });
const fw = (id, label, status, inbound, outbound, entities, o = {}) => ({ id, label, status, created: o.created || '2026-03-02T01:30:00', updated: o.updated || '2026-11-28T02:12:00', tags: o.tags || [],
  rules: { inbound, inbound_policy: o.inPolicy || 'DROP', outbound, outbound_policy: o.outPolicy || 'ACCEPT', version: o.version || 1, fingerprint: o.fp || 'ab12cd34', effective_rule_count: inbound.length + outbound.length },
  entities: entities.map(([type, id, label, parent]) => ({ id, type, label, url: `/v4/x/${id}`, parent_entity: parent || null })) });
data.a.firewalls = [
  fw(173115897, 'web-public', 'enabled', [rule('TCP', '443', ANY, 'ACCEPT', 'https', '对外 HTTPS'), rule('TCP', '80', ANY, 'ACCEPT', 'http', '跳转到 HTTPS'),
    rule('TCP', '22', { ipv4: ['203.0.113.10/32', '198.51.100.0/24'] }, 'ACCEPT', 'ssh-office', '办公网 SSH'), rule('ICMP', null, ANY, 'ACCEPT', 'ping')], [],
    [['linode', 101, 'web-prod-01'], ['linode', 102, 'web-prod-02'], ['nodebalancer', 301, 'lb-web-prod']], { version: 7, fp: '24b6d6bf', tags: ['web'] }),
  fw(173116277, 'db-private', 'enabled', [rule('TCP', '5432', { ipv4: ['10.0.1.0/24'] }, 'ACCEPT', 'pg-from-web'), rule('TCP', '6379', { ipv4: ['10.0.1.0/24'] }, 'ACCEPT', 'redis-from-web'),
    rule('TCP', '22', { ipv4: ['203.0.113.10/32'] }, 'ACCEPT', 'ssh-office')], [rule('TCP', '443', ANY, 'ACCEPT', 'https-out', '系统更新'), rule('UDP', '53', ANY, 'ACCEPT', 'dns')],
    [['linode', 103, 'db-master'], ['linode', 104, 'cache-redis']], { version: 3, fp: '85cc6e2a', tags: ['db'], outPolicy: 'DROP', updated: '2026-11-02T08:40:00' }),
  fw(173119001, 'legacy-open', 'disabled', [rule('ALL', null, ANY, 'ACCEPT', 'allow-all')], [], [], { inPolicy: 'ACCEPT', updated: '2026-05-11T01:00:00', created: '2025-12-01T01:00:00' }),
];
data.b.firewalls = [fw(174200310, 'staging-fw', 'enabled', [rule('TCP', '22, 8080', ANY, 'ACCEPT', 'dev-access')], [], [['linode', 201, 'staging-api'], ['linode', 202, 'ci-runner']], { version: 2, updated: '2026-10-18T05:22:00' })];
data.c.firewalls = [
  fw(175300112, 'edge-fw', 'enabled', [rule('TCP', '443', ANY, 'ACCEPT', 'https'), rule('UDP', '41641', ANY, 'ACCEPT', 'tailscale')], [], [['linode_interface', 9301, 'eth0', { id: 301, type: 'linode', label: 'eu-gateway' }]], { version: 5, tags: ['edge'] }),
  fw(175300450, 'us-fw', 'enabled', [rule('TCP', '80, 443', ANY, 'ACCEPT', 'web'), rule('TCP', '22', { ipv4: ['198.51.100.0/24'] }, 'ACCEPT', 'ssh')], [], [['linode', 302, 'us-edge-01'], ['linode', 303, 'us-backup']], { version: 2 }),
];
// SSH public keys are profile-level resources (used by boot templates through their IDs).
const sshKey = (id, label, owner) => ({ id, label, created: '2025-04-02T02:10:00',
  ssh_key: `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAILumenMock${label.replace(/[^a-zA-Z0-9]/g, '')}${id} ${label}@${owner}` });
data.a.sshKeys = [sshKey(7101, 'ops-team', 'prod-admin'), sshKey(7102, 'deploy-bot', 'prod-admin'), sshKey(7103, 'dev-ops', 'dev-ops'), sshKey(7104, 'ci-runner', 'dev-ops')];
data.b.sshKeys = [sshKey(7103, 'dev-ops', 'dev-ops'), sshKey(7104, 'ci-runner', 'dev-ops')];
data.c.sshKeys = [sshKey(7105, 'global-ops', 'global-admin')];
const pg = (id, label, region, type, policy, members, migrations = null) => ({ id, label, region, placement_group_type: type, placement_group_policy: policy,
  is_compliant: members.every(m => m[1]), members: members.map(([linode_id, is_compliant]) => ({ linode_id, is_compliant })), migrations });
data.a.placementgroups = [pg(799628, 'web-anti-affinity', 'ap-northeast', 'anti_affinity:local', 'strict', [[101, true], [102, true]]), pg(799702, 'db-spread', 'ap-northeast', 'anti_affinity:local', 'flexible', [[103, true]])];
data.b.placementgroups = [pg(801133, 'staging-pg', 'ap-south', 'affinity:local', 'flexible', [])];
data.c.placementgroups = [pg(803410, 'us-edge-ha', 'us-east', 'anti_affinity:local', 'flexible', [[302, true], [303, false]], { inbound: [{ linode_id: 303 }], outbound: [] })];
const mt = (type, status, entity, o) => ({ type, status, reason: o.reason || '需要对宿主机应用关键平台更新，主机将关机后重新启动。', when: o.when, start_time: o.start || null, complete_time: o.complete || null,
  entity: { id: entity.id, type: 'linode', label: entity.label, url: `/v4/linode/instances/${entity.id}` }, description: 'scheduled', source: 'platform', maintenance_policy_set: o.policy || 'linode/power_off_on' });
const rel = ms => iso2(Date.now() + ms);
data.a.maintenance = [
  mt('reboot', 'scheduled', data.a.instances[2], { when: rel(2 * 86400_000 + 18 * 3600_000), reason: '需要对宿主机应用关键平台更新（QEMU），请提前安排业务。' }),
  mt('migrate', 'pending', data.a.instances[3], { when: rel(6 * 86400_000 + 19 * 3600_000), policy: 'linode/migrate', reason: '宿主机硬件即将退役，主机将在线迁移到新的宿主机。' }),
  mt('reboot', 'completed', data.a.instances[0], { when: rel(-11 * 86400_000), start: rel(-11 * 86400_000), complete: rel(-11 * 86400_000 + 6 * 60_000) }),
  mt('reboot', 'canceled', data.a.instances[1], { when: rel(-36 * 86400_000), complete: rel(-69 * 86400_000) }),
];
data.b.maintenance = [
  mt('reboot', 'scheduled', data.b.instances[0], { when: rel(9 * 86400_000 + 10 * 3600_000) }),
  mt('reboot', 'canceled', data.b.instances[1], { when: rel(-36 * 86400_000), complete: rel(-69 * 86400_000) }),
];
data.c.maintenance = [
  mt('reboot', 'in_progress', data.c.instances[1], { when: rel(-30 * 60_000), start: rel(-19 * 60_000) }),
  mt('migrate', 'completed', data.c.instances[0], { when: rel(-19 * 86400_000), start: rel(-19 * 86400_000), complete: rel(-19 * 86400_000 + 23 * 60_000), policy: 'linode/migrate', reason: '宿主机硬件维护，主机已在线迁移。' }),
];
const ACCOUNT = {
  a: { company: 'ACME Cloud Ltd.', balance: 0, balance_uninvoiced: 186.42, active_since: '2024-12-09T10:45:20', quota: { global: 16000, 'id-cgk': 4000 } },
  b: { company: 'ACME Cloud Ltd.', balance: -20, balance_uninvoiced: 12.8, active_since: '2025-03-19T02:00:00', quota: { global: 3000 } },
  c: { company: 'ACME Global Inc.', balance: 0, balance_uninvoiced: 97.15, active_since: '2025-10-11T09:00:00', quota: { global: 11000, 'br-gru': 4000 } },
};
// ---- network transfer: this month's outbound per instance (GB); other instances get a small value ----
const GIB = 2 ** 30;
const SPECIAL = { 'id-cgk': 0.015, 'br-gru': 0.007 };
const T_USED = { 101: 4310, 102: 3080, 103: 420, 104: 95, 105: 2850, 201: 142, 202: 38, 301: 5870, 302: 4920, 303: 310, 305: 1260 };
const instUsedGB = i => T_USED[i.id] ?? (i.id * 37 % 200);
// instance transfer: used in bytes, quota in GB (like the real API)
const instTransfer = i => ({ used: Math.round(instUsedGB(i) * GIB), quota: i.specs.transfer, billable: 0 });
const OBJ = { a: { used: 595, buckets: ['assets', 'backups', 'logs'] }, c: { used: 0, buckets: [] } }; // b: object storage not enabled
// account pools: global + region-specific, GB rounded up like the real API
function acctTransfer(key, db) {
  const pools = {};
  const add = (id, gb) => { pools[id] = (pools[id] || 0) + gb; };
  for (const i of db.instances) add(SPECIAL[i.region] ? i.region : 'global', instUsedGB(i));
  for (const n of db.nodebalancers) add(SPECIAL[n.region] ? n.region : 'global', n.transfer.out / 1024);
  if (OBJ[key]) add('global', OBJ[key].used);
  const q = ACCOUNT[key].quota, mk = (id, used) => ({ used: Math.ceil(used || 0), quota: q[id] || 0, billable: Math.max(0, Math.ceil(used || 0) - (q[id] || 0)) });
  return { ...mk('global', pools.global), region_transfers: Object.keys(q).filter(id => id !== 'global').map(id => ({ id, ...mk(id, pools[id]) })) };
}
// a finished month: deterministic outbound that grows towards this month
function instMonth(i, y, m) {
  const cur = new Date(), back = (cur.getUTCFullYear() - y) * 12 + cur.getUTCMonth() + 1 - m; // 1 = last month
  if (back < 1 || back > 30) return null;
  const out = instUsedGB(i) / 0.56 * Math.max(0.2, 1 - back * 0.055) * GIB;
  return { bytes_in: Math.round(out * 0.35), bytes_out: Math.round(out), bytes_total: Math.round(out * 1.35) };
}

// ---- events: seeded history + appended when actions happen ----
let evId = 9000;
const iso = ms => new Date(ms).toISOString().slice(0, 19);
function addEvent(db, action, entity, { status = 'finished', ago = 0, username, secondary = null, duration = null } = {}) {
  db.events.unshift({ id: ++evId, action, created: iso(Date.now() - ago), status, username: username === undefined ? db.user : username, duration,
    entity: entity ? { id: entity.id, type: entity.type, label: entity.label } : null, secondary_entity: secondary, message: null, seen: false });
  return db.events[0];
}
const H = 3600_000, D = 24 * H;
for (const [key, db] of Object.entries(data)) {
  db.user = { a: 'prod-admin', b: 'dev-ops', c: 'global-admin' }[key];
  db.events = [];
  const L = l => ({ id: l.id, type: 'linode', label: l.label });
  const seed = [
    ...db.instances.flatMap((l, i) => [
      ['linode_create', L(l), { ago: (20 + i) * D, duration: 41 }], ['linode_boot', L(l), { ago: (20 + i) * D - 60_000, duration: 23 }],
      ['linode_reboot', L(l), { ago: (3 + i) * D + 2 * H, duration: 35 }],
    ]),
    ...db.volumes.map(v => ['volume_create', { id: v.id, type: 'volume', label: v.label }, { ago: 15 * D }]),
    ...db.nodebalancers.map(n => ['nodebalancer_create', { id: n.id, type: 'nodebalancer', label: n.label }, { ago: 12 * D }]),
    ['linode_delete', { id: 999, type: 'linode', label: 'old-worker-01' }, { ago: 6 * D + 5 * H, duration: 8 }],
    ['linode_shutdown', { id: 999, type: 'linode', label: 'old-worker-01' }, { ago: 6 * D + 5 * H + 120_000, duration: 15 }],
    ['token_create', { id: 1, type: 'token', label: 'panel' }, { ago: 2 * H, status: 'notification' }],
    ['user_ssh_key_add', { id: 2, type: 'profile', label: db.user }, { ago: 40 * D, status: 'notification' }],
  ];
  if (key === 'a') seed.push(['linode_resize', L(db.instances[2]), { ago: 9 * D, status: 'failed', duration: 12 }],
    ['linode_shutdown', L(db.instances[2]), { ago: 9 * D + 600_000, duration: 18 }], ['linode_snapshot', L(db.instances[2]), { ago: 5 * D, username: null, duration: 252 }],
    ['host_reboot', L(db.instances[2]), { ago: 22 * D, username: null, duration: 160 }], ['linode_boot', L(db.instances[2]), { ago: 60 * D, duration: 20 }]);
  for (const v of db.vpcs) seed.push(['vpc_create', { id: v.id, type: 'vpc', label: v.label }, { ago: 18 * D }]);
  for (const f of db.firewalls) seed.push(['firewall_rules_update', { id: f.id, type: 'firewall', label: f.label }, { ago: 4 * D }]);
  for (const [a, e, o] of seed.sort((x, y) => y[2].ago - x[2].ago)) addEvent(db, a, e, o);
}

// ---- customer support tickets (Linode Support Tickets API semantics) ----
let ticketSeq = 31030, replySeq = 71000;
const M = 60_000;
function seedTicket(key, o, replies = []) {
  const now = Date.now(), db = data[key];
  const t = {
    id: o.id, summary: o.summary, description: o.description, status: o.status, severity: o.severity,
    entity: o.entity || null, created: iso(now - o.createdAgo), updated: iso(now - o.updatedAgo),
    closed: o.status === 'closed' ? iso(now - o.updatedAgo) : null, opened_by: db.user, attachments: [], _replies: [],
  };
  t._replies = replies.map(r => ({ id: ++replySeq, description: r.text, created: iso(now - r.ago), created_by: r.by }));
  db.tickets.push(t);
}
for (const db of Object.values(data)) db.tickets = [];
seedTicket('a', {
  id: 31018, status: 'open', severity: 'moderate', createdAgo: 28 * H, updatedAgo: 42 * M,
  summary: 'db-master 计划维护窗口确认',
  description: '收到 db-master 的计划维护通知，维护期间数据库会短暂重启。想确认 12 月 23 日 17:15 的窗口是否可以保留，以及重启通常需要多久。',
  entity: { type: 'linode', id: 103, label: 'db-master', url: '/v4/linode/instances/103' },
}, [
  { by: 'Linode Support', ago: 23 * H, text: '您好，维护预计在 17:15 UTC 开始，单次重启通常不超过 3 分钟。若窗口不合适，我们可以为您安排一次免费迁移到其他宿主机，请告知偏好的时间段。' },
  { by: 'prod-admin', ago: 42 * M, text: '谢谢。12 月 23 日 17:15 的窗口可以保留，我们会提前把只读副本切换到备用节点。' },
]);
seedTicket('a', {
  id: 31011, status: 'open', severity: 'major', createdAgo: 3 * D + 2 * H, updatedAgo: 95 * M,
  summary: 'Kubernetes 节点池扩容后新节点长时间启动中',
  description: 'prod-k8s 的 compute 节点池昨晚从 1 台扩到 2 台，新节点 lke312451-503-4eafb1 在控制台一直显示启动中，已经超过 9 小时。已尝试回收一次仍然相同，辛苦协助排查。',
  entity: { type: 'lke_cluster', id: 312451, label: 'prod-k8s', url: '/v4/lke/clusters/312451' },
}, [
  { by: 'Linode Support', ago: 2 * H, text: '我们查看了该集群的节点池状态。compute 池目前使用 Dedicated 16GB 规格，宿主机侧已为该节点分配资源，但初始化脚本尚未完成。请确认节点池或标签中是否覆盖了默认 kubelet 启动参数。' },
  { by: 'prod-admin', ago: 95 * M, text: 'compute 池没有自定义 kubelet 参数，只有标签 compute。需要的话可以回收该节点并重新创建。' },
]);
seedTicket('a', {
  id: 30986, status: 'closed', severity: 'low', createdAgo: 10 * D, updatedAgo: 8 * D,
  summary: '对象存储跨区域复制延迟咨询',
  description: '想了解 jp-osa-1 到 eu-central 的对象复制一般需要多久，以及是否有办法查看单个对象的复制状态。',
}, [
  { by: 'Linode Support', ago: 9 * D, text: '对象存储复制是异步的，通常在数分钟内完成。目前控制台只提供存储桶级别的复制状态，单个对象可用 API 的 object replication 状态查询，已为您开通对应权限。' },
  { by: 'prod-admin', ago: 8 * D, text: '了解，已确认复制延迟恢复正常，可以关闭工单。' },
]);
seedTicket('a', {
  id: 30942, status: 'closed', severity: 'moderate', createdAgo: 17 * D, updatedAgo: 15 * D,
  summary: '只读卷再次挂载失败，请协助检查',
  description: '把 backup-vol 重新挂载到 web-prod-01 时提示设备忙，尝试先卸载后仍然失败，麻烦检查卷是否还在旧主机上残留映射。',
  entity: { type: 'volume', id: 404, label: 'backup-vol', url: '/v4/volumes/404' },
}, [
  { by: 'Linode Support', ago: 16 * D, text: '检查发现上一台主机在卸载过程中断，卷仍处于 attached 状态。我们已清理残留映射，现在可以重新挂载，请再试一次。' },
  { by: 'prod-admin', ago: 15 * D, text: '已成功挂载并校验数据，谢谢。' },
]);
seedTicket('b', {
  id: 31021, status: 'new', severity: 'moderate', createdAgo: 3 * H, updatedAgo: 3 * H,
  summary: '测试环境云主机无法通过 SSH 登录',
  description: 'staging-api 从今天早上开始无法用原来的密钥 SSH 登录，控制台显示运行中。安全组没有改动，请问能否协助确认主机网络或 SSH 服务状态？',
  entity: { type: 'linode', id: 201, label: 'staging-api', url: '/v4/linode/instances/201' },
});
seedTicket('b', {
  id: 31009, status: 'closed', severity: 'low', createdAgo: 7 * D, updatedAgo: 5 * D,
  summary: 'CI runner 自动关机原因确认',
  description: 'ci-runner 经常在夜间自动关机，想确认是平台维护还是账户触发了自动关机策略。',
  entity: { type: 'linode', id: 202, label: 'ci-runner', url: '/v4/linode/instances/202' },
}, [
  { by: 'Linode Support', ago: 6 * D, text: '该主机没有平台维护或自动关机任务。日志显示是主机内的 cloud-init 关机命令触发的，建议检查夜间构建脚本中的关机步骤。' },
  { by: 'dev-ops', ago: 5 * D, text: '找到了，是流水线里的清理脚本。感谢确认。' },
]);
seedTicket('b', {
  id: 31004, status: 'closed', severity: 'low', createdAgo: 13 * D, updatedAgo: 12 * D,
  summary: '历史账单导出金额格式疑问',
  description: '账号导出的金额列和页面显示不一致，请问 CSV 中的金额是否包含税费？',
}, [
  { by: 'Linode Support', ago: 12 * D, text: 'CSV 的 total 列已包含税费，unit price 列为不含税单价。页面明细中的合计也采用相同口径，您可以再核对一下。' },
  { by: 'dev-ops', ago: 12 * D - 3 * H, text: '核对一致，可以关闭。' },
]);
seedTicket('c', {
  id: 31024, status: 'new', severity: 'moderate', createdAgo: 70 * M, updatedAgo: 70 * M,
  summary: '询问雅加达独立流量池的计费方式',
  description: '我们在雅加达有一台缓存主机，想确认它的出站流量是计入全局流量池还是独立计费，以及超额后的单价是多少。',
});
seedTicket('c', {
  id: 31015, status: 'open', severity: 'moderate', createdAgo: 11 * H, updatedAgo: 50 * M,
  summary: 'us-backup 在置放群组中显示不合规',
  description: 'us-edge-ha 置放群组里 us-backup 被标记为不合规，当前策略是宽松，实例已经自动迁移过一次仍然显示不合规，想了解原因以及如何修复。',
  entity: { type: 'linode', id: 303, label: 'us-backup', url: '/v4/linode/instances/303' },
}, [
  { by: 'global-admin', ago: 9 * H, text: '补充：us-edge-01 显示合规，只有 us-backup 一直不合规，迁移状态为迁入中。' },
  { by: 'Linode Support', ago: 50 * M, text: '柔性反亲和允许短暂不合规，待宿主机有可用容量后会自动完成迁移。我们已经确认迁移任务仍在队列中，预计 1 小时内完成，完成后状态会自动恢复为合规。' },
]);
seedTicket('c', {
  id: 30993, status: 'closed', severity: 'moderate', createdAgo: 20 * D, updatedAgo: 18 * D,
  summary: '跨境访问延迟升高的排查请求',
  description: '从新加坡访问法兰克福的 eu-gateway 时延从 180ms 升到 260ms，想确认是否为平台网络问题。',
  entity: { type: 'linode', id: 301, label: 'eu-gateway', url: '/v4/linode/instances/301' },
}, [
  { by: 'Linode Support', ago: 19 * D, text: '该时段 eu-central 有一个上游网络抖动，已经完成路由切换。目前我们测得新加坡到法兰克福的时延已恢复至 175ms 左右，请再观察。' },
  { by: 'global-admin', ago: 18 * D, text: '现在时延已经恢复正常，感谢。' },
]);

// ---- invoices: issued on the 1st of each month (≈05:00 UTC) for the previous month's usage ----
// amounts oldest -> newest, the last one is this month's invoice; null = no invoice that month
const INV_AMOUNTS = {
  a: [1455.2, 1520.33, 1582.4, 1611.9, 1640.35, 1702.8, 1688.12, 1745.6, 1798.44, 1812.0, 1876.3, 1950.72, 2033.18, 2105.64],
  b: [64.2, 71.8, 0, 88.4, 96.15, 92.7, 101.32, 118.06, 112.4, 127.9, 131.25, 124.6],
  c: [420.5, 455.1, 498.75, 530.2, 612.4, 688.9, 702.35, 765.8, 842.1, 911.47, 978.3],
};
// [label, region, weight] per account; amounts are spread by weight so items add up to the invoice total
const INV_ITEMS = {
  a: [['Dedicated 32GB - batch-worker-01 (98582540)', 'ap-northeast', 288], ['Dedicated 32GB - batch-worker-02 (98582541)', 'ap-northeast', 288],
    ['Dedicated 32GB - batch-worker-03 (98582542)', 'ap-northeast', 288], ['Dedicated 32GB - batch-worker-04 (98582543)', 'ap-northeast', 288],
    ['Dedicated 16GB - lke312451-503-4e90c2 (7006)', 'ap-northeast', 144], ['Dedicated 16GB - lke312451-503-4eafb1 (7007)', 'ap-northeast', 144],
    ['Linode 24GB - lke312451-502-4e52e4 (7004)', 'ap-northeast', 60], ['Linode 24GB - lke312451-502-4e71d3 (7005)', 'ap-northeast', 60],
    ['Linode 8GB - lke312451-501-4df617 (7001)', 'ap-northeast', 48], ['Linode 8GB - lke312451-501-4e0a21 (7002)', 'ap-northeast', 48], ['Linode 8GB - lke312451-501-4e1b90 (7003)', 'ap-northeast', 48],
    ['Dedicated 8GB - db-master (103)', 'ap-northeast', 72], ['Linode 4GB - web-prod-01 (101)', 'ap-northeast', 24], ['Linode 4GB - web-prod-02 (102)', 'ap-northeast', 24],
    ['Linode 2GB - cache-redis (104)', 'ap-northeast', 12], ['Storage Volume - pg-data (401) - 200 GiB', 'ap-northeast', 20], ['Storage Volume - pg-wal (402) - 100 GiB', 'ap-northeast', 10],
    ['Storage Volume - static-assets (403) - 150 GiB', 'ap-northeast', 15], ['LKE HA Control Plane - prod-k8s (312451)', 'ap-northeast', 60],
    ['NodeBalancer - lb-web-prod (301)', 'ap-northeast', 10], ['NodeBalancer - lb-api-internal (302)', 'ap-northeast', 10], ['Network Transfer (98582540)', 'ap-northeast', 56],
    ['Backup Service - Dedicated 8GB - db-master (103)', 'ap-northeast', 10], ['VPC - prod-vpc (5001)', 'ap-northeast', 0], ['Object Storage', null, 5], ['Images Storage', null, 1.18]],
  b: [['Linode 2GB - dev-web (201)', 'ap-south', 12], ['Nanode 1GB - dev-ci (202)', 'ap-south', 5], ['Linode 4GB - staging-api (203)', 'ap-south', 24],
    ['Storage Volume - dev-data (501) - 50 GiB', 'ap-south', 5], ['NodeBalancer - lb-staging (601)', 'ap-south', 10], ['Images Storage', null, 0.6]],
  c: [['RTX4000 Ada x1 Small - gpu-infer-01 (7301)', 'eu-central', 350], ['Dedicated 16GB - global-api-01 (7302)', 'eu-central', 144], ['Dedicated 16GB - global-api-02 (7303)', 'eu-central', 144],
    ['Linode 8GB - global-edge (7304)', 'us-east', 48], ['Storage Volume - global-data (801) - 500 GiB', 'eu-central', 50], ['LKE Standard Availability - global-k8s (7400)', 'eu-central', 0],
    ['NodeBalancer - lb-global (901)', 'eu-central', 10], ['Network Transfer (7304)', 'us-east', 20], ['Object Storage', null, 5]],
};
const pad2 = n => String(n).padStart(2, '0');
const monthAdd = (m, k) => { const [y, mo] = m.split('-').map(Number); const t = y * 12 + mo - 1 + k; return `${Math.floor(t / 12)}-${pad2(t % 12 + 1)}`; };
const curMonth = (d => `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}`)(new Date());
let invId = 30700000;
for (const [k, amounts] of Object.entries(INV_AMOUNTS)) {
  data[k].invoices = [];
  amounts.forEach((total, i) => {
    if (total == null) return;
    const month = monthAdd(curMonth, i - amounts.length + 1), usage = monthAdd(month, -1);
    const [y, mo] = usage.split('-').map(Number), hours = new Date(Date.UTC(y, mo, 0)).getUTCDate() * 24;
    const id = (invId += 23117 + i * 311);
    // items: spread the total by weight, rounding error goes to the largest item
    const tpl = INV_ITEMS[k], wsum = tpl.reduce((s, t) => s + t[2], 0);
    const credit = k === 'c' && i === amounts.length - 3 ? 60 : 0; // one invoice with a promotion credit
    const items = total ? tpl.map(([label, region, w]) => {
      const amount = Math.round((total + credit) * w / wsum * 100) / 100;
      return { label, region, type: 'hourly', quantity: hours, unit_price: String(+(amount / hours).toFixed(4)), amount, tax: 0, total: amount,
        from: `${usage}-01T05:00:00`, to: `${month}-01T04:59:59` };
    }) : [];
    if (credit) items.push({ label: 'Promotion Credits', region: null, type: 'hourly', quantity: null, unit_price: 'None', amount: -credit, tax: 0, total: -credit, from: `${usage}-01T05:00:00`, to: `${month}-01T04:59:59` });
    if (items.length) {
      const diff = Math.round((total - items.reduce((s, x) => s + x.amount, 0)) * 100) / 100;
      items[0].amount = items[0].total = Math.round((items[0].amount + diff) * 100) / 100;
    }
    data[k].invoices.push({ id, label: `Invoice #${id}`, date: `${month}-01T05:${pad2(30 + i)}:12`, subtotal: total, tax: 0, total, tax_summary: [], billing_source: 'akamai', items });
  });
  data[k].invoices.reverse(); // newest first, like the API
}

const keyOf = t => (t.includes('dev') ? 'b' : t.includes('global') ? 'c' : 'a');
const pick = t => data[keyOf(t)];
// Mirrors current Linode tokens: X-OAuth-Scopes has no vpc entry for ordinary tokens;
// VPC access follows linodes.  A token ending `rovpc` is the explicit vpc:read_only case.
const scopesFor = t => t.endsWith('roips') ? 'linodes:read_write nodebalancers:read_write volumes:read_write events:read_only lke:read_write images:read_only firewall:read_write account:read_only ips:read_only domains:read_write'
  : t.endsWith('rodom') ? 'linodes:read_write nodebalancers:read_write volumes:read_write events:read_only lke:read_write images:read_only firewall:read_write account:read_only ips:read_write domains:read_only'
  : t.endsWith('rovpc') ? 'linodes:read_write nodebalancers:read_write volumes:read_write events:read_only lke:read_write images:read_only vpc:read_only account:read_only ips:read_write domains:read_write'
  : t.endsWith('rofw') ? 'linodes:read_write nodebalancers:read_write volumes:read_write events:read_only lke:read_only images:read_only firewall:read_only account:read_only ips:read_write domains:read_write'
  : t.endsWith('rolin') ? 'linodes:read_only nodebalancers:read_write volumes:read_write events:read_only lke:read_only images:read_only account:read_only ips:read_write domains:read_write'
  : t.endsWith('nonb') ? 'linodes:read_write volumes:read_write events:read_only lke:read_only images:read_write ips:read_write domains:read_write'
  : t.endsWith('rovol') ? 'linodes:read_write nodebalancers:read_write volumes:read_only events:read_only lke:read_write images:read_only ips:read_write domains:read_write'
  : t.endsWith('noev') ? 'linodes:read_write nodebalancers:read_write volumes:read_write ips:read_write domains:read_write' : '*';

function allowsScope(token, key, need = 'read_only') {
  const raw = scopesFor(token);
  if (raw === '*') return true;
  const rank = { none: 0, read_only: 1, read_write: 2 };
  let best = 0;
  for (const part of raw.split(/[\s,]+/).filter(Boolean)) {
    const [res, level = 'read_write'] = part.split(':');
    if (res !== key) continue;
    best = Math.max(best, rank[level] ?? 0);
  }
  if (key === 'vpc' && best === 0) return allowsScope(token, 'linodes', need);
  return best >= (rank[need] ?? 0);
}

// Synthesize GET /networking/ips from the mock's instances, NodeBalancers and reserved IPs.
function allNetworkIps(db) {
  const out = [];
  const seen = new Set();
  for (const r of db.reservedIps || []) {
    out.push({ ...r });
    seen.add(r.address);
  }
  for (const i of db.instances || []) {
    for (const address of i.ipv4 || []) {
      if (seen.has(address)) continue;
      seen.add(address);
      const pub = !isPrivateIPv4(address);
      out.push({
        address, gateway: pub ? ripGateway(address) : null, subnet_mask: pub ? '255.255.255.0' : '255.255.128.0',
        prefix: pub ? 24 : 17, type: 'ipv4', public: pub, rdns: '', linode_id: i.id, interface_id: null, region: i.region,
        vpc_nat_1_1: null, reserved: false, assigned_entity: ripEntity('linode', i.id, i.label),
      });
    }
  }
  for (const n of db.nodebalancers || []) {
    if (seen.has(n.ipv4)) continue;
    seen.add(n.ipv4);
    out.push({
      address: n.ipv4, gateway: ripGateway(n.ipv4), subnet_mask: '255.255.255.0', prefix: 24, type: 'ipv4', public: true,
      rdns: '', linode_id: null, interface_id: null, region: n.region, vpc_nat_1_1: null, reserved: false,
      assigned_entity: ripEntity('nodebalancer', n.id, n.label),
    });
  }
  return out;
}

function nextReservedAddress(db) {
  let n = nextReservedSeq++;
  while ((db.reservedIps || []).some(x => x.address === `203.0.113.${n}`) || n > 254) n++;
  return `203.0.113.${n}`;
}

function addDefaultNsRecords(db, domainId) {
  db.domainRecords ||= {};
  const rows = NS_HOSTS.map(host => ({
    id: ++nextRecordId, type: 'NS', name: '', target: host, priority: null, weight: null, port: null,
    protocol: null, service: null, tag: null, ttl_sec: 300, created: DOMAIN_TS, updated: DOMAIN_TS,
  }));
  db.domainRecords[domainId] = rows;
  return rows;
}

function zoneFileLines(db, domain) {
  const rows = db.domainRecords[domain.id] || [];
  const ns = rows.filter(r => r.type === 'NS');
  const ttl = Number(domain.ttl_sec) || 86400;
  const lines = [
    `; ${domain.domain} [${domain.id}] — last rendered zone`,
    `$TTL ${ttl}`,
    `@ IN SOA ns1.linode.com. hostmaster.${domain.domain}. ( ${domain.id} 14400 14400 1209600 ${ttl} )`,
    ...(ns.length ? ns : NS_HOSTS.map(h => ({ name: '', target: h }))).map(r => `${r.name || '@'} IN NS ${String(r.target).replace(/\.?$/, '.')}`),
  ];
  for (const r of rows) {
    if (r.type === 'NS') continue;
    const host = r.name || '@';
    const name = r.type === 'SRV' ? `_${r.service}._${r.protocol}` : host;
    const rt = Number(r.ttl_sec) > 0 ? ` ${r.ttl_sec}` : '';
    if (r.type === 'SRV') lines.push(`${name}${rt} IN SRV ${r.priority ?? 0} ${r.weight ?? 0} ${r.port ?? 0} ${r.target}.`);
    else if (r.type === 'MX') lines.push(`${host}${rt} IN MX ${r.priority ?? 0} ${r.target}.`);
    else if (r.type === 'CAA') lines.push(`${host}${rt} IN CAA 0 ${r.tag || 'issue'} "${r.target}"`);
    else if (r.type === 'TXT') lines.push(`${host}${rt} IN TXT "${r.target}"`);
    else lines.push(`${host}${rt} IN ${r.type} ${r.target}${['A', 'AAAA'].includes(r.type) ? '' : '.'}`);
  }
  return lines;
}
const page = d => ({ data: d, page: 1, pages: 1, results: d.length });
const series = (k = 1) => Array.from({ length: 288 }, (_, i) => [Date.now() - (288 - i) * 300000, Math.abs(Math.sin(i / 20 + k)) * 50 * k + 2]);
const nodesStatus = (db, cfgId) => {
  const ns = db.nodes[cfgId] || [];
  return { up: ns.filter(n => n.status === 'UP').length, down: ns.filter(n => n.status !== 'UP').length };
};
// simulate a transition: set status now, final status after ms
const later = (obj, now, final, ms, extra = {}) => { obj.status = now; setTimeout(() => Object.assign(obj, { status: final }, extra), ms); };
const CREATE_MS = Number(process.env.MOCK_CREATE_MS || 900);
const BOOT_MS = Number(process.env.MOCK_BOOT_MS || 1400);
const LKE_MS = Number(process.env.MOCK_LKE_MS || 1200);
let nextInstId = 5100, nextIfaceId = 9600, nextPublicIp = 21, nextFwDeviceId = 80000, nextNbId = 600, nextNbCfgId = 700, nextNbNodeId = 900;
let nextVpcId = 860000, nextSubnetId = 1210000;
let nextLkeId = 340100;
let nextPgId = 803500;
let nextFwId = 176000100;
const PG_REJECT_ASSIGN_LABELS = new Set(String(process.env.MOCK_PG_REJECT_ASSIGN_LABELS || '').split(',').map(s => s.trim()).filter(Boolean));
const PG_REJECT_ASSIGN_IDS = new Set(String(process.env.MOCK_PG_REJECT_ASSIGN_IDS || '').split(',').map(s => s.trim()).filter(Boolean));
const FW_REJECT_RULES_LABELS = new Set(String(process.env.MOCK_FW_REJECT_RULES_LABELS || '').split(',').map(s => s.trim()).filter(Boolean));
const fwFingerprint = obj => {
  let h = 0x811c9dc5;
  for (const ch of JSON.stringify(obj)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, '0');
};
const PG_REGION_IDS = ['ap-northeast', 'ap-south', 'eu-central', 'us-east', 'us-west', 'eu-west'];
const PG_REGION_PAYLOAD = [
  { id: 'ap-northeast', label: 'Tokyo, JP' }, { id: 'ap-south', label: 'Singapore, SG' }, { id: 'eu-central', label: 'Frankfurt, DE' },
  { id: 'us-east', label: 'Newark, NJ' }, { id: 'us-west', label: 'Fremont, CA' }, { id: 'eu-west', label: 'London, UK' },
].map(r => ({
  ...r,
  capabilities: ['Linodes', 'Kubernetes', 'Block Storage', 'NodeBalancers', 'Placement Groups', 'VPCs', 'Cloud Firewall'],
  placement_group_limits: { maximum_pgs_per_customer: 20, maximum_linodes_per_pg: 5, maximum_linodes_per_flexible_pg: 250 },
}));
http.createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c;
  const token = (req.headers.authorization || '').replace('Bearer ', '');
  const json = (s, d) => {
    res.writeHead(s, { 'Content-Type': 'application/json', 'X-OAuth-Scopes': scopesFor(token) });
    res.end(JSON.stringify(d));
  };
  const p = new URL(req.url, 'http://x').pathname.replace(/^\/v4/, '');
  const seg = p.split('/').filter(Boolean);
  const m = req.method;
  const b = body ? JSON.parse(body) : {};
  const reqUrl = new URL(req.url, 'http://x');
  if (reqUrl.pathname.startsWith('/kube/')) {
    const kp = reqUrl.pathname.split('/').filter(Boolean);
    const out = kubeMock.handle(m, kp[1], kp.slice(2), Object.fromEntries(reqUrl.searchParams), b, token);
    res.writeHead(out.status, out.raw ? { 'Content-Type': 'text/plain; charset=utf-8' } : { 'Content-Type': 'application/json' });
    res.end(out.raw ? String(out.body) : JSON.stringify(out.body));
    return;
  }
  if (p === '/regions') return json(200, page(PG_REGION_PAYLOAD));
  if (p === '/linode/types') return json(200, page(TYPES));
  if (p === '/lke/versions') return json(200, page([{ id: '1.37' }, { id: '1.36' }, { id: '1.35' }]));
  if (p === '/lke/types') return json(200, page([
    { id: 'lke-sa', label: 'LKE Standard Availability', price: { hourly: 0, monthly: 0 }, region_prices: [] },
    { id: 'lke-ha', label: 'LKE High Availability', price: { hourly: 0.09, monthly: 60 }, region_prices: [
      { id: 'id-cgk', hourly: 0.108, monthly: 72 }, { id: 'br-gru', hourly: 0.126, monthly: 84 },
    ] },
  ]));
  if (p === '/images' && /"is_public":true/.test(req.headers['x-filter'] || '')) return json(200, page(PUBLIC_IMAGES));
  if (token.endsWith('bad')) return json(401, { errors: [{ reason: 'Invalid Token' }] });
  if (token.endsWith('nonb') && seg[0] === 'nodebalancers') return json(401, { errors: [{ reason: 'Unauthorized' }] });
  if (token.endsWith('rovol') && seg[0] === 'volumes' && m !== 'GET') return json(401, { errors: [{ reason: 'Unauthorized' }] });
  const db = pick(token);

  if (p === '/profile') return json(200, { email: `${token.slice(0, 8)}@example.com`, username: token.slice(0, 8) });
  if (p === '/profile/sshkeys') return /(\*|account:)/.test(scopesFor(token)) ? json(200, page(db.sshKeys || [])) : json(401, { errors: [{ reason: 'Unauthorized' }] });
  if (p === '/account/events' && !/\*|events:/.test(scopesFor(token))) return json(401, { errors: [{ reason: 'Unauthorized' }] });
  if (p === '/account/events') {
    let list = db.events;
    let f = {};
    try { f = JSON.parse(req.headers['x-filter'] || '{}'); } catch {}
    if ('entity.id' in f && !('entity.type' in f)) return json(400, { errors: [{ reason: 'Entity ID also requires Entity Type', field: 'X-Filter' }] });
    if (f.created?.['+gte']) list = list.filter(e => e.created >= f.created['+gte']);
    if ('entity.id' in f) list = list.filter(e => e.entity && e.entity.id === f['entity.id'] && e.entity.type === f['entity.type']);
    return json(200, page(list));
  }
  // account-level, read-only
  const acct = ACCOUNT[keyOf(token)];
  const needAccount = !/\*|account:/.test(scopesFor(token));
  // Support tickets use the account scope; replies / creation need account:read_write.
  if (seg[0] === 'support' && seg[1] === 'tickets') {
    if (needAccount) return json(401, { errors: [{ reason: 'Unauthorized' }] });
    const canWrite = /\*|account:read_write/.test(scopesFor(token));
    const clean = ({ _replies, ...t }) => t;
    const ticketSeverity = v => typeof v === 'number' ? ({ 1: 'major', 2: 'moderate', 3: 'low' }[v] || 'moderate') : (['major', 'moderate', 'low'].includes(v) ? v : 'moderate');
    if (seg.length === 2 && m === 'GET') return json(200, page(db.tickets.map(clean)));
    if (seg.length === 2 && m === 'POST') {
      if (!canWrite) return json(401, { errors: [{ reason: 'Unauthorized' }] });
      const summary = String(b.summary || '').trim(), description = String(b.description || '').trim();
      if (!summary || !description) return json(400, { errors: [{ reason: 'Summary and description are required', field: !summary ? 'summary' : 'description' }] });
      const now = iso(Date.now());
      const t = { id: ++ticketSeq, summary, description, status: 'new', severity: ticketSeverity(b.severity), entity: b.entity || null,
        created: now, updated: now, closed: null, opened_by: db.user, attachments: [], _replies: [] };
      db.tickets.unshift(t);
      addEvent(db, 'ticket_create', { id: t.id, type: 'ticket', label: `#${t.id}` });
      return json(200, clean(t));
    }
    const t = db.tickets.find(x => x.id == seg[2]);
    if (!t) return json(404, { errors: [{ reason: 'Not found' }] });
    if (seg.length === 3 && m === 'GET') return json(200, clean(t));
    if (seg[3] === 'replies') {
      if (seg.length === 4 && m === 'GET') return json(200, page(t._replies));
      if (seg.length === 4 && m === 'POST') {
        if (!canWrite) return json(401, { errors: [{ reason: 'Unauthorized' }] });
        if (t.status === 'closed') return json(400, { errors: [{ reason: 'Ticket is closed' }] });
        const description = String(b.description || '').trim();
        if (!description) return json(400, { errors: [{ reason: 'Description is required', field: 'description' }] });
        const now = iso(Date.now());
        const reply = { id: ++replySeq, description, created: now, created_by: db.user };
        t._replies.push(reply); t.updated = now;
        addEvent(db, 'ticket_update', { id: t.id, type: 'ticket', label: `#${t.id}` });
        return json(200, reply);
      }
    }
  }
  if (p === '/account') return needAccount ? json(401, { errors: [{ reason: 'Unauthorized' }] }) : json(200, { company: acct.company, email: `${token.slice(0, 8)}@example.com`, balance: acct.balance, balance_uninvoiced: acct.balance_uninvoiced, active_since: acct.active_since, capabilities: ['Linodes', 'VPCs'] });
  if (p === '/account/transfer') return needAccount ? json(401, { errors: [{ reason: 'Unauthorized' }] }) : json(200, acctTransfer(keyOf(token), db));
  if (p === '/network-transfer/prices') return json(200, page([
    { id: 'distributed_network_transfer', label: 'Distributed Network Transfer', price: { hourly: 0.01, monthly: null }, region_prices: [], transfer: 0 },
    { id: 'network_transfer', label: 'Network Transfer', price: { hourly: 0.005, monthly: null }, region_prices: Object.entries(SPECIAL).map(([id, hourly]) => ({ id, hourly, monthly: null })), transfer: 0 }]));
  if (p === '/object-storage/transfer' || p === '/object-storage/buckets') {
    const o = OBJ[keyOf(token)];
    if (!o) return json(404, { errors: [{ reason: 'Object Storage is not enabled on your account.' }] });
    return p.endsWith('transfer') ? json(200, { used: Math.round(o.used * GIB), region_transfers: [] }) : json(200, page(o.buckets.map(label => ({ label, region: 'jp-osa', cluster: 'jp-osa-1' }))));
  }
  if (seg[0] === 'account' && seg[1] === 'invoices') {
    if (needAccount) return json(401, { errors: [{ reason: 'Unauthorized' }] });
    if (seg.length === 2) return json(200, page(db.invoices.map(({ items, ...i }) => i)));
    const inv = db.invoices.find(x => x.id == seg[2]);
    if (!inv) return json(404, { errors: [{ reason: 'Not found' }] });
    if (seg.length === 3) { const { items, ...i } = inv; return json(200, i); }
    if (seg[3] === 'items') return json(200, page(inv.items));
  }
  // like the real API, this endpoint answers "X-OAuth-Scopes: unknown"
  if (p === '/account/maintenance') { res.writeHead(needAccount ? 401 : 200, { 'Content-Type': 'application/json', 'X-OAuth-Scopes': 'unknown' }); return res.end(JSON.stringify(needAccount ? { errors: [{ reason: 'Unauthorized' }] } : page(db.maintenance))); }
  if (p === '/vpcs' && m === 'POST') {
    // Production tokens have no vpc entry in X-OAuth-Scopes; VPC follows linodes.
    // An explicit vpc:read_only still wins and blocks writes.
    const scopeHeader = scopesFor(token);
    const vpcCanWrite = /\*/.test(scopeHeader) || /vpc:read_write/.test(scopeHeader)
      || (/linodes:read_write/.test(scopeHeader) && !/vpc:read_only/.test(scopeHeader));
    if (!vpcCanWrite) return json(403, { errors: [{ reason: 'Unauthorized' }] });
    const check = validateVpcInput(b);
    if (!check.ok) return json(400, { errors: check.errors.map(reason => ({ reason })) });
    if (db.vpcs.some(v => String(v.label || '').toLowerCase() === check.value.label.toLowerCase())) {
      return json(400, { errors: [{ reason: 'Label is already in use', field: 'label' }] });
    }
    const stamp = new Date().toISOString().replace(/\.\d+Z$/, '');
    const made = {
      id: ++nextVpcId, label: check.value.label, description: check.value.description, region: check.value.region,
      ipv4: VPC_DEFAULT_RANGES.map(r => ({ range: r.label })),
      subnets: check.value.subnets.map(s => ({ id: ++nextSubnetId, label: s.label, ipv4: s.ipv4, linodes: [], databases: [], nodebalancers: [], created: stamp, updated: stamp })),
      created: stamp, updated: stamp,
    };
    db.vpcs.push(made);
    addEvent(db, 'vpc_create', { id: made.id, type: 'vpc', label: made.label }, { ago: 0 });
    return json(200, made);
  }
  if (p === '/vpcs') return json(200, page(db.vpcs));
  if (seg[0] === 'vpcs' && seg[1]) {
    const v = db.vpcs.find(x => x.id == seg[1]);
    if (!v) return json(404, { errors: [{ reason: 'Not found' }] });
    if (seg.length === 2) return json(200, v);
    if (seg[2] === 'ips') return json(200, page(vpcIps(db, v)));
    if (seg[2] === 'subnets') return json(200, page(v.subnets || []));
  }
  // cloud firewalls: list / create / get / update metadata / replace the whole rule set
  if (seg[0] === 'networking' && seg[1] === 'firewalls') {
    const canReadFw = /\*|firewall:/.test(scopesFor(token));
    const canWriteFw = /\*|firewall:read_write/.test(scopesFor(token));
    if (seg.length === 2 && m === 'GET') return canReadFw ? json(200, page(db.firewalls)) : json(401, { errors: [{ reason: 'Unauthorized' }] });
    if (seg.length === 2 && m === 'POST') {
      if (!canWriteFw) return json(401, { errors: [{ reason: 'Unauthorized' }] });
      const label = String(b.label == null ? '' : b.label).trim();
      const labelErr = validateFirewallLabel(label);
      if (labelErr) return json(400, { errors: [{ reason: labelErr, field: 'label' }] });
      if (db.firewalls.some(f => String(f.label || '').toLowerCase() === label.toLowerCase())) return json(400, { errors: [{ reason: 'Label is already in use', field: 'label' }] });
      const tagRes = normalizeTags(b.tags);
      if (tagRes.errors.length) return json(400, { errors: tagRes.errors.map(reason => ({ reason, field: 'tags' })) });
      const ruleRes = normalizeRuleSetInput(b.rules || {});
      if (ruleRes.errors.length) return json(400, { errors: ruleRes.errors.map(reason => ({ reason, field: 'rules' })) });
      const made = fw(++nextFwId, label, 'enabled', ruleRes.rules.inbound, ruleRes.rules.outbound, [], {
        tags: tagRes.tags, version: 1, fp: fwFingerprint({ ...ruleRes.rules, v: 1 }),
        inPolicy: ruleRes.rules.inbound_policy, outPolicy: ruleRes.rules.outbound_policy, created: now, updated: now,
      });
      made.created = now; made.updated = now;
      db.firewalls.push(made);
      addEvent(db, 'firewall_create', { id: made.id, type: 'firewall', label: made.label });
      return json(200, made);
    }
    if (seg[2] && seg.length === 3 && m === 'GET') {
      if (!canReadFw) return json(401, { errors: [{ reason: 'Unauthorized' }] });
      const f = db.firewalls.find(x => String(x.id) === String(seg[2]));
      if (!f) return json(404, { errors: [{ reason: 'Not found' }] });
      return json(200, f);
    }
    if (seg[2] && seg.length === 3 && m === 'PUT') {
      if (!canWriteFw) return json(401, { errors: [{ reason: 'Unauthorized' }] });
      const f = db.firewalls.find(x => String(x.id) === String(seg[2]));
      if (!f) return json(404, { errors: [{ reason: 'Not found' }] });
      if (b.label !== undefined) {
        const label = String(b.label == null ? '' : b.label).trim();
        const e = validateFirewallLabel(label);
        if (e) return json(400, { errors: [{ reason: e, field: 'label' }] });
        if (db.firewalls.some(x => x !== f && String(x.label || '').toLowerCase() === label.toLowerCase())) return json(400, { errors: [{ reason: 'Label is already in use', field: 'label' }] });
        f.label = label;
      }
      if (b.tags !== undefined) {
        const t = normalizeTags(b.tags);
        if (t.errors.length) return json(400, { errors: t.errors.map(reason => ({ reason, field: 'tags' })) });
        f.tags = t.tags;
      }
      if (b.status !== undefined) {
        if (!['enabled', 'disabled'].includes(b.status)) return json(400, { errors: [{ reason: 'Status must be enabled or disabled', field: 'status' }] });
        f.status = b.status;
      }
      f.updated = now;
      addEvent(db, 'firewall_update', { id: f.id, type: 'firewall', label: f.label });
      return json(200, f);
    }
    if (seg[2] && seg[3] === 'rules' && seg.length === 4) {
      if (!canReadFw) return json(401, { errors: [{ reason: 'Unauthorized' }] });
      const f = db.firewalls.find(x => String(x.id) === String(seg[2]));
      if (!f) return json(404, { errors: [{ reason: 'Not found' }] });
      if (m === 'GET') return json(200, f.rules || {});
      if (m === 'PUT') {
        if (!canWriteFw) return json(401, { errors: [{ reason: 'Unauthorized' }] });
        if (FW_REJECT_RULES_LABELS.has(String(f.label))) {
          FW_REJECT_RULES_LABELS.delete(String(f.label));
          return json(400, { errors: [{ reason: 'A live migration is in progress for an assigned Linode', field: 'rules' }] });
        }
        const nr = normalizeRuleSetInput(b);
        if (nr.errors.length) return json(400, { errors: nr.errors.map(reason => ({ reason, field: 'rules' })) });
        const version = (Number(f.rules?.version) || 0) + 1;
        f.rules = { ...nr.rules, version, fingerprint: fwFingerprint({ ...nr.rules, v: version }), effective_rule_count: nr.rules.inbound.length + nr.rules.outbound.length };
        f.updated = now;
        addEvent(db, 'firewall_rules_update', { id: f.id, type: 'firewall', label: f.label });
        return json(200, f.rules);
      }
    }
  }
  if (seg[0] === 'networking' && seg[1] === 'firewalls' && seg[2] && seg[3] === 'devices') {
    const f = db.firewalls.find(x => x.id == seg[2]);
    if (!f) return json(404, { errors: [{ reason: 'Not found' }] });
    if (!/\*|firewall:/.test(scopesFor(token))) return json(401, { errors: [{ reason: 'Unauthorized' }] });
    if (seg.length === 4 && m === 'GET') return json(200, page((f.entities || []).map((e, i) => ({ id: 7000 + i, type: e.type, entity: e }))));
    if (seg.length === 4 && m === 'POST') {
      if (!/\*|firewall:read_write/.test(scopesFor(token))) return json(401, { errors: [{ reason: 'Unauthorized' }] });
      if (b.type !== 'linode') return json(400, { errors: [{ reason: 'Only linode firewall devices are supported in this mock' }] });
      const li = db.instances.find(x => x.id == b.id);
      if (!li) return json(404, { errors: [{ reason: 'Linode not found' }] });
      if ((f.entities || []).some(e => e.type === 'linode' && e.id === li.id)) return json(200, { id: 7000, type: 'linode', entity: { id: li.id, type: 'linode', label: li.label, url: `/v4/linode/instances/${li.id}` } });
      const entity = { id: li.id, type: 'linode', label: li.label, url: `/v4/linode/instances/${li.id}`, parent_entity: null };
      (f.entities ||= []).push(entity);
      return json(200, { id: nextFwDeviceId++, type: 'linode', entity });
    }
  }
  // placement groups (read + writable label / assign / unassign; mirrors Linode's separate calls)
  if (seg[0] === 'placement' && seg[1] === 'groups') {
    const canWritePg = /\*|linodes:read_write/.test(scopesFor(token));
    const pgLabelError = v => {
      const s = String(v == null ? '' : v).trim();
      if (!s || s.length > 255) return 'Label must be between 1 and 255 characters';
      return /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/.test(s) ? null : 'Label must begin and end with an alphanumeric character and contain only alphanumerics, hyphens, underscores, or periods';
    };
    if (p === '/placement/groups' && m === 'GET') return json(200, page(db.placementgroups));
    if (p === '/placement/groups' && m === 'POST') {
      if (!canWritePg) return json(401, { errors: [{ reason: 'Unauthorized' }] });
      const label = String(b.label == null ? '' : b.label).trim();
      const le = pgLabelError(label);
      if (le) return json(400, { errors: [{ reason: le, field: 'label' }] });
      if (db.placementgroups.some(g => String(g.label).toLowerCase() === label.toLowerCase())) return json(400, { errors: [{ reason: 'Label is already in use', field: 'label' }] });
      if (!PG_REGION_IDS.includes(b.region)) return json(400, { errors: [{ reason: 'Invalid region', field: 'region' }] });
      if (b.placement_group_type !== 'anti_affinity:local') return json(400, { errors: [{ reason: 'Invalid placement group type', field: 'placement_group_type' }] });
      if (!['strict', 'flexible'].includes(b.placement_group_policy)) return json(400, { errors: [{ reason: 'Invalid placement group policy', field: 'placement_group_policy' }] });
      const made = pg(++nextPgId, label, b.region, b.placement_group_type, b.placement_group_policy, []);
      db.placementgroups.push(made);
      addEvent(db, 'placement_group_create', { id: made.id, type: 'placement_group', label: made.label });
      return json(200, made);
    }
    if (!seg[2]) return json(404, { errors: [{ reason: 'Not found' }] });
    const group = db.placementgroups.find(g => String(g.id) === String(seg[2]));
    if (!group) return json(404, { errors: [{ reason: 'Not found' }] });
    if (seg.length === 3 && m === 'GET') return json(200, group);
    if (m === 'GET') return json(404, { errors: [{ reason: 'Not found' }] });
    if (!canWritePg) return json(401, { errors: [{ reason: 'Unauthorized' }] });
    if (seg.length === 3 && m === 'PUT') {
      if (b.label !== undefined) {
        const label = String(b.label == null ? '' : b.label).trim();
        const le = pgLabelError(label);
        if (le) return json(400, { errors: [{ reason: le, field: 'label' }] });
        if (db.placementgroups.some(g => g !== group && String(g.label).toLowerCase() === label.toLowerCase())) return json(400, { errors: [{ reason: 'Label is already in use', field: 'label' }] });
        group.label = label;
      }
      addEvent(db, 'placement_group_update', { id: group.id, type: 'placement_group', label: group.label });
      return json(200, group);
    }
    if (seg.length === 4 && m === 'POST' && (seg[3] === 'assign' || seg[3] === 'unassign')) {
      if (!Array.isArray(b.linodes) || !b.linodes.length) return json(400, { errors: [{ reason: 'linodes must contain at least one Linode ID', field: 'linodes' }] });
      const ids = [];
      for (const v of b.linodes) {
        const id = Number(v);
        if (!Number.isInteger(id) || id <= 0) return json(400, { errors: [{ reason: 'Invalid Linode ID', field: 'linodes' }] });
        if (!ids.includes(id)) ids.push(id);
      }
      if (seg[3] === 'assign') {
        // Test hook: simulate a platform-side policy rejection for a particular group.
        if (PG_REJECT_ASSIGN_LABELS.has(group.label) || PG_REJECT_ASSIGN_IDS.has(String(group.id))) {
          return json(400, { errors: [{ reason: 'The Linode cannot be assigned without violating the placement group policy', field: 'linodes' }] });
        }
        for (const id of ids) {
          const li = db.instances.find(i => Number(i.id) === id);
          if (!li) return json(400, { errors: [{ reason: `Linode ${id} not found`, field: 'linodes' }] });
          if (li.region !== group.region) return json(400, { errors: [{ reason: `Linode ${id} is not in the placement group's region`, field: 'linodes' }] });
          const occupied = db.placementgroups.find(g => (g.members || []).some(m => Number(m.linode_id) === id));
          if (occupied) return json(400, { errors: [{ reason: `Linode ${id} is already assigned to placement group ${occupied.id}`, field: 'linodes' }] });
        }
        const max = group.placement_group_policy === 'strict' ? 5 : 250;
        if ((group.members || []).length + ids.length > max) {
          return json(400, { errors: [{ reason: `A ${group.placement_group_policy} placement group can contain at most ${max} Linodes`, field: 'linodes' }] });
        }
        group.members ||= [];
        for (const id of ids) group.members.push({ linode_id: id, is_compliant: true });
        group.is_compliant = group.members.every(m => m.is_compliant);
        if (group.migrations) {
          group.migrations.inbound = (group.migrations.inbound || []).filter(m => !ids.includes(m.linode_id));
          group.migrations.outbound = [...(group.migrations.outbound || []), ...ids.map(linode_id => ({ linode_id }))];
        }
        addEvent(db, 'placement_group_assign', { id: group.id, type: 'placement_group', label: group.label });
        return json(200, group);
      }
      for (const id of ids) {
        if (!(group.members || []).some(m => Number(m.linode_id) === id)) return json(400, { errors: [{ reason: `Linode ${id} is not assigned to this placement group`, field: 'linodes' }] });
      }
      group.members = (group.members || []).filter(m => !ids.includes(Number(m.linode_id)));
      group.is_compliant = group.members.every(m => m.is_compliant);
      if (group.migrations) {
        group.migrations.inbound = (group.migrations.inbound || []).filter(m => !ids.includes(m.linode_id));
        group.migrations.outbound = (group.migrations.outbound || []).filter(m => !ids.includes(m.linode_id));
      }
      addEvent(db, 'placement_group_unassign', { id: group.id, type: 'placement_group', label: group.label });
      return json(200, group);
    }
    return json(404, { errors: [{ reason: 'Not found' }] });
  }
  // record events for mutating calls (mirrors Linode behaviour closely enough for the UI)
  const ent = (type, id, label) => ({ id: Number(id), type, label });
  if (m !== 'GET') {
    const lin = seg[0] === 'linode' && db.instances.find(x => x.id == seg[2]);
    const vl = seg[0] === 'volumes' && db.volumes.find(x => x.id == seg[1]);
    const nbx = seg[0] === 'nodebalancers' && db.nodebalancers.find(x => x.id == seg[1]);
    if (lin && ['boot', 'shutdown', 'reboot'].includes(seg[3])) { const e = addEvent(db, 'linode_' + seg[3], ent('linode', lin.id, lin.label), { status: 'started' }); setTimeout(() => Object.assign(e, { status: 'finished', duration: 9 }), 9000); }
    if (lin && seg.length === 3 && m === 'DELETE') addEvent(db, 'linode_delete', ent('linode', lin.id, lin.label));
    if (vl && ['attach', 'detach', 'resize'].includes(seg[2])) addEvent(db, 'volume_' + seg[2], ent('volume', vl.id, vl.label));
    if (vl && seg.length === 2 && m === 'DELETE') addEvent(db, 'volume_delete', ent('volume', vl.id, vl.label));
    if (nbx && seg.length === 2) addEvent(db, m === 'DELETE' ? 'nodebalancer_delete' : 'nodebalancer_update', ent('nodebalancer', nbx.id, nbx.label));
    if (nbx && seg[4] === 'nodes') addEvent(db, m === 'DELETE' ? 'nodebalancer_node_delete' : 'nodebalancer_node_create', ent('nodebalancer', nbx.id, nbx.label));
  }

  // instances
  if (p === '/linode/instances' && m === 'POST') {
    if (!/\*|linodes:read_write/.test(scopesFor(token))) return json(401, { errors: [{ reason: 'Unauthorized' }] });
    const t = typeById[b.type];
    if (!t) return json(400, { errors: [{ reason: 'Invalid Linode type', field: 'type' }] });
    const knownRegions = ['ap-northeast', 'ap-south', 'eu-central', 'us-east', 'us-west', 'eu-west'];
    if (!knownRegions.includes(b.region)) return json(400, { errors: [{ reason: 'Invalid region', field: 'region' }] });
    if (!b.image) return json(400, { errors: [{ reason: 'Image is required', field: 'image' }] });
    if (!b.root_pass) return json(400, { errors: [{ reason: 'root_pass is required', field: 'root_pass' }] });
    if (!b.label || db.instances.some(i => i.label === b.label)) return json(400, { errors: [{ reason: 'Label is already in use', field: 'label' }] });
    const id = ++nextInstId;
    const interfaces = Array.isArray(b.interfaces) && b.interfaces.length ? b.interfaces : [{ purpose: 'public', primary: true }];
    const ipv4 = [], vpcRefs = [];
    for (const it of interfaces) {
      if (it.purpose === 'public') {
        ipv4.push(`203.0.113.${nextPublicIp++}`);
      } else if (it.purpose === 'vpc') {
        const sub = db.vpcs.flatMap(v => (v.subnets || []).map(s => ({ v, s }))).find(x => x.s.id == it.subnet_id);
        if (!sub) return json(400, { errors: [{ reason: 'Invalid VPC subnet', field: 'interfaces' }] });
        if (sub.v.region !== b.region) return json(400, { errors: [{ reason: 'VPC subnet and Linode must be in the same region', field: 'interfaces' }] });
        const base = sub.s.ipv4.replace(/\.0\/\d+$/, '.');
        const priv = base + (sub.s.linodes.length + 2);
        sub.s.linodes.push(L4(id, ++nextIfaceId));
        // Keep ipv4 public-only like the current API; /ips exposes this VPC address.
        void priv;
        vpcRefs.push({ vpcId: sub.v.id, subnetId: sub.s.id });
      }
    }
    if (!interfaces.some(it => it.purpose === 'public' || it.purpose === 'vpc')) return json(400, { errors: [{ reason: 'At least one public or vpc interface is required', field: 'interfaces' }] });
    const created = iso2(Date.now());
    const item = inst(id, b.label, b.booted === false ? 'provisioning' : 'booting', b.region, b.type, ipv4, b.image,
      { vcpus: t.vcpus, memory: t.memory, disk: t.disk, transfer: 4000 },
      { tags: Array.isArray(b.tags) ? [...new Set(b.tags)] : [], created, updated: created, has_user_data: !!(b.metadata && b.metadata.user_data),
        authorized_keys: Array.isArray(b.authorized_keys) ? b.authorized_keys.length : 0, _vpc: vpcRefs[0]?.vpcId || null, _subnet: vpcRefs[0]?.subnetId || null });
    db.instances.push(item);
    addEvent(db, 'linode_create', ent('linode', item.id, item.label), { ago: 0 });
    if (b.booted === false) setTimeout(() => { if (db.instances.includes(item)) { item.status = 'offline'; item.updated = iso2(Date.now()); } }, CREATE_MS);
    else {
      setTimeout(() => { if (db.instances.includes(item)) item.status = 'booting'; }, CREATE_MS);
      setTimeout(() => { if (db.instances.includes(item)) { item.status = 'running'; item.updated = iso2(Date.now()); } }, CREATE_MS + BOOT_MS);
    }
    return json(200, item);
  }
  if (p === '/linode/instances' && m === 'GET') return json(200, page(db.instances));
  if (seg[0] === 'linode' && seg[1] === 'instances' && seg[2]) {
    const i = db.instances.find(x => x.id == seg[2]);
    if (!i) return json(404, { errors: [{ reason: 'Not found' }] });
    if (seg.length === 3 && m === 'GET') return json(200, i);
    if (seg.length === 3 && m === 'DELETE') { db.instances = db.instances.filter(x => x !== i); db.volumes.forEach(v => { if (v.linode_id === i.id) Object.assign(v, { linode_id: null, linode_label: null }); }); return json(200, {}); }
    if (seg.length === 4 && seg[3] === 'ips' && m === 'GET') {
      return json(200, instanceIpPayload(db, i));
    }
    if (seg[3] === 'transfer' && seg[4]) { const t = instMonth(i, Number(seg[4]), Number(seg[5])); return t ? json(200, t) : json(404, { errors: [{ reason: 'Not found' }] }); }
    if (seg[3] === 'transfer') return json(200, instTransfer(i));
    if (seg[3] === 'stats') return json(200, { data: { cpu: series(1), netv4: { in: series(2000), out: series(5000) }, io: { io: series(3) } } });
    if (seg[3] === 'volumes') return json(200, page(db.volumes.filter(v => v.linode_id === i.id)));
    if (seg[3] === 'backups') return json(200, { automatic: i.backups.enabled ? [{ id: 1 }, { id: 2 }, { id: 3 }] : [], snapshot: { current: null, in_progress: null } });
    if (seg[3] === 'boot' && m === 'POST') {
      if (i.status === 'running' || i.status === 'booting') return json(200, {});
      if (!['offline', 'stopped'].includes(i.status)) return json(400, { errors: [{ reason: 'Linode is not ready to boot' }] });
      later(i, 'booting', 'running', BOOT_MS); addEvent(db, 'linode_boot', ent('linode', i.id, i.label), { ago: 0 });
      return json(200, {});
    }
    if (seg[3] === 'shutdown') { later(i, 'shutting_down', 'offline', 8000); return json(200, {}); }
    if (seg[3] === 'reboot') { later(i, 'rebooting', 'running', 10000); return json(200, {}); }
  }

  // nodebalancers
  if (p === '/nodebalancers' && m === 'GET') return json(200, page(db.nodebalancers));
  if (p === '/nodebalancers' && m === 'POST') {
    if (!/\*|nodebalancers:read_write/.test(scopesFor(token))) return json(401, { errors: [{ reason: 'Unauthorized' }] });
    if (!b.label || db.nodebalancers.some(x => String(x.label).toLowerCase() === String(b.label).toLowerCase())) return json(400, { errors: [{ reason: 'Label is already in use', field: 'label' }] });
    if (!['ap-northeast', 'ap-south', 'eu-central', 'us-east', 'us-west', 'eu-west'].includes(b.region)) return json(400, { errors: [{ reason: 'Invalid region', field: 'region' }] });
    if (b.type !== undefined && !['common', 'premium'].includes(b.type)) return json(400, { errors: [{ reason: 'Invalid type', field: 'type' }] });
    const inlineConfigs = Array.isArray(b.configs) ? b.configs : [];
    const usedPorts = new Set();
    for (const c of inlineConfigs) {
      if (!['http', 'https', 'tcp'].includes(c.protocol)) return json(400, { errors: [{ reason: 'Invalid protocol', field: 'configs' }] });
      if (!Number.isInteger(c.port) || c.port < 1 || c.port > 65535) return json(400, { errors: [{ reason: 'Invalid port', field: 'configs' }] });
      if (usedPorts.has(c.port)) return json(400, { errors: [{ reason: 'Port is already configured', field: 'configs' }] });
      usedPorts.add(c.port);
      if (!Array.isArray(c.nodes) || !c.nodes.length) return json(400, { errors: [{ reason: 'Configs must include at least one node', field: 'configs' }] });
      if (c.protocol === 'https' && (!String(c.ssl_cert || '').includes('BEGIN CERTIFICATE') || !String(c.ssl_key || '').includes('PRIVATE KEY'))) {
        return json(400, { errors: [{ reason: 'SSL certificate and key are required for HTTPS configs', field: 'configs' }] });
      }
    }
    let vpcPlan = null;
    if (b.vpcs !== undefined) {
      if (!Array.isArray(b.vpcs) || b.vpcs.length !== 1 || !b.vpcs[0]?.subnet_id) return json(400, { errors: [{ reason: 'NodeBalancer supports exactly one VPC subnet', field: 'vpcs' }] });
      const want = b.vpcs[0];
      const found = db.vpcs.flatMap(v => (v.subnets || []).map(s => ({ v, s }))).find(x => String(x.s.id) === String(want.subnet_id));
      if (!found) return json(400, { errors: [{ reason: 'Invalid VPC subnet', field: 'vpcs' }] });
      if (found.v.region !== b.region) return json(400, { errors: [{ reason: 'VPC subnet and NodeBalancer must be in the same region', field: 'vpcs' }] });
      const range = parseIpv4Cidr(want.ipv4_range);
      if (!range || range.prefix !== 30) return json(400, { errors: [{ reason: 'ipv4_range must be a valid /30', field: 'vpcs' }] });
      const conflicts = (found.s.nodebalancers || []).some(x => {
        const y = parseIpv4Cidr(x.ipv4_range);
        return y && range.base <= y.end && y.base <= range.end;
      });
      if (conflicts) return json(400, { errors: [{ reason: 'ipv4_range overlaps an existing NodeBalancer range', field: 'vpcs' }] });
      vpcPlan = { vpc: found.v, subnet: found.s, subnet_id: Number(found.s.id), ipv4_range: want.ipv4_range };
    }
    const id = ++nextNbId;
    const made = nb(id, b.label, b.region, `139.162.90.${id % 200 + 10}`, `nb-139-162-90-${id}.${b.region}.nodebalancer.linode.com`, 0, 0, b.type || 'common');
    made.created = iso2(Date.now()); made.updated = made.created;
    db.nodebalancers.push(made); db.configs[id] = [];
    for (const c of inlineConfigs) {
      const cfg = { id: ++nextNbCfgId, port: c.port, protocol: c.protocol, algorithm: c.algorithm || 'roundrobin', stickiness: c.stickiness || 'none',
        check: c.check || 'none', ...(c.check_path ? { check_path: c.check_path } : {}),
        ...(c.check_interval !== undefined ? { check_interval: c.check_interval } : {}),
        ...(c.check_timeout !== undefined ? { check_timeout: c.check_timeout } : {}),
        ...(c.check_attempts !== undefined ? { check_attempts: c.check_attempts } : {}),
        ...(c.protocol === 'https' ? { cipher_suite: c.cipher_suite || 'recommended', ssl_commonname: 'mock.example', ssl_fingerprint: sslFingerprintFromPem(c.ssl_cert) } : {}) };
      db.configs[id].push(cfg);
      db.nodes[cfg.id] = c.nodes.map(n => ({ id: ++nextNbNodeId, status: 'UP', mode: 'accept', weight: 100, ...n }));
    }
    if (vpcPlan) {
      vpcPlan.subnet.nodebalancers ||= [];
      vpcPlan.subnet.nodebalancers.push({ id, ipv4_range: vpcPlan.ipv4_range });
      made.vpcs = [vpcPlan];
    }
    addEvent(db, 'nodebalancer_create', ent('nodebalancer', id, b.label), { ago: 0 });
    return json(200, made);
  }
  if (seg[0] === 'nodebalancers') {
    if (seg.length === 1) return json(404, { errors: [{ reason: 'Not found' }] });
    const n = db.nodebalancers.find(x => x.id == seg[1]);
    if (!n) return json(404, { errors: [{ reason: 'Not found' }] });
    if (seg.length === 2 && m === 'GET') return json(200, n);
    if (seg.length === 2 && m === 'PUT') { Object.assign(n, b); return json(200, n); }
    if (seg.length === 2 && m === 'DELETE') { db.nodebalancers = db.nodebalancers.filter(x => x !== n); return json(200, {}); }
    if (seg[2] === 'stats') return json(200, { data: { connections: series(20), traffic: { in: series(3000), out: series(9000) } } });
    if (seg[2] === 'vpcs') {
      const rows = [];
      for (const v of db.vpcs) for (const s of v.subnets || []) for (const x of s.nodebalancers || []) if (String(x.id) === String(n.id)) {
        rows.push({ id: 228000 + rows.length, nodebalancer_id: n.id, vpc_id: v.id, subnet_id: s.id, ipv4_range: x.ipv4_range, purpose: 'backend' });
      }
      return json(200, page(rows));
    }
    if (seg[2] === 'configs' && seg.length === 3 && m === 'POST') {
      if (!/\*|nodebalancers:read_write/.test(scopesFor(token))) return json(401, { errors: [{ reason: 'Unauthorized' }] });
      if (!['http', 'https', 'tcp'].includes(b.protocol)) return json(400, { errors: [{ reason: 'Invalid protocol', field: 'protocol' }] });
      if (!Number.isInteger(b.port) || b.port < 1 || b.port > 65535) return json(400, { errors: [{ reason: 'Invalid port', field: 'port' }] });
      if ((db.configs[n.id] || []).some(c => c.port === b.port)) return json(400, { errors: [{ reason: 'Port is already configured', field: 'port' }] });
      if (b.protocol === 'https' && (!String(b.ssl_cert || '').includes('BEGIN CERTIFICATE') || !String(b.ssl_key || '').includes('PRIVATE KEY'))) {
        return json(400, { errors: [{ reason: 'SSL certificate and key are required for HTTPS configs', field: 'ssl_cert' }] });
      }
      const cfg = { id: ++nextNbCfgId, port: b.port, protocol: b.protocol, algorithm: b.algorithm || 'roundrobin', stickiness: b.stickiness || 'none',
        check: b.check || 'none', ...(b.check_path ? { check_path: b.check_path } : {}), ...(b.protocol === 'https' ? { cipher_suite: b.cipher_suite || 'recommended', ssl_commonname: 'mock.example', ssl_fingerprint: sslFingerprintFromPem(b.ssl_cert) } : {}) };
      (db.configs[n.id] ||= []).push(cfg); db.nodes[cfg.id] = [];
      return json(200, cfg);
    }
    if (seg[2] === 'configs' && seg[3] && seg.length === 4 && m === 'PUT') {
      if (!/\*|nodebalancers:read_write/.test(scopesFor(token))) return json(401, { errors: [{ reason: 'Unauthorized' }] });
      const cfg = (db.configs[n.id] || []).find(c => c.id == seg[3]);
      if (!cfg) return json(404, { errors: [{ reason: 'Not found' }] });
      if (b.protocol === 'https' && (!String(b.ssl_cert || '').includes('BEGIN CERTIFICATE') || !String(b.ssl_key || '').includes('PRIVATE KEY'))) {
        return json(400, { errors: [{ reason: 'SSL certificate and key are required for HTTPS configs', field: 'ssl_cert' }] });
      }
      const allowed = ['protocol', 'port', 'algorithm', 'stickiness', 'check', 'check_path', 'check_interval', 'check_timeout', 'check_attempts', 'cipher_suite', 'proxy_protocol'];
      for (const k of allowed) if (b[k] !== undefined) cfg[k] = b[k];
      if (b.protocol === 'https' && b.ssl_cert) Object.assign(cfg, { ssl_commonname: 'mock.example', ssl_fingerprint: sslFingerprintFromPem(b.ssl_cert) });
      return json(200, cfg);
    }
    if (seg.length === 3) return json(200, page((db.configs[seg[1]] || []).map(c => ({ ...c, nodes_status: nodesStatus(db, c.id) }))));
    if (seg[4] === 'nodes' && seg.length === 5 && m === 'GET') return json(200, page(db.nodes[seg[3]] || []));
    if (seg[4] === 'nodes' && seg.length === 5 && m === 'POST') {
      const node = { id: Date.now(), status: 'unknown', mode: 'accept', ...b };
      (db.nodes[seg[3]] ||= []).push(node);
      setTimeout(() => { node.status = 'UP'; }, 6000);
      return json(200, node);
    }
    if (seg[4] === 'nodes' && seg.length === 6) { db.nodes[seg[3]] = (db.nodes[seg[3]] || []).filter(x => x.id != seg[5]); return json(200, {}); }
  }

  // kubernetes
  const scopes = scopesFor(token);
  if (seg[0] === 'lke' && !/\*|lke:/.test(scopes)) return json(401, { errors: [{ reason: 'Unauthorized' }] });
  if (p === '/lke/clusters' && m === 'POST') {
    if (!/\*|lke:read_write/.test(scopes)) return json(403, { errors: [{ reason: 'Unauthorized' }] });
    const label = String(b.label || '').trim();
    if (!label || [...label].length > 32) return json(400, { errors: [{ reason: 'Label is invalid', field: 'label' }] });
    if (db.lke.some(c => c.label.toLowerCase() === label.toLowerCase())) return json(400, { errors: [{ reason: 'A cluster with this label already exists', field: 'label' }] });
    if (!PG_REGION_PAYLOAD.some(r => r.id === b.region && r.capabilities.includes('Kubernetes'))) return json(400, { errors: [{ reason: 'Invalid region', field: 'region' }] });
    if (!Array.isArray(b.node_pools) || !b.node_pools.length) return json(400, { errors: [{ reason: 'node_pools is required', field: 'node_pools' }] });
    for (const p of b.node_pools) {
      if (!typeById[p.type]) return json(400, { errors: [{ reason: 'Invalid node pool type', field: 'node_pools' }] });
      if (!Number.isInteger(p.count) || p.count < 1 || p.count > 100) return json(400, { errors: [{ reason: 'Invalid node pool count', field: 'node_pools' }] });
    }
    const c = { id: ++nextLkeId, label, region: b.region, k8s_version: b.k8s_version || '1.37', status: 'provisioning', tier: 'standard',
      control_plane: { high_availability: !!b.control_plane?.high_availability }, created: iso(Date.now()), updated: iso(Date.now()), tags: Array.isArray(b.tags) ? b.tags : [], pools: [] };
    if (b.control_plane?.acl?.enabled) {
      c.control_plane.acl = { enabled: true, addresses: { ipv4: b.control_plane.acl.addresses?.ipv4 || [], ipv6: b.control_plane.acl.addresses?.ipv6 || [] } };
      c.aclAdopted = true;
    }
    for (const input of b.node_pools) {
      const count = Number(input.count);
      const pool = mkPool(db, c, input.type, count, { tags: input.tags || [], notReady: Array.from({ length: count }, (_, i) => i) });
      pool.labels = { ...(input.labels || {}) };
      pool.taints = structuredClone(input.taints || []);
      pool.k8s_version = c.k8s_version;
      pool.autoscaler = input.autoscaler?.enabled
        ? { enabled: true, min: input.autoscaler.min, max: input.autoscaler.max }
        : { enabled: false, min: count, max: count };
      c.pools.push(pool);
      for (const n of pool.nodes) setTimeout(() => {
        n.status = 'ready';
        const inst = db.instances.find(i => i.id === n.instance_id); if (inst) inst.status = 'running';
      }, LKE_MS);
    }
    db.lke.push(c);
    setTimeout(() => { c.status = 'ready'; c.updated = iso(Date.now()); addEvent(db, 'lke_cluster_create', { id: c.id, type: 'lkecluster', label: c.label }); }, LKE_MS + 80);
    const { pools: hidden, ...out } = c;
    return json(200, out);
  }
  if (p === '/lke/clusters' && m === 'GET') return json(200, page(db.lke.map(({ pools, ...c }) => c)));
  if (seg[0] === 'lke' && seg[1] === 'clusters' && seg[2]) {
    const c = findCluster(db, seg[2]);
    if (!c) return json(404, { errors: [{ reason: 'Not found' }] });
    const pools = c.pools;
    const write = /\*|lke:read_write/.test(scopes);
    const out = () => { const { pools: hidden, ...cl } = c; return cl; };
    if (seg.length === 3 && m === 'GET') return json(200, out());
    if (seg.length === 3 && m === 'PUT') {
      if (!write) return json(403, { errors: [{ reason: 'Unauthorized' }] });
      if (b.label !== undefined) c.label = b.label;
      if (Array.isArray(b.tags)) c.tags = b.tags;
      if (b.k8s_version) c.k8s_version = b.k8s_version;
      if (b.control_plane && typeof b.control_plane.high_availability === 'boolean') c.control_plane.high_availability = b.control_plane.high_availability;
      c.updated = iso(Date.now());
      addEvent(db, b.k8s_version ? 'lke_cluster_update' : 'lke_cluster_update', { id: c.id, type: 'lkecluster', label: c.label });
      return json(200, out());
    }
    if (seg.length === 3 && m === 'DELETE') {
      if (!write) return json(403, { errors: [{ reason: 'Unauthorized' }] });
      db.lke = db.lke.filter(x => x !== c);
      db.instances = db.instances.filter(i => i.lke_cluster_id !== c.id);
      addEvent(db, 'lke_cluster_delete', { id: c.id, type: 'lkecluster', label: c.label });
      return json(200, {});
    }
    if (seg[3] === 'control_plane_acl' && seg.length === 4) {
      if (m === 'GET') return json(200, { acl: c.control_plane?.acl || { enabled: false, addresses: { ipv4: [], ipv6: [] } } });
      if (m === 'PUT') {
        if (!write) return json(403, { errors: [{ reason: 'Unauthorized' }] });
        const acl = b.acl || {};
        const prev = c.control_plane?.acl || { enabled: false, addresses: { ipv4: [], ipv6: [] } };
        c.control_plane.acl = { enabled: !!acl.enabled, addresses: { ipv4: acl.addresses?.ipv4 || prev.addresses?.ipv4 || [], ipv6: acl.addresses?.ipv6 || prev.addresses?.ipv6 || [] } };
        c.aclAdopted = true; c.updated = iso(Date.now());
        addEvent(db, 'lke_cluster_acl_update', { id: c.id, type: 'lkecluster', label: c.label });
        return json(200, { acl: c.control_plane.acl });
      }
    }
    if (seg[3] === 'regenerate' && m === 'POST') {
      if (!write) return json(403, { errors: [{ reason: 'Unauthorized' }] });
      addEvent(db, 'lke_cluster_kubeconfig_regenerate', { id: c.id, type: 'lkecluster', label: c.label });
      return json(200, {});
    }
    if (seg[3] === 'pools' && seg.length === 4 && m === 'GET') return json(200, page(pools.map(poolOut)));
    if (seg[3] === 'pools' && seg.length === 4 && m === 'POST') {
      if (!write) return json(403, { errors: [{ reason: 'Unauthorized' }] });
      if (!typeById[b.type] || !Number.isInteger(b.count) || b.count < 1 || b.count > 100) return json(400, { errors: [{ reason: 'Invalid node pool' }] });
      const pool = mkPool(db, c, b.type, b.count, { tags: b.tags || [], notReady: Array.from({ length: b.count }, (_, i) => i) });
      pool.labels = { ...(b.labels || {}) }; pool.taints = structuredClone(b.taints || []); pool.k8s_version = c.k8s_version;
      pool.autoscaler = b.autoscaler?.enabled ? { enabled: true, min: b.autoscaler.min, max: b.autoscaler.max } : { enabled: false, min: b.count, max: b.count };
      c.status = 'provisioning';
      for (const n of pool.nodes) setTimeout(() => { n.status = 'ready'; const i = db.instances.find(x => x.id === n.instance_id); if (i) i.status = 'running'; }, LKE_MS);
      setTimeout(() => { c.status = 'ready'; c.updated = iso(Date.now()); }, LKE_MS + 80);
      pools.push(pool);
      addEvent(db, 'lke_pool_create', { id: c.id, type: 'lkecluster', label: c.label });
      return json(200, poolOut(pool));
    }
    if (seg[3] === 'api-endpoints') return json(200, page([{ endpoint: `https://${c.id.toString(16)}-7d2b.${c.region}-2.linodelke.net:443` }]));
    if (seg[3] === 'dashboard') return json(200, { url: `https://dashboard.${c.id}.linodelke.net` });
    if (seg[3] === 'kubeconfig') {
      if (!/\*|lke:read_write/.test(scopes)) return json(401, { errors: [{ reason: 'Unauthorized' }] });
      const yaml = `apiVersion: v1\nkind: Config\nclusters:\n- name: lke${c.id}\n  cluster:\n    server: http://127.0.0.1:${req.socket.localPort}/kube/${c.id}\n    insecure-skip-tls-verify: true\ncontexts:\n- name: lke${c.id}-ctx\n  context:\n    cluster: lke${c.id}\n    user: lke${c.id}-admin\ncurrent-context: lke${c.id}-ctx\nusers:\n- name: lke${c.id}-admin\n  user:\n    token: mock-kube-token\n`;
      return json(200, { kubeconfig: Buffer.from(yaml).toString('base64') });
    }
    const pool = seg[3] === 'pools' && pools.find(x => x.id == seg[4]);
    if (pool && seg.length === 5 && m === 'PUT') {
      if (!write) return json(403, { errors: [{ reason: 'Unauthorized' }] });
      if (b.autoscaler) pool.autoscaler = b.autoscaler.enabled ? b.autoscaler : { enabled: false, min: pool.count, max: pool.count };
      if (b.labels !== undefined) pool.labels = { ...b.labels };
      if (b.taints !== undefined) pool.taints = structuredClone(b.taints);
      if (b.tags !== undefined) pool.tags = b.tags;
      if (b.count !== undefined && b.count !== pool.count) {
        while (pool.nodes.length < b.count) {
          const n = lkeNode(db, c, pool.type, 'not_ready'); pool.nodes.push(n);
          setTimeout(() => { n.status = 'ready'; const i = db.instances.find(x => x.id === n.instance_id); if (i) i.status = 'running'; }, LKE_MS);
        }
        if (pool.nodes.length > b.count) {
          const gone = pool.nodes.splice(b.count);
          db.instances = db.instances.filter(i => !gone.some(n => n.instance_id === i.id));
        }
        pool.count = b.count;
      }
      addEvent(db, 'lke_pool_update', { id: c.id, type: 'lkecluster', label: c.label });
      return json(200, poolOut(pool));
    }
    if (pool && seg.length === 5 && m === 'DELETE') {
      if (!write) return json(403, { errors: [{ reason: 'Unauthorized' }] });
      const gone = pool.nodes;
      c.pools = pools.filter(p => p !== pool);
      db.instances = db.instances.filter(i => !gone.some(n => n.instance_id === i.id));
      addEvent(db, 'lke_pool_delete', { id: c.id, type: 'lkecluster', label: c.label });
      return json(200, {});
    }
    if (pool && seg[5] === 'recycle' && m === 'POST') {
      if (!write) return json(403, { errors: [{ reason: 'Unauthorized' }] });
      const old = pool.nodes;
      db.instances = db.instances.filter(i => !old.some(n => n.instance_id === i.id));
      pool.nodes = [];
      pool.k8s_version = c.k8s_version;
      for (let k = 0; k < old.length; k++) {
        const n = lkeNode(db, c, pool.type, 'not_ready'); pool.nodes.push(n);
        setTimeout(() => { n.status = 'ready'; const i = db.instances.find(x => x.id === n.instance_id); if (i) i.status = 'running'; }, LKE_MS);
      }
      addEvent(db, 'lke_pool_recycle', { id: c.id, type: 'lkecluster', label: c.label });
      return json(200, {});
    }
    if (seg[3] === 'nodes' && seg[5] === 'recycle') {
      if (!write) return json(403, { errors: [{ reason: 'Unauthorized' }] });
      const owner = pools.find(x => x.nodes.some(n => n.id === seg[4]));
      const n = owner?.nodes.find(x => x.id === seg[4]);
      if (!n) return json(404, { errors: [{ reason: 'Not found' }] });
      const idx = owner.nodes.indexOf(n);
      db.instances = db.instances.filter(i => i.id !== n.instance_id);
      const nn = lkeNode(db, c, owner.type, 'not_ready'); owner.nodes.splice(idx, 1, nn);
      setTimeout(() => { nn.status = 'ready'; const i = db.instances.find(x => x.id === nn.instance_id); if (i) i.status = 'running'; }, LKE_MS);
      addEvent(db, 'lke_node_recycle', { id: c.id, type: 'lkecluster', label: c.label });
      return json(200, {});
    }
  }

  // Reserved IPs (GET list/types/detail, reserve, tags, RDNS, convert, assign, release)
  if (seg[0] === 'networking' && seg[1] === 'reserved' && seg[2] === 'ips') {
    if (!allowsScope(token, 'ips', m === 'GET' ? 'read_only' : 'read_write')) return json(401, { errors: [{ reason: 'Unauthorized' }] });
    if (seg.length === 3 && m === 'GET') return json(200, page(db.reservedIps || []));
    if (seg.length === 4 && seg[3] === 'types' && m === 'GET') {
      return json(200, page([{ id: 'reserved-ipv4', label: 'Reserved IPv4', price: { hourly: 0.0068, monthly: null }, region_prices: [], transfer: 0 }]));
    }
    if (seg.length === 3 && m === 'POST') {
      const region = String(b.region || '').trim();
      if (!region) return json(400, { errors: [{ reason: 'region is required', field: 'region' }] });
      if (b.tags !== undefined && !Array.isArray(b.tags)) return json(400, { errors: [{ reason: 'tags must be an array', field: 'tags' }] });
      const address = nextReservedAddress(db);
      const row = reservedIp(address, region, [...new Set((b.tags || []).map(String))]);
      db.reservedIps.push(row);
      addEvent(db, 'reserved_ip_create', { id: address, type: 'reserved_ip', label: address });
      return json(200, row);
    }
    const row = (db.reservedIps || []).find(x => x.address === seg[3]);
    if (!row) return json(404, { errors: [{ reason: 'Not found' }] });
    if (seg.length === 4 && m === 'GET') return json(200, row);
    if (seg.length === 4 && m === 'PUT') {
      if (!Array.isArray(b.tags)) return json(400, { errors: [{ reason: 'tags must be an array', field: 'tags' }] });
      row.tags = [...new Set(b.tags.map(String))];
      return json(200, row);
    }
    if (seg.length === 4 && m === 'DELETE') {
      db.reservedIps = db.reservedIps.filter(x => x !== row);
      if (row.assigned_entity?.type === 'linode') {
        const li = db.instances.find(i => i.id === row.assigned_entity.id);
        if (li && !(li.ipv4 || []).includes(row.address)) li.ipv4 = [...(li.ipv4 || []), row.address];
      }
      addEvent(db, 'reserved_ip_delete', { id: row.address, type: 'reserved_ip', label: row.address });
      return json(200, {});
    }
  }

  // Assign / update IP addresses. Reserved IP -> Linode assignment is exercised by the panel.
  if (seg[0] === 'networking' && seg[1] === 'ips') {
    if (!allowsScope(token, 'ips', m === 'GET' ? 'read_only' : 'read_write')) return json(401, { errors: [{ reason: 'Unauthorized' }] });
    if (seg.length === 2 && m === 'GET') return json(200, page(allNetworkIps(db)));
    if (seg.length === 3 && seg[2] === 'assign' && m === 'POST') {
      if (!allowsScope(token, 'linodes', 'read_write')) return json(401, { errors: [{ reason: 'Unauthorized' }] });
      const region = String(b.region || '');
      const assignments = Array.isArray(b.assignments) ? b.assignments : [];
      if (!region || !assignments.length) return json(400, { errors: [{ reason: 'region and assignments are required' }] });
      for (const a of assignments) {
        const row = (db.reservedIps || []).find(x => x.address === a.address);
        if (!row) return json(400, { errors: [{ reason: 'Address is not a reserved IP on this account', field: 'address' }] });
        if (row.region !== region) return json(400, { errors: [{ reason: 'All addresses and Linodes must be in the same region', field: 'region' }] });
        const target = db.instances.find(i => i.id === Number(a.linode_id));
        if (!target || target.region !== region) return json(400, { errors: [{ reason: 'Linode must be in the requested region', field: 'linode_id' }] });
        if (row.assigned_entity && row.assigned_entity.type !== 'linode') return json(400, { errors: [{ reason: 'This reserved IP is attached to a NodeBalancer or NAT Gateway' }] });
        const oldLinode = row.assigned_entity?.type === 'linode' ? db.instances.find(i => i.id === row.assigned_entity.id) : null;
        if (oldLinode && oldLinode.id !== target.id) {
          const otherPublic = (oldLinode.ipv4 || []).filter(ip => ip !== row.address && !isPrivateIPv4(ip)).length
            + (db.reservedIps || []).filter(x => x !== row && x.assigned_entity?.type === 'linode' && x.assigned_entity.id === oldLinode.id).length;
          if (!otherPublic) return json(400, { errors: [{ reason: 'All Linodes involved must end up with at least one public address', field: 'assignments' }] });
          oldLinode.ipv4 = (oldLinode.ipv4 || []).filter(ip => ip !== row.address);
        }
        if (!(target.ipv4 || []).includes(row.address)) target.ipv4 = [...(target.ipv4 || []), row.address];
        Object.assign(row, {
          region, linode_id: target.id, interface_id: null, assigned_entity: ripEntity('linode', target.id, target.label),
        });
      }
      addEvent(db, 'ip_assign', { id: assignments[0].linode_id, type: 'linode', label: 'IP assign' });
      return json(200, {});
    }
    if (seg.length === 3 && m === 'GET') {
      const ip = allNetworkIps(db).find(x => x.address === seg[2]);
      return ip ? json(200, ip) : json(404, { errors: [{ reason: 'Not found' }] });
    }
    if (seg.length === 3 && m === 'PUT') {
      let row = (db.reservedIps || []).find(x => x.address === seg[2]);
      if (!row) {
        const ip = allNetworkIps(db).find(x => x.address === seg[2]);
        if (!ip) return json(404, { errors: [{ reason: 'Not found' }] });
        if (b.reserved === true) {
          row = reservedIp(ip.address, ip.region, [], ip.assigned_entity, { rdns: ip.rdns || '', gateway: ip.gateway, subnet_mask: ip.subnet_mask, prefix: ip.prefix });
          db.reservedIps.push(row);
          addEvent(db, 'reserved_ip_convert', { id: row.address, type: 'reserved_ip', label: row.address });
          return json(200, row);
        }
        return json(200, ip);
      }
      if (b.rdns !== undefined) {
        if (!row.assigned_entity || row.assigned_entity.type !== 'linode') return json(400, { errors: [{ reason: 'RDNS can only be set for an IP assigned to a Linode' }] });
        row.rdns = b.rdns == null ? '' : String(b.rdns);
      }
      if (b.reserved === false) {
        db.reservedIps = db.reservedIps.filter(x => x !== row);
        if (row.assigned_entity?.type === 'linode') {
          const li = db.instances.find(i => i.id === row.assigned_entity.id);
          if (li && !(li.ipv4 || []).includes(row.address)) li.ipv4 = [...(li.ipv4 || []), row.address];
        }
        row.reserved = false;
      }
      return json(200, row);
    }
  }

  // Domains / DNS Manager
  if (seg[0] === 'domains') {
    if (!allowsScope(token, 'domains', m === 'GET' ? 'read_only' : 'read_write')) return json(401, { errors: [{ reason: 'Unauthorized' }] });
    const domainsRead = () => page(db.domains || []);
    const seenDomain = name => Object.values(data).some(x => (x.domains || []).some(d => d.domain === name));
    const newDomain = (value, extra = {}) => {
      const d = {
        id: ++nextDomainId, domain: value.domain, type: value.type, status: value.status || 'active',
        ttl_sec: value.ttl_sec === undefined ? 86400 : value.ttl_sec,
        refresh_sec: value.refresh_sec === undefined ? 14400 : value.refresh_sec,
        retry_sec: value.retry_sec === undefined ? 14400 : value.retry_sec,
        expire_sec: value.expire_sec === undefined ? 1209600 : value.expire_sec,
        soa_email: value.soa_email ?? null, master_ips: value.master_ips ?? [], axfr_ips: value.axfr_ips ?? [],
        group: null, description: value.description ?? null, tags: value.tags ?? [], ...extra,
      };
      db.domains.push(d);
      addDefaultNsRecords(db, d.id);
      return d;
    };
    if (seg.length === 1 && m === 'GET') return json(200, domainsRead());
    if (seg.length === 1 && m === 'POST') {
      const checked = validateDomainCreate(b);
      if (!checked.ok) return json(400, { errors: [{ reason: checked.errors.join('；') }] });
      if (seenDomain(checked.value.domain)) return json(400, { errors: [{ reason: 'Domain already exists', field: 'domain' }] });
      const d = newDomain(checked.value);
      addEvent(db, 'domain_create', { id: d.id, type: 'domain', label: d.domain });
      return json(200, d);
    }
    if (seg.length === 2 && seg[1] === 'import' && m === 'POST') {
      const domain = String(b.domain || '').trim().toLowerCase();
      const ns = String(b.remote_nameserver || '').trim();
      if (!domain || !ns) return json(400, { errors: [{ reason: 'domain and remote_nameserver are required' }] });
      if (seenDomain(domain)) return json(400, { errors: [{ reason: 'Domain already exists', field: 'domain' }] });
      if (String(process.env.MOCK_IMPORT_FAIL_DOMAINS || '').split(',').map(x => x.trim()).includes(domain)) {
        return json(502, { errors: [{ reason: 'AXFR failed: remote nameserver refused the zone transfer' }] });
      }
      const d = newDomain({ domain, type: 'master', soa_email: `hostmaster@${domain}`, ttl_sec: 86400, tags: [] });
      db.domainRecords[d.id].push({ id: ++nextRecordId, type: 'A', name: '', target: '203.0.113.220', priority: null, weight: null, port: null, protocol: null, service: null, tag: null, ttl_sec: 300, created: DOMAIN_TS, updated: DOMAIN_TS });
      addEvent(db, 'domain_import', { id: d.id, type: 'domain', label: d.domain });
      return json(200, d);
    }
    if (seg.length >= 2) {
      const d = (db.domains || []).find(x => String(x.id) === seg[1]);
      if (!d) return json(404, { errors: [{ reason: 'Not found' }] });
      const recs = () => (db.domainRecords?.[d.id] || (db.domainRecords[d.id] = []));
      if (seg.length === 2 && m === 'GET') return json(200, d);
      if (seg.length === 2 && m === 'PUT') {
        const checked = validateDomainUpdate(b);
        if (!checked.ok) return json(400, { errors: [{ reason: checked.errors.join('；') }] });
        Object.assign(d, checked.value);
        addEvent(db, 'domain_update', { id: d.id, type: 'domain', label: d.domain });
        return json(200, d);
      }
      if (seg.length === 2 && m === 'DELETE') {
        db.domains = db.domains.filter(x => x !== d);
        delete db.domainRecords[d.id];
        addEvent(db, 'domain_delete', { id: d.id, type: 'domain', label: d.domain });
        return json(200, {});
      }
      if (seg.length === 3 && seg[2] === 'clone' && m === 'POST') {
        const name = String(b.domain || '').trim().toLowerCase();
        if (!name) return json(400, { errors: [{ reason: 'domain is required', field: 'domain' }] });
        if (seenDomain(name)) return json(400, { errors: [{ reason: 'Domain already exists', field: 'domain' }] });
        const copy = newDomain({ ...d, domain: name, tags: [...(d.tags || [])] });
        db.domainRecords[copy.id] = recs().map(r => ({ ...r, id: ++nextRecordId }));
        addEvent(db, 'domain_clone', { id: copy.id, type: 'domain', label: copy.domain });
        return json(200, copy);
      }
      if (seg.length === 3 && seg[2] === 'zone-file' && m === 'GET') return json(200, { zone_file: zoneFileLines(db, d) });
      if (seg.length === 3 && seg[2] === 'records' && m === 'GET') {
        let rows = [...recs()];
        try {
          const f = JSON.parse(req.headers['x-filter'] || 'null');
          if (f && f.type !== undefined) {
            if (typeof f.type === 'string') rows = rows.filter(r => r.type === f.type);
            else if (f.type?.['+neq']) rows = rows.filter(r => r.type !== f.type['+neq']);
          }
        } catch {}
        return json(200, page(rows));
      }
      if (seg.length === 3 && seg[2] === 'records' && m === 'POST') {
        const checked = validateRecordInput(b);
        if (!checked.ok) return json(400, { errors: [{ reason: checked.errors.join('；') }] });
        const value = checked.value;
        const record = {
          id: ++nextRecordId, type: value.type, name: value.name ?? '', target: value.target,
          priority: value.priority ?? null, weight: value.weight ?? null, port: value.port ?? null,
          protocol: value.protocol ?? null, service: value.service ?? null, tag: value.tag ?? null,
          ttl_sec: value.ttl_sec === undefined ? 0 : value.ttl_sec, created: DOMAIN_TS, updated: DOMAIN_TS,
        };
        recs().push(record);
        addEvent(db, 'domain_record_create', { id: d.id, type: 'domain', label: d.domain });
        return json(200, record);
      }
      if (seg.length === 4 && seg[2] === 'records') {
        const record = recs().find(r => String(r.id) === seg[3]);
        if (!record) return json(404, { errors: [{ reason: 'Not found' }] });
        if (m === 'GET') return json(200, record);
        if (m === 'PUT') {
          const checked = validateRecordInput(b, { editing: true, type: record.type });
          if (!checked.ok) return json(400, { errors: [{ reason: checked.errors.join('；') }] });
          const value = checked.value;
          for (const k of ['name', 'target', 'priority', 'weight', 'port', 'protocol', 'service', 'tag', 'ttl_sec']) {
            if (k in value) record[k] = value[k];
          }
          if (record.type === 'SRV') record.name = '';
          record.updated = DOMAIN_TS;
          addEvent(db, 'domain_record_update', { id: d.id, type: 'domain', label: d.domain });
          return json(200, record);
        }
        if (m === 'DELETE') {
          db.domainRecords[d.id] = recs().filter(r => r !== record);
          addEvent(db, 'domain_record_delete', { id: d.id, type: 'domain', label: d.domain });
          return json(200, {});
        }
      }
    }
  }

  // images (private)
  if (seg[0] === 'images' && !/\*|images:/.test(scopes)) return json(401, { errors: [{ reason: 'Unauthorized' }] });
  if (p === '/images') return json(200, page(db.images));
  if (seg[0] === 'images' && seg[1] === 'private' && seg[2]) {
    const im = db.images.find(x => x.id === `private/${seg[2]}`);
    if (!im) return json(404, { errors: [{ reason: 'Not found' }] });
    if (seg.length === 3 && m === 'GET') return json(200, im);
    if (seg.length === 3 && m === 'PUT') { Object.assign(im, b, { updated: iso(Date.now()) }); addEvent(db, 'image_update', { id: Number(seg[2]), type: 'image', label: im.label }); return json(200, im); }
    if (seg.length === 3 && m === 'DELETE') { db.images = db.images.filter(x => x !== im); addEvent(db, 'image_delete', { id: Number(seg[2]), type: 'image', label: im.label }); return json(200, {}); }
    if (seg[3] === 'regions' && m === 'POST') {
      const want = b.regions || [];
      im.regions = want.map(r => im.regions.find(x => x.region === r) || { region: r, status: 'pending replication' });
      im.regions.filter(r => r.status !== 'available').forEach(r => setTimeout(() => { r.status = 'replicating'; setTimeout(() => { r.status = 'available'; }, 5000); }, 3000));
      im.total_size = im.size * im.regions.length;
      return json(200, im);
    }
  }

  // volumes
  if (p === '/volumes') return json(200, page(db.volumes));
  if (seg[0] === 'volumes') {
    const v = db.volumes.find(x => x.id == seg[1]);
    if (!v) return json(404, { errors: [{ reason: 'Not found' }] });
    if (seg.length === 2 && m === 'GET') return json(200, v);
    if (seg.length === 2 && m === 'DELETE') { db.volumes = db.volumes.filter(x => x !== v); return json(200, {}); }
    if (seg[2] === 'attach') {
      const target = db.instances.find(i => i.id === b.linode_id);
      setTimeout(() => Object.assign(v, { linode_id: b.linode_id, linode_label: target?.label }), 4000);
      return json(200, v);
    }
    if (seg[2] === 'detach') { setTimeout(() => Object.assign(v, { linode_id: null, linode_label: null }), 4000); return json(200, {}); }
    if (seg[2] === 'resize') { later(v, 'resizing', 'active', 7000, { size: b.size }); return json(200, v); }
  }
  json(404, { errors: [{ reason: 'Not found' }] });
}).listen(Number(process.env.MOCK_PORT || 18999), '127.0.0.1', function () { console.log('mock linode api on ' + this.address().port); });
