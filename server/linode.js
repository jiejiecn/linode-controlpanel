// Linode API v4 thin client
import { getApiCache } from './cache.js';

export const API = process.env.LINODE_API_URL || 'https://api.linode.com/v4';

export class LinodeError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function headersToObject(headers) {
  const out = {};
  if (!headers) return out;
  try {
    for (const [key, value] of headers) out[String(key).toLowerCase()] = value;
  } catch {
    for (const key of ['x-oauth-scopes', 'x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset', 'retry-after']) {
      const value = headers.get?.(key);
      if (value != null) out[key] = value;
    }
  }
  return out;
}

function headerGetter(headers) {
  return { get: name => headers?.[String(name).toLowerCase()] ?? null };
}

async function rawLinodeFetch(token, path, { method = 'GET', body, fetchImpl = fetch, onHeaders, headers = {} } = {}) {
  const res = await fetchImpl(API + path, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (onHeaders && res.headers?.get) onHeaders(res.headers);
  const headerObj = headersToObject(res.headers);
  const text = await res.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
  if (!res.ok) {
    let msg = data.errors?.map(e => (e.field ? `${e.field}: ` : '') + e.reason).join('; ') || `HTTP ${res.status}`;
    if (res.status === 429) msg = '请求过于频繁（429），请稍后再试';
    const err = new LinodeError(res.status, msg);
    err.headers = headerObj;
    throw err;
  }
  return { data, headers: headerObj };
}

export async function linodeFetch(token, path, opts = {}) {
  const { method = 'GET', fetchImpl = fetch, onHeaders, headers = {}, cache = true } = opts;
  const usingDefaultFetch = fetchImpl === fetch;

  // Writes must never be cached. Any write may change list/detail results, so bump the
  // token's cache epoch (before and after the request; a timeout/failure may still have
  // changed server-side state, and a read started during the write must not stick).
  if (method !== 'GET') {
    if (!usingDefaultFetch) return (await rawLinodeFetch(token, path, opts)).data;
    const apiCache = getApiCache();
    apiCache.invalidateToken(token);
    try {
      return (await rawLinodeFetch(token, path, opts)).data;
    } finally {
      apiCache.invalidateToken(token);
    }
  }

  // Unit tests use a custom fetchImpl and expect to see every call. Bypass caching then,
  // and allow internal live pollers to opt out with cache:false.
  if (!cache || !usingDefaultFetch) return (await rawLinodeFetch(token, path, opts)).data;

  try {
    const apiCache = getApiCache();
    const out = await apiCache.getOrLoad(token, path, headers, async () => {
      const r = await rawLinodeFetch(token, path, { method: 'GET', fetchImpl, onHeaders, headers });
      return { value: r.data, headers: r.headers };
    });
    if ((out.cache === 'hit' || out.cache === 'stale') && onHeaders) onHeaders(headerGetter(out.headers));
    return out.value;
  } catch (e) {
    if (e instanceof LinodeError) throw e;
    if (e && e.status) {
      const err = new LinodeError(e.status, e.message || '');
      if (e.retryAfterMs != null) err.retryAfterMs = e.retryAfterMs;
      if (e.cached) err.cached = true;
      throw err;
    }
    throw e;
  }
}

// Synchronous inspection used by batch endpoints (e.g. transfer history) to decide what
// can be rendered from cache and what still needs background warming.
export function peekCached(token, path, { headers = {} } = {}) {
  return getApiCache().peek(token, path, headers);
}

// Fetch all pages of a paginated collection (opts.maxPages caps very long collections such as events)
export async function fetchAll(token, path, opts = {}) {
  const { maxPages = Infinity, ...rest } = opts;
  const sep = path.includes('?') ? '&' : '?';
  let page = 1, pages = 1, out = [];
  do {
    const d = await linodeFetch(token, `${path}${sep}page=${page}&page_size=500`, rest);
    out = out.concat(d.data || []);
    pages = d.pages || 1;
    page++;
  } while (page <= pages && page <= maxPages);
  return out;
}

// ---------- events ----------
export const EVENT_DAYS = [7, 30, 90];
const sinceIso = (days, now) => new Date(now - days * 86400_000).toISOString().slice(0, 19); // Linode uses UTC without zone suffix
// X-Filter for events newer than `days` days, newest first
export function eventsFilter(days, now = Date.now()) {
  return JSON.stringify({ created: { '+gte': sinceIso(days, now) }, '+order_by': 'created', '+order': 'desc' });
}
// Same, limited to one entity. Linode requires entity.type together with entity.id.
export function eventsFilterForEntity(type, id, days, now = Date.now()) {
  return JSON.stringify({ 'entity.id': Number(id), 'entity.type': type, created: { '+gte': sinceIso(days, now) }, '+order_by': 'created', '+order': 'desc' });
}

// ---------- maintenance ----------
export const slimMaintenance = m => ({
  status: m.status || null, type: m.type || null, when: m.when || null, start_time: m.start_time || null, complete_time: m.complete_time || null,
  reason: m.reason || '', description: m.description || '', source: m.source || null, policy: m.maintenance_policy_set || null,
  entity: m.entity ? { id: m.entity.id, type: m.entity.type, label: m.entity.label } : null,
});
// ---------- billing ----------
// Invoice dated the 1st of a month = the previous month's usage. Amounts are USD numbers.
export const slimInvoice = i => ({
  id: i.id, label: i.label || `Invoice #${i.id}`, date: i.date,
  subtotal: Number(i.subtotal) || 0, tax: Number(i.tax) || 0, total: Number(i.total) || 0,
  taxSummary: (i.tax_summary || []).map(t => ({ name: t.name, tax: Number(t.tax) || 0 })),
});
// unit_price comes as a string ("0.018", or "None" for credits)
export const slimInvoiceItem = x => ({
  label: x.label || '', type: x.type || null, region: x.region || null, from: x.from || null, to: x.to || null,
  quantity: x.quantity ?? null, unit_price: x.unit_price == null || x.unit_price === 'None' ? null : x.unit_price,
  amount: Number(x.amount) || 0, tax: Number(x.tax) || 0, total: Number(x.total ?? x.amount) || 0,
});

// ---------- network transfer ----------
// Linode reports account transfer in GB (= GiB, rounded up) and per-resource transfer in bytes (NodeBalancers: MB)
export const GIB = 2 ** 30;
// overage prices from /network-transfer/prices: { global, regions: { 'id-cgk': 0.015, ... } }
export function parseTransferPrices(list = []) {
  const nt = list.find(p => p.id === 'network_transfer');
  // fallback (API unavailable): published prices as of 2026
  if (!nt) return { global: 0.005, regions: { 'id-cgk': 0.015, 'br-gru': 0.007 } };
  return {
    global: Number(nt.price?.hourly) || 0.005,
    regions: Object.fromEntries((nt.region_prices || []).map(r => [r.id, Number(r.hourly)])),
  };
}
// One account's transfer pools (global + region-specific) with usage per resource kind.
// acct: GET /account/transfer; instances: [{ region, used(bytes) }]; nbs: NodeBalancers (transfer.out in MB);
// obj: GET /object-storage/transfer or null; buckets: number of buckets
export function buildTransferPools({ acct, prices, instances = [], nbs = [], obj = null, buckets = 0 }) {
  const regional = acct?.region_transfers || [];
  // regions with their own pool: what the account reports plus every region with its own price
  const special = new Set([...regional.map(r => r.id), ...Object.keys(prices.regions || {})]);
  const poolOf = region => (special.has(region) ? region : 'global');
  const pool = (id, t) => ({
    id, used: t?.used ?? 0, quota: t?.quota ?? 0, billable: t?.billable ?? 0,
    price: id === 'global' ? prices.global : prices.regions?.[id] ?? prices.global,
    groups: { inst: { count: 0, used: 0 }, obj: { count: 0, used: 0 }, nb: { count: 0, used: 0 } },
  });
  const pools = [pool('global', acct), ...regional.map(r => pool(r.id, r))];
  const get = id => pools.find(p => p.id === id) || pools[0];
  const add = (id, kind, used, count = 1) => { const g = get(id).groups[kind]; g.count += count; g.used += used; };
  for (const i of instances) add(poolOf(i.region), 'inst', (i.used || 0) / GIB);
  for (const n of nbs) add(poolOf(n.region), 'nb', (n.transfer?.out || 0) / 1024);
  if (obj || buckets) {
    // object storage counts toward the global pool unless reported per region
    const regs = obj?.region_transfers || [];
    for (const r of regs) add(poolOf(r.id), 'obj', (r.used || 0) / GIB, 0);
    add('global', 'obj', Math.max(0, ((obj?.used || 0) - regs.reduce((s, r) => s + (r.used || 0), 0)) / GIB), buckets);
  }
  for (const p of pools) for (const g of Object.values(p.groups)) g.used = Math.round(g.used * 100) / 100;
  return pools;
}
// The 12 finished usage months before `now` (UTC), oldest first: ['2025-12', ..., '2026-11']
export function transferMonths(now = new Date(), n = 12) {
  const t = now.getUTCFullYear() * 12 + now.getUTCMonth();
  return Array.from({ length: n }, (_, i) => { const k = t - n + i; return `${Math.floor(k / 12)}-${String(k % 12 + 1).padStart(2, '0')}`; });
}
// invoice line items that are network transfer overage
export const isTransferItem = it => /network transfer/i.test(it.label || '');

// Keep only the fields the UI needs
export const slimEvent = e => ({
  id: e.id, action: e.action, created: e.created, status: e.status, username: e.username || null,
  duration: e.duration ?? null, message: e.message || null,
  entity: e.entity ? { id: e.entity.id, type: e.entity.type, label: e.entity.label } : null,
  secondary: e.secondary_entity ? { id: e.secondary_entity.id, type: e.secondary_entity.type, label: e.secondary_entity.label } : null,
});

// ---------- OAuth scopes ----------
// Keys we care about, as named in Linode OAuth scopes ("events" only needs read_only).
// Placement groups still have no scope of their own in X-OAuth-Scopes.
// Current tokens' X-OAuth-Scopes headers do not advertise a `vpc` entry even though
// VPC endpoints work (and follow the linodes permission level); parseScopes therefore
// falls back to linodes for vpc. An explicit vpc scope, when present, still wins.
export const SCOPE_KEYS = ['linodes', 'nodebalancers', 'volumes', 'events', 'lke', 'images', 'firewall', 'account', 'vpc', 'ips', 'domains'];
const LEVEL = { read_write: 2, read_only: 1, none: 0 };

// Parse the X-OAuth-Scopes header ("*" or "linodes:read_write volumes:read_only ...")
// Returns null (unknown) when the header is missing or not a scope list: some endpoints,
// e.g. /account/maintenance, answer "X-OAuth-Scopes: unknown", which must not be read as "no permissions".
export function parseScopes(header) {
  if (header == null) return null;
  const parts = String(header).trim().split(/[\s,]+/).filter(Boolean);
  const valid = parts.filter(p => p === '*' || /^[a-z_]+:(read_only|read_write)$/.test(p));
  if (!valid.length) return null;
  const out = Object.fromEntries(SCOPE_KEYS.map(k => [k, 'none']));
  for (const part of valid) {
    const [res, level = 'read_write'] = part.split(':');
    const keys = res === '*' ? SCOPE_KEYS : SCOPE_KEYS.filter(k => k === res);
    for (const k of keys) if ((LEVEL[level] ?? 0) > LEVEL[out[k]]) out[k] = level;
  }
  const explicitVpc = valid.some(p => p === '*' || p.startsWith('vpc:'));
  if (!explicitVpc && out.linodes) out.vpc = out.linodes;
  return out;
}
// Unknown (no scopes recorded, or key missing from an older record) counts as allowed; the API decides
export const scopeAllows = (scopes, key, need = 'read_only') => {
  if (!scopes || !(key in scopes)) return true;
  let level = scopes[key];
  // Tokens recorded during an earlier deploy may have vpc='none' because their
  // X-OAuth-Scopes header never advertised vpc. Current Linode VPC access follows
  // linodes, so fall back to it unless an explicit vpc scope is present.
  if (key === 'vpc' && level === 'none' && scopes.linodes) level = scopes.linodes;
  return LEVEL[level] >= LEVEL[need];
};

// Classify an error for display: auth = token invalid, scope = permission missing
export function classifyError(e, scopes, key) {
  if (e.status === 401 && (/invalid|expired|revoked/i.test(e.message) || scopeAllows(scopes, key))) return 'auth';
  if (e.status === 401 || e.status === 403) return 'scope';
  return 'other';
}

// Fetch a collection across many accounts; one failing account does not affect others.
// opts.scopeKey: skip accounts whose known scopes exclude this resource.
// Returns per-account scopes seen in response headers so the caller can persist them.
export async function listAll(accounts, path, opts = {}) {
  const { scopeKey, ...rest } = opts;
  const results = await Promise.all(accounts.map(async a => {
    const acc = { id: a.id, name: a.name };
    if (scopeKey && a.scopes && !scopeAllows(a.scopes, scopeKey)) {
      return { account: { ...acc, error: 'Token 没有该资源的权限', errorKind: 'scope' }, list: [] };
    }
    let seen;
    try {
      const list = await fetchAll(a.token, path, { ...rest, onHeaders: h => { seen = h.get('x-oauth-scopes') ?? seen; } });
      return { account: acc, list, scopes: parseScopes(seen) };
    } catch (e) {
      return { account: { ...acc, error: e.message, errorKind: classifyError(e, a.scopes, scopeKey) }, list: [], scopes: parseScopes(seen) };
    }
  }));
  return {
    accounts: results.map(r => r.account),
    items: results.flatMap(r => r.list.map(i => ({ ...i, accountId: r.account.id, accountName: r.account.name }))),
    scopes: Object.fromEntries(results.filter(r => r.scopes).map(r => [r.account.id, r.scopes])),
  };
}

// Volumes can only grow
export function validateResize(current, next) {
  const n = Number(next);
  if (!Number.isInteger(n)) return '容量必须是整数（GB）';
  if (n <= current) return `新容量必须大于当前容量 ${current} GB`;
  if (n > 16384) return '容量不能超过 16384 GB';
  return null;
}

// ---------- Kubernetes (LKE) ----------
// Compare "1.30" / "1.31.2" style versions
export function versionCmp(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}
// LKE only upgrades one minor version at a time: the smallest available version above the current one
export function upgradeTarget(current, versions = []) {
  const higher = versions.filter(v => versionCmp(v, current) > 0).sort(versionCmp);
  return higher[0] || null;
}
// Per-pool and cluster totals from pool type specs (typeSpecs: id -> { vcpus, memory(MB), label, class })
export function summarizePools(pools = [], typeSpecs = {}) {
  const out = pools.map(p => {
    const spec = typeSpecs[p.type] || {};
    const nodes = p.nodes || [];
    const ready = nodes.filter(n => n.status === 'ready').length;
    const vcpus = spec.vcpus || 0, memory = spec.memory || 0;
    return {
      id: p.id, type: p.type, typeLabel: spec.label || p.type, class: spec.class || null,
      count: p.count, ready, vcpus, memory, vcpuTotal: vcpus * p.count, memoryTotal: memory * p.count,
      autoscaler: p.autoscaler?.enabled ? { min: p.autoscaler.min, max: p.autoscaler.max } : null,
      tags: p.tags || [], labels: p.labels || {}, taints: p.taints || [],
    };
  });
  return {
    pools: out,
    nodes: out.reduce((s, p) => s + p.count, 0),
    ready: out.reduce((s, p) => s + p.ready, 0),
    vcpu: out.reduce((s, p) => s + p.vcpuTotal, 0),
    memory: out.reduce((s, p) => s + p.memoryTotal, 0),
  };
}

// NodeBalancer node address "ip:port" belongs to one of the instance IPs
export function nodeMatchesIps(address, ips = []) {
  const ip = String(address || '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  return ips.some(x => String(x).split('/')[0] === ip);
}

// Normalize the response of GET /linode/instances/{id}/ips across API generations.
// Current API (2026-12, v4.215.0) returns an object with public/private/vpc buckets;
// older responses and existing fixtures used a flat array.  VPC addresses are the
// private addresses used by NodeBalancer backends, so callers need them explicitly.
export function normalizeInstanceIps(payload) {
  const bare = value => String(value || '').split('/')[0] || null;
  const out = { publicIPv4: null, vpcIPv4: null, legacyPrivateIPv4: null, vpcId: null, subnetId: null, ipv6: null };
  if (Array.isArray(payload)) {
    for (const ip of payload) {
      if (!ip || ip.type !== 'ipv4') continue;
      const address = bare(ip.address);
      if (ip.public === true && !out.publicIPv4) out.publicIPv4 = address;
      else if (ip.public === false && !out.legacyPrivateIPv4) out.legacyPrivateIPv4 = address;
      // Some older fixtures included vpc metadata on flat entries.
      if (ip.vpc_id != null && !out.vpcIPv4) { out.vpcIPv4 = address; out.vpcId = ip.vpc_id; out.subnetId = ip.subnet_id ?? null; }
    }
    return out;
  }
  if (!payload || typeof payload !== 'object') return out;
  const v4 = payload.ipv4 || {};
  out.publicIPv4 = bare(v4.public?.[0]?.address);
  out.legacyPrivateIPv4 = bare(v4.private?.[0]?.address);
  const vpcList = Array.isArray(v4.vpc) ? v4.vpc : [];
  const vpc = vpcList.find(x => x && x.active) || vpcList[0] || null;
  out.vpcIPv4 = bare(vpc?.address);
  out.vpcId = vpc?.vpc_id ?? null;
  out.subnetId = vpc?.subnet_id ?? null;
  out.ipv6 = payload.ipv6?.slaac?.address || payload.ipv6?.global?.[0]?.address || null;
  return out;
}

// IPv4 CIDR helpers for allocating NodeBalancer's free /30 inside a VPC subnet.
export function ipv4ToInt(value) {
  const parts = String(value || '').trim().split('.');
  if (parts.length !== 4 || parts.some(p => !/^\d+$/.test(p) || Number(p) > 255)) return null;
  return parts.reduce((n, p) => ((n << 8) + Number(p)) >>> 0, 0);
}
function intToIpv4(n) {
  return [24, 16, 8, 0].map(shift => (Math.floor(n / 2 ** shift) % 256)).join('.');
}
export function parseIpv4Cidr(cidr) {
  const m = String(cidr || '').trim().match(/^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/);
  if (!m) return null;
  const prefix = Number(m[2]);
  if (prefix < 0 || prefix > 32) return null;
  const raw = ipv4ToInt(m[1]);
  if (raw == null) return null;
  const size = 2 ** (32 - prefix);
  const base = Math.floor(raw / size) * size;
  return { base, end: base + size - 1, prefix, size };
}
function cidrOverlaps(a, b) { return a.base <= b.end && b.base <= a.end; }

// Pick an unused, 4-byte aligned /30 inside subnetCidr.  Skip the subnet's
// network/broadcast blocks and every used range/address (hosts, gateways,
// existing NodeBalancer backend ranges).  Returns "a.b.c.d/30" or null.
export function findFreeSlash30(subnetCidr, usedRanges = [], usedAddresses = []) {
  const subnet = parseIpv4Cidr(subnetCidr);
  if (!subnet || subnet.size < 8) return null;
  const blocked = [];
  for (const r of usedRanges) {
    const p = parseIpv4Cidr(r);
    if (p) blocked.push(p);
  }
  for (const address of usedAddresses) {
    const n = ipv4ToInt(String(address || '').replace(/\/\d+$/, ''));
    if (n != null) blocked.push({ base: n, end: n });
  }
  const first = Math.ceil(subnet.base / 4) * 4;
  const last = subnet.end - 3;
  const total = Math.floor((last - first) / 4) + 1;
  // The top of a large subnet is usually enough; fall back to the bottom for
  // subnets that are heavily occupied near the end. Bound the scan on huge ranges.
  const ordered = [];
  for (let i = 0; i < Math.min(total, 4096); i++) ordered.push(last - i * 4);
  if (total > 4096) for (let i = 0; i < Math.min(total, 1024); i++) ordered.push(first + i * 4);
  for (const start of ordered) {
    if (start <= subnet.base || start + 3 >= subnet.end) continue; // don't consume network/broadcast
    const candidate = { base: start, end: start + 3 };
    if (blocked.some(x => cidrOverlaps(candidate, x))) continue;
    return `${intToIpv4(start)}/30`;
  }
  return null;
}
