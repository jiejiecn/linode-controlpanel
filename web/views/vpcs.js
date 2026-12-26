import { reactive, ref, computed, watch } from 'vue';
import { api, store, fmtDate, rowKey, hl, toast, useResourceList, regionName, accountColor, findItem, openDetail, closeDetail, isPrivateIp, canWrite, loadResource, loadMeta } from '../common.js';
import { Icon, Pill, Kpi, GRADS, GroupList, Modal } from '../ui.js';
import { vpcSummary } from '../vpc.js';
import { STATUS } from './instances.js';

export const SUBNET_COLORS = ['#4c7a94', '#6c95af', '#d9884f', '#1c946b', '#c48d74', '#263d32', '#5a7f93', '#3e9382'];
const EMPTY = '#cbd9d0';

// ----- VPC create form: client-side validation mirrors server/vpcs.js -----
// The server remains authoritative; these checks only give immediate feedback in the modal.
const VPC_LABEL_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/;
const SUBNET_LABEL_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/;
const vpcIpNum = s => String(s).split('.').reduce((n, p) => n * 256 + Number(p), 0);
const VPC_RFC1918 = [
  { base: vpcIpNum('10.0.0.0'), end: vpcIpNum('10.255.255.255') },
  { base: vpcIpNum('172.16.0.0'), end: vpcIpNum('172.31.255.255') },
  { base: vpcIpNum('192.168.0.0'), end: vpcIpNum('192.168.255.255') },
];
const VPC_DEFAULT_RANGES = [
  { base: vpcIpNum('10.0.0.0'), end: vpcIpNum('10.255.255.255') },
  { base: vpcIpNum('172.16.0.0'), end: vpcIpNum('172.31.255.255') },
  { base: vpcIpNum('192.168.0.0'), end: vpcIpNum('192.168.127.255') },
];
const VPC_RESERVED = { base: vpcIpNum('192.168.128.0'), end: vpcIpNum('192.168.255.255') };

function parseVpcCidr(value) {
  const m = String(value == null ? '' : value).trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/);
  if (!m) return null;
  const octets = m.slice(1, 5);
  if (octets.some(o => (o.length > 1 && o.startsWith('0')) || Number(o) > 255)) return null;
  if (m[5].length > 1 && m[5].startsWith('0')) return null;
  const prefix = Number(m[5]);
  if (prefix > 32) return null;
  const raw = vpcIpNum(octets.join('.'));
  const size = 2 ** (32 - prefix);
  const base = Math.floor(raw / size) * size;
  return { base, end: base + size - 1, prefix, canonical: base === raw, cidr: octets.join('.') + '/' + prefix };
}

function vpcLabelProblem(raw) {
  const label = String(raw == null ? '' : raw).trim();
  if (!label) return '请填写 VPC 名称';
  if (label.length > 64) return `VPC 名称不能超过 64 个字符（当前 ${label.length} 个字符）`;
  if (!VPC_LABEL_RE.test(label)) return 'VPC 名称需以字母或数字开头和结尾，只能包含字母、数字和短横线（-）';
  if (label.includes('--')) return 'VPC 名称不能包含连续的两个短横线（--）';
  return '';
}

function subnetLabelProblem(raw) {
  const label = String(raw == null ? '' : raw).trim();
  if (!label) return '请填写子网名称';
  if (label.length > 64) return `子网名称不能超过 64 个字符（当前 ${label.length} 个字符）`;
  if (!SUBNET_LABEL_RE.test(label)) return '子网名称需以字母或数字开头和结尾，只能包含字母、数字和短横线（-）';
  if (label.includes('--')) return '子网名称不能包含连续的两个短横线（--）';
  return '';
}

function vpcCidrProblem(raw) {
  const text = String(raw == null ? '' : raw).trim();
  if (!text) return '请填写 IPv4 网段（CIDR）';
  const p = parseVpcCidr(text);
  if (!p) return 'IPv4 网段格式无效，请填写 CIDR（如 10.0.0.0/24）';
  if (p.prefix < 1 || p.prefix > 29) return 'IPv4 前缀长度需在 /1–/29 之间';
  if (!p.canonical) return 'IPv4 网段需使用规范 CIDR（主机位为全 0，如 10.0.0.0/24）';
  if (!VPC_RFC1918.some(r => p.base >= r.base && p.end <= r.end)) return 'IPv4 网段必须属于 RFC1918 私网地址（10.0.0.0/8、172.16.0.0/12、192.168.0.0/16）';
  if (p.base <= VPC_RESERVED.end && VPC_RESERVED.base <= p.end) return 'IPv4 网段不能与平台保留的 192.168.128.0/17 重叠';
  if (!VPC_DEFAULT_RANGES.some(r => p.base >= r.base && p.end <= r.end)) return 'IPv4 网段需位于默认 VPC 地址范围（10.0.0.0/8、172.16.0.0/12、192.168.0.0/17）内';
  return '';
}

function checkVpcForm(form, writableIds, regions, metaReady) {
  const fields = { accountId: '', label: '', region: '', description: '' };
  const subnets = form.subnets.map(() => ({ label: '', ipv4: '' }));
  const summary = [];
  if (!writableIds.includes(form.accountId)) fields.accountId = writableIds.length ? '请选择要创建 VPC 的账号' : '没有具备 VPC 读写权限的账号';
  fields.label = vpcLabelProblem(form.label);
  const description = String(form.description ?? '').trim();
  if (description.length > 255) fields.description = `描述不能超过 255 个字符（当前 ${description.length} 个字符）`;
  const region = String(form.region ?? '').trim().toLowerCase();
  if (!region) fields.region = regions.length ? '请选择 VPC 所在的地域' : (metaReady ? '当前没有支持 VPCs 的地域' : '正在读取地域能力，请稍候…');
  else if (!regions.includes(region)) fields.region = '所选地域当前不支持 VPCs，请重新选择';
  const rows = form.subnets;
  if (!rows.length) summary.push('请至少添加 1 个子网');
  if (rows.length > 4) summary.push(`每个 VPC 最多可创建 4 个子网（当前 ${rows.length} 个）`);
  const seen = new Map();
  const parsed = [];
  rows.forEach((sn, i) => {
    const n = i + 1;
    const labelProblem = subnetLabelProblem(sn.label);
    if (labelProblem) subnets[i].label = labelProblem;
    else {
      const key = String(sn.label).trim().toLowerCase();
      if (seen.has(key)) summary.push(`第 ${n} 个子网的名称「${String(sn.label).trim()}」与第 ${seen.get(key)} 个子网重复，请使用不同的名称`);
      else seen.set(key, n);
    }
    const ipProblem = vpcCidrProblem(sn.ipv4);
    if (ipProblem) subnets[i].ipv4 = ipProblem;
    parsed.push(ipProblem ? null : parseVpcCidr(sn.ipv4));
  });
  for (let i = 0; i < parsed.length; i++) {
    for (let j = i + 1; j < parsed.length; j++) {
      const a = parsed[i], b = parsed[j];
      if (a && b && a.base <= b.end && b.base <= a.end) summary.push(`第 ${i + 1} 个子网（${a.cidr}）与第 ${j + 1} 个子网（${b.cidr}）的 IPv4 网段重叠，请调整 CIDR`);
    }
  }
  const count = Object.values(fields).filter(Boolean).length
    + subnets.reduce((n, r) => n + (r.label ? 1 : 0) + (r.ipv4 ? 1 : 0), 0)
    + summary.length;
  return { fields, subnets, summary, count };
}

export default {
  props: ['active'],
  components: { Icon, Pill, Kpi, GroupList, Modal },
  template: `
<template v-if="!store.details.vpcs">
  <Teleport to="#page-head-actions">
    <button type="button" class="btn p" :disabled="!canCreate" :title="createTitle" @click="openCreate"><Icon name="plus" size="xs" />新建 VPC</button>
  </Teleport>
  <div class="kpis">
    <Kpi icon="network" label="VPC" :value="items.length" :small="regions ? regions + ' 个地域' : ''" small-tone="d" :grad="GRADS.cyan" :parts="byAccount" />
    <Kpi icon="layers" label="子网" :value="tot.subnets" :small="tot.empty ? tot.empty + ' 个子网未接入主机' : ''" small-tone="o" :grad="GRADS.violet"
      :parts="[{ label: '有主机', value: tot.subnets - tot.empty, color: '#6c95af' }, { label: '空子网', value: tot.empty, color: '#e1eae5' }]" />
    <Kpi icon="server" label="接入主机" :value="tot.hosts + ' 台'" :small="instCount ? '占全部主机 ' + Math.round(tot.hosts / instCount * 100) + '%' : ''" small-tone="d" :grad="GRADS.green"
      :parts="[{ label: '已接入 VPC', value: tot.hosts, color: '#1c946b' }, { label: '未接入', value: Math.max(0, instCount - tot.hosts), color: '#e1eae5' }]" />
    <Kpi icon="globe" label="允许网段" :value="rangeParts.reduce((s, p) => s + p.value, 0)" small="IPv4 地址范围" small-tone="d" :grad="GRADS.amber" :parts="rangeParts" />
  </div>

  <GroupList :list="list" :modes="modes" unit="个" resource="vpcs">
    <template #group-sub="{ group }"><span v-if="list.groupMode.value === 'account'" class="e">{{ accountEmail(group.key) }}</span></template>
    <template #default="{ group }">
      <table v-if="group.items.length" class="fixed"><colgroup><col style="width:220px"><col style="width:170px"><col style="width:220px"><col style="width:90px"><col><col style="width:210px"><col style="width:110px"><col style="width:40px"></colgroup>
      <thead><tr><th>VPC</th><th>{{ list.groupMode.value === 'region' ? '账号' : '地域' }}</th><th>子网</th><th>接入主机</th><th>子网网段</th><th>允许网段</th><th>创建时间</th><th></th></tr></thead>
      <tbody><tr v-for="v in group.items" :key="rowKey(v)" class="click" @click="openDetail('vpcs', v)">
        <td><div style="display:flex;align-items:center;gap:10px;min-width:0"><span class="ico rico cyan" v-html="icons.network"></span>
          <div style="min-width:0"><b class="ell" v-html="hl(v.label, list.keyword.value)"></b><div class="mute ell" style="font-size:var(--fs-label)">{{ v.description || '#' + v.id }}</div></div></div></td>
        <td :class="{ dim: list.groupMode.value === 'region' }">{{ list.groupMode.value === 'region' ? v.accountName : regionName(v.region) }}</td>
        <td><div style="display:flex;align-items:center;gap:8px"><div class="sbar" :title="'灰色表示子网中还没有主机'"><i v-for="(s, i) in sum(v).subnets" :key="s.id" :style="{ background: s.hostCount ? SUBNET_COLORS[i % SUBNET_COLORS.length] : EMPTY }"></i></div>
          <span class="dim" style="font-size:var(--fs-body)">{{ sum(v).subnetCount }} 个子网</span></div></td>
        <td><span class="mono num">{{ sum(v).hostCount }}</span> <span class="dim">台</span></td>
        <td class="ell"><span v-for="s in sum(v).subnets" :key="s.id" class="chip" style="margin-right:4px">{{ s.label }} <span class="mono" style="font-size:var(--fs-label)" v-html="hl(s.ipv4, list.keyword.value)"></span></span><span v-if="!sum(v).subnetCount" class="mute">没有子网</span></td>
        <td class="ell"><span v-for="r in sum(v).ranges" :key="r" class="chip b" style="margin-right:4px">{{ r }}</span></td>
        <td class="dim">{{ fmtDate(v.created).split(' ')[0] }}</td>
        <td><span class="dim chev-r"><Icon name="chev" size="s" /></span></td></tr></tbody></table>
      <table v-else><tbody><tr><td class="empty">{{ group.error ? '该账号的 VPC 暂时无法显示' : '没有 VPC' }}</td></tr></tbody></table>
    </template>
  </GroupList>
</template>

<!-- ===== VPC detail: subnet topology ===== -->
<template v-else>
  <div v-if="!d && loading" class="grp" style="padding:16px"><div v-for="i in 5" :key="i" class="skel" style="margin:14px 0" :style="{ width: (95 - i * 12) + '%' }"></div></div>
  <div v-else-if="!d" class="grp empty-state" style="padding:50px 20px"><div class="ei" style="width:52px;height:52px"><Icon name="alert" size="l" /></div><h3>VPC 加载失败</h3><div>{{ error }}</div>
    <div style="margin-top:14px"><button class="btn" @click="closeDetail('vpcs')">返回列表</button></div></div>
  <template v-else>
    <div class="panel khead">
      <span class="ico hi cyan" v-html="icons.network"></span>
      <div style="min-width:0"><div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><b style="font-size:var(--fs-title)">{{ d.label }}</b><span class="chip">{{ regionName(d.region) }}</span>
        <span v-for="r in s.ranges" :key="r" class="chip b">{{ r }}</span></div>
        <div class="dim" style="font-size:var(--fs-body);margin-top:2px">{{ d.accountName }} · #{{ d.id }}<template v-if="d.description"> · {{ d.description }}</template> · 创建于 {{ fmtDate(d.created).split(' ')[0] }}</div></div>
      <span class="sp"></span>
      <div class="hstat"><div v-for="x in headStats" :key="x.l"><div class="l"><Icon :name="x.i" size="xs" />{{ x.l }}</div><b>{{ x.n }}</b> <span class="dim" style="font-size:var(--fs-body)">{{ x.u }}</span></div></div>
    </div>
    <div v-if="d.ipsError" class="alert o"><Icon name="alert" size="s" /><span>IP 地址信息加载失败（{{ d.ipsError }}），仍显示主机数量。</span></div>

    <div class="kgrid">
      <div class="panel">
        <div class="ph"><Icon name="lb" size="s" />子网拓扑<span class="sub">VPC → 子网 → 主机</span><span class="sp"></span>
          <span v-if="loading" class="spin-ring" style="color:var(--b1)"></span>
          <span class="dim" style="font-size:var(--fs-body);font-weight:400">{{ s.subnetCount }} 个子网 · {{ s.hostCount }} 台主机</span></div>
        <div class="topo">
          <div class="cp vroot"><span class="ci"><Icon name="network" /></span>
            <div style="min-width:0;flex:1"><b>{{ d.label }}</b><div class="mono" style="font-size:var(--fs-label);color:var(--dim)">{{ regionName(d.region) }} · 允许 {{ s.ranges.join('、') || '-' }}</div></div>
            <span class="chip g">{{ s.hostCount }} 台主机</span></div>
          <svg v-if="s.subnetCount" class="wires" viewBox="0 0 100 52" preserveAspectRatio="none">
            <path v-for="(x, i) in wireXs" :key="i" :d="'M50,0 C50,26 ' + x + ',26 ' + x + ',52'" fill="none" :stroke="colorOf(s.subnets[i], i)" stroke-width="2" stroke-dasharray="5 4" vector-effect="non-scaling-stroke" opacity=".75" />
          </svg>
          <div v-if="!s.subnetCount" class="dim" style="text-align:center;padding:30px">这个 VPC 还没有子网</div>
          <div class="tcols" :style="{ gridTemplateColumns: 'repeat(' + cols + ', minmax(0, 1fr))' }">
            <div v-for="(sn, i) in s.subnets" :key="sn.id" class="tcol" :style="{ '--pc': colorOf(sn, i) }">
              <div class="th"><i class="sw"></i><b>{{ sn.label }}</b><span class="chip mono" style="font-size:var(--fs-label)">{{ sn.ipv4 }}</span><span class="sp"></span>
                <span v-if="sn.gateway" class="dim nowrap" style="font-size:var(--fs-label)">网关 {{ sn.gateway }}</span></div>
              <div class="nodes">
                <div v-for="h in sn.hosts" :key="h.id" class="tnode"><span class="ni"><Icon name="server" /></span>
                  <div class="nb"><a v-if="inst(h.id)" class="hostl" :title="'在云主机列表中查看 ' + inst(h.id).label" @click="store.goto('instances', inst(h.id).label)">{{ inst(h.id).label }}</a><b v-else>#{{ h.id }}</b>
                    <div class="mono" style="font-size:var(--fs-label);color:var(--dim);line-height:1.5">VPC {{ h.ip || '-' }}<template v-if="h.nat"><br>NAT {{ h.nat }}</template><template v-else-if="publicIp(h.id)"><br>公网 {{ publicIp(h.id) }}</template></div></div>
                  <Pill v-if="inst(h.id)" :tone="st(inst(h.id))[0]" :spin="!['running', 'offline', 'stopped'].includes(inst(h.id).status)">{{ st(inst(h.id))[1] }}</Pill>
                  <span v-else class="chip" :title="'实例列表中找不到该主机（可能无权限或已删除）'">未知</span>
                </div>
                <div v-for="n in sn.nodebalancers" :key="'nb' + n.id" class="tnode"><span class="ni" style="--pc:#d9884f"><Icon name="lb" /></span>
                  <div class="nb"><b>{{ nbLabel(n.id) }}</b><div class="mono" style="font-size:var(--fs-label);color:var(--dim)">负载均衡{{ n.ipv4_range ? ' · ' + n.ipv4_range : '' }}</div></div></div>
                <div v-for="db in sn.databases" :key="'db' + db.id" class="tnode"><span class="ni" style="--pc:#4a6a80"><Icon name="disk" /></span>
                  <div class="nb"><b>数据库 #{{ db.id }}</b></div></div>
                <div v-if="!sn.hosts.length && !sn.nodebalancers.length && !sn.databases.length" class="tnode ghost"><Icon name="server" size="s" />&nbsp;子网中还没有主机</div>
              </div>
              <div class="tsum"><span><b>{{ sn.hostCount }}</b> 台主机</span><template v-if="sn.nodebalancers.length">·<span><b>{{ sn.nodebalancers.length }}</b> 个负载均衡</span></template>
                <span class="sp"></span><span v-if="sn.size" class="mute">共 {{ sn.size }} 个地址</span></div>
            </div>
          </div>
        </div>
      </div>

      <div class="panel">
        <div class="ph"><Icon name="gauge" size="s" />主机分布<span class="sub">各子网主机数</span></div>
        <div class="pb">
          <div v-for="(sn, i) in s.subnets" :key="sn.id" class="share" :style="{ '--pc': colorOf(sn, i) }"><span class="nm" :title="sn.label">{{ sn.label }}</span>
            <div class="pbar"><i :style="{ width: (s.hostCount ? sn.hostCount / s.hostCount * 100 : 0) + '%' }"></i></div><b class="mono" style="width:44px;text-align:right">{{ sn.hostCount }} 台</b></div>
          <div v-if="!s.subnetCount" class="dim" style="font-size:var(--fs-body)">没有子网</div>
          <div class="kv" style="border-top:1px solid var(--bd);padding-top:12px;margin-top:12px">
            <span class="k">ID</span><span class="mono">{{ d.id }}</span>
            <span class="k">账号</span><span>{{ d.accountName }}</span>
            <span class="k">地域</span><span>{{ regionName(d.region) }}</span>
            <span class="k">描述</span><span>{{ d.description || '-' }}</span>
            <span class="k">允许网段</span><span><span v-for="r in s.ranges" :key="r" class="chip b" style="margin:0 4px 2px 0">{{ r }}</span><span v-if="!s.ranges.length" class="dim">-</span></span>
            <span class="k">数据库</span><span>{{ s.databases || '-' }}</span>
            <span class="k">创建时间</span><span>{{ fmtDate(d.created) }}</span>
            <span class="k">更新时间</span><span>{{ fmtDate(d.updated) }}</span>
          </div>
        </div>
      </div>
    </div>
  </template>
</template>

<!-- ===== create VPC workbench ===== -->
<Modal :show="create.show" title="新建 VPC" icon="network" :width="660" sub="在所选账号与地域创建一个 VPC 及初始子网" @close="closeCreate">
  <div v-if="create.error" class="alert r" role="alert"><Icon name="alert" size="s" /><span>{{ create.error }}</span></div>
  <div v-if="!writableAccounts.length" class="alert o"><Icon name="alert" size="s" /><span>没有具备 VPC 读写权限的账号。请先在「账号与 Token 管理」中为 Token 授予 <b>vpc:read_write</b> 权限后重试。</span></div>
  <template v-else>
    <div class="field">
      <label>所属账号 <em>*</em></label>
      <div class="radio-cards" role="radiogroup" aria-label="所属账号">
        <div v-for="a in writableAccounts" :key="a.id" class="rc" :class="{ on: create.form.accountId === a.id }" role="radio" :aria-checked="create.form.accountId === a.id ? 'true' : 'false'" :aria-disabled="create.submitting ? 'true' : 'false'" tabindex="0"
          @click="pickAccount(a.id)" @keydown.enter.prevent="pickAccount(a.id)" @keydown.space.prevent="pickAccount(a.id)">
          <span class="r"></span>
          <div style="min-width:0"><b style="font-weight:600">{{ a.name }}</b><div class="dim ell" style="font-size:var(--fs-body)">{{ a.email || a.username || a.id }}</div></div>
        </div>
      </div>
      <div class="hint" :class="{ err: create.tried && clientCheck.fields.accountId }">{{ (create.tried && clientCheck.fields.accountId) || '只列出 Token 具备 VPC 读写权限（vpc:read_write）的账号。' }}</div>
    </div>

    <div class="row2">
      <div class="field">
        <label for="vpc-create-label">VPC 名称 <em>*</em></label>
        <div class="input" :class="{ err: create.tried && clientCheck.fields.label }">
          <input id="vpc-create-label" v-model="create.form.label" :disabled="create.submitting" maxlength="64" autocomplete="off" placeholder="例如 prod-vpc" :aria-invalid="create.tried && !!clientCheck.fields.label" />
        </div>
        <div class="hint" :class="{ err: create.tried && clientCheck.fields.label }">{{ (create.tried && clientCheck.fields.label) || '1–64 个字符；以字母或数字开头和结尾，仅可用字母、数字和短横线（-），不能包含 --。' }}</div>
      </div>
      <div class="field">
        <label for="vpc-create-region">区域 <em>*</em></label>
        <div class="input" :class="{ err: create.tried && clientCheck.fields.region }">
          <select id="vpc-create-region" v-model="create.form.region" :disabled="create.submitting || !eligibleRegions.length">
            <option v-if="!eligibleRegions.length" value="">{{ metaReady ? '没有支持 VPCs 的区域' : '正在读取地域能力…' }}</option>
            <option v-for="r in eligibleRegions" :key="r" :value="r">{{ regionName(r) }}</option>
          </select>
        </div>
        <div class="hint" :class="{ err: create.tried && clientCheck.fields.region }">
          <span v-if="create.tried && clientCheck.fields.region">{{ clientCheck.fields.region }}</span>
          <template v-else>仅列出具备 VPCs 能力的区域。<button v-if="!metaReady" type="button" class="btn link" style="height:auto;font-size:inherit" @click="reloadRegions">重新读取</button></template>
        </div>
      </div>
    </div>

    <div class="field">
      <label for="vpc-create-desc">描述 <span class="dim" style="font-weight:400">（可选）</span></label>
      <textarea id="vpc-create-desc" v-model="create.form.description" class="ta" rows="2" maxlength="255" :disabled="create.submitting" placeholder="说明这个 VPC 的用途，例如：生产业务内网" style="min-height:62px" :aria-invalid="create.tried && !!clientCheck.fields.description"></textarea>
      <div class="hint" :class="{ err: create.tried && clientCheck.fields.description }" style="justify-content:space-between">{{ (create.tried && clientCheck.fields.description) || '最多 255 个字符。' }}<span v-if="!create.tried || !clientCheck.fields.description" class="mono" style="font-size:var(--fs-label)">{{ create.form.description.length }} / 255</span></div>
    </div>

    <div class="field">
      <label>子网 <em>*</em> <span class="dim" style="font-weight:400">· 1–4 个，至少 1 个</span></label>
      <div style="display:flex;flex-direction:column;gap:8px">
        <div v-for="(sn, i) in create.form.subnets" :key="i">
          <div style="display:grid;grid-template-columns:22px minmax(0,1fr) minmax(0,1.1fr) 32px;gap:8px;align-items:center">
            <span class="mono dim" style="font-size:var(--fs-label)">{{ i + 1 }}</span>
            <div class="input" :class="{ err: create.tried && clientCheck.subnets[i]?.label }">
              <input v-model="sn.label" :disabled="create.submitting" maxlength="64" autocomplete="off" placeholder="子网名称，如 web" :aria-label="'第 ' + (i + 1) + ' 个子网名称'" :aria-invalid="create.tried && !!clientCheck.subnets[i]?.label" />
            </div>
            <div class="input" :class="{ err: create.tried && clientCheck.subnets[i]?.ipv4 }">
              <input v-model="sn.ipv4" :disabled="create.submitting" maxlength="18" autocomplete="off" placeholder="IPv4 网段，如 10.0.0.0/24" :aria-label="'第 ' + (i + 1) + ' 个子网 IPv4 网段'" :aria-invalid="create.tried && !!clientCheck.subnets[i]?.ipv4" />
            </div>
            <button type="button" class="btn icon" :disabled="create.submitting || create.form.subnets.length <= 1" :title="create.form.subnets.length <= 1 ? '至少保留 1 个子网' : '移除这个子网'" :aria-label="'移除第 ' + (i + 1) + ' 个子网'" @click="removeSubnet(i)"><Icon name="trash" size="xs" /></button>
          </div>
          <div v-if="create.tried && (clientCheck.subnets[i]?.label || clientCheck.subnets[i]?.ipv4)" class="hint err" style="margin-left:30px">
            <span v-if="clientCheck.subnets[i]?.label">{{ clientCheck.subnets[i].label }}</span>
            <span v-if="clientCheck.subnets[i]?.label && clientCheck.subnets[i]?.ipv4">·</span>
            <span v-if="clientCheck.subnets[i]?.ipv4">{{ clientCheck.subnets[i].ipv4 }}</span>
          </div>
        </div>
      </div>
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:8px">
        <button type="button" class="btn sm" :disabled="create.submitting || create.form.subnets.length >= 4" @click="addSubnet"><Icon name="plus" size="xs" />添加子网</button>
        <span class="hint" style="margin-top:0">子网需位于 10.0.0.0/8、172.16.0.0/12 或 192.168.0.0/17 内（RFC1918；192.168.128.0/17 为平台保留），前缀 /1–/29，且互不重叠。</span>
      </div>
    </div>

    <div v-if="create.tried && clientCheck.summary.length" class="alert o" role="alert" style="margin:0 0 8px">
      <Icon name="alert" size="s" /><div><div v-for="(x, i) in clientCheck.summary" :key="i">{{ x }}</div></div>
    </div>
    <div v-if="create.tried && clientCheck.count" class="hint err" style="margin-top:0">请先修正上方标出的 {{ clientCheck.count }} 处问题，再提交创建。</div>
    <div class="note b" style="margin-top:10px"><Icon name="info" size="s" /><span>VPC 与子网创建后立即生效，不额外收费；未自定义时 VPC 默认允许网段为 10.0.0.0/8、172.16.0.0/12、192.168.0.0/17。创建成功后会刷新列表，并可在提示中直接打开新 VPC 详情。</span></div>
  </template>
  <template #footer-left><span class="dim" style="font-size:var(--fs-body);display:inline-flex;gap:5px;align-items:center"><Icon name="refresh" size="xs" />调用 Linode 官方 POST /vpcs</span></template>
  <template #footer>
    <button type="button" class="btn" :disabled="create.submitting" @click="closeCreate">取消</button>
    <button type="button" class="btn p" :disabled="create.submitting || !writableAccounts.length" @click="submitCreate">
      <span v-if="create.submitting" class="spin-ring"></span><Icon v-else name="plus" size="s" />{{ create.submitting ? '创建中…' : '创建 VPC' }}
    </button>
  </template>
</Modal>`,
  setup(props) {
    const list = useResourceList({
      name: 'vpcs',
      search: v => [v.label, v.id, v.description, v.region, regionName(v.region), v.accountName, ...(v.subnets || []).flatMap(s => [s.label, s.ipv4]), ...(v.ipv4 || []).map(r => r.range)],
      active: () => props.active,
    });
    const modes = [{ value: 'account', label: '按账号' }, { value: 'region', label: '按地域' }];
    const items = computed(() => store.res.vpcs.items);
    const cache = new WeakMap();
    const sum = v => { let r = cache.get(v); if (!r) { r = vpcSummary(v); cache.set(v, r); } return r; };
    const tot = computed(() => items.value.reduce((t, v) => { const x = sum(v); t.subnets += x.subnetCount; t.empty += x.emptySubnets; t.hosts += x.hostCount; return t; }, { subnets: 0, empty: 0, hosts: 0 }));
    const regions = computed(() => new Set(items.value.map(v => v.region)).size);
    const instCount = computed(() => store.res.instances.items.length);
    const byAccount = computed(() => store.accounts.map(a => ({ label: a.name, value: items.value.filter(v => v.accountId === a.id).length, color: accountColor(a.id) })));
    const RANGE_COLORS = ['#d9884f', '#ff6434', '#e5aa71', '#cf5b2a', '#eed09a'];
    const rangeParts = computed(() => {
      const m = new Map();
      for (const v of items.value) for (const r of sum(v).ranges) m.set(r, (m.get(r) || 0) + 1);
      return [...m].map(([label, value], i) => ({ label, value, color: RANGE_COLORS[i % RANGE_COLORS.length] }));
    });
    const accountEmail = id => store.accounts.find(a => a.id === id)?.email || '';

    // ----- create workbench -----
    // Only accounts whose token can write VPCs and regions that advertise the VPCs capability.
    const writableAccounts = computed(() => store.accounts.filter(a => canWrite(a.id, 'vpc')));
    const eligibleRegions = computed(() => {
      const caps = store.meta.regionCaps || {};
      return Object.keys(caps)
        .filter(r => Array.isArray(caps[r]) && caps[r].includes('VPCs'))
        .sort((a, b) => regionName(a).localeCompare(regionName(b), 'zh-CN'));
    });
    const metaReady = computed(() => Object.keys(store.meta.regionCaps || {}).length > 0);
    const canCreate = computed(() => writableAccounts.value.length > 0 && eligibleRegions.value.length > 0);
    const createTitle = computed(() => {
      if (!writableAccounts.value.length) return '没有具备 VPC 读写权限的账号，无法新建 VPC';
      if (!eligibleRegions.value.length) return metaReady.value ? '当前没有支持 VPCs 的区域，无法新建 VPC' : '正在读取区域能力，请稍候';
      return '新建 VPC';
    });
    const create = reactive({
      show: false, submitting: false, tried: false, error: '',
      form: { accountId: '', label: '', description: '', region: '', subnets: [{ label: '', ipv4: '' }] },
    });
    const clientCheck = computed(() => checkVpcForm(create.form, writableAccounts.value.map(a => a.id), eligibleRegions.value, metaReady.value));

    function resetCreateForm() {
      create.form = {
        accountId: writableAccounts.value[0]?.id || '',
        label: '', description: '',
        region: eligibleRegions.value[0] || '',
        subnets: [{ label: '', ipv4: '' }],
      };
      create.tried = false; create.error = ''; create.submitting = false;
    }
    function openCreate() {
      if (!canCreate.value) { toast.push({ type: 'warn', title: '无法新建 VPC', desc: createTitle.value }); return; }
      resetCreateForm();
      create.show = true;
    }
    function closeCreate() {
      if (create.submitting) return;
      create.show = false; create.tried = false; create.error = '';
    }
    function pickAccount(id) { if (!create.submitting) create.form.accountId = id; }
    function addSubnet() {
      if (create.submitting || create.form.subnets.length >= 4) return;
      create.form.subnets.push({ label: '', ipv4: '' });
    }
    function removeSubnet(i) {
      if (create.submitting || create.form.subnets.length <= 1) return;
      create.form.subnets.splice(i, 1);
    }
    async function reloadRegions() { await loadMeta(); }
    async function submitCreate() {
      if (create.submitting) return;
      create.tried = true;
      create.error = '';
      if (clientCheck.value.count > 0) return;
      const f = create.form;
      const payload = {
        accountId: f.accountId,
        label: f.label.trim(),
        description: f.description.trim(),
        region: f.region.trim().toLowerCase(),
        subnets: f.subnets.map(s => ({ label: s.label.trim(), ipv4: s.ipv4.trim() })),
      };
      create.submitting = true;
      let result;
      try {
        result = await api('/vpcs', { method: 'POST', body: payload });
      } catch (e) {
        create.error = e?.message || '创建 VPC 失败，请稍后重试';
        create.submitting = false;
        return;
      }
      create.submitting = false;
      create.show = false; create.tried = false;
      const created = result?.vpc || null;
      const accountId = created?.accountId || payload.accountId;
      const newId = created?.id ?? null;
      const label = created?.label || payload.label;
      const region = created?.region || payload.region;
      const subnetCount = Array.isArray(created?.subnets) ? created.subnets.length : payload.subnets.length;
      const openCreated = () => {
        if (newId == null) return;
        const fresh = findItem('vpcs', accountId, newId);
        const item = fresh || {
          ...(created || {}), id: newId, accountId, label,
          accountName: created?.accountName || store.accounts.find(a => a.id === accountId)?.name || '',
        };
        openDetail('vpcs', item);
      };
      toast.push({
        type: 'success', title: 'VPC 已创建',
        desc: `${label} · ${regionName(region)} · ${subnetCount} 个子网${newId != null ? ' · #' + newId : ''}`,
        ...(newId != null ? { action: { label: '查看 VPC', fn: openCreated } } : {}),
      });
      await loadResource('vpcs', { force: true });
    }
    watch(writableAccounts, list => {
      if (create.show && !list.some(a => a.id === create.form.accountId)) create.form.accountId = list[0]?.id || '';
    });
    watch(eligibleRegions, list => {
      if (create.show && !list.includes(create.form.region)) create.form.region = list[0] || '';
    });

    // ----- detail -----
    const fetched = ref(null), loading = ref(false), error = ref('');
    const selKey = computed(() => store.details.vpcs ? `${store.details.vpcs.accountId}:${store.details.vpcs.id}` : null);
    const d = computed(() => fetched.value && rowKey(fetched.value) === selKey.value ? fetched.value : null);
    const s = computed(() => d.value ? vpcSummary(d.value, d.value.ips || []) : null);
    const cols = computed(() => Math.max(1, Math.min(s.value?.subnetCount || 1, 3)));
    const wireXs = computed(() => Array.from({ length: Math.min(s.value?.subnetCount || 0, cols.value) }, (_, i) => ((i + 0.5) / cols.value * 100).toFixed(2)));
    const colorOf = (sn, i) => (sn.hostCount || sn.nodebalancers.length || sn.databases.length ? SUBNET_COLORS[i % SUBNET_COLORS.length] : '#9eb2a7');
    const headStats = computed(() => [
      { i: 'layers', l: '子网', n: s.value.subnetCount, u: '个' }, { i: 'server', l: '接入主机', n: s.value.hostCount, u: '台' },
      { i: 'globe', l: 'VPC IP', n: (d.value.ips || []).length, u: '个' }, { i: 'lb', l: '负载均衡', n: s.value.nodebalancers, u: '个' },
    ]);
    const inst = id => d.value && findItem('instances', d.value.accountId, id);
    const nbLabel = id => (d.value && findItem('nodebalancers', d.value.accountId, id)?.label) || `#${id}`;
    const publicIp = id => (inst(id)?.ipv4 || []).find(ip => !isPrivateIp(ip));
    const st = i => STATUS[i.status] || ['off', i.status];

    async function load() {
      const sel = store.details.vpcs;
      if (!sel) return;
      loading.value = true;
      try {
        const r = await api(`/accounts/${sel.accountId}/vpcs/${sel.id}`);
        if (store.details.vpcs === sel) { fetched.value = r; error.value = ''; }
      } catch (e) { if (store.details.vpcs === sel) { error.value = e.message; toast.push({ type: 'error', title: 'VPC 加载失败', desc: e.message }); } }
      finally { loading.value = false; }
    }
    watch(() => store.details.vpcs, v => { if (v) load(); }, { immediate: true });
    watch(() => store.detailReload, () => { if (store.details.vpcs) load(); });

    const icons = { network: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="2.5" width="6" height="5" rx="1"/><rect x="2.5" y="16.5" width="6" height="5" rx="1"/><rect x="15.5" y="16.5" width="6" height="5" rx="1"/><path d="M12 7.5v4.5M5.5 16.5V12h13v4.5"/></svg>' };
    return { list, modes, store, items, sum, tot, regions, instCount, byAccount, rangeParts, accountEmail, GRADS, SUBNET_COLORS, EMPTY, icons,
      create, canCreate, createTitle, writableAccounts, eligibleRegions, metaReady, clientCheck,
      openCreate, closeCreate, pickAccount, addSubnet, removeSubnet, submitCreate, reloadRegions,
      d, s, loading, error, cols, wireXs, colorOf, headStats, inst, nbLabel, publicIp, st,
      openDetail, closeDetail, hl, rowKey, fmtDate, regionName };
  },
};
