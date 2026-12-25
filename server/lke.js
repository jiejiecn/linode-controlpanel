// LKE cluster lifecycle orchestration on top of Linode API v4.
// Pure helpers are exported for tests; the service delays all network calls until a method runs.
import net from 'node:net';
import { LinodeError, linodeFetch, fetchAll, scopeAllows, upgradeTarget } from './linode.js';

const nodeClassOk = new Set(['standard', 'dedicated', 'highmem', 'premium']);
const TAINT_EFFECTS = new Set(['NoSchedule', 'PreferNoSchedule', 'NoExecute']);
const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v);
const str = v => String(v ?? '').trim();
const asText = v => v == null ? '' : String(v);

function num(v, min, max) {
  const n = Number(v);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < min || n > max) return null;
  return n;
}

export function normalizeK8sVersion(v) {
  const s = str(v).replace(/^v/i, '');
  return /^\d+\.\d+(?:\.\d+)?$/.test(s) ? s : '';
}

// Kubernetes qualified label/taint key: optional DNS subdomain prefix + name (<=63 chars).
export function validLabelKey(key) {
  const s = asText(key);
  if (!s) return false;
  const parts = s.split('/');
  if (parts.length > 2) return false;
  const name = parts[parts.length - 1];
  if (!name || !/^[A-Za-z0-9]([-A-Za-z0-9_.]*[A-Za-z0-9])?$/.test(name)) return false;
  if (parts.length === 2) {
    const prefix = parts[0];
    if (!prefix || prefix.length > 253 || !/^[a-z0-9]([-a-z0-9]*[a-z0-9])?(\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*$/.test(prefix)) return false;
  }
  return true;
}

export function validLabelValue(value) {
  const s = asText(value);
  if (!s) return true;
  return s.length <= 63 && /^([A-Za-z0-9]([-A-Za-z0-9_.]*[A-Za-z0-9])?)?$/.test(s);
}

export function normalizeLabels(input, errors, where = '节点标签') {
  if (input == null) return undefined;
  if (!isObject(input)) { errors.push(`${where}必须是键值对象`); return undefined; }
  const entries = Object.entries(input);
  if (entries.length > 20) errors.push(`${where}最多 20 项`);
  const out = {};
  for (const [key, value] of entries) {
    if (!validLabelKey(key)) { errors.push(`${where}的 key「${key}」不符合 Kubernetes 命名规则`); continue; }
    if (!validLabelValue(value)) { errors.push(`${where}的 value「${value}」不符合 Kubernetes 命名规则（最多 63 字符）`); continue; }
    out[key] = asText(value) || '';
  }
  return out;
}

export function normalizeTaints(input, errors) {
  if (input == null) return undefined;
  if (!Array.isArray(input)) { errors.push('节点污点必须是数组'); return undefined; }
  if (input.length > 20) errors.push('节点污点最多 20 项');
  const out = [];
  for (const t of input) {
    if (!isObject(t)) { errors.push('污点格式不正确'); continue; }
    const key = asText(t.key), value = asText(t.value), effect = asText(t.effect);
    if (!validLabelKey(key)) { errors.push(`污点 key「${key}」不符合 Kubernetes 命名规则`); continue; }
    if (!validLabelValue(value)) { errors.push(`污点 value「${value}」不符合 Kubernetes 命名规则`); continue; }
    if (!TAINT_EFFECTS.has(effect)) { errors.push('污点效果只能是 NoSchedule、PreferNoSchedule 或 NoExecute'); continue; }
    out.push({ key, value, effect });
  }
  return out;
}

export function normalizeTags(input, errors) {
  if (input == null) return undefined;
  if (!Array.isArray(input)) { errors.push('tags 必须是字符串数组'); return undefined; }
  const out = [];
  for (const raw of input) {
    const t = str(raw);
    if (!t) continue;
    if (t.length > 50 || !/^[A-Za-z0-9_.:-]+$/.test(t)) { errors.push(`标签「${t}」格式无效`); continue; }
    if (!out.includes(t)) out.push(t);
  }
  return out.slice(0, 50);
}

// Validate a CIDR / IP list and return normalized values in the matching family.
export function normalizeAclAddresses(input, errors) {
  const out = { ipv4: [], ipv6: [] };
  const src = isObject(input) ? input : {};
  for (const family of ['ipv4', 'ipv6']) {
    const list = src[family];
    if (list == null) continue;
    if (!Array.isArray(list)) { errors.push(`${family} 允许列表必须是数组`); continue; }
    if (list.length > 200) { errors.push(`${family} 允许列表最多 200 条`); continue; }
    for (const raw of list) {
      const s = str(raw);
      if (!s) continue;
      let addr = s, prefix = null;
      const slash = s.indexOf('/');
      if (slash >= 0) { addr = s.slice(0, slash); prefix = s.slice(slash + 1); }
      const familyId = net.isIP(addr);
      if (!familyId) { errors.push(`「${s}」不是有效的 IP 地址或 CIDR`); continue; }
      if ((family === 'ipv4' && familyId !== 4) || (family === 'ipv6' && familyId !== 6)) { errors.push(`「${s}」的地址族与 ${family} 不匹配`); continue; }
      if (prefix != null) {
        if (!/^\d{1,3}$/.test(prefix) || Number(prefix) > (familyId === 4 ? 32 : 128)) { errors.push(`「${s}」的 CIDR 前缀无效`); continue; }
        const normalized = `${addr}/${Number(prefix)}`;
        if (!out[family].includes(normalized)) out[family].push(normalized);
      } else if (!out[family].includes(addr)) out[family].push(addr);
    }
  }
  return out;
}

function normalizePoolInput(input, types, region, { create = true, errors }) {
  if (!isObject(input)) { errors.push('节点池格式不正确'); return null; }
  const p = {};
  if (create) {
    const type = str(input.type);
    if (!type || !types.some(t => t.id === type)) errors.push(`节点池规格「${type || '未选择'}」既不属于当前账号，也不支持 Kubernetes`);
    p.type = type;
    p.count = num(input.count, 1, 100) ?? (errors.push('节点数量必须是 1–100 之间的整数'), 1);
    const a = input.autoscaler;
    if (a != null && !isObject(a)) errors.push('autoscaler 必须是对象');
    if (isObject(a) && a.enabled) {
      const min = num(a.min, 1, 100), max = num(a.max, 1, 100);
      if (min == null || max == null || min > max) errors.push('自动伸缩范围不正确（1 ≤ 最小值 ≤ 最大值 ≤ 100）');
      else {
        if (p.count < min || p.count > max) errors.push('开启自动伸缩时，节点数量必须在最小与最大值之间');
        p.autoscaler = { enabled: true, min, max };
      }
    } else if (isObject(a) && a.enabled === false) p.autoscaler = { enabled: false };
    else p.autoscaler = { enabled: false };
    const labels = normalizeLabels(input.labels, errors); if (labels !== undefined) p.labels = labels;
    const taints = normalizeTaints(input.taints, errors); if (taints !== undefined) p.taints = taints;
    const tags = normalizeTags(input.tags, errors); if (tags !== undefined) p.tags = tags;
    if (input.disk_encryption === 'enabled' || input.disk_encryption === 'disabled') p.disk_encryption = input.disk_encryption;
  } else {
    if (input.type !== undefined) {
      if (str(input.type) && str(input.type) !== '') {
        // type is accepted only to detect attempts to change it; caller compares with the current pool.
        p.type = str(input.type);
      }
    }
    if (input.count !== undefined) {
      const n = num(input.count, 1, 100); if (n == null) errors.push('节点数量必须是 1–100 之间的整数'); else p.count = n;
    }
    if (input.autoscaler !== undefined) {
      const a = input.autoscaler;
      if (!isObject(a)) errors.push('autoscaler 必须是对象');
      else if (a.enabled) {
        const min = num(a.min, 1, 100), max = num(a.max, 1, 100);
        if (min == null || max == null || min > max) errors.push('自动伸缩范围不正确（1 ≤ 最小值 ≤ 最大值 ≤ 100）');
        else if (p.count !== undefined && (p.count < min || p.count > max)) errors.push('开启自动伸缩时，节点数量必须在最小与最大值之间');
        else p.autoscaler = { enabled: true, min, max };
      } else if (a.enabled === false) p.autoscaler = { enabled: false };
      else errors.push('autoscaler.enabled 必须是布尔值');
    }
    if (input.labels !== undefined) { const labels = normalizeLabels(input.labels, errors); if (labels !== undefined) p.labels = labels; }
    if (input.taints !== undefined) { const taints = normalizeTaints(input.taints, errors); if (taints !== undefined) p.taints = taints; }
    if (input.tags !== undefined) { const tags = normalizeTags(input.tags, errors); if (tags !== undefined) p.tags = tags; }
  }
  return p;
}

export function createLkeService({ loadAccounts, getOptions } = {}) {
  const optionCache = new Map();
  function account(id) {
    const a = loadAccounts().find(x => x.id === id);
    if (!a) throw new LinodeError(404, '账号不存在');
    return a;
  }
  function requireWrite(a) {
    if (!scopeAllows(a.scopes, 'lke', 'read_write')) throw new LinodeError(403, '该账号的 Token 没有 Kubernetes 的读写权限');
  }
  const monthly = (type, region) => {
    if (!type) return 0;
    const prices = Array.isArray(type.regionPrices) ? type.regionPrices : Array.isArray(type.region_prices) ? type.region_prices : [];
    const rp = prices.find(x => x.id === region);
    return Number(rp?.monthly ?? type.priceMonthly ?? type.price?.monthly ?? 0) || 0;
  };
  async function loadOptions(a) {
    const cached = optionCache.get(a.id);
    if (cached && Date.now() - cached.at < 60_000) return cached.value;
    const [versions, lkeTypes, regions, types] = await Promise.all([
      fetchAll(a.token, '/lke/versions'),
      fetchAll(a.token, '/lke/types').catch(() => []),
      fetchAll(a.token, '/regions'),
      fetchAll(a.token, '/linode/types'),
    ]);
    const value = {
      versions: versions.map(v => v.id).filter(Boolean),
      regions: regions.filter(r => !r.capabilities || r.capabilities.includes('Kubernetes')).map(r => ({ id: r.id, label: r.label || r.id })),
      nodeTypes: types.filter(t => nodeClassOk.has(t.class)).map(t => ({
        id: t.id, label: t.label, vcpus: t.vcpus, memory: t.memory, disk: t.disk, class: t.class,
        priceMonthly: Number(t.price?.monthly) || 0, priceHourly: Number(t.price?.hourly) || 0,
        regionPrices: (t.region_prices || []).map(r => ({ id: r.id, monthly: Number(r.monthly) || 0, hourly: Number(r.hourly) || 0 })),
      })),
      lkeTypes: lkeTypes.map(t => ({ id: t.id, label: t.label || t.id, price: { monthly: Number(t.price?.monthly) || 0, hourly: Number(t.price?.hourly) || 0 }, region_prices: t.region_prices || [] })),
    };
    optionCache.set(a.id, { at: Date.now(), value });
    return value;
  }
  function normalizeCreate(body, opt) {
    const errors = [];
    body = isObject(body) ? body : {};
    const label = str(body.label);
    if (!label) errors.push('请填写集群名称'); else if ([...label].length > 32) errors.push('集群名称不能超过 32 个字符');
    const region = str(body.region);
    if (!opt.regions.some(r => r.id === region)) errors.push('请选择支持 Kubernetes 的可用地域');
    const k8sVersion = normalizeK8sVersion(body.k8s_version);
    if (!opt.versions.includes(k8sVersion)) errors.push('所选 Kubernetes 版本当前不可用');
    const tags = normalizeTags(body.tags ?? [], errors) || [];
    const cp = isObject(body.control_plane) ? body.control_plane : {};
    const ha = cp.high_availability === true;
    if (cp.high_availability !== undefined && typeof cp.high_availability !== 'boolean') errors.push('control_plane.high_availability 必须是布尔值');
    let acl;
    if (isObject(cp.acl) && cp.acl.enabled === true) {
      const addresses = normalizeAclAddresses(cp.acl.addresses, errors);
      acl = { enabled: true, addresses };
    } else if (isObject(cp.acl) && cp.acl.enabled === false) {
      acl = { enabled: false, addresses: { ipv4: [], ipv6: [] } };
    }
    if (!Array.isArray(body.node_pools) || !body.node_pools.length) errors.push('至少需要添加 1 个节点池');
    const pools = (Array.isArray(body.node_pools) ? body.node_pools : []).slice(0, 10).map(p => normalizePoolInput(p, opt.nodeTypes, region, { create: true, errors })).filter(Boolean);
    if ((body.node_pools || []).length > 10) errors.push('一次最多配置 10 个节点池');
    const estimate = { nodeMonthly: 0, haMonthly: 0, totalMonthly: 0, nodes: 0, vcpu: 0, memoryGB: 0 };
    for (const p of pools) {
      const t = opt.nodeTypes.find(x => x.id === p.type); if (!t) continue;
      estimate.nodeMonthly += monthly(t, region) * (p.count || 0);
      estimate.nodes += p.count || 0; estimate.vcpu += (t.vcpus || 0) * (p.count || 0); estimate.memoryGB += ((t.memory || 0) / 1024) * (p.count || 0);
    }
    if (ha) estimate.haMonthly = monthly(opt.lkeTypes.find(t => t.id === 'lke-ha'), region);
    estimate.totalMonthly = estimate.nodeMonthly + estimate.haMonthly;
    const control_plane = { high_availability: ha };
    if (acl?.enabled) control_plane.acl = acl;
    const data = { label, region, k8s_version: k8sVersion, tags, control_plane, node_pools: pools };
    return { ok: errors.length === 0, errors, data, estimate, region };
  }
  async function options(accountId) {
    const a = account(accountId);
    const opt = await loadOptions(a);
    return { account: { id: a.id, name: a.name, email: a.email }, canWrite: scopeAllows(a.scopes, 'lke', 'read_write'), ...opt };
  }
  async function preflight(body) {
    const a = account(str(body?.accountId));
    const opt = await loadOptions(a);
    const r = normalizeCreate(body, opt);
    return { ok: r.ok, errors: r.errors, normalized: r.data, estimate: r.estimate };
  }
  async function create(body) {
    const a = account(str(body?.accountId));
    requireWrite(a);
    const opt = await loadOptions(a);
    const r = normalizeCreate(body, opt);
    if (!r.ok) throw new LinodeError(400, r.errors[0]);
    // labels are unique per account; tell the user before the request instead of surfacing a generic 400
    const list = await fetchAll(a.token, '/lke/clusters').catch(() => []);
    const dup = list.find(c => String(c.label || '').toLowerCase() === r.data.label.toLowerCase());
    if (dup) throw new LinodeError(409, `该账号下已存在同名集群「${dup.label}」，请更换名称`);
    const created = await linodeFetch(a.token, '/lke/clusters', { method: 'POST', body: r.data });
    optionCache.delete(a.id);
    return { cluster: { ...created, accountId: a.id, accountName: a.name }, estimate: r.estimate };
  }
  async function updateCluster(accountId, clusterId, body) {
    const a = account(accountId); requireWrite(a);
    body = isObject(body) ? body : {};
    const base = `/lke/clusters/${encodeURIComponent(clusterId)}`;
    const [cur, versions] = await Promise.all([linodeFetch(a.token, base), fetchAll(a.token, '/lke/versions').then(v => v.map(x => x.id))]);
    const patch = {}, errors = [];
    if (body.label !== undefined) {
      const label = str(body.label);
      if (!label || [...label].length > 32) errors.push('集群名称需要 1–32 个字符'); else patch.label = label;
    }
    if (body.tags !== undefined) { const t = normalizeTags(body.tags, errors); if (t !== undefined) patch.tags = t; }
    if (body.k8s_version !== undefined) {
      const v = normalizeK8sVersion(body.k8s_version);
      const target = upgradeTarget(cur.k8s_version, versions);
      if (v && v !== cur.k8s_version) {
        if (!target) errors.push('当前已是最新可用版本，不能升级');
        else if (v !== target) errors.push(`只能升级到下一个最新次版本 ${target}，不支持跳版或降级`);
        else patch.k8s_version = v;
      }
    }
    const cp = isObject(body.control_plane) ? body.control_plane : {};
    if (cp.high_availability !== undefined) {
      if (typeof cp.high_availability !== 'boolean') errors.push('high_availability 必须是布尔值');
      else if (cp.high_availability === false && cur.control_plane?.high_availability) errors.push('高可用控制平面开启后不可关闭');
      else if (cp.high_availability === true && !cur.control_plane?.high_availability) patch.control_plane = { high_availability: true };
    }
    if (errors.length) throw new LinodeError(400, errors[0]);
    if (!Object.keys(patch).length) return { cluster: cur, changed: false };
    const out = await linodeFetch(a.token, base, { method: 'PUT', body: patch });
    return { cluster: out, changed: true };
  }
  async function getAcl(a, clusterId) {
    const base = `/lke/clusters/${encodeURIComponent(clusterId)}`;
    try {
      const r = await linodeFetch(a.token, `${base}/control_plane_acl`);
      return r.acl || { enabled: false, addresses: { ipv4: [], ipv6: [] } };
    } catch (e) {
      // Clusters that have never adopted ACL can return 404/400 from this endpoint; treat as disabled.
      if (e.status === 404 || e.status === 400) return { enabled: false, addresses: { ipv4: [], ipv6: [] } };
      throw e;
    }
  }
  async function getAclFor(accountId, clusterId) {
    const a = account(accountId);
    return { acl: await getAcl(a, clusterId) };
  }
  async function updateAcl(accountId, clusterId, body) {
    const a = account(accountId); requireWrite(a);
    const errors = [];
    if (typeof body?.enabled !== 'boolean') errors.push('enabled 必须是布尔值');
    const addresses = normalizeAclAddresses(body?.addresses || { ipv4: body?.ipv4 || [], ipv6: body?.ipv6 || [] }, errors);
    if (errors.length) throw new LinodeError(400, errors[0]);
    const cur = await getAcl(a, clusterId);
    const adopted = cur.adopted === true || cur.enabled === true || (cur.addresses?.ipv4?.length || 0) > 0 || (cur.addresses?.ipv6?.length || 0) > 0;
    if (body.enabled === false && !cur.enabled && !adopted) throw new LinodeError(400, 'ACL 尚未启用；只有已采用的 ACL 才能切换开关状态');
    // Once adopted, an explicit PUT keeps the ACL object and only changes enabled / addresses.
    const payload = { acl: { enabled: body.enabled, addresses } };
    const out = await linodeFetch(a.token, `/lke/clusters/${encodeURIComponent(clusterId)}/control_plane_acl`, { method: 'PUT', body: payload });
    return { acl: out.acl || payload.acl };
  }
  async function regenerateKubeconfig(accountId, clusterId) {
    const a = account(accountId); requireWrite(a);
    await linodeFetch(a.token, `/lke/clusters/${encodeURIComponent(clusterId)}/regenerate`, { method: 'POST', body: { kubeconfig: true } });
    return { ok: true };
  }
  async function createPool(accountId, clusterId, body) {
    const a = account(accountId); requireWrite(a);
    const base = `/lke/clusters/${encodeURIComponent(clusterId)}`;
    const [opt, cluster] = await Promise.all([loadOptions(a), linodeFetch(a.token, base)]);
    const errors = [];
    const p = normalizePoolInput(body, opt.nodeTypes, cluster.region, { create: true, errors });
    if (errors.length) throw new LinodeError(400, errors[0]);
    const created = await linodeFetch(a.token, `${base}/pools`, { method: 'POST', body: p });
    return { pool: created, poolId: created.id };
  }
  async function updatePool(accountId, clusterId, poolId, body) {
    const a = account(accountId); requireWrite(a);
    const base = `/lke/clusters/${encodeURIComponent(clusterId)}`;
    const pools = await fetchAll(a.token, `${base}/pools`);
    const cur = pools.find(p => String(p.id) === String(poolId));
    if (!cur) throw new LinodeError(404, '节点池不存在');
    const errors = [];
    const p = normalizePoolInput(body, [], '', { create: false, errors });
    if (p.type !== undefined && p.type !== cur.type) errors.push('节点池规格不可修改；请新建节点池后删除旧池');
    if (errors.length) throw new LinodeError(400, errors[0]);
    // The API treats labels / taints as complete replacements; don't send keys the user did not change.
    const effectiveCount = p.count ?? cur.count;
    if (p.autoscaler?.enabled) {
      if (effectiveCount < p.autoscaler.min || effectiveCount > p.autoscaler.max) throw new LinodeError(400, '开启自动伸缩时，节点数量必须在最小与最大值之间');
    }
    const payload = {};
    for (const k of ['count', 'autoscaler', 'labels', 'taints', 'tags']) if (p[k] !== undefined) payload[k] = p[k];
    if (!Object.keys(payload).length) return { pool: cur };
    const out = await linodeFetch(a.token, `${base}/pools/${encodeURIComponent(poolId)}`, { method: 'PUT', body: payload });
    return { pool: out };
  }
  async function deletePool(accountId, clusterId, poolId) {
    const a = account(accountId); requireWrite(a);
    const base = `/lke/clusters/${encodeURIComponent(clusterId)}`;
    const pools = await fetchAll(a.token, `${base}/pools`);
    if (!pools.some(p => String(p.id) === String(poolId))) throw new LinodeError(404, '节点池不存在');
    if (pools.length <= 1) throw new LinodeError(409, '至少保留 1 个节点池，避免集群没有可调度的节点；请先添加新节点池');
    await linodeFetch(a.token, `${base}/pools/${encodeURIComponent(poolId)}`, { method: 'DELETE' });
    return { ok: true };
  }
  async function deleteCluster(accountId, clusterId) {
    const a = account(accountId); requireWrite(a);
    await linodeFetch(a.token, `/lke/clusters/${encodeURIComponent(clusterId)}`, { method: 'DELETE' });
    optionCache.delete(a.id);
    return { ok: true };
  }
  return { options, preflight, create, updateCluster, getAcl, getAclFor, updateAcl, regenerateKubeconfig, createPool, updatePool, deletePool, deleteCluster,
    _internals: { normalizeCreate, normalizePoolInput, normalizeAclAddresses, validLabelKey, validLabelValue, normalizeTags } };
}
