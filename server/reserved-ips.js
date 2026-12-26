// Reserved IP service for LUMEN.
//
// Official API (v4):
//   GET    /networking/reserved/ips                   list reserved public IPv4s
//   GET    /networking/reserved/ips/types             hourly pricing
//   POST   /networking/reserved/ips                   { region, tags? }
//   PUT    /networking/reserved/ips/{address}         { tags } (full replacement)
//   DELETE /networking/reserved/ips/{address}         unreserve
//   POST   /networking/ips/assign                     { region, assignments: [{ address, linode_id }] }
//   PUT    /networking/ips/{address}                  { rdns } or { reserved: true }
//
// A Reserved IP belongs to the account, not to a resource: deleting a Linode leaves
// the address reserved and still billable. Releasing a bound address converts it to
// an ephemeral IP attached to the resource (or returns an unbound address to the
// pool). Only Linodes can be (re)assigned from this module; NodeBalancer IPs are
// chosen when the NodeBalancer is created and NAT Gateway addresses are managed by
// the NAT Gateway flow.
import { linodeFetch, fetchAll, LinodeError, scopeAllows, classifyError, parseScopes } from './linode.js';
import { normalizeTags } from '../web/firewall.js';

export const RESERVED_TAGS_MAX = 20;
const IPV4_RE = /^(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const REGION_RE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const PRICING_TTL_MS = 60 * 60 * 1000;

export function isValidReservedAddress(address) {
  return typeof address === 'string' && IPV4_RE.test(address.trim());
}

export function validateReserveInput(input = {}) {
  const body = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const errors = [];
  const region = typeof body.region === 'string' ? body.region.trim().toLowerCase() : '';
  if (!region) errors.push('请选择 Reserved IP 的地域');
  else if (region.length > 64 || !REGION_RE.test(region)) errors.push(`地域代码「${region}」格式无效`);
  const tagResult = normalizeTags(body.tags == null ? [] : body.tags);
  errors.push(...tagResult.errors);
  return {
    ok: errors.length === 0,
    errors,
    value: errors.length ? null : { region, tags: tagResult.tags },
  };
}

export function validateRdnsValue(value) {
  if (value == null || String(value).trim() === '') return { ok: true, value: null };
  if (typeof value !== 'string') return { ok: false, error: '反向 DNS 必须是文本' };
  const v = value.trim();
  if (v.length > 253) return { ok: false, error: '反向 DNS 不能超过 253 个字符' };
  if (/\s/.test(v)) return { ok: false, error: '反向 DNS 不能包含空白字符' };
  // The API validates the hostname itself; keep local checks to shape / length only.
  return { ok: true, value: v };
}

export function validateTagsValue(tags) {
  const result = normalizeTags(tags == null ? [] : tags);
  return { ok: result.errors.length === 0, errors: result.errors, value: result.errors.length ? null : result.tags };
}

function accountFor(list, accountId) {
  const id = String(accountId == null ? '' : accountId).trim();
  if (!id) throw new LinodeError(400, '请选择账号');
  const account = (list || []).find(a => String(a.id) === id);
  if (!account) throw new LinodeError(404, '账号不存在');
  return account;
}

function requireScope(account, key, need, label) {
  if (!scopeAllows(account.scopes, key, need)) {
    throw new LinodeError(403, `该账号的 Token 没有${label}${need === 'read_write' ? '的读写' : ''}权限`);
  }
}

function wrapError(e, prefix, permissionHint = '') {
  const reason = String(e?.message || e || '').trim() || '请求被 Linode API 拒绝';
  const status = Number(e?.status);
  if (!status) return new LinodeError(502, `${prefix}：无法连接 Linode API（${reason}）`);
  if (status === 401) return new LinodeError(401, `${prefix}：Token 无效、已过期或没有权限（${reason}）`);
  if (status === 403) return new LinodeError(403, `${prefix}：${permissionHint || '该账号没有所需权限'}（${reason}）`);
  if (status === 429) return new LinodeError(429, `${prefix}：${reason}`);
  if (status >= 500) return new LinodeError(502, `${prefix}：${reason}`);
  return new LinodeError(status, `${prefix}：${reason}`);
}

function decorate(ip, account) {
  if (!ip || typeof ip !== 'object') return ip;
  const address = ip.address || '';
  return {
    ...ip,
    // Synthetic identity used by openDetail / findItem.  Real reserved IP objects are
    // keyed by their address, so no upstream `id` is invented beyond that key.
    id: address,
    label: address,
    accountId: account.id,
    accountName: account.name,
  };
}

async function fetchReservedList(token, onHeaders) {
  const base = '/networking/reserved/ips';
  const first = await linodeFetch(token, base, { onHeaders });
  const out = Array.isArray(first?.data) ? [...first.data] : [];
  const seen = new Set(out.map(x => x.address).filter(Boolean));
  const pages = Math.max(1, Number(first?.pages) || 1);
  // Current docs expose no page/page_size query parameters, but the envelope still
  // carries page metadata.  If a response ever spans pages, request the remaining
  // pages and dedupe by address in case the endpoint ignores pagination params.
  for (let page = 2; page <= Math.min(pages, 50); page++) {
    const d = await linodeFetch(token, `${base}?page=${page}`, { onHeaders });
    const rows = Array.isArray(d?.data) ? d.data : [];
    let added = 0;
    for (const row of rows) {
      if (row?.address && !seen.has(row.address)) { seen.add(row.address); out.push(row); added++; }
    }
    if (!added) break;
  }
  return out;
}

function pricingCacheKey(account) {
  return `${account.id}:${String(account.token || '').slice(-8)}`;
}

export function createReservedIpService({ loadAccounts, getMeta } = {}) {
  const readAccounts = typeof loadAccounts === 'function' ? loadAccounts : () => [];
  const pricingCache = new Map();

  async function list() {
    const accounts = readAccounts() || [];
    const results = await Promise.all(accounts.map(async account => {
      const acc = { id: account.id, name: account.name };
      if (account.scopes && !scopeAllows(account.scopes, 'ips')) {
        return { account: { ...acc, error: 'Token 没有该资源的权限', errorKind: 'scope' }, list: [] };
      }
      let seen;
      try {
        const rows = await fetchReservedList(account.token, h => { seen = h.get('x-oauth-scopes') ?? seen; });
        return { account: acc, list: rows, scopes: parseScopes(seen) };
      } catch (e) {
        return {
          account: { ...acc, error: e.message, errorKind: classifyError(e, account.scopes, 'ips') },
          list: [], scopes: parseScopes(seen),
        };
      }
    }));
    return {
      accounts: results.map(r => r.account),
      items: results.flatMap(r => r.list.map(ip => decorate(ip, r.account))),
      scopes: Object.fromEntries(results.filter(r => r.scopes).map(r => [r.account.id, r.scopes])),
    };
  }

  async function fetchPricing(account) {
    const key = pricingCacheKey(account);
    const hit = pricingCache.get(key);
    if (hit && Date.now() - hit.at < PRICING_TTL_MS) return hit.value;
    const d = await linodeFetch(account.token, '/networking/reserved/ips/types');
    const rows = Array.isArray(d?.data) ? d.data : [];
    const p = rows.find(x => x.id === 'reserved-ipv4') || rows[0];
    if (!p) throw new Error('Reserved IP 价格目录为空');
    const value = {
      productId: String(p.id || 'reserved-ipv4'),
      label: String(p.label || 'Reserved IPv4'),
      hourly: Number(p.price?.hourly) || 0,
      monthly: p.price?.monthly == null ? null : Number(p.price.monthly),
      regionPrices: (p.region_prices || []).map(x => ({
        id: x.id, hourly: Number(x.hourly) || 0, monthly: x.monthly == null ? null : Number(x.monthly),
      })),
      transfer: Number(p.transfer) || 0,
    };
    pricingCache.set(key, { at: Date.now(), value });
    return value;
  }

  async function options() {
    const accounts = readAccounts() || [];
    const meta = typeof getMeta === 'function' ? await getMeta() : { regions: {} };
    const regions = Object.entries(meta?.regions || {}).map(([id, label]) => ({ id, label: String(label || id) }));
    let pricing = null, pricingError = '';
    const readable = accounts.find(a => !a.scopes || scopeAllows(a.scopes, 'ips', 'read_only'));
    if (!readable) pricingError = '没有可读取 Reserved IP 价格目录的账号';
    else {
      try { pricing = await fetchPricing(readable); }
      catch (e) { pricingError = String(e?.message || e || '价格目录加载失败'); }
    }
    return {
      accounts: accounts.map(a => ({
        id: a.id, name: a.name,
        canWrite: !a.scopes || scopeAllows(a.scopes, 'ips', 'read_write'),
        canAssign: (!a.scopes || scopeAllows(a.scopes, 'ips', 'read_write')) && (!a.scopes || scopeAllows(a.scopes, 'linodes', 'read_write')),
      })),
      regions, pricing, pricingError: pricingError || undefined,
    };
  }

  async function convertible() {
    const accounts = readAccounts() || [];
    const results = await Promise.all(accounts.map(async account => {
      const acc = { id: account.id, name: account.name };
      if (account.scopes && !scopeAllows(account.scopes, 'ips')) {
        return { account: { ...acc, error: 'Token 没有该资源的权限', errorKind: 'scope' }, list: [] };
      }
      let seen;
      try {
        const all = await fetchAll(account.token, '/networking/ips', { onHeaders: h => { seen = h.get('x-oauth-scopes') ?? seen; } });
        const list = all.filter(ip => ip && ip.type === 'ipv4' && ip.public === true && ip.reserved !== true)
          .map(ip => ({ ...ip, accountId: account.id, accountName: account.name }));
        return { account: acc, list, scopes: parseScopes(seen) };
      } catch (e) {
        return {
          account: { ...acc, error: e.message, errorKind: classifyError(e, account.scopes, 'ips') },
          list: [], scopes: parseScopes(seen),
        };
      }
    }));
    return {
      accounts: results.map(r => r.account),
      items: results.flatMap(r => r.list),
      scopes: Object.fromEntries(results.filter(r => r.scopes).map(r => [r.account.id, r.scopes])),
    };
  }

  async function reserve(body = {}) {
    const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
    const account = accountFor(readAccounts(), input.accountId);
    requireScope(account, 'ips', 'read_write', ' Reserved IP ');
    const checked = validateReserveInput(input);
    if (!checked.ok) throw new LinodeError(400, checked.errors.join('；'));
    let created;
    try {
      created = await linodeFetch(account.token, '/networking/reserved/ips', { method: 'POST', body: checked.value });
    } catch (e) { throw wrapError(e, '保留 Reserved IP 失败', '该 Token 没有 Reserved IP 的写入权限'); }
    if (!created || !created.address) throw new LinodeError(502, 'Linode 没有返回新 Reserved IP 的地址，请刷新列表确认结果');
    return { ok: true, reservedIp: decorate(created, account) };
  }

  async function updateTags(accountId, address, body = {}) {
    const account = accountFor(readAccounts(), accountId);
    requireScope(account, 'ips', 'read_write', ' Reserved IP ');
    const addr = String(address || '').trim();
    if (!isValidReservedAddress(addr)) throw new LinodeError(400, 'Reserved IP 地址格式无效');
    const checked = validateTagsValue(body.tags);
    if (!checked.ok) throw new LinodeError(400, checked.errors.join('；'));
    let updated;
    try {
      updated = await linodeFetch(account.token, `/networking/reserved/ips/${encodeURIComponent(addr)}`, { method: 'PUT', body: { tags: checked.value } });
    } catch (e) { throw wrapError(e, '保存 Reserved IP 标签失败', '该账号没有修改标签的权限'); }
    return { ok: true, reservedIp: decorate(updated, account) };
  }

  async function updateRdns(accountId, address, body = {}) {
    const account = accountFor(readAccounts(), accountId);
    requireScope(account, 'ips', 'read_write', ' Reserved IP ');
    const addr = String(address || '').trim();
    if (!isValidReservedAddress(addr)) throw new LinodeError(400, 'Reserved IP 地址格式无效');
    const checked = validateRdnsValue(body.rdns);
    if (!checked.ok) throw new LinodeError(400, checked.error);
    const base = `/networking/reserved/ips/${encodeURIComponent(addr)}`;
    let current;
    try { current = await linodeFetch(account.token, base, { cache: false }); }
    catch (e) { throw wrapError(e, '读取 Reserved IP 失败', '该账号没有查看 Reserved IP 的权限'); }
    const entity = current?.assigned_entity;
    if (entity?.type !== 'linode') {
      const why = !entity
        ? '该 Reserved IP 尚未绑定 Linode；请先分配到 Linode 后再设置反向 DNS'
        : entity.type === 'nodebalancer'
          ? '绑定到 NodeBalancer 的 Reserved IP 不能在这里编辑 RDNS'
          : '绑定到 NAT Gateway 的 Reserved IP 不能编辑 RDNS';
      throw new LinodeError(400, why);
    }
    try {
      await linodeFetch(account.token, `/networking/ips/${encodeURIComponent(addr)}`, { method: 'PUT', body: { rdns: checked.value } });
    } catch (e) { throw wrapError(e, '保存反向 DNS 失败', '该账号没有修改 IP 反向解析的权限'); }
    let fresh;
    try { fresh = await linodeFetch(account.token, base, { cache: false }); } catch { fresh = { ...current, rdns: checked.value ?? '' }; }
    return { ok: true, reservedIp: decorate(fresh, account) };
  }

  async function assign(accountId, address, body = {}) {
    const account = accountFor(readAccounts(), accountId);
    requireScope(account, 'ips', 'read_write', ' Reserved IP ');
    requireScope(account, 'linodes', 'read_write', ' Linode ');
    const addr = String(address || '').trim();
    if (!isValidReservedAddress(addr)) throw new LinodeError(400, 'Reserved IP 地址格式无效');
    const linodeId = Number(body.linodeId ?? body.linode_id);
    if (!Number.isInteger(linodeId) || linodeId <= 0) throw new LinodeError(400, '请选择要分配到的 Linode');
    const base = `/networking/reserved/ips/${encodeURIComponent(addr)}`;
    let current;
    try { current = await linodeFetch(account.token, base, { cache: false }); }
    catch (e) { throw wrapError(e, '读取 Reserved IP 失败', '该账号没有查看 Reserved IP 的权限'); }
    const entity = current?.assigned_entity;
    if (entity && entity.type !== 'linode') {
      throw new LinodeError(400, entity.type === 'nodebalancer'
        ? '该地址绑定在 NodeBalancer 上；NodeBalancer 的 Reserved IP 只能在创建时选择，不能在这里改绑'
        : '该地址绑定在 NAT Gateway 上；请先在 NAT Gateway 自身流程中管理地址');
    }
    if (entity?.type === 'linode' && Number(entity.id) === linodeId) throw new LinodeError(400, '目标 Linode 已是该地址的当前绑定');
    let target;
    try { target = await linodeFetch(account.token, `/linode/instances/${linodeId}`, { cache: false }); }
    catch (e) {
      if (e?.status === 404) throw new LinodeError(404, `目标 Linode #${linodeId} 不存在或当前账号无权访问`);
      throw wrapError(e, '读取目标 Linode 失败', '该账号没有查看 Linode 的权限');
    }
    const region = current?.region;
    if (!region) throw new LinodeError(400, '无法确定当前 Reserved IP 的地域，请刷新后重试');
    if (target?.region !== region) throw new LinodeError(400, `目标 Linode 位于 ${target?.region || '未知地域'}，必须与 Reserved IP 的地域 ${region} 一致`);
    try {
      await linodeFetch(account.token, '/networking/ips/assign', {
        method: 'POST',
        body: { region, assignments: [{ address: current.address || addr, linode_id: linodeId }] },
      });
    } catch (e) { throw wrapError(e, '分配 Reserved IP 失败', '该账号缺少分配到 Linode 所需的 IP / Linodes 写权限'); }
    let fresh;
    try { fresh = await linodeFetch(account.token, base, { cache: false }); }
    catch {
      fresh = {
        ...current, linode_id: linodeId,
        assigned_entity: { id: linodeId, type: 'linode', label: target?.label || `Linode #${linodeId}`, url: `/v4/linode/instances/${linodeId}` },
      };
    }
    return { ok: true, reservedIp: decorate(fresh, account) };
  }

  async function release(accountId, address) {
    const account = accountFor(readAccounts(), accountId);
    requireScope(account, 'ips', 'read_write', ' Reserved IP ');
    const addr = String(address || '').trim();
    if (!isValidReservedAddress(addr)) throw new LinodeError(400, 'Reserved IP 地址格式无效');
    const base = `/networking/reserved/ips/${encodeURIComponent(addr)}`;
    let previous;
    try { previous = await linodeFetch(account.token, base, { cache: false }); }
    catch (e) {
      if (e?.status === 404) throw new LinodeError(404, '该 Reserved IP 已不存在，请刷新列表');
      throw wrapError(e, '读取 Reserved IP 失败', '该账号没有查看 Reserved IP 的权限');
    }
    if (previous?.assigned_entity?.type === 'natgateway') {
      throw new LinodeError(409, '该地址当前绑定在 NAT Gateway 上；请先在 NAT Gateway 自身流程中解除地址，再释放 Reserved IP');
    }
    try {
      await linodeFetch(account.token, base, { method: 'DELETE' });
    } catch (e) { throw wrapError(e, '释放 Reserved IP 失败', '该账号没有释放 Reserved IP 的权限'); }
    return { ok: true, released: true, previous: decorate(previous, account) };
  }

  async function convert(body = {}) {
    const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
    const account = accountFor(readAccounts(), input.accountId);
    requireScope(account, 'ips', 'read_write', ' Reserved IP ');
    const addr = String(input.address || '').trim();
    if (!isValidReservedAddress(addr)) throw new LinodeError(400, '请选择要转换的公网 IPv4 地址');
    let current;
    try { current = await linodeFetch(account.token, `/networking/ips/${encodeURIComponent(addr)}`, { cache: false }); }
    catch (e) { throw wrapError(e, '读取公网 IPv4 失败', '该账号没有查看 IP 的权限'); }
    if (current?.type !== 'ipv4' || current?.public !== true) throw new LinodeError(400, '只能把公网 IPv4 地址转换为 Reserved IP');
    if (current?.reserved === true) throw new LinodeError(400, '该地址已经是 Reserved IP');
    let toggled;
    try {
      toggled = await linodeFetch(account.token, `/networking/ips/${encodeURIComponent(addr)}`, { method: 'PUT', body: { reserved: true } });
    } catch (e) { throw wrapError(e, '转换 Reserved IP 失败', '该账号没有修改 IP 保留状态的权限'); }
    let fresh = null;
    try { fresh = await linodeFetch(account.token, `/networking/reserved/ips/${encodeURIComponent(addr)}`, { cache: false }); } catch {}
    const reserved = fresh || { ...current, ...(toggled || {}), address: current.address || addr, reserved: true };
    return { ok: true, reservedIp: decorate(reserved, account) };
  }

  return { list, options, convertible, reserve, updateTags, updateRdns, assign, release, convert };
}

// Exposed for focused tests / reuse.
export const RESERVED_IP_INTERNALS = { IPV4_RE, fetchReservedList };
