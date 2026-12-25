import { ref, reactive, computed, watch, onMounted } from 'vue';
import { api, store, canWrite, accountColor, regionName, toast } from '../common.js';
import { Icon } from '../ui.js';
import LkePoolEditor from './lke-pool-editor.js';

export default {
  components: { Icon, LkePoolEditor },
  props: { accounts: { type: Array, default: () => [] }, initialAccount: { type: String, default: '' } },
  emits: ['close', 'created'],
  setup(props, { emit }) {
    const step = ref(1), stepErr = ref('');
    const acc = ref(props.initialAccount || props.accounts.find(a => canWrite(a.id, 'lke'))?.id || props.accounts[0]?.id || '');
    const opts = ref(null), loading = ref(false), loadError = ref('');
    const form = reactive({ label: '', region: '', version: '', tags: '' });
    const ha = ref(false), aclEnabled = ref(false), aclInput = ref(''), rules = ref([]);
    const pools = ref([]), editor = reactive({ show: false, mode: 'create', index: -1, error: '', saving: false });
    const submitting = ref(false), submitError = ref('');
    let seq = 0, keySeq = 0;
    const account = computed(() => props.accounts.find(a => a.id === acc.value));
    const types = computed(() => opts.value?.nodeTypes || []);
    const regions = computed(() => opts.value?.regions || []);
    const versions = computed(() => opts.value?.versions || []);
    const selectedType = p => types.value.find(t => t.id === p.type);
    const typePrice = t => { const rp = (t?.regionPrices || []).find(x => x.id === form.region); return Number(rp?.monthly ?? t?.priceMonthly ?? 0) || 0; };
    const haPrice = computed(() => {
      const t = opts.value?.lkeTypes?.find(x => x.id === 'lke-ha');
      const rp = t?.region_prices?.find(x => x.id === form.region);
      return Number(rp?.monthly ?? t?.price?.monthly ?? 0) || 0;
    });
    const memGB = t => { const g = (Number(t?.memory) || 0) / 1024; return Number.isInteger(g) ? g : +g.toFixed(1); };
    const diskGB = t => Math.round((Number(t?.disk) || 0) / 1024);
    const regionLabel = id => { const s = regionName(id); return s && s.endsWith(' ' + id) ? s.slice(0, -id.length - 1) : (regions.value.find(r => r.id === id)?.label || s); };
    const poolTitles = computed(() => {
      const counts = {};
      return pools.value.map((p, i) => {
        let name = p.labels?.workload || p.labels?.role;
        if (!name) { const t = selectedType(p); name = t?.class === 'highmem' ? 'memory' : t?.class === 'dedicated' ? 'compute' : 'general'; }
        counts[name] = (counts[name] || 0) + 1;
        return counts[name] > 1 ? `${name}-${counts[name]}` : name;
      });
    });
    const nodesTotal = computed(() => pools.value.reduce((s, p) => s + p.count, 0));
    const poolsMonthly = computed(() => pools.value.reduce((s, p) => s + typePrice(selectedType(p)) * p.count, 0));
    const totalMonthly = computed(() => poolsMonthly.value + (ha.value ? haPrice.value : 0));
    const aclCounts = computed(() => ({ v4: rules.value.filter(r => r.family === 'IPv4').length, v6: rules.value.filter(r => r.family === 'IPv6').length }));
    const summaryReady = computed(() => !!(opts.value?.canWrite && form.label.trim() && form.region && form.version));
    const accountEmail = a => a.email || a.name || a.id;
    const accountChar = a => (a.name || a.email || '?').trim().slice(0, 1);

    async function loadOptions() {
      if (!acc.value) { opts.value = null; return; }
      const mine = ++seq; loading.value = true; loadError.value = ''; opts.value = null;
      try {
        const r = await api('/lke-options?accountId=' + encodeURIComponent(acc.value));
        if (mine !== seq) return;
        opts.value = r;
        if (!regions.value.some(x => x.id === form.region)) form.region = (regions.value.find(x => x.id === 'ap-northeast') || regions.value[0])?.id || '';
        if (!versions.value.includes(form.version)) form.version = versions.value[0] || '';
      } catch (e) { if (mine === seq) loadError.value = e.message; }
      finally { if (mine === seq) loading.value = false; }
    }
    watch(acc, () => { loadOptions(); });
    onMounted(loadOptions);
    function pickAccount(a) {
      if (!canWrite(a.id, 'lke')) { toast.push({ type: 'warn', title: '没有 Kubernetes 读写权限', desc: '该账号的 Token 不能创建集群；请先到账号设置补权限。' }); return; }
      if (acc.value === a.id) return;
      acc.value = a.id; step.value = 1; stepErr.value = ''; submitError.value = '';
      form.region = ''; form.version = ''; pools.value = []; rules.value = []; aclEnabled.value = false;
    }
    const stepClass = n => n < step.value ? 'step done' : n === step.value ? 'step active' : 'step todo';
    const stepHint = computed(() => step.value === 1 ? '基础信息完整' : step.value === 2 ? '控制平面配置完整' : pools.value.length ? `${pools.value.length} 个节点池 · ${nodesTotal.value} 个节点` : '至少添加 1 个节点池');
    function validateBasics() {
      if (!canWrite(acc.value, 'lke') || opts.value?.canWrite === false) return '该账号的 Token 没有 Kubernetes 读写权限，不能创建集群。';
      const label = form.label.trim();
      if (!label) return '请填写集群名称';
      if ([...label].length > 32) return '集群名称不能超过 32 个字符';
      if (store.res.lke.items.some(c => c.accountId === acc.value && c.label?.toLowerCase() === label.toLowerCase())) return `该账号下已存在同名集群「${label}」，请更换名称。`;
      if (!form.region || !regions.value.some(r => r.id === form.region)) return '请选择支持 Kubernetes 的可用地域';
      if (!form.version || !versions.value.includes(form.version)) return '请选择当前可用的 Kubernetes 版本';
      return '';
    }
    function validateAccess() {
      if (aclEnabled.value && !rules.value.length) return '启用 ACL 时至少添加一个允许的 IP 或 CIDR，否则所有公网访问都会被拒绝。';
      return '';
    }
    function next() {
      stepErr.value = '';
      const err = step.value === 1 ? validateBasics() : step.value === 2 ? validateAccess() : '';
      if (err) { stepErr.value = err; return; }
      if (step.value < 3) { step.value++; document.querySelector('.main')?.scrollTo(0, 0); }
    }
    const prev = () => { if (step.value > 1) { step.value--; stepErr.value = ''; document.querySelector('.main')?.scrollTo(0, 0); } };
    const jump = n => { if (n < step.value) { step.value = n; stepErr.value = ''; } };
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
    const ruleError = ref('');
    function addRule() {
      ruleError.value = '';
      const r = familyOf(aclInput.value);
      if (r.error) { ruleError.value = r.error; return; }
      if (rules.value.some(x => x.cidr === r.cidr)) { ruleError.value = '允许列表中已存在该地址'; return; }
      rules.value.push(r); aclInput.value = '';
    }
    function removeRule(i) { rules.value.splice(i, 1); }
    function toggleAcl() { aclEnabled.value = !aclEnabled.value; ruleError.value = ''; stepErr.value = ''; }
    function openAddPool() { editor.mode = 'create'; editor.index = -1; editor.error = ''; editor.show = true; }
    function openEditPool(i) { editor.mode = 'edit'; editor.index = i; editor.error = ''; editor.show = true; }
    function closeEditor() { if (!editor.saving) editor.show = false; }
    function savePool(payload) {
      if (editor.index >= 0) { const old = pools.value[editor.index]; pools.value.splice(editor.index, 1, { ...payload, _key: old._key }); }
      else pools.value.push({ ...payload, _key: ++keySeq });
      editor.show = false; editor.error = ''; stepErr.value = '';
    }
    function quickStep(i, d) {
      const p = pools.value[i];
      let n = p.count + d;
      if (p.autoscaler?.enabled) n = Math.max(p.autoscaler.min, Math.min(p.autoscaler.max, n));
      p.count = Math.max(1, Math.min(100, n));
    }
    function removePool(i) { pools.value.splice(i, 1); }
    const labelText = p => Object.entries(p.labels || {}).map(([k, v]) => `${k}=${v || '""'}`);
    const taintText = t => `${t.key}${t.value ? '=' + t.value : ''}:${t.effect}`;
    const poolSpec = p => { const t = selectedType(p); return t ? `${t.label} · ${t.vcpus} vCPU / ${memGB(t)} GB 内存 / ${diskGB(t)} GB SSD` : '未知规格'; };
    const poolMonthly = p => typePrice(selectedType(p)) * p.count;
    const editorPool = computed(() => editor.index >= 0 ? pools.value[editor.index] : null);
    function payload() {
      const tags = form.tags.split(/[,\n，\s]+/).map(x => x.trim()).filter(Boolean);
      const byFamily = f => rules.value.filter(r => r.family === f).map(r => r.cidr);
      const cp = { high_availability: ha.value };
      if (aclEnabled.value) cp.acl = { enabled: true, addresses: { ipv4: byFamily('IPv4'), ipv6: byFamily('IPv6') } };
      return { accountId: acc.value, label: form.label.trim(), region: form.region, k8s_version: form.version, tags, control_plane: cp,
        node_pools: pools.value.map(p => ({ type: p.type, count: p.count, autoscaler: p.autoscaler || { enabled: false }, labels: p.labels || {}, taints: p.taints || [] })) };
    }
    async function submit() {
      submitError.value = '';
      const err = validateBasics() || validateAccess() || (!pools.value.length ? '至少需要添加 1 个节点池' : '');
      if (err) { submitError.value = err; return; }
      submitting.value = true;
      try {
        const pre = await api('/lke-clusters/preflight', { method: 'POST', body: payload() });
        if (!pre.ok) { submitError.value = (pre.errors || []).join('；') || '提交前检查未通过'; return; }
        const out = await api('/lke-clusters', { method: 'POST', body: payload() });
        toast.push({ type: 'success', title: '集群创建请求已提交', desc: `${form.label.trim()} 正在由 Linode 异步创建，通常需要 2–5 分钟。`, ttl: 5000 });
        emit('created', out.cluster || out);
      } catch (e) { submitError.value = e.message || '创建失败'; }
      finally { submitting.value = false; }
    }
    return { step, stepErr, acc, opts, loading, loadError, form, ha, aclEnabled, aclInput, rules, ruleError, pools, editor, editorPool, submitting, submitError,
      accounts: computed(() => props.accounts), account, types, regions, versions, haPrice, regionLabel, poolTitles, nodesTotal, poolsMonthly, totalMonthly,
      aclCounts, summaryReady, accountEmail, accountChar, accountColor, selectedType, typePrice, memGB, diskGB, stepClass, stepHint, canWrite, regionName, poolSpec, labelText, taintText, poolMonthly,
      pickAccount, loadOptions, next, prev, jump, close: () => emit('close'), addRule, removeRule, toggleAcl, openAddPool, openEditPool, closeEditor, savePool, quickStep, removePool, submit };
  },
  template: `
<div class="lke-app lk-page-root lk-create-root">
  <main class="lke-main">
    <header class="create-head">
      <div class="create-title">
        <div class="eyebrow"><i></i>LINODE <span class="slash">/</span> 计算 <span class="slash">/</span> <span class="cn">KUBERNETES</span> <span class="slash">/</span> CREATE CLUSTER</div>
        <h1>创建 Kubernetes 集群</h1>
        <p>选择基础信息；之后配置控制平面访问边界、节点池，并提交给 Linode 异步创建。</p>
      </div>
      <span class="sp"></span>
      <div class="head-actions"><span class="pill blue">LKE Standard</span><span class="pill gray">异步创建 · 约 2–5 分钟</span></div>
    </header>

    <div class="create-layout">
      <section class="create-left">
        <div class="steps">
          <button type="button" :class="stepClass(1)" @click="jump(1)"><span class="n">01</span><span class="tx"><small>BASICS &amp; VERSION</small><b>基础与版本</b></span><span class="st" v-if="step === 1">●</span><span class="st" v-else><Icon name="check" size="xs" /></span></button>
          <button type="button" :class="stepClass(2)" @click="jump(2)"><span class="n">02</span><span class="tx"><small>CONTROL PLANE</small><b>控制平面与访问</b></span><span class="st" v-if="step === 2">●</span><span class="st" v-else-if="step > 2"><Icon name="check" size="xs" /></span></button>
          <button type="button" :class="stepClass(3)" @click="jump(3)"><span class="n">03</span><span class="tx"><small>NODE POOLS</small><b>节点池</b></span><span class="st" v-if="step === 3">●</span></button>
        </div>

        <div v-if="loading" class="card flow-card"><div class="lk-loading"><span class="lk-spin"></span>正在读取账号的 Kubernetes 版本、地域与规格目录…</div></div>
        <div v-else-if="loadError" class="card flow-card"><div class="callout warn"><Icon name="alert" /><span><b>无法读取创建选项：</b>{{ loadError }}</span></div><button type="button" class="btn" style="margin-top:12px" @click="loadOptions">重试</button></div>

        <template v-else-if="opts">
          <div v-if="step === 1" class="card flow-card">
            <div class="sec-title"><span class="idx">01</span><div><h2>基础信息与版本</h2><p>名称、归属账号、地域与 Kubernetes 版本；选项来自当前账号的 Linode API。</p></div><span class="sp"></span><span class="pill" :class="opts.canWrite ? 'ok' : 'warn'">{{ opts.canWrite ? '可创建 · lke:read_write' : '只读 Token 不可创建' }}</span></div>
            <div class="form-stack">
              <div class="form-row"><div class="form-label"><b>集群名称</b><small>显示名称，可稍后修改</small></div><div><div class="input focus"><input v-model="form.label" maxlength="32" placeholder="例如 checkout-prod" autocomplete="off" aria-label="集群名称" /><span class="counter">{{ [...form.label].length }} / 32</span></div><div class="form-hint">1–32 个字符；不能与当前账号下已有集群重名。</div></div></div>
              <div class="form-row"><div class="form-label"><b>归属账号</b><small>决定 Token、地域与配额</small></div><div class="choice-row"><button v-for="a in accounts" :key="a.id" type="button" class="acct-pick" :class="{ on: acc === a.id, off: !canWrite(a.id, 'lke') }" :aria-disabled="!canWrite(a.id, 'lke') ? 'true' : undefined" :title="canWrite(a.id, 'lke') ? '' : '该账号的 Token 没有 Kubernetes 读写权限'" @click="pickAccount(a)"><span class="ad" :style="{ background: accountColor(a.id) }">{{ accountChar(a) }}</span><span><b>{{ a.name || a.email }}</b><small>{{ accountEmail(a) }}</small></span><span class="rad"></span></button><div v-if="!accounts.some(a => canWrite(a.id, 'lke'))" class="callout warn" style="margin-top:8px"><Icon name="alert" /><span>当前没有具备 <span class="mono">lke:read_write</span> 权限的账号；请到「凭据与账号」更新 Token 权限。</span></div></div></div>
              <div class="form-row"><div class="form-label"><b>地域</b><small>集群运行位置，创建后不可更改</small></div><div><div class="region-row"><button v-for="r in regions" :key="r.id" type="button" class="region-pick" :class="{ on: form.region === r.id }" @click="form.region = r.id"><b>{{ regionLabel(r.id) }}</b><small>{{ r.id }}</small></button></div><div class="form-hint">仅显示当前账号可用且支持 Kubernetes 的地域。</div></div></div>
              <div class="form-row"><div class="form-label"><b>Kubernetes 版本</b><small>可用版本由 API 提供</small></div><div><div class="ver-row"><button v-for="(v, i) in versions" :key="v" type="button" class="ver-pick" :class="{ on: form.version === v }" @click="form.version = v"><span v-if="i === 0" class="tagtop">最新稳定</span><b>v{{ v }}</b><small>{{ i === 0 ? '创建时部署最新补丁' : '上一个可用次版本' }}</small></button></div><div class="form-hint">只能升级到下一个次版本，不支持降级；实际升级目标以创建后 API 返回为准。</div></div></div>
              <div class="form-row"><div class="form-label"><b>标签</b><small>可选，用于组织与搜索</small></div><div><div class="input"><input v-model="form.tags" placeholder="env:prod, team:checkout" autocomplete="off" aria-label="集群标签" /></div><div class="form-hint">多个标签用逗号或空格分隔；仅允许字母、数字、点、短横线、下划线与冒号，每个最多 50 字符。</div></div></div>
            </div>
            <div class="api-box"><div class="api-notes"><div class="after-k">创建完成后 <span>READY TO CONNECT</span></div><div class="after-item"><span class="ai"><Icon name="terminal" /></span><div><b>集群详情与 kubeconfig</b><small>需要 <span class="mono">lke:read_write</span>；kubeconfig 包含集群管理员凭据，请妥善保存。</small></div></div><div class="after-item"><span class="ai"><Icon name="grid" /></span><div><b>LKE Explorer 资源管理</b><small>集群 API Server 就绪后，通过服务端 BFF 管理 Kubernetes 资源。</small></div></div></div><div class="codebox"><div class="codehead"><span class="dot"></span>POST /v4/lke/clusters<span class="r">REQUEST PREVIEW</span></div><pre>{
  <span class="k">"label"</span>: <span class="s">"{{ form.label || 'cluster-name' }}"</span>,
  <span class="k">"region"</span>: <span class="s">"{{ form.region || 'region-id' }}"</span>,
  <span class="k">"k8s_version"</span>: <span class="s">"{{ form.version || '1.xx' }}"</span>,
  <span class="k">"tags"</span>: [<span class="s">"env:prod"</span>, <span class="s">"team:checkout"</span>]
}</pre></div></div>
          </div>

          <div v-else-if="step === 2" class="card flow-card">
            <div class="sec-title"><span class="idx">02</span><div><h2>控制平面与访问</h2><p>选择高可用控制平面，并限制哪些来源可以访问 Kubernetes API；两项默认关闭。</p></div></div>
            <div class="cp-wrap">
              <div class="cp-card">
                <div class="cp-row"><span class="cp-ico"><Icon name="shield" /></span><div class="cp-copy"><b>高可用控制平面</b><small>3 个控制平面副本 · 自动故障转移 · 跨故障域部署</small></div><div class="cp-price"><b>+\${{ haPrice }}</b><small>/ 月 · {{ regionLabel(form.region) }}估算</small></div><span class="toggle" :class="{ on: ha }" role="switch" :aria-checked="ha" tabindex="0" @click="ha = !ha" @keydown.enter.prevent="ha = !ha"></span></div>
                <div class="cp-tags"><span class="pill blue">推荐用于生产</span><span class="pill gray">写入后不可关闭</span><span class="pill gray">价格来自 LKE types</span></div>
                <div class="cp-note"><Icon name="alert" /><span>开启后无法关闭。若之后为已有集群开启，Linode 会逐台替换全部节点并清空节点本地存储（例如 hostPath、local PV）。</span></div>
              </div>
              <div class="acl-panel">
                <div class="acl-head"><span class="cp-ico acl"><Icon name="lock" /></span><div class="cp-copy"><b>控制平面访问控制（ACL）</b><small>只允许清单中的 IPv4 / IPv6 来源访问控制平面 API；开启后默认 DENY。</small></div><span class="toggle" :class="{ on: aclEnabled }" role="switch" :aria-checked="aclEnabled" tabindex="0" @click="toggleAcl" @keydown.enter.prevent="toggleAcl"></span></div>
                <div v-if="aclEnabled" class="acl-body">
                  <div class="acl-caption">允许的地址或 CIDR <small>{{ rules.length }} 条规则 · 开启后默认 DENY</small></div>
                  <div v-if="rules.length" class="rule-list"><div v-for="(r, i) in rules" :key="r.cidr" class="rule"><span class="rule-kind">{{ r.family }}</span><span class="rule-cidr">{{ r.cidr }}</span><button type="button" class="x" @click="removeRule(i)" :aria-label="'移除 ' + r.cidr"><Icon name="x" size="xs" /></button></div></div>
                  <div v-else class="lk-warnline">尚未添加任何规则；必须至少添加一条才能继续。</div>
                  <div class="rule-add"><div class="input"><Icon name="plus" size="s" style="margin-right:6px;color:#7a9686" /><input v-model="aclInput" placeholder="添加 IPv4 / IPv6 地址或 CIDR，例如 192.0.2.10/32…" autocomplete="off" aria-label="ACL 规则输入" @keydown.enter.prevent="addRule" /></div><button type="button" class="btn" @click="addRule">添加规则</button></div>
                  <div v-if="ruleError" class="lk-error">{{ ruleError }}</div>
                  <div class="callout warn" style="margin-top:8px"><Icon name="alert" /><span><b>启用 ACL 是不可撤销的操作。</b> 之后只能调整开关状态和允许列表；首次生效可能因 DNS 传播需要数小时。开启但列表为空时，所有公网访问都会被拒绝。请确认已包含当前出口 IP 与自动化来源。</span></div>
                </div>
              </div>
            </div>
            <div class="api-box"><div class="api-notes"><div class="after-k">这部分会写入哪里 <span>API BOUNDARY</span></div><div class="after-item"><span class="ai"><Icon name="key" /></span><div><b>随创建请求一起提交</b><small>放在 <span class="mono">POST /lke/clusters</span> 的 <span class="mono">control_plane</span> 字段。</small></div></div><div class="after-item"><span class="ai"><Icon name="shield" /></span><div><b>需要 lke:read_write</b><small>只读 Token 可以查看，但不能创建或修改控制平面。</small></div></div></div><div class="codebox"><div class="codehead"><span class="dot"></span>control_plane<span class="r">POST /v4/lke/clusters</span></div><pre><span class="p">"control_plane":</span> {
  <span class="k">"high_availability"</span>: <span class="n">{{ ha }}</span>,
  <span class="k">"acl"</span>: { <span class="k">"enabled"</span>: <span class="n">{{ aclEnabled && rules.length > 0 }}</span>, <span class="k">"addresses"</span>: { <span class="k">"ipv4"</span>: [{{ aclCounts.v4 }}], <span class="k">"ipv6"</span>: [{{ aclCounts.v6 }}] } }
}</pre></div></div>
          </div>

          <div v-else class="card flow-card">
            <div class="sec-title"><span class="idx">03</span><div><h2>节点池</h2><p>至少添加 1 个节点池。每池节点规格相同；可分别配置数量、自动伸缩、标签与污点。</p></div><span class="sp"></span><button type="button" class="btn addpool" :disabled="pools.length >= 10" @click="openAddPool"><Icon name="plus" size="xs" />添加节点池</button></div>
            <div class="pool-builder">
              <article v-for="(p, i) in pools" :key="p._key" class="pool-card" :class="{ selected: i === 0 }">
                <div class="pool-head"><span class="pool-id">{{ String(i + 1).padStart(2, '0') }}</span><div class="pool-title"><b>{{ poolTitles[i] }}</b><small>{{ p.labels?.workload ? '工作负载节点池' : '节点池' }} · 节点标签用于调度</small></div><span class="pill" :class="p.autoscaler?.enabled ? 'blue' : 'gray'">{{ p.autoscaler?.enabled ? '自动伸缩 ' + p.autoscaler.min + '–' + p.autoscaler.max : '自动伸缩关闭' }}</span><span class="rt"><button type="button" class="pool-tool" title="编辑节点池" @click="openEditPool(i)"><Icon name="edit" /></button><button type="button" class="pool-tool" title="移除节点池" @click="removePool(i)"><Icon name="trash" /></button></span></div>
                <div class="pool-body"><div class="plan-box"><span class="plan-ico"><Icon name="server" /></span><div><b>{{ selectedType(p)?.label || p.type }}</b><small>{{ poolSpec(p) }}</small></div><div class="plan-price"><b>\${{ typePrice(selectedType(p)) }}</b><small>/ 节点 / 月</small></div></div><div class="count-box"><span class="mini-label">节点数</span><div class="stepper"><button type="button" @click="quickStep(i, -1)">−</button><b>{{ p.count }}</b><button type="button" @click="quickStep(i, 1)">+</button></div></div></div>
                <div class="pool-foot"><span class="lbl">节点标签</span><span v-for="l in labelText(p)" :key="l" class="kv">{{ l }}</span><span v-if="!labelText(p).length" class="kv muted">未设置</span>
                  <template v-if="p.taints?.length"><span class="lbl" style="margin-left:5px">污点</span><span v-for="t in p.taints" :key="taintText(t)" class="kv taint">{{ taintText(t) }}</span></template>
                  <span class="sp"></span><button type="button" class="link" @click="openEditPool(i)">编辑标签与污点<Icon name="arrowr" size="xs" /></button></div>
              </article>
              <div v-if="!pools.length" class="pool-empty"><Icon name="k8s" size="l" /><b>还没有节点池</b><span>至少添加 1 个节点池，集群才具备可调度的工作节点。</span></div>
              <button type="button" class="pool-add" @click="openAddPool"><Icon name="plus" />{{ pools.length ? '添加另一个节点池（选择规格、数量与伸缩策略）' : '添加第一个节点池' }}</button>
              <div class="pool-note"><Icon name="alert" /><span>数量变更会创建或删除实际 Linode，删除的节点会清空本地存储（hostPath / local PV）。标签与污点是整组覆盖，更新后对现有节点生效，不需要回收。</span></div>
            </div>
            <div class="api-box"><div class="api-notes"><div class="after-k">提交前检查 <span>READY TO CREATE</span></div><div class="after-item"><span class="ai"><Icon name="check" /></span><div><b>{{ pools.length ? '已选择 ' + pools.length + ' 个节点池 · ' + nodesTotal + ' 个节点' : '尚未选择节点池' }}</b><small>节点池的 type、count、autoscaler、labels 与 taints 配置通过创建请求一次提交。</small></div></div><div class="after-item"><span class="ai"><Icon name="clock" /></span><div><b>异步创建 · 约 2–5 分钟</b><small>先就绪控制平面与 API endpoints，再等待所有节点 Ready；期间可以离开页面。</small></div></div></div><div class="codebox"><div class="codehead"><span class="dot"></span>node_pools[]<span class="r">REQUEST PREVIEW</span></div><pre>[
  { <span class="k">"type"</span>: <span class="s">"{{ pools[0]?.type || 'g6-standard-4' }}"</span>, <span class="k">"count"</span>: <span class="n">{{ pools[0]?.count || 1 }}</span>,
    <span class="k">"autoscaler"</span>: { <span class="k">"enabled"</span>: <span class="n">{{ !!pools[0]?.autoscaler?.enabled }}</span>, <span class="k">"min"</span>: <span class="n">{{ pools[0]?.autoscaler?.min || 1 }}</span>, <span class="k">"max"</span>: <span class="n">{{ pools[0]?.autoscaler?.max || 1 }}</span> },
    <span class="k">"labels"</span>: { <span class="k">"workload"</span>: <span class="s">"general"</span> } }
]</pre></div></div>
          </div>

          <div v-if="stepErr || submitError" class="lk-error">{{ stepErr || submitError }}</div>
          <div class="flow-actions"><span class="hint">步骤 {{ step }} / 3 · {{ stepHint }}</span><span class="sp"></span><button type="button" class="btn" :disabled="submitting" @click="close">取消</button><button v-if="step > 1" type="button" class="btn" :disabled="submitting" @click="prev"><Icon name="back" size="s" />上一步</button><button v-if="step < 3" type="button" class="btn primary" @click="next">下一步：{{ step === 1 ? '控制平面与访问' : '节点池' }}<Icon name="arrowr" size="s" /></button><button v-else type="button" class="btn primary" :disabled="submitting || !pools.length" @click="submit"><span v-if="submitting" class="lk-spin"></span><Icon v-else name="k8s" size="s" />{{ submitting ? '提交中…' : '创建集群' }}</button></div>
        </template>
      </section>

      <aside class="card summary">
        <div class="sum-eyebrow"><i></i>本次创建 <span>/</span> NEW CLUSTER</div>
        <div class="sum-head"><span class="sum-mark"><Icon name="k8s" /></span><div class="sum-name"><b>{{ form.label.trim() || '未命名集群' }}</b><small>{{ account?.name || '未选择账号' }}{{ form.region ? ' · ' + regionLabel(form.region) + ' ' + form.region : '' }}</small></div><span class="pill gray">配置中</span></div>
        <div class="sum-divider"></div>
        <div class="sum-grid"><div class="sum-cell"><small><Icon name="layers" size="xs" />Kubernetes 版本</small><b>{{ form.version ? 'v' + form.version : '未选择' }} <span class="mono" v-if="form.version">· LKE</span></b></div><div class="sum-cell"><small><Icon name="globe" size="xs" />地域</small><b>{{ regionLabel(form.region) || '未选择' }} <span class="mono">{{ form.region }}</span></b></div><div class="sum-cell"><small><Icon name="server" size="xs" />归属账号</small><b>{{ account?.name || '—' }}</b></div><div class="sum-cell"><small><Icon name="shield" size="xs" />控制平面</small><b>{{ step > 1 ? (ha ? '高可用 · 3 副本' : '标准 · 单副本') : '下一步选择' }}</b></div></div>
        <div class="sum-section"><div class="sum-label">控制平面与访问</div><template v-if="opts"><div class="sum-line"><Icon name="shield" size="xs" /><div><b>{{ ha ? '高可用控制平面' : '标准控制平面' }}</b><small>{{ ha ? '自动故障转移 · 开启后不可关闭' : '单个控制平面副本' }}</small></div><span class="rt">{{ ha ? '+$' + haPrice + '/月' : '标准' }}</span></div><div class="sum-line"><Icon name="lock" size="xs" /><div><b>ACL 允许列表</b><small>{{ aclEnabled ? (rules.length ? aclCounts.v4 + ' 个 IPv4 规则 · ' + aclCounts.v6 + ' 个 IPv6 规则 · 默认 DENY' : '已开启但尚无规则，无法继续') : '未启用 · 公网可访问 API Server' }}</small></div><span class="rt">{{ aclEnabled ? '已开启' : '关闭' }}</span></div></template><div v-else class="sum-empty">加载账号选项后显示</div></div>
        <div class="sum-section"><div class="sum-label">节点池</div><template v-if="pools.length"><div v-for="(p, i) in pools" :key="p._key" class="sum-line"><Icon name="server" size="xs" /><div><b>{{ poolTitles[i] }} · {{ p.count }} 台</b><small>{{ selectedType(p)?.label || p.type }} · {{ p.autoscaler?.enabled ? '自动伸缩 ' + p.autoscaler.min + '–' + p.autoscaler.max : '固定数量' }}</small></div><span class="rt">\${{ poolMonthly(p).toLocaleString() }}/月</span></div></template><div v-else class="sum-empty">尚未添加 · 至少需要 1 个节点池</div></div>
        <div class="sum-cost"><div class="sum-cost-top"><small>估算费用</small><b>\${{ totalMonthly.toLocaleString() }}</b><span>/ 月</span></div><p>{{ pools.length ? nodesTotal + ' 台节点' + (ha ? ' + 高可用控制平面' : '') + '；按当前账号可见目录价估算，不代表最终账单，未含税费与其他资源。' : '添加节点池后生成月费用估算；控制平面与节点按当前账号可见目录价格计算。' }}</p><div class="sum-checks"><span class="check" :class="{ wait: !form.label.trim() }"><Icon name="check" size="xs" />名称已填写</span><span class="check" :class="{ wait: !form.region || !form.version }"><Icon name="check" size="xs" />版本与地域</span><span class="check" :class="{ wait: step < 2 }"><Icon name="check" size="xs" />控制平面</span><span class="check" :class="{ wait: !pools.length }"><Icon name="check" size="xs" />节点池</span></div><button v-if="step < 3" type="button" class="btn primary sum-primary" @click="next">下一步：{{ step === 1 ? '控制平面与访问' : '节点池' }}<Icon name="arrowr" size="s" /></button><button v-else type="button" class="btn primary sum-primary" :disabled="submitting || !pools.length" @click="submit"><span v-if="submitting" class="lk-spin"></span><Icon v-else name="check" size="s" />{{ submitting ? '提交中…' : '创建集群' }}</button><div class="sum-note"><Icon name="info" size="xs" />提交后由 Linode 异步创建。创建开始后可返回列表；控制平面与节点就绪通常需要 2–5 分钟。</div></div>
      </aside>
    </div>
  </main>
  <LkePoolEditor :show="editor.show" :mode="editor.mode" :pool="editorPool" :region="form.region" :types="types" :saving="editor.saving" :error="editor.error" @close="closeEditor" @save="savePool" />
</div>`,
};
