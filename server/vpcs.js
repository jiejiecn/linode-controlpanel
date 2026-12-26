// VPC creation service for LUMEN.
//
// Official API (v4): POST /vpcs
//   { label, description?, region, subnets: [{ label, ipv4 }] }
// When the request does not carry top-level `ipv4` ranges, Linode applies its
// default VPC ranges (10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/17). Every subnet
// must fit completely inside those defaults and must not overlap the
// platform-reserved 192.168.128.0/17 block. This workbench always sends at
// least one subnet and leaves the top-level ranges at their defaults, so the
// validators below enforce those constraints before calling the API.
import { linodeFetch, LinodeError, scopeAllows } from './linode.js';

export const VPC_LABEL_MAX = 64;
export const VPC_DESCRIPTION_MAX = 255;
export const VPC_SUBNETS_MIN = 1;
export const VPC_SUBNETS_MAX = 4;

const ipv4ToInt = (a, b, c, d) => ((((a << 24) >>> 0) + (b << 16) + (c << 8) + d) >>> 0);
const RANGE_RFC1918 = Object.freeze([
  { label: '10.0.0.0/8', base: ipv4ToInt(10, 0, 0, 0), end: ipv4ToInt(10, 255, 255, 255) },
  { label: '172.16.0.0/12', base: ipv4ToInt(172, 16, 0, 0), end: ipv4ToInt(172, 31, 255, 255) },
  { label: '192.168.0.0/16', base: ipv4ToInt(192, 168, 0, 0), end: ipv4ToInt(192, 168, 255, 255) },
]);
// Subnet ranges may not overlap this Linode "private IP" block.
const RANGE_RESERVED = Object.freeze({ label: '192.168.128.0/17', base: ipv4ToInt(192, 168, 128, 0), end: ipv4ToInt(192, 168, 255, 255) });
export const VPC_DEFAULT_RANGES = Object.freeze([
  { label: '10.0.0.0/8', base: ipv4ToInt(10, 0, 0, 0), end: ipv4ToInt(10, 255, 255, 255) },
  { label: '172.16.0.0/12', base: ipv4ToInt(172, 16, 0, 0), end: ipv4ToInt(172, 31, 255, 255) },
  { label: '192.168.0.0/17', base: ipv4ToInt(192, 168, 0, 0), end: ipv4ToInt(192, 168, 127, 255) },
]);

// Current Linode API: both VPC and subnet labels may only contain ASCII letters,
// numbers and hyphens; no underscores/periods and no consecutive hyphens.
const VPC_LABEL_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/;
const SUBNET_LABEL_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/;
const REGION_RE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

const inside = (range, parsed) => parsed.base >= range.base && parsed.end <= range.end;
const overlaps = (a, b) => a.base <= b.end && b.base <= a.end;

/**
 * Parse a strict IPv4 CIDR.
 * Rejects malformed addresses, leading-zero octets, non-canonical host bits and
 * out-of-range prefixes. Returns the parsed range (with `canonical`) or null.
 * @param {unknown} value
 * @returns {{ cidr: string, base: number, end: number, prefix: number, size: number, canonical: boolean } | null}
 */
export function parseVpcCidr(value) {
  const text = String(value == null ? '' : value).trim();
  const m = text.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/);
  if (!m) return null;
  const octets = m.slice(1, 5);
  if (octets.some(o => (o.length > 1 && o.startsWith('0')) || Number(o) > 255)) return null;
  const prefixText = m[5];
  if (prefixText.length > 1 && prefixText.startsWith('0')) return null;
  const prefix = Number(prefixText);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) return null;
  const raw = ipv4ToInt(Number(octets[0]), Number(octets[1]), Number(octets[2]), Number(octets[3]));
  const size = 2 ** (32 - prefix);
  const base = Math.floor(raw / size) * size;
  return {
    cidr: `${octets.join('.')}/${prefix}`,
    base,
    end: base + size - 1,
    prefix,
    size,
    canonical: base === raw,
  };
}

/** True when two IPv4 CIDRs share at least one address. Accepts strings or parseVpcCidr results. */
export function subnetsOverlap(a, b) {
  const pa = typeof a === 'string' ? parseVpcCidr(a) : a;
  const pb = typeof b === 'string' ? parseVpcCidr(b) : b;
  if (!pa || !pb) return false;
  return overlaps(pa, pb);
}

/** Return a Chinese error for an invalid VPC label, or null when valid. */
export function validateVpcLabel(value) {
  if (typeof value !== 'string') return '请填写 VPC 名称';
  const label = value.trim();
  if (!label) return '请填写 VPC 名称';
  if (label.length > VPC_LABEL_MAX) return `VPC 名称不能超过 ${VPC_LABEL_MAX} 个字符（当前 ${label.length} 个字符）`;
  if (!VPC_LABEL_RE.test(label)) return 'VPC 名称需以字母或数字开头和结尾，只能包含字母、数字和短横线（-）';
  if (label.includes('--')) return 'VPC 名称不能包含连续的两个短横线（--）';
  return null;
}

/** Return a Chinese error for an invalid description, or null when valid/empty. */
export function validateVpcDescription(value) {
  if (value == null) return null;
  if (typeof value !== 'string') return '描述格式无效，需为文本';
  const description = value.trim();
  if (description.length > VPC_DESCRIPTION_MAX) return `描述不能超过 ${VPC_DESCRIPTION_MAX} 个字符（当前 ${description.length} 个字符）`;
  return null;
}

/** Return a Chinese error for an invalid region id, or null when valid. */
export function validateVpcRegion(value) {
  if (typeof value !== 'string' || !value.trim()) return '请选择 VPC 所在的地域';
  const region = value.trim().toLowerCase();
  if (region.length > 64 || !REGION_RE.test(region)) return `地域代码「${value.trim()}」格式无效`;
  return null;
}

/** Return a Chinese error for an invalid subnet label, or null when valid. */
export function validateSubnetLabel(value) {
  if (typeof value !== 'string' || !value.trim()) return '请填写子网名称';
  const label = value.trim();
  if (label.length > VPC_LABEL_MAX) return `子网名称不能超过 ${VPC_LABEL_MAX} 个字符（当前 ${label.length} 个字符）`;
  if (!SUBNET_LABEL_RE.test(label)) return '子网名称需以字母或数字开头和结尾，只能包含字母、数字和短横线（-）';
  if (label.includes('--')) return '子网名称不能包含连续的两个短横线（--）';
  return null;
}

/**
 * Validate an IPv4 CIDR for a VPC subnet created with the default VPC ranges.
 * Order matters: format -> prefix -> canonical form -> RFC1918 -> reserved/default ranges.
 * @returns {string | null} Chinese error, or null when valid.
 */
export function validateSubnetIpv4(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) return '请填写 IPv4 网段（CIDR）';
  const parsed = parseVpcCidr(text);
  if (!parsed) return 'IPv4 网段格式无效，请填写 CIDR（如 10.0.0.0/24）';
  if (parsed.prefix < 1 || parsed.prefix > 29) return 'IPv4 前缀长度需在 /1–/29 之间';
  if (!parsed.canonical) return 'IPv4 网段需使用规范 CIDR（主机位为全 0，如 10.0.0.0/24）';
  if (!RANGE_RFC1918.some(r => inside(r, parsed))) return 'IPv4 网段必须属于 RFC1918 私网地址（10.0.0.0/8、172.16.0.0/12、192.168.0.0/16）';
  if (overlaps(RANGE_RESERVED, parsed)) return `IPv4 网段不能与平台保留的 ${RANGE_RESERVED.label} 重叠`;
  if (!VPC_DEFAULT_RANGES.some(r => inside(r, parsed))) return 'IPv4 网段需位于默认 VPC 地址范围（10.0.0.0/8、172.16.0.0/12、192.168.0.0/17）内';
  return null;
}

/**
 * Validate + normalize the VPC fields of a create request.
 * The returned `value` is exactly the payload for POST /vpcs (without accountId).
 * @param {any} input
 * @returns {{ ok: boolean, errors: string[], value: { label: string, description: string, region: string, subnets: { label: string, ipv4: string }[] } | null }}
 */
export function validateVpcInput(input) {
  const body = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const errors = [];

  const label = typeof body.label === 'string' ? body.label.trim() : '';
  const labelError = validateVpcLabel(body.label);
  if (labelError) errors.push(labelError);

  let description = '';
  const descriptionError = validateVpcDescription(body.description);
  if (descriptionError) errors.push(descriptionError);
  else if (typeof body.description === 'string') description = body.description.trim();

  const region = typeof body.region === 'string' ? body.region.trim().toLowerCase() : '';
  const regionError = validateVpcRegion(body.region);
  if (regionError) errors.push(regionError);

  const subnets = [];
  if (!Array.isArray(body.subnets) || body.subnets.length === 0) {
    errors.push('请至少添加 1 个子网');
  } else {
    if (body.subnets.length > VPC_SUBNETS_MAX) errors.push(`每个 VPC 最多可创建 ${VPC_SUBNETS_MAX} 个子网（当前 ${body.subnets.length} 个）`);
    const seenLabels = new Map();
    const parsedRows = [];
    body.subnets.forEach((raw, i) => {
      const row = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
      const n = i + 1;
      const subnetLabel = typeof row.label === 'string' ? row.label.trim() : '';
      const subnetIpv4 = typeof row.ipv4 === 'string' ? row.ipv4.trim() : '';
      const labelProblem = validateSubnetLabel(row.label);
      if (labelProblem) {
        errors.push(`第 ${n} 个子网：${labelProblem}`);
      } else {
        const key = subnetLabel.toLowerCase();
        if (seenLabels.has(key)) errors.push(`第 ${n} 个子网的名称「${subnetLabel}」与第 ${seenLabels.get(key)} 个子网重复，请为每个子网使用不同的名称`);
        else seenLabels.set(key, n);
      }
      const ipv4Problem = validateSubnetIpv4(row.ipv4);
      if (ipv4Problem) errors.push(`第 ${n} 个子网：${ipv4Problem}`);
      parsedRows.push({ n, parsed: ipv4Problem ? null : parseVpcCidr(subnetIpv4), cidr: subnetIpv4 });
      subnets.push({ label: subnetLabel, ipv4: subnetIpv4 });
    });
    for (let i = 0; i < parsedRows.length; i++) {
      for (let j = i + 1; j < parsedRows.length; j++) {
        const a = parsedRows[i], b = parsedRows[j];
        if (a.parsed && b.parsed && overlaps(a.parsed, b.parsed)) {
          errors.push(`第 ${a.n} 个子网（${a.cidr}）与第 ${b.n} 个子网（${b.cidr}）的 IPv4 网段重叠，请调整 CIDR`);
        }
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    value: errors.length ? null : { label, description, region, subnets },
  };
}

// Upstream errors keep Linode's own reason (e.g. "label: Label is already in use");
// 5xx/network failures collapse to 502 so the UI does not show a raw gateway error.
function createError(e) {
  const reason = String(e?.message || e || '').trim();
  const status = e?.status;
  if (!status) return new LinodeError(502, `创建 VPC 失败：无法连接 Linode API${reason ? `（${reason}）` : ''}`);
  if (status === 401) return new LinodeError(401, `创建 VPC 失败：Token 无效、已过期或没有 VPC 权限（${reason || 'Unauthorized'}）`);
  if (status === 403) return new LinodeError(403, `创建 VPC 失败：该 Token 没有 VPC 的写入权限（${reason || 'Forbidden'}）`);
  if (status === 429) return new LinodeError(429, `创建 VPC 失败：${reason || '请求过于频繁，请稍后再试'}`);
  if (status >= 400 && status < 500) return new LinodeError(status, `创建 VPC 失败：${reason || '请求被 Linode API 拒绝'}`);
  return new LinodeError(502, `创建 VPC 失败：${reason || 'Linode API 暂时不可用，请稍后重试'}`);
}

/**
 * @param {{ loadAccounts: () => any[] }} deps
 */
export function createVpcService({ loadAccounts } = {}) {
  const readAccounts = typeof loadAccounts === 'function' ? loadAccounts : () => [];

  function accountFor(accountId) {
    const list = readAccounts() || [];
    const account = list.find(a => String(a.id) === String(accountId));
    if (!account) throw new LinodeError(404, '账号不存在');
    return account;
  }

  function requireScope(account, key, need) {
    if (!scopeAllows(account.scopes, key, need)) {
      throw new LinodeError(403, `该账号的 Token 没有 VPC 的${need === 'read_write' ? '读写' : ''}权限，无法创建 VPC`);
    }
  }

  /** Create a VPC (and its initial subnets) under the given account. */
  async function create(body = {}) {
    const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
    const accountId = input.accountId == null ? '' : String(input.accountId).trim();
    if (!accountId) throw new LinodeError(400, '请选择要创建 VPC 的账号');
    const account = accountFor(accountId);
    // VPCs are granted through the `vpc` OAuth scope (only read_write exists upstream).
    requireScope(account, 'vpc', 'read_write');

    const normalized = validateVpcInput(input);
    if (!normalized.ok) throw new LinodeError(400, normalized.errors.join('；'));

    let created;
    try {
      created = await linodeFetch(account.token, '/vpcs', { method: 'POST', body: normalized.value });
    } catch (e) {
      throw createError(e);
    }
    if (!created || created.id == null) throw new LinodeError(502, 'Linode 没有返回新建 VPC 的 ID，请刷新 VPC 列表确认创建结果');
    return { ok: true, vpc: { ...created, accountId: account.id, accountName: account.name } };
  }

  return { create };
}
