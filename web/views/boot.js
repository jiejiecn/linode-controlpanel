import { ref, reactive, computed, watch, onMounted, onUnmounted } from 'vue';
import { api, store, toast, popconfirm, accountColor, now, copyText, loadResource } from '../common.js';
import { Icon, Modal } from '../ui.js';
import RegionPicker from '../region-picker.js';
import { regionMeta } from '../regions.js';

// ---------------------------------------------------------------------------
// Shared boot navigation state (also read by App.vue's top bar / quick button)
// ---------------------------------------------------------------------------
export const bootState = reactive({ mode: 'list', templateId: null, jobId: null, accountId: null, ts: 0 });
export function openBoot(mode = 'list', payload = {}) {
  Object.assign(bootState, { mode, templateId: null, jobId: null, accountId: null, ...payload, ts: Date.now() });
}
const initialQ = new URLSearchParams(location.search);
if (initialQ.get('tab') === 'boot') {
  const m = initialQ.get('boot');
  if (['edit', 'create', 'job'].includes(m)) {
    bootState.mode = m; bootState.templateId = initialQ.get('template'); bootState.jobId = initialQ.get('job');
  }
}

const backgroundJob = ref(null);
const OS_UI = {
  'linode/debian12': { family: 'debian', letter: 'D', label: 'Debian 12', sub: 'Debian 12 (bookworm)' },
  'linode/ubuntu24.04': { family: 'ubuntu', letter: 'U', label: 'Ubuntu 24.04 LTS', sub: 'Ubuntu 24.04 LTS' },
  'linode/rocky9': { family: 'rocky', letter: 'R', label: 'Rocky Linux 9', sub: 'Rocky Linux 9' },
  'linode/ubuntu22.04': { family: 'ubuntu', letter: 'U', label: 'Ubuntu 22.04 LTS', sub: 'Ubuntu 22.04 LTS' },
};
const STEPS = [{ key: 'create', label: '创建实例' }, { key: 'access', label: '注入凭据' }, { key: 'network', label: 'IP 与防火墙' }, { key: 'boot', label: '自动开机' }, { key: 'ready', label: '就绪' }];
const EMPTY_STATS = { total: 0, presets: 0, custom: 0, accounts: 0, usedThisMonth: 0, avgReadySeconds: null, completedJobs: 0 };
const IP_MODE_LABEL = { public_private: '公网 IPv4 + 私网', private_only: '仅私网 · 无公网 IPv4', public_only: '公网 IPv4' };
const IP_MODE_SHORT = { public_private: '公网 + 私网', private_only: '仅私网 VPC', public_only: '公网 IPv4' };
const osUiFor = osId => OS_UI[osId] || { family: 'debian', letter: 'O', label: osId || 'Unknown', sub: osId || '' };
const letterForFamily = family => ({ debian: 'D', ubuntu: 'U', rocky: 'R' }[family] || 'O');
const pad2 = n => String(n).padStart(2, '0');
const fmtMoney = n => n === null || n === undefined ? '—' : '$' + Number(n).toLocaleString('en-US', { maximumFractionDigits: 0 });
const memGb = mb => { const g = (Number(mb) || 0) / 1024; return Number.isInteger(g) ? g : g.toFixed(1); };
const parseTags = text => [...new Set(String(text || '').split(/[,，]/).map(s => s.trim()).filter(Boolean))];
const fmtTime = s => { if (!s) return '—'; const d = new Date(s); return Number.isNaN(d.getTime()) ? '—' : d.toLocaleTimeString('zh-CN', { hour12: false }); };

function resolveClientNetwork(template, options, regionId) {
  if (template.ipMode === 'public_only') return { ok: true, vpc: null, subnet: null };
  const vpcs = options?.vpcs || [];
  const pv = vpcs.find(v => String(v.id) === String(template.vpcId));
  if (!pv) return { ok: false, error: '模板引用的 VPC 不存在' };
  const ps = (pv.subnets || []).find(s => String(s.id) === String(template.subnetId));
  if (!ps) return { ok: false, error: '模板引用的子网不存在' };
  if (pv.region === regionId) return { ok: true, vpc: pv, subnet: ps };
  const rv = vpcs.find(v => v.region === regionId && v.label === pv.label);
  const rs = rv && (rv.subnets || []).find(s => s.label === ps.label);
  return rs ? { ok: true, vpc: rv, subnet: rs } : { ok: false, error: '所选区域没有匹配的同名 VPC / 子网' };
}
function clientAvailableRegions(template, options) {
  if (!template || !options) return [];
  return (options.regions || []).filter(r => resolveClientNetwork(template, options, r.id).ok).map(r => r.id);
}
function clientDefaultPattern(template, regionId, options) {
  const r = (options?.regions || []).find(x => x.id === regionId);
  return `${template?.slug || 'boot'}-${r?.short || 'reg'}-{n:02}`;
}

export default {
  name: 'BootView',
  props: ['active'],
  components: { Icon, Modal, RegionPicker },
  template: `
<div class="boot-view" :class="'bv-' + rootKind">
  <!-- ================================================================ LIBRARY -->
  <template v-if="mode === 'list'">
    <div class="pagehead">
      <div class="htitle"><div class="eyebrow"><i></i>LINODE<span class="sl">/</span><span class="cn">资源</span><span class="sl">/</span><span>BOOT TEMPLATES</span></div><h1>开机模板</h1><p>把 OS、登录方式、网络与防火墙封装成一套可复用的开机配方；选好即用，不必每次从头配置。</p></div>
      <div class="headacts"><span class="ver"><i></i>{{ stats.presets }} 套预制模板可用</span><button class="btn primary" @click="newTemplate"><Icon name="plus" size="s" />新建模板</button></div>
    </div>

    <button v-if="backgroundJob" class="bv-bgjump" @click="jumpBackground"><span class="bv-bgjump-dot"></span><span>任务 #{{ backgroundJob.number }} · {{ backgroundJob.quantity }} 台正在后台处理</span><span>查看进度 →</span></button>

    <div class="kpis">
      <div class="kpi"><div class="t"><span class="ic"><Icon name="layers" /></span>模板总数</div><div class="v">{{ stats.total }}<small>套模板</small></div><div class="bar"><i v-if="stats.presets" :style="{ width: presetPct + '%', background: '#263d32' }"></i><i v-if="stats.custom" :style="{ width: (100 - presetPct) + '%', background: '#6c95af' }"></i></div><div class="leg"><span><b style="background:#263d32"></b>预制 {{ stats.presets }} 套</span><span><b style="background:#6c95af"></b>自定义 {{ stats.custom }} 套</span></div></div>
      <div class="kpi"><div class="t"><span class="ic blue"><Icon name="key" /></span>覆盖账号</div><div class="v">{{ stats.accounts }}<small>个账号</small></div><div class="bar"><i v-for="a in accountBreakdown" :key="a.id" :style="{ width: a.pct + '%', background: a.color }"></i></div><div class="leg"><span v-for="a in accountBreakdown" :key="a.id"><b :style="{ background: a.color }"></b>{{ a.name }} {{ a.count }}</span></div></div>
      <div class="kpi"><div class="t"><span class="ic green"><Icon name="bolt" /></span>本月模板开机</div><div class="v">{{ stats.usedThisMonth }}<small>台</small><small style="color:#7b9487">来自已就绪主机</small></div><div class="bar"><i v-if="stats.usedThisMonth" style="width:100%;background:#1c946b"></i></div><div class="leg"><span><b style="background:#1c946b"></b>使用模板创建并已就绪的主机计入本月</span></div></div>
      <div class="kpi"><div class="t"><span class="ic orange"><Icon name="clock" /></span>平均开机就绪</div><div class="v">{{ stats.avgReadySeconds === null ? '—' : stats.avgReadySeconds }}<small>秒</small><small>{{ stats.completedJobs ? stats.completedJobs + ' 个已完成任务' : '尚无已完成任务' }}</small></div><div class="bar"><i v-if="stats.avgReadySeconds !== null" style="width:100%;background:#ff8a60"></i></div><div class="leg"><span>从确认创建到全部主机就绪的平均耗时</span></div></div>
    </div>

    <div class="toolbar">
      <div class="seg"><span :class="{ on: libFilter === 'all' }" @click="libFilter = 'all'">全部模板 <b>{{ stats.total }}</b></span><span :class="{ on: libFilter === 'preset' }" @click="libFilter = 'preset'">预制模板 <b>{{ stats.presets }}</b></span><span :class="{ on: libFilter === 'custom' }" @click="libFilter = 'custom'">我的模板 <b>{{ stats.custom }}</b></span></div>
      <span class="sp"></span>
      <span class="searchbox"><Icon name="search" size="xs" /><input v-model="libKeyword" class="bv-lib-search" placeholder="搜索模板、系统或组件" spellcheck="false" /></span>
      <label class="dropdown bv-acct-filter" title="按账号筛选模板"><span class="bv-filter-label">按账号</span><span class="bv-filter-div"></span><select v-model="libAccount" class="bv-lib-select" aria-label="按账号筛选模板"><option value="all">全部账号</option><option v-for="a in (libAccounts || [])" :key="a.id" :value="a.id">{{ a.name }}</option></select><svg class="cv" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M2.5 4.4L6 7.9l3.5-3.5"/></svg></label>
    </div>

    <div v-if="libErrors.length" class="alert o" style="margin-bottom:12px"><Icon name="alert" size="s" /><span>部分账号的预制模板暂未生成：{{ libErrors.map(e => e.name + '（' + e.error + '）').join('；') }}</span></div>

    <div v-if="libLoading && !libLoaded" class="bv-loading"><span class="spin-ring"></span>正在读取开机模板…</div>
    <div v-else-if="libLoaded && !filteredTemplates.length" class="empty-state" style="padding:38px 22px">
      <div class="ei"><Icon name="layers" size="l" /></div>
      <h3>{{ templates.length ? '没有符合筛选条件的模板' : '还没有开机模板' }}</h3>
      <div style="margin-bottom:14px">{{ templates.length ? '调整账号、类型或搜索关键词后再试。' : '新建一套模板，把 OS、登录方式、网络、防火墙和初始化封装起来。' }}</div>
      <button v-if="!templates.length" class="btn primary" @click="newTemplate"><Icon name="plus" size="s" />新建模板</button>
    </div>
    <div v-else class="bv-tpl-groups">
      <section v-for="g in templateGroups" :key="g.key" class="bv-acct-group" :aria-label="'账号 ' + g.label + ' 的开机模板'">
        <div class="bv-acct-head">
          <span class="bv-acct-mark" :style="{ background: g.color }" aria-hidden="true">{{ g.initial }}</span>
          <h2>{{ g.label }}</h2>
          <span class="bv-acct-kinds">预制 {{ g.presets }}<i></i>自定义 {{ g.custom }}</span>
          <span class="bv-acct-count"><b>{{ g.items.length }}</b> 套模板</span>
        </div>
        <div class="tpl-grid">
          <article v-for="t in g.items" :key="t.id" class="tpl" :class="{ preset: t.origin === 'preset' }">
            <div class="tpl-head"><span class="os" :class="osUiFor(t.osId).family">{{ osUiFor(t.osId).letter }}</span><div class="tpl-copy"><div class="tpl-title"><h3>{{ t.name }}</h3><span class="tag" :class="t.origin === 'preset' ? 'orange' : ''">{{ t.origin === 'preset' ? '预制' : '自定义' }}</span></div><p>{{ t.description || osUiFor(t.osId).sub }}</p></div></div>
            <div class="recipe">
              <div class="rc"><span class="k">ACCESS</span><b>{{ accessTitle(t) }}</b><small>{{ passwordText(t.passwordPolicy) }}</small></div>
              <div class="rc"><span class="k">IP / NETWORK</span><b>{{ ipTitle(t.ipMode) }}</b><small>{{ networkSub(t) }}</small></div>
              <div class="rc"><span class="k">FIREWALL</span><b>{{ t.labels?.firewall || '未绑定' }}</b><small>{{ firewallHint(t) }}</small></div>
              <div class="rc"><span class="k">BOOTSTRAP</span><b>{{ t.labels?.bootstrap || 'none' }}</b><small>cloud-init · 自动执行</small></div>
            </div>
            <div class="tpl-foot"><span class="acct" :class="accountClass(t.accountId)"><i></i>{{ accountName(t.accountId) }}</span><span class="usage">· 已创建 {{ t.usageCount || 0 }} 台</span><div class="tools"><span class="minibtn" title="编辑模板" @click="editTemplate(t)"><Icon name="edit" size="xs" /></span><span class="minibtn" title="复制模板" @click="cloneTemplate(t)"><Icon name="copy" size="xs" /></span><span class="usebtn" @click="useTemplate(t)">用模板创建<Icon name="arrowr" size="xs" /></span></div></div>
          </article>
        </div>
      </section>
    </div>
    <div class="footnote"><span>模板是“怎么开机”的配方，不绑定硬件大小；配置、数量（1–10 台）和区域在每次创建时决定。修改模板只影响之后新建的主机。</span><span class="mono">LINODE · BOOT TEMPLATES / {{ templates.length }} TOTAL</span></div>
  </template>

  <!-- ================================================================ EDITOR -->
  <template v-else-if="mode === 'edit'">
    <div class="pagehead">
      <span class="back" @click="backToList"><Icon name="back" size="s" /></span>
      <div class="htitle"><div class="eyebrow"><i></i>LINODE<span class="sl">/</span><span class="cn">开机模板</span><span class="sl">/</span><span>EDIT RECIPE</span></div><h1>{{ editingId ? '编辑开机模板' : '新建开机模板' }}</h1><p>把常用开机方式沉淀成可复用的模板；修改只影响之后新建的主机。</p></div>
      <div class="headacts"><span class="ver gray"><i></i>{{ editingId ? 'v' + editForm.version + ' · ' + (editingOrigin === 'preset' ? '预制模板' : '自定义') : '新模板' }}</span><button v-if="editingId && editingOrigin === 'custom'" class="btn ghost" @click="deleteCurrent"><Icon name="trash" size="s" />删除</button><button class="btn ghost" @click="backToList">取消</button><button class="btn primary" :disabled="saving || editOptionsLoading" @click="saveEdit(false)"><span v-if="saving" class="spin-ring"></span><Icon v-else name="check" size="s" />{{ saving ? '保存中' : '保存修改' }}</button></div>
    </div>
    <div v-if="editError" class="bv-error"><Icon name="alert" size="s" /><span>{{ editError }}</span></div>
    <div class="editor-grid">
      <div class="left-col">
        <section class="ed-panel ident"><div class="ident-grid">
          <div><div class="field-label"><label>模板名称</label><span class="dim mono" style="font-size:var(--fs-caption)">NAME</span></div><div class="inp name"><input v-model.trim="editForm.name" maxlength="80" placeholder="例如：Web 生产" /></div></div>
          <div><div class="field-label"><label>一句话说明</label><span class="dim mono" style="font-size:var(--fs-caption)">DESCRIPTION</span></div><div class="inp"><input v-model.trim="editForm.description" maxlength="200" placeholder="这套模板适合什么场景？" /></div></div>
          <div><div class="field-label"><label>归属账号</label><span class="dim mono" style="font-size:var(--fs-caption)">ACCOUNT</span></div><div class="inp"><select v-model="editForm.accountId" :disabled="!!editingId" @change="onEditAccountChange"><option v-for="a in store.accounts" :key="a.id" :value="a.id">{{ a.name }}</option></select></div></div>
        </div></section>

        <section class="ed-panel">
          <div class="sec-head"><span class="idx">01</span><h3>操作系统</h3><span class="sub">镜像决定内核、包管理器与初始化方式</span><span class="right" v-if="editOptions">{{ selectedOsLabel }} · {{ selectedOsVersion }} · <span class="mono" style="font-size:var(--fs-caption)">{{ editForm.osId }}</span></span></div>
          <div class="os-picker">
            <div v-for="o in (editOptions?.os || [])" :key="o.id" class="os-opt" :class="{ on: editForm.osId === o.id }" @click="editForm.osId = o.id"><span class="os" :class="o.family">{{ letterForFamily(o.family) }}</span><div><b>{{ o.label }}</b><small>{{ o.version }} · 官方镜像</small></div><span class="selected"><Icon name="check" size="xs" /></span></div>
          </div>
        </section>

        <div class="two">
          <section class="ed-panel access-sec">
            <div class="sec-head"><span class="idx">02</span><h3>访问与凭据</h3><span class="sub">登录这台主机的方式</span><span class="right">root@</span></div>
            <div class="fieldcaps">SSH 密钥 <span style="color:#1a775a;font-weight:600">· {{ editForm.sshKeyIds.length }} 把已选择</span></div>
            <div class="chipsrow"><span v-for="k in (editOptions?.sshKeys || [])" :key="k.id" class="keychip" :class="{ on: editForm.sshKeyIds.includes(String(k.id)) }" @click="toggleKey(k.id)"><span v-if="editForm.sshKeyIds.includes(String(k.id))" class="tick">✓</span>{{ k.label }}</span><span v-if="editOptions && !editOptions.sshKeys.length" class="addchip">此账号还没有 SSH 密钥，请改用自动生成密码</span></div>
            <div class="fieldcaps">平台 SSH 公钥 <span style="color:#1a775a;font-weight:600">· {{ editForm.credentialKeyIds.length }} 把已选择</span></div>
            <div class="chipsrow"><span v-for="k in (editOptions?.credentialSshKeys || [])" :key="k.id" class="keychip" :class="{ on: editForm.credentialKeyIds.includes(String(k.id)), dis: k.status !== 'active' && !editForm.credentialKeyIds.includes(String(k.id)) }" @click="toggleCredentialKey(k.id)"><span v-if="editForm.credentialKeyIds.includes(String(k.id))" class="tick">✓</span>{{ k.name }}<small v-if="k.status !== 'active'" style="margin-left:4px;opacity:.7">已停用</small></span><span v-if="editOptions && !(editOptions.credentialSshKeys || []).length" class="addchip">暂无平台公钥，可到「凭据」上传</span></div>
            <div class="fieldcaps">root 密码策略</div>
            <div class="pw-opts">
              <div class="pw-opt" :class="{ on: editForm.passwordPolicy === 'disabled' }" @click="editForm.passwordPolicy = 'disabled'"><span class="radio"></span><div><b>禁用密码登录</b><small>只允许已选 SSH 密钥</small></div></div>
              <div class="pw-opt" :class="{ on: editForm.passwordPolicy === 'generate' }" @click="editForm.passwordPolicy = 'generate'"><span class="radio"></span><div><b>自动生成 root 密码</b><small>创建后一次性查看</small></div></div>
            </div>
            <div class="mini-note"><i></i><span>密码不会明文保存在模板中；如选择自动生成，只在创建完成时显示一次，并加密写入本机凭据保险箱。</span></div>
          </section>
          <section class="ed-panel net-sec">
            <div class="sec-head"><span class="idx">03</span><h3>网络与 IP</h3><span class="sub">公网可达性与 VPC 归属</span></div>
            <div class="ip-opts">
              <div v-for="m in IP_MODES" :key="m.id" class="ip-opt" :class="{ on: editForm.ipMode === m.id }" @click="setEditIpMode(m.id)"><span class="radio"></span>{{ m.label }}</div>
            </div>
            <div class="netfields">
              <div class="mini-field"><label>VPC</label><div class="inp"><select v-model="editForm.vpcId" :disabled="editForm.ipMode === 'public_only'" @change="onEditVpcChange"><option value="">未选择</option><option v-for="v in (editOptions?.vpcs || [])" :key="v.id" :value="v.id">{{ v.label }} · {{ v.region }}</option></select></div></div>
              <div class="mini-field"><label>子网</label><div class="inp"><select v-model="editForm.subnetId" :disabled="editForm.ipMode === 'public_only' || !editSubnets.length"><option value="">未选择</option><option v-for="s in editSubnets" :key="s.id" :value="s.id">{{ s.label }} · {{ s.ipv4 }}</option></select></div></div>
            </div>
            <div class="mini-note"><i></i><span>私有 IP 使用 VPC / 子网；创建时会按所选区域自动匹配同名 VPC 与同名子网。公网 IPv4 从区域地址池分配。</span></div>
          </section>
        </div>

        <div class="two">
          <section class="ed-panel">
            <div class="sec-head"><span class="idx">04</span><h3>防火墙</h3><span class="sub">随主机一起创建并自动绑定</span></div>
            <div class="fw-card"><span class="shieldbox"><Icon name="shield" size="s" /></span><div class="fw-copy"><select v-model="editForm.firewallId" class="bv-inline-select"><option value="">请选择防火墙</option><option v-for="f in (editOptions?.firewalls || [])" :key="f.id" :value="f.id">{{ f.label }}{{ f.status !== 'enabled' ? '（已停用）' : '' }}</option></select><p>{{ editPreview.firewallSub }}</p></div><span class="fw-arrow">已归属账号</span></div>
          </section>
          <section class="ed-panel">
            <div class="sec-head"><span class="idx">05</span><h3>初始化与标签</h3><span class="sub">cloud-init 会以 root 身份执行</span></div>
            <div class="initgrid">
              <div class="scriptbox"><span class="code"><Icon name="terminal" size="s" /></span><div style="min-width:0;flex:1"><select v-model="editForm.bootstrapId" class="bv-inline-select bv-script-select"><option v-for="s in (editOptions?.scripts || [])" :key="s.id" :value="s.id">{{ s.label }}</option></select><small>{{ editPreview.bootstrapSub }}</small></div></div>
              <div class="mini-field"><label>默认标签（逗号分隔）</label><div class="inp"><input v-model="editForm.tagsText" placeholder="role:web, managed:lumen" spellcheck="false" /></div></div>
            </div>
          </section>
        </div>
        <section class="ed-panel checks-panel">
          <div class="sec-head"><span class="idx" style="background:#e8f4ee;color:#1a8060">✓</span><h3>可用性与检查</h3><span class="sub">{{ editOptionsLoading ? '正在读取账号资源…' : '保存后会再次校验引用资源与权限' }}</span><span class="right">模板 v{{ editForm.version || 1 }}</span></div>
          <div class="checks">
            <div class="chk"><span class="okc"><Icon name="check" size="xs" /></span><div><small>操作系统</small><b>{{ editPreview.osLabel }} · 官方镜像</b><span class="sub">{{ editPreview.osSub }}</span></div></div>
            <div class="chk"><span class="okc"><Icon name="check" size="xs" /></span><div><small>凭据与权限</small><b>{{ editPreview.keysShort }}</b><span class="sub">{{ editPreview.passwordLabel }}</span></div></div>
            <div class="chk"><span class="okc"><Icon name="check" size="xs" /></span><div><small>网络与防火墙</small><b>{{ editPreview.networkShort }}</b><span class="sub">{{ editPreview.firewallSub }}</span></div></div>
          </div>
          <div class="regionrow"><span class="lbl">AVAILABLE REGIONS</span><span v-for="r in editPreview.regionChips" :key="r.id" class="rg">{{ r.label }} {{ r.id }}</span><span v-if="!editPreview.regionChips.length" class="more">选择可用网络与防火墙后显示</span></div>
        </section>
      </div>

      <aside class="preview">
        <div class="pv-head"><span>实时预览</span><span class="live">LIVE RECIPE</span></div>
        <div class="pv-id"><span class="os" :class="editPreview.family">{{ editPreview.letter }}</span><div><h2>{{ editForm.name || '未命名模板' }}</h2><p>{{ editForm.description || '为这套开机配方写一句说明' }}</p></div></div>
        <div class="pv-label">开机配方 <span>5 COMPONENTS</span></div>
        <div class="ingrid">
          <div class="ing"><span class="num">01</span><div><small>操作系统</small><b>{{ editPreview.osLabel }} <em>{{ editPreview.osVersion }}</em></b></div></div>
          <div class="ing"><span class="num">02</span><div><small>访问与凭据</small><b>{{ editPreview.keysLabel }} <em>· {{ editPreview.passwordLabel }}</em></b></div></div>
          <div class="ing"><span class="num">03</span><div><small>网络与 IP</small><b>{{ editPreview.networkLabel }} <em v-if="editPreview.networkSubShort">· {{ editPreview.networkSubShort }}</em></b></div></div>
          <div class="ing"><span class="num">04</span><div><small>防火墙</small><b>{{ editPreview.firewallLabel }} <em>· {{ editPreview.firewallSummary }}</em></b></div></div>
          <div class="ing"><span class="num">05</span><div><small>初始化与标签</small><b>{{ editPreview.bootstrapLabel }} <em>· {{ editPreview.tagsLabel }}</em></b></div></div>
        </div>
        <div class="pv-next"><div class="pv-label">创建时再选择 <span>AT BOOT TIME</span></div><div class="nextrow"><div class="nextcell"><small>硬件配置</small><b>按需选择</b></div><div class="nextcell"><small>数量</small><b>1–10 台</b></div><div class="nextcell"><small>区域</small><b>按需选择</b></div></div></div>
        <div class="pv-note"><Icon name="info" size="xs" /><span>保存后，模板会立即出现在开机模板库与快速创建主机中。已创建的主机不受影响。</span></div>
        <button class="pv-create" :disabled="saving || editOptionsLoading" @click="saveEdit(true)"><Icon name="bolt" size="s" />用此模板创建<Icon name="arrowr" size="s" /></button>
        <div class="pv-mini"><b>无需重复配置：</b>OS、登录方式、IP、防火墙、初始化会一起生效</div>
      </aside>
    </div>
    <div class="footnote"><span>模板是“怎么开机”的配方，不绑定硬件大小；配置、数量和区域在每次创建时决定。修改模板只影响之后新建的主机。</span><span class="mono">LINODE · EDIT RECIPE / v{{ editForm.version || 1 }}</span></div>
  </template>

  <!-- ================================================================ QUICK CREATE -->
  <template v-else-if="mode === 'create'">
    <div class="pagehead">
      <div class="htitle"><div class="eyebrow"><i></i>LINODE<span class="sl">/</span><span class="cn">快速创建</span><span class="sl">/</span><span>QUICK PROVISION</span></div><h1>快速创建主机</h1><p>选一套开机模板，确认配置和区域，在右侧调整开机数量；一次确认，自动开机。</p></div>
      <div class="headacts"><span class="head-badge"><span class="dot"></span>快速模式 · 无需逐台配置</span><span class="ver"><i></i>1 次确认 · {{ createState.quantity }} 台开机</span></div>
    </div>

    <div v-if="createError" class="bv-error"><Icon name="alert" size="s" /><span>{{ createError }}</span></div>
    <div v-if="!templates.length && !libLoading" class="empty-state" style="padding:40px 22px"><div class="ei"><Icon name="layers" size="l" /></div><h3>还没有可用的开机模板</h3><div style="margin-bottom:14px">先创建一套模板，再回来快速创建主机。</div><button class="btn primary" @click="newTemplate"><Icon name="plus" size="s" />新建模板</button></div>
    <div v-else class="create-grid">
      <div class="flow">
        <section class="step-panel">
          <div class="stephead"><span class="stepno">01</span><h2>选择开机模板</h2><span class="desc">模板已经封装了 OS、登录方式、IP 策略、防火墙与初始化</span><span class="rightlink" @click="backToList">管理模板<Icon name="arrowr" size="xs" /></span></div>
          <div class="bv-accountbar"><span class="bv-accountbar-label">模板归属</span><button v-for="a in createAccounts" :key="a.id" :class="{ on: createState.accountId === a.id }" @click="pickAccount(a.id)"><i :style="{ background: accountColor(a.id) }"></i>{{ a.name }}<b>{{ countForAccount(a.id) }}</b></button><span class="bv-accountbar-note">模板与账号内的 SSH 密钥、VPC、防火墙绑定</span></div>
          <div class="tpl-pick">
            <div v-for="t in createAccountTemplates" :key="t.id" class="tp" :class="{ on: createState.templateId === t.id }" @click="pickTemplate(t)">
              <span class="checkdot"><Icon name="check" size="xs" /></span>
              <div class="toprow"><span class="os" :class="osUiFor(t.osId).family">{{ osUiFor(t.osId).letter }}</span><div class="tp-copy"><b>{{ t.name }}</b><span class="os-sub">{{ osUiFor(t.osId).sub }}</span></div></div>
              <div class="tp-meta"><span>{{ accessTitle(t) }}</span><span class="sep">·</span><span>{{ ipTitleShort(t.ipMode) }}</span></div>
            </div>
            <div v-if="!createAccountTemplates.length" class="bv-no-tpl">这个账号还没有模板，<a @click="newTemplate">新建一套模板</a>。</div>
          </div>
        </section>
        <section class="step-panel">
          <div class="stephead"><span class="stepno">02</span><h2>选择配置</h2><span class="desc">硬件规格与磁盘容量；同一模板可以搭配不同配置</span><span class="rightlink" @click="selectConfig('custom')">自定义配置<Icon name="arrowr" size="xs" /></span></div>
          <div class="cfg-pick">
            <div v-for="c in (createOptions?.configs || [])" :key="c.id" class="cfg" :class="{ on: createState.configId === c.id, custom: c.isCustom }" @click="selectConfig(c.id)">
              <span class="cfg-radio"></span><div class="cline"><span class="cname">{{ c.name }}</span><span v-if="c.badge" class="rec">{{ c.badge }}</span></div>
              <div v-if="!c.isCustom" class="spec">{{ c.vcpus }} <small>vCPU</small> · {{ memGb(c.memoryMb) }} <small>GB</small></div><div v-else class="spec">自由设定</div>
              <div class="detail">{{ !c.isCustom ? c.description + (c.priceMonthly != null ? ' · $' + c.priceMonthly + '/月' : '') : 'vCPU / 内存 / 磁盘 / 流量' }}</div>
            </div>
          </div>
          <div v-if="createState.configId === 'custom'" class="bv-custom-type"><span>选择 Linode 实例规格</span><select v-model="createState.customTypeId" class="bv-inline-native" @change="onCustomTypeChange"><option v-for="t in (createOptions?.types || [])" :key="t.id" :value="t.id">{{ t.label }} · {{ t.vcpus }} vCPU / {{ memGb(t.memoryMb) }} GB / {{ t.diskGb }} GB{{ t.priceMonthly != null ? ' · $' + t.priceMonthly + '/月' : '' }}</option></select></div>
        </section>
        <section class="step-panel">
          <div class="stephead"><span class="stepno">03</span><h2>选择区域</h2><span class="desc">区域决定延迟与库存；每台主机将在所选区域按顺序自动编号</span></div>
          <div v-if="createRegionChoices.length" class="regionpick">
            <RegionPicker :model-value="createState.regionId" :regions="createRegionChoices" badge="模板可用" hint="仅显示当前模板可用的地域；地域创建后不可更改。切换大区不会改变已选地域。" @update:model-value="pickRegion" />
          </div>
          <div v-else class="bv-no-region">该模板的网络方案暂无可解析的可用区域，请更换模板或检查账号的 VPC / 子网。</div>
        </section>
        <section class="auto-strip">
          <div class="auto-head"><span class="bolt"><Icon name="bolt" size="xs" /></span><span><b>一次确认，剩下交给平台。</b> 不用逐台选镜像，也不需要创建后再手动 Boot。</span><span class="r">模板的 5 类组件会自动应用到每一台</span></div>
          <div class="autosteps">
            <div class="astep"><span class="an">1</span><div><b>创建实例</b><small>配置 × {{ createState.quantity }} 台</small></div></div><span class="aarrow">→</span>
            <div class="astep"><span class="an">2</span><div><b>注入访问凭据</b><small>SSH 密钥 / 随机密码</small></div></div><span class="aarrow">→</span>
            <div class="astep"><span class="an">3</span><div><b>分配 IP 与防火墙</b><small>公网 / 私网 + 策略</small></div></div><span class="aarrow">→</span>
            <div class="astep"><span class="an">4</span><div><b>自动开机</b><small>提交 cloud-init</small></div></div><span class="aarrow">→</span>
            <div class="astep final"><span class="an">✓</span><div><b>就绪可用</b><small>直接 SSH 登录</small></div></div>
          </div>
          <div class="auto-foot"><Icon name="info" size="xs" />每台主机会自动带上模板的默认标签；创建记录写入操作日志。</div>
          <div class="auto-trust"><span><i>✓</i>凭据加密传输</span><span><i>✓</i>提交后自动开机</span><span><i>✓</i>失败可单台重试</span><span><i>✓</i>完整写入操作日志</span></div>
        </section>
      </div>

      <aside class="checkout">
        <div class="co-head"><b>本次开机</b><span class="ready"><i></i>READY TO LAUNCH</span></div>
        <template v-if="selectedTemplate">
          <div class="co-tpl"><span class="os" :class="osUiFor(selectedTemplate.osId).family">{{ osUiFor(selectedTemplate.osId).letter }}</span><div class="copy"><small>开机模板 / BOOT TEMPLATE</small><h2>{{ selectedTemplate.name }}</h2><p>{{ selectedTemplate.description || osUiFor(selectedTemplate.osId).sub }}</p></div><span class="tag orange">{{ selectedTemplate.origin === 'preset' ? '预制' : '自定义' }}</span></div>
          <div class="co-acct"><span class="acct" :class="accountClass(selectedTemplate.accountId)"><i></i>{{ accountName(selectedTemplate.accountId) }}</span><span>·</span><span>{{ createOptions?.account?.email || '' }}</span><span class="ok" :class="{ bad: preflight && !preflight.ok }">{{ preflight?.ok ? '✓ 配置与权限已校验' : preflight ? '请检查下方提示' : '正在校验…' }}</span></div>
          <div class="co-recipe">
            <div class="corow"><span class="no">01</span><span class="cl">配置</span><b>{{ activeConfig?.name || '—' }}</b><em v-if="activeConfig">{{ activeConfig.vcpus }} vCPU · {{ memGb(activeConfig.memoryMb) }} GB · {{ activeConfig.diskGb }} GB NVMe</em></div>
            <div class="corow"><span class="no">02</span><span class="cl">区域</span><b>{{ createRegion?.label || '—' }} <small>{{ createRegion?.country ? createRegion.country + ' · ' : '' }}{{ createRegion?.id || '' }}</small></b><em>{{ createRegion ? (createRegion.preferredRegion ? '推荐区域 · 模板可用' : '可用区域') : '请选择区域' }}</em></div>
          </div>
          <div class="co-qtyrow">
            <div class="qcp"><b>开机数量</b><small>范围 1–10 台 · 自动并发开机</small></div>
            <div class="co-qtyctrl">
              <button type="button" class="co-qbtn minus" :disabled="createState.quantity <= 1" aria-label="减少开机数量" @click="changeQty(-1)">−</button>
              <span class="co-qnum">{{ createState.quantity }}<small>台</small></span>
              <button type="button" class="co-qbtn plus" :disabled="createState.quantity >= 10" aria-label="增加开机数量" @click="changeQty(1)">＋</button>
              <span class="co-qrange">1–10</span>
            </div>
          </div>
          <div class="co-access">
            <div class="capline"><span class="k">访问</span><span class="v">{{ summaryAccess }}</span><button type="button" class="bk-edit" @click="openKeyPicker"><Icon name="key" size="xs" />更改</button></div>
            <div class="capline"><span class="k">网络</span><span class="v">{{ summaryNetwork }}</span></div>
            <div class="capline"><span class="k">防火墙</span><span class="v">{{ summaryFirewall }}</span></div>
          </div>
          <div class="co-naming">
            <div class="field-label"><label>命名规则</label><span>EDITABLE</span></div>
            <div class="naming"><input class="bv-naming-input" :value="createState.namingPattern" spellcheck="false" placeholder="web-prod-tyo-{n:02}" @input="onNamingInput" /></div>
            <div class="co-names">{{ namesPreview.length ? namesPreview.join(' · ') : '输入命名规则后预览主机名' }}</div>
          </div>
          <div class="co-checks">
            <div v-for="c in summaryChecks" :key="c.id" class="cocheck" :class="{ bad: c.state === 'fail' }"><b><i>{{ c.state === 'ok' ? '✓' : c.state === 'info' ? 'i' : '!' }}</i>{{ c.label }}</b><small>{{ c.detail }}</small></div>
          </div>
          <div v-if="preflightErrors.length" class="bv-pre-errors"><Icon name="alert" size="xs" /><div><span v-for="(e, i) in preflightErrors.slice(0, 3)" :key="i">{{ e }}</span></div></div>
          <div class="co-preview">
            <div class="field-label"><label>即将创建</label><span>{{ createState.quantity }} HOSTS · QUEUED</span></div>
            <div class="hostlist"><div v-for="(n, i) in namesPreview" :key="i" class="hrow"><span class="hi">{{ pad2(i + 1) }}</span><span class="hn">{{ n }}</span><span class="hs"><i></i>{{ selectedTemplate.ipMode === 'private_only' ? '私网 IP 待分配' : '公网 IPv4 待分配' }}</span></div><div v-if="!namesPreview.length" class="bv-no-preview">提交前将在这里预览 {{ createState.quantity }} 台主机名</div></div>
          </div>
          <div class="co-cost"><div><small>估算费用 · 按 {{ createState.quantity }} 台计算</small><b>{{ costLabel }}<span v-if="costLabel !== '—'">/ 月</span></b></div><div class="cost-side">{{ activeConfig?.name || '' }} {{ activeConfig?.priceMonthly != null ? fmtMoney(activeConfig.priceMonthly) + ' / 台 / 月' : '' }}<br>按小时计费，可随时释放</div></div>
          <button class="co-cta" :disabled="!canSubmit" @click="submitCreate"><span v-if="submitting" class="spin-ring"></span><Icon v-else name="bolt" size="s" />{{ submitting ? '正在创建…' : '创建并开机 ' + createState.quantity + ' 台' }}<Icon v-if="!submitting" name="arrowr" size="s" /></button>
          <div class="co-foot">创建即开机，无需再手动 Boot · 完成后自动出现在「云主机」列表</div>
        </template>
        <div v-else class="bv-checkout-empty">{{ createOptionsLoading ? '正在读取账号资源…' : '请选择一套开机模板' }}</div>
      </aside>
    </div>
    <div class="footnote"><span>创建前会再次校验配额、区域与名称；估算费用以实际账单为准。可离开此页面，任务会继续在后台执行。</span><span class="mono">LINODE · QUICK PROVISION / {{ createState.quantity }} HOSTS</span></div>
  </template>

  <!-- ================================================================ JOB -->
  <template v-else-if="mode === 'job'">
    <div class="pagehead">
      <span class="back" @click="backToList"><Icon name="back" size="s" /></span>
      <div class="htitle"><div class="eyebrow"><i></i>LINODE<span class="sl">/</span><span class="cn">快速创建</span><span class="sl">/</span><span>{{ job ? 'BOOT JOB #' + job.number : 'BOOT JOB' }}</span></div><h1>{{ jobTitle }}</h1><p>{{ jobSubtitle }}</p></div>
      <div class="headacts" v-if="job">
        <template v-if="jobActive"><span class="ver"><i></i>进行中 · 已用 {{ displayElapsed }} 秒</span><button class="btn ghost" @click="backgroundRun">后台运行</button><button class="btn primary" @click="goInstances">查看云主机<Icon name="arrowr" size="s" /></button></template>
        <template v-else-if="job.status === 'completed'"><span class="ver good"><i></i>全部就绪 · 总耗时 {{ displayElapsed }} 秒</span><button class="btn ghost" @click="openAnother">再开一批</button><button class="btn primary" @click="goInstances">查看云主机<Icon name="arrowr" size="s" /></button></template>
        <template v-else><span class="ver"><i></i>{{ job.status === 'partial' ? '部分完成' : '创建失败' }} · {{ countOf('failed') }} 台失败</span><button class="btn ghost" @click="openAnother">再开一批</button><button class="btn primary" @click="goInstances">查看云主机<Icon name="arrowr" size="s" /></button></template>
      </div>
    </div>
    <div v-if="jobLoading && !job" class="bv-loading"><span class="spin-ring"></span>正在读取开机任务…</div>
    <div v-else-if="jobError && !job" class="empty-state" style="padding:40px 22px"><div class="ei"><Icon name="alert" size="l" /></div><h3>开机任务读取失败</h3><div style="margin-bottom:14px">{{ jobError }}</div><button class="btn" @click="retryLoadJob"><Icon name="refresh" size="s" />重试</button></div>
    <template v-else-if="job">
      <div class="kpis">
        <div class="kpi" v-for="(k, i) in jobKpis" :key="i"><div class="t"><span class="ic" :class="k.tone"><Icon :name="k.icon" /></span>{{ k.label }}</div><div class="v">{{ k.value }}<small v-if="k.small" :style="k.smallStyle || {}">{{ k.small }}</small></div><div class="bar" v-if="k.bar"><i v-for="(seg, si) in k.bar" :key="si" :style="{ width: seg.w + '%', background: seg.color }"></i></div><div class="leg" v-if="k.leg"><span v-for="(seg, si) in k.leg" :key="si"><b :style="{ background: seg.color }"></b>{{ seg.label }}</span></div></div>
      </div>
      <div class="queue-grid">
        <section class="jobs-card" :class="{ done: job.status === 'completed' }">
          <div class="jobs-head"><span class="hi" :style="doneHeadStyle"><Icon :name="job.status === 'completed' ? 'check' : 'bolt'" size="s" /></span><h2>批量创建与开机</h2><span class="sub">任务 #boot-{{ job.number }} · {{ job.accountName }} · {{ job.templateName }}</span><span class="r">{{ jobActive ? '已运行 ' : '全部完成 · ' }}<b>{{ displayElapsed }}s</b></span></div>
          <div class="progressbar"><div class="pbar"><i :style="{ width: percentReady + '%' }"></i></div><div class="pt"><b>{{ readyCount }} / {{ job.quantity }}</b> 已就绪 · {{ jobProgressText }}</div></div>
          <div class="job-list">
            <div v-for="h in job.hosts" :key="h.index" class="job" :class="{ done: h.status === 'ready', active: h.status === 'running', failed: h.status === 'failed' }">
              <div class="job-top">
                <span class="jnum"><Icon v-if="h.status === 'ready'" name="check" size="xs" /><template v-else>{{ pad2(h.index + 1) }}</template></span>
                <span class="jname">{{ h.name }}</span><span class="jmeta">{{ job.configName }} · {{ job.config?.vcpus }} vCPU · {{ memGb(job.config?.memoryMb) }} GB</span>
                <span class="jip"><template v-if="h.publicIPv4 || h.privateIPv4"><template v-if="h.publicIPv4">{{ h.publicIPv4 }} <span class="sep">·</span> </template><span class="private">{{ h.privateIPv4 || '—' }}</span></template><span v-else class="pending">{{ hostPending(h) }}</span></span>
                <span class="pill" :class="hostPillClass(h)"><span v-if="h.status === 'running'" class="spin"></span><i v-else></i>{{ hostStatusLabel(h) }}</span>
              </div>
              <div class="stages">
                <template v-for="(st, si) in STEPS" :key="st.key">
                  <span class="st" :class="h.steps[st.key]"><span class="mark"><Icon v-if="h.steps[st.key] === 'done'" name="check" size="xs" /><span v-else-if="h.steps[st.key] === 'active'" class="dots"><i></i><i></i><i></i></span><template v-else-if="h.steps[st.key] === 'failed'">!</template><template v-else>{{ si + 1 }}</template></span>{{ st.label }}</span>
                  <span v-if="si < STEPS.length - 1" class="sl" :class="{ done: h.steps[st.key] === 'done' }"></span>
                </template>
              </div>
              <div v-if="h.status === 'failed'" class="bv-host-extra error"><span><Icon name="alert" size="xs" />{{ h.error || '创建失败' }}</span><button class="btn sm ghost" @click="retryHost(h)">重试此主机</button></div>
              <div v-else-if="h.status === 'ready' && h.hasPassword && !h.passwordRevealedAt" class="bv-host-extra"><span>root 密码已随机生成并加密保存</span><button class="btn sm ghost" @click="revealHostPassword(h)"><Icon name="key" size="xs" />查看密码（仅一次）</button></div>
            </div>
          </div>
          <div class="jobs-foot"><span class="l"><Icon :name="job.status === 'completed' ? 'check' : 'info'" size="xs" />{{ jobFootText }}</span><span>已写入「操作日志」</span></div>
        </section>

        <aside class="job-side" :class="{ done: job.status === 'completed' }">
          <div class="side-kicker"><b>{{ jobActive ? '本次开机' : '开机结果' }}</b><span>JOB #BOOT-{{ job.number }}</span></div>
          <div class="progress-hero">
            <div class="ring" :style="{ background: ringBackground }"><div class="rc"><b>{{ readyCount }}/{{ job.quantity }}</b><span>已就绪</span></div></div>
            <div class="pg-copy"><b>{{ heroTitle }}</b><p>{{ heroText }}</p><span class="eta" :style="etaStyle"><i :style="etaDotStyle"></i>{{ heroEta }}</span></div>
          </div>
          <div class="job-tpl"><span class="os" :class="osUiFor(job.os?.id).family">{{ osUiFor(job.os?.id).letter }}</span><div><h2>{{ job.templateName }}</h2><p>{{ selectedTemplateDescription }}</p></div></div>
          <div class="side-rows">
            <div class="srow"><span class="k">配置</span><span class="v">{{ job.configName }} <small>{{ job.config?.vcpus }} vCPU · {{ memGb(job.config?.memoryMb) }} GB · {{ job.config?.diskGb }} GB</small></span><span class="r">× {{ job.quantity }}</span></div>
            <div class="srow"><span class="k">区域</span><span class="v">{{ job.regionLabel }} <small>{{ job.regionId }}</small></span><span class="r">{{ jobActive ? 'LIVE' : (job.status === 'completed' ? 'READY' : 'CHECK') }}</span></div>
            <div class="srow"><span class="k">命名</span><span class="v mono" style="font-size:var(--fs-caption)">{{ job.namingPattern }}</span><span class="r">{{ job.quantity }} 台</span></div>
            <div class="srow" v-if="job.status === 'completed'"><span class="k">公网 IP</span><span class="v mono" style="font-size:var(--fs-caption)">{{ job.hosts.filter(h => h.publicIPv4).map(h => h.publicIPv4)[0] || '—' }}<template v-if="job.hosts.filter(h => h.publicIPv4).length > 1"> – {{ job.hosts.filter(h => h.publicIPv4).slice(-1)[0].publicIPv4 }}</template></span><span class="r">{{ job.hosts.filter(h => h.publicIPv4).length }} 个</span></div>
            <div class="srow"><span class="k">账号</span><span class="v">{{ job.accountName }} <small>· {{ job.passwordPolicy === 'disabled' ? 'SSH 密钥登录' : 'root 密码已生成' }}</small></span><span class="r">LIVE</span></div>
          </div>
          <div class="side-access">
            <div class="line"><span class="dot"></span><b>{{ sshSummary }}</b><small>· {{ passwordText(job.passwordPolicy) }}</small></div>
            <div class="line"><span class="dot"></span><b>{{ ipTitle(job.ipMode) }}</b><small v-if="job.vpcLabel">· {{ job.vpcLabel }} / {{ job.subnetLabel }}</small></div>
            <div class="line"><span class="dot"></span><b>{{ job.firewallLabel }}</b><small>· 随主机自动绑定</small></div>
            <div class="line"><span class="dot"></span><b>{{ job.bootstrapLabel }}</b><small>· cloud-init</small></div>
          </div>
          <div class="side-foot-lock" :class="{ ok: job.status === 'completed' }"><Icon :name="job.status === 'completed' ? 'check' : 'info'" size="xs" /><span>{{ sideNote }}</span></div>
          <div class="side-actions">
            <button class="side-primary" @click="goInstances">{{ job.status === 'completed' ? '查看这 ' + job.quantity + ' 台云主机' : '查看云主机' }} <span>→</span></button>
            <button v-if="job.status === 'completed'" class="side-secondary" @click="openAnother">用同一模板再开一批 <span>→</span></button>
            <button v-else-if="!jobActive && countOf('failed')" class="side-secondary" @click="retryAllFailed"><Icon name="refresh" size="xs" />重试失败的 {{ countOf('failed') }} 台主机</button>
            <div class="side-small">{{ job.status === 'completed' ? '创建记录已保存 · 随时可以再次使用这套模板' : jobActive ? '页面可安全关闭；任务在后台继续' : '失败主机可单独重试，不会重复创建已有实例' }}</div>
          </div>
        </aside>
      </div>
      <div class="footnote"><span>{{ job.status === 'completed' ? '全部 ' + job.quantity + ' 台主机已完成开机校验，可直接登录使用；模板仍可继续复用。' : '任务进度来自服务端真实状态；离开或刷新页面不会中断已经开始的创建流程。' }}</span><span class="mono">LINODE · BOOT JOB / {{ job.status.toUpperCase() }}</span></div>
    </template>
  </template>

  <Modal :show="reveal.show" title="生成的 root 密码" :sub="reveal.name" icon="key" :width="540" @close="closeReveal">
    <div class="bv-password-box"><code>{{ reveal.password }}</code><button class="btn sm" @click="copyPassword"><Icon name="copy" size="xs" />复制</button></div>
    <div class="bv-password-note"><Icon name="alert" size="xs" /><span>密码只显示这一次；关闭后无法再次查看，请立即保存到安全的位置。</span></div>
    <template #footer><button class="btn p" @click="closeReveal">我已保存，关闭</button></template>
  </Modal>
  <Teleport to="body">
    <div v-if="keyPicker.show" class="bv-keypick-mask" @mousedown.self="closeKeyPicker">
      <aside class="bv-keypick" aria-label="选择 SSH 密钥">
        <div class="kp-head"><div><div class="kp-eyebrow"><i></i>ACCESS<span class="sl">/</span><span class="cn">访问凭据</span><span class="sl">/</span>SSH KEYS</div><div class="kp-title"><div><h2>选择 SSH 密钥</h2><p>将公钥注入本次创建的 {{ createState.quantity }} 台主机，可多选。</p></div><button type="button" class="kp-x" title="关闭" @click="closeKeyPicker"><Icon name="x" size="s" /></button></div></div></div>
        <div class="kp-body">
          <div class="kp-tplnote"><span class="os" :class="osUiFor(selectedTemplate?.osId).family">{{ osUiFor(selectedTemplate?.osId).letter }}</span><span>模板 <b>{{ selectedTemplate?.name }}</b> 默认使用 <b>{{ templateDefaultLabel }}</b></span><span class="right"><Icon name="lock" size="xs" />不写回模板</span></div>
          <label class="kp-search"><Icon name="search" size="xs" /><input v-model="keyPicker.search" spellcheck="false" placeholder="搜索名称、备注或指纹" /></label>
          <div class="kp-filters"><span class="on">适用于{{ accountName(createState.accountId) }} <b>{{ (createOptions?.credentialSshKeys || []).filter(k => k.status === 'active').length + (createOptions?.sshKeys || []).length }}</b></span><span class="right">停用项不可选</span></div>
          <div class="kp-list">
            <div class="kp-section"><span>平台凭据 <b>{{ pickerPlatformKeys.length }}</b></span><small>来自凭据中心</small><button type="button" @click="uploadFromPicker"><Icon name="plus" size="xs" />上传新密钥</button></div>
            <div v-for="k in pickerPlatformKeys" :key="'p' + k.id" class="kp-row" :class="{ on: pickerDraft.credentialKeyIds.includes(k.id), disabled: k.status !== 'active' }" @click="togglePickerPlatform(k)">
              <span class="kp-cb" :class="{ on: pickerDraft.credentialKeyIds.includes(k.id) }"><Icon v-if="pickerDraft.credentialKeyIds.includes(k.id)" name="check" size="xs" /></span>
              <div class="kp-key"><span class="kp-mark ssh"><Icon name="key" size="s" /></span><div class="kp-copy"><div class="kp-name"><b>{{ k.name }}</b><span v-if="templateUsesPlatform(k.id)" class="kp-def">模板默认</span><span class="kp-alg">{{ platformAlg(k) }}</span></div><small>{{ k.fingerprint }} · {{ k.description || '来自凭据中心' }}</small></div></div>
              <div class="kp-meta"><b>{{ k.status === 'active' ? '平台凭据' : '已停用' }}</b><small>{{ k.keyBits }} bit · {{ k.curve || 'OpenSSH' }}</small></div>
            </div>
            <div v-if="!(createOptions?.credentialSshKeys || []).length" class="kp-empty"><Icon name="key" size="s" /><div><b>还没有平台 SSH 公钥</b><span>上传 .pub 文件后，会立即出现在这里并可用于本次创建。</span></div><button type="button" class="btn sm" @click="uploadFromPicker"><Icon name="plus" size="xs" />上传</button></div>
            <div class="kp-section" v-if="pickerLegacyKeys.length"><span>Linode 账号密钥 <b>{{ pickerLegacyKeys.length }}</b></span><small>随账号同步</small></div>
            <div v-for="k in pickerLegacyKeys" :key="'l' + k.id" class="kp-row legacy" :class="{ on: pickerDraft.sshKeyIds.includes(String(k.id)) }" @click="togglePickerLegacy(k)">
              <span class="kp-cb" :class="{ on: pickerDraft.sshKeyIds.includes(String(k.id)) }"><Icon v-if="pickerDraft.sshKeyIds.includes(String(k.id))" name="check" size="xs" /></span>
              <div class="kp-key"><span class="kp-mark legacy"><Icon name="server" size="s" /></span><div class="kp-copy"><div class="kp-name"><b>{{ k.label }}</b><span v-if="templateUsesLegacy(k.id)" class="kp-def">模板默认</span><span class="kp-alg">账号密钥</span></div><small>Linode 账号 SSH 密钥 · 随账号同步，不能在平台凭据库中删除</small></div></div>
              <div class="kp-meta"><b>Linode 账号</b><small>ID {{ k.id }}</small></div>
            </div>
          </div>
        </div>
        <div class="kp-foot">
          <div class="kp-selected"><span class="slabel">已选 {{ pickerSelectedCount }} 把</span><template v-for="n in pickerSelectedNames" :key="n"><span class="kp-chip">{{ n }}</span></template><span v-if="!pickerSelectedCount" class="kp-none">尚未选择密钥{{ selectedTemplate?.passwordPolicy === 'disabled' ? '，禁用密码登录时至少保留一把' : '' }}</span></div>
          <div class="kp-actions"><button type="button" class="kp-upload" @click="uploadFromPicker"><Icon name="plus" size="xs" />上传新密钥</button><button type="button" class="kp-apply" :disabled="!pickerCanApply" @click="applyKeyPicker">应用选择 · {{ pickerSelectedCount }} 把<Icon name="arrowr" size="xs" /></button></div>
          <div class="kp-hint"><Icon name="info" size="xs" /><span>仅本次创建的 {{ createState.quantity }} 台主机生效，不会修改「{{ selectedTemplate?.name }}」模板；禁用 root 密码登录保持不变。</span></div>
        </div>
      </aside>
    </div>
  </Teleport>
</div>`,
  setup() {
    const mode = computed(() => bootState.mode);
    const rootKind = computed(() => ({ list: 'library', edit: 'editor', create: 'create', job: 'job' }[mode.value] || 'library'));
    const accountName = id => store.accounts.find(a => a.id === id)?.name || id || '账号';
    const accountClass = id => ({ 0: 'prod', 1: 'test', 2: 'global' }[store.accounts.findIndex(a => a.id === id)] || 'prod');
    const IP_MODES = [{ id: 'public_private', label: '公网 IPv4 + 私网' }, { id: 'private_only', label: '仅私网（VPC）' }, { id: 'public_only', label: '仅公网 IPv4' }];
    const passwordText = p => p === 'generate' ? 'root 密码自动生成' : '禁用密码登录';
    const ipTitle = m => IP_MODE_LABEL[m] || m || '—';
    const ipTitleShort = m => IP_MODE_SHORT[m] || m || '—';
    const accessTitle = t => t.origin === 'preset' ? 'SSH · ' + (t.labels?.sshKeys?.join(' + ') || '未绑定') : 'SSH · ' + (t.labels?.sshKeys?.join(' + ') || (t.sshKeyIds?.length ? t.sshKeyIds.length + ' 把密钥' : '未绑定'));
    const networkSub = t => {
      if (t.ipMode === 'public_only') return '自动分配';
      return (t.labels?.vpc || 'VPC') + ' · ' + (t.labels?.subnet || '子网');
    };
    const firewallHint = t => { const f = store.res.firewalls.items.find(x => x.accountId === t.accountId && String(x.id) === String(t.firewallId)); if (!f) return '随实例自动绑定'; const r = f.rules || {}; return `${(r.inbound || []).length} 入站 · 默认${r.inbound_policy === 'ACCEPT' ? '允许' : '拒绝'}`; };

    // ---------------- library ----------------
    const templates = ref([]); const stats = ref({ ...EMPTY_STATS }); const libAccounts = ref([]); const libErrors = ref([]);
    const libLoaded = ref(false); const libLoading = ref(false); const libFilter = ref('all'); const libAccount = ref('all'); const libKeyword = ref('');
    async function refreshTemplates({ quiet = false } = {}) {
      if (!quiet) libLoading.value = true;
      try {
        const d = await api('/boot-templates');
        templates.value = d.items || []; stats.value = { ...EMPTY_STATS, ...(d.stats || {}) };
        libAccounts.value = d.accounts || []; libErrors.value = d.errors || []; libLoaded.value = true;
      } catch (e) { if (!quiet) toast.push({ type: 'error', title: '模板加载失败', desc: e.message }); }
      finally { libLoading.value = false; }
    }
    const presetPct = computed(() => stats.value.total ? Math.round(stats.value.presets / stats.value.total * 100) : 0);
    const accountBreakdown = computed(() => {
      const total = stats.value.total || 1;
      return (store.accounts || []).map(a => ({ id: a.id, name: a.name, count: templates.value.filter(t => t.accountId === a.id).length, color: accountColor(a.id) }))
        .filter(a => a.count > 0).map(a => ({ ...a, pct: a.count / total * 100 }));
    });
    const filteredTemplates = computed(() => {
      const k = libKeyword.value.trim().toLowerCase();
      return templates.value.filter(t => {
        if (libFilter.value !== 'all' && t.origin !== libFilter.value) return false;
        if (libAccount.value !== 'all' && t.accountId !== libAccount.value) return false;
        if (!k) return true;
        return [t.name, t.description, t.slug, t.osId, t.labels?.osLabel, t.labels?.firewall, t.labels?.vpc, t.labels?.bootstrap, ...(t.labels?.sshKeys || [])].some(x => String(x || '').toLowerCase().includes(k));
      });
    });
    const templateGroups = computed(() => {
      const groups = new Map();
      for (const t of filteredTemplates.value) {
        let group = groups.get(t.accountId);
        if (!group) {
          const account = (store.accounts || []).find(a => a.id === t.accountId) || (libAccounts.value || []).find(a => a.id === t.accountId) || {};
          const label = account.name || account.email || '未知账号';
          group = { key: t.accountId, label, color: accountColor(t.accountId), initial: label.trim().slice(0, 1).toUpperCase() || '?', items: [], presets: 0, custom: 0 };
          groups.set(t.accountId, group);
        }
        group.items.push(t);
        if (t.origin === 'preset') group.presets++;
        else if (t.origin === 'custom') group.custom++;
      }
      return [...groups.values()];
    });
    function newTemplate() { openBoot('edit', { accountId: store.accounts[0]?.id || null }); }
    function editTemplate(t) { openBoot('edit', { templateId: t.id, accountId: t.accountId }); }
    function useTemplate(t) { openBoot('create', { templateId: t.id, accountId: t.accountId }); }
    async function cloneTemplate(t) {
      try { const c = await api(`/boot-templates/${encodeURIComponent(t.id)}/clone`, { method: 'POST' }); toast.push({ type: 'success', title: '已复制模板', desc: c.name }); await refreshTemplates({ quiet: true }); }
      catch (e) { toast.push({ type: 'error', title: '复制失败', desc: e.message }); }
    }
    function backToList() { openBoot('list'); }
    function jumpBackground() { if (backgroundJob.value) openBoot('job', { jobId: backgroundJob.value.id }); }

    // ---------------- editor ----------------
    const editForm = reactive({ name: '', description: '', accountId: '', osId: '', sshKeyIds: [], credentialKeyIds: [], passwordPolicy: 'disabled', ipMode: 'public_private', vpcId: '', subnetId: '', firewallId: '', bootstrapId: 'nginx-ready', tagsText: 'managed:lumen', version: 1 });
    const editingId = ref(null); const editingOrigin = ref('custom'); const editOptions = ref(null); const editOptionsLoading = ref(false); const saving = ref(false); const editError = ref('');
    const editSubnets = computed(() => editOptions.value?.vpcs.find(v => String(v.id) === String(editForm.vpcId))?.subnets || []);
    const selectedOsLabel = computed(() => editOptions.value?.os.find(o => o.id === editForm.osId)?.label || '');
    const selectedOsVersion = computed(() => editOptions.value?.os.find(o => o.id === editForm.osId)?.version || '');
    const editPreview = computed(() => {
      const o = editOptions.value; const os = o?.os.find(x => x.id === editForm.osId);
      const keys = (o?.sshKeys || []).filter(k => editForm.sshKeyIds.includes(String(k.id)));
      const platformKeys = (o?.credentialSshKeys || []).filter(k => editForm.credentialKeyIds.includes(String(k.id)));
      const keyNames = [...keys.map(k => k.label), ...platformKeys.map(k => k.name + (k.status === 'active' ? '' : '（已停用）'))];
      const vpc = o?.vpcs.find(v => String(v.id) === String(editForm.vpcId)); const subnet = vpc?.subnets.find(s => String(s.id) === String(editForm.subnetId));
      const fw = o?.firewalls.find(f => String(f.id) === String(editForm.firewallId)); const sc = o?.scripts.find(s => s.id === editForm.bootstrapId);
      const tags = parseTags(editForm.tagsText);
      const regions = o ? o.regions.filter(r => resolveClientNetwork({ ipMode: editForm.ipMode, vpcId: editForm.vpcId, subnetId: editForm.subnetId }, o, r.id).ok) : [];
      return {
        osLabel: os?.label || '未选择操作系统', osSub: os ? `${os.version} · ${os.id}` : '请选择操作系统', family: os?.family || 'debian', letter: os ? letterForFamily(os.family) : 'O', osVersion: os?.version || '',
        keysLabel: keyNames.length ? keyNames.join(' + ') : '未选择 SSH 密钥', keysShort: keyNames.length ? keyNames.join(' + ') : '未选择 SSH 密钥', passwordLabel: editForm.passwordPolicy === 'disabled' ? '禁用密码登录' : 'root 密码自动生成',
        networkLabel: IP_MODE_LABEL[editForm.ipMode] || '未选择网络', networkShort: editForm.ipMode === 'public_only' ? '仅公网 IPv4' : `${vpc?.label || '未选择 VPC'} / ${subnet?.label || '子网'}`,
        networkSubShort: editForm.ipMode === 'public_only' ? '公网 IP 自动分配' : `${vpc?.label || 'VPC'} / ${subnet?.label || '子网'}`,
        firewallLabel: fw?.label || '未选择防火墙', firewallSub: fw ? fw.summary : '请选择随主机绑定的防火墙', firewallSummary: fw?.summary || '随主机自动绑定',
        bootstrapLabel: sc?.label || '无初始化脚本', bootstrapSub: sc?.description || '选择 cloud-init 配方', tagsLabel: tags.length ? tags.join(' · ') : '无默认标签', regionChips: regions.slice(0, 6),
      };
    });
    function fillEditForm(t) {
      Object.assign(editForm, { name: t.name || '', description: t.description || '', accountId: t.accountId, osId: t.osId, sshKeyIds: (t.sshKeyIds || []).map(String), credentialKeyIds: (t.credentialKeyIds || []).map(String), passwordPolicy: t.passwordPolicy || 'disabled', ipMode: t.ipMode || 'public_only', vpcId: t.vpcId ? String(t.vpcId) : '', subnetId: t.subnetId ? String(t.subnetId) : '', firewallId: t.firewallId ? String(t.firewallId) : '', bootstrapId: t.bootstrapId || 'none', tagsText: (t.tags || []).join(', '), version: t.version || 1 });
    }
    function applyNewDefaults() {
      const o = editOptions.value; if (!o) return;
      editForm.osId = 'linode/debian12';
      const keys = o.sshKeys || []; editForm.sshKeyIds = keys.length ? [String(keys[0].id)] : []; editForm.credentialKeyIds = []; editForm.passwordPolicy = keys.length ? 'disabled' : 'generate';
      const vpc = o.vpcs[0]; const sub = vpc?.subnets?.[0];
      editForm.vpcId = vpc ? String(vpc.id) : ''; editForm.subnetId = sub ? String(sub.id) : ''; editForm.ipMode = vpc && sub ? 'public_private' : 'public_only';
      editForm.firewallId = String((o.firewalls.find(f => f.status === 'enabled') || o.firewalls[0])?.id || '');
      editForm.bootstrapId = (o.scripts.find(s => s.id === 'nginx-ready') || o.scripts[0])?.id || 'none'; editForm.tagsText = 'managed:lumen';
    }
    async function loadEditOptions(accountId) {
      editOptionsLoading.value = true; editError.value = '';
      try { editOptions.value = accountId ? await api('/boot-options?accountId=' + encodeURIComponent(accountId)) : null; }
      catch (e) { editOptions.value = null; editError.value = '读取账号资源失败：' + e.message; }
      finally { editOptionsLoading.value = false; }
    }
    async function applyEditIntent() {
      saving.value = false; editError.value = ''; editOptions.value = null;
      if (bootState.templateId) {
        const t = templates.value.find(x => x.id === bootState.templateId);
        if (!t) { toast.push({ type: 'warn', title: '模板不存在', desc: '可能已被删除' }); openBoot('list'); return; }
        editingId.value = t.id; editingOrigin.value = t.origin; fillEditForm(t); await loadEditOptions(t.accountId);
      } else {
        editingId.value = null; editingOrigin.value = 'custom';
        Object.assign(editForm, { name: '', description: '', accountId: bootState.accountId || store.accounts[0]?.id || '', osId: '', sshKeyIds: [], credentialKeyIds: [], passwordPolicy: 'disabled', ipMode: 'public_private', vpcId: '', subnetId: '', firewallId: '', bootstrapId: 'nginx-ready', tagsText: 'managed:lumen', version: 1 });
        await loadEditOptions(editForm.accountId); if (editOptions.value) applyNewDefaults();
      }
    }
    async function onEditAccountChange() { await loadEditOptions(editForm.accountId); if (editOptions.value) applyNewDefaults(); }
    function toggleKey(id) { const s = String(id); const i = editForm.sshKeyIds.indexOf(s); if (i >= 0) editForm.sshKeyIds.splice(i, 1); else editForm.sshKeyIds.push(s); }
    function toggleCredentialKey(id) { const s = String(id); const k = editOptions.value?.credentialSshKeys?.find(x => x.id === s); if (k && k.status !== 'active' && !editForm.credentialKeyIds.includes(s)) return; const i = editForm.credentialKeyIds.indexOf(s); if (i >= 0) editForm.credentialKeyIds.splice(i, 1); else editForm.credentialKeyIds.push(s); }
    function onEditVpcChange() { editForm.subnetId = editSubnets.value[0] ? String(editSubnets.value[0].id) : ''; }
    function setEditIpMode(m) { editForm.ipMode = m; if (m !== 'public_only' && !editForm.vpcId && editOptions.value?.vpcs[0]) { editForm.vpcId = String(editOptions.value.vpcs[0].id); editForm.subnetId = String(editOptions.value.vpcs[0].subnets?.[0]?.id || ''); } }
    async function saveEdit(goCreate) {
      if (saving.value) return; saving.value = true; editError.value = '';
      try {
        const body = { name: editForm.name, description: editForm.description, osId: editForm.osId, sshKeyIds: [...editForm.sshKeyIds], credentialKeyIds: [...editForm.credentialKeyIds], passwordPolicy: editForm.passwordPolicy, ipMode: editForm.ipMode, vpcId: editForm.ipMode === 'public_only' ? null : editForm.vpcId || null, subnetId: editForm.ipMode === 'public_only' ? null : editForm.subnetId || null, firewallId: editForm.firewallId || null, bootstrapId: editForm.bootstrapId, tags: parseTags(editForm.tagsText) };
        let saved;
        if (editingId.value) saved = await api('/boot-templates/' + encodeURIComponent(editingId.value), { method: 'PUT', body });
        else saved = await api('/boot-templates', { method: 'POST', body: { ...body, accountId: editForm.accountId } });
        toast.push({ type: 'success', title: editingId.value ? '模板已更新' : '模板已创建', desc: saved.name + ' · v' + saved.version });
        await refreshTemplates({ quiet: true });
        if (goCreate) openBoot('create', { templateId: saved.id, accountId: saved.accountId }); else openBoot('list', { accountId: saved.accountId });
      } catch (e) { editError.value = e.message; toast.push({ type: 'error', title: '保存失败', desc: e.message }); }
      finally { saving.value = false; }
    }
    async function deleteCurrent(ev) {
      if (!editingId.value) return;
      const ok = await popconfirm(ev, { title: '删除这套开机模板？', desc: '只删除模板本身，不会影响已经创建的主机。', okText: '删除', danger: true });
      if (!ok) return;
      try { await api('/boot-templates/' + encodeURIComponent(editingId.value), { method: 'DELETE' }); toast.push({ type: 'success', title: '模板已删除' }); await refreshTemplates({ quiet: true }); openBoot('list'); }
      catch (e) { toast.push({ type: 'error', title: '删除失败', desc: e.message }); }
    }

    // ---------------- quick create ----------------
    const createState = reactive({ accountId: '', templateId: '', configId: 'general', customTypeId: '', regionId: '', quantity: 5, namingPattern: '', namingEdited: false, sshKeyIds: [], credentialKeyIds: [] });
    const createOptions = ref(null); const createOptionsLoading = ref(false); const createError = ref(''); const submitting = ref(false); let idemKey = null;
    const preflight = ref(null); const preflightLoading = ref(false); const preflightError = ref(''); let preflightTimer = null; let preflightSeq = 0; let createSeq = 0;
    const createAccounts = computed(() => (store.accounts || []).filter(a => templates.value.some(t => t.accountId === a.id)));
    const countForAccount = id => templates.value.filter(t => t.accountId === id).length;
    const createAccountTemplates = computed(() => templates.value.filter(t => t.accountId === createState.accountId));
    const selectedTemplate = computed(() => templates.value.find(t => t.id === createState.templateId) || null);
    const createRegion = computed(() => {
      const r = createOptions.value?.regions.find(x => x.id === createState.regionId) || null;
      if (!r) return null;
      const m = regionMeta(r.id);
      return m ? { ...r, label: m.city, country: m.country, state: m.state } : r;
    });
    const activeConfig = computed(() => {
      const o = createOptions.value; if (!o) return null;
      if (createState.configId === 'custom') {
        const t = o.types.find(x => x.id === createState.customTypeId); if (!t) return null;
        return { id: 'custom:' + t.id, name: '自定义 · ' + t.label, isCustom: true, vcpus: t.vcpus, memoryMb: t.memoryMb, diskGb: t.diskGb, priceMonthly: t.priceMonthly, description: '自定义 Linode 规格', badge: '' };
      }
      return o.configs.find(c => c.id === createState.configId) || null;
    });
    const effectiveConfigId = computed(() => createState.configId === 'custom' ? 'custom:' + createState.customTypeId : createState.configId);
    const createRegionChoices = computed(() => {
      if (!createOptions.value) return [];
      const avail = preflight.value?.availableRegions?.length ? preflight.value.availableRegions : clientAvailableRegions(selectedTemplate.value, createOptions.value);
      let out = createOptions.value.regions.filter(r => avail.includes(r.id));
      if (createState.regionId && !out.some(r => r.id === createState.regionId)) { const cur = createOptions.value.regions.find(r => r.id === createState.regionId); if (cur) out = [...out, cur]; }
      return out;
    });
    const namesPreview = computed(() => preflight.value?.resolved?.names || []);
    const priceLabel = computed(() => { const n = preflight.value?.resolved?.estimatedMonthly ?? (activeConfig.value?.priceMonthly != null ? activeConfig.value.priceMonthly * createState.quantity : null); return fmtMoney(n); });
    const costLabel = computed(() => priceLabel.value);
    const preflightErrors = computed(() => preflight.value?.errors?.length ? preflight.value.errors : (preflightError.value ? [preflightError.value] : []));
    const summaryChecks = computed(() => { if (preflight.value?.checks?.length) return preflight.value.checks; return [{ id: 'quota', label: '配额', detail: '提交时由 Linode 校验配额', state: 'info' }, { id: 'region', label: '区域与规格', detail: createRegion.value?.label || '请选择区域', state: preflightError.value ? 'fail' : 'info' }, { id: 'naming', label: '名称唯一', detail: namesPreview.value.length ? namesPreview.value.length + ' 个名称待校验' : '等待命名规则', state: preflightError.value ? 'fail' : 'info' }]; });
    const summaryAccess = computed(() => { const r = preflight.value?.resolved; const t = selectedTemplate.value; if (r) return (r.sshKeys.length ? 'SSH ' + r.sshKeys.map(k => k.label).join(' + ') : '未选择 SSH 密钥') + ' · ' + (r.passwordPolicy === 'disabled' ? '禁用 root 密码登录' : 'root 密码自动生成'); return t ? accessTitle(t) + ' · ' + passwordText(t.passwordPolicy) : ''; });
    const summaryNetwork = computed(() => { const r = preflight.value?.resolved; const t = selectedTemplate.value; if (!t) return ''; if (t.ipMode === 'public_only') return '公网 IPv4 · 自动分配'; if (r?.network) return r.network.vpcLabel + ' / ' + r.network.subnetLabel + ' · ' + r.network.subnetIpv4 + (t.ipMode === 'private_only' ? ' · 仅私网' : ' · 公网 IPv4'); const net = resolveClientNetwork(t, createOptions.value, createState.regionId); return net.ok ? (net.vpc.label + ' / ' + net.subnet.label + ' · ' + net.subnet.ipv4 + (t.ipMode === 'private_only' ? ' · 仅私网' : ' · 公网 IPv4')) : '正在解析区域网络…'; });
    const summaryFirewall = computed(() => { const r = preflight.value?.resolved; const t = selectedTemplate.value; return r?.firewall ? r.firewall.label + ' · ' + (r.firewall.summary || '随主机自动绑定') : (t?.labels?.firewall || '未绑定防火墙'); });
    const canSubmit = computed(() => !!(preflight.value?.ok && !preflightLoading.value && !submitting.value && !createOptionsLoading.value && selectedTemplate.value));

    function tokenizeCreate() { idemKey = null; preflight.value = null; }
    async function loadCreateOptions(accountId) {
      createOptionsLoading.value = true; createError.value = '';
      try { createOptions.value = await api('/boot-options?accountId=' + encodeURIComponent(accountId)); }
      catch (e) { createOptions.value = null; createError.value = '读取账号资源失败：' + e.message; }
      finally { createOptionsLoading.value = false; }
    }
    function resetCreateSelection(tpl, options) {
      createState.configId = 'general'; createState.customTypeId = (options.configs.find(c => c.id === 'general')?.typeId || options.types[0]?.id || ''); createState.quantity = 5; createState.namingEdited = false;
      const avail = clientAvailableRegions(tpl, options);
      createState.regionId = avail[0] || options.regions[0]?.id || '';
      if (!createState.regionId) { const preferred = options.regions.find(r => r.preferredRegion) || options.regions[0]; createState.regionId = preferred?.id || ''; }
      createState.namingPattern = clientDefaultPattern(tpl, createState.regionId, options);
      createState.sshKeyIds = (tpl.sshKeyIds || []).map(String);
      createState.credentialKeyIds = (tpl.credentialKeyIds || []).map(String);
    }
    async function applyCreateIntent() {
      clearTimeout(preflightTimer); preflightSeq++; tokenizeCreate(); createError.value = '';
      if (!templates.value.length) { createOptions.value = null; return; }
      let tpl = bootState.templateId ? templates.value.find(t => t.id === bootState.templateId) : null;
      let accountId = tpl?.accountId || bootState.accountId || createAccounts.value[0]?.id || store.accounts[0]?.id;
      if (!accountId) return;
      if (!createOptions.value || createOptions.value.account.id !== accountId) await loadCreateOptions(accountId);
      if (!createOptions.value) return;
      if (!tpl || tpl.accountId !== accountId) tpl = templates.value.find(t => t.accountId === accountId && t.origin === 'preset') || templates.value.find(t => t.accountId === accountId) || null;
      if (!tpl) { createState.accountId = accountId; createState.templateId = ''; return; }
      createState.accountId = accountId; createState.templateId = tpl.id; resetCreateSelection(tpl, createOptions.value);
      await runPreflight();
    }
    async function pickAccount(accountId) {
      if (createState.accountId === accountId) return;
      const seq = ++createSeq; createState.accountId = accountId; createState.templateId = '';
      tokenizeCreate(); clearTimeout(preflightTimer); preflightLoading.value = false;
      await loadCreateOptions(accountId);
      if (seq !== createSeq || !createOptions.value) return;
      const tpl = templates.value.find(t => t.accountId === accountId && t.origin === 'preset') || templates.value.find(t => t.accountId === accountId);
      if (!tpl) return;
      createState.templateId = tpl.id; resetCreateSelection(tpl, createOptions.value); await runPreflight();
    }
    async function pickTemplate(tpl) {
      if (createState.templateId === tpl.id) return;
      createSeq++; tokenizeCreate(); createState.templateId = tpl.id;
      if (tpl.accountId !== createState.accountId) { createState.accountId = tpl.accountId; await loadCreateOptions(tpl.accountId); if (!createOptions.value) return; }
      resetCreateSelection(tpl, createOptions.value); await runPreflight();
    }
    function pickRegion(id) {
      if (createState.regionId === id) return;
      createState.regionId = id; tokenizeCreate();
      if (!createState.namingEdited) createState.namingPattern = clientDefaultPattern(selectedTemplate.value, id, createOptions.value);
      runPreflight();
    }
    function changeQty(delta) {
      const next = Math.min(10, Math.max(1, createState.quantity + delta));
      if (next === createState.quantity) return;
      createState.quantity = next; tokenizeCreate(); runPreflight();
    }
    function selectConfig(id) {
      if (createState.configId === id) return;
      createState.configId = id;
      if (id === 'custom' && !createState.customTypeId) createState.customTypeId = createOptions.value?.types.find(t => t.id === 'g6-standard-4')?.id || createOptions.value?.types[0]?.id || '';
      tokenizeCreate(); runPreflight();
    }
    function onCustomTypeChange() { tokenizeCreate(); runPreflight(); }
    function onNamingInput(e) {
      createState.namingPattern = e.target.value; createState.namingEdited = true; tokenizeCreate();
      clearTimeout(preflightTimer); preflightTimer = setTimeout(runPreflight, 320);
    }
    async function runPreflight() {
      clearTimeout(preflightTimer); const seq = ++preflightSeq; const tpl = selectedTemplate.value;
      if (!tpl || !createOptions.value) { preflight.value = null; preflightLoading.value = false; return; }
      preflightLoading.value = true; preflightError.value = '';
      try {
        const res = await api(`/boot-templates/${encodeURIComponent(tpl.id)}/preflight`, { method: 'POST', body: { configId: effectiveConfigId.value, region: createState.regionId || null, quantity: createState.quantity, namingPattern: createState.namingPattern, sshKeyIds: createState.sshKeyIds, credentialKeyIds: createState.credentialKeyIds } });
        if (seq !== preflightSeq) return;
        preflight.value = res;
        if (res.availableRegions?.length && (!createState.regionId || !res.availableRegions.includes(createState.regionId))) {
          createState.regionId = res.availableRegions[0];
          if (!createState.namingEdited) createState.namingPattern = clientDefaultPattern(tpl, createState.regionId, createOptions.value);
          preflightLoading.value = false; await runPreflight(); return;
        }
      } catch (e) { if (seq === preflightSeq) { preflightError.value = e.message; preflight.value = null; } }
      finally { if (seq === preflightSeq) preflightLoading.value = false; }
    }
    async function submitCreate() {
      if (!canSubmit.value || submitting.value) return;
      submitting.value = true; createError.value = '';
      try {
        if (!idemKey) idemKey = crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random();
        const job = await api('/boot-jobs', { method: 'POST', body: { templateId: createState.templateId, configId: effectiveConfigId.value, region: createState.regionId, quantity: createState.quantity, namingPattern: createState.namingPattern, sshKeyIds: createState.sshKeyIds, credentialKeyIds: createState.credentialKeyIds, idempotencyKey: idemKey } });
        toast.push({ type: 'success', title: '开机任务已创建', desc: '#' + job.number + ' · ' + job.quantity + ' 台 · ' + job.templateName });
        idemKey = null; openBoot('job', { jobId: job.id });
      } catch (e) { createError.value = e.message; toast.push({ type: 'error', title: '创建失败', desc: e.message }); }
      finally { submitting.value = false; }
    }

    // ---------------- create host · SSH key picker ----------------
    const keyPicker = reactive({ show: false, search: '' });
    const pickerDraft = reactive({ sshKeyIds: [], credentialKeyIds: [] });
    const pickerKw = computed(() => keyPicker.search.trim().toLowerCase());
    const pickerPlatformKeys = computed(() => (createOptions.value?.credentialSshKeys || [])
      .filter(k => !pickerKw.value || [k.name, k.description, k.fingerprint, k.comment, k.keyType].some(x => String(x || '').toLowerCase().includes(pickerKw.value)))
      .slice().sort((a, b) => (a.status === 'active' ? 0 : 1) - (b.status === 'active' ? 0 : 1) || a.name.localeCompare(b.name)));
    const pickerLegacyKeys = computed(() => (createOptions.value?.sshKeys || [])
      .filter(k => !pickerKw.value || String(k.label || '').toLowerCase().includes(pickerKw.value)));
    const templateDefaultLabel = computed(() => {
      const t = selectedTemplate.value, o = createOptions.value; if (!t || !o) return '未绑定';
      const legacy = (t.sshKeyIds || []).map(id => o.sshKeys.find(k => String(k.id) === String(id))?.label).filter(Boolean);
      const platform = (t.credentialKeyIds || []).map(id => o.credentialSshKeys.find(k => k.id === id)?.name).filter(Boolean);
      return [...legacy, ...platform].join(' + ') || '未绑定任何密钥';
    });
    const pickerSelectedCount = computed(() => pickerDraft.sshKeyIds.length + pickerDraft.credentialKeyIds.length);
    const pickerSelectedNames = computed(() => {
      const o = createOptions.value || {};
      return [...pickerDraft.sshKeyIds.map(id => o.sshKeys?.find(k => String(k.id) === String(id))?.label).filter(Boolean),
        ...pickerDraft.credentialKeyIds.map(id => o.credentialSshKeys?.find(k => k.id === id)?.name).filter(Boolean)];
    });
    const pickerCanApply = computed(() => pickerSelectedCount.value > 0 || selectedTemplate.value?.passwordPolicy === 'generate');
    const platformAlg = k => k.keyType === 'ssh-ed25519' ? 'ED25519' : k.keyType === 'ssh-rsa' ? 'RSA ' + (k.keyBits || '') : k.keyType?.startsWith('ecdsa-') ? 'ECDSA P-' + (k.curve === 'nistp521' ? '521' : k.curve === 'nistp384' ? '384' : '256') : (k.keyType || 'SSH');
    const templateUsesPlatform = id => (selectedTemplate.value?.credentialKeyIds || []).includes(id);
    const templateUsesLegacy = id => (selectedTemplate.value?.sshKeyIds || []).includes(String(id));
    function openKeyPicker() { Object.assign(pickerDraft, { sshKeyIds: [...createState.sshKeyIds], credentialKeyIds: [...createState.credentialKeyIds] }); keyPicker.search = ''; keyPicker.show = true; }
    function closeKeyPicker() { keyPicker.show = false; }
    function togglePickerPlatform(k) { if (k.status !== 'active') return; const i = pickerDraft.credentialKeyIds.indexOf(k.id); if (i >= 0) pickerDraft.credentialKeyIds.splice(i, 1); else pickerDraft.credentialKeyIds.push(k.id); }
    function togglePickerLegacy(k) { const id = String(k.id); const i = pickerDraft.sshKeyIds.indexOf(id); if (i >= 0) pickerDraft.sshKeyIds.splice(i, 1); else pickerDraft.sshKeyIds.push(id); }
    function applyKeyPicker() {
      if (!pickerCanApply.value) return;
      createState.sshKeyIds = [...pickerDraft.sshKeyIds]; createState.credentialKeyIds = [...pickerDraft.credentialKeyIds];
      keyPicker.show = false; tokenizeCreate(); runPreflight();
    }
    function uploadFromPicker() {
      Object.assign(store.credentialDialog, { show: true, type: 'ssh', mode: 'create', item: null, onSaved: async key => {
        await loadCreateOptions(createState.accountId);
        if (key?.id && !pickerDraft.credentialKeyIds.includes(key.id)) pickerDraft.credentialKeyIds.push(key.id);
      } });
    }
    function onBootKeydown(e) { if (e.key === 'Escape' && keyPicker.show && !store.credentialDialog.show) closeKeyPicker(); }

    // ---------------- job ----------------
    const job = ref(null); const jobLoading = ref(false); const jobError = ref(''); let pollTimer = null; let notifiedJobId = null;
    const jobActive = computed(() => !!job.value && ['queued', 'running'].includes(job.value.status));
    const readyCount = computed(() => job.value ? job.value.hosts.filter(h => h.status === 'ready').length : 0);
    const percentReady = computed(() => job.value?.quantity ? Math.round(readyCount.value / job.value.quantity * 100) : 0);
    const countOf = status => job.value ? job.value.hosts.filter(h => h.status === status).length : 0;
    const displayElapsed = computed(() => { if (!job.value) return 0; const start = Date.parse(job.value.startedAt || job.value.createdAt); const end = job.value.completedAt ? Date.parse(job.value.completedAt) : Math.max(start, now.value); return Math.max(0, Math.round((end - start) / 1000)); });
    const jobTitle = computed(() => !job.value ? '开机任务' : job.value.status === 'completed' ? '开机完成' : job.value.status === 'partial' ? '开机部分完成' : job.value.status === 'failed' ? '开机失败' : '开机队列');
    const jobSubtitle = computed(() => {
      const j = job.value; if (!j) return '正在读取开机任务…';
      if (j.status === 'completed') return `${j.quantity} 台主机已在 ${j.regionLabel} 就绪，并完成自动开机。`;
      if (j.status === 'partial') return `${readyCount.value} 台已就绪，${countOf('failed')} 台需要处理；失败主机可以单独重试。`;
      if (j.status === 'failed') return '本次任务未能成功创建主机，请检查失败原因后重试。';
      return `${j.templateName} · ${j.quantity} 台 · ${j.regionLabel} · 正在并发创建并自动开机。`;
    });
    const doneHeadStyle = computed(() => job.value?.status === 'completed' ? { background: '#1c946b', color: '#fff' } : {});
    const jobProgressText = computed(() => { const j = job.value; if (!j) return ''; if (jobActive.value) return j.status === 'queued' ? '排队中 · 等待开始' : `并发 ${Math.max(1, Math.min(3, j.quantity))} · 自动推进`; if (j.status === 'completed') return '全部主机已完成自动开机'; return `${countOf('failed')} 台失败 · 可单独重试`; });
    const jobFootText = computed(() => { const j = job.value; if (!j) return ''; if (j.status === 'completed') return `全部 ${j.quantity} 台主机均已注入凭据、绑定 ${j.firewallLabel || '防火墙'} 并完成开机。`; if (jobActive.value) return '页面可离开，任务会在后台继续运行；完成后会通知你。'; return '失败实例不会被自动删除；可重试或稍后在云主机列表查看。'; });
    const selectedTemplateDescription = computed(() => { const t = templates.value.find(x => x.id === job.value?.templateId); return t?.description || osUiFor(job.value?.os?.id).sub; });
    const sshSummary = computed(() => { const j = job.value; if (!j) return 'SSH'; const t = templates.value.find(x => x.id === j.templateId); const labels = t?.labels?.sshKeys; return labels?.length ? 'SSH ' + labels.join(' + ') : (j.sshKeyIds?.length ? 'SSH · ' + j.sshKeyIds.length + ' 把密钥' : 'SSH · 未绑定密钥'); });
    const heroTitle = computed(() => { const j = job.value; if (!j) return ''; if (j.status === 'completed') return '全部主机已就绪'; if (j.status === 'failed') return '本次开机未成功'; if (j.status === 'partial') return '部分主机已就绪'; return readyCount.value ? '主机陆续就绪中' : '正在创建与开机'; });
    const heroText = computed(() => { const j = job.value; if (!j) return ''; if (j.status === 'completed') return `${j.quantity} 台主机已在 ${j.regionLabel} 完成创建与自动开机，可以直接使用。`; if (j.status === 'partial') return `${readyCount.value} 台可用，${countOf('failed')} 台失败；可单台重试。`; if (j.status === 'failed') return '请查看各主机的失败原因与重试按钮。'; return '每台主机都会依次完成创建、凭据注入、网络绑定与自动开机。'; });
    const heroEta = computed(() => { const j = job.value; if (!j) return ''; if (j.status === 'completed') return `总耗时 ${displayElapsed.value} 秒 · 一次成功`; if (j.status === 'failed') return '所有主机均失败'; if (j.status === 'partial') return `${countOf('failed')} 台失败 · 可单独重试`; return `${readyCount.value} / ${j.quantity} 已就绪 · 正在并发处理 ${countOf('running')} 台`; });
    const etaStyle = computed(() => job.value?.status === 'completed' ? { background: '#e8f4ee', color: '#166f54' } : {});
    const etaDotStyle = computed(() => job.value?.status === 'completed' ? { background: '#1c946b' } : {});
    const ringBackground = computed(() => { const p = percentReady.value; const col = job.value?.status === 'failed' ? '#d5533a' : job.value?.status === 'partial' ? '#de8b51' : '#1c946b'; return `conic-gradient(${col} 0 ${p}%, #deebe4 ${p}% 100%)`; });
    const sideNote = computed(() => { const j = job.value; if (!j) return ''; if (j.status === 'completed') return `${j.quantity} 台主机已出现在「云主机」列表；公网 IPv4 与 SSH 密钥已生效，可直接登录。`; if (jobActive.value) return '创建完成的主机会立即出现在「云主机」列表，无需再进入详情手动 Boot。'; return '失败主机可单台重试；重试不会重复创建已经存在的实例。'; });
    function hostStatusLabel(h) { if (h.status === 'ready') return '已就绪'; if (h.status === 'failed') return '失败'; if (h.status === 'queued') return '排队中'; if (h.status === 'running') return ({ create: '创建中', access: '注入凭据', network: '配置网络', boot: '开机中', ready: '即将就绪' }[h.phase] || '处理中'); return h.status; }
    function hostPillClass(h) { return h.status === 'ready' ? 'ok' : h.status === 'failed' ? 'err' : h.status === 'running' ? 'warn' : 'off'; }
    const hostPending = h => h.status === 'queued' ? '等待前序完成后开始…' : h.status === 'failed' ? '未获取到可用 IP' : h.phase === 'create' ? '正在创建实例…' : h.phase === 'boot' ? '等待自动开机…' : '分配 IP 并绑定防火墙…';
    const jobKpis = computed(() => {
      const j = job.value; if (!j) return [];
      const total = j.quantity, ready = readyCount.value, failed = countOf('failed'), running = countOf('running'), queued = countOf('queued');
      if (j.status === 'completed') {
        const pubs = j.hosts.filter(h => h.publicIPv4).map(h => h.publicIPv4);
        return [
          { icon: 'check', tone: 'green', label: '创建成功', value: `${ready} / ${total}`, small: '全部已就绪', smallStyle: { color: '#1a775a' }, bar: [{ w: 100, color: '#1c946b' }], leg: [{ label: '全部已通过开机状态校验', color: '#1c946b' }] },
          { icon: 'clock', tone: '', label: '总耗时', value: displayElapsed.value, small: '秒 · 从确认到可用', bar: [{ w: 100, color: '#ff8a60' }], leg: [{ label: '自动创建、配置与开机', color: '#ff8a60' }] },
          { icon: 'globe', tone: 'blue', label: '已分配公网 IP', value: pubs.length, small: '个', bar: [{ w: 100, color: '#6c95af' }], leg: [{ label: pubs[0] ? `${pubs[0]}${pubs.length > 1 ? ' – ' + pubs[pubs.length - 1] : ''}` : '仅私网模式', color: '#6c95af' }] },
          { icon: 'refresh', tone: 'orange', label: '失败与重试', value: 0, small: '次 · 一次成功', smallStyle: { color: '#1a775a' }, bar: [{ w: 100, color: '#1c946b' }], leg: [{ label: `${total} 台主机均完成`, color: '#1c946b' }] },
        ];
      }
      const segs = [];
      if (ready) segs.push({ w: ready / total * 100, color: '#1c946b' });
      if (running) segs.push({ w: running / total * 100, color: '#ff6b3c' });
      if (failed) segs.push({ w: failed / total * 100, color: '#d5533a' });
      if (queued) segs.push({ w: queued / total * 100, color: '#cddcd4' });
      return [
        { icon: 'layers', tone: '', label: '本次开机', value: total, small: '台 · ' + j.templateName + ' · ' + j.configName, bar: segs, leg: [{ label: `已就绪 ${ready}`, color: '#1c946b' }, { label: `处理中 ${running}`, color: '#ff6b3c' }, { label: `失败 ${failed}`, color: '#d5533a' }, { label: `排队 ${queued}`, color: '#cddcd4' }].filter(x => !x.label.endsWith(' 0')) },
        { icon: 'check', tone: 'green', label: '已就绪', value: ready, small: '台 · ' + percentReady.value + '%', bar: [{ w: percentReady.value, color: '#1c946b' }, { w: 100 - percentReady.value, color: 'rgba(17,37,29,.07)' }], leg: [{ label: '就绪后可直接 SSH 登录', color: '#1c946b' }] },
        { icon: 'activity', tone: 'orange', label: '正在处理', value: running, small: '台', smallStyle: { color: running ? '#c45727' : '#7b9487' }, bar: [{ w: total ? running / total * 100 : 0, color: '#ff6b3c' }, { w: total ? 100 - running / total * 100 : 100, color: 'rgba(17,37,29,.07)' }], leg: [{ label: '创建 / 网络 / 开机', color: '#ff6b3c' }] },
        { icon: failed ? 'alert' : 'clock', tone: failed ? 'orange' : 'blue', label: failed ? '失败 / 需处理' : '排队中', value: failed || queued, small: '台', bar: [{ w: total ? (failed || queued) / total * 100 : 0, color: failed ? '#d5533a' : '#8fb5c9' }, { w: total ? 100 - (failed || queued) / total * 100 : 100, color: 'rgba(17,37,29,.07)' }], leg: [{ label: failed ? '可查看原因并单独重试' : '等待前序主机完成', color: failed ? '#d5533a' : '#8fb5c9' }] },
      ];
    });

    function stopPolling() { if (pollTimer) clearTimeout(pollTimer); pollTimer = null; }
    function schedulePoll() {
      stopPolling(); if (!jobActive.value) return;
      pollTimer = setTimeout(async () => {
        if (!job.value) return; const id = job.value.id;
        try { const d = await api('/boot-jobs/' + encodeURIComponent(id)); if (job.value?.id === id) job.value = d; } catch {}
        if (job.value?.id !== id) return;
        if (jobActive.value) schedulePoll(); else afterJobSettled();
      }, 900);
    }
    async function afterJobSettled() {
      const j = job.value; if (!j) return; stopPolling();
      if (notifiedJobId !== j.id) {
        notifiedJobId = j.id;
        if (j.status === 'completed') toast.push({ type: 'success', title: '开机完成', desc: `${j.quantity} 台主机已就绪 · 耗时 ${displayElapsed.value} 秒` });
        else toast.push({ type: 'warn', title: j.status === 'partial' ? '部分主机需要处理' : '开机失败', desc: `${countOf('failed')} 台失败` });
      }
      await refreshTemplates({ quiet: true });
      if (j.status === 'completed') loadResource('instances', { quiet: true });
    }
    async function loadJob(id, { quiet = false } = {}) {
      if (!quiet) jobLoading.value = true; jobError.value = '';
      try { const d = await api('/boot-jobs/' + encodeURIComponent(id)); job.value = d; if (!jobActive.value) await afterJobSettled(); else schedulePoll(); }
      catch (e) { jobError.value = e.message; if (!quiet) { job.value = null; toast.push({ type: 'error', title: '任务加载失败', desc: e.message }); } }
      finally { jobLoading.value = false; }
    }
    async function applyJobIntent() {
      stopPolling();
      if (!bootState.jobId) { openBoot('list'); return; }
      job.value = null; jobError.value = ''; notifiedJobId = null;
      await loadJob(bootState.jobId);
    }
    function retryLoadJob() { if (bootState.jobId) loadJob(bootState.jobId); }
    async function retryHost(h) {
      if (!job.value) return;
      try { const d = await api(`/boot-jobs/${encodeURIComponent(job.value.id)}/hosts/${h.index}/retry`, { method: 'POST' }); if (d?.id) job.value = d; else await loadJob(job.value.id, { quiet: true }); schedulePoll(); toast.push({ type: 'success', title: '已重新排队', desc: h.name }); }
      catch (e) { toast.push({ type: 'error', title: '重试失败', desc: e.message }); }
    }
    async function retryAllFailed() {
      if (!job.value) return; const failed = job.value.hosts.filter(h => h.status === 'failed'); if (!failed.length) return;
      try {
        for (const h of failed) await api(`/boot-jobs/${encodeURIComponent(job.value.id)}/hosts/${h.index}/retry`, { method: 'POST' });
        await loadJob(job.value.id, { quiet: true }); schedulePoll(); toast.push({ type: 'success', title: '已重新排队', desc: `${failed.length} 台失败主机` });
      } catch (e) { toast.push({ type: 'error', title: '重试失败', desc: e.message }); }
    }
    function backgroundRun() {
      if (!job.value) return;
      backgroundJob.value = { id: job.value.id, number: job.value.number, quantity: job.value.quantity };
      toast.push({ type: 'info', title: '任务继续在后台运行', desc: '可随时从开机模板页的提示条返回查看进度' });
      openBoot('list');
    }
    function goInstances() {
      if (!job.value) return;
      store.goto('instances', '');
      const u = new URL(location.href); u.searchParams.delete('boot'); u.searchParams.delete('job'); u.searchParams.delete('template'); history.replaceState(null, '', u);
      loadResource('instances', { quiet: true });
    }
    function openAnother() { if (!job.value) return; openBoot('create', { templateId: job.value.templateId, accountId: job.value.accountId }); }
    function revealHostPassword(h) {
      if (!job.value) return; reveal.name = h.name; reveal.password = ''; reveal.loading = true; reveal.show = true; reveal.error = '';
      api(`/boot-jobs/${encodeURIComponent(job.value.id)}/hosts/${h.index}/password`, { method: 'POST' }).then(res => { reveal.password = res.password; reveal.loading = false; h.passwordRevealedAt = res.revealedAt || new Date().toISOString(); }).catch(e => { reveal.loading = false; reveal.error = e.message; });
    }
    const reveal = reactive({ show: false, password: '', name: '', loading: false, error: '' });
    function closeReveal() { reveal.show = false; reveal.password = ''; reveal.name = ''; reveal.error = ''; }
    function copyPassword() { if (reveal.password) copyText(reveal.password); }

    // ---------------- intent / polling lifecycle ----------------
    let intentSeq = 0;
    function syncUrl() {
      if (location.pathname.endsWith('login.html')) return;
      const u = new URL(location.href); u.searchParams.set('tab', 'boot'); u.searchParams.delete('boot'); u.searchParams.delete('template'); u.searchParams.delete('job');
      if (mode.value !== 'list') u.searchParams.set('boot', mode.value);
      if (mode.value === 'edit' && bootState.templateId) u.searchParams.set('template', bootState.templateId);
      if (mode.value === 'create' && bootState.templateId) u.searchParams.set('template', bootState.templateId);
      if (mode.value === 'job' && bootState.jobId) u.searchParams.set('job', bootState.jobId);
      history.replaceState(null, '', u);
    }
    async function applyIntent() {
      const seq = ++intentSeq; stopPolling(); clearTimeout(preflightTimer);
      if (mode.value === 'list') {
        await refreshTemplates(); if (seq !== intentSeq) return;
        if (bootState.jobId && job.value && jobActive.value) backgroundJob.value = { id: job.value.id, number: job.value.number, quantity: job.value.quantity };
        syncUrl();
      } else if (mode.value === 'edit') {
        if (!libLoaded.value) await refreshTemplates({ quiet: true }); if (seq !== intentSeq) return;
        await applyEditIntent(); if (seq === intentSeq) syncUrl();
      } else if (mode.value === 'create') {
        if (!libLoaded.value) await refreshTemplates({ quiet: true }); if (seq !== intentSeq) return;
        await applyCreateIntent(); if (seq === intentSeq) syncUrl();
      } else if (mode.value === 'job') {
        await applyJobIntent(); if (seq === intentSeq) syncUrl();
      }
    }
    onMounted(() => { applyIntent(); window.addEventListener('keydown', onBootKeydown); });
    watch(() => bootState.ts, () => { applyIntent(); });
    onUnmounted(() => { pollTimer && clearTimeout(pollTimer); clearTimeout(preflightTimer); intentSeq++; preflightSeq++; createSeq++; window.removeEventListener('keydown', onBootKeydown); });

    return {
      store, mode, rootKind, now, IP_MODES, STEPS, backgroundJob,
      accountColor, accountName, accountClass, osUiFor, letterForFamily, accessTitle, passwordText, ipTitle, ipTitleShort, networkSub, firewallHint, memGb, pad2, fmtMoney,
      templates, stats, libAccounts, libErrors, libLoaded, libLoading, libFilter, libAccount, libKeyword, filteredTemplates, templateGroups, presetPct, accountBreakdown, refreshTemplates,
      newTemplate, editTemplate, useTemplate, cloneTemplate, backToList, jumpBackground,
      editForm, editingId, editingOrigin, editOptions, editOptionsLoading, editError, saving, editSubnets, selectedOsLabel, selectedOsVersion, editPreview,
      toggleKey, toggleCredentialKey, onEditAccountChange, onEditVpcChange, setEditIpMode, saveEdit, deleteCurrent,
      createState, createOptions, createOptionsLoading, createError, submitting, preflight, preflightLoading, preflightErrors, createAccounts, countForAccount, createAccountTemplates, selectedTemplate, createRegion, activeConfig, createRegionChoices, namesPreview, costLabel, summaryAccess, summaryNetwork, summaryFirewall, summaryChecks, canSubmit,
      pickAccount, pickTemplate, pickRegion, changeQty, selectConfig, onCustomTypeChange, onNamingInput, submitCreate,
      keyPicker, pickerDraft, pickerPlatformKeys, pickerLegacyKeys, templateDefaultLabel, pickerSelectedCount, pickerSelectedNames, pickerCanApply, platformAlg, templateUsesPlatform, templateUsesLegacy, openKeyPicker, closeKeyPicker, togglePickerPlatform, togglePickerLegacy, applyKeyPicker, uploadFromPicker,
      job, jobLoading, jobError, jobActive, readyCount, percentReady, countOf, displayElapsed, jobTitle, jobSubtitle, doneHeadStyle, jobProgressText, jobFootText, selectedTemplateDescription, sshSummary, heroTitle, heroText, heroEta, etaStyle, etaDotStyle, ringBackground, sideNote, hostStatusLabel, hostPillClass, hostPending, jobKpis,
      retryLoadJob, retryHost, retryAllFailed, backgroundRun, goInstances, openAnother, revealHostPassword, closeReveal, copyPassword, reveal,
    };
  },
};
