// Domain / DNS Manager view for LUMEN.
// List (KPIs, NS callout, account groups, type/status filters) → detail with
// 解析记录 / 域名设置 / 区域文件 tabs → record editor, Reserved IP fill,
// delete record, clone, delete domain, and the full-page create / slave /
// AXFR import workbench (web/domain-workbench.js).
import { reactive, ref, computed, watch, nextTick } from 'vue';
import { api, store, toDate, fmtDate, rowKey, hl, toast, useResourceList, findItem, openDetail, closeDetail, canWrite, loadResource, copyText, regionName } from '../common.js';
import { Icon, Pill, Kpi, GRADS, GroupList, Modal, DangerDialog } from '../ui.js';
import { normalizeTags, FW_TAGS_MAX } from '../firewall.js';
import DomainWorkbench, { NS_HOSTS, NS_GUIDE_URL, ttlUnit, timerLabel, timerOptions } from '../domain-workbench.js';

const EC = encodeURIComponent;
const RECORD_TYPES = ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS', 'SRV', 'CAA', 'PTR'];
const RECORD_TTLS = [300, 3600, 7200, 14400, 28800, 57600, 86400, 172800, 345600, 604800, 1209600, 2419200];
const CAA_TAGS = ['issue', 'issuewild', 'iodef'];
const TYPE_META = {
  A: { short: 'IPv4', desc: 'IPv4 地址记录', fields: '主机记录 · IPv4 地址 · TTL' },
  AAAA: { short: 'IPv6', desc: 'IPv6 地址记录', fields: '主机记录 · IPv6 地址 · TTL' },
  CNAME: { short: '别名', desc: '别名记录', fields: '主机记录 · 目标域名 · TTL' },
  MX: { short: '邮件', desc: '邮件交换记录', fields: '主机记录 · 优先级 · 邮件服务器 · TTL' },
  TXT: { short: '文本', desc: '文本记录', fields: '主机记录 · 文本内容 · TTL' },
  NS: { short: '名称服务器', desc: '子域名称服务器记录', fields: '主机记录 · 名称服务器 · TTL' },
  SRV: { short: '服务', desc: '服务定位记录', fields: '服务 · 协议 · 优先级 · 权重 · 端口 · 目标 · TTL' },
  CAA: { short: '证书', desc: '证书颁发机构授权记录', fields: '主机记录 · tag · 值 · TTL' },
  PTR: { short: '反向', desc: '反向解析记录', fields: '主机记录 · 目标主机名 · TTL' },
};
const TARGET_LABEL = {
  A: '目标 IPv4 地址', AAAA: '目标 IPv6 地址', CNAME: '目标域名', MX: '邮件服务器', TXT: '文本内容',
  NS: '名称服务器', SRV: '目标主机', CAA: '值（域名 / mailto: / https:）', PTR: '目标主机名',
};
const TARGET_PLACEHOLDER = {
  A: '203.0.113.40', AAAA: '2001:db8::1', CNAME: 'target.example.com', MX: 'mail.example.com',
  TXT: 'v=spf1 include:_spf.example.com ~all', NS: 'ns1.example.com', SRV: 'sip.example.com',
  CAA: 'letsencrypt.org 或 mailto:security@example.com', PTR: 'host.example.com',
};
const TARGET_HINT = {
  A: 'IPv4 地址；也可从该账号的 Reserved IP 填入（只填写地址，不会建立绑定）。',
  AAAA: 'IPv6 地址，例如 2001:db8::1。',
  CNAME: '目标域名（至少两级，如 target.example.com）；主机记录必填且必须唯一。',
  MX: '邮件服务器域名；优先级可选，留空按 0 处理（Null MX 等边缘情况由 API 校验）。',
  TXT: '文本内容，用于 SPF、DKIM、验证等；过长内容在列表中截断显示。',
  NS: '名称服务器域名；子域 NS 不支持通配符。系统 NS 单独在右侧汇总。',
  SRV: '目标主机域名或子域；protocol / service 无需下划线，Linode 会自动加前缀并补全域名。',
  CAA: 'issue / issuewild 填证书签发方域名（可带 ; 参数）；iodef 支持 mailto: 或 http(s) URL。',
  PTR: '按 Linode rDNS 指南填写主机名（一般为主机名），用于反向解析。',
};
const DOMAIN_STATUS_TEXT = { active: '活跃', disabled: '已停用' };
const DOMAIN_TYPE_TEXT = { master: '主域', slave: '从域' };
const TIMER_FIELDS = [
  { key: 'ttl_sec', label: '默认 TTL' },
  { key: 'refresh_sec', label: 'Refresh 间隔' },
  { key: 'retry_sec', label: 'Retry 间隔' },
  { key: 'expire_sec', label: 'Expire 过期时间' },
];
const SETTING_LABELS = {
  status: '状态', soa_email: 'SOA 邮箱', description: '描述', tags: '标签', ttl_sec: '默认 TTL',
  refresh_sec: 'Refresh 间隔', retry_sec: 'Retry 间隔', expire_sec: 'Expire 过期时间',
  axfr_ips: 'AXFR 白名单', master_ips: '主服务器 IP',
};
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HOST_LABEL_RE = /^[A-Za-z0-9_*](?:[A-Za-z0-9_*-]{0,61}[A-Za-z0-9_*])?$/;

// ----- small pure helpers shared by the domain screens -----
const trim = v => String(v == null ? '' : v).trim();
const norm = v => trim(v);
const ec = v => EC(v);

function cleanSrv(v) {
  return String(v == null ? '' : v).trim().replace(/^_+/, '').replace(/\.+$/, '');
}
function normalizeHost(raw) {
  let s = trim(raw);
  if (s === '@') return '';
  if (s.endsWith('.')) s = s.slice(0, -1);
  return s;
}
function fqdnOfHost(host, domain) {
  const h = normalizeHost(host);
  if (!h) return domain;
  if (h === domain || h.endsWith('.' + domain)) return h;
  return h + '.' + domain;
}
function hostOf(r) {
  if (r.type === 'SRV') return '_' + (cleanSrv(r.service) || 'service') + '._' + (cleanSrv(r.protocol) || 'protocol');
  return String(r.name ?? '') === '' ? '@' : String(r.name);
}
function fqdnOfRecord(r, domain) {
  if (r.type === 'SRV') {
    return '_' + (cleanSrv(r.service) || 'service') + '._' + (cleanSrv(r.protocol) || 'protocol') + '.' + domain;
  }
  return fqdnOfHost(r.name, domain);
}
function recordLabel(r) {
  return hostOf(r) + ' ' + r.type + ' ' + r.target;
}
function shortTime(s) {
  const dt = toDate(s);
  if (!dt) return '—';
  const p = n => String(n).padStart(2, '0');
  return p(dt.getMonth() + 1) + '-' + p(dt.getDate()) + ' ' + p(dt.getHours()) + ':' + p(dt.getMinutes());
}
function ttlParts(sec) {
  const n = Number(sec) || 0;
  if (!n) return { main: '默认', sub: '24 小时' };
  return { main: ttlUnit(n), sub: n + 's' };
}
function ttlTextFull(sec) {
  const n = Number(sec) || 0;
  if (!n) return '默认（24 小时 / 86400s）';
  return ttlUnit(n) + '（' + n + 's）';
}
function isIPv4(s) {
  const p = String(s).split('.');
  return p.length === 4 && p.every(x => /^(0|[1-9]\d{0,2})$/.test(x) && Number(x) <= 255);
}
function isIPv6(s) {
  const t = String(s);
  if (!/^[0-9a-fA-F:]+$/.test(t) || t.indexOf(':') < 0) return false;
  const parts = t.split('::');
  if (parts.length > 2) return false;
  const seg = p => (p ? p.split(':') : []);
  const a = seg(parts[0]), b = parts.length === 2 ? seg(parts[1]) : [];
  const ok = g => /^[0-9a-fA-F]{1,4}$/.test(g);
  if (parts.length === 1) return a.length === 8 && a.every(ok);
  return a.length + b.length < 8 && a.every(ok) && b.every(ok);
}
function isIpAddress(s) { return isIPv4(s) || isIPv6(s); }
function isHostname(value, { allowSingleLabel = false, allowWildcard = false } = {}) {
  let s = trim(value);
  if (!s) return false;
  if (s.endsWith('.')) s = s.slice(0, -1);
  if (!s || s.length > 253) return false;
  if (s.startsWith('*.')) { if (!allowWildcard) return false; s = s.slice(2); }
  if (s.startsWith('*') || s.endsWith('*')) return false;
  const parts = s.split('.');
  if (!allowSingleLabel && parts.length < 2) return false;
  return parts.every(p => p.length > 0 && p.length <= 63 && HOST_LABEL_RE.test(p));
}
function isCaaTargetValid(tag, target) {
  const v = trim(target);
  if (!v) return false;
  if (tag === 'issue' || tag === 'issuewild') {
    const dp = v.split(';')[0].trim();
    if (!dp || !isHostname(dp)) return false;
    if (tag === 'issuewild' && dp.startsWith('*')) return false;
    return true;
  }
  if (tag === 'iodef') {
    if (/^mailto:/i.test(v)) return EMAIL_RE.test(v.slice(7).split('?')[0]);
    if (/^https?:\/\//i.test(v)) { try { return !!new URL(v).hostname; } catch { return false; } }
    return isHostname(v);
  }
  return false;
}
const DOMAIN_RE = /^(?=.{1,253}$)(?:[a-zA-Z0-9_](?:[a-zA-Z0-9_-]{0,61}[a-zA-Z0-9_])?\.)+(?:[a-zA-Z]{2,63}|xn--[a-zA-Z0-9-]{2,59})$/;
function normalizeDomainInput(v) { return trim(v).toLowerCase(); }
function isValidDomainName(v) {
  const s = normalizeDomainInput(v);
  return s.length > 0 && s.length <= 253 && DOMAIN_RE.test(s);
}

// ----- zone file syntax colouring (works on plain text tokens, never innerHTML) -----
const ZONE_TYPE_SET = new Set(RECORD_TYPES);
function zoneTokenClass(tok) {
  if (/^\s+$/.test(tok)) return 'ws';
  if (tok.startsWith('"')) return 'str';
  if (tok === 'IN') return 'kw';
  if (ZONE_TYPE_SET.has(tok.toUpperCase())) return 'type';
  if (/^\d+[smhdw]?$/i.test(tok)) return 'num';
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(tok) || tok.includes(':')) return 'ip';
  if (tok === '(' || tok === ')') return 'punct';
  return 'txt';
}
function tokenizeZoneLine(line) {
  if (!line) return [];
  let q = false, cut = -1;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"' && line[i - 1] !== '\\') q = !q;
    else if (ch === ';' && !q) { cut = i; break; }
  }
  const body = cut >= 0 ? line.slice(0, cut) : line;
  const comment = cut >= 0 ? line.slice(cut) : '';
  const parts = body.match(/(?:"(?:[^"\\]|\\.)*")|\s+|\S+/g) || [];
  const out = parts.map(p => ({ t: p, c: zoneTokenClass(p) }));
  if (comment) out.push({ t: comment, c: 'cmt' });
  return out;
}

function blankRecord() {
  return { type: 'A', host: '', target: '', ttl: 0, priority: '', weight: '', port: '', service: '', protocol: 'tcp', tag: 'issue' };
}
function recordToForm(r) {
  const srv = r.type === 'SRV';
  return {
    type: r.type,
    host: srv ? '' : (String(r.name ?? '') === '' ? '' : String(r.name)),
    target: r.target == null ? '' : String(r.target),
    ttl: Number(r.ttl_sec ?? 0),
    priority: r.priority == null ? '' : String(r.priority),
    weight: r.weight == null ? '' : String(r.weight),
    port: r.port == null ? '' : String(r.port),
    service: cleanSrv(r.service),
    protocol: cleanSrv(r.protocol) || 'tcp',
    tag: r.tag || 'issue',
  };
}
// Signature of the fields that are actually submitted for the selected type.
// Used for "dirty" detection and for comparing an edit draft against the record.
function formSignature(f) {
  const t = f.type;
  const base = [
    t,
    t === 'SRV' ? '' : normalizeHost(f.host),
    trim(f.target),
    Number(f.ttl) || 0,
  ];
  if (t === 'MX') base.push(trim(f.priority));
  if (t === 'SRV') base.push(trim(f.priority) + '|' + trim(f.weight) + '|' + trim(f.port) + '|' + cleanSrv(f.protocol) + '|' + cleanSrv(f.service));
  if (t === 'CAA') base.push(f.tag);
  return JSON.stringify(base);
}
function buildRecordBody(f, editing) {
  const type = f.type;
  const ttl = Number(f.ttl) || 0;
  const body = { target: trim(f.target) };
  if (type !== 'SRV') body.name = normalizeHost(f.host);
  if (type === 'MX') body.priority = trim(f.priority) === '' ? 0 : Number(f.priority);
  if (type === 'SRV') {
    body.priority = Number(f.priority);
    body.weight = Number(f.weight);
    body.port = Number(f.port);
    body.protocol = cleanSrv(f.protocol);
    body.service = cleanSrv(f.service);
  }
  if (type === 'CAA') body.tag = f.tag;
  if (editing) body.ttl_sec = ttl;
  else if (ttl !== 0) body.ttl_sec = ttl;
  return body;
}
function validateRecordForm(f) {
  const type = f.type;
  const errors = {};
  if (type !== 'SRV') {
    const name = normalizeHost(f.host);
    if (type === 'CNAME' && !name) errors.host = 'CNAME 记录必须填写主机记录（不能是根域名）';
    else if (name.length > 253 || /\s/.test(name)) errors.host = '主机记录格式无效';
    else if (type === 'NS' && /^\*/.test(name)) errors.host = 'NS 记录不支持通配符（*）';
    else if (name && !name.split('.').every(l => l.length > 0 && l.length <= 63 && HOST_LABEL_RE.test(l))) errors.host = '主机记录格式无效（仅支持字母、数字、_、-、*，且每段不超过 63 个字符）';
  }
  const target = trim(f.target);
  if (!target) errors.target = '请填写' + (TARGET_LABEL[type] || '记录目标');
  else if (target.length > 4096) errors.target = '记录目标 / 值过长';
  else if (type === 'A' && target !== '[remote_addr]' && !isIPv4(target)) errors.target = 'A 记录目标必须是 IPv4 地址（例：203.0.113.40）';
  else if (type === 'AAAA' && !isIPv6(target)) errors.target = 'AAAA 记录目标必须是 IPv6 地址（例：2001:db8::1）';
  else if (type === 'CNAME' && !isHostname(target)) errors.target = 'CNAME 记录目标必须是合法域名（至少两级，如 target.example.com）';
  else if (type === 'NS' && (!isHostname(target) || target.startsWith('*'))) errors.target = 'NS 记录目标必须是合法域名（不支持通配符）';
  else if (type === 'MX' && !isHostname(target, { allowWildcard: true })) errors.target = 'MX 记录目标必须是合法域名';
  else if (type === 'SRV' && !isHostname(target, { allowSingleLabel: true })) errors.target = 'SRV 记录目标必须是域名或子域';
  else if (type === 'PTR' && !isHostname(target, { allowSingleLabel: true }) && !isIpAddress(target)) errors.target = 'PTR 记录目标格式无效';
  if (type === 'CAA' && target && !isCaaTargetValid(f.tag, target)) {
    errors.target = f.tag === 'iodef' ? 'iodef 值必须是合法域名、http(s) URL 或 mailto: 邮箱' : f.tag + ' 值必须包含合法的证书签发方域名';
  }
  if (type === 'MX' && trim(f.priority) !== '') {
    const n = Number(f.priority);
    if (!Number.isInteger(n) || n < 0 || n > 65535) errors.priority = '优先级必须是 0–65535 的整数';
  }
  if (type === 'SRV') {
    const checkInt = (v, min, max, label) => {
      const s = trim(v);
      if (s === '') return '请填写' + label;
      const n = Number(s);
      if (!Number.isInteger(n) || n < min || n > max) return label + '必须是 ' + min + '–' + max + ' 的整数';
      return '';
    };
    const p = checkInt(f.priority, 0, 65535, '优先级');
    if (p) errors.priority = p;
    const w = checkInt(f.weight, 0, 65535, '权重');
    if (w) errors.weight = w;
    const port = checkInt(f.port, 1, 65535, '端口');
    if (port) errors.port = port;
    if (!cleanSrv(f.service)) errors.service = '请填写服务名（如 sip / https）';
    else if (!/^[A-Za-z0-9-]{1,30}$/.test(cleanSrv(f.service))) errors.service = '服务名仅支持字母、数字、-，最多 30 个字符';
    if (!cleanSrv(f.protocol)) errors.protocol = '请填写协议（如 tcp / udp）';
    else if (!/^[A-Za-z0-9-]{1,20}$/.test(cleanSrv(f.protocol))) errors.protocol = '协议仅支持字母、数字、-，最多 20 个字符';
  }
  if (type === 'CAA' && !CAA_TAGS.includes(f.tag)) errors.tag = '请选择 CAA tag';
  const ttl = Number(f.ttl) || 0;
  if (ttl !== 0 && !RECORD_TTLS.includes(ttl)) errors.ttl = 'TTL 必须是 Default（0）或合法档位';
  return errors;
}
const RECORD_FIELD_IDS = {
  host: 'dom-rec-host', target: 'dom-rec-target', priority: 'dom-rec-priority', weight: 'dom-rec-weight',
  port: 'dom-rec-port', service: 'dom-rec-service', protocol: 'dom-rec-protocol', tag: 'dom-rec-tag', ttl: 'dom-rec-ttl',
};

export default {
  props: ['active'],
  components: { Icon, Pill, Kpi, GroupList, Modal, DangerDialog, DomainWorkbench },
  template: `
<template v-if="!store.details.domains">
  <Teleport to="#page-head-actions">
    <span class="dom-headacts">
      <button type="button" class="btn dom-importbtn" :disabled="!canCreate" :title="importTitle" @click="openWorkbench('import')"><Icon name="download" size="xs" />导入区域</button>
      <button type="button" class="btn p dom-createbtn" :disabled="!canCreate" :title="createTitle" @click="openWorkbench('master')"><Icon name="plus" size="xs" />新增域名</button>
    </span>
  </Teleport>

  <div class="kpis">
    <Kpi icon="globe" label="域名" :value="res.loaded ? items.length : '—'" :small="domainKpiSmall" small-tone="d" :grad="GRADS.blue" :parts="typeParts" />
    <Kpi icon="gauge" label="渲染活跃" :value="res.loaded ? activeCount : '—'" :small="activeKpiSmall" :small-tone="disabledCount ? 'o' : 'd'" :grad="GRADS.green" :parts="statusParts" />
    <Kpi icon="layers" label="主域 / 从域" :value="res.loaded ? masterCount : '—'" :small="res.loaded ? '主域 · ' + slaveCount + ' 从域' : ''" small-tone="d" :grad="GRADS.cyan" :parts="typeParts" />
    <Kpi icon="file" label="业务记录" :value="recordTotalValue" :small="recordKpiSmall" small-tone="d" :grad="GRADS.violet" :parts="recordParts" />
  </div>

  <div class="dom-nscallout">
    <span class="dom-nscallout-ico"><Icon name="info" size="s" /></span>
    <span class="dom-nscallout-text"><b>NS 委托提示：</b>请先将注册商处的 NS 指向 Linode，解析才会在公网生效。<span class="dom-nscallout-sub">Linode 不提供注册商服务，NS 委托需在注册商处完成。</span></span>
    <span class="sp"></span>
    <span class="dom-nschips"><span v-for="n in nsHosts" :key="n" class="mono">{{ n }}</span></span>
    <a class="dom-nsguide" :href="nsGuideUrl" target="_blank" rel="noopener">NS 指引 <Icon name="external" size="xs" /></a>
  </div>

  <GroupList v-if="showList" :list="list" :modes="modes" unit="个" resource="domains">
    <template #bar-extra>
      <div class="dom-filters" role="group" aria-label="按类型与状态筛选">
        <button v-for="f in filterDefs" :key="f.value" type="button" class="dom-fchip" :class="{ on: typeFilter === f.value }" :aria-pressed="typeFilter === f.value ? 'true' : 'false'" @click="typeFilter = f.value">{{ f.label }} <b>{{ f.count }}</b></button>
      </div>
    </template>
    <template #group-sub="{ group }">
      <span class="e dom-groupmail">{{ accountEmail(group.key) }}</span>
      <Pill :tone="groupWritable(group.key) ? 'ok' : 'off'">{{ groupWritable(group.key) ? '可写' : '只读' }}</Pill>
      <span class="sp"></span>
      <span class="dom-groupsum"><template v-if="!groupWritable(group.key)"><Icon name="lock" size="xs" /> 写操作已禁用 · </template><b>{{ groupRecordText(group.items) }}</b></span>
    </template>
    <template #default="{ group }">
      <table v-if="group.items.length" class="fixed dom-table">
        <colgroup><col style="width:236px"><col style="width:78px"><col style="width:94px"><col style="width:122px"><col style="width:104px"><col><col style="width:104px"></colgroup>
        <thead><tr><th>域名 / 标签</th><th>类型</th><th>状态</th><th>默认 TTL</th><th>业务记录</th><th>SOA / 主服务器</th><th></th></tr></thead>
        <tbody>
          <tr v-for="d in group.items" :key="rowKey(d)" class="click" @click="openDomain(d)">
            <td>
              <div class="dom-namecell">
                <span class="dom-nameico"><Icon name="globe" size="s" /></span>
                <div class="dom-namecopy">
                  <b class="ell dom-dname" v-html="hl(d.domain, list.keyword.value)"></b>
                  <div class="dom-tagline">
                    <span v-for="t in (d.tags || []).slice(0, 4)" :key="t" class="chip b dom-listtag">{{ t }}</span>
                    <span v-if="(d.tags || []).length > 4" class="dim">+{{ d.tags.length - 4 }}</span>
                    <span v-if="!(d.tags || []).length" class="dim dom-notags">无标签</span>
                  </div>
                </div>
              </div>
            </td>
            <td><span class="dom-type" :class="d.type">{{ d.type === 'master' ? '主域' : '从域' }}</span></td>
            <td><Pill :tone="d.status === 'active' ? 'ok' : 'off'">{{ d.status === 'active' ? '活跃' : '已停用' }}</Pill></td>
            <td><div class="dom-ttlcell"><b>{{ ttlParts(d.ttl_sec).main }}</b><small>{{ ttlParts(d.ttl_sec).sub }}</small></div></td>
            <td>
              <span v-if="d.recordCount == null" class="dom-nullcount" title="业务记录计数加载失败（不影响域名本身）">— <span class="dom-nullnote">计数失败</span></span>
              <span v-else class="dom-reccount"><b>{{ d.recordCount }}</b> <span class="dim">条</span></span>
            </td>
            <td class="dom-soacell">
              <template v-if="d.type === 'slave'">
                <span class="mono ell dom-soamain" :title="(d.master_ips || []).join(', ')">{{ (d.master_ips || [])[0] || '—' }}</span>
                <div class="dom-soasub">来自主名称服务器 · 只读同步<template v-if="(d.master_ips || []).length > 1"> · 另 {{ d.master_ips.length - 1 }} 个</template></div>
              </template>
              <template v-else>
                <span class="ell dom-soamain" :title="d.soa_email || ''">{{ d.soa_email || '—' }}</span>
                <div class="dom-soasub">SOA 邮箱 · 主域权威</div>
              </template>
            </td>
            <td>
              <div class="dom-rowend">
                <button v-if="groupWritable(d.accountId)" type="button" class="btn icon dom-rowedit" title="编辑域名设置" :aria-label="'编辑域名设置 ' + d.domain" @click.stop="openDomain(d, 'settings')"><Icon name="edit" size="xs" /></button>
                <span v-else class="dom-readonly"><Icon name="lock" size="xs" />只读</span>
                <span class="dim chev-r"><Icon name="chev" size="s" /></span>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
      <table v-else><tbody><tr><td class="empty">{{ group.error ? '该账号的域名暂时无法显示' : '没有域名' }}</td></tr></tbody></table>
    </template>
  </GroupList>

  <div v-else class="grp empty-state dom-empty">
    <div class="ei"><Icon :name="emptyIsFiltered ? 'search' : 'globe'" size="l" /></div>
    <h3>{{ emptyIsFiltered ? '没有匹配的域名' : '还没有域名' }}</h3>
    <div v-if="emptyIsFiltered">当前搜索关键词或筛选条件没有匹配到域名。<template v-if="res.loaded">共 {{ items.length }} 个域名。</template></div>
    <div v-else>在 Linode DNS Manager 管理权威域名、解析记录与区域文件。先新增或导入一个域名，再把它委托给 Linode 的 nameserver。</div>
    <div class="dom-emptyacts">
      <template v-if="emptyIsFiltered"><button type="button" class="btn" @click="clearFilters">清除筛选</button></template>
      <template v-else>
        <button type="button" class="btn" :disabled="!canCreate" :title="importTitle" @click="openWorkbench('import')"><Icon name="download" size="xs" />导入区域</button>
        <button type="button" class="btn p" :disabled="!canCreate" :title="createTitle" @click="openWorkbench('master')"><Icon name="plus" size="xs" />新增域名</button>
      </template>
    </div>
    <div v-if="!emptyIsFiltered && !canCreate" class="dom-emptyhint"><Icon name="lock" size="xs" />没有具备 domains:read_write 权限的账号，暂时无法新增或导入域名；仍可查看已有域名。</div>
  </div>

  <div v-if="res.loaded && items.length" class="dom-footnote">
    共 {{ items.length }} 个域名 · 由 {{ accountCount }} 个账号聚合 · 记录数为业务记录计数（系统 NS / SOA 单列展示）<template v-if="recordFailed"> · {{ recordFailed }} 个域名计数失败</template>
  </div>
</template>

<!-- ==================================== detail ==================================== -->
<template v-else>
  <div v-if="!d && (loading || !loadError)" class="grp dom-skel" aria-busy="true">
    <div v-for="i in 5" :key="i" class="skel" :style="{ width: (95 - i * 12) + '%' }"></div>
  </div>
  <div v-else-if="!d" class="grp empty-state dom-empty">
    <div class="ei"><Icon name="alert" size="l" /></div>
    <h3>{{ loadErrorStatus === 404 ? '域名不存在或已被删除' : '域名加载失败' }}</h3>
    <div>{{ loadError || '该域名可能已被删除，或者当前账号暂时无法加载。' }}</div>
    <div class="dom-emptyacts">
      <button type="button" class="btn" @click="closeDetail('domains')">返回列表</button>
      <button type="button" class="btn p" @click="loadDetail()"><Icon name="refresh" size="xs" />重试</button>
    </div>
  </div>
  <template v-else>
    <Teleport to="#page-head-actions">
      <span class="dom-headacts">
        <template v-if="tab === 'settings'">
          <span class="dom-unsaved" :class="{ on: changeCount > 0, err: changeCount > 0 && !settingsValid }"><i></i>{{ changeCount ? changeCount + ' 项未保存 · ' + (settingsValid ? '本地校验通过' : '请修正标出的问题') : '没有未保存的更改' }}</span>
          <button type="button" class="btn dom-cancelbtn" :disabled="settings.submitting" @click="cancelSettings">取消</button>
          <button type="button" class="btn p dom-savebtn" :disabled="!changeCount || settings.submitting || !canWriteDom" :title="saveTitle" @click="saveSettings"><span v-if="settings.submitting" class="spin-ring"></span><Icon v-else name="check" size="xs" />{{ settings.submitting ? '保存中…' : '保存更改' }}</button>
        </template>
        <template v-else>
          <button type="button" class="btn dom-clonebtn" :disabled="!canWriteDom" :title="cloneTitle" @click="openClone"><Icon name="copy" size="xs" />克隆域名</button>
          <button v-if="d.type === 'master'" type="button" class="btn p dom-addrecbtn" :disabled="!canWriteDom || addBlocked" :title="addRecordTitle" @click="openRecordCreate"><Icon name="plus" size="xs" />添加记录</button>
        </template>
      </span>
    </Teleport>

    <div class="panel dom-hero">
      <div class="dom-hero-main">
        <span class="dom-hero-ico"><Icon name="globe" /></span>
        <div class="dom-hero-copy">
          <div class="dom-hero-line">
            <b class="dom-hero-name">{{ d.domain }}</b>
            <button type="button" class="dom-copy" title="复制域名" aria-label="复制域名" @click="copyText(d.domain)"><Icon name="copy" size="xs" /></button>
            <Pill :tone="d.type === 'master' ? 'info' : 'off'">{{ d.type === 'master' ? '主域 · master' : '从域 · slave' }}</Pill>
            <Pill :tone="d.status === 'active' ? 'ok' : 'off'">{{ d.status === 'active' ? '活跃 · active' : '已停用 · disabled' }}</Pill>
            <span v-for="t in (d.tags || [])" :key="t" class="chip b">{{ t }}</span>
            <Pill v-if="!canWriteDom" tone="off"><Icon name="lock" size="xs" />只读</Pill>
          </div>
          <div class="dom-hero-meta">{{ d.accountName || accountName }} · 域名 ID #{{ d.id }} · {{ d.records.length }} 条业务记录 · 默认 TTL {{ ttlTextFull(d.ttl_sec) }}</div>
        </div>
        <span class="sp"></span>
        <div class="hstat dom-hero-stats">
          <div><div class="l"><Icon name="file" size="xs" />业务记录</div><b>{{ d.records.length }}</b> <span class="dim">条</span></div>
          <div><div class="l"><Icon name="globe" size="xs" />系统 NS</div><b>{{ nsList.length }}</b> <span class="dim">条</span></div>
          <div><div class="l"><Icon name="clock" size="xs" />默认 TTL</div><b>{{ d.ttl_sec ? ttlUnit(d.ttl_sec) : '默认' }}</b></div>
        </div>
      </div>
      <div class="dom-tabs" role="tablist" aria-label="域名详情导航">
        <button type="button" role="tab" :aria-selected="tab === 'records' ? 'true' : 'false'" class="dom-tab" :class="{ on: tab === 'records' }" @click="switchTab('records')"><Icon name="file" size="xs" />解析记录 <span class="dom-tabcount">{{ d.records.length }}</span></button>
        <button type="button" role="tab" :aria-selected="tab === 'settings' ? 'true' : 'false'" class="dom-tab" :class="{ on: tab === 'settings' }" @click="switchTab('settings')"><Icon name="settings" size="xs" />域名设置<span v-if="changeCount" class="dom-tabdot" :title="changeCount + ' 项未保存'"></span></button>
        <button type="button" role="tab" :aria-selected="tab === 'zone' ? 'true' : 'false'" class="dom-tab" :class="{ on: tab === 'zone' }" @click="switchTab('zone')"><Icon name="terminal" size="xs" />区域文件</button>
        <span class="sp"></span>
        <span v-if="d.type === 'slave'" class="dom-tabnote"><Icon name="lock" size="xs" />从域记录由主服务器只读同步</span>
        <span v-else-if="!canWriteDom" class="dom-tabnote"><Icon name="lock" size="xs" />只读账号 · 写操作已禁用</span>
      </div>
    </div>

    <div v-if="!canWriteDom" class="alert o dom-roalert"><Icon name="lock" size="s" /><span>该账号的 Token 只有域名只读权限（domains:read_only），写操作已禁用；你仍可查看解析记录与区域文件。</span></div>

    <!-- ============================ records tab ============================ -->
    <template v-if="tab === 'records'">
      <div class="kgrid">
        <div>
          <div class="panel dom-recpanel">
            <div class="ph dom-recph">
              <Icon name="file" size="s" />解析记录
              <span class="sub">共 {{ d.records.length }} 条业务记录 · 按类型筛选或使用顶部搜索</span>
              <span class="sp"></span>
              <span class="dom-lastupd">最近更新 · {{ latestUpdate }}</span>
            </div>
            <div class="dom-rectools">
              <div class="dom-rtypefilters" role="group" aria-label="按记录类型筛选">
                <button v-for="t in recordTypeTabs" :key="t.value" type="button" class="dom-rchip" :class="['dom-rchip', { on: recordTypeFilter === t.value }, t.value !== 'all' ? 'dom-rt-' + t.value : '']" :aria-pressed="recordTypeFilter === t.value ? 'true' : 'false'" @click="recordTypeFilter = t.value">{{ t.label }} <b>{{ t.count }}</b></button>
              </div>
              <span class="sp"></span>
              <span class="dom-rechint">按类型筛选 · 在顶部搜索主机记录或目标</span>
            </div>
            <div v-if="!d.records.length" class="dom-recempty">
              <div class="ei"><Icon name="file" size="l" /></div>
              <h3>还没有业务记录</h3>
              <div>NS / SOA 由 Linode DNS Manager 自动生成；添加 A / AAAA / CNAME / MX / TXT 等业务记录后，域名才会指向你的服务。</div>
              <button v-if="d.type === 'master'" type="button" class="btn p" :disabled="!canWriteDom || addBlocked" :title="addRecordTitle" @click="openRecordCreate"><Icon name="plus" size="xs" />添加第一条记录</button>
              <div v-else class="dom-emptyhint"><Icon name="lock" size="xs" />从域记录由主服务器只读同步，不能在面板中逐条编辑。</div>
            </div>
            <div v-else-if="!filteredRecords.length" class="dom-recempty">
              <div class="ei"><Icon name="search" size="l" /></div>
              <h3>没有符合条件的记录</h3>
              <div>当前类型筛选或顶部搜索关键词没有匹配到业务记录。</div>
              <button type="button" class="btn" @click="clearRecordFilters">清除筛选</button>
            </div>
            <template v-else>
              <div class="tw dom-rectablewrap">
                <table class="fixed dom-records">
                  <colgroup><col style="width:210px"><col style="width:78px"><col><col style="width:124px"><col style="width:108px"><col style="width:86px"></colgroup>
                  <thead><tr><th>主机记录</th><th>类型</th><th>目标 / 值</th><th>TTL</th><th>更新于</th><th></th></tr></thead>
                  <tbody>
                    <tr v-for="r in pagedRecords" :key="r.id">
                      <td>
                        <div class="dom-hostcell">
                          <span v-if="hostOf(r) === '@'" class="dom-root" title="根域名（API name 为空字符串）">@</span>
                          <b v-else class="mono dom-hostname" :title="hostOf(r)">{{ hostOf(r) }}</b>
                          <div class="dom-fqdn ell" :title="recFqdn(r)">{{ recFqdn(r) }}</div>
                        </div>
                      </td>
                      <td><span class="dom-rt" :class="'dom-rt-' + r.type.toLowerCase()">{{ r.type }}</span></td>
                      <td class="dom-targetcell">
                        <template v-if="r.type === 'MX'">
                          <div class="dom-targetline"><span class="dom-prio">优先级 {{ r.priority || 0 }}</span><span class="mono dom-target ell" :title="r.target">{{ r.target }}</span></div>
                        </template>
                        <template v-else-if="r.type === 'SRV'">
                          <span class="mono dom-target ell" :title="r.target">{{ r.target }}</span>
                          <div class="dom-targetsub">优先级 {{ r.priority || 0 }} · 权重 {{ r.weight || 0 }} · 端口 {{ r.port || '—' }}</div>
                        </template>
                        <template v-else-if="r.type === 'CAA'">
                          <div class="dom-targetline"><span class="dom-prio">{{ r.tag || '—' }}</span><span class="mono dom-target ell" :title="r.target">{{ r.target }}</span></div>
                        </template>
                        <template v-else>
                          <div class="dom-targetline">
                            <span class="mono dom-target ell" :class="{ 'dom-txt': r.type === 'TXT' }" :title="r.target">{{ r.target }}</span>
                            <span v-if="isReservedA(r)" class="dom-ripbadge" title="仅按 IPv4 地址匹配，不代表与 Reserved IP 绑定"><Icon name="globe" size="xs" />Reserved IP</span>
                          </div>
                        </template>
                      </td>
                      <td>
                        <span v-if="Number(r.ttl_sec || 0) === 0" class="dom-ttl-default" title="跟随域名的默认 TTL">默认 <span class="dim">· {{ defaultTtlShort }}</span></span>
                        <span v-else class="dom-ttl-explicit"><b>{{ ttlUnit(r.ttl_sec) }}</b> <span class="dim">{{ r.ttl_sec }}s</span></span>
                      </td>
                      <td class="dim dom-upd" :title="fmtDate(r.updated)">{{ shortTime(r.updated) }}</td>
                      <td>
                        <div v-if="d.type === 'master'" class="ops dom-rops">
                          <button type="button" title="编辑记录" :aria-label="'编辑记录 ' + hostOf(r)" :disabled="!canWriteDom || recordBusy(r.id)" @click="openRecordEdit(r)"><Icon name="edit" size="xs" /></button>
                          <button type="button" class="r" title="删除记录" :aria-label="'删除记录 ' + hostOf(r)" :disabled="!canWriteDom || recordBusy(r.id)" @click="askDeleteRecord(r)"><Icon name="trash" size="xs" /></button>
                        </div>
                        <span v-else class="dom-readonly" title="从域记录由主服务器只读同步"><Icon name="lock" size="xs" />只读</span>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div class="dom-recfoot">
                <span>显示 {{ pageStart }}–{{ pageEnd }} / {{ filteredRecords.length }} 条业务记录<template v-if="filteredRecords.length !== d.records.length">（已筛选，全部 {{ d.records.length }} 条）</template> · 另有 {{ nsList.length }} 条系统 NS 在右侧汇总</span>
                <span class="sp"></span>
                <div v-if="pageCount > 1" class="dom-pager">
                  <button type="button" class="dom-pgbtn" :disabled="page <= 1" aria-label="上一页" @click="prevPage"><Icon name="arrowl" size="xs" /></button>
                  <span class="dom-pgnum">第 {{ page }} / {{ pageCount }} 页</span>
                  <button type="button" class="dom-pgbtn" :disabled="page >= pageCount" aria-label="下一页" @click="nextPage"><Icon name="arrowr" size="xs" /></button>
                </div>
              </div>
            </template>
          </div>
        </div>

        <div class="dom-side">
          <div class="panel">
            <div class="ph"><Icon name="info" size="s" />域名信息</div>
            <div class="pb">
              <div class="kv dom-kv">
                <span class="k">域名 ID</span><span class="mono">{{ d.id }}</span>
                <span class="k">归属账号</span><span>{{ d.accountName || accountName }}<div v-if="accountEmail(d.accountId)" class="dim dom-kvsub">{{ accountEmail(d.accountId) }}</div></span>
                <span class="k">类型</span><span>{{ d.type === 'master' ? '主域 · master' : '从域 · slave' }}<div class="dom-kvsub">{{ d.type === 'master' ? '权威数据源' : '来自主服务器 · 只读同步' }}</div></span>
                <span class="k">状态</span><span><Pill :tone="d.status === 'active' ? 'ok' : 'off'">{{ d.status === 'active' ? '活跃 · active' : '已停用 · disabled' }}</Pill></span>
                <span class="k">默认 TTL</span><span>{{ ttlUnit(d.ttl_sec) }} <span class="dim">{{ d.ttl_sec ? d.ttl_sec + 's' : '· 86400s（默认）' }}</span></span>
                <template v-if="d.type === 'master'"><span class="k">SOA 邮箱</span><span class="ell" :title="d.soa_email || ''">{{ d.soa_email || '—' }}</span></template>
                <template v-else><span class="k">主服务器</span><span><div v-for="ip in (d.master_ips || [])" :key="ip" class="mono">{{ ip }}</div><span v-if="!(d.master_ips || []).length">—</span></span></template>
                <span class="k">描述</span><span>{{ d.description || '—' }}</span>
                <span class="k">标签</span><span><span v-for="t in (d.tags || [])" :key="t" class="chip b dom-kvtag">{{ t }}</span><span v-if="!(d.tags || []).length" class="dim">—</span></span>
                <template v-if="d.created"><span class="k">创建时间</span><span>{{ fmtDate(d.created) }}</span></template>
              </div>
            </div>
          </div>
          <div class="panel">
            <div class="ph"><Icon name="globe" size="s" />NS 服务器<span class="sub">{{ nsList.length }} 个</span></div>
            <div class="pb dom-nsbox">
              <p class="dom-nsp">将注册商处的 NS 指向以下 Linode nameserver，域名才会在公网生效。</p>
              <div v-for="(n, i) in nsList" :key="n + '-' + i" class="dom-nsrow"><span class="dom-nsdot"></span><span class="mono dom-nsname">{{ n }}</span><span class="dom-nstag">Linode NS</span></div>
              <div class="dom-nsnote"><Icon name="info" size="xs" /><span>status=active 仅表示 Linode DNS Manager 正在渲染，不代表注册商已完成 NS 委托；公网生效还受 TTL 与缓存影响。</span></div>
              <div class="dom-nsacts">
                <button type="button" class="btn sm" @click="copyNs"><Icon name="copy" size="xs" />复制全部 NS</button>
                <a class="btn sm" :href="nsGuideUrl" target="_blank" rel="noopener">NS 指引 <Icon name="external" size="xs" /></a>
              </div>
            </div>
          </div>
          <div class="dom-dangerrow">
            <button type="button" class="dom-dangerlink" :disabled="!canWriteDom" :title="deleteTitle" @click="openDeleteDomain"><Icon name="trash" size="xs" />删除域名</button>
            <span class="dim dom-dangerhint">连同全部记录一起移除</span>
          </div>
        </div>
      </div>
    </template>

    <!-- ============================ settings tab ============================ -->
    <template v-else-if="tab === 'settings'">
      <div v-if="settings.error" class="alert r dom-set-error" role="alert">
        <Icon name="alert" size="s" />
        <div><div>{{ settings.error }}</div><div v-if="settings.errorStatus === 403" class="dom-errhint">保存域名设置需要 IAM 角色 <b>domain_admin</b>；Token 具备 domains:read_write 并不足够。</div></div>
      </div>
      <div class="kgrid">
        <div>
          <div class="panel">
            <div class="ph"><span class="dom-secnum">01</span>基本设置<span class="sub">域名身份、状态与 SOA 联系信息</span><span class="sp"></span><span class="dom-phnote"><Icon name="lock" size="xs" />域名与类型创建后锁定</span></div>
            <div class="pb dom-setbody">
              <div class="dom-formgrid two">
                <div class="dom-field">
                  <label>域名 <span class="dom-opt">只读</span></label>
                  <div class="dom-locked"><Icon name="lock" size="xs" /><span class="mono dom-lockedval">{{ d.domain }}</span><span class="dom-lockedtag">创建后不可更改</span></div>
                </div>
                <div class="dom-field">
                  <label>类型 <span class="dom-opt">只读</span></label>
                  <div class="dom-locked"><Icon name="lock" size="xs" /><span class="dom-lockedval">{{ d.type === 'master' ? '主域 · master' : '从域 · slave' }}</span><span class="dom-lockedtag">创建后不可更改</span></div>
                </div>
              </div>
              <div class="dom-formgrid two">
                <div v-if="isMaster" class="dom-field">
                  <label for="dom-set-soa">SOA 邮箱 <em>*</em></label>
                  <div class="input" :class="{ err: showSetErr('soa_email') }"><input id="dom-set-soa" v-model="settings.soa_email" :disabled="setDisabled" autocomplete="off" spellcheck="false" placeholder="hostmaster@example.com" @blur="settings.touched.soa_email = true" @input="settings.error = ''" /></div>
                  <div v-if="showSetErr('soa_email')" class="hint err"><Icon name="alert" size="xs" />{{ settingsErrors.soa_email }}</div>
                  <div v-else class="hint">用于 SOA 记录；修改不会自动创建邮箱或转发。<span v-if="changed('soa_email')" class="dom-orig">原值：{{ fetchedOld.soa_email || '—' }}</span></div>
                </div>
                <div v-else class="dom-field">
                  <label for="dom-set-master">主服务器 IP <em>*</em> <span class="dom-opt">至少 1 个，总长 ≤ 1000 字符</span></label>
                  <div class="dom-iptags" :class="{ err: showSetErr('master_ips') }">
                    <span v-for="(ip, i) in settings.master_ips" :key="ip" class="dom-iptag mono">{{ ip }}<button type="button" :aria-label="'移除 ' + ip" :disabled="setDisabled" @click="removeSetIp('master', i)"><Icon name="x" size="xs" /></button></span>
                    <input id="dom-set-master" v-model="settings.masterInput" :disabled="setDisabled" autocomplete="off" spellcheck="false" placeholder="例如 198.51.100.10" @keydown="onSetIpKey($event, 'master')" @blur="blurSetIps('master')" @input="settings.ipError = ''" />
                    <button type="button" class="btn sm" :disabled="setDisabled" @click="addSetIps('master')"><Icon name="plus" size="xs" />添加 IP</button>
                  </div>
                  <div v-if="showSetErr('master_ips')" class="hint err"><Icon name="alert" size="xs" />{{ settingsErrors.master_ips }}</div>
                  <div v-else class="hint">从服务器列表；至少保留 1 个主名称服务器 IP。修改后从域会在下一次同步时使用新的主服务器。</div>
                </div>
                <div class="dom-field">
                  <label>状态</label>
                  <div class="dom-statusset" :class="{ off: settings.status === 'disabled' }">
                    <div class="dom-statuscopy"><b>{{ settings.status === 'active' ? '活跃 · active' : '已停用 · disabled' }}</b><span>{{ settings.status === 'active' ? 'DNS Manager 正在渲染此域名的全部记录' : 'Linode DNS 不再渲染该域名；记录保留，可重新启用' }}</span></div>
                    <button type="button" class="dom-toggle" :class="{ on: settings.status === 'active' }" role="switch" :aria-checked="settings.status === 'active' ? 'true' : 'false'" :disabled="setDisabled" :aria-label="settings.status === 'active' ? '停用域名' : '启用域名'" @click="toggleStatus"><i></i></button>
                    <span class="chip" :class="settings.status === 'active' ? 'g' : 'o'">{{ settings.status === 'active' ? '活跃' : '已停用' }}</span>
                  </div>
                  <div class="hint">停用后 Linode DNS 不再渲染该域名；记录保留，可重新启用；不改变注册商 NS。<span v-if="changed('status')" class="dom-orig">原状态：{{ fetchedOld.status === 'active' ? '活跃' : '已停用' }}；保存前会再次确认</span></div>
                </div>
              </div>
              <div class="dom-formgrid two">
                <div class="dom-field">
                  <label for="dom-set-desc">描述 <span class="dom-opt">可选</span></label>
                  <textarea id="dom-set-desc" v-model="settings.description" class="ta dom-ta" rows="2" maxlength="253" :disabled="setDisabled" placeholder="说明这个域名的用途"></textarea>
                  <div class="hint" :class="{ err: showSetErr('description') }" style="justify-content:space-between"><span>{{ (showSetErr('description') && settingsErrors.description) || '最多 253 个字符。' }}</span><span class="mono dom-counter">{{ settings.description.length }} / 253</span></div>
                </div>
                <div class="dom-field">
                  <label for="dom-set-tag">标签 <span class="dom-opt">可选</span></label>
                  <div class="dom-tags" :class="{ err: showSetErr('tags') }">
                    <span v-for="(t, i) in settings.tags" :key="t" class="dom-tag">{{ t }}<button type="button" :aria-label="'移除标签 ' + t" :disabled="setDisabled" @click="removeSetTag(i)"><Icon name="x" size="xs" /></button></span>
                    <input id="dom-set-tag" v-model="settings.tagInput" :disabled="setDisabled" :maxlength="50" autocomplete="off" placeholder="+ 添加标签" @keydown="onSetTagKey" @blur="blurSetTag" @input="settings.tagError = ''" />
                  </div>
                  <div class="hint" :class="{ err: showSetErr('tags') }">{{ settings.tagError || (showSetErr('tags') && settingsErrors.tags) || '用于整理与检索；最多 ' + tagsMax + ' 个。按 Enter 或逗号添加；保存时整组替换。' }}</div>
                </div>
              </div>
              <div class="dom-locknote"><Icon name="lock" size="xs" /><span>域名与类型创建后锁定，避免迁移期间误改授权区域。需要更换域名时，请使用「克隆域名」建立新域名。</span></div>
            </div>
          </div>

          <div class="panel">
            <div class="ph"><span class="dom-secnum">02</span>缓存与 SOA 计时<span class="sub">修改后会影响区域文件的下一次渲染</span><span class="sp"></span><span v-if="timerChangeCount" class="dom-phnote changed"><i></i>{{ timerChangeCount }} 项已修改</span></div>
            <div class="pb dom-setbody">
              <div class="dom-formgrid four">
                <div v-for="tf in timerFields" :key="tf.key" class="dom-field">
                  <label :for="'dom-set-' + tf.key">{{ tf.label }} <span v-if="changed(tf.key)" class="dom-changed">已修改</span></label>
                  <div class="dom-select" :class="{ err: showSetErr(tf.key), changed: changed(tf.key) }">
                    <select :id="'dom-set-' + tf.key" v-model.number="settings[tf.key]" :disabled="setDisabled" @change="settings.touched[tf.key] = true"><option v-for="o in setTimerOpts[tf.key]" :key="o.value" :value="o.value">{{ o.label }}</option></select>
                    <Icon name="chev" size="xs" />
                  </div>
                  <div v-if="changed(tf.key)" class="hint dom-orighint">原值：{{ timerLabel(tf.key, origSettings ? origSettings[tf.key] : 0) }}</div>
                  <div v-else-if="tf.key === 'ttl_sec'" class="hint">0 等价 86400s；Default 记录跟随此值。</div>
                  <div v-else-if="tf.key === 'refresh_sec'" class="hint">从服务器刷新 SOA 的间隔。</div>
                  <div v-else-if="tf.key === 'retry_sec'" class="hint">刷新失败后的重试间隔。</div>
                  <div v-else class="hint">从服务器判定主域失效的时间。</div>
                </div>
              </div>
              <div class="dom-note b"><Icon name="info" size="xs" /><span>显式 TTL 的已有记录不变；<b>Default（0）记录</b>会跟随新的域名默认 TTL，之后新建的默认记录也跟随。非合法档位 API 会向上取整到最近的合法档位。</span></div>
            </div>
          </div>

          <div v-if="isMaster" class="panel">
            <div class="ph"><span class="dom-secnum">03</span>区域传送（AXFR）<span class="sub">仅当自有从服务器需要拉取区域文件时配置</span><span class="sp"></span><span class="dom-phnote">主域可配置</span></div>
            <div class="pb dom-setbody">
              <div class="dom-field">
                <label for="dom-set-axfr">AXFR 白名单 IP</label>
                <div class="dom-iptags" :class="{ err: showSetErr('axfr_ips') }">
                  <span v-for="(ip, i) in settings.axfr_ips" :key="ip" class="dom-iptag mono">{{ ip }}<button type="button" :aria-label="'移除 ' + ip" :disabled="setDisabled" @click="removeSetIp('axfr', i)"><Icon name="x" size="xs" /></button></span>
                  <input id="dom-set-axfr" v-model="settings.axfrInput" :disabled="setDisabled" autocomplete="off" spellcheck="false" placeholder="例如 203.0.113.10" @keydown="onSetIpKey($event, 'axfr')" @blur="blurSetIps('axfr')" @input="settings.ipError = ''" />
                  <button type="button" class="btn sm" :disabled="setDisabled" @click="addSetIps('axfr')"><Icon name="plus" size="xs" />添加 IP</button>
                </div>
                <div v-if="showSetErr('axfr_ips')" class="hint err"><Icon name="alert" size="xs" />{{ settingsErrors.axfr_ips }}</div>
                <div v-else class="hint">未配置时显示为空；空白最安全。仅这些 IP 可拉取完整区域文件，总长不超过 1000 字符。</div>
              </div>
              <div class="dom-wb-warn"><Icon name="alert" size="xs" /><span>AXFR 允许列表会授权这些 IP 拉取整个区域文件；除非你在运行自有从服务器，否则请保持为空。</span></div>
            </div>
          </div>
        </div>

        <div class="dom-side">
          <div class="panel dom-changepanel">
            <div class="ph"><Icon name="edit" size="s" />本次变更<span class="sp"></span><span v-if="changeCount" class="dom-changebadge">{{ changeCount }} 项未保存</span><span v-else class="dom-nosave">没有未保存的更改</span></div>
            <div class="pb">
              <div class="dom-changeprev"><b class="mono">{{ d.domain }}</b><span class="dom-type" :class="d.type">{{ d.type === 'master' ? '主域' : '从域' }}</span></div>
              <div class="dom-changetags"><span class="chip" :class="settings.status === 'active' ? 'g' : 'o'"><i></i>{{ settings.status === 'active' ? '活跃' : '已停用' }}</span><span v-for="t in settings.tags" :key="t" class="chip">{{ t }}</span><span v-if="!settings.tags.length" class="dim">无标签</span></div>
              <div class="dom-change-kv"><span class="k">账号 / 域名 / 类型</span><span class="v">不变</span></div>
              <div v-if="!changeCount" class="dom-nochange"><Icon name="info" size="xs" /><span>还没有未保存的更改。修改任意字段后，这里会列出前后对比；保存时只提交变更字段。</span></div>
              <div v-else class="dom-diff">
                <div class="dom-diffh">变更字段<span>{{ changeCount }} 项</span></div>
                <div v-for="c in changes" :key="c.key" class="dom-diffitem">
                  <div class="dom-difftop"><b>{{ c.label }}</b><span class="dom-changed">已修改</span></div>
                  <div class="dom-diffvals"><span class="old">{{ c.old }}</span><Icon name="arrowr" size="xs" /><span class="new">{{ c.new }}</span></div>
                  <p v-if="c.note">{{ c.note }}</p>
                </div>
                <div class="dom-diffsave"><b>保存后会发生什么</b><ul><li>只提交修改的字段；未修改的字段保持不变。</li><li v-if="ttlChanged">Default TTL 变更会影响 Default（0）记录与之后新建的默认记录；显式 TTL 的已有记录不变。</li><li>保存失败时会保留当前草稿，不会切换页面或丢失修改。</li></ul></div>
              </div>
              <div v-if="unchangedLabels.length" class="dom-unchanged"><b>未变更项</b><span>{{ unchangedLabels.join('、') }}</span></div>
            </div>
          </div>
          <div class="panel dom-warncard">
            <div class="ph"><Icon name="alert" size="s" />停用域名</div>
            <div class="pb">
              <p>关闭状态后，Linode DNS 将不再渲染该域名；记录仍保留，可以重新启用。此操作不会更改注册商的 NS。</p>
              <div class="dom-warnrow"><span class="dom-statusdot" :class="{ off: settings.status === 'disabled' }"></span>{{ settings.status === 'active' ? '当前：活跃 · 保存停用后需再次确认' : '当前草稿：已停用 · 保存后立即停止渲染' }}</div>
            </div>
          </div>
          <div class="dom-dangerrow">
            <button type="button" class="dom-dangerlink" :disabled="!canWriteDom" :title="deleteTitle" @click="openDeleteDomain"><Icon name="trash" size="xs" />删除域名</button>
            <span class="dim dom-dangerhint">连同全部记录一起移除</span>
          </div>
        </div>
      </div>
    </template>

    <!-- ============================ zone file tab ============================ -->
    <template v-else>
      <div class="kgrid">
        <div>
          <div class="panel">
            <div class="ph dom-zoneph">
              <Icon name="terminal" size="s" /><span class="mono dom-zonename">{{ zoneFileName }}</span><span class="dom-readonlytag">READ ONLY</span>
              <span class="sp"></span>
              <button type="button" class="btn sm" :disabled="!zone.loaded || zone.loading || !zoneLines.length" @click="copyZone"><Icon name="copy" size="xs" />复制全部</button>
              <button type="button" class="btn sm" :disabled="!zone.loaded || zone.loading || !zoneLines.length" @click="downloadZone"><Icon name="download" size="xs" />下载 .zone</button>
            </div>
            <div class="pb dom-zonebody">
              <div v-if="zone.loading" class="dom-zoneskel" aria-busy="true"><div v-for="i in 10" :key="i" class="skel" :style="{ width: (94 - (i % 4) * 11) + '%' }"></div></div>
              <div v-else-if="zone.error" class="dom-zoneerr">
                <div class="alert r" role="alert"><Icon name="alert" size="s" /><span>{{ zone.error }}</span></div>
                <button type="button" class="btn" @click="reloadZone"><Icon name="refresh" size="xs" />重试加载区域文件</button>
              </div>
              <div v-else-if="!zoneLines.length" class="dom-recempty">
                <div class="ei"><Icon name="file" size="l" /></div>
                <h3>区域文件为空</h3>
                <div>Linode DNS Manager 尚未返回可显示的区域文件快照；稍后重试。</div>
                <button type="button" class="btn" @click="reloadZone"><Icon name="refresh" size="xs" />重新加载</button>
              </div>
              <template v-else>
                <div class="dom-zoneblock" role="region" aria-label="区域文件只读内容">
                  <div v-for="(tokens, i) in zoneTokens" :key="i" class="dom-zline"><span class="dom-zno">{{ String(i + 1).padStart(2, '0') }}</span><code class="dom-zcode"><template v-for="(tk, j) in tokens" :key="j"><span :class="'dom-z-' + tk.c">{{ tk.t }}</span></template><span v-if="!tokens.length">&nbsp;</span></code></div>
                </div>
                <div class="dom-zonefoot"><Icon name="info" size="xs" /><span>上一次成功渲染的只读快照 · 行数为 API 返回内容按换行展开；SOA / 记录顺序以服务端返回为准，本页不提供编辑。</span><span class="sp"></span><span>包含 {{ nsList.length }} 条 NS 与 {{ d.records.length }} 条业务记录</span></div>
              </template>
            </div>
          </div>
        </div>
        <div class="dom-side">
          <div class="panel">
            <div class="ph"><Icon name="info" size="s" />关于区域文件</div>
            <div class="pb dom-zinfo">
              <p>这里展示的是 Linode DNS Manager <b>最近一次成功渲染</b>的 zone file，适合排查解析问题、迁移前比对与留档。</p>
              <p>修改记录或域名设置后，区域文件会在下一次渲染完成时更新，可能存在短暂延迟；请以重新打开后的内容为准。</p>
            </div>
          </div>
          <div class="panel">
            <div class="ph"><Icon name="refresh" size="s" />推荐变更流程</div>
            <div class="pb">
              <div class="dom-zsteps">
                <div class="dom-zstep"><span>1</span><div><b>修改配置</b><p>在「解析记录」中添加 / 修改记录，或在「域名设置」中调整 SOA 参数。</p></div></div>
                <div class="dom-zstep"><span>2</span><div><b>保存并等待渲染</b><p>保存后等待 DNS Manager 重新渲染区域文件。</p></div></div>
                <div class="dom-zstep"><span>3</span><div><b>再次核对</b><p>回到本页重新打开区域文件，核对顺序、TTL 与目标值。</p></div></div>
              </div>
            </div>
          </div>
          <div class="panel">
            <div class="ph"><Icon name="shield" size="s" />分享前注意</div>
            <div class="pb dom-zinfo">
              <p>区域文件会暴露所有公网记录、SOA 邮箱和部分内部命名。不要分享给不受信任的人；本页不会显示域名 Token 或账户凭据。</p>
            </div>
          </div>
        </div>
      </div>
    </template>
  </template>
</template>

<!-- ==================================== record editor modal ==================================== -->
<Modal :show="ed.open" :title="ed.mode === 'edit' ? '编辑解析记录' : '添加解析记录'" :icon="ed.mode === 'edit' ? 'edit' : 'plus'" :width="800" :sub="editorSub" @close="requestCloseEditor">
  <div v-if="ed.error" class="alert r dom-ederr" role="alert">
    <Icon name="alert" size="s" />
    <div><div>{{ ed.error }}</div><div v-if="ed.errorStatus === 403" class="dom-errhint">{{ ed.mode === 'edit' ? '编辑记录需要 IAM 角色 domain_admin。' : '添加记录需要 IAM 角色 account_domain_creator。' }}Token 具备 domains:read_write 并不足够。</div></div>
  </div>
  <div class="dom-rtypegrid" role="radiogroup" aria-label="记录类型">
    <button v-for="t in recordTypes" :key="t.type" type="button" class="dom-rtypecard" :class="{ on: ed.form.type === t.type, locked: ed.mode === 'edit' }" role="radio" :aria-checked="ed.form.type === t.type ? 'true' : 'false'" :disabled="ed.mode === 'edit' || ed.submitting" @click="pickRecordType(t.type)"><b>{{ t.type }}</b><span>{{ t.short }}</span></button>
  </div>
  <div v-if="ed.mode === 'edit'" class="dom-typelock"><Icon name="lock" size="xs" /><span>记录类型创建后不可修改；如需更换类型，请删除后重新添加。</span></div>
  <div class="dom-rtypehint">
    <span class="dom-rt" :class="'dom-rt-' + ed.form.type.toLowerCase()">{{ ed.form.type }}</span>
    <span>{{ edTypeMeta.desc }}</span>
    <span class="sp"></span>
    <span class="dom-rfields">本类型字段：{{ edTypeMeta.fields }}</span>
  </div>
  <div class="dom-formgrid two">
    <div v-if="ed.form.type !== 'SRV'" class="dom-field">
      <label for="dom-rec-host">主机记录 <span class="dom-opt">{{ ed.form.type === 'CNAME' ? '必填' : '可选，留空 = 根 @' }}</span></label>
      <div class="input" :class="{ err: !!ed.errors.host }">
        <input id="dom-rec-host" v-model="ed.form.host" :disabled="ed.submitting" maxlength="253" autocomplete="off" spellcheck="false" :placeholder="ed.form.type === 'CNAME' ? '例如 www（必填）' : '例如 www（留空 = 根 @）'" @input="clearEdError('host')" @blur="normalizeEdHost" />
      </div>
      <div v-if="ed.errors.host" class="hint err"><Icon name="alert" size="xs" />{{ ed.errors.host }}</div>
      <div v-else class="hint dom-hosthint">FQDN 预览：<b class="mono dom-inlineprev">{{ edFqdn }}</b> · 留空表示根域名（列表显示为 @）；输入 @ 会自动规范化为空字符串。</div>
    </div>
    <div v-else class="dom-field">
      <label for="dom-rec-service">服务名 <em>*</em></label>
      <div class="input" :class="{ err: !!ed.errors.service }"><span class="dom-prefix">_</span><input id="dom-rec-service" v-model="ed.form.service" :disabled="ed.submitting" maxlength="30" autocomplete="off" spellcheck="false" placeholder="sip" @input="clearEdError('service')" /></div>
      <div v-if="ed.errors.service" class="hint err"><Icon name="alert" size="xs" />{{ ed.errors.service }}</div>
      <div v-else class="hint">SRV 记录不使用主机记录字段，由 service + protocol 组成（无需输入下划线）。</div>
    </div>
    <div class="dom-field">
      <label for="dom-rec-target">{{ targetLabel }} <em>*</em></label>
      <div class="input dom-targetinput" :class="{ err: !!ed.errors.target }">
        <input id="dom-rec-target" v-model="ed.form.target" :disabled="ed.submitting" autocomplete="off" spellcheck="false" :placeholder="targetPlaceholder" @input="clearEdError('target')" />
        <button v-if="ed.form.type === 'A'" type="button" class="btn sm dom-ripfill" :disabled="ed.submitting" @click="openRipPicker"><Icon name="globe" size="xs" />从 Reserved IP 填入</button>
      </div>
      <div v-if="ed.errors.target" class="hint err"><Icon name="alert" size="xs" />{{ ed.errors.target }}</div>
      <div v-else class="hint">{{ targetHint }}</div>
    </div>
  </div>
  <div v-if="ed.form.type === 'SRV'" class="dom-formgrid four">
    <div class="dom-field">
      <label for="dom-rec-protocol">协议 <em>*</em></label>
      <div class="input" :class="{ err: !!ed.errors.protocol }"><span class="dom-prefix">_</span><input id="dom-rec-protocol" v-model="ed.form.protocol" :disabled="ed.submitting" maxlength="20" autocomplete="off" spellcheck="false" placeholder="tcp" @input="clearEdError('protocol')" /></div>
      <div v-if="ed.errors.protocol" class="hint err">{{ ed.errors.protocol }}</div>
      <div v-else class="hint">一般填 tcp 或 udp。</div>
    </div>
    <div class="dom-field">
      <label for="dom-rec-priority">优先级 <em>*</em></label>
      <div class="input" :class="{ err: !!ed.errors.priority }"><input id="dom-rec-priority" v-model="ed.form.priority" :disabled="ed.submitting" inputmode="numeric" autocomplete="off" placeholder="10" @input="clearEdError('priority')" /></div>
      <div v-if="ed.errors.priority" class="hint err">{{ ed.errors.priority }}</div>
      <div v-else class="hint">0–65535；越小越优先。</div>
    </div>
    <div class="dom-field">
      <label for="dom-rec-weight">权重 <em>*</em></label>
      <div class="input" :class="{ err: !!ed.errors.weight }"><input id="dom-rec-weight" v-model="ed.form.weight" :disabled="ed.submitting" inputmode="numeric" autocomplete="off" placeholder="5" @input="clearEdError('weight')" /></div>
      <div v-if="ed.errors.weight" class="hint err">{{ ed.errors.weight }}</div>
      <div v-else class="hint">0–65535。</div>
    </div>
    <div class="dom-field">
      <label for="dom-rec-port">端口 <em>*</em></label>
      <div class="input" :class="{ err: !!ed.errors.port }"><input id="dom-rec-port" v-model="ed.form.port" :disabled="ed.submitting" inputmode="numeric" autocomplete="off" placeholder="5060" @input="clearEdError('port')" /></div>
      <div v-if="ed.errors.port" class="hint err">{{ ed.errors.port }}</div>
      <div v-else class="hint">1–65535。</div>
    </div>
  </div>
  <div v-else-if="ed.form.type === 'MX'" class="dom-formgrid two">
    <div class="dom-field">
      <label for="dom-rec-priority-mx">优先级 <span class="dom-opt">可选，留空 = 0</span></label>
      <div class="input" :class="{ err: !!ed.errors.priority }"><input id="dom-rec-priority" v-model="ed.form.priority" :disabled="ed.submitting" inputmode="numeric" autocomplete="off" placeholder="0" @input="clearEdError('priority')" /></div>
      <div v-if="ed.errors.priority" class="hint err"><Icon name="alert" size="xs" />{{ ed.errors.priority }}</div>
      <div v-else class="hint">数值越小优先级越高；留空按 0 提交。</div>
    </div>
    <div class="dom-field dom-field-note"><div class="dom-inlinehint"><Icon name="info" size="xs" /><span>MX 记录指向接收该域名邮件的服务器；根域名（主机记录留空）即 @ 的 MX。Null MX 等边缘情况请以 API 校验为准。</span></div></div>
  </div>
  <div v-else-if="ed.form.type === 'CAA'" class="dom-formgrid two">
    <div class="dom-field">
      <label for="dom-rec-tag">CAA tag <em>*</em></label>
      <div class="dom-select" :class="{ err: !!ed.errors.tag }"><select id="dom-rec-tag" v-model="ed.form.tag" :disabled="ed.submitting"><option v-for="t in caaTags" :key="t" :value="t">{{ t }} · {{ t === 'issue' ? '允许签发' : t === 'issuewild' ? '允许通配符签发' : '违规上报地址' }}</option></select><Icon name="chev" size="xs" /></div>
      <div v-if="ed.errors.tag" class="hint err"><Icon name="alert" size="xs" />{{ ed.errors.tag }}</div>
      <div v-else class="hint">issue / issuewild 的值需包含证书签发方域名；iodef 填 mailto: 或 http(s) URL。</div>
    </div>
    <div class="dom-field dom-field-note"><div class="dom-inlinehint"><Icon name="info" size="xs" /><span>CAA 用于限制哪些证书颁发机构可为该域名（及其子域）签发证书。修改前请确认现有证书续期不受影响。</span></div></div>
  </div>
  <div class="dom-formgrid two">
    <div class="dom-field">
      <label for="dom-rec-ttl">TTL</label>
      <div class="dom-select" :class="{ err: !!ed.errors.ttl }"><select id="dom-rec-ttl" v-model.number="ed.form.ttl" :disabled="ed.submitting"><option v-for="o in edTtlOptions" :key="o.value" :value="o.value">{{ o.label }}</option></select><Icon name="chev" size="xs" /></div>
      <div v-if="ed.errors.ttl" class="hint err">{{ ed.errors.ttl }}</div>
      <div v-else class="hint">选「跟随域名默认」时，该记录随域名默认 TTL 变化；也可选 5 分钟 – 28 天显式覆盖。显式 TTL 不随域名默认变化。</div>
    </div>
    <div class="dom-field dom-field-note">
      <div class="dom-inlinehint"><Icon name="info" size="xs" /><span>当前域名已有 {{ d ? d.records.length : 0 }} 条业务记录；每个域名最多 12,000 条有效记录。切换记录类型时，无关字段会被清空且不会提交。</span></div>
      <div class="dom-inlinehint"><Icon name="info" size="xs" /><span>保存只写入这一条记录，不会替换其他记录。Default（0）记录跟随域名默认 TTL；把显式 TTL 改回 Default 时会提交 ttl_sec: 0。</span></div>
    </div>
  </div>
  <div class="dom-preview">
    <span class="dom-previewlabel">预览</span>
    <span class="mono dom-previewhost">{{ edFqdn }}</span>
    <span class="dom-rt" :class="'dom-rt-' + ed.form.type.toLowerCase()">{{ ed.form.type }}</span>
    <span class="dom-previewarrow">→</span>
    <span class="mono dom-previewtarget">{{ previewTarget }}</span>
    <span class="sp"></span>
    <span v-if="previewReserved" class="dom-ripbadge"><Icon name="globe" size="xs" />目标匹配 · Reserved IP</span>
    <span v-else-if="ed.form.type === 'MX' && ed.form.priority !== ''" class="chip">优先级 {{ ed.form.priority }}</span>
    <span v-else-if="ed.form.type === 'SRV' && ed.form.priority !== ''" class="chip">优先级 {{ ed.form.priority || '—' }} · 权重 {{ ed.form.weight || 0 }} · 端口 {{ ed.form.port || '—' }}</span>
    <span v-else class="dim dom-previewnote">仅预览，保存后提交</span>
  </div>
  <template #footer-left><span class="dim dom-edfootnote">单条写入，不修改其他记录；切换类型时，无关字段会被清空且不会提交。</span></template>
  <template #footer>
    <button type="button" class="btn" :disabled="ed.submitting" @click="requestCloseEditor">取消</button>
    <button v-if="ed.mode === 'create'" type="button" class="btn" :disabled="ed.submitting" @click="saveRecord(true)"><span v-if="ed.submitting && ed.subAction === 'addmore'" class="spin-ring"></span><Icon v-else name="plus" size="s" />保存并再添加</button>
    <button type="button" class="btn p" :disabled="ed.submitting" @click="saveRecord(false)"><span v-if="ed.submitting && ed.subAction === 'save'" class="spin-ring"></span><Icon v-else name="check" size="s" />{{ ed.mode === 'edit' ? '保存修改' : '添加记录' }}</button>
  </template>
</Modal>

<!-- ==================================== Reserved IP picker ==================================== -->
<Modal :show="rip.open" title="从 Reserved IP 填入" icon="globe" :width="600" sub="仅把所选地址填入 A 记录的目标；不会建立绑定或修改 Reserved IP。" @close="closeRipPicker">
  <div class="dom-riphead">
    <span class="dim">目标账号：{{ accountName }}</span>
    <span class="sp"></span>
    <button type="button" class="btn sm" :disabled="rip.loading" @click="loadReservedIps(false)"><span v-if="rip.loading" class="spin-ring"></span><Icon v-else name="refresh" size="xs" />刷新</button>
  </div>
  <div v-if="rip.loading && !rip.loaded" class="dom-ripskel" aria-busy="true"><div v-for="i in 3" :key="i" class="skel" :style="{ width: (86 - i * 10) + '%' }"></div></div>
  <div v-else-if="rip.error" class="dom-ripempty">
    <Icon name="alert" size="l" />
    <b>Reserved IP 列表加载失败</b>
    <span>{{ rip.error }}</span>
    <button type="button" class="btn" @click="loadReservedIps(false)"><Icon name="refresh" size="xs" />重试</button>
  </div>
  <div v-else-if="!ripForAccount.length" class="dom-ripempty">
    <Icon name="globe" size="l" />
    <b>该账号没有 Reserved IP</b>
    <span>请先在 Reserved IP 页面保留公网 IPv4 地址；也可以关闭本窗口后直接手动填写 IPv4。</span>
  </div>
  <div v-else class="dom-riplist">
    <button v-for="ip in ripForAccount" :key="ip.address" type="button" class="dom-ripcard" :class="{ on: ed.form.target.trim() === ip.address }" @click="pickRip(ip)">
      <span class="dom-ripradio"></span>
      <span class="dom-ripcopy"><b class="mono">{{ ip.address }}</b><small>{{ regionName(ip.region) }} · {{ ripBound(ip) }}</small></span>
      <span class="dom-riptags"><span v-for="t in (ip.tags || []).slice(0, 3)" :key="t" class="chip">{{ t }}</span></span>
      <span v-if="ip.rdns" class="dom-riprdns mono ell" :title="ip.rdns">{{ ip.rdns }}</span>
    </button>
  </div>
  <div class="note b dom-ripnote"><Icon name="info" size="s" /><span>这里只做地址填入：A 记录仍独立保存到 DNS；Reserved IP 改绑或释放不会修改 DNS，删除 A 记录也不会影响 Reserved IP。</span></div>
  <template #footer><button type="button" class="btn" @click="closeRipPicker">取消</button></template>
</Modal>

<!-- ==================================== delete record confirm ==================================== -->
<Modal :show="delRec.open" title="删除解析记录？" icon="trash" danger :width="540" sub="删除后将立即从当前区域文件移除，无法恢复。" @close="closeDeleteRecord">
  <div v-if="delRec.record" class="dom-delrecbox">
    <div class="dom-delrec-main">
      <span v-if="hostOf(delRec.record) === '@'" class="dom-root">@</span><b v-else class="mono">{{ hostOf(delRec.record) }}</b>
      <span class="dom-rt" :class="'dom-rt-' + delRec.record.type.toLowerCase()">{{ delRec.record.type }}</span>
      <span class="mono ell dom-delrectarget" :title="delRec.record.target">{{ delRec.record.target }}</span>
    </div>
    <div class="dim dom-delrecsub">属于 {{ d ? d.domain : '' }} · 只删除这一条记录，不影响其他记录、域名或 Reserved IP。</div>
  </div>
  <div v-if="delRec.error" class="alert r" role="alert"><Icon name="alert" size="s" /><div><div>{{ delRec.error }}</div><div v-if="delRec.errorStatus === 403" class="dom-errhint">编辑 / 删除解析记录需要 IAM 角色 <b>domain_admin</b>。</div></div></div>
  <div class="note o"><Icon name="info" size="s" /><span>若该记录被网站、邮件、证书续期校验等服务引用，删除后解析可能中断。建议先到「区域文件」复制一份快照。</span></div>
  <template #footer>
    <button type="button" class="btn" :disabled="delRec.busy" @click="closeDeleteRecord">取消</button>
    <button type="button" class="btn d" :disabled="delRec.busy" @click="confirmDeleteRecord"><span v-if="delRec.busy" class="spin-ring"></span><Icon v-else name="trash" size="s" />删除记录</button>
  </template>
</Modal>

<!-- ==================================== clone modal ==================================== -->
<Modal :show="clone.open" title="克隆域名" icon="copy" :width="580" sub="复制当前域名及全部关联 DNS 记录到新的根域名" @close="closeClone">
  <div v-if="d" class="dom-clonesrc"><span class="dim">源域名</span><b class="mono">{{ d.domain }}</b><span class="chip b">{{ d.records.length }} 条业务记录</span><span class="chip">{{ d.type === 'master' ? '主域' : '从域' }}</span></div>
  <div class="field">
    <label for="dom-clone-domain">新根域名 <em>*</em></label>
    <div class="input" :class="{ err: clone.fieldError }"><input id="dom-clone-domain" v-model="clone.domain" :disabled="clone.busy" maxlength="253" autocomplete="off" spellcheck="false" placeholder="例如 clone.example" @input="clone.fieldError = ''; clone.error = ''" @keydown.enter.prevent="submitClone" /></div>
    <div v-if="clone.fieldError" class="hint err"><Icon name="alert" size="xs" />{{ clone.fieldError }}</div>
    <div v-else class="hint">新域名必须在 Linode 平台全局唯一；格式与唯一性最终由 API 校验。</div>
  </div>
  <div class="note b"><Icon name="info" size="s" /><span>官方说明：克隆会复制域名及全部关联 DNS 记录；原域名与记录保持不变。标签、描述、SOA 等元数据是否随克隆复制，以创建响应回读为准，可在新域名详情中确认。</span></div>
  <div v-if="d && d.status === 'disabled'" class="note o dom-clonewarn" role="note"><Icon name="alert" size="s" /><span>源域名当前已停用：克隆会保留停用状态，新域名创建后需在详情中手动启用，才会重新渲染解析记录。</span></div>
  <div class="note o"><Icon name="info" size="s" /><span>克隆不会更改原域名的 NS 委托；新域名仍需在注册商处配置 NS 指向 Linode 并等待生效。</span></div>
  <div v-if="clone.error" class="alert r dom-cloneerr" role="alert"><Icon name="alert" size="s" /><div><div>{{ clone.error }}</div><div v-if="clone.errorStatus === 403" class="dom-errhint">克隆域名需要 IAM 角色 <b>domain_admin</b>；Token 具备 domains:read_write 并不足够。</div></div></div>
  <template #footer>
    <button type="button" class="btn" :disabled="clone.busy" @click="closeClone">取消</button>
    <button type="button" class="btn p" :disabled="clone.busy" @click="submitClone"><span v-if="clone.busy" class="spin-ring"></span><Icon v-else name="copy" size="s" />{{ clone.busy ? '克隆中…' : '克隆域名' }}</button>
  </template>
</Modal>

<!-- ==================================== disable domain confirm ==================================== -->
<Modal :show="disableConfirm.open" :title="'停用 ' + (d ? d.domain : '') + '？'" icon="alert" danger :width="540" @close="disableConfirm.open = false">
  <template #sub><p>保存后 Linode DNS 将立即停止渲染该域名，公网解析可能随 TTL 与缓存逐步失效。</p></template>
  <div class="dom-disablelist">
    <div class="dom-check"><span class="dom-check-ico warn"><Icon name="alert" size="xs" /></span><div><b>停止渲染</b><p>该域名的 A / AAAA / CNAME / MX 等记录将不再由 Linode nameserver 应答。</p></div></div>
    <div class="dom-check"><span class="dom-check-ico ok"><Icon name="check" size="xs" /></span><div><b>记录保留</b><p>全部解析记录与区域设置保留；可随时重新启用并保存。</p></div></div>
    <div class="dom-check"><span class="dom-check-ico"><Icon name="info" size="xs" /></span><div><b>不改注册商 NS</b><p>NS 委托仍在注册商处；本次操作不会修改注册商设置。</p></div></div>
  </div>
  <template #footer>
    <button type="button" class="btn" :disabled="settings.submitting" @click="disableConfirm.open = false">取消</button>
    <button type="button" class="btn d" :disabled="settings.submitting" @click="doSaveSettings"><span v-if="settings.submitting" class="spin-ring"></span><Icon v-else name="alert" size="s" />停用并保存</button>
  </template>
</Modal>

<!-- ==================================== delete domain (DangerDialog) ==================================== -->
<DangerDialog :show="delDom.open" :title="'删除 ' + (d ? d.domain : '') + '？'" :subject="delSubject" :items="delItems" :confirm-name="d ? d.domain : ''" ok-text="永久删除域名" :busy="delDom.busy" :note="delNote" @close="closeDeleteDomain" @confirm="confirmDeleteDomain" />

<!-- ==================================== discard confirm ==================================== -->
<Modal :show="discard.open" :title="discard.title" icon="alert" danger :width="500" @close="cancelDiscard">
  <template #sub><p>未保存的更改在离开后会丢失，且无法恢复。</p></template>
  <div class="note o"><Icon name="alert" size="s" /><span>{{ discard.message }}</span></div>
  <template #footer>
    <button type="button" class="btn" @click="cancelDiscard">继续编辑</button>
    <button type="button" class="btn d" @click="confirmDiscard">放弃更改</button>
  </template>
</Modal>

<DomainWorkbench :open="wb.open" :mode="wb.mode" @close="closeWorkbench" @created="onWorkbenchCreated" />`,
  setup(props) {
    // ----- list -----
    const typeFilter = ref('all');
    const groupsMode = [{ value: 'account', label: '按账号' }];
    const nsHosts = NS_HOSTS;
    const nsGuideUrl = NS_GUIDE_URL;
    const tagsMax = FW_TAGS_MAX;
    const recordTypes = RECORD_TYPES.map(t => ({ type: t, ...TYPE_META[t] }));
    const caaTags = CAA_TAGS;
    const timerFields = TIMER_FIELDS;

    const res = store.res.domains;
    const items = computed(() => res.items);
    const matchesFilter = d => {
      const f = typeFilter.value;
      if (f === 'all') return true;
      if (f === 'disabled') return d.status === 'disabled';
      return d.type === f;
    };
    const list = useResourceList({
      name: 'domains',
      filter: d => matchesFilter(d),
      search: d => [d.domain, d.accountName, d.soa_email, d.description, ...(d.tags || []), ...(d.master_ips || []), d.type === 'master' ? 'master 主域' : 'slave 从域', d.status === 'disabled' ? 'disabled 已停用' : 'active 活跃'],
      active: () => props.active,
    });
    const modes = groupsMode;

    const accountEmail = id => store.accounts.find(a => a.id === id)?.email || '';
    const groupWritable = id => canWrite(id, 'domains');
    const sumKnownRecords = arr => arr.reduce((n, x) => n + (Number.isFinite(Number(x.recordCount)) ? Number(x.recordCount) : 0), 0);
    const groupRecordText = arr => {
      const known = arr.filter(x => x.recordCount != null).length;
      if (!known) return arr.length ? '记录计数不可用' : '0 条业务记录';
      return sumKnownRecords(arr) + ' 条业务记录' + (known < arr.length ? '（' + (arr.length - known) + ' 个失败）' : '');
    };

    const masterCount = computed(() => items.value.filter(d => d.type === 'master').length);
    const slaveCount = computed(() => items.value.filter(d => d.type === 'slave').length);
    const activeCount = computed(() => items.value.filter(d => d.status === 'active').length);
    const disabledCount = computed(() => items.value.filter(d => d.status !== 'active').length);
    const accountCount = computed(() => new Set(items.value.map(d => d.accountId)).size);
    const recordFailed = computed(() => items.value.filter(d => d.recordCount == null).length);
    const recordKnown = computed(() => items.value.filter(d => d.recordCount != null));
    const recordTotal = computed(() => sumKnownRecords(recordKnown.value));
    const recordTotalValue = computed(() => {
      if (!res.loaded) return '—';
      if (items.value.length && !recordKnown.value.length) return '—';
      return recordTotal.value;
    });
    const masterRecords = computed(() => sumKnownRecords(recordKnown.value.filter(d => d.type === 'master')));
    const slaveRecords = computed(() => sumKnownRecords(recordKnown.value.filter(d => d.type === 'slave')));
    const typeParts = computed(() => [
      { label: '主域', value: masterCount.value, color: '#1c946b' },
      { label: '从域', value: slaveCount.value, color: '#6c95af' },
    ]);
    const statusParts = computed(() => [
      { label: '活跃', value: activeCount.value, color: '#1c946b' },
      { label: '已停用', value: disabledCount.value, color: '#9eb2a7' },
    ]);
    const recordParts = computed(() => [
      { label: '主域记录', value: masterRecords.value, color: '#6c95af' },
      { label: '从域记录', value: slaveRecords.value, color: '#c48d74' },
    ]);
    const domainKpiSmall = computed(() => (res.loaded ? accountCount.value + ' 个账号 · 主域 ' + masterCount.value + ' / 从域 ' + slaveCount.value : ''));
    const activeKpiSmall = computed(() => {
      if (!res.loaded) return '';
      return disabledCount.value ? disabledCount.value + ' 个已停用 · 由 DNS Manager 渲染' : '全部由 DNS Manager 渲染';
    });
    const recordKpiSmall = computed(() => {
      if (!res.loaded) return '';
      const bits = ['不含系统 NS / SOA', '随列表懒加载'];
      if (recordFailed.value) bits.push(recordFailed.value + ' 个计数失败');
      return bits.join(' · ');
    });
    const filterDefs = computed(() => [
      { value: 'all', label: '全部', count: items.value.length },
      { value: 'master', label: '主域', count: masterCount.value },
      { value: 'slave', label: '从域', count: slaveCount.value },
      { value: 'disabled', label: '已停用', count: disabledCount.value },
    ]);
    const hasAccountErrors = computed(() => (res.accounts || []).some(a => a.error));
    const showList = computed(() => !res.loaded || hasAccountErrors.value || list.filtered.value.length > 0);
    const emptyIsFiltered = computed(() => !!list.keyword.value.trim() || typeFilter.value !== 'all');
    function clearFilters() {
      store.search.domains = '';
      typeFilter.value = 'all';
    }

    // ----- create / import workbench -----
    const canCreate = computed(() => store.accounts.some(a => canWrite(a.id, 'domains')));
    const createTitle = computed(() => (canCreate.value ? '' : '没有具备域名读写权限（domains:read_write）的账号，暂时无法新增域名'));
    const importTitle = computed(() => (canCreate.value ? '' : '没有具备域名读写权限（domains:read_write）的账号，暂时无法导入区域'));
    const wb = reactive({ open: false, mode: 'master' });
    function openWorkbench(mode) {
      if (!canCreate.value) return;
      wb.mode = mode === 'import' || mode === 'slave' ? mode : 'master';
      wb.open = true;
    }
    function closeWorkbench() { wb.open = false; }
    async function onWorkbenchCreated(payload) {
      const mode = payload?.mode || wb.mode;
      const accountId = payload?.accountId || '';
      const made = payload?.raw || {};
      const label = made.domain || payload?.domain || '';
      wb.open = false;
      toast.push({
        type: 'success',
        title: mode === 'import' ? '区域已导入' : mode === 'slave' ? '从域已创建' : '域名已创建',
        desc: label + (mode === 'import' ? ' · 已由 Linode DNS Manager 接管' : mode === 'slave' ? ' · 已创建从域，记录将由主服务器同步' : ' · 已创建，请添加解析记录'),
      });
      await loadResource('domains', { quiet: true });
      const acc = made.accountId || accountId;
      let item = made.id != null ? findItem('domains', acc, made.id) : null;
      if (!item) item = store.res.domains.items.find(x => x.accountId === acc && x.domain === label);
      if (!item && made.id != null) item = { accountId: acc, id: made.id, label, domain: label };
      if (item) openDomain(item, 'records');
    }

    // ----- detail base -----
    const sel = computed(() => store.details.domains);
    const detailKey = computed(() => (sel.value ? String(sel.value.accountId) + ':' + String(sel.value.id) : ''));
    const keyOf = x => (x ? String(x.accountId) + ':' + String(x.id) : '');
    const fetched = ref(null);
    const loading = ref(false);
    const loadError = ref('');
    const loadErrorStatus = ref(0);
    const d = computed(() => (fetched.value && detailKey.value && keyOf(fetched.value) === detailKey.value ? fetched.value : null));
    const tab = ref('records');
    let pendingTab = null;
    let lastKey = '';
    let leaveBypass = false;
    let detailReq = 0;

    const accountName = computed(() => (d.value ? (d.value.accountName || store.accounts.find(a => a.id === d.value.accountId)?.name || '') : ''));
    const canWriteDom = computed(() => (d.value ? canWrite(d.value.accountId, 'domains') : false));
    const isMaster = computed(() => d.value?.type === 'master');
    const isSlave = computed(() => d.value?.type === 'slave');
    const defaultTtlShort = computed(() => ttlUnit(Number(d.value?.ttl_sec) || 86400));
    const nsList = computed(() => {
      const arr = Array.isArray(d.value?.nsRecords) ? d.value.nsRecords : [];
      const names = arr.map(r => (typeof r === 'string' ? r : (r?.target || r?.name || ''))).map(trim).filter(Boolean);
      return names.length ? names : NS_HOSTS;
    });
    const addBlocked = computed(() => !!d.value && Number(d.value.records?.length || 0) >= 12000);
    const addRecordTitle = computed(() => {
      if (!canWriteDom.value) return '该账号的 Token 只有域名只读权限（domains:read_only）';
      if (addBlocked.value) return '业务记录已达 12,000 条上限';
      return '添加解析记录';
    });
    const cloneTitle = computed(() => (canWriteDom.value ? '克隆当前域名及全部记录到新的根域名' : '该账号的 Token 只有域名只读权限（domains:read_only）'));
    const deleteTitle = computed(() => (canWriteDom.value ? '删除该域名及全部解析记录' : '该账号的 Token 只有域名只读权限（domains:read_only）'));
    function openDomain(item, targetTab) {
      if (!item) return;
      pendingTab = targetTab || 'records';
      openDetail('domains', { accountId: item.accountId, id: item.id, label: item.domain || item.label || '#' + item.id });
    }
    async function copyNs() {
      if (!nsList.value.length) return;
      await copyText(nsList.value.join('\n'));
    }

    // ----- zone file -----
    const zone = reactive({ key: '', loading: false, error: '', lines: [], loaded: false });
    let zoneReq = 0;
    const zoneLines = computed(() => zone.lines.flatMap(l => String(l ?? '').replace(/\r\n?/g, '\n').split('\n')));
    const zoneText = computed(() => zone.lines.join('\n'));
    const zoneTokens = computed(() => zoneLines.value.map(line => tokenizeZoneLine(line)));
    const zoneFileName = computed(() => (d.value?.domain || 'domain') + '.zone');
    async function ensureZone(force = false) {
      const key = detailKey.value;
      const s = store.details.domains;
      if (!key || !s) return;
      if (!force && zone.loaded && zone.key === key) return;
      if (!force && zone.loading && zone.key === key) return;
      const req = ++zoneReq;
      zone.key = key;
      zone.loading = true;
      zone.error = '';
      try {
        const r = await api('/domains/' + ec(s.accountId) + '/' + ec(s.id) + '/zone-file');
        if (req !== zoneReq || detailKey.value !== key) return;
        zone.lines = Array.isArray(r?.zone_file) ? r.zone_file.map(x => (typeof x === 'string' ? x : String(x ?? ''))) : [];
        zone.loaded = true;
        zone.error = '';
      } catch (e) {
        if (req !== zoneReq || detailKey.value !== key) return;
        zone.error = e?.message || '区域文件加载失败';
        zone.loaded = false;
      } finally {
        if (req === zoneReq) zone.loading = false;
      }
    }
    function reloadZone() { zone.loaded = false; zone.error = ''; ensureZone(true); }
    async function copyZone() {
      if (!zoneText.value) return;
      await copyText(zoneText.value);
    }
    function downloadZone() {
      if (!zone.lines.length) return;
      try {
        const blob = new Blob([zoneText.value], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = zoneFileName.value;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        toast.push({ type: 'success', title: '区域文件已下载', desc: zoneFileName.value + ' · ' + zoneLines.value.length + ' 行' });
      } catch {
        toast.push({ type: 'error', title: '下载失败', desc: '浏览器无法创建下载，请使用「复制全部」' });
      }
    }

    // ----- Reserved IPs (for the A-record picker + client-side match badge) -----
    const rip = reactive({ open: false, loading: false, error: '', items: [], loaded: false });
    const ripForAccount = computed(() => {
      const acc = d.value ? String(d.value.accountId) : '';
      return rip.items.filter(x => String(x.accountId) === acc);
    });
    const reservedSet = computed(() => new Set(ripForAccount.value.map(x => x.address)));
    const isReservedA = r => r && r.type === 'A' && reservedSet.value.has(r.target);
    const ripBound = ip => {
      const ent = ip?.assigned_entity;
      if (!ent) return '未绑定';
      return ent.label || ('#' + (ent.id ?? ''));
    };
    async function loadReservedIps(silent = false) {
      if (rip.loading) return;
      rip.loading = true;
      if (!silent) rip.error = '';
      try {
        const r = await api('/reserved-ips');
        rip.items = Array.isArray(r?.items) ? r.items : [];
        rip.loaded = true;
        rip.error = '';
      } catch (e) {
        if (!silent) rip.error = e?.message || 'Reserved IP 列表加载失败';
        rip.loaded = false;
      } finally {
        rip.loading = false;
      }
    }
    function openRipPicker() {
      if (ed.submitting || ed.form.type !== 'A') return;
      rip.open = true;
      rip.error = '';
      if (!rip.loaded) loadReservedIps(false);
    }
    function closeRipPicker() { rip.open = false; }
    async function pickRip(ip) {
      ed.form.target = ip.address;
      clearEdError('target');
      rip.open = false;
      await nextTick();
      const el = document.getElementById('dom-rec-target');
      if (el) el.focus();
    }

    // ----- settings tab -----
    const settings = reactive({
      status: 'active', soa_email: '', description: '', tags: [], ttl_sec: 0, refresh_sec: 0, retry_sec: 0, expire_sec: 0,
      axfr_ips: [], master_ips: [], tagInput: '', axfrInput: '', masterInput: '',
      tagError: '', ipError: '', ipKind: '', touched: {}, tried: false, error: '', errorStatus: 0, submitting: false,
    });
    const origSettings = computed(() => {
      const x = fetched.value;
      if (!x) return null;
      return {
        status: x.status === 'disabled' ? 'disabled' : 'active',
        soa_email: x.soa_email || '',
        description: x.description || '',
        tags: Array.isArray(x.tags) ? [...x.tags] : [],
        ttl_sec: Number(x.ttl_sec ?? 0), refresh_sec: Number(x.refresh_sec ?? 0), retry_sec: Number(x.retry_sec ?? 0), expire_sec: Number(x.expire_sec ?? 0),
        axfr_ips: Array.isArray(x.axfr_ips) ? [...x.axfr_ips] : [],
        master_ips: Array.isArray(x.master_ips) ? [...x.master_ips] : [],
      };
    });
    // Kept short for template use where the "original value" is shown inline.
    const fetchedOld = computed(() => origSettings.value || { status: 'active', soa_email: '', description: '', tags: [], ttl_sec: 0, axfr_ips: [], master_ips: [] });
    const arrEq = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
    const changes = computed(() => {
      const x = fetched.value;
      const o = origSettings.value;
      if (!x || !o) return [];
      const out = [];
      const add = (key, label, oldText, newText, note) => out.push({ key, label, old: oldText, new: newText, note: note || '' });
      if (settings.status !== o.status) add('status', '状态', DOMAIN_STATUS_TEXT[o.status] + ' · ' + o.status, DOMAIN_STATUS_TEXT[settings.status] + ' · ' + settings.status, settings.status === 'disabled' ? '停用后 Linode DNS 不再渲染该域名；记录保留，可重新启用；不改变注册商 NS。' : '重新启用后 Linode DNS 会再次渲染该域名。');
      if (x.type === 'master' && norm(settings.soa_email) !== norm(o.soa_email)) add('soa_email', 'SOA 邮箱', o.soa_email || '—', norm(settings.soa_email) || '—', '用于 SOA 记录；修改不会自动创建邮箱。');
      if (norm(settings.description) !== norm(o.description)) add('description', '描述', o.description || '—', norm(settings.description) || '—', '');
      if (!arrEq(settings.tags, o.tags)) add('tags', '标签', o.tags.length ? o.tags.join('、') : '—', settings.tags.length ? settings.tags.join('、') : '—', '整组替换；只影响本域名的标签。');
      for (const tf of TIMER_FIELDS) {
        const ov = Number(o[tf.key] ?? 0), nv = Number(settings[tf.key] ?? 0);
        if (ov !== nv) {
          add(tf.key, tf.label, timerLabel(tf.key, ov), timerLabel(tf.key, nv), tf.key === 'ttl_sec'
            ? 'Default（0）记录与之后新建的默认记录会跟随新的默认 TTL；显式 TTL 的已有记录不变。'
            : '影响区域文件的下一次渲染与 SOA 计时。');
        }
      }
      if (x.type === 'master' && !arrEq(settings.axfr_ips, o.axfr_ips)) add('axfr_ips', 'AXFR 白名单', o.axfr_ips.length ? o.axfr_ips.join('、') : '未配置', settings.axfr_ips.length ? settings.axfr_ips.join('、') : '未配置', '仅这些 IP 可拉取完整区域文件；空白最安全。');
      if (x.type === 'slave' && !arrEq(settings.master_ips, o.master_ips)) add('master_ips', '主服务器 IP', o.master_ips.length ? o.master_ips.join('、') : '—', settings.master_ips.length ? settings.master_ips.join('、') : '—', '从域会在下一次同步时使用新的主服务器。');
      return out;
    });
    const changeCount = computed(() => changes.value.length);
    const timerChangeCount = computed(() => changes.value.filter(c => TIMER_FIELDS.some(t => t.key === c.key)).length);
    const ttlChanged = computed(() => changes.value.some(c => c.key === 'ttl_sec'));
    const changed = key => changes.value.some(c => c.key === key);
    const unchangedLabels = computed(() => {
      const x = fetched.value;
      if (!x) return [];
      const keys = x.type === 'master'
        ? ['soa_email', 'description', 'tags', 'ttl_sec', 'refresh_sec', 'retry_sec', 'expire_sec', 'axfr_ips']
        : ['master_ips', 'description', 'tags', 'ttl_sec', 'refresh_sec', 'retry_sec', 'expire_sec'];
      const keysChanged = new Set(changes.value.map(c => c.key));
      return keys.filter(k => !keysChanged.has(k)).map(k => SETTING_LABELS[k]);
    });
    const settingsErrors = computed(() => {
      const x = fetched.value;
      const e = {};
      if (!x) return e;
      if (x.type === 'master') {
        const em = norm(settings.soa_email);
        if (!em) e.soa_email = '请填写 SOA 邮箱';
        else if (em.length > 254 || !EMAIL_RE.test(em)) e.soa_email = 'SOA 邮箱格式无效（例：hostmaster@example.com）';
      } else if (!settings.master_ips.length) {
        e.master_ips = '请至少保留 1 个主服务器 IP';
      }
      const desc = trim(settings.description);
      if (desc.length > 253) e.description = '描述不能超过 253 个字符';
      const tagRes = normalizeTags(settings.tags);
      if (tagRes.errors.length) e.tags = tagRes.errors[0];
      else if (settings.tagError) e.tags = settings.tagError;
      if (settings.ipError) e[settings.ipKind === 'axfr' ? 'axfr_ips' : 'master_ips'] = settings.ipError;
      if (settings.axfr_ips.join('').length > 1000) e.axfr_ips = 'AXFR 白名单 IP 总长度不能超过 1000 个字符';
      if (settings.master_ips.join('').length > 1000) e.master_ips = '主服务器 IP 总长度不能超过 1000 个字符';
      return e;
    });
    const settingsValid = computed(() => Object.keys(settingsErrors.value).length === 0);
    const setDisabled = computed(() => !canWriteDom.value || settings.submitting);
    const saveTitle = computed(() => {
      if (!canWriteDom.value) return '该账号的 Token 只有域名只读权限（domains:read_only）';
      if (!changeCount.value) return '没有未保存的更改';
      if (!settingsValid.value) return '请先修正标出的问题';
      return '保存更改（仅提交变更字段）';
    });
    const setTimerOpts = computed(() => {
      const out = {};
      for (const tf of TIMER_FIELDS) out[tf.key] = timerOptions(settings[tf.key], tf.key);
      return out;
    });
    const showSetErr = key => {
      if (!settingsErrors.value[key]) return false;
      if (settings.ipError && ((key === 'axfr_ips' && settings.ipKind === 'axfr') || (key === 'master_ips' && settings.ipKind === 'master'))) return true;
      if (key === 'tags' && settings.tagError) return true;
      return !!(settings.tried || settings.touched[key]);
    };
    function initSettings() {
      const x = d.value;
      if (!x) return;
      settings.status = x.status === 'disabled' ? 'disabled' : 'active';
      settings.soa_email = x.soa_email || '';
      settings.description = x.description || '';
      settings.tags = Array.isArray(x.tags) ? [...x.tags] : [];
      settings.ttl_sec = Number(x.ttl_sec ?? 0);
      settings.refresh_sec = Number(x.refresh_sec ?? 0);
      settings.retry_sec = Number(x.retry_sec ?? 0);
      settings.expire_sec = Number(x.expire_sec ?? 0);
      settings.axfr_ips = Array.isArray(x.axfr_ips) ? [...x.axfr_ips] : [];
      settings.master_ips = Array.isArray(x.master_ips) ? [...x.master_ips] : [];
      settings.tagInput = '';
      settings.axfrInput = '';
      settings.masterInput = '';
      settings.tagError = '';
      settings.ipError = '';
      settings.ipKind = '';
      settings.touched = {};
      settings.tried = false;
      settings.error = '';
      settings.errorStatus = 0;
    }
    function toggleStatus() {
      if (setDisabled.value) return;
      settings.status = settings.status === 'active' ? 'disabled' : 'active';
      settings.touched.status = true;
      settings.error = '';
    }
    function commitSetTag() {
      const raw = trim(settings.tagInput);
      if (!raw) { settings.tagInput = ''; settings.tagError = ''; return true; }
      const parts = raw.split(/[,，]/).map(s => s.trim()).filter(Boolean);
      const r = normalizeTags([...settings.tags, ...parts]);
      if (r.errors.length) { settings.tagError = r.errors[0]; settings.touched.tags = true; return false; }
      settings.tags = r.tags;
      settings.tagInput = '';
      settings.tagError = '';
      return true;
    }
    function onSetTagKey(e) {
      if (e.key === 'Enter' || e.key === ',' || e.key === '，') { e.preventDefault(); commitSetTag(); }
    }
    function blurSetTag() {
      if (setDisabled.value) return;
      if (settings.tagInput.trim()) commitSetTag();
    }
    function removeSetTag(i) {
      if (setDisabled.value) return;
      settings.tags.splice(i, 1);
      settings.tagError = '';
    }
    function addSetIps(kind) {
      if (setDisabled.value) return true;
      const inputKey = kind === 'axfr' ? 'axfrInput' : 'masterInput';
      const arrKey = kind === 'axfr' ? 'axfr_ips' : 'master_ips';
      const raw = trim(settings[inputKey]);
      if (!raw) return true;
      const parts = raw.split(/[\s,，;；]+/).map(s => s.trim()).filter(Boolean);
      for (const p of parts) {
        if (!isIpAddress(p)) { settings.ipError = '「' + p + '」不是有效的 IPv4 / IPv6 地址'; settings.ipKind = kind; return false; }
      }
      const next = [...settings[arrKey]];
      for (const p of parts) if (!next.includes(p)) next.push(p);
      if (next.join('').length > 1000) { settings.ipError = (kind === 'axfr' ? 'AXFR 白名单' : '主服务器') + ' IP 总长度不能超过 1000 个字符'; settings.ipKind = kind; return false; }
      settings[arrKey] = next;
      settings[inputKey] = '';
      settings.ipError = '';
      settings.ipKind = '';
      return true;
    }
    function onSetIpKey(e, kind) {
      if (e.key === 'Enter' || e.key === ',' || e.key === '，') { e.preventDefault(); addSetIps(kind); }
    }
    function blurSetIps(kind) {
      if (setDisabled.value) return;
      const inputKey = kind === 'axfr' ? 'axfrInput' : 'masterInput';
      if (settings[inputKey].trim()) addSetIps(kind);
    }
    function removeSetIp(kind, i) {
      if (setDisabled.value) return;
      const arrKey = kind === 'axfr' ? 'axfr_ips' : 'master_ips';
      settings[arrKey].splice(i, 1);
      if (settings.ipKind === kind) { settings.ipError = ''; settings.ipKind = ''; }
    }
    function focusSettingsError() {
      const first = ['soa_email', 'master_ips', 'description', 'tags', 'axfr_ips', 'ttl_sec', 'refresh_sec', 'retry_sec', 'expire_sec'].find(k => settingsErrors.value[k]);
      if (!first) return;
      const id = { soa_email: 'dom-set-soa', master_ips: 'dom-set-master', description: 'dom-set-desc', tags: 'dom-set-tag', axfr_ips: 'dom-set-axfr', ttl_sec: 'dom-set-ttl_sec', refresh_sec: 'dom-set-refresh_sec', retry_sec: 'dom-set-retry_sec', expire_sec: 'dom-set-expire_sec' }[first];
      const el = document.getElementById(id);
      if (el) el.focus();
    }
    function buildSettingsPayload() {
      const payload = {};
      for (const c of changes.value) {
        const k = c.key;
        if (k === 'soa_email' || k === 'description') payload[k] = norm(settings[k]);
        else if (k === 'status') payload.status = settings.status;
        else if (k === 'tags') payload.tags = [...settings.tags];
        else if (k === 'axfr_ips' || k === 'master_ips') payload[k] = [...settings[k]];
        else payload[k] = Number(settings[k]);
      }
      return payload;
    }
    async function saveSettings() {
      if (settings.submitting || !canWriteDom.value) return;
      settings.error = '';
      settings.errorStatus = 0;
      if (settings.tagInput.trim()) commitSetTag();
      if (isMaster.value && settings.axfrInput.trim()) addSetIps('axfr');
      if (isSlave.value && settings.masterInput.trim()) addSetIps('master');
      settings.tried = true;
      if (!settingsValid.value) { await nextTick(); focusSettingsError(); return; }
      if (!changeCount.value) return;
      if (settings.status === 'disabled' && d.value.status !== 'disabled') { disableConfirm.open = true; return; }
      await doSaveSettings();
    }
    async function doSaveSettings() {
      disableConfirm.open = false;
      if (settings.submitting || !canWriteDom.value) return;
      settings.submitting = true;
      settings.error = '';
      settings.errorStatus = 0;
      const payload = buildSettingsPayload();
      const s = store.details.domains;
      if (!s) { settings.submitting = false; return; }
      const key = detailKey.value;
      try {
        const r = await api('/domains/' + ec(s.accountId) + '/' + ec(s.id), { method: 'PUT', body: payload });
        if (detailKey.value !== key) { settings.submitting = false; return; }
        settings.submitting = false;
        settings.tried = false;
        if (r?.domain && fetched.value) {
          fetched.value = { ...fetched.value, ...r.domain, records: fetched.value.records, nsRecords: fetched.value.nsRecords, recordCount: fetched.value.recordCount, nsCount: fetched.value.nsCount };
        }
        initSettings();
        toast.push({ type: 'success', title: '域名设置已保存', desc: '已提交 ' + Object.keys(payload).length + ' 个变更字段' + (payload.status === 'disabled' ? ' · 域名已停用' : '') });
        await loadDetail({ silent: true });
        loadResource('domains', { quiet: true });
      } catch (e) {
        if (detailKey.value !== key) return;
        settings.submitting = false;
        settings.error = e?.message || '保存域名设置失败，请稍后重试';
        settings.errorStatus = e?.status || 0;
      }
    }
    function cancelSettings() {
      if (settings.submitting) return;
      if (!changeCount.value) return;
      askDiscard('当前有 ' + changeCount.value + ' 项未保存的域名设置；放弃后表单会恢复为服务器上的当前值。', () => { initSettings(); });
    }

    // ----- record list: type filter + search + client-side pagination -----
    const recordTypeFilter = ref('all');
    const page = ref(1);
    const PAGE_SIZE = 10;
    const recordKeyword = computed(() => (store.search.domains || '').trim().toLowerCase());
    const recordHaystack = r => [hostOf(r), fqdnOfRecord(r, d.value?.domain || ''), r.type, r.target, r.service, r.protocol, r.tag, r.priority, r.weight, r.port];
    const recordTypeTabs = computed(() => {
      const recs = d.value?.records || [];
      const counts = {};
      for (const r of recs) counts[r.type] = (counts[r.type] || 0) + 1;
      return [{ value: 'all', label: '全部', count: recs.length }, ...RECORD_TYPES.filter(t => counts[t]).map(t => ({ value: t, label: t, count: counts[t] }))];
    });
    const filteredRecords = computed(() => {
      const recs = d.value?.records || [];
      const t = recordTypeFilter.value;
      const k = recordKeyword.value;
      return recs.filter(r => (t === 'all' || r.type === t) && (!k || recordHaystack(r).some(x => String(x ?? '').toLowerCase().includes(k))));
    });
    const pageCount = computed(() => Math.max(1, Math.ceil(filteredRecords.value.length / PAGE_SIZE)));
    const pagedRecords = computed(() => filteredRecords.value.slice((page.value - 1) * PAGE_SIZE, page.value * PAGE_SIZE));
    const pageStart = computed(() => (filteredRecords.value.length ? (page.value - 1) * PAGE_SIZE + 1 : 0));
    const pageEnd = computed(() => Math.min(filteredRecords.value.length, page.value * PAGE_SIZE));
    const latestUpdate = computed(() => {
      const recs = d.value?.records || [];
      let max = null;
      for (const r of recs) {
        const dt = r.updated ? toDate(r.updated) : null;
        if (dt && (!max || dt > max)) max = dt;
      }
      return max ? shortTime(max.toISOString()) : '—';
    });
    function clearRecordFilters() {
      recordTypeFilter.value = 'all';
      store.search.domains = '';
      page.value = 1;
    }
    function prevPage() { if (page.value > 1) page.value -= 1; }
    function nextPage() { if (page.value < pageCount.value) page.value += 1; }
    watch(recordTypeTabs, tabs => {
      if (recordTypeFilter.value !== 'all' && !tabs.some(t => t.value === recordTypeFilter.value)) recordTypeFilter.value = 'all';
    });
    watch([recordTypeFilter, recordKeyword], () => { page.value = 1; });
    watch([pageCount, () => filteredRecords.value.length], () => {
      if (page.value > pageCount.value) page.value = pageCount.value;
      if (page.value < 1) page.value = 1;
    });

    // ----- record editor -----
    const ed = reactive({
      open: false, mode: 'create', record: null, form: blankRecord(), originalSig: '',
      errors: {}, error: '', errorStatus: 0, submitting: false, subAction: '', tried: false,
    });
    const edTypeMeta = computed(() => TYPE_META[ed.form.type] || TYPE_META.A);
    const targetLabel = computed(() => TARGET_LABEL[ed.form.type] || '目标 / 值');
    const targetPlaceholder = computed(() => TARGET_PLACEHOLDER[ed.form.type] || '');
    const targetHint = computed(() => TARGET_HINT[ed.form.type] || '');
    const edTtlOptions = computed(() => {
      const list = [...RECORD_TTLS];
      const cur = Number(ed.form.ttl) || 0;
      if (cur && !list.includes(cur)) list.push(cur);
      const domDefault = Number(d.value?.ttl_sec) || 86400;
      return [{ value: 0, label: '跟随域名默认（' + ttlUnit(domDefault) + '）' }, ...list.map(v => ({ value: v, label: ttlUnit(v) + '（' + v + 's）' }))];
    });
    const edFqdn = computed(() => {
      const dom = d.value?.domain || '';
      const f = ed.form;
      if (f.type === 'SRV') return '_' + (cleanSrv(f.service) || 'service') + '._' + (cleanSrv(f.protocol) || 'protocol') + '.' + dom;
      return fqdnOfHost(f.host, dom);
    });
    // Template helper: bind the current domain so rows never call fqdnOfRecord without it.
    const recFqdn = r => fqdnOfRecord(r, d.value?.domain || '');
    const previewTarget = computed(() => trim(ed.form.target) || '—');
    const previewReserved = computed(() => ed.form.type === 'A' && reservedSet.value.has(trim(ed.form.target)));
    const editorSub = computed(() => '写入 ' + (d.value?.domain || '') + ' 的区域文件。保存后立即提交；公网传播时间取决于 TTL 与缓存。');
    const edDirty = computed(() => {
      if (!ed.open) return false;
      if (ed.mode === 'edit') return formSignature(ed.form) !== ed.originalSig;
      return formSignature(ed.form) !== formSignature(blankRecord());
    });
    function clearEdError(key) {
      if (ed.errors[key]) { delete ed.errors[key]; }
      if (ed.error) ed.error = '';
    }
    function normalizeEdHost() {
      const v = normalizeHost(ed.form.host);
      if (v !== ed.form.host) ed.form.host = v;
    }
    function resetEdErrors() { ed.errors = {}; ed.error = ''; ed.errorStatus = 0; ed.tried = false; }
    function openRecordCreate() {
      if (!canWriteDom.value || d.value?.type !== 'master' || addBlocked.value) return;
      Object.assign(ed.form, blankRecord());
      ed.mode = 'create';
      ed.record = null;
      ed.originalSig = formSignature(ed.form);
      ed.submitting = false;
      ed.subAction = '';
      resetEdErrors();
      ed.open = true;
      nextTick(() => { const el = document.getElementById('dom-rec-host'); if (el) el.focus(); });
    }
    function openRecordEdit(r) {
      if (!canWriteDom.value || d.value?.type !== 'master' || !r) return;
      Object.assign(ed.form, recordToForm(r));
      ed.mode = 'edit';
      ed.record = r;
      ed.originalSig = formSignature(ed.form);
      ed.submitting = false;
      ed.subAction = '';
      resetEdErrors();
      ed.open = true;
      nextTick(() => { const el = document.getElementById('dom-rec-target'); if (el) el.focus(); });
    }
    function pickRecordType(t) {
      if (ed.mode === 'edit' || ed.submitting || t === ed.form.type || !TYPE_META[t]) return;
      ed.form.type = t;
      if (t !== 'SRV') { ed.form.service = ''; ed.form.weight = ''; ed.form.port = ''; ed.form.protocol = 'tcp'; }
      if (t !== 'MX' && t !== 'SRV') ed.form.priority = '';
      if (t !== 'CAA') ed.form.tag = 'issue';
      if (t === 'SRV' && !ed.form.protocol) ed.form.protocol = 'tcp';
      resetEdErrors();
      nextTick(() => {
        const el = document.getElementById(t === 'SRV' ? 'dom-rec-service' : 'dom-rec-host');
        if (el) el.focus();
      });
    }
    function focusRecordError(key) {
      const el = document.getElementById(RECORD_FIELD_IDS[key] || 'dom-rec-target');
      if (el) el.focus();
    }
    function requestCloseEditor() {
      if (ed.submitting) return;
      if (edDirty.value) {
        askDiscard('当前有未保存的解析记录草稿；关闭编辑器后这些内容会丢失。', () => { ed.open = false; }, '放弃未保存的解析记录？');
        return;
      }
      ed.open = false;
    }
    async function refreshAfterRecordWrite() {
      await loadDetail({ silent: true });
      loadResource('domains', { quiet: true });
    }
    async function saveRecord(andAdd) {
      if (ed.submitting || !canWriteDom.value || !d.value) return;
      ed.tried = true;
      ed.error = '';
      ed.errorStatus = 0;
      const errors = validateRecordForm(ed.form);
      ed.errors = errors;
      const first = Object.keys(errors)[0];
      if (first) { await nextTick(); focusRecordError(first); return; }
      const f = ed.form;
      const type = f.type;
      const editing = ed.mode === 'edit';
      const body = buildRecordBody(f, editing);
      if (!editing) body.type = type;
      const s = store.details.domains;
      if (!s) return;
      const base = '/domains/' + ec(s.accountId) + '/' + ec(s.id) + '/records';
      ed.submitting = true;
      ed.subAction = andAdd ? 'addmore' : 'save';
      try {
        if (editing) await api(base + '/' + ec(ed.record.id), { method: 'PUT', body });
        else await api(base, { method: 'POST', body });
        ed.submitting = false;
        ed.subAction = '';
        const hostLabel = type === 'SRV' ? '_' + cleanSrv(f.service) + '._' + cleanSrv(f.protocol) : (normalizeHost(f.host) || '@');
        if (andAdd && !editing) {
          toast.push({ type: 'success', title: '解析记录已添加', desc: hostLabel + ' ' + type + ' → ' + trim(f.target) });
          ed.form.host = '';
          ed.form.target = '';
          ed.errors = {};
          ed.tried = false;
          ed.originalSig = formSignature(ed.form);
          await refreshAfterRecordWrite();
          await nextTick();
          const el = document.getElementById(type === 'SRV' ? 'dom-rec-service' : 'dom-rec-host');
          if (el) el.focus();
        } else {
          ed.open = false;
          toast.push({ type: 'success', title: editing ? '解析记录已保存' : '解析记录已添加', desc: hostLabel + ' ' + type + ' → ' + trim(f.target) });
          await refreshAfterRecordWrite();
        }
      } catch (e) {
        ed.submitting = false;
        ed.subAction = '';
        ed.error = e?.message || '保存解析记录失败，请稍后重试';
        ed.errorStatus = e?.status || 0;
      }
    }
    watch(ed.form, () => {
      if (ed.open && ed.tried) ed.errors = validateRecordForm(ed.form);
    }, { deep: true });

    // ----- delete record -----
    const delRec = reactive({ open: false, record: null, busy: false, error: '', errorStatus: 0 });
    const recordBusy = id => delRec.busy && delRec.record && String(delRec.record.id) === String(id);
    function askDeleteRecord(r) {
      if (!canWriteDom.value || d.value?.type !== 'master' || !r || delRec.busy) return;
      delRec.record = r;
      delRec.error = '';
      delRec.errorStatus = 0;
      delRec.open = true;
    }
    function closeDeleteRecord() {
      if (delRec.busy) return;
      delRec.open = false;
      delRec.record = null;
      delRec.error = '';
    }
    async function confirmDeleteRecord() {
      if (delRec.busy || !delRec.record || !d.value) return;
      const s = store.details.domains;
      if (!s) return;
      const rid = delRec.record.id;
      const label = recordLabel(delRec.record);
      delRec.busy = true;
      delRec.error = '';
      delRec.errorStatus = 0;
      try {
        await api('/domains/' + ec(s.accountId) + '/' + ec(s.id) + '/records/' + ec(rid), { method: 'DELETE' });
        delRec.busy = false;
        delRec.open = false;
        delRec.record = null;
        toast.push({ type: 'success', title: '解析记录已删除', desc: label + ' 已从区域文件移除' });
        await refreshAfterRecordWrite();
      } catch (e) {
        delRec.busy = false;
        if (e?.status === 404) {
          delRec.open = false;
          delRec.record = null;
          toast.push({ type: 'warn', title: '记录已不存在', desc: '该记录可能已在其他窗口被删除，正在刷新最新记录。' });
          await refreshAfterRecordWrite();
          return;
        }
        delRec.error = e?.message || '删除解析记录失败，请稍后重试';
        delRec.errorStatus = e?.status || 0;
      }
    }

    // ----- clone domain -----
    const clone = reactive({ open: false, domain: '', fieldError: '', error: '', errorStatus: 0, busy: false });
    function openClone() {
      if (!canWriteDom.value || !d.value) return;
      clone.domain = '';
      clone.fieldError = '';
      clone.error = '';
      clone.errorStatus = 0;
      clone.busy = false;
      clone.open = true;
      nextTick(() => { const el = document.getElementById('dom-clone-domain'); if (el) el.focus(); });
    }
    function closeClone() {
      if (clone.busy) return;
      clone.open = false;
      clone.error = '';
      clone.fieldError = '';
    }
    async function submitClone() {
      if (clone.busy || !canWriteDom.value || !d.value) return;
      clone.error = '';
      clone.errorStatus = 0;
      clone.fieldError = '';
      const s = store.details.domains;
      const name = normalizeDomainInput(clone.domain);
      if (!name) { clone.fieldError = '请填写克隆后的新根域名'; nextTick(() => document.getElementById('dom-clone-domain')?.focus()); return; }
      if (name === d.value.domain) { clone.fieldError = '新域名不能与原域名相同'; return; }
      if (!isValidDomainName(name)) { clone.fieldError = '新根域名格式无效；请填写 RFC1035 域名（如 clone.example）'; return; }
      clone.busy = true;
      try {
        const r = await api('/domains/' + ec(s.accountId) + '/' + ec(s.id) + '/clone', { method: 'POST', body: { domain: name } });
        clone.busy = false;
        clone.open = false;
        const made = r?.domain || {};
        const acc = made.accountId || s.accountId;
        const label = made.domain || name;
        const cloneDisabled = made.status === 'disabled';
        toast.push({
          type: cloneDisabled ? 'warn' : 'success',
          title: cloneDisabled ? '域名已克隆，但仍为停用' : '域名已克隆',
          desc: cloneDisabled ? label + ' · 已保留停用状态，请在详情中启用' : label + ' · 已复制域名及全部记录',
        });
        await loadResource('domains', { quiet: true });
        let item = made.id != null ? findItem('domains', acc, made.id) : null;
        if (!item) item = store.res.domains.items.find(x => x.accountId === acc && x.domain === label);
        if (!item && made.id != null) item = { accountId: acc, id: made.id, label, domain: label };
        if (item) openDomain(item, 'records');
      } catch (e) {
        clone.busy = false;
        clone.error = e?.message || '克隆域名失败，请稍后重试';
        clone.errorStatus = e?.status || 0;
      }
    }

    // ----- delete domain (DangerDialog) -----
    const delDom = reactive({ open: false, busy: false, error: '' });
    function openDeleteDomain() {
      if (!canWriteDom.value || !d.value) return;
      delDom.error = '';
      delDom.busy = false;
      delDom.open = true;
    }
    function closeDeleteDomain() {
      if (delDom.busy) return;
      delDom.open = false;
    }
    const delSubject = computed(() => {
      const x = d.value;
      if (!x) return null;
      return {
        icon: 'globe',
        title: x.domain,
        sub: (DOMAIN_TYPE_TEXT[x.type] || x.type) + ' · ' + (DOMAIN_STATUS_TEXT[x.status] || x.status) + ' · ' + (x.records?.length || 0) + ' 条业务记录',
      };
    });
    const delItems = computed(() => {
      const n = d.value?.records?.length || 0;
      return [
        { tone: 'r', icon: 'alert', html: '<b>所有记录永久删除：</b>' + n + ' 条业务记录与自动生成的 NS / SOA 一并移除，DNS 解析随即停止。' },
        { tone: 'r', icon: 'alert', html: '域名从 Linode nameserver 移除；<b>注册商处仍归你所有</b>，但需重新创建并配置 NS 才能继续解析。' },
        { tone: 'r', icon: 'alert', html: '依赖该域名的网站、API、邮件与证书续期校验可能中断。域名本身不会从注册商自动删除。' },
        { tone: 'o', icon: 'info', html: '建议先到「区域文件」复制现有 zone，确认流量迁移后再删除。此操作不影响其他域名或云主机。' },
      ];
    });
    const delNote = computed(() => (delDom.error ? '删除失败：' + delDom.error : '不可撤销。删除成功后，该域名会从列表消失。'));
    async function confirmDeleteDomain() {
      if (delDom.busy || !d.value) return;
      const s = store.details.domains;
      if (!s) return;
      const label = d.value.domain;
      delDom.busy = true;
      delDom.error = '';
      try {
        await api('/domains/' + ec(s.accountId) + '/' + ec(s.id), { method: 'DELETE' });
        delDom.busy = false;
        delDom.open = false;
        leaveBypass = true;
        closeDetail('domains');
        toast.push({ type: 'success', title: '域名已删除', desc: label + ' 及其全部记录已从 DNS Manager 移除' });
        await loadResource('domains', { quiet: true });
      } catch (e) {
        delDom.busy = false;
        if (e?.status === 404) {
          delDom.open = false;
          leaveBypass = true;
          closeDetail('domains');
          toast.push({ type: 'warn', title: '域名已不存在', desc: '该域名可能已在其他窗口被删除，已刷新列表。' });
          await loadResource('domains', { quiet: true });
          return;
        }
        delDom.error = e?.message || '删除域名失败，请稍后重试';
        toast.push({ type: 'error', title: '删除域名失败', desc: delDom.error });
      }
    }

    // ----- disable confirmation + discard confirmation -----
    const disableConfirm = reactive({ open: false });
    const discard = reactive({ open: false, title: '放弃未保存的更改？', message: '', action: null });
    function askDiscard(message, action, title) {
      discard.title = title || '放弃未保存的更改？';
      discard.message = message || '';
      discard.action = action || null;
      discard.open = true;
    }
    function cancelDiscard() { discard.open = false; discard.action = null; }
    function confirmDiscard() {
      const fn = discard.action;
      discard.open = false;
      discard.action = null;
      if (typeof fn === 'function') fn();
    }

    // ----- detail loading / tab switching / unsaved-leave protection -----
    function resetDetailState() {
      detailReq++;
      fetched.value = null;
      loading.value = false;
      loadError.value = '';
      loadErrorStatus.value = 0;
      recordTypeFilter.value = 'all';
      page.value = 1;
      zoneReq++;
      zone.key = '';
      zone.loading = false;
      zone.error = '';
      zone.lines = [];
      zone.loaded = false;
      ed.open = false;
      ed.submitting = false;
      ed.error = '';
      ed.errors = {};
      ed.tried = false;
      rip.open = false;
      delRec.open = false;
      delRec.record = null;
      delRec.busy = false;
      delRec.error = '';
      clone.open = false;
      clone.busy = false;
      clone.error = '';
      clone.fieldError = '';
      delDom.open = false;
      delDom.busy = false;
      delDom.error = '';
      disableConfirm.open = false;
      discard.open = false;
      discard.action = null;
      settings.submitting = false;
      settings.error = '';
      settings.errorStatus = 0;
      settings.tried = false;
    }
    async function loadDetail({ silent = false } = {}) {
      const s = store.details.domains;
      if (!s) return;
      const key = String(s.accountId) + ':' + String(s.id);
      const req = ++detailReq;
      if (!silent) { loading.value = true; loadError.value = ''; loadErrorStatus.value = 0; }
      try {
        const r = await api('/domains/' + ec(s.accountId) + '/' + ec(s.id));
        if (req !== detailReq || detailKey.value !== key) return;
        const wasDirty = changes.value.length > 0;
        fetched.value = { ...r, records: Array.isArray(r?.records) ? r.records : [], nsRecords: Array.isArray(r?.nsRecords) ? r.nsRecords : [] };
        loadError.value = '';
        loadErrorStatus.value = 0;
        loading.value = false;
        zoneReq++;
        zone.key = '';
        zone.loaded = false;
        zone.loading = false;
        zone.error = '';
        zone.lines = [];
        if (!wasDirty) initSettings();
        if (tab.value === 'zone') ensureZone();
        if (!rip.loaded && !rip.loading) loadReservedIps(true);
      } catch (e) {
        if (req !== detailReq || detailKey.value !== key) return;
        loading.value = false;
        if (!silent || !fetched.value) {
          loadError.value = e?.message || '域名加载失败';
          loadErrorStatus.value = e?.status || 0;
        } else {
          toast.push({ type: 'error', title: '域名刷新失败', desc: e?.message || '请稍后重试' });
        }
      }
    }
    function switchTab(next) {
      if (!d.value || next === tab.value || settings.submitting) return;
      if (tab.value === 'settings' && changeCount.value > 0) {
        askDiscard('当前有 ' + changeCount.value + ' 项未保存的域名设置；切换 tab 后这些更改会丢失。', () => { initSettings(); tab.value = next; });
        return;
      }
      tab.value = next;
    }

    watch(() => store.details.domains, (s, old) => {
      const key = s ? String(s.accountId) + ':' + String(s.id) : '';
      if (!key) {
        if (lastKey && old && !leaveBypass && changes.value.length > 0) {
          // Leaving a dirty settings draft through the shell back button: keep the detail
          // mounted and ask first; only navigate away after the user confirms.
          store.details.domains = old;
          askDiscard('当前有 ' + changes.value.length + ' 项未保存的域名设置；离开后这些更改会丢失。', () => {
            leaveBypass = true;
            closeDetail('domains');
          });
          return;
        }
        leaveBypass = false;
        lastKey = '';
        resetDetailState();
        return;
      }
      if (key !== lastKey) {
        resetDetailState();
        lastKey = key;
        tab.value = pendingTab || 'records';
        pendingTab = null;
      }
      loadDetail();
    }, { immediate: true });

    watch(() => store.detailReload, () => { if (store.details.domains && !loading.value) loadDetail({ silent: true }); });

    watch(tab, v => {
      if (v === 'settings') {
        settings.error = '';
        settings.errorStatus = 0;
        settings.tried = false;
        if (d.value && !changes.value.length) initSettings();
      }
      if (v === 'zone') ensureZone();
    });

    watch(settings.tags, () => { if (!settings.tagError) return; settings.tagError = ''; }, { deep: true });

    return {
      store, GRADS, res, items, list, modes, nsHosts, nsGuideUrl, tagsMax, recordTypes, caaTags, timerFields, accountEmail, groupWritable, groupRecordText,
      masterCount, slaveCount, activeCount, disabledCount, accountCount, recordFailed, typeParts, statusParts, recordParts,
      domainKpiSmall, activeKpiSmall, recordKpiSmall, recordTotalValue, filterDefs, showList, emptyIsFiltered, clearFilters, typeFilter,
      canCreate, createTitle, importTitle, wb, openWorkbench, closeWorkbench, onWorkbenchCreated,
      d, fetched, loading, loadError, loadErrorStatus, tab, detailKey, canWriteDom, isMaster, isSlave, defaultTtlShort, nsList, addBlocked, addRecordTitle, cloneTitle, deleteTitle,
      openDomain, copyNs, accountName, ttlParts, ttlTextFull, ttlUnit, timerLabel,
      zone, zoneLines, zoneTokens, zoneFileName, ensureZone, reloadZone, copyZone, downloadZone,
      rip, ripForAccount, isReservedA, ripBound, loadReservedIps, openRipPicker, closeRipPicker, pickRip,
      settings, origSettings, fetchedOld, changes, changeCount, timerChangeCount, ttlChanged, changed, unchangedLabels, settingsErrors, settingsValid, setDisabled, saveTitle, setTimerOpts, showSetErr,
      initSettings, toggleStatus, commitSetTag, onSetTagKey, blurSetTag, removeSetTag, addSetIps, onSetIpKey, blurSetIps, removeSetIp, saveSettings, doSaveSettings, cancelSettings,
      recordTypeFilter, page, recordKeyword, recordTypeTabs, filteredRecords, pageCount, pagedRecords, pageStart, pageEnd, latestUpdate, clearRecordFilters, prevPage, nextPage,
      ed, edTypeMeta, targetLabel, targetPlaceholder, targetHint, edTtlOptions, edFqdn, recFqdn, previewTarget, previewReserved, editorSub, edDirty,
      clearEdError, normalizeEdHost, openRecordCreate, openRecordEdit, pickRecordType, requestCloseEditor, saveRecord,
      delRec, recordBusy, askDeleteRecord, closeDeleteRecord, confirmDeleteRecord,
      clone, openClone, closeClone, submitClone,
      delDom, openDeleteDomain, closeDeleteDomain, delSubject, delItems, delNote, confirmDeleteDomain,
      disableConfirm, discard, askDiscard, cancelDiscard, confirmDiscard,
      switchTab, loadDetail, resetDetailState,
      hostOf, fqdnOfRecord, recordLabel, shortTime, fmtDate, hl, rowKey, copyText, regionName,
      closeDetail, openDetail, loadResource,
    };
  },
};
