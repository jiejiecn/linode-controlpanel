// Cloud Firewall model helpers (pure, no Vue)

export const FW_STATUS = { enabled: ['ok', '已启用'], disabled: ['off', '已停用'], deleted: ['err', '已删除'] };
// device kinds: [icon, label, fg, bg]
export const DEVICE_KIND = {
  linode: ['server', '云主机', '#263d32', '#eef4f7'],
  nodebalancer: ['lb', '负载均衡', '#a4562d', '#fbf7ef'],
  linode_interface: ['link', '网络接口', '#4c7a94', '#eef6f9'],
  database: ['disk', '数据库', '#4a6a80', '#f3f5f6'],
};
export const deviceKind = t => DEVICE_KIND[t] || ['link', t || '未知', '#5d7a6b', '#eff3f1'];

const ANY = new Set(['0.0.0.0/0', '::/0']);
// "22" / "80, 443" / "1000-2000" contains port p ? empty = all ports
export function portsInclude(ports, p) {
  const s = String(ports ?? '').trim();
  if (!s) return true;
  return s.split(',').map(x => x.trim()).filter(Boolean).some(x => {
    const [a, b] = x.split('-').map(Number);
    return b ? p >= a && p <= b : p === a;
  });
}
const isPublic = r => [...(r.addresses?.ipv4 || []), ...(r.addresses?.ipv6 || [])].some(a => ANY.has(a));

// Risks worth a badge: everything open to the internet, or SSH / RDP open to the internet
export function fwRisks(fw) {
  const rules = fw.rules || {};
  const inbound = rules.inbound || [];
  const out = [];
  const protoOf = r => String(r?.protocol == null ? '' : r.protocol).toUpperCase();
  const isAccept = r => String(r?.action || '').toUpperCase() === 'ACCEPT';
  const isDrop = r => String(r?.action || '').toUpperCase() === 'DROP';
  const open = inbound.some(r => isAccept(r) && isPublic(r) && (protoOf(r) === 'ALL' || (!['ICMP', '1'].includes(protoOf(r)) && !String(r.ports ?? '').trim())));
  if (open || (String(rules.inbound_policy || '').toUpperCase() === 'ACCEPT' && !inbound.some(isDrop))) out.push({ key: 'open', tone: 'r', label: '全部放行' });
  else {
    const remote = inbound.filter(r => isAccept(r) && isPublic(r) && ['TCP', 'ALL', '6'].includes(protoOf(r)));
    if (remote.some(r => portsInclude(r.ports, 22))) out.push({ key: 'ssh', tone: 'o', label: 'SSH 对公网' });
    if (remote.some(r => portsInclude(r.ports, 3389))) out.push({ key: 'rdp', tone: 'o', label: 'RDP 对公网' });
  }
  return out;
}

export function fwSummary(fw) {
  const rules = fw.rules || {};
  const devices = (fw.entities || []).map(e => ({ id: e.id, type: e.type, label: e.label || `#${e.id}`, parent: e.parent_entity || null }));
  const kinds = [...new Set(devices.map(d => d.type))];
  return {
    inbound: rules.inbound || [], outbound: rules.outbound || [],
    inPolicy: rules.inbound_policy || 'ACCEPT', outPolicy: rules.outbound_policy || 'ACCEPT',
    version: rules.version ?? null, fingerprint: rules.fingerprint || null,
    ruleCount: (rules.inbound || []).length + (rules.outbound || []).length,
    devices, kinds, bindKey: !devices.length ? '__none__' : kinds.length > 1 ? '__mixed__' : kinds[0],
    risks: fwRisks(fw),
  };
}
export const isAnyAddr = a => ANY.has(a);

// ---------------------------------------------------------------------------
// Firewall create / edit helpers
//
// These helpers are intentionally dependency-free (no Vue, no Node APIs) so the
// browser forms and the server-side write service validate with the same rules.
// ---------------------------------------------------------------------------
export const FW_LABEL_MIN = 3;
export const FW_LABEL_MAX = 32;
export const FW_TAGS_MAX = 20;
export const FW_RULES_MAX = 25;
export const FW_ADDRESSES_MAX = 255;
export const FW_PORTS_MAX_PIECES = 15;
export const FW_RULE_LABEL_MIN = 3;
export const FW_RULE_LABEL_MAX = 32;
export const FW_RULE_DESC_MAX = 100;
export const FW_PROTOCOLS = ['TCP', 'UDP', 'ICMP', 'IPENCAP', 'ALL'];
export const FW_POLICIES = ['ACCEPT', 'DROP'];
export const FW_RISK_LABELS = { open: '全部放行', ssh: 'SSH 对公网', rdp: 'RDP 对公网' };

const FW_TAG_RE = /^[A-Za-z0-9_.:-]{1,50}$/;
const FW_PROTOCOL_NUM_RE = /^(0|[1-9]\d?|1\d{2}|2[0-4]\d|25[0-5])$/;
const FW_PREFIX_LIST_RE = /^pl::[A-Za-z0-9_.:-]+$/;

/** Validate a Cloud Firewall label against the documented constraints. */
export function validateFirewallLabel(value) {
  const s = String(value == null ? '' : value).trim();
  if (!s) return '请填写防火墙名称';
  if (s.length < FW_LABEL_MIN || s.length > FW_LABEL_MAX) return `名称需为 ${FW_LABEL_MIN}–${FW_LABEL_MAX} 个字符`;
  if (!/^[A-Za-z0-9]/.test(s) || !/[A-Za-z0-9]$/.test(s)) return '名称必须以字母或数字开头并结尾';
  if (!/^[A-Za-z0-9._-]+$/.test(s)) return '名称仅可包含字母、数字、-、_、.';
  if (/--|__|\.\./.test(s)) return '名称不能包含连续的 --、__ 或 ..';
  return null;
}

/** Trim, validate and dedupe tags. Input must be an array on the wire. */
export function normalizeTags(raw) {
  const tags = [];
  const errors = [];
  if (raw == null) return { tags, errors };
  if (!Array.isArray(raw)) return { tags, errors: ['标签格式无效（应为字符串数组）'] };
  for (const value of raw) {
    const s = String(value == null ? '' : value).trim();
    if (!s || tags.includes(s)) continue;
    if (tags.length >= FW_TAGS_MAX) { errors.push(`标签最多 ${FW_TAGS_MAX} 个`); break; }
    if (!FW_TAG_RE.test(s)) errors.push(`标签「${s}」格式无效（仅支持字母、数字、_ . : -，最多 50 个字符）`);
    else tags.push(s);
  }
  return { tags, errors };
}

export function normalizeProtocol(value) {
  const s = String(value == null ? '' : value).trim().toUpperCase();
  if (FW_PROTOCOLS.includes(s)) return s;
  if (s === 'SCTP') return '132';
  if (FW_PROTOCOL_NUM_RE.test(s)) return s;
  return null;
}

export function protocolSupportsPorts(protocol) {
  return ['TCP', 'UDP', '6', '17', '132'].includes(String(protocol == null ? '' : protocol).trim().toUpperCase());
}

function parseIPv4Int(text) {
  const parts = String(text).split('.');
  if (parts.length !== 4) return null;
  let n = 0;
  for (const part of parts) {
    if (!/^(0|[1-9]\d{0,2})$/.test(part)) return null;
    const v = Number(part);
    if (v > 255) return null;
    n = n * 256 + v;
  }
  return n;
}

function intToIPv4(n) {
  return [24, 16, 8, 0].map(shift => Math.floor(n / 2 ** shift) % 256).join('.');
}

/** Accept 203.0.113.10 or 203.0.113.0/24; return a canonical IPv4 CIDR or null. */
export function normalizeIPv4Cidr(value) {
  const s = String(value == null ? '' : value).trim();
  if (!s) return null;
  const parts = s.split('/');
  if (parts.length > 2) return null;
  const ip = parseIPv4Int(parts[0]);
  if (ip === null) return null;
  let bits = 32;
  if (parts.length === 2) {
    if (!/^(0|[1-9]\d?)$/.test(parts[1])) return null;
    bits = Number(parts[1]);
    if (bits > 32) return null;
  }
  const mask = bits === 0 ? 0 : ((2 ** 32 - 2 ** (32 - bits)) >>> 0);
  return `${intToIPv4((ip & mask) >>> 0)}/${bits}`;
}

function parseIPv6Groups(value) {
  let s = String(value == null ? '' : value).trim().toLowerCase();
  if (!s || s.includes('%')) return null;
  if (s.includes('.')) {
    const idx = s.lastIndexOf(':');
    if (idx < 0) return null;
    const v4 = parseIPv4Int(s.slice(idx + 1));
    if (v4 === null) return null;
    s = s.slice(0, idx + 1) + ((v4 >>> 16) & 0xffff).toString(16) + ':' + (v4 & 0xffff).toString(16);
  }
  const dbl = s.indexOf('::');
  if (dbl >= 0 && s.indexOf('::', dbl + 2) !== -1) return null;
  const leftRaw = dbl >= 0 ? s.slice(0, dbl) : s;
  const rightRaw = dbl >= 0 ? s.slice(dbl + 2) : '';
  const left = leftRaw ? leftRaw.split(':') : [];
  const right = rightRaw ? rightRaw.split(':') : [];
  if (dbl < 0 && left.length !== 8) return null;
  if (dbl >= 0 && left.length + right.length >= 8) return null;
  const groups = [];
  for (const g of left) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    groups.push(parseInt(g, 16));
  }
  if (dbl >= 0) for (let i = left.length + right.length; i < 8; i++) groups.push(0);
  for (const g of right) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    groups.push(parseInt(g, 16));
  }
  return groups.length === 8 ? groups : null;
}

function formatIPv6(groups) {
  const parts = groups.map(g => g.toString(16));
  let bestStart = -1, bestLen = 0;
  for (let i = 0; i < 8;) {
    if (groups[i] !== 0) { i++; continue; }
    let j = i;
    while (j < 8 && groups[j] === 0) j++;
    if (j - i >= 2 && j - i > bestLen) { bestStart = i; bestLen = j - i; }
    i = j;
  }
  if (bestStart < 0) return parts.join(':');
  const left = parts.slice(0, bestStart).join(':');
  const right = parts.slice(bestStart + bestLen).join(':');
  if (left && right) return `${left}::${right}`;
  if (left) return `${left}::`;
  if (right) return `::${right}`;
  return '::';
}

/** Accept an IPv6 address or CIDR; return a lower-case, compressed, network-aligned CIDR or null. */
export function normalizeIPv6Cidr(value) {
  const s = String(value == null ? '' : value).trim();
  if (!s) return null;
  const parts = s.split('/');
  if (parts.length > 2) return null;
  let bits = 128;
  if (parts.length === 2) {
    if (!/^(0|[1-9]\d{0,2})$/.test(parts[1])) return null;
    bits = Number(parts[1]);
    if (bits > 128) return null;
  }
  const groups = parseIPv6Groups(parts[0]);
  if (!groups) return null;
  for (let i = 0; i < 8; i++) {
    const remain = bits - i * 16;
    if (remain <= 0) groups[i] = 0;
    else if (remain < 16) groups[i] = groups[i] & ((0xffff << (16 - remain)) & 0xffff);
  }
  return `${formatIPv6(groups)}/${bits}`;
}

/** Classify a new address entry typed by the user. Prefix Lists are preserved on edit but not added here. */
export function classifyAddressEntry(value) {
  const s = String(value == null ? '' : value).trim();
  if (!s) return { error: '请输入地址或 CIDR' };
  if (/^pl::/.test(s)) return { error: 'Prefix List 引用暂不支持在此处新增' };
  if (s.includes(':')) {
    const v = normalizeIPv6Cidr(s);
    return v ? { address: v, family: 'ipv6', locked: false } : { error: '请输入有效的 IPv6 地址或 CIDR' };
  }
  const v = normalizeIPv4Cidr(s);
  return v ? { address: v, family: 'ipv4', locked: false } : { error: '请输入有效的 IPv4 地址或 CIDR' };
}

export function normalizeIPv4Entry(value) {
  const s = String(value == null ? '' : value).trim();
  if (!s) return { error: '请输入 IPv4 地址或 CIDR' };
  if (FW_PREFIX_LIST_RE.test(s)) return { address: s, family: 'ipv4', locked: true };
  const v = normalizeIPv4Cidr(s);
  return v ? { address: v, family: 'ipv4', locked: false } : { error: `「${s.slice(0, 48)}」不是有效的 IPv4 地址或 CIDR` };
}

export function normalizeIPv6Entry(value) {
  const s = String(value == null ? '' : value).trim();
  if (!s) return { error: '请输入 IPv6 地址或 CIDR' };
  if (FW_PREFIX_LIST_RE.test(s)) return { address: s, family: 'ipv6', locked: true };
  const v = normalizeIPv6Cidr(s);
  return v ? { address: v, family: 'ipv6', locked: false } : { error: `「${s.slice(0, 48)}」不是有效的 IPv6 地址或 CIDR` };
}

function normalizePortsInput(raw) {
  if (raw == null) return { ok: true, value: null };
  const s = String(raw).trim();
  if (!s) return { ok: true, value: null };
  if (!/^\d+(?:-\d+)?(?:\s*,\s*\d+(?:-\d+)?)*$/.test(s)) {
    return { ok: false, error: '端口格式无效：请输入 1–65535，多个值用逗号分隔，如 80, 443, 8000-8010' };
  }
  const pieces = s.split(',').map(x => x.trim());
  let count = 0;
  for (const piece of pieces) {
    const [a, b] = piece.split('-');
    if (!/^[1-9]\d*$/.test(a) && a !== '') {
      if (a === '0') return { ok: false, error: '端口必须在 1–65535 之间，且不能有前导零' };
      return { ok: false, error: '端口格式无效：端口不能有前导零' };
    }
    const start = Number(a);
    if (!Number.isInteger(start) || start < 1 || start > 65535) return { ok: false, error: '端口必须在 1–65535 之间' };
    if (b !== undefined) {
      if (!/^[1-9]\d*$/.test(b)) return { ok: false, error: '端口范围格式无效：结束端口不能有前导零' };
      const end = Number(b);
      if (!Number.isInteger(end) || end < 1 || end > 65535) return { ok: false, error: '端口必须在 1–65535 之间' };
      if (end <= start) return { ok: false, error: '端口范围结束值必须大于起始值' };
      count += 2;
    } else count += 1;
    if (count > FW_PORTS_MAX_PIECES) return { ok: false, error: `每条规则最多 ${FW_PORTS_MAX_PIECES} 个端口或范围片段` };
  }
  return { ok: true, value: pieces.join(', ') };
}

export function normalizePorts(value) {
  return normalizePortsInput(value);
}

function addressesFromRuleInput(raw) {
  const fields = {};
  const out = {};
  let total = 0;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { addresses: null, fields: { addresses: '请至少填写一个 IPv4 或 IPv6 地址或网段' } };
  }
  for (const family of ['ipv4', 'ipv6']) {
    const list = raw[family];
    if (list != null && !Array.isArray(list)) {
      fields.addresses = `${family === 'ipv4' ? 'IPv4' : 'IPv6'} 地址列表格式无效`;
      continue;
    }
    const arr = Array.isArray(list) ? list : [];
    const clean = [];
    for (const item of arr) {
      const s = String(item == null ? '' : item).trim();
      if (!s) continue;
      if (FW_PREFIX_LIST_RE.test(s)) { if (!clean.includes(s)) clean.push(s); continue; }
      const normalized = family === 'ipv4' ? normalizeIPv4Cidr(s) : normalizeIPv6Cidr(s);
      if (!normalized) {
        fields.addresses ||= `地址「${s.slice(0, 48)}」不是有效的 ${family === 'ipv4' ? 'IPv4' : 'IPv6'} 地址或 CIDR`;
        continue;
      }
      if (!clean.includes(normalized)) clean.push(normalized);
    }
    if (clean.length) out[family] = clean;
    total += clean.length;
  }
  if (!fields.addresses && total === 0) fields.addresses = '请至少填写一个 IPv4 或 IPv6 地址或网段';
  if (!fields.addresses && total > FW_ADDRESSES_MAX) fields.addresses = `每条规则最多 ${FW_ADDRESSES_MAX} 个地址或网段，当前 ${total} 个`;
  return { addresses: Object.keys(fields).length ? null : out, fields };
}

/**
 * Validate + normalise one rule. Returns {rule, fields, errors}; rule is null when invalid.
 * A Rule Set reference ({ruleset: id}) is accepted and preserved as-is.
 */
export function normalizeRuleInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { rule: null, fields: { general: '规则格式无效' }, errors: ['规则格式无效'] };
  }
  if (input.ruleset !== undefined && input.ruleset !== null) {
    const id = Number(input.ruleset);
    if (!Number.isInteger(id) || id <= 0) return { rule: null, fields: { ruleset: '规则集引用无效' }, errors: ['规则集引用无效'] };
    return { rule: { ruleset: id }, fields: {}, errors: [] };
  }
  const fields = {};
  let protocol = null;
  if (input.protocol !== undefined && input.protocol !== null && String(input.protocol).trim() !== '') {
    protocol = normalizeProtocol(input.protocol);
    if (!protocol) fields.protocol = '协议无效：请选择常用协议，或填写 0–255 的 IANA 协议号';
  } else fields.protocol = '请选择协议';

  const action = String(input.action == null ? '' : input.action).trim().toUpperCase();
  if (!FW_POLICIES.includes(action)) fields.action = '请选择允许或拒绝';

  let ports = null;
  const rawPorts = input.ports;
  if (protocol) {
    const hasPorts = rawPorts !== undefined && rawPorts !== null && String(rawPorts).trim() !== '';
    if (protocolSupportsPorts(protocol)) {
      if (hasPorts) {
        const p = normalizePortsInput(rawPorts);
        if (!p.ok) fields.ports = p.error;
        else ports = p.value;
      }
    } else if (hasPorts) fields.ports = '该协议不支持填写端口，请留空';
  }

  let label;
  if (input.label !== undefined && input.label !== null && String(input.label).trim() !== '') {
    label = String(input.label).trim();
    if (label.length < FW_RULE_LABEL_MIN || label.length > FW_RULE_LABEL_MAX) fields.label = `规则名称需为 ${FW_RULE_LABEL_MIN}–${FW_RULE_LABEL_MAX} 个字符`;
  }
  let description;
  if (input.description !== undefined && input.description !== null && String(input.description).trim() !== '') {
    description = String(input.description).trim();
    if (description.length > FW_RULE_DESC_MAX) fields.description = `说明不能超过 ${FW_RULE_DESC_MAX} 个字符`;
  }

  const a = addressesFromRuleInput(input.addresses);
  if (a.fields.addresses) fields.addresses = a.fields.addresses;

  const errors = Object.values(fields).filter(Boolean);
  if (errors.length) return { rule: null, fields, errors };
  const rule = {};
  rule.protocol = protocol;
  if (ports) rule.ports = ports;
  rule.action = action;
  rule.addresses = a.addresses;
  if (label) rule.label = label;
  if (description) rule.description = description;
  return { rule, fields, errors: [] };
}

/**
 * Validate an entire rule set. All inbound + outbound rules share one budget of 25.
 * Returns {rules, errors}; rules is null if any item is invalid.
 */
export function normalizeRuleSetInput(input) {
  const errors = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { rules: null, errors: ['规则集合格式无效'] };
  }
  const out = {};
  for (const key of ['inbound_policy', 'outbound_policy']) {
    const value = String(input[key] == null ? '' : input[key]).trim().toUpperCase();
    if (!FW_POLICIES.includes(value)) errors.push(key === 'inbound_policy' ? '请选择有效的入站默认策略（ACCEPT 或 DROP）' : '请选择有效的出站默认策略（ACCEPT 或 DROP）');
    out[key] = value;
  }
  let total = 0;
  for (const dir of ['inbound', 'outbound']) {
    const label = dir === 'inbound' ? '入站' : '出站';
    if (input[dir] !== undefined && !Array.isArray(input[dir])) {
      errors.push(`${label}规则必须为列表`);
      out[dir] = [];
      continue;
    }
    const list = Array.isArray(input[dir]) ? input[dir] : [];
    out[dir] = [];
    list.forEach((raw, i) => {
      const n = normalizeRuleInput(raw);
      if (n.errors.length) errors.push(`${label}规则第 ${i + 1} 条：${n.errors.join('；')}`);
      else out[dir].push(n.rule);
    });
    total += list.length;
  }
  if (total > FW_RULES_MAX) errors.push(`入站与出站规则合计最多 ${FW_RULES_MAX} 条，当前 ${total} 条`);
  if (errors.length) return { rules: null, errors };
  return { rules: { inbound: out.inbound, inbound_policy: out.inbound_policy, outbound: out.outbound, outbound_policy: out.outbound_policy }, errors: [] };
}

/** Stable JSON for comparing two already-normalised rules or rule sets. */
export function ruleFingerprint(rule) {
  return JSON.stringify(rule);
}

export function rulesFingerprint(rules) {
  if (!rules) return '';
  return JSON.stringify({
    inbound_policy: rules.inbound_policy,
    inbound: rules.inbound,
    outbound_policy: rules.outbound_policy,
    outbound: rules.outbound,
  });
}

/**
 * Build signatures for public inbound exposure. Used to detect only NEW or WIDENED
 * exposure when saving, instead of nagging on every edit of an already-risky firewall.
 */
export function fwExposureKeys(rules = {}) {
  const out = new Set();
  const inbound = Array.isArray(rules.inbound) ? rules.inbound : [];
  const fams = r => {
    const v4 = Array.isArray(r?.addresses?.ipv4) && r.addresses.ipv4.includes('0.0.0.0/0');
    const v6 = Array.isArray(r?.addresses?.ipv6) && r.addresses.ipv6.includes('::/0');
    return [...(v4 ? ['v4'] : []), ...(v6 ? ['v6'] : [])];
  };
  for (const r of inbound) {
    if (String(r?.action || '').toUpperCase() !== 'ACCEPT') continue;
    const families = fams(r);
    if (!families.length) continue;
    const proto = String(r?.protocol == null ? '' : r.protocol).toUpperCase();
    const ports = String(r?.ports == null ? '' : r.ports).trim();
    const noPorts = !ports;
    for (const f of families) {
      if (proto === 'ALL') out.add(`open:${f}:ALL`);
      else if (!['ICMP', '1'].includes(proto) && noPorts) out.add(`open:${f}:${proto || 'UNKNOWN'}`);
      if (['TCP', 'ALL', '6'].includes(proto) && portsInclude(ports, 22)) out.add(`ssh:${f}`);
      if (['TCP', 'ALL', '6'].includes(proto) && portsInclude(ports, 3389)) out.add(`rdp:${f}`);
    }
  }
  if (String(rules.inbound_policy || '').toUpperCase() === 'ACCEPT' && !inbound.some(r => String(r?.action || '').toUpperCase() === 'DROP')) {
    out.add('open:v4:DEFAULT');
    out.add('open:v6:DEFAULT');
  }
  return out;
}

/** Return risk keys ('open' / 'ssh' / 'rdp') that are newly present or widened by this change. */
export function fwRiskDelta(beforeRules, afterRules) {
  const before = fwExposureKeys(beforeRules || {});
  const after = fwExposureKeys(afterRules || {});
  const keys = [];
  for (const key of ['open', 'ssh', 'rdp']) {
    if ([...after].some(sig => sig.startsWith(key + ':') && !before.has(sig))) keys.push(key);
  }
  return keys;
}

/** Human-readable one-line description of a normalised rule, used by previews and change summaries. */
export function fwRuleSummary(rule, direction = 'inbound') {
  if (!rule) return '未命名规则';
  if (rule.ruleset != null) return `规则集 #${rule.ruleset}`;
  const action = String(rule.action || '').toUpperCase() === 'ACCEPT' ? '允许' : '拒绝';
  const proto = String(rule.protocol || '').toUpperCase();
  let portText = '';
  if (protocolSupportsPorts(proto)) portText = rule.ports ? ` / ${rule.ports}` : ' / 全部端口';
  const addrs = [...(rule.addresses?.ipv4 || []), ...(rule.addresses?.ipv6 || [])]
    .map(a => a === '0.0.0.0/0' ? '所有 IPv4' : a === '::/0' ? '所有 IPv6' : a);
  return `${action} ${direction === 'outbound' ? '发往' : '来自'} ${addrs.join('、') || '未指定地址'} 的 ${proto}${portText} 流量`;
}
