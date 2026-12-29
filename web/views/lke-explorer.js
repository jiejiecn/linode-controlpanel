import { ref, reactive, computed, watch, onMounted, onUnmounted, nextTick } from 'vue';
import { api, regionName, toast, canWrite } from '../common.js';
import { Icon } from '../ui.js';
import LkeConfirm from './lke-confirm.js';
import LkeDeploymentCreate from './lke-deployment-create.js';
import LkeServiceCreate from './lke-service-create.js';
import LkePvcCreate from './lke-pvc-create.js';
import LkeNamespaceCreate from './lke-namespace-create.js';
import LkeServiceTls from './lke-service-tls.js';
import { normalizeDashboardUrl } from '../lke-version.js';
import { toYaml, parseYaml, ageText } from './lke-yaml.js';
import { fmtCpuPair, fmtMemPair } from './lke-explorer-format.js';

const NAV = [
  { label: '集群', en: 'CLUSTER', items: [
    { kind: 'overview', label: '概览', icon: 'gauge' }, { kind: 'nodes', label: 'Nodes', icon: 'server' }, { kind: 'namespaces', label: 'Namespaces', icon: 'layers' }, { kind: 'events', label: 'Events', icon: 'activity' },
  ] },
  { label: '工作负载', en: 'WORKLOADS', items: [
    { kind: 'deployments', label: 'Deployments', icon: 'grid' }, { kind: 'statefulsets', label: 'StatefulSets', icon: 'layers' }, { kind: 'daemonsets', label: 'DaemonSets', icon: 'server' }, { kind: 'pods', label: 'Pods', icon: 'k8s' }, { kind: 'jobs', label: 'Jobs', icon: 'check' }, { kind: 'cronjobs', label: 'CronJobs', icon: 'calendar' },
  ] },
  { label: '服务发现', en: 'SERVICE DISCOVERY', items: [
    { kind: 'services', label: 'Services', icon: 'network' }, { kind: 'ingresses', label: 'Ingresses', icon: 'globe' },
  ] },
  { label: '存储', en: 'STORAGE', items: [
    { kind: 'pvc', label: 'PersistentVolumeClaims', icon: 'disk' }, { kind: 'pv', label: 'PersistentVolumes', icon: 'disk' }, { kind: 'storageclasses', label: 'StorageClasses', icon: 'layers' },
  ] },
  { label: '配置', en: 'CONFIG', items: [
    { kind: 'configmaps', label: 'ConfigMaps', icon: 'file' }, { kind: 'secrets', label: 'Secrets', icon: 'lock' },
  ] },
];
const KINDS = ['namespaces', 'nodes', 'events', 'deployments', 'statefulsets', 'daemonsets', 'pods', 'jobs', 'cronjobs', 'services', 'ingresses', 'pvc', 'pv', 'storageclasses', 'configmaps', 'secrets'];
const CLUSTER_SCOPED = new Set(['namespaces', 'nodes', 'pv', 'storageclasses']);
const READONLY_KINDS = new Set(['namespaces', 'nodes', 'pv', 'storageclasses', 'secrets']);
const VIEW_META = {
  overview: { title: '集群资源概览' },
  deployments: { title: 'Deployments' },
  statefulsets: { title: 'StatefulSets' },
  daemonsets: { title: 'DaemonSets' },
  pods: { title: 'Pods' },
  jobs: { title: 'Jobs' },
  cronjobs: { title: 'CronJobs' },
  services: { title: 'Services' },
  ingresses: { title: 'Ingresses' },
  pvc: { title: 'PersistentVolumeClaims' },
  pv: { title: 'PersistentVolumes' },
  storageclasses: { title: 'StorageClasses' },
  configmaps: { title: 'ConfigMaps' },
  secrets: { title: 'Secrets' },
  nodes: { title: 'Nodes' },
  namespaces: { title: 'Namespaces' },
  events: { title: 'Events' },
};
const labelsText = (labels = {}, n = 2) => { const a = Object.entries(labels || {}).map(([k, v]) => k + '=' + v); return a.slice(0, n).join(', ') + (a.length > n ? ' +' + (a.length - n) : '') || '—'; };
const labelCount = labels => Object.keys(labels || {}).length;
const qtyGi = s => { const m = /^(\d+(?:\.\d+)?)(Ki|Mi|Gi|Ti|K|M|G|T)?$/.exec(String(s || '').trim()); if (!m) return 0; const f = { Ki: 1 / 1048576, Mi: 1 / 1024, Gi: 1, Ti: 1024, K: 1e-6, M: 1e-3, G: 1, T: 1024 }[m[2] || 'Gi']; return Number(m[1]) * (f || 1); };
const qtyCpuM = s => { const m = /^(\d+(?:\.\d+)?)(m)?$/.exec(String(s || '').trim()); return m ? Number(m[1]) * (m[2] ? 1 : 1000) : 0; };
const humanAge = ts => ageText(ts);
const fmtTime = ts => { const d = new Date(ts || Date.now()); return [d.getHours(), d.getMinutes(), d.getSeconds()].map(x => String(x).padStart(2, '0')).join(':'); };
const eventTime = ev => ev.eventTime || ev.lastTimestamp || ev.firstTimestamp || ev.metadata?.creationTimestamp || null;
const pct = (v, total) => total ? Math.max(0, Math.min(100, v / total * 100)).toFixed(2) + '%' : '0%';

export default {
  components: { Icon, LkeConfirm, LkeDeploymentCreate, LkeServiceCreate, LkePvcCreate, LkeServiceTls, LkeNamespaceCreate },
  props: { cluster: { type: Object, required: true } },
  emits: ['close'],
  template: `
<div class="lke-app exp-root">
  <div class="exp-top">
    <button type="button" class="exp-back" title="返回 LKE 集群详情" @click="$emit('close')"><Icon name="back" /></button>
    <span class="exp-cluster-mark"><Icon name="k8s" /></span>
    <div class="exp-ctx-title"><div class="exp-ctx-eyebrow">KUBERNETES CLUSTER <span>/</span> #{{ cluster.id }}</div><div class="exp-ctx-name-row"><b>{{ cluster.label }}</b><span v-if="cluster.status === 'ready'" class="pill ok"><i></i>运行中</span><span v-else class="pill warn"><i></i>{{ cluster.status === 'provisioning' ? '创建中' : '未就绪' }}</span><span class="pill blue">v{{ cluster.k8s_version }}</span></div></div>
    <span class="exp-vr"></span>
    <div class="exp-ctx-meta"><span>LKE 标准 · {{ regionName(cluster.region) }}</span><small>{{ cluster.control_plane?.high_availability ? '控制平面高可用' : '标准控制平面' }}{{ cluster.control_plane?.acl ? ' · ACL ' + (cluster.control_plane.acl.enabled ? '已启用' : '已关闭') : '' }}</small></div>
    <div class="ctx-right">
      <label class="ns-select" title="切换命名空间范围；会限定列表与 Dashboard 范围"><span class="nslabel">命名空间</span><select v-model="namespace" class="lk-ns-select" aria-label="命名空间" aria-describedby="ns-scope-help"><option value="_all">全部命名空间</option><option v-for="n in namespaces" :key="n" :value="n">{{ n }}</option></select><Icon name="chev" size="xs" /></label>
      <span id="ns-scope-help" class="lk-sr-only">切换命名空间会限定列表与 Dashboard 范围。</span>
      <span class="api-conn" :class="{ err: !!connError }" tabindex="0" role="status" aria-live="polite" :aria-label="connError ? connError : 'Kubernetes API 已连接。通过服务端 kubeconfig 连接集群；凭据不下发到浏览器'" :title="connError ? connError : '通过服务端 kubeconfig 连接集群；凭据不下发到浏览器'"><i></i>{{ connError ? 'API 请求异常' : 'Kubernetes API 已连接' }}</span>
      <button type="button" class="btn" :disabled="refreshing" @click="refreshAll"><span v-if="refreshing" class="lk-spin"></span><Icon v-else name="refresh" size="s" />刷新</button>
      <button type="button" class="btn icon" title="打开 Kubernetes Dashboard" @click="openDashboard"><Icon name="terminal" size="s" /></button>
    </div>
  </div>
  <div class="exp-body">
    <aside class="exp-side">
      <div v-for="g in NAV" :key="g.en" class="side-group"><div class="side-glabel"><span>{{ g.label }}</span></div>
        <button v-for="it in g.items" :key="it.kind" type="button" class="snav" :class="{ on: activeView === it.kind }" @click="go(it.kind)"><Icon :name="it.icon" size="s" /><span>{{ it.label }}</span><span v-if="counts[it.kind] !== undefined && counts[it.kind] !== null" class="cnt">{{ counts[it.kind] }}</span></button>
      </div>
    </aside>
    <main ref="mainEl" class="exp-main">
      <LkeDeploymentCreate v-if="createMode === 'deployment'" :account-id="cluster.accountId" :cluster-id="cluster.id" :namespaces="namespaceNames" :initial-namespace="namespace" @close="createMode = null" @created="onCreated" />
      <LkeServiceCreate v-else-if="createMode === 'service'" :account-id="cluster.accountId" :cluster-id="cluster.id" :namespaces="namespaceNames" :initial-namespace="namespace" @close="createMode = null" @created="onCreated" />
      <LkePvcCreate v-else-if="createMode === 'pvc'" :account-id="cluster.accountId" :cluster-id="cluster.id" :namespaces="namespaceNames" :initial-namespace="namespace" @close="createMode = null" @created="onCreated" />

      <template v-else-if="podDetail">
        <div class="exp-backline"><button type="button" class="backb" title="返回 Pods" @click="closePod"><Icon name="back" /></button><header class="exp-head"><div><div class="pod-titleline"><h1>{{ podDetail.metadata.name }}</h1><span class="pill" :class="podDetail.status?.phase === 'Running' ? 'ok' : 'warn'"><i></i>{{ podDetail.status?.phase || 'Unknown' }}</span></div><div class="pod-meta"><b>{{ podDetail.metadata.namespace }}</b><span class="dotsep">/</span>Pod<span class="dotsep">·</span>Pod IP <span class="mono">{{ podDetail.status?.podIP || '—' }}</span><span class="dotsep">·</span>Node <span class="mono">{{ podDetail.spec?.nodeName || '未调度' }}</span></div></div><div class="head-actions"><button type="button" class="btn" :disabled="!logState.text" @click="downloadLogs"><Icon name="download" size="s" />下载日志</button><button type="button" class="btn danger" :disabled="!writable" @click="askDeletePod"><Icon name="trash" size="s" />删除 Pod</button></div></header></div>
        <nav class="dtabs"><button type="button" class="dtab" :class="{ on: podTab === 'overview' }" @click="podTab = 'overview'">概览</button><button type="button" class="dtab" :class="{ on: podTab === 'logs' }" @click="podTab = 'logs'">日志</button><button type="button" class="dtab" :class="{ on: podTab === 'events' }" @click="podTab = 'events'">事件</button><button type="button" class="dtab" :class="{ on: podTab === 'yaml' }" @click="podTab = 'yaml'">YAML</button></nav>
        <template v-if="podTab === 'logs'">
          <div class="pod-layout"><section class="card logs-card"><div class="logs-head"><span class="lh-ic"><Icon name="terminal" /></span><b>容器日志</b><span class="sp"></span><label class="selectish lk-select-lab">容器：<select v-model="logState.container" class="lk-slim-select" @change="loadPodLogs()"><option v-for="c in (podDetail.spec?.containers || [])" :key="c.name" :value="c.name">{{ c.name }}</option></select></label><button type="button" class="btn" :disabled="!logState.text" @click="downloadLogs"><Icon name="download" size="xs" />下载 .log</button></div><div class="logs-toolbar"><div class="seg"><button type="button" :class="{ on: logState.tail === 200 }" @click="setLogTail(200)">末尾 200 行</button><button type="button" :class="{ on: logState.tail === 1000 }" @click="setLogTail(1000)">末尾 1000 行</button><button type="button" :class="{ on: logState.previous }" @click="togglePrevious">上一次终止实例</button></div><span class="rt"><button type="button" class="live lk-livebtn" :class="{ off: !logState.auto }" @click="logState.auto = !logState.auto"><i></i>{{ logState.auto ? '自动刷新 5s' : '已暂停刷新' }}</button><span>·</span><button type="button" class="lk-textbtn" @click="toggleTimestamps">{{ logState.timestamps ? '时间戳已开启' : '时间戳已关闭' }}</button></span></div><div class="log-console"><template v-if="logState.loading && !logState.text"><div class="lk-logstate"><span class="lk-spin"></span>正在读取容器日志…</div></template><template v-else-if="logState.error && !logState.text"><div class="lk-logstate err"><Icon name="alert" size="s" />{{ logState.error }}</div></template><template v-else-if="!logLines.length"><div class="lk-logstate">该容器当前没有日志输出。</div></template><div v-for="(line, i) in logLines" :key="i" class="logline"><span class="lt">{{ line.t }}</span><span class="lv" :class="{ warn: line.level === 'WARN', err: line.level === 'ERROR' }">{{ line.level }}</span><span class="msg">{{ line.msg }}</span></div></div><div v-if="showLogSource" id="pod-log-source" class="log-source"><span>来源</span><code class="mono">{{ logSource }}</code></div><div class="logfoot"><span class="sp"></span><button v-if="logState.text || logState.error" type="button" class="lk-textbtn logdiag-toggle" aria-controls="pod-log-source" :aria-expanded="showLogSource" @click="showLogSource = !showLogSource">{{ showLogSource ? '隐藏诊断' : '诊断' }}</button><span v-if="logState.updatedAt">更新于 {{ fmtTime(logState.updatedAt) }}</span><span v-if="logState.loading && logState.text" class="lk-spin"></span></div><div v-if="logState.error && logState.text" class="lk-error" style="margin:0 12px 10px">{{ logState.error }}；显示上次成功获取的日志。</div></section>
            <aside class="pod-side"><section class="card pod-card"><div class="card-head"><span class="ch-ic"><Icon name="k8s" /></span><b>Pod 状态</b></div><div class="overview-grid"><div class="ov-cell"><small>阶段 / Phase</small><b :class="podDetail.status?.phase === 'Running' ? 'okline' : ''">{{ podDetail.status?.phase || 'Unknown' }}</b></div><div class="ov-cell"><small>Pod IP</small><b class="mono">{{ podDetail.status?.podIP || '—' }}</b></div><div class="ov-cell"><small>所在节点</small><b class="mono">{{ podDetail.spec?.nodeName || '未调度' }}</b></div><div class="ov-cell"><small>QoS Class</small><b>{{ podDetail.status?.qosClass || '—' }}</b></div><div class="ov-cell"><small>重启次数</small><b>{{ podRestarts(podDetail) }}</b></div><div class="ov-cell"><small>Service Account</small><b>{{ podDetail.spec?.serviceAccountName || 'default' }}</b></div></div><div class="ownerline"><span>Owner</span><Icon name="arrowr" size="xs" /><span class="mono">{{ podOwner(podDetail) }}</span></div></section>
              <section class="card pod-card"><div class="card-head"><span class="ch-ic"><Icon name="server" /></span><b>容器</b><small>{{ podReadyContainers(podDetail) }} / {{ podDetail.spec?.containers?.length || 0 }} Ready</small></div><div v-for="c in (podDetail.spec?.containers || [])" :key="c.name" class="container-row"><span class="cr-ic"><Icon name="server" /></span><div class="cr-copy"><b>{{ c.name }} <span class="pill" :class="containerReady(podDetail, c.name) ? 'ok' : 'warn'" style="height:17px;font-size:var(--fs-caption);padding:0 5px"><i></i>{{ containerReady(podDetail, c.name) ? 'Ready' : 'Not Ready' }}</span></b><small>{{ c.image }}</small></div></div><div class="kvline"><span v-for="c in (podDetail.spec?.containers || [])" :key="'r' + c.name" class="kv">requests {{ c.resources?.requests?.cpu || '—' }} · {{ c.resources?.requests?.memory || '—' }} / limits {{ c.resources?.limits?.cpu || '—' }} · {{ c.resources?.limits?.memory || '—' }}</span></div></section>
              <section class="card pod-card"><div class="card-head"><span class="ch-ic"><Icon name="tag" /></span><b>标签</b></div><div class="kvline"><span v-for="([k, v]) in Object.entries(podDetail.metadata.labels || {})" :key="k" class="kv">{{ k }}={{ v }}</span><span v-if="!Object.keys(podDetail.metadata.labels || {}).length" class="none">无标签</span></div><div class="ownerline"><span>Annotations</span><span class="mono lk-break">{{ Object.keys(podDetail.metadata.annotations || {}).length ? Object.keys(podDetail.metadata.annotations).join(', ') : '无' }}</span></div></section></aside></div>
        </template>
        <template v-else-if="podTab === 'overview'"><section class="card pod-card" style="margin-top:14px"><div class="card-head"><span class="ch-ic"><Icon name="k8s" /></span><b>Pod 概览</b></div><div class="overview-grid"><div class="ov-cell"><small>状态 / Phase</small><b :class="podDetail.status?.phase === 'Running' ? 'okline' : ''">{{ podDetail.status?.phase || 'Unknown' }}</b></div><div class="ov-cell"><small>Host IP</small><b class="mono">{{ podDetail.status?.hostIP || '—' }}</b></div><div class="ov-cell"><small>Pod IP</small><b class="mono">{{ podDetail.status?.podIP || '—' }}</b></div><div class="ov-cell"><small>QoS Class</small><b>{{ podDetail.status?.qosClass || '—' }}</b></div><div class="ov-cell"><small>Created</small><b>{{ fmtDate(podDetail.metadata.creationTimestamp) }}</b></div><div class="ov-cell"><small>Owner</small><b class="mono">{{ podOwner(podDetail) }}</b></div></div><div class="ownerline"><span>条件 / Conditions</span></div><div class="kvline"><span v-for="c in (podDetail.status?.conditions || [])" :key="c.type" class="kv">{{ c.type }}={{ c.status }}{{ c.reason ? ' · ' + c.reason : '' }}</span></div></section></template>
        <template v-else-if="podTab === 'events'"><section class="card rtable-card" style="margin-top:14px"><table class="rtable lk-simple"><thead><tr><th>类型</th><th>原因</th><th>消息</th><th>次数</th><th>最近发生</th></tr></thead><tbody><tr v-for="ev in podEvents" :key="ev.metadata.name"><td><span class="pill" :class="ev.type === 'Warning' ? 'warn' : 'gray'"><i></i>{{ ev.type || 'Normal' }}</span></td><td><span class="chip">{{ ev.reason || '—' }}</span></td><td class="lk-wrap">{{ ev.message || '—' }}</td><td>{{ ev.count || 1 }}</td><td>{{ humanAge(eventTime(ev)) }}</td></tr><tr v-if="!podEvents.length"><td colspan="5" class="lk-empty">暂无与此 Pod 相关的事件。</td></tr></tbody></table></section></template>
        <template v-else><section class="card dep-yaml-card" style="margin-top:14px;width:100%"><div class="dep-yml-head"><span class="sum-mark"><Icon name="file" /></span><div><h3>{{ podDetail.metadata.name }}</h3></div></div><div class="codebox"><div class="codehead"><span class="dot"></span>pod.yaml<span class="r">READ ONLY</span></div><pre>{{ toYaml(podDetail) }}</pre></div></section></template>
      </template>

      <template v-else>
        <header class="exp-head"><div><div class="view-title-row"><h1 :class="{ en: activeView !== 'overview' }">{{ meta.title }}</h1><button v-if="viewHelp" type="button" class="view-help" :class="{ open: showViewHelp }" :aria-label="viewHelp" aria-controls="view-help-note" :aria-expanded="showViewHelp" :title="viewHelp" @click.stop="showViewHelp = !showViewHelp">?</button></div><div v-if="viewHelp" v-show="showViewHelp" id="view-help-note" class="view-help-note" role="note">{{ viewHelp }}</div><div v-if="viewSummary" class="view-summary">{{ viewSummary }}</div></div><div class="head-actions"><span class="sync"><i></i>{{ lastSyncText }}</span><button v-if="activeView === 'overview' || activeView === 'deployments'" type="button" class="btn primary" @click="createMode = 'deployment'"><Icon name="plus" size="s" />创建 Deployment</button><button v-if="activeView === 'services'" type="button" class="btn primary" @click="createMode = 'service'"><Icon name="plus" size="s" />创建 Service</button><button v-if="activeView === 'pvc' && writable" type="button" class="btn primary" @click="createMode = 'pvc'"><Icon name="plus" size="s" />创建 PVC</button><button v-if="activeView === 'namespaces' && writable" type="button" class="btn primary" @click="createMode = 'namespace'"><Icon name="plus" size="s" />创建 Namespace</button><button v-if="activeView === 'nodes'" type="button" class="btn" title="返回 LKE 集群详情管理节点池" @click="$emit('close')"><Icon name="server" size="s" />节点池管理</button></div></header>
        <div v-if="booting" class="card table-card"><div class="lk-loading"><span class="lk-spin"></span>正在通过服务端连接 Kubernetes API…</div></div>
        <template v-else>
          <div v-if="connError && activeView === 'overview'" class="conn-banner err"><span class="cbdot"></span><b>Kubernetes API 请求失败</b><span>·</span><span>{{ connError }}</span><button type="button" class="link" @click="refreshAll">重试</button></div>
          <div v-else-if="connError" class="lk-error">Kubernetes API 请求失败：{{ connError }} <button type="button" class="btn" style="margin-left:8px" @click="refreshAll">重试</button></div>

          <template v-if="activeView === 'overview'">
            <section class="stat-grid"><article class="card stat-card"><div class="stat-head"><Icon name="k8s" size="s" />Pods</div><div class="stat-value">{{ ov.pods.total }}<small>个 Pod</small></div><div class="stat-sub"><b>{{ ov.pods.running }}</b> Running · <b>{{ ov.pods.pending }}</b> Pending · <b>{{ ov.pods.other }}</b> 其他</div><div class="stat-bar"><i :style="{ width: pct(ov.pods.running, ov.pods.total), background: '#2a8768' }"></i><i :style="{ width: pct(ov.pods.pending, ov.pods.total), background: '#d69565' }"></i><i :style="{ width: pct(ov.pods.other, ov.pods.total), background: '#c75b3e' }"></i></div></article><article class="card stat-card"><div class="stat-head"><Icon name="grid" size="s" />Deployments</div><div class="stat-value">{{ ov.deps.total }}<small>个部署</small></div><div class="stat-sub"><b>{{ ov.deps.available }}</b> 可用 · {{ ov.deps.total - ov.deps.available }} 不可用 · {{ ov.deps.ready }} / {{ ov.deps.desired }} 副本就绪</div><div class="stat-bar"><i :style="{ width: pct(ov.deps.ready, ov.deps.desired), background: '#263d32' }"></i><i :style="{ width: pct(ov.deps.desired - ov.deps.ready, ov.deps.desired), background: '#ff8a5d' }"></i></div></article><article class="card stat-card"><div class="stat-head"><Icon name="server" size="s" />Nodes</div><div class="stat-value">{{ ov.nodes.total }}<small>个工作节点</small></div><div class="stat-sub"><b>{{ ov.nodes.ready }}</b> Ready · {{ ov.nodes.total - ov.nodes.ready }} NotReady · {{ ov.nodes.cpu.toFixed(0) }} vCPU · {{ ov.nodes.mem.toFixed(0) }} GiB</div><div class="stat-bar"><i :style="{ width: pct(ov.nodes.ready, ov.nodes.total), background: '#2a8768' }"></i><i :style="{ width: pct(ov.nodes.total - ov.nodes.ready, ov.nodes.total), background: '#d08b5e' }"></i></div></article><article class="card stat-card"><div class="stat-head"><Icon name="disk" size="s" />PersistentVolumeClaims</div><div class="stat-value">{{ ov.pvc.total }}<small>个声明</small></div><div class="stat-sub"><b>{{ ov.pvc.bound }}</b> Bound · {{ ov.pvc.pending }} Pending · 已绑定 {{ ov.pvc.boundGi.toFixed(1) }} / {{ ov.pvc.totalGi.toFixed(1) }} GiB</div><div class="stat-bar"><i :style="{ width: pct(ov.pvc.boundGi, ov.pvc.totalGi), background: '#6c95af' }"></i><i :style="{ width: pct(ov.pvc.totalGi - ov.pvc.boundGi, ov.pvc.totalGi), background: '#d69b75' }"></i></div></article></section>
            <div class="dash-grid"><section class="dash-main"><article class="card dash-card"><div class="dash-head"><span class="ch-ic"><Icon name="alert" /></span><h3>需要关注</h3><small v-if="alerts.length">{{ alerts.length }} 项</small></div><div class="alert-list"><div v-for="a in alerts" :key="a.key" class="alert-row" :class="a.tone"><span class="alert-ic"><Icon :name="a.icon" /></span><div class="alert-copy"><b>{{ a.title }} <span v-if="a.ns" class="ns-tag" :class="a.tone === 'err' ? 'orange' : 'blue'">{{ a.ns }}</span> <span>{{ a.kind }}</span></b><small :title="a.detail">{{ a.detail }}</small></div><div class="alert-right"><span class="pill" :class="a.tone === 'err' ? 'red' : 'warn'"><i></i>{{ a.pill }}</span><span class="age">{{ a.age }}</span><button type="button" class="link" @click="openAlert(a)">{{ a.action }} →</button></div></div><div v-if="!alerts.length" class="lk-empty">当前未发现异常资源。</div></div></article></section>
              <aside class="dash-right"><article class="card dash-card"><div class="dash-head"><span class="ch-ic"><Icon name="grid" /></span><h3>工作负载健康</h3><span class="rt"><button type="button" class="link" @click="go('deployments')">全部 Deployments →</button></span></div><div class="wl-list"><div v-for="d in deploymentsForHealth" :key="deploymentKey(d)" class="wl-row"><span class="nm">{{ d.metadata.name }}</span><span class="ns-tag blue">{{ d.metadata.namespace }}</span><span class="rd">{{ d.status?.readyReplicas || 0 }}/{{ d.spec?.replicas || 0 }}</span><span class="pill" :class="depTone(d)"><i></i>{{ depState(d) }}</span></div><div v-if="!deploymentsForHealth.length" class="lk-empty">此命名空间下没有 Deployment。</div></div></article><article class="card dash-card" style="flex:1;min-height:0;overflow:hidden"><div class="dash-head"><span class="ch-ic"><Icon name="activity" /></span><h3>最近事件</h3><span class="rt"><button type="button" class="link" @click="go('events')">全部事件 →</button></span></div><div class="event-list"><div v-for="ev in recentEvents" :key="ev.metadata.name" class="ev-row"><i class="ev-code" :class="ev.type === 'Warning' ? 'err' : 'warn'"></i><div class="ev-copy"><b>{{ ev.reason }} · {{ ev.involvedObject?.kind?.toLowerCase() }}/{{ ev.involvedObject?.name }}</b><small :title="ev.message">{{ ev.message }}</small></div><span class="ev-time">{{ humanAge(eventTime(ev)) }}</span></div><div v-if="!recentEvents.length" class="lk-empty">暂无 Events。</div></div></article></aside></div>
          </template>

          <template v-else-if="activeView === 'deployments'">
            <div class="rtoolbar"><div class="seg"><button type="button" :class="{ on: depFilter === 'all' }" @click="depFilter = 'all'">全部 <b>{{ depStats.total }}</b></button><button type="button" :class="{ on: depFilter === 'available' }" @click="depFilter = 'available'">可用 <b>{{ depStats.available }}</b></button><button type="button" :class="{ on: depFilter === 'progressing' }" @click="depFilter = 'progressing'">更新中 <b>{{ depStats.progressing }}</b></button><button type="button" :class="{ on: depFilter === 'paused' }" @click="depFilter = 'paused'">已暂停 <b>{{ depStats.paused }}</b></button></div><div class="right"><input v-model="localSearch" class="lk-table-search" placeholder="搜索名称、命名空间、标签…" aria-label="搜索 Deployments" /><span v-if="localSearch || depFilter !== 'all'">共 {{ visibleDeployments.length }} 个结果</span></div></div>
            <section class="card rtable-card"><table class="rtable"><colgroup><col style="width:24%"><col style="width:11%"><col style="width:12%"><col style="width:7%"><col style="width:22%"><col style="width:10%"><col style="width:7%"><col style="width:7%"></colgroup><thead><tr><th class="cn">名称 / 命名空间</th><th class="cn">状态</th><th class="cn">副本就绪</th><th class="cn">可用</th><th>镜像</th><th class="cn">更新策略</th><th class="cn">创建</th><th class="cn" style="text-align:right">操作</th></tr></thead><tbody><tr v-for="d in visibleDeployments" :key="deploymentKey(d)"><td><div class="res-name"><span class="res-mark"><Icon name="grid" /></span><div><b :title="d.metadata.name">{{ d.metadata.name }}</b><small><span class="ns-text">{{ d.metadata.namespace }}</span><button v-if="labelCount(d.metadata.labels)" type="button" class="lk-labelbtn" @click.stop="openLabels('Deployment', d)" :aria-label="'查看 Deployment ' + d.metadata.name + ' 的 ' + labelCount(d.metadata.labels) + ' 个标签'">标签 {{ labelCount(d.metadata.labels) }}</button></small></div></div></td><td><span class="pill" :class="depTone(d)"><i></i>{{ depState(d) }}</span></td><td><div class="ready-cell"><b :class="{ warn: (d.status?.readyReplicas || 0) < (d.spec?.replicas || 0) }">{{ d.status?.readyReplicas || 0 }} / {{ d.spec?.replicas || 0 }}</b></div></td><td><b style="color:#2a563f;font:600 var(--fs-caption)/var(--lh-caption) var(--sans)">{{ d.status?.availableReplicas || 0 }}</b></td><td><div class="image-cell" :title="deploymentImage(d)"><Icon name="server" size="xs" />{{ deploymentImage(d) }}</div></td><td><span class="chip cn">{{ d.spec?.strategy?.type || 'RollingUpdate' }}</span></td><td><span class="age">{{ humanAge(d.metadata.creationTimestamp) }}</span></td><td class="opcell" :class="{ 'menu-on': menuKey === deploymentKey(d), 'menu-up': menuUp && menuKey === deploymentKey(d) }"><button type="button" class="more-btn" :class="{ open: menuKey === deploymentKey(d) }" title="操作" :aria-label="'操作 ' + d.metadata.name" aria-haspopup="true" :aria-expanded="menuKey === deploymentKey(d)" @click.stop="toggleMenu(deploymentKey(d), $event)"><span aria-hidden="true">⋯</span></button><div v-if="menuKey === deploymentKey(d)" class="rowmenu" @click.stop><button type="button" :disabled="!writable" @click="openScale(d)"><Icon name="expand" size="xs" />扩缩容…</button><button type="button" :disabled="!writable" @click="askRestart(d)"><Icon name="reboot" size="xs" />重启 Deployment</button><button type="button" :disabled="!writable" @click="askPause(d)"><Icon :name="d.spec?.paused ? 'check' : 'stop'" size="xs" />{{ d.spec?.paused ? '恢复发布' : '暂停发布' }}</button><div class="rmsep"></div><button type="button" @click="openYaml('deployments', d, true)"><Icon name="file" size="xs" />查看 / 编辑 YAML</button><button type="button" @click="downloadYaml('deployments', d)"><Icon name="download" size="xs" />下载 YAML</button><div class="rmsep"></div><button type="button" class="danger" :disabled="!writable" @click="askDelete('deployments', d)"><Icon name="trash" size="xs" />删除 Deployment</button></div></td></tr><tr v-if="!visibleDeployments.length"><td colspan="8" class="lk-empty">没有符合条件的 Deployment。</td></tr></tbody></table></section>
          </template>

          <template v-else-if="activeView === 'services'">
            <div class="rtoolbar"><div class="seg"><button type="button" :class="{ on: svcFilter === 'all' }" @click="svcFilter = 'all'">全部 <b>{{ svcStats.total }}</b></button><button type="button" :class="{ on: svcFilter === 'ClusterIP' }" @click="svcFilter = 'ClusterIP'">ClusterIP <b>{{ svcStats.cluster }}</b></button><button type="button" :class="{ on: svcFilter === 'NodePort' }" @click="svcFilter = 'NodePort'">NodePort <b>{{ svcStats.nodeport }}</b></button><button type="button" :class="{ on: svcFilter === 'LoadBalancer' }" @click="svcFilter = 'LoadBalancer'">LoadBalancer <b>{{ svcStats.lb }}</b></button></div><div class="right"><input v-model="localSearch" class="lk-table-search" placeholder="搜索名称、命名空间、IP、Selector…" aria-label="搜索 Services" /><span v-if="localSearch || svcFilter !== 'all'">共 {{ visibleServices.length }} 个结果</span></div></div>
            <section class="card rtable-card"><table class="rtable"><colgroup><col style="width:23%"><col style="width:11%"><col style="width:11%"><col style="width:12%"><col style="width:14%"><col style="width:12%"><col style="width:7%"><col style="width:5%"><col style="width:5%"></colgroup><thead><tr><th class="cn">名称 / 命名空间</th><th class="cn">类型</th><th class="cn">Cluster IP</th><th class="cn">外部地址</th><th class="cn">端口映射</th><th class="cn">Selector</th><th class="cn">Endpoints</th><th class="cn">创建</th><th class="cn" style="text-align:right">操作</th></tr></thead><tbody><tr v-for="s in visibleServices" :key="svcKey(s)"><td><div class="res-name"><span class="res-mark" :class="{ blue: s.spec?.type === 'ClusterIP', orange: s.spec?.type === 'NodePort' }"><Icon name="network" /></span><div><b :title="s.metadata.name">{{ s.metadata.name }}</b><small><span class="ns-text">{{ s.metadata.namespace }}</span><button v-if="labelCount(s.metadata.labels)" type="button" class="lk-labelbtn" @click.stop="openLabels('Service', s)" :aria-label="'查看 Service ' + s.metadata.name + ' 的 ' + labelCount(s.metadata.labels) + ' 个标签'">标签 {{ labelCount(s.metadata.labels) }}</button></small></div></div></td><td><span v-if="s.spec?.type === 'LoadBalancer'" class="pill blue"><i></i>LoadBalancer</span><span v-else-if="s.spec?.type === 'NodePort'" class="pill warn"><i></i>NodePort</span><span v-else class="chip cn">ClusterIP</span></td><td><span class="mono" style="font-size:var(--fs-caption);color:#3f6552">{{ s.spec?.clusterIP || '—' }}</span></td><td><span v-if="serviceExternal(s)" class="mono" style="font-size:var(--fs-caption);color:#2d6d55">{{ serviceExternal(s) }}</span><span v-else-if="s.spec?.type === 'LoadBalancer'" class="pill warn" style="height:19px">Pending</span><span v-else style="color:#99aa9d">—</span></td><td><span class="mono svc-ports" style="font-size:var(--fs-caption);color:#456c57">{{ servicePorts(s) }}</span></td><td><span class="kv">{{ labelsText(s.spec?.selector, 2) }}</span></td><td><b v-if="endpointsFor(s).total" style="color:#2d6650">{{ endpointsFor(s).ready }} / {{ endpointsFor(s).total }}</b><b v-else style="color:#99aa9d">0</b><small style="color:#8ca095"> ready</small></td><td><span class="age">{{ humanAge(s.metadata.creationTimestamp) }}</span></td><td class="opcell" :class="{ 'menu-on': menuKey === svcKey(s), 'menu-up': menuUp && menuKey === svcKey(s) }"><button type="button" class="more-btn" :class="{ open: menuKey === svcKey(s) }" title="操作" :aria-label="'操作 ' + s.metadata.name" aria-haspopup="true" :aria-expanded="menuKey === svcKey(s)" @click.stop="toggleMenu(svcKey(s), $event)"><span aria-hidden="true">⋯</span></button><div v-if="menuKey === svcKey(s)" class="rowmenu" @click.stop><button type="button" @click="openYaml('services', s, true)"><Icon name="file" size="xs" />查看 / 编辑 YAML</button><button type="button" @click="downloadYaml('services', s)"><Icon name="download" size="xs" />下载 YAML</button><button v-if="s.spec?.type === 'LoadBalancer'" type="button" :disabled="!writable" @click="openServiceTls(s)"><Icon name="lock" size="xs" />配置 TLS</button><div class="rmsep"></div><button type="button" class="danger" :disabled="!writable" @click="askDelete('services', s)"><Icon name="trash" size="xs" />删除 Service</button></div></td></tr><tr v-if="!visibleServices.length"><td colspan="9" class="lk-empty">没有符合条件的 Service。</td></tr></tbody></table></section>
          </template>

          <template v-else-if="activeView === 'pvc'">
            <div class="rtoolbar"><div class="seg"><button type="button" :class="{ on: pvcFilter === 'all' }" @click="pvcFilter = 'all'">全部 <b>{{ pvcStats.total }}</b></button><button type="button" :class="{ on: pvcFilter === 'Bound' }" @click="pvcFilter = 'Bound'">Bound <b>{{ pvcStats.bound }}</b></button><button type="button" :class="{ on: pvcFilter === 'Pending' }" @click="pvcFilter = 'Pending'">Pending <b>{{ pvcStats.pending }}</b></button></div><div class="right"><input v-model="localSearch" class="lk-table-search" placeholder="搜索名称、StorageClass、PV…" aria-label="搜索 PVC" /><span v-if="localSearch || pvcFilter !== 'all'">共 {{ visiblePvc.length }} 个结果</span></div></div>
            <section class="card rtable-card"><table class="rtable"><colgroup><col style="width:22%"><col style="width:10%"><col style="width:10%"><col style="width:16%"><col style="width:17%"><col style="width:12%"><col style="width:7%"><col style="width:6%"></colgroup><thead><tr><th class="cn">名称 / 命名空间</th><th class="cn">状态</th><th class="cn">请求容量</th><th class="cn">访问模式</th><th>StorageClass</th><th class="cn">绑定 PV</th><th class="cn">创建</th><th class="cn" style="text-align:right">操作</th></tr></thead><tbody><tr v-for="c in visiblePvc" :key="pvcKey(c)"><td><div class="res-name"><span class="res-mark" :class="{ orange: c.status?.phase !== 'Bound' }"><Icon name="disk" /></span><div><b :title="c.metadata.name">{{ c.metadata.name }}</b><small><span class="ns-text">{{ c.metadata.namespace }}</span><button v-if="labelCount(c.metadata.labels)" type="button" class="lk-labelbtn" @click.stop="openLabels('PersistentVolumeClaim', c)" :aria-label="'查看 PersistentVolumeClaim ' + c.metadata.name + ' 的 ' + labelCount(c.metadata.labels) + ' 个标签'">标签 {{ labelCount(c.metadata.labels) }}</button></small></div></div></td><td><span class="pill" :class="c.status?.phase === 'Bound' ? 'ok' : 'warn'"><i></i>{{ c.status?.phase || 'Unknown' }}</span></td><td><span class="mono" style="font-size:var(--fs-caption);color:#355d49">{{ c.spec?.resources?.requests?.storage || '—' }}</span></td><td><span class="chip">{{ (c.spec?.accessModes || c.status?.accessModes || []).join(', ') || '—' }}</span></td><td class="cell-wrap"><span class="kv" :title="c.spec?.storageClassName || '默认 StorageClass'">{{ c.spec?.storageClassName || '默认 StorageClass' }}</span></td><td><span v-if="c.spec?.volumeName" class="mono" style="font-size:var(--fs-caption)">{{ c.spec.volumeName }}</span><span v-else class="muted">尚未绑定</span><small v-if="c.spec?.volumeMode" style="display:block;color:#8ca095;font:400 var(--fs-caption)/var(--lh-caption) var(--cn)">{{ c.spec.volumeMode }} · {{ c.status?.capacity?.storage || '容量待定' }}</small></td><td><span class="age">{{ humanAge(c.metadata.creationTimestamp) }}</span></td><td class="opcell" :class="{ 'menu-on': menuKey === pvcKey(c), 'menu-up': menuUp && menuKey === pvcKey(c) }"><button type="button" class="more-btn" :class="{ open: menuKey === pvcKey(c) }" title="操作" :aria-label="'操作 ' + c.metadata.name" aria-haspopup="true" :aria-expanded="menuKey === pvcKey(c)" @click.stop="toggleMenu(pvcKey(c), $event)"><span aria-hidden="true">⋯</span></button><div v-if="menuKey === pvcKey(c)" class="rowmenu" @click.stop><button type="button" @click="openYaml('pvc', c, true)"><Icon name="file" size="xs" />查看 / 编辑 YAML</button><button type="button" @click="downloadYaml('pvc', c)"><Icon name="download" size="xs" />下载 YAML</button><button type="button" @click="go('events')"><Icon name="activity" size="xs" />查看相关事件</button><div class="rmsep"></div><button type="button" class="danger" :disabled="!writable" @click="askDelete('pvc', c)"><Icon name="trash" size="xs" />删除 PersistentVolumeClaim</button></div></td></tr><tr v-if="!visiblePvc.length"><td colspan="8" class="lk-empty">当前范围内没有符合条件的 PersistentVolumeClaim。</td></tr></tbody></table></section>
          </template>

          <template v-else-if="activeView === 'nodes'">
            <div class="rtoolbar"><div class="seg"><button type="button" :class="{ on: nodeFilter === 'all' }" @click="nodeFilter = 'all'">全部 <b>{{ nodeStats.total }}</b></button><button type="button" :class="{ on: nodeFilter === 'ready' }" @click="nodeFilter = 'ready'">Ready <b>{{ nodeStats.ready }}</b></button><button type="button" :class="{ on: nodeFilter === 'notready' }" @click="nodeFilter = 'notready'">NotReady <b>{{ nodeStats.total - nodeStats.ready }}</b></button></div><div class="right"><input v-model="localSearch" class="lk-table-search" placeholder="搜索节点名、IP、节点池…" aria-label="搜索 Nodes" /><span v-if="localSearch || nodeFilter !== 'all'">共 {{ visibleNodes.length }} 个结果</span></div></div>
            <section class="card rtable-card"><table class="rtable"><colgroup><col style="width:23%"><col style="width:9%"><col style="width:7%"><col style="width:8%"><col style="width:12%"><col style="width:12%"><col style="width:12%"><col style="width:6%"><col style="width:5%"><col style="width:6%"></colgroup><thead><tr><th class="cn">节点名称</th><th class="cn">状态</th><th class="cn">角色</th><th class="cn">kubelet</th><th class="cn">内网 IP</th><th class="cn"><span class="th-tip" tabindex="0" title="CPU / 内存为 requests 汇总，不是实时使用率" aria-label="CPU / 内存为 requests 汇总，不是实时使用率；CPU requests 与可分配量">CPU requests / 可分配</span></th><th class="cn"><span class="th-tip" tabindex="0" title="CPU / 内存为 requests 汇总，不是实时使用率" aria-label="CPU / 内存为 requests 汇总，不是实时使用率；内存 requests 与可分配量">内存 requests / 可分配</span></th><th class="cn">Pods</th><th class="cn">加入</th><th class="cn" style="text-align:right">操作</th></tr></thead><tbody><tr v-for="n in visibleNodes" :key="n.metadata.name"><td><div class="res-name"><span class="res-mark"><Icon name="server" /></span><div><b :title="n.metadata.name">{{ n.metadata.name }}</b><small>{{ n.metadata.labels?.['lke.linode.com/pool'] || 'worker' }} · {{ n.metadata.labels?.['node.kubernetes.io/instance-type'] || '—' }}</small></div></div></td><td><span class="pill" :class="nodeReady(n) ? 'ok' : 'warn'"><i></i>{{ nodeReady(n) ? 'Ready' : 'NotReady' }}</span></td><td><span class="chip cn">{{ nodeRole(n) }}</span></td><td><span class="mono" style="font-size:var(--fs-caption);color:#496d58">{{ n.status?.nodeInfo?.kubeletVersion || '—' }}</span></td><td><span class="mono" style="font-size:var(--fs-caption);color:#3e6651">{{ nodeIp(n, 'InternalIP') }}</span></td><td><span class="mono" style="font-size:var(--fs-caption);color:#2f5e48">{{ nodeCpuLabel(n) }}</span><small style="display:block;color:#8ca095;font:400 var(--fs-caption)/var(--lh-caption) var(--cn)">{{ nodeUsage(n).cpuPct }}%</small></td><td><span class="mono" style="font-size:var(--fs-caption);color:#2f5e48">{{ nodeMemLabel(n) }}</span><small style="display:block;color:#8ca095;font:400 var(--fs-caption)/var(--lh-caption) var(--cn)">{{ nodeUsage(n).memPct }}%</small></td><td><b style="color:#2d5d46;font:600 var(--fs-caption)/var(--lh-caption) var(--sans)">{{ nodeUsage(n).pods }}</b></td><td><span class="age">{{ humanAge(n.metadata.creationTimestamp) }}</span></td><td class="opcell" :class="{ 'menu-on': menuKey === nodeKey(n), 'menu-up': menuUp && menuKey === nodeKey(n) }"><button type="button" class="more-btn" :class="{ open: menuKey === nodeKey(n) }" title="操作" :aria-label="'操作 ' + n.metadata.name" aria-haspopup="true" :aria-expanded="menuKey === nodeKey(n)" @click.stop="toggleMenu(nodeKey(n), $event)"><span aria-hidden="true">⋯</span></button><div v-if="menuKey === nodeKey(n)" class="rowmenu" @click.stop><button type="button" @click="downloadYaml('nodes', n)"><Icon name="download" size="xs" />下载 YAML</button><button type="button" @click="openYaml('nodes', n, false)"><Icon name="file" size="xs" />查看 YAML</button><button type="button" @click="$emit('close')"><Icon name="server" size="xs" />在 LKE 节点池中管理</button></div></td></tr><tr v-if="!visibleNodes.length"><td colspan="10" class="lk-empty">没有符合条件的 Node。</td></tr></tbody></table></section>
          </template>

          <template v-else-if="activeView === 'pods'">
            <div class="rtoolbar"><div class="seg"><button type="button" :class="{ on: podFilter === 'all' }" @click="podFilter = 'all'">全部 <b>{{ podStats.total }}</b></button><button type="button" :class="{ on: podFilter === 'Running' }" @click="podFilter = 'Running'">Running <b>{{ podStats.running }}</b></button><button type="button" :class="{ on: podFilter === 'Pending' }" @click="podFilter = 'Pending'">Pending <b>{{ podStats.pending }}</b></button><button type="button" :class="{ on: podFilter === 'other' }" @click="podFilter = 'other'">其他 <b>{{ podStats.other }}</b></button></div><div class="right"><input v-model="localSearch" class="lk-table-search" placeholder="搜索 Pod、命名空间、节点…" aria-label="搜索 Pods" /><span v-if="localSearch || podFilter !== 'all'">共 {{ visiblePods.length }} 个结果</span></div></div>
            <section class="card rtable-card"><table class="rtable"><colgroup><col style="width:26%"><col style="width:11%"><col style="width:9%"><col style="width:7%"><col style="width:12%"><col style="width:18%"><col style="width:8%"><col style="width:9%"></colgroup><thead><tr><th class="cn">名称 / 命名空间</th><th class="cn">阶段</th><th class="cn">容器就绪</th><th class="cn">重启</th><th>Pod IP</th><th>所在节点</th><th class="cn">创建</th><th class="cn" style="text-align:right">操作</th></tr></thead><tbody><tr v-for="p in visiblePods" :key="podKey(p)"><td><div class="res-name"><span class="res-mark" :class="{ orange: p.status?.phase !== 'Running' }"><Icon name="k8s" /></span><div><b><button type="button" class="lk-namebtn" :title="p.metadata.name" @click="openPod(p)">{{ p.metadata.name }}</button></b><small><span class="ns-text">{{ p.metadata.namespace }}</span><button v-if="labelCount(p.metadata.labels)" type="button" class="lk-labelbtn" @click.stop="openLabels('Pod', p)" :aria-label="'查看 Pod ' + p.metadata.name + ' 的 ' + labelCount(p.metadata.labels) + ' 个标签'">标签 {{ labelCount(p.metadata.labels) }}</button></small></div></div></td><td><span class="pill" :class="p.status?.phase === 'Running' ? 'ok' : p.status?.phase === 'Pending' ? 'warn' : 'red'"><i></i>{{ p.status?.phase || 'Unknown' }}</span></td><td><div class="ready-cell"><b>{{ podReadyContainers(p) }} / {{ p.spec?.containers?.length || 0 }}</b></div></td><td><b style="color:#2a563f;font:600 var(--fs-caption)/var(--lh-caption) var(--sans)">{{ podRestarts(p) }}</b></td><td><span class="mono" style="font-size:var(--fs-caption)">{{ p.status?.podIP || '—' }}</span></td><td><span class="mono" style="font-size:var(--fs-caption);color:#3e6651">{{ p.spec?.nodeName || '未调度' }}</span></td><td><span class="age">{{ humanAge(p.metadata.creationTimestamp) }}</span></td><td class="opcell" :class="{ 'menu-on': menuKey === podKey(p), 'menu-up': menuUp && menuKey === podKey(p) }"><button type="button" class="more-btn" :class="{ open: menuKey === podKey(p) }" title="操作" :aria-label="'操作 ' + p.metadata.name" aria-haspopup="true" :aria-expanded="menuKey === podKey(p)" @click.stop="toggleMenu(podKey(p), $event)"><span aria-hidden="true">⋯</span></button><div v-if="menuKey === podKey(p)" class="rowmenu" @click.stop><button type="button" @click="openPod(p)"><Icon name="terminal" size="xs" />查看详情与日志</button><button type="button" @click="openYaml('pods', p, false)"><Icon name="file" size="xs" />查看 YAML</button><div class="rmsep"></div><button type="button" class="danger" :disabled="!writable" @click="askDelete('pods', p)"><Icon name="trash" size="xs" />删除 Pod</button></div></td></tr><tr v-if="!visiblePods.length"><td colspan="8" class="lk-empty">当前命名空间范围内没有符合条件的 Pod。</td></tr></tbody></table></section>
          </template>

          <template v-else>
            <div class="rtoolbar"><div class="right"><input v-model="localSearch" class="lk-table-search" :placeholder="genericSearchPlaceholder" aria-label="搜索当前资源" /><span v-if="localSearch">共 {{ visibleGeneric.length }} 个结果</span></div></div>
            <section class="card rtable-card"><table class="rtable lk-simple"><thead><tr><th v-for="h in genericColumns" :key="h">{{ h }}</th><th style="text-align:right">操作</th></tr></thead><tbody><tr v-for="row in visibleGeneric" :key="(row.metadata?.uid || '') + (row.metadata?.namespace || '') + (row.metadata?.name || '')"><td v-for="(cell, i) in genericCells(row)" :key="i" :class="{ 'lk-wrap': i >= 2 }"><span v-if="i === 0" class="lk-firstcell"><span class="res-mark"><Icon :name="meta.item?.icon || 'file'" size="xs" /></span><b>{{ cell }}</b></span><span v-else>{{ cell }}</span></td><td class="opcell"><button type="button" class="more-btn" title="查看 YAML" @click="openYaml(activeView, row, false)"><Icon name="file" size="xs" /></button></td></tr><tr v-if="!visibleGeneric.length"><td :colspan="genericColumns.length + 1" class="lk-empty">{{ viewLoading ? '正在加载…' : '当前范围内没有 ' + (meta.item?.label || activeView) + ' 对象。' }}</td></tr></tbody></table></section>
          </template>
        </template>
      </template>
    </main>
  </div>

  <Teleport to="body">
    <div v-if="scaleState.show" class="lke-app lk-modal-layer" @mousedown.self="closeScale"><section class="lk-confirm lk-scale-modal" role="dialog" aria-modal="true" aria-labelledby="lk-scale-title"><h2 id="lk-scale-title" style="margin-top:8px">扩缩容 · {{ scaleState.dep?.metadata.name }}</h2><p>{{ scaleState.dep?.metadata.namespace }} · 当前 {{ scaleState.dep?.spec?.replicas || 0 }} 个期望副本，{{ scaleState.dep?.status?.readyReplicas || 0 }} 个 Ready。</p><div style="display:flex;gap:10px;align-items:center;margin-top:14px"><div class="stepper"><button type="button" @click="scaleState.replicas = Math.max(0, scaleState.replicas - 1)">−</button><input type="number" v-model.number="scaleState.replicas" min="0" max="1000" aria-label="目标副本数" /><button type="button" @click="scaleState.replicas = Math.min(1000, scaleState.replicas + 1)">+</button></div><span v-if="(scaleState.replicas || 0) === 0" class="hint">设为 0 会停止全部 Pod，但保留 Deployment。</span><span v-else-if="Number(scaleState.replicas) < (scaleState.dep?.spec?.replicas || 0)" class="hint">减少副本可能中断正在处理的请求。</span></div><div v-if="scaleState.error" class="lk-error">{{ scaleState.error }}</div><div class="lk-foot"><button type="button" class="btn" :disabled="scaleState.saving" @click="closeScale">取消</button><button type="button" class="btn primary" :disabled="scaleState.saving || !Number.isInteger(scaleState.replicas) || scaleState.replicas < 0 || scaleState.replicas > 1000" @click="submitScale"><span v-if="scaleState.saving" class="lk-spin"></span><Icon v-else name="check" size="s" />{{ scaleState.saving ? '提交中…' : '应用副本数' }}</button></div></section></div>
  </Teleport>
  <Teleport to="body">
    <div v-if="yamlState.show" class="lke-app lk-modal-layer" @mousedown.self="closeYaml"><section class="lk-yaml-modal" role="dialog" aria-modal="true" aria-labelledby="lk-yaml-title"><div style="display:flex;align-items:flex-start;gap:12px"><div style="flex:1;min-width:0"><h2 id="lk-yaml-title">{{ yamlState.name }}</h2><p>{{ yamlState.namespace || '集群级对象' }} · {{ yamlState.kind }}<template v-if="yamlState.editable"> · metadata.name / namespace 不可修改</template></p></div><button type="button" class="mdl-close" @click="closeYaml" :disabled="yamlState.saving"><Icon name="x" /></button></div><div class="lk-yaml-toolbar"><button type="button" class="btn" @click="copyYaml"><Icon name="copy" size="xs" />复制 YAML</button><button type="button" class="btn" @click="downloadCurrentYaml"><Icon name="download" size="xs" />下载 .yaml</button><span class="sp"></span><span v-if="yamlState.editable" class="pill blue">可编辑</span><span v-else class="pill gray"><Icon name="lock" size="xs" />只读</span></div><textarea v-if="yamlState.editable" v-model="yamlState.text" class="lk-yaml-editor" spellcheck="false" autocomplete="off" aria-label="YAML 编辑器"></textarea><pre v-else class="lk-yaml-view">{{ yamlState.text }}</pre><div v-if="yamlState.error" class="lk-error">{{ yamlState.error }}</div><div class="lk-foot"><button type="button" class="btn" :disabled="yamlState.saving" @click="closeYaml">关闭</button><button v-if="yamlState.editable" type="button" class="btn primary" :disabled="yamlState.saving || yamlState.text === yamlState.original" @click="saveYaml"><span v-if="yamlState.saving" class="lk-spin"></span><Icon v-else name="check" size="s" />{{ yamlState.saving ? '应用中…' : '保存并应用' }}</button></div></section></div>
  </Teleport>
  <Teleport to="body">
    <div v-if="labelsState.show" class="lke-app lk-modal-layer" @mousedown.self="closeLabels">
      <section class="lk-confirm lk-labels-modal" role="dialog" aria-modal="true" aria-labelledby="lk-labels-title">
        <div class="lk-labels-head"><div><h2 id="lk-labels-title">标签 · {{ labelsState.kind }}</h2><p><span class="mono">{{ labelsState.name }}</span><template v-if="labelsState.namespace"> · {{ labelsState.namespace }}</template></p></div><button ref="labelsClose" type="button" class="mdl-close" title="关闭标签" aria-label="关闭标签" @click="closeLabels"><Icon name="x" /></button></div>
        <div class="lk-labels-list"><div v-for="(value, key) in labelsState.labels" :key="key" class="lk-labelpair"><span class="mono">{{ key }}</span><code>{{ value || '""' }}</code></div></div>
        <div class="lk-foot"><button type="button" class="btn" @click="closeLabels">关闭</button></div>
      </section>
    </div>
  </Teleport>
  <LkeServiceTls v-if="tlsTarget" :account-id="cluster.accountId" :cluster-id="cluster.id" :service="tlsTarget" @close="closeServiceTls" @saved="onTlsSaved" />
  <LkeNamespaceCreate v-if="createMode === 'namespace'" :account-id="cluster.accountId" :cluster-id="cluster.id" @close="createMode = null" @created="onNamespaceCreated" />
  <LkeConfirm :show="confirm.show" :show-eyebrow="false" :title="confirm.title" :sub="confirm.sub" :items="confirm.items" :confirm-text="confirm.confirmText" :danger="confirm.danger" :icon="confirm.icon" :busy="confirm.busy" @close="closeConfirm" @confirm="runConfirm" />
</div>`,
  setup(props, { emit }) {
    const namespace = ref('_all'), namespaces = ref([]), counts = reactive({}), data = reactive(Object.fromEntries(KINDS.map(k => [k, []])));
    const activeView = ref('overview'), createMode = ref(null), tlsTarget = ref(null), podDetail = ref(null), podTab = ref('logs'), podFilter = ref('all'), localSearch = ref('');
    const depFilter = ref('all'), svcFilter = ref('all'), pvcFilter = ref('all'), nodeFilter = ref('all');
    const booting = ref(true), refreshing = ref(false), viewLoading = ref(false), connError = ref(''), menuKey = ref(''), menuUp = ref(false), showViewHelp = ref(false), lastSync = ref(Date.now()), mainEl = ref(null);
    const listCache = new Map();
    const writable = computed(() => canWrite(props.cluster.accountId, 'lke'));
    const kbase = computed(() => `/kube/${encodeURIComponent(props.cluster.accountId)}/${encodeURIComponent(props.cluster.id)}`);
    const namespaceNames = computed(() => namespaces.value.length ? namespaces.value : ['default']);
    const isScoped = kind => !CLUSTER_SCOPED.has(kind);
    const cacheKey = kind => kind + '::' + (CLUSTER_SCOPED.has(kind) ? '*' : namespace.value);
    const nsSuffix = kind => isScoped(kind) && namespace.value !== '_all' ? '?namespace=' + encodeURIComponent(namespace.value) : '';
    const apiList = async (kind, force = false) => {
      const key = cacheKey(kind);
      if (!force && listCache.has(key)) return listCache.get(key);
      const r = await api(kbase.value + '/' + kind + nsSuffix(kind));
      const items = Array.isArray(r.items) ? r.items : [];
      listCache.set(key, items); counts[kind] = items.length; return items;
    };
    const viewKeys = kind => kind === 'overview' ? ['pods', 'deployments', 'nodes', 'pvc', 'events'] : kind === 'nodes' ? ['nodes', 'pods'] : [kind];
    async function loadNamespaces(force = false) {
      try { const items = await apiList('namespaces', force); namespaces.value = items.map(n => n.metadata?.name).filter(Boolean).sort(); if (namespace.value !== '_all' && !namespaces.value.includes(namespace.value)) namespace.value = '_all'; }
      catch (e) { namespaces.value = namespace.value === '_all' ? [] : [namespace.value]; }
    }
    async function loadCounts() { await Promise.allSettled(KINDS.map(async kind => { try { await apiList(kind); } catch { if (counts[kind] === undefined) counts[kind] = null; } })); }
    async function loadData(view = activeView.value) {
      viewLoading.value = true; let firstError = '';
      try {
        for (const kind of viewKeys(view)) {
          try { data[kind] = await apiList(kind); }
          catch (e) { if (!firstError) firstError = e.message; if (view === 'overview' || kind === 'nodes') data[kind] = data[kind] || []; }
        }
        if (firstError) connError.value = firstError; else { connError.value = ''; lastSync.value = Date.now(); }
      } finally { viewLoading.value = false; booting.value = false; }
    }
    async function refreshAll() {
      if (refreshing.value) return; refreshing.value = true; listCache.clear();
      try { await loadNamespaces(true); await loadCounts(); await loadData(activeView.value); }
      finally { refreshing.value = false; }
    }
    async function go(view) {
      menuKey.value = ''; menuUp.value = false; showViewHelp.value = false; createMode.value = null; tlsTarget.value = null; podDetail.value = null; localSearch.value = ''; closeLabels();
      depFilter.value = 'all'; svcFilter.value = 'all'; pvcFilter.value = 'all'; nodeFilter.value = 'all'; podFilter.value = 'all';
      activeView.value = view; await loadData(view); mainEl.value?.scrollTo(0, 0);
    }
    async function onCreated() { createMode.value = null; listCache.clear(); await loadCounts(); await loadData(activeView.value); }
    async function onNamespaceCreated(made) {
      createMode.value = null;
      listCache.clear();
      const name = made?.metadata?.name;
      await loadNamespaces(true);
      if (name && namespaces.value.includes(name)) {
        if (namespace.value === name) { await loadCounts(); await loadData(activeView.value); }
        else namespace.value = name;
      } else {
        await loadCounts();
        await loadData(activeView.value);
      }
    }
    function openServiceTls(s) { menuKey.value = ''; if (!writable.value || s?.spec?.type !== 'LoadBalancer') return; tlsTarget.value = s; }
    function closeServiceTls() { tlsTarget.value = null; }
    async function onTlsSaved() { tlsTarget.value = null; listCache.clear(); await loadCounts(); await loadData(activeView.value); }
    watch(namespace, async () => { if (booting.value) return; listCache.clear(); menuKey.value = ''; menuUp.value = false; closeLabels(); podDetail.value = null; createMode.value = null; tlsTarget.value = null; connError.value = ''; await loadCounts(); await loadData(activeView.value); });
    const meta = computed(() => { const m = VIEW_META[activeView.value] || { title: activeView.value }; let group = 'CLUSTER', item = null; for (const g of NAV) { const found = g.items.find(i => i.kind === activeView.value); if (found) { group = g.en; item = found; } } return { ...m, group, item }; });
    const lastSyncText = computed(() => '同步于 ' + fmtTime(lastSync.value));
    // ----- deployment helpers -----
    const deployments = computed(() => data.deployments || []);
    const depAvailable = d => (d.status?.conditions || []).some(c => c.type === 'Available' && c.status === 'True');
    const depProgressing = d => (d.status?.conditions || []).some(c => c.type === 'Progressing' && c.status === 'True') && !depAvailable(d);
    const depPaused = d => !!d.spec?.paused;
    const depState = d => depPaused(d) ? '已暂停' : depAvailable(d) ? 'Available' : depProgressing(d) ? 'Progressing' : 'Unavailable';
    const depTone = d => depAvailable(d) && !depPaused(d) ? 'ok' : (depPaused(d) ? 'gray' : 'warn');
    const deploymentImage = d => (d.spec?.template?.spec?.containers || []).map(c => c.image).join(', ') || '—';
    const deploymentKey = d => 'deployments:' + d.metadata.namespace + ':' + d.metadata.name;
    const deploymentsForHealth = computed(() => deployments.value.slice(0, 8));
    const depStats = computed(() => { const l = deployments.value; return { total: l.length, ready: l.reduce((s, d) => s + (d.status?.readyReplicas || 0), 0), desired: l.reduce((s, d) => s + (d.spec?.replicas || 0), 0), available: l.filter(depAvailable).length, paused: l.filter(depPaused).length, progressing: l.filter(depProgressing).length }; });
    const latestRollout = computed(() => { const t = deployments.value.flatMap(d => { const a = d.spec?.template?.metadata?.annotations || {}; return [a['kubectl.kubernetes.io/restartedAt']].filter(Boolean); }).map(x => new Date(x).getTime()).filter(Number.isFinite); return t.length ? humanAge(Math.max(...t)) + ' 前' : ''; });
    const visibleDeployments = computed(() => { const k = localSearch.value.trim().toLowerCase(); let l = deployments.value; if (depFilter.value === 'available') l = l.filter(depAvailable); else if (depFilter.value === 'progressing') l = l.filter(depProgressing); else if (depFilter.value === 'paused') l = l.filter(depPaused); if (!k) return l; return l.filter(d => [d.metadata.name, d.metadata.namespace, labelsText(d.metadata.labels, 10), deploymentImage(d)].some(x => String(x || '').toLowerCase().includes(k))); });
    // ----- service helpers -----
    const svcKey = s => 'services:' + s.metadata.namespace + ':' + s.metadata.name;
    const serviceExternal = s => (s.status?.loadBalancer?.ingress || []).map(x => x.ip || x.hostname).filter(Boolean).join(', ') || (s.spec?.externalIPs || []).join(', ') || '';
    const servicePorts = s => (s.spec?.ports || []).map(p => `${p.port}/${p.protocol || 'TCP'} → ${p.targetPort ?? p.port}${p.nodePort ? ' (node ' + p.nodePort + ')' : ''}`).join(' · ') || '—';
    const endpointsFor = s => { const sel = s.spec?.selector || {}, keys = Object.keys(sel); if (!keys.length) return { ready: 0, total: 0 }; const pods = (data.pods || []).filter(p => p.metadata.namespace === s.metadata.namespace && keys.every(k => p.metadata.labels?.[k] === sel[k])); return { ready: pods.filter(p => p.status?.phase === 'Running' && (p.status?.conditions || []).some(c => c.type === 'Ready' && c.status === 'True')).length, total: pods.length }; };
    const svcStats = computed(() => { const l = data.services || []; return { total: l.length, cluster: l.filter(s => !s.spec?.type || s.spec.type === 'ClusterIP').length, nodeport: l.filter(s => s.spec?.type === 'NodePort').length, lb: l.filter(s => s.spec?.type === 'LoadBalancer').length, headless: l.filter(s => s.spec?.clusterIP === 'None').length, withEndpoints: l.filter(s => endpointsFor(s).total > 0).length, nodePortHint: l.filter(s => s.spec?.type === 'NodePort').flatMap(s => (s.spec?.ports || []).map(p => p.nodePort)).filter(Boolean).map(n => n + '/TCP').join(', ') || 'NodePort' }; });
    const visibleServices = computed(() => { const k = localSearch.value.trim().toLowerCase(); let l = data.services || []; if (svcFilter.value !== 'all') l = l.filter(s => (s.spec?.type || 'ClusterIP') === svcFilter.value); if (!k) return l; return l.filter(s => [s.metadata.name, s.metadata.namespace, s.spec?.type, s.spec?.clusterIP, serviceExternal(s), labelsText(s.metadata.labels, 10), labelsText(s.spec?.selector, 10), servicePorts(s)].some(x => String(x || '').toLowerCase().includes(k))); });
    // ----- pvc helpers -----
    const pvcKey = c => 'pvc:' + c.metadata.namespace + ':' + c.metadata.name;
    const pvcStats = computed(() => { const l = data.pvc || [], bound = l.filter(c => c.status?.phase === 'Bound'); return { total: l.length, bound: bound.length, pending: l.filter(c => c.status?.phase === 'Pending').length, boundGi: bound.reduce((s, c) => s + qtyGi(c.status?.capacity?.storage || c.spec?.resources?.requests?.storage), 0), totalGi: l.reduce((s, c) => s + qtyGi(c.spec?.resources?.requests?.storage), 0) }; });
    const visiblePvc = computed(() => { const k = localSearch.value.trim().toLowerCase(); let l = data.pvc || []; if (pvcFilter.value !== 'all') l = l.filter(c => c.status?.phase === pvcFilter.value); if (!k) return l; return l.filter(c => [c.metadata.name, c.metadata.namespace, labelsText(c.metadata.labels, 10), c.spec?.storageClassName, c.spec?.volumeName, (c.spec?.accessModes || []).join(' '), labelsText(c.spec?.selector, 10)].some(x => String(x || '').toLowerCase().includes(k))); });
    // ----- node helpers -----
    const nodeKey = n => 'nodes:' + n.metadata.name;
    const nodeReady = n => (n.status?.conditions || []).some(c => c.type === 'Ready' && c.status === 'True');
    const nodeRole = n => n.metadata.labels?.['kubernetes.io/role'] || (n.metadata.labels?.['node-role.kubernetes.io/control-plane'] ? 'control-plane' : 'worker');
    const nodeIp = (n, type) => n.status?.addresses?.find(a => a.type === type)?.address || '—';
    const nodeCpuLabel = n => n.status?.allocatable?.cpu ? fmtCpuPair(nodeUsage(n).cpu, qtyCpuM(n.status.allocatable.cpu)) : '—';
    const nodeMemLabel = n => n.status?.allocatable?.memory ? fmtMemPair(nodeUsage(n).mem, qtyGi(n.status.allocatable.memory) * 1024) : '—';
    const podReqCpu = p => (p.spec?.containers || []).reduce((s, c) => s + qtyCpuM(c.resources?.requests?.cpu), 0);
    const podReqMem = p => (p.spec?.containers || []).reduce((s, c) => s + qtyGi(c.resources?.requests?.memory) * 1024, 0);
    const nodeUsage = n => { const pods = (data.pods || []).filter(p => p.spec?.nodeName === n.metadata.name && !['Succeeded', 'Failed'].includes(p.status?.phase)); const cpu = pods.reduce((s, p) => s + podReqCpu(p), 0), mem = pods.reduce((s, p) => s + podReqMem(p), 0), ac = qtyCpuM(n.status?.allocatable?.cpu), am = qtyGi(n.status?.allocatable?.memory) * 1024; return { cpu, mem, pods: pods.length, cpuPct: ac ? Math.round(cpu / ac * 100) : 0, memPct: am ? Math.round(mem / am * 100) : 0 }; };
    const nodeStats = computed(() => { const l = data.nodes || [], u = l.map(nodeUsage), ac = l.reduce((s, n) => s + qtyCpuM(n.status?.allocatable?.cpu), 0), am = l.reduce((s, n) => s + qtyGi(n.status?.allocatable?.memory) * 1024, 0), cr = u.reduce((s, x) => s + x.cpu, 0), mr = u.reduce((s, x) => s + x.mem, 0); return { total: l.length, ready: l.filter(nodeReady).length, pools: new Set(l.map(n => n.metadata.labels?.['lke.linode.com/pool']).filter(Boolean)).size, cpuReq: cr, cpuAlloc: ac, memReq: mr, memAlloc: am, cpuPct: ac ? Math.round(cr / ac * 100) : 0, memPct: am ? Math.round(mr / am * 100) : 0 }; });
    const visibleNodes = computed(() => { const k = localSearch.value.trim().toLowerCase(); let l = data.nodes || []; if (nodeFilter.value === 'ready') l = l.filter(nodeReady); else if (nodeFilter.value === 'notready') l = l.filter(n => !nodeReady(n)); if (!k) return l; return l.filter(n => [n.metadata.name, nodeIp(n, 'InternalIP'), nodeRole(n), labelsText(n.metadata.labels, 10), n.metadata.labels?.['lke.linode.com/pool'], n.status?.nodeInfo?.kubeletVersion].some(x => String(x || '').toLowerCase().includes(k))); });
    // ----- pod helpers -----
    const podKey = p => 'pods:' + p.metadata.namespace + ':' + p.metadata.name;
    const podReadyContainers = p => (p.status?.containerStatuses || []).filter(c => c.ready).length || (p.status?.phase === 'Running' ? (p.spec?.containers?.length || 0) : 0);
    const podRestarts = p => (p.status?.containerStatuses || []).reduce((s, c) => s + (c.restartCount || 0), 0);
    const podOwner = p => { const o = p.metadata.ownerReferences?.[0]; return o ? `${o.kind}/${o.name}` : '无控制器'; };
    const containerReady = (p, name) => (p.status?.containerStatuses || []).some(c => c.name === name && c.ready);
    const podStats = computed(() => { const l = data.pods || []; return { total: l.length, running: l.filter(p => p.status?.phase === 'Running').length, pending: l.filter(p => p.status?.phase === 'Pending').length, other: l.filter(p => !['Running', 'Pending'].includes(p.status?.phase)).length }; });
    const visiblePods = computed(() => { const k = localSearch.value.trim().toLowerCase(); let l = data.pods || []; if (podFilter.value === 'other') l = l.filter(p => !['Running', 'Pending'].includes(p.status?.phase)); else if (podFilter.value !== 'all') l = l.filter(p => p.status?.phase === podFilter.value); if (!k) return l; return l.filter(p => [p.metadata.name, p.metadata.namespace, p.status?.phase, p.spec?.nodeName, p.status?.podIP, labelsText(p.metadata.labels, 10)].some(x => String(x || '').toLowerCase().includes(k))); });
    const viewSummary = computed(() => {
      if (activeView.value === 'deployments') {
        if (!deployments.value.length) return '';
        const d = depStats.value;
        const parts = [`${d.ready} / ${d.desired} 副本就绪`, `${d.progressing} 个更新中`, `${d.paused} 个已暂停`];
        if (latestRollout.value) parts.push(`最近 rollout ${latestRollout.value}`);
        return parts.join(' · ');
      }
      if (activeView.value === 'services') {
        const s = svcStats.value;
        if (!s.total) return '';
        const parts = [`${s.withEndpoints} 个有 Endpoint`];
        if (s.headless) parts.push(`${s.headless} 个 Headless`);
        if (s.nodeport) parts.push(`NodePort ${s.nodePortHint}`);
        return parts.join(' · ');
      }
      if (activeView.value === 'pvc') {
        const p = pvcStats.value;
        if (!p.total) return '';
        return `绑定容量 ${p.boundGi.toFixed(1)} GiB / 请求 ${p.totalGi.toFixed(1)} GiB`;
      }
      if (activeView.value === 'nodes') {
        const n = nodeStats.value;
        if (!n.total) return '';
        return `${n.pools} 个节点池 · CPU 请求 ${fmtCpuPair(n.cpuReq, n.cpuAlloc)}（${n.cpuPct}%） · 内存请求 ${fmtMemPair(n.memReq, n.memAlloc)}（${n.memPct}%）`;
      }
      return '';
    });
    const viewHelp = computed(() => ({
      secrets: '只读取并展示键名、类型与键数量；Secret 的值不会发送到浏览器。',
      nodes: 'CPU / 内存为 requests 汇总，不是实时使用率。节点的扩缩容、回收与升级在 LKE 节点池管理。',
      pvc: 'Pending 通常表示存储供给或绑定尚未完成；请结合 Events、StorageClass 与 CSI 判断。',
    }[activeView.value] || ''));
    // ----- overview -----
    const ov = computed(() => { const pods = data.pods || [], deps = data.deployments || [], nodes = data.nodes || [], claims = data.pvc || []; const ps = { total: pods.length, running: pods.filter(p => p.status?.phase === 'Running').length, pending: pods.filter(p => p.status?.phase === 'Pending').length }; ps.other = ps.total - ps.running - ps.pending; const ds = { total: deps.length, available: deps.filter(depAvailable).length, ready: deps.reduce((s, d) => s + (d.status?.readyReplicas || 0), 0), desired: deps.reduce((s, d) => s + (d.spec?.replicas || 0), 0) }; const ns = { total: nodes.length, ready: nodes.filter(nodeReady).length, cpu: nodes.reduce((s, n) => s + qtyCpuM(n.status?.allocatable?.cpu) / 1000, 0), mem: nodes.reduce((s, n) => s + qtyGi(n.status?.allocatable?.memory), 0) }; const cs = { total: claims.length, bound: claims.filter(c => c.status?.phase === 'Bound').length, pending: claims.filter(c => c.status?.phase === 'Pending').length, boundGi: claims.filter(c => c.status?.phase === 'Bound').reduce((s, c) => s + qtyGi(c.status?.capacity?.storage || c.spec?.resources?.requests?.storage), 0), totalGi: claims.reduce((s, c) => s + qtyGi(c.spec?.resources?.requests?.storage), 0) }; return { pods: ps, deps: ds, nodes: ns, pvc: cs }; });
    const recentEvents = computed(() => [...(data.events || [])].sort((a, b) => new Date(eventTime(b) || 0) - new Date(eventTime(a) || 0)).slice(0, 5));
    const firstEventMessage = name => (data.events || []).find(e => e.involvedObject?.name === name && e.message)?.message || '';
    const alerts = computed(() => {
      const out = [];
      for (const d of deployments.value) if (!depAvailable(d) || depProgressing(d)) out.push({ key: 'dep:' + deploymentKey(d), tone: 'warn', icon: 'grid', title: d.metadata.name, ns: d.metadata.namespace, kind: 'Deployment ' + (depAvailable(d) ? '进展中' : '不可用'), detail: `可用副本 ${d.status?.availableReplicas || 0} / ${d.spec?.replicas || 0} · 就绪 ${d.status?.readyReplicas || 0}`, pill: depState(d), age: humanAge(d.metadata.creationTimestamp), action: '查看 Deployment', target: 'deployments' });
      for (const p of (data.pods || [])) if (p.status?.phase === 'Pending' || ['Failed', 'CrashLoopBackOff'].includes(p.status?.phase)) out.push({ key: 'pod:' + podKey(p), tone: 'err', icon: 'k8s', title: p.metadata.name, ns: p.metadata.namespace, kind: 'Pod', detail: `就绪 ${(p.status?.containerStatuses || []).filter(c => c.ready).length} / ${p.spec?.containers?.length || 0} · ${firstEventMessage(p.metadata.name) || p.status?.conditions?.[0]?.message || '等待调度或容器启动'}`, pill: p.status?.phase || 'Unknown', age: humanAge(p.metadata.creationTimestamp), action: '查看 Pod', pod: p });
      for (const c of (data.pvc || [])) if (c.status?.phase !== 'Bound') out.push({ key: 'pvc:' + pvcKey(c), tone: 'warn', icon: 'disk', title: c.metadata.name, ns: c.metadata.namespace, kind: 'PersistentVolumeClaim', detail: `请求 ${c.spec?.resources?.requests?.storage || '—'} · StorageClass ${c.spec?.storageClassName || '默认'} 尚未完成绑定`, pill: c.status?.phase || 'Unknown', age: humanAge(c.metadata.creationTimestamp), action: '查看 PVC', target: 'pvc' });
      return out.slice(0, 7);
    });
    function openAlert(a) { if (a.pod) { openPod(a.pod); return; } if (a.target) go(a.target); }
    // ----- generic tables -----
    const genericColumns = computed(() => {
      const k = activeView.value;
      if (k === 'events') return ['类型', '原因', '对象', '消息', '最近发生'];
      if (k === 'namespaces') return ['命名空间', '状态', '标签', '创建'];
      if (k === 'pv') return ['PersistentVolume', '状态', '容量', '回收策略', 'StorageClass', '绑定声明'];
      if (k === 'storageclasses') return ['StorageClass', 'Provisioner', '回收策略', '绑定模式', '允许扩容'];
      if (k === 'configmaps' || k === 'secrets') return ['名称', '命名空间', '类型', '键数量', '创建'];
      if (k === 'ingresses') return ['名称', '命名空间', '入口类', 'Hosts', 'TLS', '创建'];
      if (['statefulsets', 'daemonsets', 'jobs', 'cronjobs'].includes(k)) return ['名称', '命名空间', '状态 / 摘要', '配置', '创建'];
      return ['名称', '命名空间', '状态', '创建'];
    });
    const genericCells = row => {
      const k = activeView.value, m = row.metadata || {};
      if (k === 'events') return [row.type || 'Normal', row.reason || '—', `${row.involvedObject?.kind || ''}/${row.involvedObject?.name || ''}`, row.message || '—', humanAge(eventTime(row))];
      if (k === 'namespaces') return [m.name, row.status?.phase || '—', labelsText(m.labels, 4), humanAge(m.creationTimestamp)];
      if (k === 'pv') return [m.name, row.status?.phase || '—', row.spec?.capacity?.storage || '—', row.spec?.persistentVolumeReclaimPolicy || '—', row.spec?.storageClassName || '—', row.spec?.claimRef ? `${row.spec.claimRef.namespace}/${row.spec.claimRef.name}` : '未绑定'];
      if (k === 'storageclasses') return [m.name, row.provisioner || '—', row.reclaimPolicy || '—', row.volumeBindingMode || '—', row.allowVolumeExpansion ? '是' : '否'];
      if (k === 'configmaps' || k === 'secrets') return [m.name, m.namespace || '—', k === 'secrets' ? (row.type || 'Opaque') : 'ConfigMap', k === 'secrets' ? (row.dataKeys || []).length + ' 个键（值已隐藏）' : Object.keys(row.data || {}).length + ' 个键', humanAge(m.creationTimestamp)];
      if (k === 'ingresses') return [m.name, m.namespace || '—', row.spec?.ingressClassName || '—', (row.spec?.rules || []).map(r => r.host).filter(Boolean).join(', ') || '—', (row.spec?.tls || []).length ? '已配置 ' + row.spec.tls.length + ' 项' : '未配置', humanAge(m.creationTimestamp)];
      if (k === 'statefulsets') return [m.name, m.namespace || '—', `${row.status?.readyReplicas || 0} / ${row.spec?.replicas || 0} Ready`, `serviceName ${row.spec?.serviceName || '—'}`, humanAge(m.creationTimestamp)];
      if (k === 'daemonsets') return [m.name, m.namespace || '—', `${row.status?.numberReady ?? 0} / ${row.status?.desiredNumberScheduled ?? 0} Ready`, `desired ${row.status?.desiredNumberScheduled ?? 0} · available ${row.status?.numberAvailable ?? 0}`, humanAge(m.creationTimestamp)];
      if (k === 'jobs') return [m.name, m.namespace || '—', `${row.status?.succeeded || 0} 成功 · ${row.status?.failed || 0} 失败 · ${row.status?.active || 0} 运行中`, `completions ${row.spec?.completions ?? 1}`, humanAge(m.creationTimestamp)];
      if (k === 'cronjobs') return [m.name, m.namespace || '—', row.spec?.suspend ? '已暂停' : '已启用', `schedule ${row.spec?.schedule || '—'}`, humanAge(m.creationTimestamp)];
      return [m.name || '—', m.namespace || '—', row.status?.phase || '—', humanAge(m.creationTimestamp)];
    };
    const genericSearchPlaceholder = computed(() => {
      switch (activeView.value) {
        case 'events': return '搜索类型、原因、对象、消息…';
        case 'namespaces': return '搜索命名空间、标签…';
        case 'pv': return '搜索名称、StorageClass、绑定声明…';
        case 'storageclasses': return '搜索名称、Provisioner…';
        case 'configmaps':
        case 'secrets': return '搜索名称、命名空间、类型…';
        case 'ingresses': return '搜索名称、命名空间、Host…';
        default: return '搜索名称、命名空间、状态…';
      }
    });
    const visibleGeneric = computed(() => { const k = localSearch.value.trim().toLowerCase(); if (!k) return data[activeView.value] || []; return (data[activeView.value] || []).filter(row => genericCells(row).join(' ').toLowerCase().includes(k)); });
    // ----- confirm / menus / deletes -----
    const confirm = reactive({ show: false, title: '', sub: '', items: [], confirmText: '确认', danger: false, icon: 'alert', busy: false, action: null });
    const ask = opts => Object.assign(confirm, { show: true, busy: false, danger: false, icon: 'alert', title: '', sub: '', items: [], confirmText: '确认', action: null }, opts);
    const closeConfirm = () => { if (!confirm.busy) confirm.show = false; };
    async function runConfirm() { if (confirm.busy || !confirm.action) return; confirm.busy = true; try { await confirm.action(); confirm.show = false; } catch (e) { toast.push({ type: 'error', title: '操作失败', desc: e.message }); } finally { confirm.busy = false; } }
    const labelsState = reactive({ show: false, kind: '', name: '', namespace: '', labels: {} });
    const labelsClose = ref(null);
    let labelsReturnFocus = null;
    function openLabels(kind, item) {
      labelsReturnFocus = document.activeElement;
      Object.assign(labelsState, { show: true, kind, name: item.metadata.name || '', namespace: item.metadata.namespace || '', labels: { ...(item.metadata.labels || {}) } });
      nextTick(() => labelsClose.value?.focus());
    }
    function closeLabels() {
      if (!labelsState.show) return;
      labelsState.show = false;
      labelsReturnFocus?.focus?.();
      labelsReturnFocus = null;
    }
    async function toggleMenu(key, event) {
      if (menuKey.value === key) { menuKey.value = ''; menuUp.value = false; return; }
      const trigger = event?.currentTarget;
      menuKey.value = key; menuUp.value = false;
      await nextTick();
      const root = trigger?.closest('.opcell');
      const menu = root?.querySelector('.rowmenu');
      if (!menu) return;
      const rect = menu.getBoundingClientRect();
      const mainRect = mainEl.value?.getBoundingClientRect();
      const limit = Math.min(window.innerHeight, mainRect?.bottom ?? window.innerHeight);
      const top = Math.max(0, mainRect?.top ?? 0);
      menuUp.value = rect.bottom > limit && rect.top - rect.height - 8 >= top;
    }
    const onDocClick = () => { menuKey.value = ''; menuUp.value = false; showViewHelp.value = false; };
    const onDocKey = event => {
      if (event.key !== 'Escape') return;
      if (labelsState.show) { closeLabels(); return; }
      if (showViewHelp.value) { showViewHelp.value = false; return; }
      if (menuKey.value) { menuKey.value = ''; menuUp.value = false; }
    };
    const refreshCurrent = async () => { listCache.clear(); await loadCounts(); await loadData(activeView.value); };
    function resourceUrl(kind, item) { const ns = item.metadata.namespace; return kbase.value + '/' + kind + (CLUSTER_SCOPED.has(kind) ? '' : '/' + encodeURIComponent(ns)) + '/' + encodeURIComponent(item.metadata.name); }
    function askDelete(kind, item) {
      if (!writable.value) return;
      const label = { deployments: 'Deployment', services: 'Service', pods: 'Pod', pvc: 'PersistentVolumeClaim' }[kind] || kind;
      const items = kind === 'deployments' ? ['Deployment 会被删除，并级联清理其管理的 ReplicaSet 与 Pod', 'Service、ConfigMap、Secret 等独立对象不会被自动删除', '此操作不可撤销；请确认已有副本与数据备份'] : kind === 'pvc' ? ['PersistentVolumeClaim 会被删除；若回收策略为 Retain，PV 与底层 Linode 块存储仍可能保留并继续计费', '引用该 PVC 的 Pod 可能无法继续挂载数据；请先停止或迁移工作负载', '此操作不可撤销，请确认数据已备份'] : kind === 'pods' ? ['Pod 会被立即删除；若由 Deployment / ReplicaSet 管理，控制器会重建一个新的 Pod', '如为有状态或本地数据 Pod，请确认数据已持久化', '此操作不可撤销'] : ['Service 会被删除，对应的服务发现入口立即消失', 'LoadBalancer 类型的底层 NodeBalancer 是否清理取决于 Linode CCM；请检查计费', '此操作不可撤销'];
      ask({ title: `删除 ${label} ${item.metadata.name}`, sub: `${item.metadata.namespace ? item.metadata.namespace + ' / ' : ''}${item.metadata.name}`, danger: true, icon: 'trash', confirmText: '删除 ' + label, items, action: async () => { await api(resourceUrl(kind, item), { method: 'DELETE' }); toast.push({ type: 'success', title: label + ' 已删除', desc: item.metadata.name }); menuKey.value = ''; listCache.clear(); await loadCounts(); await loadData(activeView.value); if (podDetail.value && podDetail.value.metadata.name === item.metadata.name) podDetail.value = null; } });
    }
    function askRestart(d) { menuKey.value = ''; if (!writable.value) return; ask({ title: '重启 Deployment ' + d.metadata.name, icon: 'reboot', confirmText: '重启 Deployment', sub: '按当前更新策略逐步重建 Pod；镜像与配置不会改变。', items: ['若当前已暂停发布，重启不会推进；请先恢复发布', '旧的 ReplicaSet 会按 revisionHistoryLimit 保留'], action: async () => { await api(resourceUrl('deployments', d) + '/restart', { method: 'POST', body: {} }); toast.push({ type: 'success', title: '重启请求已提交', desc: d.metadata.name + ' · 由 Deployment 控制器执行滚动更新', ttl: 5000 }); listCache.clear(); await loadCounts(); await loadData(activeView.value); } }); }
    function askPause(d) { menuKey.value = ''; if (!writable.value) return; const pausing = !d.spec?.paused; ask({ title: (pausing ? '暂停发布 ' : '恢复发布 ') + d.metadata.name, icon: pausing ? 'stop' : 'check', confirmText: pausing ? '暂停发布' : '恢复发布', sub: pausing ? '暂停只阻止新的发布，不会停止已有 Pod。' : '恢复后，控制器会继续推进待处理的更新。', items: pausing ? ['已开始的 Pod template 变更暂停推进', '已有 Pod 与流量不受影响', '扩缩容仍可进行'] : ['Pod 会按当前更新策略逐步替换', '请确认镜像与资源配额已就绪'], action: async () => { await api(resourceUrl('deployments', d) + '/pause', { method: 'POST', body: { paused: pausing } }); toast.push({ type: 'success', title: pausing ? '已暂停发布' : '已恢复发布', desc: d.metadata.name }); listCache.clear(); await loadCounts(); await loadData(activeView.value); } }); }
    // ----- scale -----
    const scaleState = reactive({ show: false, dep: null, replicas: 1, error: '', saving: false });
    function openScale(d) { menuKey.value = ''; Object.assign(scaleState, { show: true, dep: d, replicas: d.spec?.replicas || 0, error: '', saving: false }); }
    function closeScale() { if (!scaleState.saving) scaleState.show = false; }
    async function submitScale() {
      if (!scaleState.dep || scaleState.saving) return; scaleState.error = '';
      if (!Number.isInteger(scaleState.replicas) || scaleState.replicas < 0 || scaleState.replicas > 1000) { scaleState.error = '副本数必须是 0–1000 的整数'; return; }
      scaleState.saving = true;
      try { await api(resourceUrl('deployments', scaleState.dep) + '/scale', { method: 'POST', body: { replicas: scaleState.replicas } }); toast.push({ type: 'success', title: '扩缩容请求已提交', desc: `${scaleState.dep.metadata.name} → ${scaleState.replicas} 个期望副本` }); scaleState.show = false; listCache.clear(); await loadCounts(); await loadData(activeView.value); }
      catch (e) { scaleState.error = e.message; } finally { scaleState.saving = false; }
    }
    // ----- pod detail / logs -----
    const logState = reactive({ container: '', tail: 200, timestamps: true, previous: false, auto: true, text: '', loading: false, error: '', updatedAt: 0 });
    const showLogSource = ref(false);
    let logSeq = 0;
    function openPod(p) { activeView.value = 'pods'; podDetail.value = p; podTab.value = 'logs'; showLogSource.value = false; Object.assign(logState, { container: p.spec?.containers?.[0]?.name || '', tail: 200, timestamps: true, previous: false, auto: true, text: '', error: '', updatedAt: 0, loading: false }); loadPodLogs(); mainEl.value?.scrollTo(0, 0); }
    function closePod() { podDetail.value = null; logSeq++; loadData('pods'); }
    async function loadPodLogs({ quiet = false } = {}) {
      const p = podDetail.value; if (!p) return; const mine = ++logSeq;
      if (!quiet) { logState.loading = true; logState.error = ''; }
      try {
        const q = new URLSearchParams({ tailLines: String(logState.tail), timestamps: logState.timestamps ? 'true' : 'false' });
        if (logState.container) q.set('container', logState.container);
        if (logState.previous) q.set('previous', 'true');
        const r = await api(`${kbase.value}/pods/${encodeURIComponent(p.metadata.namespace)}/${encodeURIComponent(p.metadata.name)}/logs?${q}`);
        if (mine !== logSeq || !podDetail.value || podDetail.value.metadata.name !== p.metadata.name) return;
        logState.text = typeof r.logs === 'string' ? r.logs : ''; logState.error = ''; logState.updatedAt = Date.now();
      } catch (e) { if (mine === logSeq && (!quiet || !logState.text)) logState.error = e.message; }
      finally { if (mine === logSeq) logState.loading = false; }
    }
    const logLines = computed(() => { const raw = String(logState.text || '').replace(/\n$/, ''); if (!raw) return []; return raw.split('\n').slice(-1000).map(line => { const m = /^(\S+)\s+(INFO|WARN|WARNING|ERROR|DEBUG|TRACE)\s+(.*)$/.exec(line); return m ? { t: m[1], level: m[2] === 'WARNING' ? 'WARN' : m[2], msg: m[3] } : { t: '', level: '', msg: line }; }); });
    const logSource = computed(() => {
      const p = podDetail.value; if (!p) return '';
      const q = new URLSearchParams({ tailLines: String(logState.tail), timestamps: logState.timestamps ? 'true' : 'false' });
      if (logState.container) q.set('container', logState.container);
      if (logState.previous) q.set('previous', 'true');
      return `/api/v1/namespaces/${encodeURIComponent(p.metadata.namespace)}/pods/${encodeURIComponent(p.metadata.name)}/log?${q}`;
    });
    function setLogTail(n) { logState.tail = n; logState.previous = false; loadPodLogs(); }
    function toggleTimestamps() { logState.timestamps = !logState.timestamps; loadPodLogs(); }
    function togglePrevious() { logState.previous = !logState.previous; loadPodLogs(); }
    function downloadLogs() { if (!logState.text) return; const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([logState.text], { type: 'text/plain; charset=utf-8' })); a.download = `${podDetail.value.metadata.name}-${logState.container || 'container'}.log`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); }
    const podEvents = computed(() => podDetail.value ? (data.events || []).filter(e => e.involvedObject?.kind === 'Pod' && e.involvedObject?.name === podDetail.value.metadata.name) : []);
    function askDeletePod() { if (podDetail.value) askDelete('pods', podDetail.value); }
    // ----- YAML -----
    const yamlState = reactive({ show: false, kind: '', namespace: '', name: '', editable: false, text: '', original: '', error: '', saving: false, item: null });
    function openYaml(kind, item, edit = false) { menuKey.value = ''; const text = toYaml(item); Object.assign(yamlState, { show: true, kind, namespace: item.metadata.namespace || '', name: item.metadata.name, editable: !!edit && !READONLY_KINDS.has(kind) && writable.value, text, original: text, error: '', saving: false, item }); }
    function closeYaml() { if (!yamlState.saving) yamlState.show = false; }
    function downloadYaml(kind, item) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([toYaml(item) + '\n'], { type: 'application/yaml;charset=utf-8' })); a.download = `${kind}-${item.metadata.namespace ? item.metadata.namespace + '-' : ''}${item.metadata.name}.yaml`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); menuKey.value = ''; }
    function downloadCurrentYaml() { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([yamlState.text], { type: 'application/yaml;charset=utf-8' })); a.download = `${yamlState.kind}-${yamlState.namespace ? yamlState.namespace + '-' : ''}${yamlState.name}.yaml`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); }
    async function copyYaml() { try { await navigator.clipboard.writeText(yamlState.text); toast.push({ type: 'success', title: 'YAML 已复制', ttl: 2000 }); } catch { toast.push({ type: 'warn', title: '复制失败', desc: '浏览器不允许访问剪贴板，请手动选择复制' }); } }
    async function saveYaml() {
      if (yamlState.saving) return; yamlState.error = '';
      let body; try { body = parseYaml(yamlState.text); } catch (e) { yamlState.error = 'YAML 解析失败：' + e.message; return; }
      if (!body || typeof body !== 'object' || Array.isArray(body)) { yamlState.error = 'YAML 顶层必须是 Kubernetes 资源对象'; return; }
      const item = { metadata: { ...(body.metadata || {}), name: yamlState.name, ...(yamlState.namespace ? { namespace: yamlState.namespace } : {}) } };
      yamlState.saving = true;
      try { await api(resourceUrl(yamlState.kind, item), { method: 'PUT', body }); toast.push({ type: 'success', title: 'YAML 已应用', desc: `${yamlState.kind}/${yamlState.name}` }); yamlState.show = false; listCache.clear(); await loadCounts(); await loadData(activeView.value); }
      catch (e) { yamlState.error = e.message; } finally { yamlState.saving = false; }
    }
    async function openDashboard() {
      try {
        const r = await api(`/accounts/${encodeURIComponent(props.cluster.accountId)}/lke/${encodeURIComponent(props.cluster.id)}/dashboard`);
        // Only an absolute http(s) URL from the API may be opened; never navigate to an empty/about:blank page.
        const url = normalizeDashboardUrl(r?.url);
        if (!url) { toast.push({ type: 'warn', title: 'Dashboard 地址不可用', desc: '集群未返回有效的 http(s) Dashboard 地址，未打开新窗口；请稍后重试或检查集群状态。' }); return; }
        const w = window.open(url, '_blank');
        if (w) { try { w.opener = null; } catch {} }
        else toast.push({ type: 'warn', title: '无法打开新窗口', desc: '浏览器可能拦截了弹窗，请允许本站弹窗后重试。' });
      } catch (e) { toast.push({ type: 'error', title: '无法打开 Dashboard', desc: e.message }); }
    }
    onMounted(async () => {
      document.addEventListener('click', onDocClick);
      document.addEventListener('keydown', onDocKey);
      try { await loadNamespaces(); await loadCounts(); await loadData('overview'); } catch (e) { connError.value = e.message; booting.value = false; } finally { booting.value = false; }
    });
    let logTimer;
    onMounted(() => { logTimer = setInterval(() => { if (podDetail.value && podTab.value === 'logs' && logState.auto && !document.hidden) loadPodLogs({ quiet: true }); }, 5000); });
    onUnmounted(() => { document.removeEventListener('click', onDocClick); document.removeEventListener('keydown', onDocKey); clearInterval(logTimer); });
    return { NAV, namespace, namespaces, namespaceNames, counts, data, activeView, createMode, tlsTarget, podDetail, podTab, podFilter, localSearch, depFilter, svcFilter, pvcFilter, nodeFilter, booting, refreshing, viewLoading, connError, menuKey, menuUp, lastSync, mainEl, writable, meta, fmtTime, lastSyncText, humanAge, eventTime, pct, go, refreshAll, onCreated, onNamespaceCreated, openServiceTls, closeServiceTls, onTlsSaved, openAlert, openPod, closePod,
      deployments, deploymentsForHealth, depStats, latestRollout, visibleDeployments, deploymentKey, depState, depTone, deploymentImage, viewSummary, viewHelp, showViewHelp, scaleState, openScale, closeScale, submitScale, svcKey, serviceExternal, servicePorts, endpointsFor, svcStats, visibleServices, pvcKey, pvcStats, visiblePvc, nodeKey, nodeReady, nodeRole, nodeIp, nodeCpuLabel, nodeMemLabel, nodeUsage, nodeStats, visibleNodes, podKey, podStats, visiblePods, podReadyContainers, podRestarts, podOwner, containerReady, ov, recentEvents, alerts, genericColumns, genericCells, genericSearchPlaceholder, visibleGeneric, labelsState, labelsClose, openLabels, closeLabels, labelCount, confirm, closeConfirm, runConfirm, toggleMenu, askDelete, askRestart, askPause, askDeletePod, loadPodLogs, setLogTail, toggleTimestamps, togglePrevious, downloadLogs, showLogSource, logSource, logState, logLines, podEvents, yamlState, openYaml, closeYaml, downloadYaml, downloadCurrentYaml, copyYaml, saveYaml, openDashboard, toYaml, fmtDate: s => s ? new Date(s).toLocaleString('zh-CN', { hour12: false }) : '—', labelsText, regionName, actionHelp: '' };
  },
};
