// Domain / DNS Manager service for LUMEN.
//
// Official API (v4, docs 4.229.1):
//   GET    /domains                                  list
//   POST   /domains                                  create master / slave
//   GET    /domains/{id}                             detail
//   PUT    /domains/{id}                             update authority settings (partial)
//   DELETE /domains/{id}                             delete (also deletes all records)
//   POST   /domains/{id}/clone                       { domain }
//   POST   /domains/import                           { domain, remote_nameserver }
//   GET    /domains/{id}/records                     paginated records
//   POST   /domains/{id}/records                     create one record
//   PUT    /domains/{id}/records/{recordId}          update one record (type is immutable)
//   DELETE /domains/{id}/records/{recordId}          delete one record
//   GET    /domains/{id}/zone-file                   last rendered zone file
//
// IAM roles (in addition to the domains:* scope): domain_viewer for reads,
// account_domain_creator for creating domains/records, domain_admin for updates,
// deletes, clones, imports and record edits.  The panel cannot see those roles from
// X-OAuth-Scopes; 403 responses are surfaced verbatim with a role hint.
import { isIP } from 'node:net';
import { linodeFetch, fetchAll, listAll, LinodeError, scopeAllows, classifyError, parseScopes } from './linode.js';
import { normalizeTags } from '../web/firewall.js';

export const DOMAIN_TTL_VALUES = [0, 30, 120, 300, 3600, 7200, 14400, 28800, 57600, 86400, 172800, 345600, 604800, 1209600, 2419200];
export const RECORD_TTL_VALUES = [300, 3600, 7200, 14400, 28800, 57600, 86400, 172800, 345600, 604800, 1209600, 2419200];
export const DOMAIN_TYPES = ['master', 'slave'];
export const DOMAIN_STATUSES = ['active', 'disabled'];
export const RECORD_TYPES = ['A', 'AAAA', 'NS', 'MX', 'CNAME', 'TXT', 'SRV', 'PTR', 'CAA'];
export const CAA_TAGS = ['issue', 'issuewild', 'iodef'];
export const DOMAIN_DEFAULTS = Object.freeze({ ttl_sec: 86400, refresh_sec: 14400, retry_sec: 14400, expire_sec: 1209600 });

const DOMAIN_RE = /^(?=.{1,253}$)(?:[a-zA-Z0-9_](?:[a-zA-Z0-9_-]{0,61}[a-zA-Z0-9_])?\.)+(?:[a-zA-Z]{2,63}|xn--[a-zA-Z0-9-]{2,59})$/;
const HOST_LABEL_RE = /^[A-Za-z0-9_*](?:[A-Za-z0-9_*-]{0,61}[A-Za-z0-9_*])?$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const trim = value => String(value == null ? '' : value).trim();

export function normalizeDomainName(value) {
  return trim(value).toLowerCase().replace(/\.$/, '');
}

export function isValidDomainName(value) {
  const s = normalizeDomainName(value);
  return s.length > 0 && s.length <= 253 && DOMAIN_RE.test(s);
}

function isHostname(value, { allowSingleLabel = false, allowWildcard = false } = {}) {
  let s = trim(value);
  if (!s) return false;
  if (s.endsWith('.')) s = s.slice(0, -1);
  if (!s || s.length > 253) return false;
  if (s.startsWith('*.')) {
    if (!allowWildcard) return false;
    s = s.slice(2);
  }
  if (s.startsWith('*') || s.endsWith('*')) return false;
  const parts = s.split('.');
  if (!allowSingleLabel && parts.length < 2) return false;
  return parts.every(p => p.length > 0 && p.length <= 63 && HOST_LABEL_RE.test(p));
}

export function validateEmail(value) {
  const s = trim(value);
  if (!s) return '请填写 SOA 邮箱';
  if (s.length > 254 || !EMAIL_RE.test(s)) return 'SOA 邮箱格式无效（例：hostmaster@example.com）';
  return null;
}

function normalizeIpList(raw, label, { required = false } = {}) {
  if (raw == null || raw === '') return required ? { value: null, error: `请至少填写 1 个${label}` } : { value: [], error: null };
  if (!Array.isArray(raw)) return { value: null, error: `${label}必须是 IP 数组` };
  const out = [];
  let total = 0;
  for (const item of raw) {
    const s = trim(item);
    if (!s) continue;
    if (isIP(s) !== 4 && isIP(s) !== 6) return { value: null, error: `${label}「${s}」不是有效的 IPv4 / IPv6 地址` };
    if (!out.includes(s)) { out.push(s); total += s.length; }
  }
  if (!out.length && required) return { value: null, error: `请至少填写 1 个${label}` };
  if (total > 1000) return { value: null, error: `${label}总长度不能超过 1000 个字符` };
  return { value: out, error: null };
}

function normalizeTimer(raw, field, allowed, label, errors, value) {
  if (raw === undefined || raw === null || raw === '') return;
  const n = Number(raw);
  if (!Number.isInteger(n) || !allowed.includes(n)) {
    errors.push(`${label}必须是合法档位（${allowed.join(' / ')}）`);
    return;
  }
  value[field] = n;
}

function normalizeTagsField(raw, errors, value, { includeEmpty = true } = {}) {
  if (raw === undefined) return;
  const t = normalizeTags(raw);
  if (t.errors.length) { errors.push(...t.errors); return; }
  if (includeEmpty || t.tags.length) value.tags = t.tags;
}

/**
 * Validate fields for POST /domains.
 * @returns {{ok:boolean, errors:string[], value:object|null}}
 */
export function validateDomainCreate(input = {}) {
  const body = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const errors = [];
  const value = {};
  const domain = normalizeDomainName(body.domain);
  if (!domain) errors.push('请填写根域名');
  else if (!isValidDomainName(domain)) errors.push('根域名格式无效；请填写 RFC1035 域名（如 example.com），不要带协议、路径或 www');
  else value.domain = domain;

  const type = trim(body.type).toLowerCase();
  if (!DOMAIN_TYPES.includes(type)) errors.push('域名类型必须为 master 或 slave');
  else value.type = type;

  if (type === 'master') {
    const emailProblem = validateEmail(body.soa_email);
    if (emailProblem) errors.push(emailProblem);
    else value.soa_email = trim(body.soa_email);
    const axfr = normalizeIpList(body.axfr_ips === undefined ? [] : body.axfr_ips, 'AXFR 白名单 IP');
    if (axfr.error) errors.push(axfr.error);
    else value.axfr_ips = axfr.value;
  } else if (type === 'slave') {
    const master = normalizeIpList(body.master_ips, '主服务器 IP', { required: true });
    if (master.error) errors.push(master.error);
    else value.master_ips = master.value;
  }

  if (body.status !== undefined && body.status !== null && body.status !== '') {
    if (!DOMAIN_STATUSES.includes(body.status)) errors.push('域名状态必须为 active 或 disabled');
    else value.status = body.status;
  }
  normalizeTimer(body.ttl_sec, 'ttl_sec', DOMAIN_TTL_VALUES, '默认 TTL', errors, value);
  normalizeTimer(body.refresh_sec, 'refresh_sec', DOMAIN_TTL_VALUES, 'Refresh 间隔', errors, value);
  normalizeTimer(body.retry_sec, 'retry_sec', DOMAIN_TTL_VALUES, 'Retry 间隔', errors, value);
  normalizeTimer(body.expire_sec, 'expire_sec', DOMAIN_TTL_VALUES, 'Expire 时间', errors, value);

  if (body.description !== undefined) {
    const d = trim(body.description);
    if (d.length > 253) errors.push('描述不能超过 253 个字符');
    else value.description = d || null;
  }
  normalizeTagsField(body.tags, errors, value);

  return { ok: errors.length === 0, errors, value: errors.length ? null : value };
}

/** Validate a partial PUT /domains/{id} body. Domain name and type are intentionally not editable here. */
export function validateDomainUpdate(input = {}) {
  const body = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const errors = [];
  const value = {};
  if (body.domain !== undefined || body.type !== undefined) {
    errors.push('域名与域名类型在本版本中不可更改；如需更换域名请使用克隆域名');
  }
  if (body.soa_email !== undefined) {
    const e = validateEmail(body.soa_email);
    if (e) errors.push(e); else value.soa_email = trim(body.soa_email);
  }
  if (body.master_ips !== undefined) {
    const m = normalizeIpList(body.master_ips, '主服务器 IP', { required: true });
    if (m.error) errors.push(m.error); else value.master_ips = m.value;
  }
  if (body.axfr_ips !== undefined) {
    const a = normalizeIpList(body.axfr_ips, 'AXFR 白名单 IP');
    if (a.error) errors.push(a.error); else value.axfr_ips = a.value;
  }
  if (body.status !== undefined) {
    if (!DOMAIN_STATUSES.includes(body.status)) errors.push('域名状态必须为 active 或 disabled');
    else value.status = body.status;
  }
  normalizeTimer(body.ttl_sec, 'ttl_sec', DOMAIN_TTL_VALUES, '默认 TTL', errors, value);
  normalizeTimer(body.refresh_sec, 'refresh_sec', DOMAIN_TTL_VALUES, 'Refresh 间隔', errors, value);
  normalizeTimer(body.retry_sec, 'retry_sec', DOMAIN_TTL_VALUES, 'Retry 间隔', errors, value);
  normalizeTimer(body.expire_sec, 'expire_sec', DOMAIN_TTL_VALUES, 'Expire 时间', errors, value);
  if (body.description !== undefined) {
    const d = trim(body.description);
    if (d.length > 253) errors.push('描述不能超过 253 个字符');
    else value.description = d || null;
  }
  normalizeTagsField(body.tags, errors, value);
  if (!errors.length && Object.keys(value).length === 0) errors.push('没有可提交的更改');
  return { ok: errors.length === 0, errors, value: errors.length ? null : value };
}

export function validateCloneInput(input = {}) {
  const domain = normalizeDomainName(input?.domain);
  if (!domain) return { ok: false, error: '请填写克隆后的新根域名', value: null };
  if (!isValidDomainName(domain)) return { ok: false, error: '新根域名格式无效；请填写 RFC1035 域名', value: null };
  return { ok: true, error: null, value: { domain } };
}

export function validateImportInput(input = {}) {
  const errors = [];
  const domain = normalizeDomainName(input?.domain);
  if (!domain) errors.push('请填写要导入的根域名');
  else if (!isValidDomainName(domain)) errors.push('根域名格式无效；请填写 RFC1035 域名');
  const ns = trim(input?.remote_nameserver);
  if (!ns) errors.push('请填写远端主名称服务器');
  else if (ns.length > 253 || (!isHostname(ns, { allowSingleLabel: false }) && isIP(ns) === 0)) errors.push('远端主名称服务器格式无效（例：ns1.provider.example）');
  return { ok: errors.length === 0, errors, value: errors.length ? null : { domain, remote_nameserver: ns } };
}

function integerField(raw, label, { required = false, min = 0, max = 65535 } = {}) {
  if (raw === undefined || raw === null || raw === '') return { present: false, value: undefined, error: required ? `请填写${label}` : null };
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) return { present: true, value: undefined, error: `${label}必须是 ${min}–${max} 的整数` };
  return { present: true, value: n, error: null };
}

function isCaaTargetValid(tag, target) {
  const value = trim(target);
  if (!value) return false;
  if (tag === 'issue' || tag === 'issuewild') {
    const domainPart = value.split(';')[0].trim();
    if (!domainPart || !isHostname(domainPart, { allowSingleLabel: false })) return false;
    if (tag === 'issuewild' && domainPart.startsWith('*')) return false;
    return true;
  }
  if (tag === 'iodef') {
    if (/^mailto:/i.test(value)) return EMAIL_RE.test(value.slice(7).split('?')[0]);
    if (/^https?:\/\//i.test(value)) { try { return !!new URL(value).hostname; } catch { return false; } }
    return isHostname(value, { allowSingleLabel: false });
  }
  return false;
}

/**
 * Validate fields for POST /domains/{id}/records, or for PUT with { editing: true, type }.
 * Server validation is intentionally strict enough to catch obvious mistakes; Linode
 * remains authoritative for nameserver/domain rules and conflict checks.
 */
export function validateRecordInput(input = {}, { editing = false, type: knownType = '' } = {}) {
  const body = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const errors = [];
  const value = {};
  const type = trim(editing ? knownType : body.type).toUpperCase();
  if (!RECORD_TYPES.includes(type)) errors.push(`记录类型必须为 ${RECORD_TYPES.join(' / ')} 之一`);
  if (editing && body.type !== undefined && String(body.type).toUpperCase() !== type) errors.push('记录类型创建后不可修改');
  if (!editing) value.type = type;

  if (type !== 'SRV') {
    let name = body.name == null ? '' : String(body.name).trim();
    if (name === '@') name = ''; // UI shorthand for the apex; Linode expects an empty string.
    if (name.length > 253 || /\s/.test(name)) errors.push('主机记录格式无效');
    if (type === 'CNAME' && !name) errors.push('CNAME 记录必须填写主机记录');
    if (type === 'NS' && /^\*/.test(name)) errors.push('NS 记录不支持通配符（*）');
    if (name && !name.split('.').every(label => label.length > 0 && label.length <= 63 && HOST_LABEL_RE.test(label))) errors.push('主机记录格式无效（仅支持字母、数字、_、-、*，且每段不超过 63 个字符）');
    value.name = name;
  }

  const target = trim(body.target);
  if (!target) errors.push('请填写记录目标 / 值');
  else if (type === 'A' && target !== '[remote_addr]' && isIP(target) !== 4) errors.push('A 记录目标必须是 IPv4 地址');
  else if (type === 'AAAA' && isIP(target) !== 6) errors.push('AAAA 记录目标必须是 IPv6 地址');
  else if (type === 'CNAME' && !isHostname(target, { allowWildcard: false })) errors.push('CNAME 记录目标必须是合法域名');
  else if (type === 'NS' && (!isHostname(target, { allowWildcard: false }) || target.startsWith('*'))) errors.push('NS 记录目标必须是合法域名（不支持通配符）');
  else if (type === 'MX' && !isHostname(target, { allowWildcard: true })) errors.push('MX 记录目标必须是合法域名');
  else if (type === 'SRV' && !isHostname(target, { allowSingleLabel: true })) errors.push('SRV 记录目标必须是域名或子域');
  else if (type === 'PTR' && !isHostname(target, { allowSingleLabel: true }) && isIP(target) === 0) errors.push('PTR 记录目标格式无效');
  if (target.length > 4096) errors.push('记录目标 / 值过长');
  value.target = target;

  if (type === 'MX') {
    const p = integerField(body.priority, '优先级', { min: 0, max: 65535 });
    if (p.error) errors.push(p.error); else if (p.present) value.priority = p.value;
  }
  if (type === 'SRV') {
    const p = integerField(body.priority, '优先级', { required: true, min: 0, max: 65535 });
    if (p.error) errors.push(p.error); else value.priority = p.value;
    const w = integerField(body.weight, '权重', { required: true, min: 0, max: 65535 });
    if (w.error) errors.push(w.error); else value.weight = w.value;
    const port = integerField(body.port, '端口', { required: true, min: 1, max: 65535 });
    if (port.error) errors.push(port.error); else value.port = port.value;
    const protocol = trim(body.protocol).replace(/^_+/, '');
    if (!protocol) errors.push('SRV 记录必须填写协议（如 tcp / udp）');
    else if (!/^[A-Za-z0-9-]{1,20}$/.test(protocol)) errors.push('SRV 协议格式无效');
    else value.protocol = protocol;
    const service = trim(body.service).replace(/^_+/, '');
    if (!service) errors.push('SRV 记录必须填写服务名（如 sip / https）');
    else if (!/^[A-Za-z0-9-]{1,30}$/.test(service)) errors.push('SRV 服务名格式无效');
    else value.service = service;
  }
  if (type === 'CAA') {
    const tag = trim(body.tag).toLowerCase();
    if (!CAA_TAGS.includes(tag)) errors.push('CAA 记录必须选择 tag：issue / issuewild / iodef');
    else if (target && !isCaaTargetValid(tag, target)) errors.push(tag === 'iodef' ? 'iodef 值必须是合法域名、http(s) URL 或 mailto: 邮箱' : `${tag} 值必须包含合法的证书签发方域名`);
    else value.tag = tag;
  }

  if (body.ttl_sec !== undefined && body.ttl_sec !== null && body.ttl_sec !== '') {
    const n = Number(body.ttl_sec);
    if (!Number.isInteger(n) || (n !== 0 && !RECORD_TTL_VALUES.includes(n))) errors.push(`TTL 必须是 Default（0）或合法档位（${RECORD_TTL_VALUES.join(' / ')}）`);
    else if (!editing && n === 0) { /* Default: omit ttl_sec on create so the API applies the domain default */ }
    else value.ttl_sec = n;
  }

  return { ok: errors.length === 0, errors, value: errors.length ? null : value };
}

function accountFor(list, accountId) {
  const id = trim(accountId);
  if (!id) throw new LinodeError(400, '请选择账号');
  const account = (list || []).find(a => String(a.id) === id);
  if (!account) throw new LinodeError(404, '账号不存在');
  return account;
}

function requireScope(account, need = 'read_write') {
  if (!scopeAllows(account.scopes, 'domains', need)) {
    throw new LinodeError(403, `该账号的 Token 没有域名的${need === 'read_write' ? '读写' : ''}权限`);
  }
}

function writeError(e, prefix, role) {
  const reason = String(e?.message || e || '').trim() || '请求被 Linode API 拒绝';
  const status = Number(e?.status);
  if (!status) return new LinodeError(502, `${prefix}：无法连接 Linode API（${reason}）`);
  if (status === 401) return new LinodeError(401, `${prefix}：Token 无效、已过期或没有域名权限（${reason}）`);
  if (status === 403) return new LinodeError(403, `${prefix}：需要 domains:read_write 及对应 IAM 域名角色${role ? `（${role}）` : ''}，或该 Token 没有权限（${reason}）`);
  if (status === 429) return new LinodeError(429, `${prefix}：${reason}`);
  if (status >= 500) return new LinodeError(502, `${prefix}：${reason}`);
  return new LinodeError(status, `${prefix}：${reason}`);
}

function readError(e, prefix) {
  const reason = String(e?.message || e || '').trim() || '请求被 Linode API 拒绝';
  const status = Number(e?.status);
  if (!status) return new LinodeError(502, `${prefix}：无法连接 Linode API（${reason}）`);
  if (status === 401) return new LinodeError(401, `${prefix}：Token 无效、已过期或没有域名权限（${reason}）`);
  if (status === 403) return new LinodeError(403, `${prefix}：${reason}`);
  if (status === 429) return new LinodeError(429, `${prefix}：${reason}`);
  if (status >= 500) return new LinodeError(502, `${prefix}：${reason}`);
  return new LinodeError(status, `${prefix}：${reason}`);
}

function decorateDomain(domain, account, extra = {}) {
  if (!domain || typeof domain !== 'object') return domain;
  return {
    ...domain,
    accountId: account.id,
    accountName: account.name,
    ...extra,
  };
}

function limit(items, concurrency, fn) {
  const out = new Array(items.length);
  let i = 0;
  return Promise.all(Array.from({ length: Math.min(Math.max(1, concurrency), items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); }
  })).then(() => out);
}

export function createDomainService({ loadAccounts } = {}) {
  const readAccounts = typeof loadAccounts === 'function' ? loadAccounts : () => [];

  async function countBusinessRecords(account, domainId) {
    try {
      const d = await linodeFetch(account.token,
        `/domains/${encodeURIComponent(domainId)}/records?page_size=25`,
        { headers: { 'X-Filter': JSON.stringify({ type: { '+neq': 'NS' } }) } });
      if (Number.isFinite(Number(d?.results))) return Number(d.results);
      return Array.isArray(d?.data) ? d.data.length : null;
    } catch { return null; }
  }

  async function list() {
    const accounts = readAccounts() || [];
    const d = await listAll(accounts, '/domains', { scopeKey: 'domains' });
    const byId = Object.fromEntries(accounts.map(a => [a.id, a]));
    const counted = await limit(d.items, 5, async item => {
      const account = byId[item.accountId];
      const recordCount = account ? await countBusinessRecords(account, item.id) : null;
      return { ...item, recordCount };
    });
    return { accounts: d.accounts, items: counted, scopes: d.scopes };
  }

  async function get(accountId, domainId) {
    const account = accountFor(readAccounts(), accountId);
    const id = encodeURIComponent(trim(domainId));
    if (!id) throw new LinodeError(400, '域名 ID 无效');
    let domain;
    try { domain = await linodeFetch(account.token, `/domains/${id}`, { cache: false }); }
    catch (e) { throw readError(e, '读取域名失败'); }
    let allRecords = [];
    try { allRecords = await fetchAll(account.token, `/domains/${id}/records`, { cache: false }); }
    catch (e) { throw readError(e, '读取解析记录失败'); }
    const nsRecords = allRecords.filter(r => r?.type === 'NS');
    const records = allRecords.filter(r => r?.type !== 'NS');
    return {
      ...domain, accountId: account.id, accountName: account.name,
      records, nsRecords, recordCount: records.length, nsCount: nsRecords.length,
    };
  }

  async function zoneFile(accountId, domainId) {
    const account = accountFor(readAccounts(), accountId);
    try {
      const d = await linodeFetch(account.token, `/domains/${encodeURIComponent(trim(domainId))}/zone-file`, { cache: false });
      return { zone_file: Array.isArray(d?.zone_file) ? d.zone_file : [] };
    } catch (e) { throw readError(e, '读取区域文件失败'); }
  }

  async function create(body = {}) {
    const account = accountFor(readAccounts(), body?.accountId);
    requireScope(account);
    const checked = validateDomainCreate(body);
    if (!checked.ok) throw new LinodeError(400, checked.errors.join('；'));
    let created;
    try { created = await linodeFetch(account.token, '/domains', { method: 'POST', body: checked.value }); }
    catch (e) { throw writeError(e, '创建域名失败', 'account_domain_creator'); }
    return { ok: true, domain: decorateDomain(created, account, { recordCount: 0, nsCount: null }) };
  }

  async function update(accountId, domainId, body = {}) {
    const account = accountFor(readAccounts(), accountId);
    requireScope(account);
    const checked = validateDomainUpdate(body);
    if (!checked.ok) throw new LinodeError(400, checked.errors.join('；'));
    let updated;
    try { updated = await linodeFetch(account.token, `/domains/${encodeURIComponent(trim(domainId))}`, { method: 'PUT', body: checked.value }); }
    catch (e) { throw writeError(e, '保存域名设置失败', 'domain_admin'); }
    return { ok: true, domain: decorateDomain(updated, account) };
  }

  async function remove(accountId, domainId) {
    const account = accountFor(readAccounts(), accountId);
    requireScope(account);
    try { await linodeFetch(account.token, `/domains/${encodeURIComponent(trim(domainId))}`, { method: 'DELETE' }); }
    catch (e) { throw writeError(e, '删除域名失败', 'domain_admin'); }
    return { ok: true };
  }

  async function clone(accountId, domainId, body = {}) {
    const account = accountFor(readAccounts(), accountId);
    requireScope(account);
    const checked = validateCloneInput(body);
    if (!checked.ok) throw new LinodeError(400, checked.error);
    let made;
    try { made = await linodeFetch(account.token, `/domains/${encodeURIComponent(trim(domainId))}/clone`, { method: 'POST', body: checked.value }); }
    catch (e) { throw writeError(e, '克隆域名失败', 'domain_admin'); }
    return { ok: true, domain: decorateDomain(made, account) };
  }

  async function importDomain(body = {}) {
    const account = accountFor(readAccounts(), body?.accountId);
    requireScope(account);
    const checked = validateImportInput(body);
    if (!checked.ok) throw new LinodeError(400, checked.errors.join('；'));
    let made;
    try { made = await linodeFetch(account.token, '/domains/import', { method: 'POST', body: checked.value }); }
    catch (e) { throw writeError(e, '导入域名失败', 'domain_admin'); }
    return { ok: true, domain: decorateDomain(made, account) };
  }

  async function createRecord(accountId, domainId, body = {}) {
    const account = accountFor(readAccounts(), accountId);
    requireScope(account);
    const checked = validateRecordInput(body, { editing: false });
    if (!checked.ok) throw new LinodeError(400, checked.errors.join('；'));
    let made;
    try { made = await linodeFetch(account.token, `/domains/${encodeURIComponent(trim(domainId))}/records`, { method: 'POST', body: checked.value }); }
    catch (e) { throw writeError(e, '添加解析记录失败', 'account_domain_creator'); }
    return { ok: true, record: made };
  }

  async function updateRecord(accountId, domainId, recordId, body = {}) {
    const account = accountFor(readAccounts(), accountId);
    requireScope(account);
    const domain = encodeURIComponent(trim(domainId));
    const rid = encodeURIComponent(trim(recordId));
    let current;
    try { current = await linodeFetch(account.token, `/domains/${domain}/records/${rid}`, { cache: false }); }
    catch (e) { throw readError(e, '读取解析记录失败'); }
    const checked = validateRecordInput(body, { editing: true, type: current?.type });
    if (!checked.ok) throw new LinodeError(400, checked.errors.join('；'));
    let updated;
    try { updated = await linodeFetch(account.token, `/domains/${domain}/records/${rid}`, { method: 'PUT', body: checked.value }); }
    catch (e) { throw writeError(e, '保存解析记录失败', 'domain_admin'); }
    return { ok: true, record: updated };
  }

  async function deleteRecord(accountId, domainId, recordId) {
    const account = accountFor(readAccounts(), accountId);
    requireScope(account);
    try {
      await linodeFetch(account.token, `/domains/${encodeURIComponent(trim(domainId))}/records/${encodeURIComponent(trim(recordId))}`, { method: 'DELETE' });
    } catch (e) { throw writeError(e, '删除解析记录失败', 'domain_admin'); }
    return { ok: true };
  }

  return { list, get, zoneFile, create, update, remove, clone, importDomain, createRecord, updateRecord, deleteRecord };
}

export const DOMAIN_INTERNALS = { DOMAIN_RE, isHostname, isCaaTargetValid };
