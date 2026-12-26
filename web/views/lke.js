import { ref, reactive, computed, watch, onMounted, onUnmounted } from 'vue';
import { api, store, fmtDate, toast, ops, copyText, removeItem, regionName, accountColor, canWrite, loadResource, isPrivateIp } from '../common.js';
import { Icon } from '../ui.js';
import LkeCreate from './lke-create.js';
import LkeExplorer from './lke-explorer.js';
import LkePoolEditor from './lke-pool-editor.js';
import LkeConfirm from './lke-confirm.js';
import { isPoolVersionOutdated, formatPoolVersion, normalizeDashboardUrl } from '../lke-version.js';

export const POOL_COLORS = ['#2a6650', '#6c95af', '#c88a5e', '#7d8d66', '#9a7aa0', '#3e9382', '#b0736b', '#5a7f93'];
const gb = mb => { const g = (mb || 0) / 1024; return Number.isInteger(g) ? g : +g.toFixed(1); };
const TYPE_CLASS = { standard: '共享', nanode: '共享', dedicated: '专用 CPU', highmem: '高内存', premium: '高级', gpu: 'GPU' };
const poolNameOf = p => p.labels?.workload || p.labels?.role || p.tags?.[0] || p.typeLabel || p.type || 'pool';
const dateOnly = s => s ? String(s).slice(0, 10) : '—';
const pad = n => String(n).padStart(2, '0');
function familyOf(raw) {
  const s = String(raw || '').trim();
  if (!s) return { error: '请输入 IP 地址或 CIDR' };
  if (/\s/.test(s)) return { error: '地址中不能包含空格' };
  const slash = s.indexOf('/'), addr = slash >= 0 ? s.slice(0, slash) : s, prefix = slash >= 0 ? s.slice(slash + 1) : '';
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(addr)) {
    if (addr.split('.').some(x => Number(x) > 255)) return { error: 'IPv4 地址的每一段必须在 0–255 之间' };
    if (prefix && (!/^\d{1,2}$/.test(prefix) || Number(prefix) > 32)) return { error: 'IPv4 CIDR 前缀需要在 0–32 之间' };
    return { cidr: addr + (prefix ? '/' + Number(prefix) : ''), family: 'IPv4' };
  }
  if (addr.includes(':')) {
    if (!/^[0-9a-fA-F:]+$/.test(addr) || addr.indexOf('::') !== addr.lastIndexOf('::') || addr.split(':').length > 9) return { error: 'IPv6 地址格式无效' };
    if (prefix && (!/^\d{1,3}$/.test(prefix) || Number(prefix) > 128)) return { error: 'IPv6 CIDR 前缀需要在 0–128 之间' };
    return { cidr: s, family: 'IPv6' };
  }
  return { error: '请输入有效的 IPv4 / IPv6 地址或 CIDR' };
}
const sameAcl = (a, b) => a.length === b.length && [...a].sort().join('|') === [...b].sort().join('|');

export default {
  props: ['active'],
  components: { Icon, LkeCreate, LkeExplorer, LkePoolEditor, LkeConfirm },
  template: `
  <LkeExplorer v-if="explorerCluster" :cluster="explorerCluster" @close="closeExplorer" />
  <LkeCreate v-else-if="creating" :accounts="store.accounts" :initial-account="createAccountId" @close="creating = false" @created="onCreated" />
  <div v-else-if="store.details.lke && !d && detailError" class="lke-app lk-page-root"><main class="lke-main"><div class="card flow-card"><div class="callout warn"><Icon name="alert" /><span><b>无法加载集群详情：</b>{{ detailError }}</span></div><div class="flow-actions"><button class="btn" @click="closeDetail"><Icon name="back" size="s" />返回集群列表</button><span class="sp"></span><button class="btn primary" @click="loadDetail()">重试</button></div></div></main></div>
  <div v-else-if="store.details.lke && !d" class="lke-app lk-page-root"><main class="lke-main"><div class="card flow-card"><div class="lk-loading"><span class="lk-spin"></span>正在加载集群详情…</div></div></main></div>

  <div v-else-if="d" class="lke-app lk-page-root">
    <main class="lke-main">
      <header class="detail-head">
        <div class="header-row" style="width:100%;display:flex;align-items:flex-start;gap:12px">
          <div class="dtitle" style="flex:1;min-width:0">
            <div style="display:flex;align-items:center;gap:8px"><button class="btn lk-backbtn" @click="closeDetail"><Icon name="back" size="xs" />全部集群</button><div class="eyebrow" style="margin:0"><i></i>LINODE <span class="slash">/</span> 计算 <span class="slash">/</span> <span class="cn">KUBERNETES</span> <span class="slash">/</span> CLUSTER #{{ d.id }}</div></div>
            <div class="titleline"><h1>{{ d.label }}</h1><span v-if="d.status === 'ready'" class="pill ok"><i></i>运行中</span><span v-else class="pill warn"><i></i>{{ d.status === 'provisioning' ? '创建中' : '未就绪' }}</span><span class="pill blue">控制平面 v{{ d.k8s_version }}</span><span v-if="poolVersionBadge(d)" class="pill warn"><i></i>{{ poolVersionBadge(d) }}</span><span v-if="d.control_plane?.high_availability" class="pill blue"><Icon name="shield" size="xs" />高可用 · 3</span><span v-else class="pill gray">单控制平面</span><span v-if="d.control_plane?.acl?.enabled" class="pill gray"><Icon name="lock" size="xs" />ACL 已启用</span><span v-else class="pill gray">ACL 关闭</span></div>
            <div class="meta"><b>{{ d.accountName || accountNameOf(d.accountId) }}</b><span class="dotsep">·</span>{{ regionName(d.region) }}<span class="dotsep">·</span>创建于 {{ dateOnly(d.created) }}<span class="dotsep">·</span>{{ d.pools?.length || 0 }} 个节点池 / {{ d.nodes || 0 }} 个节点<span v-if="d.tags?.length"><span class="dotsep">·</span><span v-for="t in d.tags" :key="t" class="tagchip" style="margin-left:4px">{{ t }}</span></span></div>
          </div>
          <div class="head-actions"><button class="btn" :disabled="!dashboardUrl(d)" :title="dashboardHint(d)" @click="dashboard(d)"><Icon name="terminal" size="s" />Dashboard</button><button class="btn primary" :disabled="!canWrite(d.accountId, 'lke')" :title="canWrite(d.accountId, 'lke') ? '下载包含集群管理员凭据的 kubeconfig' : '下载 kubeconfig 需要 lke:read_write'" @click="downloadKubeconfig(d)"><Icon name="download" size="s" />下载 kubeconfig</button><button class="btn icon danger" title="删除集群" :disabled="!canWrite(d.accountId, 'lke')" @click="askDeleteCluster"><Icon name="trash" size="s" /></button></div>
        </div>
      </header>
      <nav class="dtabs">
        <button type="button" class="dtab" :class="{ on: detailTab === 'overview' }" @click="setTab('overview')">概览</button>
        <button type="button" class="dtab" :class="{ on: detailTab === 'pools' }" @click="setTab('pools')">节点池 <b>{{ d.pools?.length || 0 }}</b></button>
        <button type="button" class="dtab" :class="{ on: detailTab === 'nodes' }" @click="setTab('nodes')">节点 <b>{{ d.nodes || 0 }}</b></button>
        <button type="button" class="dtab" :class="{ on: detailTab === 'access' }" @click="setTab('access')">访问与安全</button>
        <span class="rt"><span class="sync"><i></i>{{ detailLoading ? '正在刷新…' : '更新于 ' + lastClock }}</span><span>｜</span><span>{{ d.status === 'ready' && allReady ? '集群已就绪' : '未就绪时每 8 秒自动刷新' }}</span></span>
      </nav>

      <template v-if="detailTab === 'overview'">
        <div class="detail-grid">
          <div class="detail-left">
            <section class="card topo-card">
              <div class="card-head"><span class="ch-ic"><Icon name="network" /></span><b>集群拓扑</b><small>控制平面 → 节点池 → 节点</small><span class="meta">{{ d.pools?.length || 0 }} 个节点池 · {{ d.nodes || 0 }} 台节点 · {{ d.vcpu || 0 }} vCPU · {{ gb(d.memory) }} GB</span></div>
              <div class="topo-canvas">
                <svg v-if="d.pools?.length" class="wires" viewBox="0 0 1000 76" preserveAspectRatio="none" aria-hidden="true"><path v-for="(p, i) in d.pools" :key="'w' + p.id" :d="wirePath(i, d.pools.length)" stroke="#81998b" stroke-width="1.2" stroke-dasharray="3 5" fill="none" vector-effect="non-scaling-stroke" /></svg>
                <div class="cp-box"><span class="cp-mark"><Icon name="k8s" /></span><div class="cp-info"><b>控制平面 · {{ d.control_plane?.high_availability ? '高可用' : '标准' }}</b><small>{{ apiEndpoint || '控制平面就绪后返回 API endpoint' }} <span v-if="apiEndpoint" style="cursor:pointer" title="复制 API endpoint" @click="copyText(apiEndpoint)">⧉</span></small></div><div class="cp-replicas"><span v-for="n in (d.control_plane?.high_availability ? 3 : 1)" :key="n" class="on">{{ n }}</span></div></div>
                <div class="pools"><article v-for="(p, i) in (d.pools || [])" :key="p.id" class="pool-col" :style="{ '--c': poolColor(i) }"><div class="pcol-head"><i class="pcol-dot" :style="{ background: poolColor(i) }"></i><b>{{ poolName(p) }}</b><span class="pcplan">{{ p.typeLabel || p.type }}</span><button class="pool-tool" title="编辑节点池" :disabled="!canWrite(d.accountId, 'lke')" @click="openPoolEditor('edit', p)"><Icon name="edit" size="xs" /></button></div><div class="node-list"><div v-for="n in p.nodes.slice(0, 4)" :key="n.id" class="node-row" :class="{ warn: n.status !== 'ready' }"><span class="node-ic"><Icon name="server" /></span><div class="node-copy"><b>{{ n.label }}</b><small>{{ n.ipv4?.join(' · ') || '等待分配 IP' }}</small></div><span class="node-status"><i></i>{{ n.status === 'ready' ? 'Ready' : '未就绪' }}</span></div><div v-if="p.nodes.length > 4" class="node-more">还有 {{ p.nodes.length - 4 }} 台节点…</div><div v-if="!p.nodes.length" class="node-more">等待节点实例…</div></div><div class="pcol-foot"><b>{{ p.count }} 台</b> · {{ p.vcpuTotal || p.count * (p.vcpus || 0) }} 核 · {{ gb(p.memoryTotal || p.count * (p.memory || 0)) }} GB<button class="link" :disabled="!canWrite(d.accountId, 'lke')" @click="openPoolEditor('edit', p)">调整数量</button></div></article></div>
              </div>
              <div class="topo-note"><Icon name="info" size="xs" /><span>状态与节点列表来自 <span class="mono">GET /lke/clusters/{id}</span>；{{ d.ready || 0 }} / {{ d.nodes || 0 }} 台节点 Ready。{{ allReady ? '节点池已全部就绪。' : '有节点未就绪，页面每 8 秒自动刷新。' }}</span></div>
            </section>
            <div class="lower-panels">
              <section class="card mini-card"><div class="card-head"><span class="ch-ic"><Icon name="activity" /></span><b>容量与自动伸缩</b><span class="meta">AUTOSCALER</span></div><div v-for="(p, i) in (d.pools || [])" :key="p.id" class="auto-row"><b>{{ poolName(p) }}</b><span class="cnt">{{ p.count }} 节点</span><div class="track"><template v-if="p.autoscaler?.enabled && p.autoscaler.max > 0"><em :style="{ left: Math.max(0, (p.autoscaler.min / p.autoscaler.max) * 100) + '%', width: Math.max(0, (p.count - p.autoscaler.min) / p.autoscaler.max * 100) + '%', background: 'none' }"></em><i :style="{ width: Math.min(100, p.count / p.autoscaler.max * 100) + '%', background: poolColor(i) }"></i></template><template v-else><i :style="{ width: '100%', background: poolColor(i) }"></i></template></div><span class="range">{{ p.autoscaler?.enabled ? p.autoscaler.min + '–' + p.autoscaler.max : '固定 · 关闭' }}</span></div><div v-if="!d.pools?.length" class="sum-empty">尚无节点池</div><div class="lower-foot"><span><b>最大 {{ maxNodes }} 节点</b> · 当前 {{ d.nodes || 0 }} · 计划上限 {{ maxNodes - (d.nodes || 0) }} 台可增加</span><button class="link" @click="setTab('pools')">管理节点池<Icon name="arrowr" size="xs" /></button></div></section>
              <section class="card mini-card"><div class="card-head"><span class="ch-ic"><Icon name="terminal" /></span><b>连接集群</b><span class="meta">KUBECTL</span></div><div class="connect-row"><span class="sn">01</span><div><b>下载 kubeconfig</b><small>包含集群管理员凭据，请妥善保管</small></div><button class="btn" :disabled="!canWrite(d.accountId, 'lke')" @click="downloadKubeconfig(d)">下载</button></div><div class="connect-row"><span class="sn">02</span><div><b>在面板内管理资源</b><small>Deployments / Pods / Services / PVC / Nodes</small></div><button class="btn primary" @click="openExplorer(d)"><Icon name="grid" size="xs" />LKE Explorer</button></div><div class="lower-foot"><span>Dashboard 与 kubeconfig 需要 <span class="mono">lke:read_write</span></span><button class="link" @click="setTab('access')">访问与安全<Icon name="arrowr" size="xs" /></button></div></section>
            </div>
          </div>
          <aside class="side-stack">
            <section class="card side-card"><div class="card-head"><span class="ch-ic"><Icon name="gauge" /></span><b>集群概况</b><span class="meta">OVERVIEW</span></div><div class="overview-grid"><div class="ov-cell"><small>状态</small><b :class="d.status === 'ready' ? 'okline' : ''">{{ d.status === 'ready' ? '运行中' : d.status === 'provisioning' ? '创建中' : '未就绪' }}</b></div><div class="ov-cell"><small>Kubernetes 版本</small><b>v{{ d.k8s_version }} <span v-if="!d.upgradeTo" style="color:#1c8764">· 最新</span><span v-else style="color:#ad653f">· 可升级 {{ d.upgradeTo }}</span></b></div><div class="ov-cell"><small>控制平面</small><b>{{ d.control_plane?.high_availability ? '高可用 · 3 副本' : '标准 · 单副本' }}</b></div><div class="ov-cell"><small>访问控制 ACL</small><b>{{ d.control_plane?.acl?.enabled ? '已启用 · ' + aclTotal(d) + ' 条规则' : '未启用' }}</b></div></div><div class="endpointbox"><span>API</span><span class="ep">{{ apiEndpoint || '等待 API endpoint' }}</span><button class="x" :disabled="!apiEndpoint" title="复制 API endpoint" @click="copyText(apiEndpoint)"><Icon name="copy" size="xs" /></button></div><div class="side-link"><span>升级与版本策略</span><span class="sp"></span><small v-if="d.upgradeTo">可升级到 v{{ d.upgradeTo }}</small><small v-else>已经是当前最新版本</small><button v-if="d.upgradeTo" class="btn" style="height:26px;padding:0 9px;font-size:var(--fs-caption)" :disabled="!canWrite(d.accountId, 'lke')" @click="askUpgrade">升级控制平面</button><Icon v-else name="check" size="xs" /></div></section>
            <section class="card side-card"><div class="card-head"><span class="ch-ic"><Icon name="layers" /></span><b>资源分布</b><small>按节点池</small><span class="meta">NODE POOLS</span></div><div class="resline"><span class="rl"><Icon name="server" size="xs" />节点</span><div class="rbar"><i v-for="(p, i) in d.pools" :key="p.id" :style="{ width: barWidth(p.count, d.nodes), background: poolColor(i) }"></i></div><span class="rv">{{ d.nodes || 0 }} 台</span></div><div class="resline"><span class="rl"><Icon name="cpu" size="xs" />vCPU</span><div class="rbar"><i v-for="(p, i) in d.pools" :key="p.id" :style="{ width: barWidth(p.vcpuTotal, d.vcpu), background: poolColor(i) }"></i></div><span class="rv">{{ d.vcpu || 0 }} 核</span></div><div class="resline"><span class="rl"><Icon name="memory" size="xs" />内存</span><div class="rbar"><i v-for="(p, i) in d.pools" :key="p.id" :style="{ width: barWidth(p.memoryTotal, d.memory), background: poolColor(i) }"></i></div><span class="rv">{{ gb(d.memory) }} GB</span></div><div class="reslegend"><span v-for="(p, i) in d.pools" :key="p.id"><i :style="{ background: poolColor(i) }"></i>{{ poolName(p) }} · {{ p.count }} 节点</span></div></section>
            <section class="card side-card fill"><div class="card-head"><span class="ch-ic"><Icon name="activity" /></span><b>节点池状态</b><span class="meta">STATUS</span></div><div v-for="(p, i) in d.pools" :key="p.id" class="eventline" :class="{ warn: isPoolOutdated(p) }"><i class="edot"></i><div><b>{{ poolName(p) }} · {{ p.ready }} / {{ p.count }} 台 Ready</b><small>节点版本 {{ poolVersionText(p) }}{{ isPoolOutdated(p) ? ' · 待回收' : isPoolMixed(p) ? ' · 版本混合，暂不判断' : ' · 与控制平面一致' }}{{ p.autoscaler?.enabled ? ' · 自动伸缩 ' + p.autoscaler.min + '–' + p.autoscaler.max : '' }}</small></div></div><div v-if="!d.pools?.length" class="sum-empty">暂无节点池信息</div><div class="side-link" style="margin-top:auto"><span>查看节点池详情</span><span class="sp"></span><small>{{ outdatedPools.length ? outdatedPools.length + ' 个节点池待回收' : mixedPools.length ? mixedPools.length + ' 个节点池版本混合' : '全部节点池版本一致' }}</small><button class="link" @click="setTab('pools')">管理<Icon name="arrowr" size="xs" /></button></div></section>
          </aside>
        </div>
      </template>

      <template v-else-if="detailTab === 'pools'">
        <div v-if="outdatedPools.length" class="upgrade-banner"><span class="ub-icon"><Icon name="up" /></span><div class="ub-copy"><b>控制平面已升级到 v{{ d.k8s_version }}，{{ outdatedPools.length }} 个节点池仍运行旧版本</b><small>API 升级只更新控制平面。需要回收节点池或逐个回收节点，现有节点才会被替换为 v{{ d.k8s_version }} 的新节点；回收会逐台重建并重新调度 Pod。</small></div><div class="ub-actions"><button class="btn soft" @click="setTab('nodes')"><Icon name="server" size="xs" />查看节点</button><button class="btn primary" :disabled="!canWrite(d.accountId, 'lke')" @click="askRecycleOutdated"><Icon name="reboot" size="xs" />回收全部旧版本节点池</button></div></div>
        <div class="manage-head"><h2>节点池</h2><small>{{ d.pools?.length || 0 }} 个节点池 · {{ d.nodes || 0 }} 个节点</small><span class="sp"></span><span class="hint">标签与污点原地生效；回收节点池不改变 kubeconfig</span><button class="btn primary addpool" :disabled="!canWrite(d.accountId, 'lke') || (d.pools?.length || 0) >= 10" @click="openPoolEditor('create')"><Icon name="plus" size="xs" />添加节点池</button></div>
        <section class="card pool-table-card"><div class="pool-grid head"><span>节点池 / POOL</span><span>节点版本</span><span class="cn">节点</span><span>自动伸缩</span><span class="cn">节点标签 / 污点</span><span style="text-align:right">操作</span></div>
          <div v-for="(p, i) in (d.pools || [])" :key="p.id" class="pool-grid pool-row"><div class="pt-pool"><span class="pt-mark" :style="{ color: poolColor(i) }"><Icon name="server" /></span><div class="pt-copy"><b>{{ poolName(p) }}<span class="pid">POOL #{{ p.id }}</span></b><small>{{ p.typeLabel || p.type }} · {{ p.vcpus || 0 }} vCPU · {{ gb(p.memory) }} GB · {{ p.class ? (TYPE_CLASS[p.class] || p.class) : '' }}</small></div></div><div class="pt-ver"><span class="chip">{{ poolVersionText(p) }}</span><span v-if="isPoolOutdated(p)" class="pill warn"><i></i>待回收</span><span v-else-if="isPoolMixed(p)" class="pill gray"><i></i>版本混合</span><span v-else class="pill ok"><i></i>已同步</span></div><div class="pt-nodes"><b>{{ p.ready }} / {{ p.count }}</b><small>Ready</small></div><div class="pt-auto"><span class="pill" :class="p.autoscaler?.enabled ? 'blue' : 'gray'">{{ p.autoscaler?.enabled ? '自动伸缩 ' + p.autoscaler.min + '–' + p.autoscaler.max : '自动伸缩关闭' }}</span><small v-if="p.autoscaler?.enabled">当前 {{ p.count }} 台 · 最多 {{ p.autoscaler.max }} 台</small></div><div class="pt-tags"><span v-for="([k, v]) in Object.entries(p.labels || {})" :key="k" class="kv">{{ k }}={{ v }}</span><span v-if="!Object.keys(p.labels || {}).length" class="none">无标签</span><span v-if="!p.taints?.length" class="none">污点 · 无</span><span v-for="t in (p.taints || [])" :key="t.key + t.value + t.effect" class="kv taint">{{ t.key }}{{ t.value ? '=' + t.value : '' }}:{{ t.effect }}</span></div><div class="pt-actions"><button class="btn" :disabled="!canWrite(d.accountId, 'lke')" @click="openPoolEditor('edit', p)"><Icon name="edit" size="xs" />编辑节点池</button><button class="btn" :disabled="!canWrite(d.accountId, 'lke')" @click="askRecyclePool(p)"><Icon name="reboot" size="xs" />回收</button><button class="btn icon red" title="删除节点池" :disabled="!canWrite(d.accountId, 'lke') || d.pools.length <= 1" @click="askDeletePool(p)"><Icon name="trash" size="xs" /></button></div></div>
          <div v-if="!d.pools?.length" class="lk-empty">尚未读取到节点池信息。</div>
        </section>
        <div class="pool-lower"><section class="card lower-card"><div class="card-head"><span class="ch-ic"><Icon name="reboot" /></span><b>回收节点池会发生什么</b><span class="meta">RECYCLE</span></div><ul class="lower-list"><li><Icon name="check" size="xs" /><span><b>逐台替换</b>：每台旧节点被删除，并用控制平面当前版本重建为新节点。</span></li><li><Icon name="check" size="xs" /><span><b>工作负载重新调度</b>：请先配置 PodDisruptionBudget 与副本，并保留足够容量。</span></li><li><Icon name="check" size="xs" /><span><b>本地存储会被清空</b>：hostPath、local PV、emptyDir 数据不会迁移。</span></li></ul></section><section class="card lower-card"><div class="card-head"><span class="ch-ic"><Icon name="key" /></span><b>节点池操作与 API</b><span class="meta">LKE POOL API</span></div><div class="api-list"><div class="api-row"><span class="api-method">PUT</span><span class="api-path">/lke/clusters/{id}/pools/{poolId}</span><span class="api-note">数量、伸缩、标签、污点</span></div><div class="api-row"><span class="api-method post">POST</span><span class="api-path">…/pools/{poolId}/recycle</span><span class="api-note">逐台替换节点</span></div><div class="api-row"><span class="api-method delete">DELETE</span><span class="api-path">…/pools/{poolId}</span><span class="api-note">删除池与节点</span></div><div class="api-row"><span class="api-method post">POST</span><span class="api-path">/lke/clusters/{id}/pools</span><span class="api-note">添加新节点池</span></div></div></section></div>
      </template>

      <template v-else-if="detailTab === 'nodes'">
        <div class="manage-head"><h2>节点</h2><small>{{ allNodes.length }} 台 · {{ d.ready || 0 }} Ready</small><span class="sp"></span><span class="hint">节点是 LKE 管理的实例；扩容 / 回收优先在节点池操作，回收会重建并清空本地存储</span></div>
        <section class="card pool-table-card"><table class="lk-simple-table"><thead><tr><th>节点 / POOL</th><th>状态</th><th>角色</th><th>节点池版本</th><th>内网 IP / 公网 IP</th><th>实例状态</th><th>操作</th></tr></thead><tbody><tr v-for="n in allNodes" :key="n.id"><td><div class="cluster-name"><span class="kmark"><Icon name="server" size="s" /></span><div><b>{{ n.label }}</b><small>#{{ n.id }} · POOL #{{ n.poolId }}</small></div></div></td><td><span class="pill" :class="n.status === 'ready' ? 'ok' : 'warn'"><i></i>{{ n.status === 'ready' ? 'Ready' : '未就绪' }}</span></td><td>{{ n.role || 'worker' }}</td><td><span class="chip">v{{ n.k8sVersion || '—' }}</span></td><td class="mono">{{ n.ipv4?.join(' · ') || '—' }}</td><td>{{ n.instanceStatus || '—' }}</td><td><button class="btn" :disabled="!canWrite(d.accountId, 'lke')" @click="askRecycleNode(n)"><Icon name="reboot" size="xs" />回收节点</button></td></tr><tr v-if="!allNodes.length"><td colspan="7" class="lk-empty">尚未读取到节点。</td></tr></tbody></table></section>
        <div class="pool-note" style="margin-top:12px"><Icon name="alert" size="xs" /><span>节点标签与污点通过所属节点池整组配置；升级后只有控制平面更新，旧节点池会显示「待回收」，需回收才会运行新版本。</span></div>
      </template>

      <template v-else>
        <div class="access-grid">
          <div class="access-col">
            <section class="card access-card">
              <div class="card-head"><span class="ch-ic"><Icon name="lock" /></span><b>控制平面访问控制（ACL）</b><small>限制哪些公网来源可以访问 Kubernetes API</small></div>
              <div class="acl-head" style="margin-top:11px"><span class="cp-ico acl"><Icon name="shield" /></span><div class="cp-copy"><b>{{ aclEnabledEdit ? 'ACL 将启用' : 'ACL 已关闭' }}</b><small>默认策略：{{ aclEnabledEdit ? 'DENY' : 'ALLOW' }} · 仅允许列表中的 IPv4 / IPv6 地址或 CIDR</small></div><span class="acl-state"><span v-if="d.control_plane?.acl?.enabled" class="pill ok"><i></i>生效中</span><span v-else class="pill gray">未启用</span><span class="toggle" :class="{ on: aclEnabledEdit }" role="switch" :aria-checked="aclEnabledEdit" tabindex="0" @click="toggleAclEdit" @keydown.enter.prevent="toggleAclEdit"></span></span></div>
              <div class="acl-body"><div class="acl-caption">允许的地址或 CIDR <small>{{ aclRules.length }} 条规则 · {{ aclEnabledEdit ? '留空时拒绝所有公网访问' : '关闭 ACL 时规则不生效' }}</small></div>
                <div v-if="aclRules.length" class="rule-list"><div v-for="(r, i) in aclRules" :key="r.family + r.cidr" class="rule"><span class="rule-kind">{{ r.family }}</span><span class="rule-cidr">{{ r.cidr }}</span><button type="button" class="x" @click="aclRules.splice(i, 1)" :aria-label="'移除 ' + r.cidr"><Icon name="x" size="xs" /></button></div></div><div v-else class="lk-warnline" style="margin:6px 0 2px">尚无允许的地址；{{ aclEnabledEdit ? '启用前必须至少添加一条规则。' : '开启 ACL 后需要添加规则。' }}</div>
                <div class="rule-add"><div class="input"><Icon name="plus" size="s" style="margin-right:6px;color:#7a9686" /><input v-model="aclInput" placeholder="添加 IPv4 / IPv6 地址或 CIDR，例如 192.0.2.10/32…" autocomplete="off" aria-label="ACL 规则输入" @keydown.enter.prevent="addAclRule" /></div><button type="button" class="btn" @click="addAclRule">添加规则</button></div>
                <div v-if="aclError" class="lk-error">{{ aclError }}</div>
                <div class="callout warn" style="margin-top:9px"><Icon name="alert" size="xs" /><span>ACL 启用后不可撤销，之后只能切换开关状态或更新规则。首次生效可能因 DNS 传播等待数小时；更新期间请保留现有允许来源。{{ !d.control_plane?.acl?.enabled && aclEnabledEdit ? ' 保存后该集群即采用 ACL。' : '' }}</span></div>
                <div class="access-foot"><button type="button" class="btn primary" :disabled="!aclDirty || aclSaving || !canWrite(d.accountId, 'lke')" @click="saveAcl"><span v-if="aclSaving" class="lk-spin"></span><Icon v-else name="check" size="xs" />{{ aclSaving ? '保存中…' : '保存 ACL 修改' }}</button><span class="save-note">{{ !canWrite(d.accountId, 'lke') ? '当前 Token 只读，不能修改 ACL' : aclDirty ? '仅提交有变更的规则；使用 PUT /lke/clusters/' + d.id + '/control_plane_acl' : '当前规则与已生效配置一致' }}</span><span class="sp"></span><span style="color:#8a9f92;font:400 var(--fs-caption)/var(--lh-caption) var(--cn)">默认策略 {{ aclEnabledEdit ? 'DENY' : 'ALLOW' }}</span></div>
              </div>
            </section>
            <section class="card access-card"><div class="card-head"><span class="ch-ic"><Icon name="key" /></span><b>连接凭证与 Dashboard</b><small>kubeconfig 与 Dashboard 都提供集群管理权限</small><span class="meta">ACCESS</span></div><div class="cred-list"><div class="cred-row"><span class="cico"><Icon name="file" /></span><div class="ccopy"><b>kubeconfig <span class="pill ok" style="height:18px;font-size:var(--fs-caption)"><i></i>已生成</span></b><small>包含集群管理员凭据；下载需要 <span class="mono">lke:read_write</span></small></div><button class="btn" :disabled="!canWrite(d.accountId, 'lke')" @click="downloadKubeconfig(d)"><Icon name="download" size="xs" />下载 kubeconfig</button><button class="btn" :disabled="!canWrite(d.accountId, 'lke')" @click="askRegenerate"><Icon name="reboot" size="xs" />重新生成</button></div><div class="cred-row"><span class="cico"><Icon name="terminal" /></span><div class="ccopy"><b>Kubernetes Dashboard</b><small v-if="dashboardLoading">正在检查 Dashboard 地址…</small><small v-else-if="!dashboardUrl(d)">Dashboard 暂不可用：{{ dashboardError || '当前集群未返回 Dashboard 地址' }}。<button type="button" style="border:0;background:none;padding:0;margin-left:3px;color:#2d765f;font:inherit;cursor:pointer;text-decoration:underline" @click="recheckDashboard">重新检查</button></small><small v-else>通过 <span class="mono">GET /lke/clusters/{{ d.id }}/dashboard</span> 获取登录 URL</small></div><button class="btn" :disabled="!dashboardUrl(d)" :title="dashboardHint(d)" @click="dashboard(d)"><Icon name="external" size="xs" />打开 Dashboard</button></div></div><div class="callout warn" style="margin-top:10px"><Icon name="alert" size="xs" /><span><b>重新生成 kubeconfig 会让旧文件立即失效。</b> 该操作不会更改集群、节点池或 ACL；重新下载新文件后请更新 CI / 运维机上的凭据。请勿把 kubeconfig 提交到 Git 仓库或共享给无关人员。</span></div></section>
            <section class="card access-card" style="background:linear-gradient(150deg,#183326,#10251b);border-color:rgba(255,255,255,.08);color:#eef7f1"><div class="card-head"><span class="ch-ic" style="background:rgba(255,255,255,.08);color:#ff9a74"><Icon name="lock" /></span><b style="color:#f3faf5">安全提示</b><span class="meta" style="color:#92ad9e">BEYOND LUMEN</span></div><div style="margin-top:8px;color:#b4cbbd;font:400 var(--fs-caption)/var(--lh-caption) var(--cn)">LKE 的 ACL 只保护控制平面 API 端点；应用流量与 Ingress 仍需通过 NodeBalancer、防火墙和 Kubernetes NetworkPolicy 管理。启用 ACL 前请确认当前出口 IP、CI Runner 与运维跳板机已加入允许列表。Explorer 的资源请求由服务端使用 kubeconfig 发起，kubeconfig 本身不会下发到浏览器。</div></section>
          </div>
          <aside class="access-col">
            <section class="card access-card"><div class="card-head"><span class="ch-ic"><Icon name="shield" /></span><b>高可用控制平面</b><span class="meta">AVAILABILITY</span></div><div class="ha-hero"><span class="hi"><Icon name="shield" /></span><div><b>{{ d.control_plane?.high_availability ? '高可用控制平面已启用' : '尚未启用高可用控制平面' }}</b><small>{{ d.control_plane?.high_availability ? '3 个控制平面副本 · 自动故障转移' : '当前为单副本控制平面，升级时会有短暂中断风险' }}</small></div><span v-if="d.control_plane?.high_availability" class="lockstate"><Icon name="lock" size="xs" />已开启 · 不可关闭</span><button v-else class="btn primary" :disabled="!canWrite(d.accountId, 'lke')" @click="askEnableHa">启用高可用</button></div><div v-if="d.control_plane?.high_availability" class="replica-row"><span><b>01</b>control-plane</span><span><b>02</b>control-plane</span><span><b>03</b>control-plane</span></div><div class="ha-facts"><div class="ha-fact"><Icon name="check" size="xs" /><span>控制平面组件（etcd、API Server 等）多副本，单点故障时自动切换。</span></div><div class="ha-fact"><Icon name="check" size="xs" /><span>HA 开启状态写入集群对象，之后无法通过 API 关闭。</span></div><div class="ha-fact"><Icon name="alert" size="xs" style="color:#b8744d" /><span>创建时开启不影响节点；如果为已有集群从单副本升级到 HA，Linode 会逐台替换所有节点并清空本地存储。</span></div></div><div class="access-foot"><span class="save-note">控制平面 HA 配置：<span class="mono">control_plane.high_availability</span></span><span class="sp"></span><span class="pill gray">{{ d.control_plane?.high_availability ? '当前 3 副本 · 额外计费' : '当前单副本' }}</span></div></section>
            <section class="card access-card"><div class="card-head"><span class="ch-ic"><Icon name="key" /></span><b>操作权限</b><small>由所属账号 Token 的 scope 决定</small><span class="meta">SCOPES</span></div><div class="perm-list"><div class="perm-row"><span class="code">lke:read_only</span><small>查看集群、节点池与访问设置</small></div><div class="perm-row"><span class="code">lke:read_write</span><small>创建 / 升级 / 回收 / 删除；修改计数与访问控制；获取 kubeconfig</small></div><div class="perm-row"><span class="code">account:read_only</span><small>读取 VPC 与可用类型等辅助数据</small></div></div><div class="callout info" style="margin-top:10px"><Icon name="info" size="xs" /><span>{{ canWrite(d.accountId, 'lke') ? '当前 Token 具备 lke:read_write，可以提交写操作。' : '当前 Token 只有 lke:read_only：所有写操作按钮已禁用。' }} 下载 kubeconfig、修改控制平面与 Explorer 连接都需要 <span class="mono">lke:read_write</span>；Token 管理入口在「凭据与账号」。</span></div></section>
          </aside>
        </div>
      </template>
    </main>
  </div>

  <div v-else class="lke-app lk-page-root lk-list-root">
    <main class="lke-main">
      <header class="create-head">
        <div class="create-title"><div class="eyebrow"><i></i>LINODE <span class="slash">/</span> 计算 <span class="slash">/</span> <span class="cn">KUBERNETES</span> <span class="slash">/</span> LKE CLUSTERS</div><h1>Kubernetes 集群</h1><p>创建与管理 Linode Kubernetes Engine 集群；节点池、升级与控制平面访问边界都在这里。</p></div>
        <span class="sp"></span>
        <div class="head-actions"><span class="sync"><i></i>{{ nowText }}</span><button class="btn" :disabled="listLoading" @click="refreshList"><span v-if="listLoading" class="spin-ring"></span><Icon v-else name="refresh" size="s" />刷新</button><button class="btn primary" :disabled="!store.accounts.some(a => canWrite(a.id, 'lke'))" :title="store.accounts.some(a => canWrite(a.id, 'lke')) ? '创建新的 LKE 集群' : '需要至少一个具有 lke:read_write 权限的账号'" @click="openCreate"><Icon name="plus" size="s" />创建集群</button></div>
      </header>
      <section class="stat-grid">
        <article class="card stat-card"><div class="stat-head"><Icon name="k8s" size="s" />集群<span class="mark">CLUSTERS</span></div><div class="stat-value">{{ items.length }}<small>个 · {{ new Set(items.map(c => c.accountId)).size }} 个账号</small></div><div class="stat-sub"><b>{{ items.filter(c => c.status === 'ready').length }}</b> 个运行中 · <b>{{ upgradable }}</b> 个可升级</div><div class="stat-bar"><i v-for="(b, i) in clusterBars" :key="i" :style="{ width: b.width + '%', background: b.color }"></i></div></article>
        <article class="card stat-card"><div class="stat-head"><Icon name="server" size="s" />工作节点<span class="mark">NODES</span></div><div class="stat-value">{{ totals.nodes }}<small>台</small></div><div class="stat-sub"><b>{{ totals.ready }}</b> Ready · <b :style="{ color: totals.nodes > totals.ready ? '#ba5b30' : '' }">{{ totals.nodes - totals.ready }}</b> 未就绪</div><div class="stat-bar"><i :style="{ width: barWidth(totals.ready, totals.nodes), background: '#263d32' }"></i><i :style="{ width: barWidth(totals.nodes - totals.ready, totals.nodes), background: '#ff8a5d' }"></i></div></article>
        <article class="card stat-card"><div class="stat-head"><Icon name="cpu" size="s" />总 vCPU<span class="mark">CAPACITY</span></div><div class="stat-value">{{ totals.vcpu }}<small>核</small></div><div class="stat-sub">按 {{ poolCount }} 个节点池的规格汇总</div><div class="stat-bar"><i v-for="(b, i) in vcpuBars" :key="i" :style="{ width: b.width + '%', background: b.color }"></i></div></article>
        <article class="card stat-card"><div class="stat-head"><Icon name="memory" size="s" />总内存<span class="mark">MEMORY</span></div><div class="stat-value">{{ gb(totals.memory) }}<small>GB</small></div><div class="stat-sub">按节点规格 × 数量汇总，非实时用量</div><div class="stat-bar"><i v-for="(b, i) in memoryBars" :key="i" :style="{ width: b.width + '%', background: b.color }"></i></div></article>
      </section>
      <div class="toolbar"><div class="seg"><button type="button" :class="{ on: groupMode === 'account' }" @click="groupMode = 'account'">按账号 <b>{{ items.length }}</b></button><button type="button" :class="{ on: groupMode === 'region' }" @click="groupMode = 'region'">按地域</button><button type="button" :class="{ on: groupMode === 'type' }" @click="groupMode = 'type'">按版本</button></div><div class="right"><select v-model="statusFilter" class="lk-selectish" aria-label="状态筛选"><option value="all">全部状态</option><option value="ready">运行中</option><option value="other">未就绪 / 创建中</option></select><select v-model="versionFilter" class="lk-selectish" aria-label="版本筛选"><option value="all">版本：全部</option><option v-for="v in versions" :key="v" :value="v">v{{ v }}</option></select><span>共 {{ filtered.length }} 个集群</span></div></div>
      <div v-if="listLoading && !items.length" class="card table-card"><div class="lk-loading"><span class="lk-spin"></span>正在加载 Kubernetes 集群…</div></div>
      <div v-else-if="!items.length" class="card table-card"><div class="lk-empty" style="padding:44px 20px"><Icon name="k8s" size="l" /><div style="margin:8px 0 4px;font-weight:600;color:#3a5c47">还没有 Kubernetes 集群</div><div>点击「创建集群」添加第一个 LKE 集群；已有集群若未显示，请检查账号 Token 是否包含 lke:read_only。</div><button class="btn primary" style="margin-top:14px" :disabled="!store.accounts.some(a => canWrite(a.id, 'lke'))" @click="openCreate"><Icon name="plus" size="s" />创建集群</button></div></div>
      <div v-else-if="!filtered.length" class="card table-card"><div class="lk-empty" style="padding:34px 20px">没有符合当前筛选条件的集群。<button class="btn" style="margin-left:10px" @click="statusFilter = 'all'; versionFilter = 'all'; store.search.lke = ''">清除筛选</button></div></div>
      <template v-else>
        <section v-for="g in grouped" :key="g.key" class="account-block">
          <div class="account-head"><span class="acct-dot" :style="{ background: g.color }">{{ g.char }}</span><b>{{ g.label }}</b><small>{{ g.sub }}</small><span class="num">{{ g.items.length }} 个集群</span></div>
          <div class="card table-card"><table class="clusters"><thead><tr><th>集群</th><th>状态</th><th>版本</th><th>地域</th><th>节点池</th><th>节点</th><th>vCPU</th><th>内存</th><th>控制平面</th><th></th></tr></thead><tbody><tr v-for="c in g.items" :key="c.accountId + ':' + c.id" class="lk-clickable" :class="{ busy: !!ops[c.accountId + ':' + c.id] }" @click="openDetail(c)"><td><div class="cluster-name"><span class="kmark"><Icon name="k8s" size="m" /></span><div><b>{{ c.label }}</b><small>#{{ c.id }} · 创建于 {{ dateOnly(c.created) }}</small></div></div></td><td><span v-if="c.status === 'ready'" class="pill ok"><i></i>运行中</span><span v-else class="pill warn"><i></i>{{ c.status === 'provisioning' ? '创建中' : '未就绪' }}</span></td><td><div class="version-cell"><span class="chip">v{{ c.k8s_version }}</span><span v-if="c.upgradeTo" class="ver-up"><Icon name="up" size="xs" />可升级 {{ c.upgradeTo }}</span><span v-else class="pill gray">最新</span></div></td><td>{{ regionName(c.region) }}</td><td><div v-if="c.pools" class="pool-mini"><span v-for="(p, i) in c.pools" :key="p.id" class="pool-dot" :style="{ '--c': poolColor(i) }"><i></i>{{ poolName(p) }} {{ p.count }}</span></div><span v-else class="lk-muted">—</span></td><td class="nodes-cell"><b>{{ c.nodes ?? '—' }}{{ c.nodes != null ? '' : '' }}</b><small v-if="c.pools">{{ c.ready }} / {{ c.nodes }} Ready</small></td><td class="mono" style="color:#234533;font-weight:600">{{ c.vcpu ?? '—' }}</td><td class="mono" style="color:#234533;font-weight:600">{{ c.memory != null ? gb(c.memory) + ' GB' : '—' }}</td><td><span v-if="c.control_plane?.high_availability" class="pill blue"><Icon name="shield" size="xs" />高可用 · 3</span><span v-else class="pill gray">单控制平面</span></td><td><div class="row-actions" @click.stop><button class="row-btn" :title="dashboardHint(c)" :disabled="dashboardBlocked(c)" @click="dashboard(c)"><Icon name="terminal" size="s" /></button><button class="row-btn" title="下载 kubeconfig" :disabled="!canWrite(c.accountId, 'lke')" @click="downloadKubeconfig(c)"><Icon name="download" size="s" /></button><button class="row-btn" title="LKE Explorer 资源管理" @click="openExplorer(c)"><Icon name="grid" size="s" /></button></div></td></tr></tbody></table></div>
        </section>
      </template>
    </main>
  </div>

  <LkePoolEditor :show="poolEditor.show" :mode="poolEditor.mode" :pool="poolEditor.target" :region="d?.region || ''" :types="nodeTypes" :saving="poolEditor.saving" :error="poolEditor.error" @close="closePoolEditor" @save="savePool" />
  <LkeConfirm :show="confirm.show" :title="confirm.title" :sub="confirm.sub" :items="confirm.items" :confirm-text="confirm.confirmText" :danger="confirm.danger" :icon="confirm.icon" :busy="confirm.busy" @close="closeConfirm" @confirm="runConfirm" />
`,
  setup(props) {
    const creating = ref(false), explorerCluster = ref(null), detailTab = ref('overview'), groupMode = ref('account'), statusFilter = ref('all'), versionFilter = ref('all');
    const now = ref(Date.now()), lastLoaded = ref(Date.now()), poolEditor = reactive({ show: false, mode: 'create', target: null, error: '', saving: false });
    const confirm = reactive({ show: false, title: '', sub: '', items: [], confirmText: '确认', danger: false, icon: 'alert', busy: false, action: null });
    const options = ref(null); let optionsAccount = '';
    let pollTimer, clockTimer;
    const items = computed(() => store.res.lke.items || []);
    const listLoading = computed(() => store.res.lke.loading);
    const accountNameOf = id => store.accounts.find(a => a.id === id)?.name || store.accounts.find(a => a.id === id)?.email || id;
    const accountEmail = id => store.accounts.find(a => a.id === id)?.email || '';
    const accountColorOf = id => accountColor(id);
    const accountChar = c => (accountNameOf(c.accountId) || '?').trim().slice(0, 1);
    const poolColor = i => POOL_COLORS[i % POOL_COLORS.length];
    const poolName = p => poolNameOf(p);
    const barWidth = (v, total) => total ? Math.max(0, Math.min(100, v / total * 100)).toFixed(2) + '%' : '0%';
    const wirePath = (i, n) => { const step = 1000 / Math.max(n, 1); const x = (i + .5) * step; const d = Math.abs(x - 500) < 2 ? 'M500 0 L500 76' : 'M500 0 C500 42 ' + x.toFixed(1) + ' 20 ' + x.toFixed(1) + ' 76'; return d; };
    const totals = computed(() => { const withPools = items.value.filter(c => c.pools); return { nodes: withPools.reduce((s, c) => s + (c.nodes || 0), 0), ready: withPools.reduce((s, c) => s + (c.ready || 0), 0), vcpu: withPools.reduce((s, c) => s + (c.vcpu || 0), 0), memory: withPools.reduce((s, c) => s + (c.memory || 0), 0) }; });
    const poolCount = computed(() => items.value.reduce((s, c) => s + (c.pools?.length || 0), 0));
    const upgradable = computed(() => items.value.filter(c => c.upgradeTo).length);
    const clusterBars = computed(() => { const ready = items.value.filter(c => c.status === 'ready').length; return [{ width: items.value.length ? ready / items.value.length * 100 : 0, color: '#2f6650' }, { width: items.value.length ? (items.value.length - ready) / items.value.length * 100 : 0, color: '#ff8a5d' }]; });
    const shares = (key, fmt) => computed(() => { const list = items.value.filter(c => c.pools); const total = list.reduce((s, c) => s + (c[key] || 0), 0) || 1; return list.map((c, i) => ({ label: c.label, width: (c[key] || 0) / total * 100, color: POOL_COLORS[i % POOL_COLORS.length] })); });
    const vcpuBars = shares('vcpu'), memoryBars = shares('memory');
    const versions = computed(() => [...new Set(items.value.map(c => c.k8s_version).filter(Boolean))].sort());
    const filtered = computed(() => { const k = String(store.search.lke || '').trim().toLowerCase(); return items.value.filter(c => { if (statusFilter.value === 'ready' && c.status !== 'ready') return false; if (statusFilter.value === 'other' && c.status === 'ready') return false; if (versionFilter.value !== 'all' && c.k8s_version !== versionFilter.value) return false; if (!k) return true; return [c.label, c.id, c.region, regionName(c.region), c.k8s_version, c.accountName, ...(c.tags || []), ...((c.pools || []).flatMap(p => [p.typeLabel, ...(p.tags || []), ...Object.values(p.labels || {})]))].some(v => String(v ?? '').toLowerCase().includes(k)); }); });
    const grouped = computed(() => { const map = new Map(); for (const c of filtered.value) { let key, label, sub, color, char; if (groupMode.value === 'account') { key = c.accountId; label = c.accountName || accountNameOf(c.accountId); sub = accountEmail(c.accountId); color = accountColorOf(c.accountId); char = (label || '?').trim().slice(0, 1); } else if (groupMode.value === 'region') { key = c.region; label = regionName(c.region); sub = c.region; color = '#3d7360'; char = '地'; } else { key = c.k8s_version; label = 'Kubernetes v' + c.k8s_version; sub = '全部账号'; color = '#6c95af'; char = 'K'; } if (!map.has(key)) map.set(key, { key, label, sub, color, char, items: [] }); map.get(key).items.push(c); } return [...map.values()]; });
    const nowText = computed(() => { const d = new Date(Math.max(now.value, lastLoaded.value)); return '更新于 ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()); });
    const lastClock = computed(() => { const d = new Date(now.value); return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()); });
    async function refreshList() { try { await loadResource('lke', { quiet: true, force: true }); lastLoaded.value = Date.now(); } catch (e) { toast.push({ type: 'error', title: '刷新失败', desc: e.message }); } }
    function openCreate() { creating.value = true; }
    const createAccountId = computed(() => store.accounts.find(a => canWrite(a.id, 'lke'))?.id || '');
    function onCreated(c) { creating.value = false; refreshList(); if (c?.id) store.details.lke = { accountId: c.accountId, id: c.id, label: c.label || '新集群' }; }
    function openDetail(c) { detailTab.value = 'overview'; fetched.value = null; detailError.value = ''; store.details.lke = { accountId: c.accountId, id: c.id, label: c.label }; document.querySelector('.main')?.scrollTo(0, 0); }
    function closeDetail() { store.details.lke = null; fetched.value = null; detailError.value = ''; detailTab.value = 'overview'; refreshList(); }
    function openExplorer(c) { const src = c?.pools ? c : (d.value || c); explorerCluster.value = { accountId: src.accountId, id: src.id, label: src.label, region: src.region, k8s_version: src.k8s_version, status: src.status, accountName: src.accountName }; }
    function closeExplorer() { explorerCluster.value = null; if (store.details.lke) loadDetail({ quiet: true }); }
    // ----- detail -----
    const fetched = ref(null), detailLoading = ref(false), detailError = ref('');
    const selKey = computed(() => store.details.lke ? store.details.lke.accountId + ':' + store.details.lke.id : null);
    const d = computed(() => fetched.value && fetched.value.accountId === store.details.lke?.accountId && String(fetched.value.id) === String(store.details.lke?.id) ? fetched.value : null);
    const writable = computed(() => !!d.value && canWrite(d.value.accountId, 'lke'));
    const apiEndpoint = computed(() => d.value?.endpoints?.[0] || '');
    // ----- dashboard URL 状态（D-09：空 / 非 http(s) URL 不打开新窗口） -----
    const dashboardStates = reactive({});
    const dashboardPending = new Map();
    const dashboardKey = c => (c ? c.accountId + ':' + c.id : '');
    const dashboardStateOf = c => dashboardStates[dashboardKey(c)] || null;
    const dashboardUrl = c => dashboardStateOf(c)?.url || '';
    const dashboardLoading = computed(() => !!dashboardStateOf(d.value)?.loading);
    const dashboardError = computed(() => dashboardStateOf(d.value)?.error || '');
    const dashboardHint = c => {
      const s = dashboardStateOf(c);
      if (!s) return '打开 Dashboard';
      if (s.loading) return '正在检查 Dashboard 地址…';
      if (!s.url) return s.error ? 'Dashboard 暂不可用：' + s.error : '当前集群未返回 Dashboard 地址，可稍后重试';
      return '打开 Dashboard';
    };
    const dashboardBlocked = c => { const s = dashboardStateOf(c); return !!s && (s.loading || !s.url); };
    const allReady = computed(() => !!d.value && d.value.nodes > 0 && (d.value.ready || 0) === d.value.nodes);
    const allNodes = computed(() => (d.value?.pools || []).flatMap(p => (p.nodes || []).map(n => ({ ...n, poolName: poolName(p), poolId: p.id, role: p.labels?.role || 'worker', k8sVersion: n.k8sVersion || p.k8sVersion || d.value.k8s_version }))));
    const outdatedPools = computed(() => (d.value?.pools || []).filter(p => isPoolOutdated(p)));
    const mixedPools = computed(() => (d.value?.pools || []).filter(p => isPoolMixed(p)));
    const maxNodes = computed(() => (d.value?.pools || []).reduce((s, p) => s + Math.max(p.count || 0, p.autoscaler?.max || 0), 0));
    const poolOutdated = (p, controlVersion) => isPoolVersionOutdated(p?.k8sVersion, controlVersion);
    const isPoolMixed = p => String(p?.k8sVersion ?? '').trim().toLowerCase() === 'mixed';
    const isPoolOutdated = p => poolOutdated(p, d.value?.k8s_version);
    const poolVersionText = p => formatPoolVersion(p?.k8sVersion, d.value?.k8s_version);
    const poolVersionBadge = c => (c.pools || []).some(p => poolOutdated(p, c.k8s_version)) ? '节点池待回收' : '';
    function aclTotal(c) { const a = c.control_plane?.acl?.addresses || {}; return (a.ipv4?.length || 0) + (a.ipv6?.length || 0); }
    async function loadDetail({ quiet = false } = {}) {
      const sel = store.details.lke; if (!sel) return;
      if (!quiet) detailLoading.value = true;
      try {
        const r = await api(`/accounts/${sel.accountId}/lke/${sel.id}`);
        if (store.details.lke && store.details.lke.accountId === sel.accountId && String(store.details.lke.id) === String(sel.id)) {
          fetched.value = r; detailError.value = '';
          if (detailTab.value !== 'access' || !aclDirty.value) syncAcl();
          ensureOptions(sel.accountId);
          const dash = dashboardStateOf(sel);
          if (!dash || (!dash.loading && !dash.url)) loadDashboard(sel, { force: true });
        }
      } catch (e) { if (!quiet) { detailError.value = e.message; } else if (!fetched.value) detailError.value = e.message; }
      finally { detailLoading.value = false; }
    }
    async function ensureOptions(accountId) {
      if (!accountId) return null;
      if (options.value && optionsAccount === accountId) return options.value;
      if (optionsLoading.has(accountId)) return optionsLoading.get(accountId);
      const p = api('/lke-options?accountId=' + encodeURIComponent(accountId)).then(r => { if (store.details.lke?.accountId === accountId || true) { options.value = r; optionsAccount = accountId; } return r; }).finally(() => optionsLoading.delete(accountId));
      optionsLoading.set(accountId, p); return p;
    }
    const optionsLoading = new Map();
    const nodeTypes = computed(() => options.value?.nodeTypes || []);
    function openPoolEditor(mode, p = null) {
      if (!writable.value) return;
      poolEditor.mode = mode; poolEditor.target = p; poolEditor.error = ''; poolEditor.saving = false;
      ensureOptions(d.value?.accountId).then(() => { if (options.value) poolEditor.show = true; else toast.push({ type: 'error', title: '无法读取节点规格', desc: '请稍后重试' }); }).catch(e => toast.push({ type: 'error', title: '无法读取节点规格', desc: e.message }));
    }
    function closePoolEditor() { if (!poolEditor.saving) poolEditor.show = false; }
    async function savePool(payload) {
      if (!writable.value || poolEditor.saving) return;
      poolEditor.saving = true; poolEditor.error = '';
      try {
        const base = `/accounts/${d.value.accountId}/lke/${d.value.id}/pools` + (poolEditor.mode === 'edit' ? '/' + poolEditor.target.id : '');
        await api(base, { method: poolEditor.mode === 'edit' ? 'PUT' : 'POST', body: payload });
        toast.push({ type: 'success', title: poolEditor.mode === 'edit' ? '节点池已更新' : '节点池已添加', desc: poolEditor.mode === 'edit' ? '标签、污点、数量与自动伸缩设置已提交，节点可能需要一些时间就绪。' : '新节点正在加入集群，通常需要几分钟。' });
        poolEditor.show = false; await loadDetail({ quiet: true }); refreshList();
      } catch (e) { poolEditor.error = e.message; }
      finally { poolEditor.saving = false; }
    }
    // ----- access tab / ACL editor -----
    const aclRules = ref([]), aclEnabledEdit = ref(false), aclInput = ref(''), aclError = ref(''), aclSaving = ref(false);
    const aclOriginalRules = computed(() => { const a = d.value?.control_plane?.acl?.addresses || {}; return [...(a.ipv4 || []).map(c => ({ cidr: c, family: 'IPv4' })), ...(a.ipv6 || []).map(c => ({ cidr: c, family: 'IPv6' }))]; });
    const aclDirty = computed(() => aclEnabledEdit.value !== !!d.value?.control_plane?.acl?.enabled || !sameAcl(aclRules.value.map(r => r.cidr), aclOriginalRules.value.map(r => r.cidr)));
    function syncAcl() { const a = d.value?.control_plane?.acl; aclEnabledEdit.value = !!a?.enabled; aclRules.value = [...(a?.addresses?.ipv4 || []).map(cidr => ({ cidr, family: 'IPv4' })), ...(a?.addresses?.ipv6 || []).map(cidr => ({ cidr, family: 'IPv6' }))]; aclInput.value = ''; aclError.value = ''; }
    function toggleAclEdit() { aclEnabledEdit.value = !aclEnabledEdit.value; aclError.value = ''; }
    function addAclRule() { aclError.value = ''; const r = familyOf(aclInput.value); if (r.error) { aclError.value = r.error; return; } if (aclRules.value.some(x => x.cidr === r.cidr)) { aclError.value = '允许列表中已存在该地址'; return; } aclRules.value.push(r); aclInput.value = ''; }
    function setTab(tab) { detailTab.value = tab; if (tab === 'access') syncAcl(); }
    // ----- confirms -----
    function ask(opts) { Object.assign(confirm, { show: true, busy: false, danger: false, icon: 'alert', title: '', sub: '', items: [], confirmText: '确认', action: null }, opts); }
    function closeConfirm() { if (!confirm.busy) confirm.show = false; }
    async function runConfirm() { if (confirm.busy || !confirm.action) return; confirm.busy = true; try { await confirm.action(); confirm.show = false; } catch (e) { toast.push({ type: 'error', title: '操作失败', desc: e.message }); } finally { confirm.busy = false; } }
    function askDeleteCluster() { if (!writable.value) return; ask({ title: '删除集群 ' + d.value.label, sub: '删除后会立即开始释放该集群的控制平面与所有工作节点，此操作不可撤销。', danger: true, icon: 'trash', confirmText: '永久删除集群', items: ['删除 ' + (d.value.nodes || 0) + ' 个工作节点与 ' + (d.value.pools?.length || 0) + ' 个节点池', '删除集群内的 Kubernetes 资源与本地磁盘数据；块存储卷是否保留取决于其回收策略', 'API Server 与 kubeconfig 访问将不可用'], action: async () => { await api(`/accounts/${d.value.accountId}/lke/${d.value.id}`, { method: 'DELETE' }); toast.push({ type: 'success', title: '集群删除请求已提交', desc: d.value.label }); store.details.lke = null; fetched.value = null; refreshList(); } }); }
    function askUpgrade() { const target = d.value.upgradeTo; if (!target) return; ask({ title: `升级控制平面到 v${target}`, icon: 'up', confirmText: `升级到 v${target}`, sub: `控制平面将从 v${d.value.k8s_version} 升级到下一个次版本 v${target}；不支持跳版或降级。`, items: ['仅升级控制平面；节点池不会自动升级，之后需要回收节点池或节点', '升级期间控制平面 API 可能出现短暂不可用', '如果集群已开启高可用，控制平面会继续运行；请在业务低峰操作'], action: async () => { await api(`/accounts/${d.value.accountId}/lke/${d.value.id}`, { method: 'PUT', body: { k8s_version: target } }); toast.push({ type: 'success', title: '升级请求已提交', desc: `控制平面目标版本 v${target}；节点池回收前仍运行旧版本。`, ttl: 5000 }); await loadDetail({ quiet: true }); refreshList(); } }); }
    function askEnableHa() { if (!writable.value) return; ask({ title: '启用高可用控制平面', icon: 'shield', confirmText: '启用高可用', sub: '高可用控制平面会使用 3 个控制平面副本并产生额外费用；开启后不能关闭。', items: ['Linode 会逐台替换全部工作节点以启用 HA 控制平面', '节点本地存储（hostPath、local PV、emptyDir）会清空，请先迁移或备份', '期间工作负载会重新调度；请确认副本与 PodDisruptionBudget 足够'], action: async () => { await api(`/accounts/${d.value.accountId}/lke/${d.value.id}`, { method: 'PUT', body: { control_plane: { high_availability: true } } }); toast.push({ type: 'success', title: '高可用控制平面启用请求已提交', desc: '节点会逐台替换，稍后可在节点池查看进度。', ttl: 5000 }); await loadDetail({ quiet: true }); refreshList(); } }); }
    function askRegenerate() { if (!writable.value) return; ask({ title: '重新生成 kubeconfig', icon: 'key', confirmText: '重新生成', sub: '重新生成后，所有使用旧 kubeconfig 的客户端会立即无法认证；不会改变集群、节点池或 ACL。', items: ['旧 kubeconfig 立即失效，需要重新下载并分发', '正在运行的 Pod 不受影响；CI、运维机与自动化需要更新凭据', '新文件仍包含集群管理员凭据，请妥善保管'], action: async () => { await api(`/accounts/${d.value.accountId}/lke/${d.value.id}/kubeconfig/regenerate`, { method: 'POST' }); toast.push({ type: 'success', title: 'kubeconfig 已重新生成', desc: '请重新下载新的 kubeconfig 并更新使用旧凭据的客户端。', ttl: 5000 }); } }); }
    function askRecyclePool(p) { if (!writable.value) return; ask({ title: '回收节点池 ' + poolName(p), icon: 'reboot', confirmText: '回收节点池', sub: `将逐台删除节点池 #${p.id} 中的 ${p.count} 台节点，并使用控制平面当前版本重建。`, items: ['节点本地存储（hostPath、local PV、emptyDir）会被清空', 'Pod 会重新调度，请确认副本、PDB 与剩余节点容量充足', 'kubeconfig 与节点池配置不会改变'], action: async () => { await api(`/accounts/${d.value.accountId}/lke/${d.value.id}/pools/${p.id}/recycle`, { method: 'POST', body: {} }); toast.push({ type: 'success', title: '节点池回收已开始', desc: `${poolName(p)} 的节点将逐台替换；页面会自动刷新状态。`, ttl: 5000 }); await loadDetail({ quiet: true }); } }); }
    function askRecycleOutdated() { if (!writable.value) return; const names = outdatedPools.value.map(p => poolName(p)).join('、'); ask({ title: '回收全部旧版本节点池', icon: 'reboot', confirmText: '回收旧版本节点池', sub: `将回收 ${names || '无'}，使节点运行与当前控制平面一致的版本。`, items: ['节点会逐台重建并重新调度 Pod', '所有旧节点本地存储会清空，请先备份', '期间请避免其他节点池维护导致容量不足'], action: async () => { for (const p of [...outdatedPools.value]) await api(`/accounts/${d.value.accountId}/lke/${d.value.id}/pools/${p.id}/recycle`, { method: 'POST', body: {} }); toast.push({ type: 'success', title: '旧版本节点池回收已开始', desc: '节点会逐台替换；可在节点或节点池标签页查看进度。', ttl: 5000 }); await loadDetail({ quiet: true }); } }); }
    function askRecycleNode(n) { if (!writable.value) return; ask({ title: '回收节点 ' + n.label, icon: 'reboot', confirmText: '回收节点', sub: '该节点会被删除，并由所属节点池重建为控制平面当前版本的节点。', items: ['节点本地存储会被清空', '节点上的 Pod 会重新调度；请确保有足够容量', '如果节点由自动伸缩创建，可能暂时不再补足到当前数量'], action: async () => { await api(`/accounts/${d.value.accountId}/lke/${d.value.id}/nodes/${n.id}/recycle`, { method: 'POST', body: {} }); toast.push({ type: 'success', title: '节点回收已开始', desc: n.label + ' 将被新节点替换。', ttl: 5000 }); await loadDetail({ quiet: true }); } }); }
    function askDeletePool(p) { if (!writable.value) return; ask({ title: '删除节点池 ' + poolName(p), danger: true, icon: 'trash', confirmText: '删除节点池', sub: `将删除节点池 #${p.id} 以及其中的 ${p.count} 台 Linode；不会删除其他节点池。`, items: ['不能删除最后一个节点池；需要先添加新节点池', '节点上的 Pod 会重新调度，请确认剩余容量足够', '节点本地存储与未挂载的外部数据不会被迁移；集群 kubeconfig 不变'], action: async () => { await api(`/accounts/${d.value.accountId}/lke/${d.value.id}/pools/${p.id}`, { method: 'DELETE' }); toast.push({ type: 'success', title: '节点池已删除', desc: `${poolName(p)} · ${p.count} 台节点` }); await loadDetail({ quiet: true }); refreshList(); } }); }
    async function saveAcl() {
      if (!writable.value || aclSaving.value) return;
      aclError.value = '';
      if (aclEnabledEdit.value && !aclRules.value.length) { aclError.value = '启用 ACL 时至少添加一个允许的 IP 或 CIDR，否则所有公网访问都会被拒绝。'; return; }
      if (!aclDirty.value) { toast.push({ type: 'info', title: '没有变更', desc: '当前 ACL 规则与已生效配置一致。' }); return; }
      const payload = { enabled: aclEnabledEdit.value, addresses: { ipv4: aclRules.value.filter(r => r.family === 'IPv4').map(r => r.cidr), ipv6: aclRules.value.filter(r => r.family === 'IPv6').map(r => r.cidr) } };
      const items = [];
      if (aclEnabledEdit.value && !d.value.control_plane?.acl?.enabled) items.push('首次启用 ACL 是不可撤销操作：该集群之后会采用 ACL 配置');
      items.push(aclEnabledEdit.value ? `开启后默认策略为 DENY，仅允许列表中的 ${aclRules.value.length} 条规则` : '关闭后默认策略变为 ALLOW，公网来源可以访问 Kubernetes API');
      items.push('规则或开关变更可能需要数小时生效；请保留当前运维入口，避免把自己锁在集群外');
      ask({ title: '保存控制平面 ACL', icon: 'lock', confirmText: '保存 ACL', sub: '请确认允许列表与默认策略符合预期。', items, action: async () => {
        aclSaving.value = true;
        try { await api(`/accounts/${d.value.accountId}/lke/${d.value.id}/control_plane_acl`, { method: 'PUT', body: payload }); toast.push({ type: 'success', title: 'ACL 修改已提交', desc: '控制平面 ACL 的生效可能需要数小时，请继续保留应急访问路径。', ttl: 5000 }); await loadDetail({ quiet: true }); syncAcl(); }
        finally { aclSaving.value = false; }
      } });
    }
    // ----- kubeconfig / dashboard -----
    async function downloadKubeconfig(c) { try { const r = await api(`/accounts/${c.accountId}/lke/${c.id}/kubeconfig`); const text = new TextDecoder().decode(Uint8Array.from(atob(r.kubeconfig), ch => ch.charCodeAt(0))); const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/x-yaml' })); a.download = `${c.label}-kubeconfig.yaml`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); toast.push({ type: 'success', title: 'kubeconfig 已下载', desc: `${c.label}-kubeconfig.yaml · 请妥善保管，它包含集群管理员凭据` }); } catch (e) { toast.push({ type: 'error', title: '下载失败', desc: e.message }); } }
    function loadDashboard(c, { force = false } = {}) {
      if (!c) return Promise.resolve('');
      const key = dashboardKey(c), cur = dashboardStates[key];
      if (cur?.loading) return dashboardPending.get(key) || Promise.resolve('');
      if (cur?.checked && !force) return Promise.resolve(cur.url || '');
      dashboardStates[key] = { loading: true, url: '', error: '', checked: false };
      const p = (async () => {
        try {
          const r = await api(`/accounts/${c.accountId}/lke/${c.id}/dashboard`);
          const url = normalizeDashboardUrl(r?.url);
          dashboardStates[key] = { loading: false, url, error: '', checked: true };
          return url;
        } catch (e) {
          dashboardStates[key] = { loading: false, url: '', error: e?.message || '请求失败', checked: true };
          return '';
        } finally { dashboardPending.delete(key); }
      })();
      dashboardPending.set(key, p);
      return p;
    }
    async function dashboard(c) {
      if (!c) return;
      const known = dashboardUrl(c);
      if (known) { window.open(known, '_blank', 'noopener'); return; }
      const st = dashboardStateOf(c);
      if (st?.loading) { toast.push({ type: 'info', title: 'Dashboard 地址获取中', desc: '请稍候再试。' }); return; }
      if (st?.checked) {
        toast.push({ type: 'warn', title: 'Dashboard 暂不可用', desc: st.error ? `获取 Dashboard 地址失败：${st.error}` : '当前集群未返回 Dashboard 地址，可稍后重试。' });
        return;
      }
      const w = window.open('about:blank', '_blank');
      const url = await loadDashboard(c, { force: true });
      if (url) { if (w) w.location.href = url; else window.open(url, '_blank', 'noopener'); }
      else {
        w?.close();
        const err = dashboardStateOf(c)?.error;
        toast.push({ type: 'warn', title: 'Dashboard 暂不可用', desc: err ? `获取 Dashboard 地址失败：${err}` : '当前集群未返回 Dashboard 地址，可稍后重试。' });
      }
    }
    function recheckDashboard() { if (d.value) loadDashboard(d.value, { force: true }); }
    watch(() => store.details.lke, v => { if (v) { detailError.value = ''; detailTab.value = 'overview'; loadDetail(); } });
    watch(() => store.detailReload, () => { if (store.details.lke) loadDetail({ quiet: true }); });
    onMounted(() => {
      if (!store.res.lke.loaded && !store.res.lke.loading) loadResource('lke', { quiet: true }).catch(e => toast.push({ type: 'error', title: '集群列表加载失败', desc: e.message }));
      pollTimer = setInterval(() => { now.value = Date.now(); if (store.details.lke && d.value && !allReady.value && !document.hidden) loadDetail({ quiet: true }); }, 30_000);
      clockTimer = setInterval(() => { now.value = Date.now(); }, 1000);
    });
    onUnmounted(() => { clearInterval(pollTimer); clearInterval(clockTimer); });
    return { store, Icon, ops, creating, explorerCluster, detailTab, groupMode, statusFilter, versionFilter, items, listLoading, accountNameOf, accountEmail, accountColorOf, accountChar, gb, poolColor, poolName, dateOnly, barWidth, wirePath, totals, poolCount, upgradable, clusterBars, vcpuBars, memoryBars, versions, filtered, grouped, nowText, lastClock, refreshList, openCreate, createAccountId, onCreated, openDetail, closeDetail, openExplorer, closeExplorer,
      d, detailLoading, detailError, writable, apiEndpoint, allReady, allNodes, outdatedPools, mixedPools, maxNodes, isPoolOutdated, isPoolMixed, poolVersionText, poolVersionBadge, dashboardUrl, dashboardHint, dashboardBlocked, dashboardLoading, dashboardError, recheckDashboard, aclTotal, loadDetail, openPoolEditor, closePoolEditor, savePool, poolEditor, nodeTypes,
      aclRules, aclEnabledEdit, aclInput, aclError, aclSaving, aclDirty, syncAcl, toggleAclEdit, addAclRule, setTab, confirm, closeConfirm, runConfirm, askDeleteCluster, askUpgrade, askEnableHa, askRegenerate, askRecyclePool, askRecycleOutdated, askRecycleNode, askDeletePool, saveAcl,
      downloadKubeconfig, dashboard, copyText, canWrite, regionName, TYPE_CLASS };
  },
};
