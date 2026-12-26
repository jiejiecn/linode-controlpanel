// Boot templates, quick-provision preflight and the background batch boot orchestrator.
// Linode API specifics used here:
//   POST /linode/instances (image, root_pass, authorized_keys, metadata.user_data, interfaces, booted:false)
//   POST /linode/instances/{id}/boot; POST /networking/firewalls/{id}/devices
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { linodeFetch, fetchAll, LinodeError, scopeAllows, normalizeInstanceIps } from './linode.js';

export const MAX_QUANTITY = 10;

export const OS_CATALOG = [
  { id: 'linode/debian12', family: 'debian', label: 'Debian 12', version: 'bookworm', architecture: 'x86_64' },
  { id: 'linode/ubuntu24.04', family: 'ubuntu', label: 'Ubuntu 24.04 LTS', version: 'noble', architecture: 'x86_64' },
  { id: 'linode/rocky9', family: 'rocky', label: 'Rocky Linux 9', version: 'blue onyx', architecture: 'x86_64' },
  { id: 'linode/ubuntu22.04', family: 'ubuntu', label: 'Ubuntu 22.04 LTS', version: 'jammy', architecture: 'x86_64' },
];

export const BOOT_CONFIGS = [
  { id: 'basic', name: '基础型', typeId: 'g6-standard-2', description: '80 GB NVMe · 4 TB 流量', transferTb: 4, fallback: { vcpus: 2, memoryMb: 4096, diskMb: 81920, priceMonthly: 29 } },
  { id: 'general', name: '通用型', typeId: 'g6-standard-4', description: '160 GB NVMe · 6 TB 流量', transferTb: 6, badge: '推荐 · Web', fallback: { vcpus: 4, memoryMb: 8192, diskMb: 163840, priceMonthly: 58 } },
  { id: 'performance', name: '性能型', typeId: 'g6-dedicated-8', description: '320 GB NVMe · 10 TB 流量', transferTb: 10, fallback: { vcpus: 8, memoryMb: 16384, diskMb: 327680, priceMonthly: 148 } },
];

export const BOOTSTRAP_SCRIPTS = [
  { id: 'none', label: '不执行初始化脚本', description: '仅安装系统并开启 SSH 加固', body: '' },
  { id: 'nginx-ready', label: 'nginx-ready', description: 'cloud-init · 安装并启动 Nginx，写入 /healthz', body: 'package_update: true\npackages:\n  - nginx\nruncmd:\n  - [ systemctl, enable, --now, nginx ]\n  - [ sh, -c, "printf ok > /var/www/html/healthz" ]\n' },
  { id: 'docker-ready', label: 'Docker Engine', description: 'cloud-init · 安装 Docker Engine 与 Compose', body: 'packages:\n  - docker.io\n  - docker-compose-v2\nruncmd:\n  - [ systemctl, enable, --now, docker ]\n  - [ systemctl, enable, --now, containerd ]\n' },
  { id: 'internal-ready', label: 'Internal base', description: 'cloud-init · 内网基础环境与 SSH 加固', body: 'timezone: Asia/Shanghai\nruncmd:\n  - [ mkdir, -p, /opt/lumen ]\n  - [ sh, -c, "printf internal-ready > /opt/lumen/ready" ]\n' },
  { id: 'ci-runner', label: 'GitLab Runner', description: 'cloud-init · 安装 GitLab Runner 基础环境', body: 'runcmd:\n  - [ sh, -c, "curl -fsSL https://packages.gitlab.com/install/repositories/runner/gitlab-runner/script.deb.sh | bash && apt-get install -y gitlab-runner" ]\n' },
];

export const REGION_CATALOG = {
  'ap-northeast': { label: '东京', short: 'tyo', preferred: 1 },
  'ap-south': { label: '新加坡', short: 'sin', preferred: 2 },
  'eu-central': { label: '法兰克福', short: 'fra', preferred: 3 },
  'us-east': { label: '纽瓦克', short: 'ewr', preferred: 4 },
  'us-west': { label: '弗里蒙特', short: 'fre', preferred: 5 },
  'eu-west': { label: '伦敦', short: 'lon', preferred: 6 },
};

const PRESET_NAMES = { nginxReady: 'nginx-ready', dockerReady: 'docker-ready', internalReady: 'internal-ready', ciRunner: 'ci-runner' };
const iso = d => new Date(d || Date.now()).toISOString();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const nid = v => (v === null || v === undefined || v === '' ? null : String(v));
const isPrivateIPv4 = ip => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(String(ip || '').replace(/\/.*$/, ''));
const stableJson = v => JSON.stringify(v);

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return typeof fallback === 'function' ? fallback() : fallback; }
}
function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

export function slugifyBootName(name) {
  const s = String(name || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return (s || 'boot').slice(0, 26).replace(/-+$/g, '') || 'boot';
}
export function renderNamePattern(pattern, { n = 1, regionShort = '', date = new Date().toISOString().slice(0, 10) } = {}) {
  return String(pattern || '').replace(/\{n(?::0?(\d+))?\}/g, (_, w) => String(n).padStart(w ? Number(w) : 0, '0'))
    .replace(/\{region\}/g, regionShort || '').replace(/\{date\}/g, date);
}
export function validateLabel(label) {
  const s = String(label || '');
  if (s.length < 3 || s.length > 64) return '名称长度必须为 3–64 个字符';
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9_.-]*[A-Za-z0-9])$/.test(s)) return '名称必须以字母或数字开头和结尾，仅可包含字母、数字、-、_、.';
  if (/--|__|\.\./.test(s)) return '名称不能包含连续的 --、__ 或 ..';
  return null;
}
export function defaultNamingPattern(template, region) {
  return `${template.slug || slugifyBootName(template.name)}-${region?.short || 'reg'}-{n:02}`;
}
export function validateNamingPattern(pattern) {
  const s = String(pattern || '').trim();
  if (!s) return '请填写命名规则';
  if (s.length > 100) return '命名规则过长（最多 100 个字符）';
  return null;
}
export function generateRootPassword() {
  const bytes = crypto.randomBytes(30);
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*-_=+';
  let body = '';
  for (let i = 0; i < 24; i++) body += alphabet[bytes[i] % alphabet.length];
  return 'Lm9!' + body + 'aZ';
}
export function buildUserData(scriptId, passwordPolicy) {
  const script = BOOTSTRAP_SCRIPTS.find(s => s.id === scriptId) || BOOTSTRAP_SCRIPTS[0];
  return `#cloud-config\nssh_pwauth: ${passwordPolicy === 'disabled' ? 'false' : 'true'}\n${script.body || ''}`;
}
export function resolveNetworkForRegion(template, vpcs = [], regionId) {
  if (template.ipMode === 'public_only') return { ok: true, vpc: null, subnet: null, publicOnly: true };
  const primaryVpc = vpcs.find(v => nid(v.id) === nid(template.vpcId));
  if (!primaryVpc) return { ok: false, error: '模板引用的 VPC 不存在' };
  const primarySubnet = (primaryVpc.subnets || []).find(s => nid(s.id) === nid(template.subnetId));
  if (!primarySubnet) return { ok: false, error: '模板引用的 VPC 子网不存在' };
  if (primaryVpc.region === regionId) return { ok: true, vpc: primaryVpc, subnet: primarySubnet };
  const regionVpc = vpcs.find(v => v.region === regionId && v.label === primaryVpc.label);
  if (!regionVpc) return { ok: false, error: `区域 ${regionId} 没有与「${primaryVpc.label}」同名的 VPC` };
  const regionSubnet = (regionVpc.subnets || []).find(s => s.label === primarySubnet.label);
  if (!regionSubnet) return { ok: false, error: `区域 ${regionId} 的 ${regionVpc.label} 中没有同名子网 ${primarySubnet.label}` };
  return { ok: true, vpc: regionVpc, subnet: regionSubnet };
}
export function summarizeFirewall(fw) {
  const rules = fw.rules || {};
  return `${(rules.inbound || []).length} 入站 · ${(rules.outbound || []).length} 出站 · 入站默认${rules.inbound_policy === 'ACCEPT' ? '允许' : '拒绝'}`;
}

/**
 * @param {{loadAccounts:()=>any[], getMeta:()=>Promise<any>, dataDir:string, pollMs?:number, timeoutMs?:number, concurrency?:number}} opts
 */
export function createBootService({ loadAccounts, getMeta, dataDir, getCredentialService, pollMs = Number(process.env.BOOT_POLL_MS || 3000), maxPollMs = Number(process.env.BOOT_POLL_MAX_MS || 12000), timeoutMs = Number(process.env.BOOT_TIMEOUT_MS || 300000), concurrency = Number(process.env.BOOT_CONCURRENCY || 3) }) {
  const templatesFile = process.env.BOOT_TEMPLATES_FILE || path.join(dataDir, 'boot-templates.json');
  const jobsFile = process.env.BOOT_JOBS_FILE || path.join(dataDir, 'boot-jobs.json');
  const keyFile = path.join(dataDir, 'boot-secrets.key');
  let jobsState = readJson(jobsFile, () => ({ version: 1, nextNumber: 1287, jobs: [] }));
  if (!Array.isArray(jobsState.jobs)) jobsState = { version: 1, nextNumber: 1287, jobs: [] };
  if (!Number.isInteger(jobsState.nextNumber)) jobsState.nextNumber = 1287;
  const activeJobs = new Map();
  let secretKey = null;
  const creds = () => getCredentialService?.() || null;

  const loadTplStore = () => {
    const d = readJson(templatesFile, () => ({ version: 1, seeded: [], templates: [] }));
    if (!Array.isArray(d.templates)) d.templates = [];
    if (!Array.isArray(d.seeded)) d.seeded = [];
    return d;
  };
  const saveTplStore = d => writeJson(templatesFile, d);
  // Templates reference resources inside one account, so records belonging to an account that
  // is no longer configured cannot be used.  In particular, presets are recreated with a new
  // account id when the same login is added again; keeping the old generation made the library
  // show the same four recipes over and over.  Drop those records only when there is at least
  // one readable account, so a transient empty/unreadable token file cannot erase the library.
  function pruneOrphanTemplates(store, accounts) {
    if (!accounts.length) return false;
    const active = new Set(accounts.map(a => String(a.id)));
    const templates = store.templates.filter(t => active.has(String(t.accountId)));
    const seeded = store.seeded.filter(id => active.has(String(id)));
    const changed = templates.length !== store.templates.length || seeded.length !== store.seeded.length;
    store.templates = templates;
    store.seeded = seeded;
    return changed;
  }
  function removeAccountTemplates(accountId) {
    const store = loadTplStore();
    const id = String(accountId);
    const templates = store.templates.filter(t => String(t.accountId) !== id);
    const seeded = store.seeded.filter(s => String(s) !== id);
    const changed = templates.length !== store.templates.length || seeded.length !== store.seeded.length;
    if (changed) { store.templates = templates; store.seeded = seeded; saveTplStore(store); }
    return changed;
  }
  const saveJobs = () => writeJson(jobsFile, jobsState);

  function getKey() {
    if (secretKey) return secretKey;
    try { secretKey = Buffer.from(fs.readFileSync(keyFile, 'utf8').trim(), 'base64'); } catch {}
    if (!secretKey || secretKey.length !== 32) {
      secretKey = crypto.randomBytes(32); fs.mkdirSync(path.dirname(keyFile), { recursive: true }); fs.writeFileSync(keyFile, secretKey.toString('base64'), { mode: 0o600 });
    }
    return secretKey;
  }
  function encryptSecret(value) {
    const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', getKey(), iv);
    const ct = Buffer.concat([c.update(String(value), 'utf8'), c.final()]);
    return Buffer.from(JSON.stringify({ iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: ct.toString('base64') })).toString('base64');
  }
  function decryptSecret(value) {
    const o = JSON.parse(Buffer.from(value, 'base64').toString('utf8'));
    const d = crypto.createDecipheriv('aes-256-gcm', getKey(), Buffer.from(o.iv, 'base64'));
    d.setAuthTag(Buffer.from(o.tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(o.data, 'base64')), d.final()]).toString('utf8');
  }

  async function fetchVpcsWithSubnets(token) {
    const vpcs = await fetchAll(token, '/vpcs').catch(async e => { if (e.status === 401 || e.status === 403 || e.status === 404) throw e; return []; });
    return Promise.all(vpcs.map(async v => {
      if (Array.isArray(v.subnets)) return v;
      try { return { ...v, subnets: await fetchAll(token, `/vpcs/${v.id}/subnets`) }; } catch { return { ...v, subnets: [] }; }
    }));
  }
  async function getContext(account) {
    const out = { sshKeys: [], firewalls: [], vpcs: [], errors: [] };
    await Promise.all([
      fetchAll(account.token, '/profile/sshkeys').then(x => { out.sshKeys = x; }).catch(e => out.errors.push({ resource: 'sshKeys', message: e.message, status: e.status })),
      fetchAll(account.token, '/networking/firewalls').then(x => { out.firewalls = x; }).catch(e => out.errors.push({ resource: 'firewalls', message: e.message, status: e.status })),
      fetchVpcsWithSubnets(account.token).then(x => { out.vpcs = x; }).catch(e => out.errors.push({ resource: 'vpcs', message: e.message, status: e.status })),
    ]);
    return out;
  }

  function metaRegions(meta) {
    return Object.keys(meta.regions || {}).map(id => {
      const info = REGION_CATALOG[id];
      return { id, label: info?.label || meta.regions[id] || id, short: info?.short || String(id).split(/[-_]/).pop().slice(0, 3).toLowerCase() || 'reg', preferred: info?.preferred || 99, preferredRegion: !!info };
    }).sort((a, b) => a.preferred - b.preferred || a.id.localeCompare(b.id));
  }
  function buildConfigs(meta) {
    const specs = meta.typeSpecs || {};
    return BOOT_CONFIGS.map(def => {
      const s = specs[def.typeId] || {};
      const fb = def.fallback || {};
      return {
        id: def.id, name: def.name, typeId: def.typeId, badge: def.badge || '', description: def.description, transferTb: def.transferTb,
        vcpus: s.vcpus ?? fb.vcpus ?? 0, memoryMb: s.memory ?? fb.memoryMb ?? 0, diskMb: s.disk ?? fb.diskMb ?? 0,
        diskGb: Math.round((s.disk ?? fb.diskMb ?? 0) / 1024), priceMonthly: s.priceMonthly ?? fb.priceMonthly ?? null, isCustom: false,
      };
    });
  }
  function allTypes(meta) {
    return Object.entries(meta.typeSpecs || {}).map(([id, s]) => ({
      id, label: s.label || id, vcpus: s.vcpus || 0, memoryMb: s.memory || 0, diskGb: Math.round((s.disk || 0) / 1024),
      priceMonthly: s.priceMonthly ?? null, class: s.class || null,
    })).filter(t => t.id && t.vcpus > 0 && t.memoryMb > 0).sort((a, b) => a.vcpus - b.vcpus || a.memoryMb - b.memoryMb || a.id.localeCompare(b.id));
  }
  function resolveConfig(configId, meta) {
    const id = String(configId || 'general');
    if (id.startsWith('custom:')) {
      const typeId = id.slice(7); const spec = (meta.typeSpecs || {})[typeId]; if (!spec) return null;
      return { id, name: `自定义 · ${spec.label || typeId}`, typeId, badge: '', description: '自定义 Linode 规格', transferTb: null,
        vcpus: spec.vcpus || 0, memoryMb: spec.memory || 0, diskMb: spec.disk || 0, diskGb: Math.round((spec.disk || 0) / 1024), priceMonthly: spec.priceMonthly ?? null, isCustom: true };
    }
    return buildConfigs(meta).find(c => c.id === id) || null;
  }

  function uniqueSlug(store, accountId, base, ignoreId = null) {
    let baseSlug = slugifyBootName(base), slug = baseSlug, i = 2;
    while (store.templates.some(t => t.accountId === accountId && t.slug === slug && t.id !== ignoreId)) { slug = `${baseSlug.slice(0, 23)}-${i++}`; }
    return slug;
  }
  function buildPresets(account, ctx, now = iso()) {
    const keys = ctx.sshKeys || [], firewalls = ctx.firewalls || [], vpcs = ctx.vpcs || [];
    const byLabel = (arr, wanted) => wanted.map(l => arr.find(x => x.label === l)).filter(Boolean);
    const chooseFw = (labels, fallbackIndex = 0) => (byLabel(firewalls.filter(f => f.status !== 'disabled'), labels)[0] || firewalls.find(f => f.status !== 'disabled') || firewalls[fallbackIndex]);
    const networkFor = (labels) => {
      const found = vpcs.map(v => ({ v, s: (v.subnets || []).find(s => labels.includes(s.label)) || null })).find(x => x.s)
        || vpcs.map(v => ({ v, s: (v.subnets || [])[0] || null })).find(x => x.s);
      if (!found) return { ipMode: 'public_only', vpcId: null, subnetId: null };
      return { ipMode: 'public_private', vpcId: nid(found.v.id), subnetId: nid(found.s.id) };
    };
    const webNet = networkFor(['web', 'app', 'default', 'edge']);
    const appNet = networkFor(['app', 'web', 'default', 'edge']);
    const dbNet = networkFor(['db', 'default', 'edge', 'app']);
    const webKeys = byLabel(keys, ['ops-team', 'deploy-bot']); const webKeyIds = (webKeys.length ? webKeys : keys.slice(0, 2)).map(k => nid(k.id));
    const primaryKey = (byLabel(keys, ['ops-team'])[0] || keys[0]); const primaryKeyIds = primaryKey ? [nid(primaryKey.id)] : [];
    const ciKeys = (byLabel(keys, ['dev-ops', 'ci-runner']).length ? byLabel(keys, ['dev-ops', 'ci-runner']) : keys.slice(0, 2)).map(k => nid(k.id));
    const pol = (ids) => ids.length ? 'disabled' : 'generate';
    const fwWeb = chooseFw(['web-public', 'staging-fw', 'edge-fw', 'us-fw']);
    const fwInternal = chooseFw(['db-private', 'internal-only', 'staging-fw', 'edge-fw', 'us-fw']) || fwWeb;
    const fwCi = chooseFw(['ci-runner', 'web-public', 'staging-fw', 'edge-fw', 'us-fw']) || fwWeb;
    const mk = (suffix, name, description, slug, extra) => ({
      id: `${account.id}:preset:${suffix}`, accountId: account.id, name, description, slug, origin: 'preset', version: 1, createdAt: now, updatedAt: now,
      osId: 'linode/debian12', sshKeyIds: primaryKeyIds, credentialKeyIds: [], passwordPolicy: pol(primaryKeyIds), ipMode: webNet.ipMode, vpcId: webNet.vpcId, subnetId: webNet.subnetId,
      firewallId: fwWeb ? nid(fwWeb.id) : null, bootstrapId: 'none', tags: ['managed:lumen', 'role:boot'], ...extra,
    });
    return [
      mk('web-prod', 'Web 生产', 'Debian 12 · Nginx，对外提供 HTTP(S) 的生产主机', 'web-prod', { osId: 'linode/debian12', sshKeyIds: webKeyIds, passwordPolicy: pol(webKeyIds), ...webNet, firewallId: fwWeb ? nid(fwWeb.id) : null, bootstrapId: 'nginx-ready', tags: ['role:web', 'managed:lumen'] }),
      mk('docker', 'Docker 主机', 'Ubuntu 24.04 LTS · Docker Engine + Compose v2', 'docker', { osId: 'linode/ubuntu24.04', sshKeyIds: primaryKeyIds, passwordPolicy: pol(primaryKeyIds), ...appNet, firewallId: fwWeb ? nid(fwWeb.id) : null, bootstrapId: 'docker-ready', tags: ['role:docker', 'managed:lumen'] }),
      mk('internal', '内网服务', 'Rocky Linux 9 · 仅私网 VPC 的内部服务基础环境', 'internal', { osId: 'linode/rocky9', sshKeyIds: primaryKeyIds, passwordPolicy: pol(primaryKeyIds), ...(dbNet.ipMode === 'public_only' ? { ipMode: 'private_only', vpcId: null, subnetId: null } : { ipMode: 'private_only', vpcId: dbNet.vpcId, subnetId: dbNet.subnetId }), firewallId: fwInternal ? nid(fwInternal.id) : null, bootstrapId: 'internal-ready', tags: ['role:internal', 'managed:lumen'] }),
      mk('ci-runner', 'CI Runner', 'Ubuntu 22.04 LTS · GitLab Runner（Docker executor）', 'ci-runner', { osId: 'linode/ubuntu22.04', sshKeyIds: ciKeys, passwordPolicy: pol(ciKeys), ipMode: 'public_only', vpcId: null, subnetId: null, firewallId: fwCi ? nid(fwCi.id) : null, bootstrapId: 'ci-runner', tags: ['role:ci', 'managed:lumen'] }),
    ];
  }
  function labelsForTemplate(t, ctx) {
    const c = creds();
    const platformLabels = (t.credentialKeyIds || []).map(id => {
      const found = c?.listSshForAccount(t.accountId, { activeOnly: false }).find(k => k.id === id);
      return found ? found.name : null;
    }).filter(Boolean);
    return {
      osLabel: OS_CATALOG.find(o => o.id === t.osId)?.label || t.osId,
      sshKeys: [...(t.sshKeyIds || []).map(id => ctx.sshKeys.find(k => nid(k.id) === nid(id))?.label).filter(Boolean), ...platformLabels],
      firewall: ctx.firewalls.find(f => nid(f.id) === nid(t.firewallId))?.label || null,
      bootstrap: (BOOTSTRAP_SCRIPTS.find(s => s.id === t.bootstrapId) || BOOTSTRAP_SCRIPTS[0]).label,
      vpc: t.vpcId ? ctx.vpcs.find(v => nid(v.id) === nid(t.vpcId))?.label || null : null,
      subnet: t.subnetId ? ctx.vpcs.flatMap(v => v.subnets || []).find(s => nid(s.id) === nid(t.subnetId))?.label || null : null,
    };
  }
  async function ensureSeed(store, account) {
    if (store.seeded.includes(account.id)) return null;
    let ctx;
    try { ctx = await getContext(account); } catch (e) { return { id: account.id, name: account.name, error: e.message }; }
    if (ctx.errors.length === 3 && ctx.errors.some(e => e.status === 401)) return { id: account.id, name: account.name, error: ctx.errors[0].message };
    if (!store.templates.some(t => t.accountId === account.id)) {
      const presets = buildPresets(account, ctx);
      for (const t of presets) t.labels = labelsForTemplate(t, ctx);
      store.templates.push(...presets);
    }
    if (!store.seeded.includes(account.id)) store.seeded.push(account.id);
    return null;
  }
  async function listTemplates() {
    const store = loadTplStore(), accounts = loadAccounts(), errors = [];
    pruneOrphanTemplates(store, accounts);
    for (const a of accounts) { const err = await ensureSeed(store, a); if (err) errors.push(err); }
    saveTplStore(store);
    const jobs = jobsState.jobs;
    const month = iso().slice(0, 7);
    const usageBy = new Map();
    let usedThisMonth = 0, readySeconds = [], readyCount = 0;
    for (const j of jobs) {
      for (const h of j.hosts || []) {
        if (h.status === 'ready') {
          readyCount++;
          const key = `${j.templateId}@${j.templateVersion}`;
          usageBy.set(key, (usageBy.get(key) || 0) + 1);
          if (String(j.createdAt || '').slice(0, 7) === month) usedThisMonth++;
        }
      }
      if (j.completedAt && j.startedAt && j.hosts?.length && j.hosts.every(h => h.status === 'ready')) {
        readySeconds.push(Math.max(0, (Date.parse(j.completedAt) - Date.parse(j.startedAt)) / 1000));
      }
    }
    const accountRank = new Map(accounts.map((a, i) => [a.id, i]));
    const items = store.templates.map((t, i) => ({ ...t, usageCount: usageBy.get(`${t.id}@${t.version}`) || 0, _index: i }));
    items.sort((a, b) => ((accountRank.get(a.accountId) ?? 999) - (accountRank.get(b.accountId) ?? 999)) || (Number(b.origin === 'preset') - Number(a.origin === 'preset')) || (a._index - b._index));
    for (const t of items) delete t._index;
    return {
      items, accounts: accounts.map(a => ({ id: a.id, name: a.name })), errors,
      stats: { total: items.length, presets: items.filter(t => t.origin === 'preset').length, custom: items.filter(t => t.origin === 'custom').length,
        accounts: new Set(items.map(t => t.accountId)).size, usedThisMonth: usedThisMonth || 0,
        avgReadySeconds: readySeconds.length ? Math.round(readySeconds.reduce((a, b) => a + b, 0) / readySeconds.length) : null, completedJobs: readySeconds.length },
    };
  }
  function getTemplate(id) {
    const t = loadTplStore().templates.find(x => x.id === id);
    if (!t) throw new LinodeError(404, '开机模板不存在');
    return t;
  }
  function normalizeTemplateBody(body, existing = null) {
    const errs = [];
    const accountId = existing ? existing.accountId : String(body.accountId || '');
    if (!loadAccounts().some(a => a.id === accountId)) errs.push('请选择有效的归属账号');
    const name = String(body.name ?? existing?.name ?? '').trim();
    if (!name) errs.push('请填写模板名称'); else if (name.length > 80) errs.push('模板名称不能超过 80 个字符');
    const description = String(body.description ?? existing?.description ?? '').trim();
    if (description.length > 200) errs.push('模板说明不能超过 200 个字符');
    const osId = String(body.osId ?? existing?.osId ?? '');
    if (!OS_CATALOG.some(o => o.id === osId)) errs.push('请选择有效的操作系统镜像');
    let sshKeyIds = Array.isArray(body.sshKeyIds) ? body.sshKeyIds.map(nid).filter(Boolean) : [];
    sshKeyIds = [...new Set(sshKeyIds)];
    let credentialKeyIds = Array.isArray(body.credentialKeyIds ?? existing?.credentialKeyIds) ? (body.credentialKeyIds ?? existing.credentialKeyIds).map(nid).filter(Boolean) : [];
    credentialKeyIds = [...new Set(credentialKeyIds)];
    const passwordPolicy = String(body.passwordPolicy ?? existing?.passwordPolicy ?? 'disabled');
    if (!['disabled', 'generate'].includes(passwordPolicy)) errs.push('密码策略无效');
    if (passwordPolicy === 'disabled' && !sshKeyIds.length && !credentialKeyIds.length) errs.push('禁用密码登录时，至少需要选择一把 SSH 密钥');
    const ipMode = String(body.ipMode ?? existing?.ipMode ?? 'public_private');
    if (!['public_private', 'private_only', 'public_only'].includes(ipMode)) errs.push('IP 模式无效');
    let vpcId = nid(body.vpcId ?? existing?.vpcId), subnetId = nid(body.subnetId ?? existing?.subnetId);
    if (ipMode === 'public_only') { vpcId = null; subnetId = null; }
    else if (!vpcId || !subnetId) errs.push('需要私网 IP 时，请选择 VPC 与子网');
    const firewallId = nid(body.firewallId ?? existing?.firewallId);
    if (!firewallId) errs.push('请选择要绑定的防火墙');
    const bootstrapId = String(body.bootstrapId ?? existing?.bootstrapId ?? 'none');
    if (!BOOTSTRAP_SCRIPTS.some(s => s.id === bootstrapId)) errs.push('初始化脚本无效');
    let tags = body.tags !== undefined ? body.tags : existing?.tags || [];
    if (typeof tags === 'string') tags = tags.split(',');
    if (!Array.isArray(tags)) tags = [];
    tags = [...new Set(tags.map(t => String(t).trim()).filter(Boolean))];
    if (tags.length > 20) errs.push('标签最多 20 个');
    for (const t of tags) if (!/^[A-Za-z0-9_.:-]{1,50}$/.test(t)) { errs.push(`标签「${t}」格式无效（仅支持字母、数字、_ . : -）`); break; }
    if (errs.length) throw new LinodeError(400, errs[0]);
    return { accountId, name, description, osId, sshKeyIds, credentialKeyIds, passwordPolicy, ipMode, vpcId, subnetId, firewallId, bootstrapId, tags };
  }
  async function validateTemplateResources(account, t) {
    const ctx = await getContext(account);
    if (t.sshKeyIds.length && ctx.errors.some(e => e.resource === 'sshKeys')) throw new LinodeError(403, '无法读取该账号的 SSH 密钥，请检查 Token 的 Account 读取权限');
    for (const id of t.sshKeyIds) if (!ctx.sshKeys.some(k => nid(k.id) === id)) throw new LinodeError(400, `SSH 密钥不存在（ID ${id}）`);
    if (t.credentialKeyIds?.length) {
      const c = creds(); if (!c) throw new LinodeError(500, '凭据服务未初始化');
      const r = c.resolveSshKeys(account.id, t.credentialKeyIds);
      if (!r.ok) throw new LinodeError(400, r.errors[0]);
    }
    if (ctx.errors.some(e => e.resource === 'firewalls')) throw new LinodeError(403, '无法读取该账号的防火墙，请检查 Token 权限');
    if (!ctx.firewalls.some(f => nid(f.id) === t.firewallId)) throw new LinodeError(400, '所选防火墙不存在或不属于该账号');
    if (t.ipMode !== 'public_only') {
      if (ctx.errors.some(e => e.resource === 'vpcs')) throw new LinodeError(403, '无法读取该账号的 VPC，请检查 Token 的权限');
      const vpc = ctx.vpcs.find(v => nid(v.id) === t.vpcId); if (!vpc) throw new LinodeError(400, '所选 VPC 不存在或不属于该账号');
      if (!(vpc.subnets || []).some(s => nid(s.id) === t.subnetId)) throw new LinodeError(400, '所选子网不存在或不属于该 VPC');
    }
    return ctx;
  }
  async function createTemplate(body) {
    const accounts = loadAccounts(); const input = normalizeTemplateBody(body); const account = accounts.find(a => a.id === input.accountId);
    const ctx = await validateTemplateResources(account, input);
    const store = loadTplStore(); const now = iso();
    const tpl = { id: `tpl_${crypto.randomUUID()}`, accountId: input.accountId, ...input, slug: uniqueSlug(store, input.accountId, input.name), origin: 'custom', version: 1, createdAt: now, updatedAt: now };
    tpl.labels = labelsForTemplate(tpl, ctx);
    store.templates.push(tpl); saveTplStore(store); return tpl;
  }
  async function updateTemplate(id, body) {
    const store = loadTplStore(); const i = store.templates.findIndex(t => t.id === id); if (i < 0) throw new LinodeError(404, '开机模板不存在');
    const old = store.templates[i]; const input = normalizeTemplateBody({ ...old, ...body, accountId: old.accountId }, old);
    if (body.accountId !== undefined && body.accountId !== old.accountId) throw new LinodeError(400, '不能修改已有模板的归属账号');
    const ctx = await validateTemplateResources(loadAccounts().find(a => a.id === old.accountId), input);
    const tpl = { ...old, ...input, version: (old.version || 1) + 1, updatedAt: iso(), labels: labelsForTemplate(input, ctx) };
    store.templates[i] = tpl; saveTplStore(store); return tpl;
  }
  function cloneTemplate(id) {
    const store = loadTplStore(); const src = store.templates.find(t => t.id === id); if (!src) throw new LinodeError(404, '开机模板不存在');
    const now = iso(); const suffix = ' 副本'; let name = src.name.slice(0, 80 - suffix.length) + suffix;
    const tpl = { ...structuredClone(src), id: `tpl_${crypto.randomUUID()}`, name, slug: uniqueSlug(store, src.accountId, name), origin: 'custom', version: 1, createdAt: now, updatedAt: now };
    store.templates.push(tpl); saveTplStore(store); return tpl;
  }
  function deleteTemplate(id) {
    const store = loadTplStore(); const t = store.templates.find(x => x.id === id); if (!t) throw new LinodeError(404, '开机模板不存在');
    if (t.origin === 'preset') throw new LinodeError(400, '预制模板不能删除；可以复制为自定义模板后再修改');
    store.templates = store.templates.filter(x => x.id !== id); saveTplStore(store); return { ok: true };
  }

  async function options(accountId) {
    const accounts = loadAccounts(); const account = accounts.find(a => a.id === accountId);
    if (!account) throw new LinodeError(404, '账号不存在');
    const [meta, ctx] = await Promise.all([getMeta(), getContext(account)]);
    return {
      account: { id: account.id, name: account.name, email: account.email || '' },
      os: OS_CATALOG, scripts: BOOTSTRAP_SCRIPTS.map(s => ({ id: s.id, label: s.label, description: s.description })),
      configs: [...buildConfigs(meta), { id: 'custom', name: '自定义', typeId: null, badge: '', description: '自由选择 Linode 规格', transferTb: null, isCustom: true }],
      types: allTypes(meta), regions: metaRegions(meta),
      sshKeys: ctx.sshKeys.map(k => ({ id: nid(k.id), label: k.label })),
      credentialSshKeys: creds()?.listSshForAccount(accountId, { activeOnly: false }).map(k => ({ ...k })) || [],
      firewalls: ctx.firewalls.map(f => ({ id: nid(f.id), label: f.label, status: f.status, summary: summarizeFirewall(f) })),
      vpcs: ctx.vpcs.map(v => ({ id: nid(v.id), label: v.label, region: v.region, subnets: (v.subnets || []).map(s => ({ id: nid(s.id), label: s.label, ipv4: s.ipv4 })) })),
      errors: ctx.errors, can: { linodesWrite: scopeAllows(account.scopes, 'linodes', 'read_write'), firewallWrite: scopeAllows(account.scopes, 'firewall', 'read_write') },
    };
  }

  async function instanceLabels(account) {
    try { return (await fetchAll(account.token, '/linode/instances', { maxPages: 20 })).map(i => String(i.label).toLowerCase()); } catch { return []; }
  }
  async function preflight(templateId, body = {}) {
    const template = typeof templateId === 'string' ? getTemplate(templateId) : templateId;
    const accounts = loadAccounts(); const account = accounts.find(a => a.id === template.accountId);
    const errors = [];
    if (!account) throw new LinodeError(404, '模板归属的账号不存在');
    const meta = await getMeta();
    const config = resolveConfig(body.configId || 'general', meta);
    if (!config) errors.push('请选择有效的配置');
    const regions = metaRegions(meta);
    const requestedRegion = body.region ? regions.find(r => r.id === body.region) : null;
    if (body.region && !requestedRegion) errors.push('所选区域不可用');
    let region = requestedRegion || regions.find(r => r.id === regions.find(x => x.preferredRegion)?.id) || regions[0];
    const quantity = body.quantity === undefined ? 5 : Number(body.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) errors.push(`开机数量必须是 1–${MAX_QUANTITY} 之间的整数`);
    let namingPattern = String(body.namingPattern || '').trim();
    const ctx = await getContext(account);
    const useLegacyKeys = Array.isArray(body.sshKeyIds) ? body.sshKeyIds.map(nid).filter(Boolean) : (template.sshKeyIds || []);
    const usePlatformKeys = Array.isArray(body.credentialKeyIds) ? body.credentialKeyIds.map(nid).filter(Boolean) : (template.credentialKeyIds || []);
    const legacyIds = [...new Set(useLegacyKeys)], platformIds = [...new Set(usePlatformKeys)];
    if (ctx.errors.some(e => e.resource === 'sshKeys') && legacyIds.length) errors.push('无法读取该账号的 SSH 密钥，请检查 Token 的 Account 读取权限');
    if (ctx.errors.some(e => e.resource === 'firewalls')) errors.push('无法读取该账号的防火墙，请检查 Token 的权限');
    const resolvedKeys = legacyIds.map(id => ctx.sshKeys.find(k => nid(k.id) === nid(id))).filter(Boolean);
    if (resolvedKeys.length !== legacyIds.length) errors.push('所选的部分 Linode 账号 SSH 密钥已不存在，请更新模板或重新选择');
    const platformRes = creds() ? creds().resolveSshKeys(account.id, platformIds) : { ok: platformIds.length === 0, errors: platformIds.length ? ['凭据服务未初始化'] : [], keys: [] };
    if (!platformRes.ok) errors.push(...platformRes.errors);
    if (template.passwordPolicy === 'disabled' && !resolvedKeys.length && !platformRes.keys.length) errors.push('模板禁用了密码登录，但没有可用的 SSH 密钥');
    const firewall = ctx.firewalls.find(f => nid(f.id) === nid(template.firewallId));
    if (!firewall) errors.push('模板绑定的防火墙不存在，请更新模板');
    else if (firewall.status === 'disabled') errors.push('模板绑定的防火墙处于停用状态');
    const os = OS_CATALOG.find(o => o.id === template.osId); if (!os) errors.push('模板引用的操作系统镜像不在支持列表');
    const script = BOOTSTRAP_SCRIPTS.find(s => s.id === template.bootstrapId) || BOOTSTRAP_SCRIPTS[0];
    if (!scopeAllows(account.scopes, 'linodes', 'read_write')) errors.push('该账号的 Token 没有云主机（Linodes）读写权限');
    if (template.firewallId && !scopeAllows(account.scopes, 'firewall', 'read_write')) errors.push('该账号的 Token 没有防火墙（Firewalls）读写权限，无法自动绑定防火墙');
    const availableRegions = regions.filter(r => resolveNetworkForRegion(template, ctx.vpcs, r.id).ok).map(r => r.id);
    if (!requestedRegion && !availableRegions.includes(region.id)) region = regions.find(r => availableRegions.includes(r.id)) || region;
    if (requestedRegion && !availableRegions.includes(requestedRegion.id)) errors.push(`所选区域（${region.label || region.id}）无法解析模板的网络方案`);
    if (!namingPattern) namingPattern = defaultNamingPattern(template, region);
    const patternErr = validateNamingPattern(namingPattern); if (patternErr) errors.push(patternErr);
    if (quantity > 1 && !/\{n(?::0?\d+)?\}/.test(namingPattern)) errors.push('创建多台主机时，命名规则需要包含 {n} 或 {n:02}');
    const networkRes = resolveNetworkForRegion(template, ctx.vpcs, region.id);
    if (!networkRes.ok) errors.push(networkRes.error);
    const date = iso().slice(0, 10);
    let names = [];
    if (!patternErr) {
      names = Array.from({ length: Number.isInteger(quantity) && quantity > 0 ? Math.min(quantity, 100) : 0 }, (_, i) => renderNamePattern(namingPattern, { n: i + 1, regionShort: region.short, date }));
      const invalid = names.map(n => ({ n, err: validateLabel(n) })).find(x => x.err);
      if (invalid) errors.push(`命名结果「${invalid.n}」不符合主机名规则：${invalid.err}`);
      if (new Set(names.map(n => n.toLowerCase())).size !== names.length) errors.push('命名规则为多台主机生成了重复名称，请加入 {n}');
      if (names.length && !invalid) { const existing = new Set(await instanceLabels(account)); const clash = names.filter(n => existing.has(n.toLowerCase())); if (clash.length) errors.push(`名称已存在：${clash.slice(0, 3).join('、')}${clash.length > 3 ? ' 等' : ''}`); }
    }
    const ok = errors.length === 0;
    const checks = [
      { id: 'quota', label: '配额', detail: '提交时由 Linode 校验配额', state: 'info' },
      { id: 'region', label: '区域与规格', detail: `${region?.label || region?.id || '—'} · ${config?.name || '未选择配置'}`, state: config && region && (!config.isCustom || meta.typeSpecs?.[config.typeId]) ? 'ok' : 'fail' },
      { id: 'naming', label: '名称唯一', detail: names.length && !errors.some(e => e.includes('名称')) ? `${names.length} 个名称无冲突` : '请检查命名规则', state: names.length && !errors.some(e => e.includes('名称') || e.includes('命名')) ? 'ok' : 'fail' },
    ];
    return {
      ok, errors, checks, availableRegions,
      resolved: {
        account: { id: account.id, name: account.name, email: account.email || '' },
        template: { id: template.id, name: template.name, version: template.version, origin: template.origin, slug: template.slug, description: template.description },
        os, config, region, quantity, namingPattern, names,
        sshKeys: [...resolvedKeys.map(k => ({ id: nid(k.id), label: k.label, source: 'linode' })), ...platformRes.keys.map(k => ({ id: k.id, label: k.name, source: 'platform' }))],
        sshKeyIds: legacyIds, credentialKeyIds: platformIds,
        credentialKeys: platformRes.keys.map(k => ({ id: k.id, label: k.name, keyType: k.keyType, fingerprint: k.fingerprint })),
        firewall: firewall ? { id: nid(firewall.id), label: firewall.label, status: firewall.status, summary: summarizeFirewall(firewall) } : null,
        network: networkRes.ok ? { vpcId: nid(networkRes.vpc?.id), vpcLabel: networkRes.vpc?.label || null, vpcRegion: networkRes.vpc?.region || null, subnetId: nid(networkRes.subnet?.id), subnetLabel: networkRes.subnet?.label || null, subnetIpv4: networkRes.subnet?.ipv4 || null } : null,
        passwordPolicy: template.passwordPolicy, bootstrap: script, tags: template.tags || [],
        estimatedMonthly: config?.priceMonthly ? config.priceMonthly * (Number.isInteger(quantity) ? quantity : 0) : null,
      },
    };
  }

  function publicJob(job) {
    if (!job) return null;
    const copy = structuredClone(job);
    delete copy.idempotencyKey;
    for (const h of copy.hosts || []) { delete h.passwordEnc; }
    return copy;
  }
  function getJob(id) { return publicJob(jobsState.jobs.find(j => j.id === id)); }
  function getJobRaw(id) { return jobsState.jobs.find(j => j.id === id); }
  const nowElapsed = j => Math.max(0, Math.round((Date.parse(j.completedAt || iso()) - Date.parse(j.startedAt || j.createdAt)) / 1000));

  async function createJob(body = {}) {
    const idem = String(body.idempotencyKey || '').trim();
    if (!idem) throw new LinodeError(400, '缺少 idempotencyKey');
    const existing = jobsState.jobs.find(j => j.idempotencyKey === idem);
    if (existing) return publicJob(existing);
    const pre = await preflight(body.templateId, body);
    if (!pre.ok) throw new LinodeError(400, pre.errors.join('；'));
    // Two identical requests can both pass the first check while awaiting preflight.
    // Re-check synchronously right before inserting the job.
    const raced = jobsState.jobs.find(j => j.idempotencyKey === idem);
    if (raced) return publicJob(raced);
    const r = pre.resolved; const now = iso();
    const tpl = getTemplate(body.templateId);
    const number = jobsState.nextNumber++;
    const job = {
      id: `boot_${crypto.randomUUID()}`, number, idempotencyKey: idem,
      templateId: tpl.id, templateVersion: tpl.version, templateName: tpl.name, templateSlug: tpl.slug, templateOrigin: tpl.origin,
      accountId: tpl.accountId, accountName: r.account.name,
      configId: r.config.id, configName: r.config.name, configTypeId: r.config.typeId, config: r.config,
      region: r.region, regionId: r.region.id, regionLabel: r.region.label, regionShort: r.region.short,
      quantity: r.quantity, namingPattern: r.namingPattern, names: r.names, estimatedMonthly: r.estimatedMonthly,
      os: r.os, sshKeyIds: r.sshKeyIds || [], credentialKeyIds: r.credentialKeyIds || [], passwordPolicy: tpl.passwordPolicy, ipMode: tpl.ipMode, vpcId: r.network?.vpcId || null, vpcLabel: r.network?.vpcLabel || null,
      subnetId: r.network?.subnetId || null, subnetLabel: r.network?.subnetLabel || null, subnetIpv4: r.network?.subnetIpv4 || null,
      firewallId: r.firewall?.id || null, firewallLabel: r.firewall?.label || null, bootstrapId: tpl.bootstrapId, bootstrapLabel: r.bootstrap.label,
      tags: r.tags, createdAt: now, startedAt: null, completedAt: null, updatedAt: now, status: 'queued', elapsedSeconds: 0,
      hosts: r.names.map((name, index) => ({
        index, name, status: 'queued', phase: 'queued', instanceId: null, publicIPv4: null, privateIPv4: null, error: null, failedStep: null,
        firewallAttached: false, hasPassword: tpl.passwordPolicy === 'generate', passwordEnc: null, passwordRevealedAt: null, finishedAt: null,
        steps: { create: 'pending', access: 'pending', network: 'pending', boot: 'pending', ready: 'pending' },
      })),
    };
    jobsState.jobs.unshift(job); saveJobs(); scheduleJob(job.id);
    return publicJob(job);
  }

  function patchJob(id, fn) {
    const j = jobsState.jobs.find(x => x.id === id); if (!j) return null;
    fn(j); j.updatedAt = iso(); j.elapsedSeconds = nowElapsed(j); saveJobs(); return j;
  }
  function patchHost(jobId, index, fn) {
    return patchJob(jobId, j => { const h = j.hosts[index]; fn(h, j); });
  }
  function credentialsForJob(job) { return loadAccounts().find(a => a.id === job.accountId); }

  async function waitForInstance(token, id, statuses, timeout = timeoutMs) {
    const until = Date.now() + timeout;
    let last;
    let delay = pollMs;
    for (;;) {
      // Live status check: must never be served from the shared GET cache.
      last = await linodeFetch(token, `/linode/instances/${id}`, { cache: false });
      if (statuses.includes(last.status)) return last;
      const left = until - Date.now();
      if (left <= 0) throw new Error(`等待实例进入 ${statuses.join(' / ')} 超时（当前状态：${last.status || 'unknown'}）`);
      await sleep(Math.min(delay, left));
      delay = Math.min(maxPollMs, Math.max(pollMs, Math.round(delay * 1.5)));
    }
  }
  async function fetchInstanceIps(token, id, mode) {
    let info = null;
    try { info = normalizeInstanceIps(await linodeFetch(token, `/linode/instances/${id}/ips`, { cache: false })); } catch {}
    let inst = null; try { inst = await linodeFetch(token, `/linode/instances/${id}`, { cache: false }); } catch {}
    const addr = x => String(x || '').split('/')[0];
    const list = Array.isArray(inst?.ipv4) ? inst.ipv4.map(addr) : [];
    const pub = info?.publicIPv4 || list.find(x => !isPrivateIPv4(x));
    // Prefer the VPC address for VPC-backed hosts; fall back to the legacy
    // private IPv4 for older instances / fixtures.
    const priv = info?.vpcIPv4 || info?.legacyPrivateIPv4 || list.find(x => isPrivateIPv4(x));
    return {
      publicIPv4: mode !== 'private_only' ? addr(pub) || null : null,
      privateIPv4: mode !== 'public_only' ? addr(priv) || null : null,
      vpcIPv4: info?.vpcIPv4 || null, vpcId: info?.vpcId ?? null, subnetId: info?.subnetId ?? null,
    };
  }
  async function firewallHasDevice(token, firewallId, instanceId) {
    try { const devices = await fetchAll(token, `/networking/firewalls/${firewallId}/devices`); return devices.some(d => d.type === 'linode' && String(d.entity?.id ?? d.id) === String(instanceId)); } catch { return false; }
  }
  async function attachFirewall(token, firewallId, instanceId) {
    if (await firewallHasDevice(token, firewallId, instanceId)) return;
    await linodeFetch(token, `/networking/firewalls/${firewallId}/devices`, { method: 'POST', body: { type: 'linode', id: Number(instanceId) } });
  }
  async function createInstanceForJob(job, host) {
    const a = credentialsForJob(job); if (!a) throw new Error('模板归属账号已被移除');
    const context = await getContext(a);
    const keys = (job.sshKeyIds || []).map(id => context.sshKeys.find(k => nid(k.id) === nid(id))).filter(Boolean);
    if (keys.length !== (job.sshKeyIds || []).length) throw new Error('模板引用的 SSH 密钥已不存在');
    const platformIds = job.credentialKeyIds || [];
    const platformRes = platformIds.length ? creds()?.resolveSshKeys(job.accountId, platformIds) : { ok: true, errors: [], keys: [] };
    if (!platformRes?.ok) throw new Error((platformRes?.errors || ['凭据服务未初始化']).join('；'));
    const rootPass = generateRootPassword();
    const interfaces = [];
    if (job.ipMode === 'public_only' || job.ipMode === 'public_private') interfaces.push({ purpose: 'public', primary: true });
    if (job.ipMode === 'private_only' || job.ipMode === 'public_private') interfaces.push({ purpose: 'vpc', subnet_id: Number(job.subnetId), primary: job.ipMode === 'private_only' });
    const body = {
      region: job.regionId, type: job.configTypeId, label: host.name, image: job.os.id, root_pass: rootPass, booted: false,
      interface_generation: 'legacy_config', interfaces,
      authorized_keys: [...new Set([...keys.map(k => k.ssh_key), ...platformRes.keys.map(k => k.publicKey)].filter(Boolean))],
      metadata: { user_data: Buffer.from(buildUserData(job.bootstrapId, job.passwordPolicy), 'utf8').toString('base64') },
      tags: job.tags || [], backups_enabled: false,
    };
    if (!body.authorized_keys.length) delete body.authorized_keys;
    const created = await linodeFetch(a.token, '/linode/instances', { method: 'POST', body });
    return { created, rootPass };
  }

  async function runHost(jobId, index) {
    const initialJob = getJobRaw(jobId); if (!initialJob) return;
    let job = initialJob; let host = job.hosts[index];
    if (host.status === 'ready') return;
    patchHost(jobId, index, h => { h.status = 'running'; h.error = null; h.failedStep = null; h.phase = 'create'; });
    const a = credentialsForJob(job);
    if (!a) { patchHost(jobId, index, h => { h.status = 'failed'; h.error = '模板归属账号已被移除'; h.failedStep = 'create'; }); return; }
    const token = a.token;
    async function step(key, fn) {
      patchHost(jobId, index, h => { h.phase = key; h.steps[key] = 'active'; });
      try { const out = await fn(); patchHost(jobId, index, h => { h.steps[key] = 'done'; if (key === 'create') h.steps.access = 'active'; }); if (key === 'create') patchHost(jobId, index, h => { h.steps.access = 'done'; }); return out; }
      catch (e) { patchHost(jobId, index, h => { h.steps[key] = 'failed'; h.failedStep = key; }); throw e; }
    }
    try {
      host = getJobRaw(jobId).hosts[index];
      if (host.steps.create !== 'done') {
        const { created, rootPass } = await step('create', () => createInstanceForJob(job, host));
        patchHost(jobId, index, h => { h.instanceId = created.id; h.status = 'running'; h.phase = 'network'; if (job.passwordPolicy === 'generate') h.passwordEnc = encryptSecret(rootPass); });
      } else if (!host.instanceId) {
        throw new Error('此主机缺少实例 ID，无法继续');
      }
      await step('network', async () => {
        host = getJobRaw(jobId).hosts[index];
        if (!host.instanceId) throw new Error('实例尚未创建');
        const inst = await waitForInstance(token, host.instanceId, ['offline', 'stopped', 'running', 'provisioning'], timeoutMs);
        if (inst.status === 'provisioning') await waitForInstance(token, host.instanceId, ['offline', 'stopped', 'running'], timeoutMs);
        let ips = await fetchInstanceIps(token, host.instanceId, job.ipMode);
        // The VPC interface can become active a moment after the instance enters running.
        if (job.ipMode !== 'public_only' && !ips.privateIPv4) {
          for (let i = 0; i < 5 && !ips.privateIPv4; i++) { await sleep(1500); ips = await fetchInstanceIps(token, host.instanceId, job.ipMode); }
        }
        patchHost(jobId, index, h => { h.publicIPv4 = ips.publicIPv4; h.privateIPv4 = ips.privateIPv4; });
        if (job.firewallId && !host.firewallAttached) { await attachFirewall(token, job.firewallId, host.instanceId); patchHost(jobId, index, h => { h.firewallAttached = true; }); }
      });
      await step('boot', async () => {
        host = getJobRaw(jobId).hosts[index];
        let inst = await linodeFetch(token, `/linode/instances/${host.instanceId}`, { cache: false });
        if (!['running', 'booting', 'rebooting'].includes(inst.status)) {
          if (!['offline', 'stopped'].includes(inst.status)) inst = await waitForInstance(token, host.instanceId, ['offline', 'stopped', 'running'], timeoutMs);
          if (inst.status !== 'running') { await linodeFetch(token, `/linode/instances/${host.instanceId}/boot`, { method: 'POST', body: {} }); await waitForInstance(token, host.instanceId, ['running'], timeoutMs); }
        } else if (inst.status !== 'running') await waitForInstance(token, host.instanceId, ['running'], timeoutMs);
        const ips = await fetchInstanceIps(token, host.instanceId, job.ipMode);
        patchHost(jobId, index, h => { if (ips.publicIPv4) h.publicIPv4 = ips.publicIPv4; if (ips.privateIPv4) h.privateIPv4 = ips.privateIPv4; });
      });
      await step('ready', async () => {});
      patchHost(jobId, index, h => { h.status = 'ready'; h.phase = 'ready'; h.finishedAt = iso(); });
    } catch (e) {
      patchHost(jobId, index, h => { h.status = 'failed'; h.error = e.message || String(e); h.phase = 'failed'; });
    }
  }

  async function processJob(jobId) {
    let j = getJobRaw(jobId); if (!j) return;
    patchJob(jobId, jj => { jj.status = 'running'; jj.startedAt ||= iso(); jj.completedAt = null; });
    for (;;) {
      j = getJobRaw(jobId);
      const queue = j.hosts.filter(h => h.status === 'queued').map(h => h.index);
      if (!queue.length) break;
      let next = 0;
      await Promise.all(Array.from({ length: Math.min(Math.max(1, concurrency), queue.length) }, async () => {
        while (next < queue.length) { const idx = queue[next++]; await runHost(jobId, idx); }
      }));
    }
    j = getJobRaw(jobId);
    const failed = j.hosts.filter(h => h.status === 'failed').length, ready = j.hosts.filter(h => h.status === 'ready').length;
    patchJob(jobId, jj => { jj.status = ready === jj.hosts.length ? 'completed' : failed === jj.hosts.length ? 'failed' : 'partial'; jj.completedAt = iso(); });
  }

  function scheduleJob(jobId) {
    if (activeJobs.has(jobId)) return;
    const p = processJob(jobId).catch(err => { console.error('boot job failed:', err); const j = getJobRaw(jobId); if (j) patchJob(jobId, jj => { jj.status = 'failed'; jj.completedAt ||= iso(); }); }).finally(() => { activeJobs.delete(jobId); });
    activeJobs.set(jobId, p);
  }
  async function retryHost(jobId, index) {
    const j = getJobRaw(jobId); if (!j) throw new LinodeError(404, '开机任务不存在');
    const h = j.hosts[index]; if (!h) throw new LinodeError(404, '任务中没有这台主机');
    if (h.status !== 'failed') throw new LinodeError(400, '只有失败的主机可以重试');
    patchHost(jobId, index, hh => { hh.status = 'queued'; hh.error = null; hh.failedStep = null; hh.phase = 'queued'; for (const k of Object.keys(hh.steps)) if (hh.steps[k] === 'failed' || hh.steps[k] === 'active') hh.steps[k] = 'pending'; });
    if (h.steps.create === 'failed' && !h.instanceId) { /* keeps earlier done steps if any; for a fresh create all pending */ }
    patchJob(jobId, jj => { jj.completedAt = null; jj.status = 'queued'; });
    scheduleJob(jobId);
    return getJob(jobId);
  }
  function getJobState(id) {
    const j = getJobRaw(id); if (!j) return null;
    if (!j.completedAt && ['queued', 'running'].includes(j.status)) j.elapsedSeconds = nowElapsed(j);
    return publicJob(j);
  }
  function revealPassword(jobId, index) {
    const j = getJobRaw(jobId); if (!j) throw new LinodeError(404, '开机任务不存在');
    const h = j.hosts.find(x => x.index === Number(index) || x.name === index); if (!h) throw new LinodeError(404, '任务中没有这台主机');
    if (h.status !== 'ready') throw new LinodeError(409, '任务尚未完成，root 密码将在主机就绪后可查看');
    if (!h.passwordEnc) throw new LinodeError(410, '该主机没有可查看的密码（可能已查看、未生成或任务失败）');
    let password; try { password = decryptSecret(h.passwordEnc); } catch { throw new LinodeError(500, '无法解密生成的密码'); }
    h.passwordEnc = null; h.passwordRevealedAt = iso(); j.updatedAt = iso(); saveJobs();
    return { name: h.name, password, revealedAt: h.passwordRevealedAt };
  }
  async function resume() {
    let changed = false;
    for (const j of jobsState.jobs) {
      if (!j.hosts?.length) continue;
      if (['completed', 'partial', 'failed'].includes(j.status) && !j.hosts.some(h => h.status === 'queued' || h.status === 'running')) continue;
      for (const h of j.hosts) {
        if (h.status === 'running') { h.status = 'queued'; h.phase = 'queued'; changed = true; }
        for (const k of Object.keys(h.steps || {})) if (h.steps[k] === 'active') h.steps[k] = 'pending';
      }
      if (j.hosts.some(h => h.status === 'queued')) { j.status = 'queued'; j.completedAt = null; changed = true; scheduleJob(j.id); }
    }
    if (changed) saveJobs();
  }

  // Usage map for the credential library: count boot templates and hosts that depend on each
  // platform SSH key. Hosts still being provisioned count as active references and cannot be
  // removed until their job settles.
  // Last observed live instance IDs per account.  BootJobs are historical records,
  // so a host that the user later destroyed must not keep inflating key usage or
  // blocking key deletion.  The index refreshes this before listing credentials
  // and before SSH-key deletion; without it (unit tests / offline callers) we
  // fall back to the historical BootJob count.
  let credentialLiveInstances = null;
  async function refreshCredentialUsage() {
    const map = new Map();
    await Promise.all((loadAccounts() || []).map(async account => {
      try {
        const list = await fetchAll(account.token, '/linode/instances', { maxPages: 20, cache: false });
        map.set(String(account.id), new Set(list.map(i => String(i.id))));
      } catch { /* leave this account unknown; credentialUsage falls back for it */ }
    }));
    credentialLiveInstances = map;
    return map;
  }
  function credentialUsage() {
    const out = {};
    const touch = id => (out[id] ||= { templates: 0, hosts: 0, activeJobs: 0, lastUsedAt: null });
    for (const t of loadTplStore().templates) {
      for (const id of new Set(t.credentialKeyIds || [])) touch(id).templates++;
    }
    for (const j of jobsState.jobs) {
      const ids = new Set(j.credentialKeyIds || []);
      if (!ids.size) continue;
      for (const id of ids) {
        const u = touch(id);
        const live = j.accountId == null ? null : credentialLiveInstances?.get(String(j.accountId));
        for (const h of j.hosts || []) {
          const alive = live ? (h.instanceId != null && live.has(String(h.instanceId))) : true;
          if ((h.status === 'ready' || h.instanceId != null) && alive) {
            u.hosts++;
            const at = h.finishedAt || j.completedAt || j.updatedAt || j.createdAt;
            if (at && (!u.lastUsedAt || at > u.lastUsedAt)) u.lastUsedAt = at;
          }
          if (h.status === 'queued' || h.status === 'running') u.activeJobs++;
        }
      }
    }
    return out;
  }

  return { listTemplates, getTemplate, createTemplate, updateTemplate, cloneTemplate, deleteTemplate, removeAccountTemplates, options, preflight, createJob, getJob: getJobState, retryHost, revealPassword, resume, credentialUsage, refreshCredentialUsage, files: { templatesFile, jobsFile } };
}
