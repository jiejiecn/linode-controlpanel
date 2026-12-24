import { ref, reactive, computed, watch, onMounted, onUnmounted } from 'vue';
import {
  api, store, fmtDate, rowKey, hl, esc, pollUntil, popconfirm, toast, ops, elapsed, copyText,
  useResourceList, removeItem, regionName, accountColor, canWrite, isPrivateIp, loadResource,
} from '../common.js';
import { Icon, Pill, Kpi, GRADS, GroupList, Modal, DangerDialog, Stepper } from '../ui.js';

export const POOL_COLORS = ['#263d32', '#6c95af', '#5d8ca8', '#d9884f', '#1c946b', '#c48d74', '#5a7f93', '#3e9382'];
const CLASS = { standard: '共享', nanode: '共享', dedicated: '专用 CPU', highmem: '高内存', premium: '高级', gpu: 'GPU' };
export const gb = mb => { const g = (mb || 0) / 1024; return Number.isInteger(g) ? g : +g.toFixed(1); };
export const poolName = p => p.tags?.[0] || p.typeLabel || p.type;
const RO_TIP = '该账号的 Token 只有 Kubernetes 只读权限';
const KCFG_TIP = '下载 kubeconfig 需要 Kubernetes 读写权限';

// donut: segments per pool for one metric
function donutSegs(pools, key) {
  const total = pools.reduce((s, p) => s + p[key], 0) || 1, r = 36, C = 2 * Math.PI * r;
  let off = 0;
  return pools.map((p, i) => { const len = p[key] / total * C; const s = { color: POOL_COLORS[i % POOL_COLORS.length], dash: `${Math.max(0, len - 1.5)} ${C}`, off: -off }; off += len; return s; });
}

export default {
  props: ['active'],
  components: { Icon, Pill, Kpi, GroupList, Modal, DangerDialog, Stepper },
  template: `
<template v-if="!store.details.lke">
  <div class="kpis">
    <Kpi icon="k8s" label="集群" :value="items.length" :small="upgradable ? upgradable + ' 个可升级' : ''" small-tone="o" :grad="GRADS.blue"
      :parts="[{ label: '就绪', value: items.filter(c => c.status === 'ready').length, color: '#1c946b' }, { label: '未就绪', value: items.filter(c => c.status !== 'ready').length, color: '#d9884f' }]" />
    <Kpi icon="server" label="节点" :value="tot.nodes" :small="tot.nodes ? tot.ready + ' 就绪' + (tot.nodes - tot.ready ? ' · ' + (tot.nodes - tot.ready) + ' 启动中' : '') : ''" :small-tone="tot.nodes - tot.ready ? 'o' : ''" :grad="GRADS.green" :parts="byCluster('nodes')" />
    <Kpi icon="cpu" label="总 vCPU" :value="tot.vcpu + ' 核'" :grad="GRADS.violet" :parts="byCluster('vcpu')" />
    <Kpi icon="memory" label="总内存" :value="gb(tot.memory) + ' GB'" :grad="GRADS.amber" :parts="byCluster('memory', v => gb(v) + ' GB')" />
  </div>

  <GroupList :list="list" :modes="modes" unit="个" resource="lke">
    <template #group-sub="{ group }"><span v-if="list.groupMode.value === 'account'" class="e">{{ accountEmail(group.key) }}</span></template>
    <template #default="{ group }">
      <table v-if="group.items.length"><thead><tr><th>集群</th><th>状态</th><th>版本</th><th>{{ list.groupMode.value === 'region' ? '账号' : '地域' }}</th><th>节点池</th><th>节点</th><th>vCPU</th><th>内存</th><th>控制平面</th><th></th></tr></thead>
      <tbody><tr v-for="c in group.items" :key="rowKey(c)" class="click" :class="{ busy: !!ops[rowKey(c)] }" @click="open(c)">
        <td><div style="display:flex;align-items:center;gap:10px"><span class="ico kico" v-html="icons.k8s"></span><div><b v-html="hl(c.label, list.keyword.value)"></b><div class="mono mute" style="font-size:12.1px">#{{ c.id }}</div></div></div></td>
        <td><Pill :tone="c.status === 'ready' ? 'ok' : 'warn'" :spin="c.status !== 'ready'">{{ c.status === 'ready' ? '就绪' : '未就绪' }}</Pill></td>
        <td><span class="chip b">v{{ c.k8s_version }}</span> <span v-if="c.upgradeTo" class="ver" :title="'LKE 每次只能升级一个小版本'"><Icon name="up" size="xs" />可升级 {{ c.upgradeTo }}</span></td>
        <td :class="{ dim: list.groupMode.value === 'region' }">{{ list.groupMode.value === 'region' ? c.accountName : regionName(c.region) }}</td>
        <td><div v-if="c.pools" style="display:flex;align-items:center;gap:8px"><div class="poolbar"><i v-for="(p, i) in c.pools" :key="p.id" :title="poolName(p) + ' · ' + p.count + ' 台'" :style="{ width: (c.nodes ? p.count / c.nodes * 100 : 0) + '%', background: POOL_COLORS[i % POOL_COLORS.length] }"></i></div><span class="dim" style="font-size:13.2px">{{ c.pools.length }} 个池</span></div><span v-else class="mute">-</span></td>
        <td><template v-if="c.pools"><span class="mono" style="color:var(--text);font-weight:600">{{ c.ready }}/{{ c.nodes }}</span> <span v-if="c.ready < c.nodes" class="chip o">{{ c.nodes - c.ready }} 启动中</span></template><span v-else class="mute">-</span></td>
        <td class="mono" style="font-weight:600;color:var(--text)">{{ c.pools ? c.vcpu + ' 核' : '-' }}</td>
        <td class="mono" style="font-weight:600;color:var(--text)">{{ c.pools ? gb(c.memory) + ' GB' : '-' }}</td>
        <td><span class="chip" :class="{ g: c.ha }">{{ c.ha ? '高可用' : '标准' }}</span></td>
        <td @click.stop><div class="ops">
          <button :disabled="!canWrite(c.accountId, 'lke')" :title="canWrite(c.accountId, 'lke') ? '下载 kubeconfig' : KCFG_TIP" @click="kubeconfig(c)"><Icon name="download" /></button>
          <button title="打开 Kubernetes Dashboard" @click="dashboard(c)"><Icon name="terminal" /></button>
          <button class="r" :disabled="!canWrite(c.accountId, 'lke') || !!ops[rowKey(c)]" :title="canWrite(c.accountId, 'lke') ? '删除集群' : RO_TIP" @click="askDelete(c)"><Icon name="trash" /></button>
        </div></td></tr></tbody></table>
      <table v-else><tbody><tr><td class="empty">{{ group.error ? '该账号的集群暂时无法显示' : '没有 Kubernetes 集群' }}</td></tr></tbody></table>
    </template>
  </GroupList>
</template>

<!-- ===== cluster detail: topology view ===== -->
<template v-else>
  <div v-if="!d && detailLoading" class="grp" style="padding:16px"><div v-for="i in 5" :key="i" class="skel" style="margin:14px 0" :style="{ width: (95 - i * 12) + '%' }"></div></div>
  <div v-else-if="!d" class="grp empty-state" style="padding:50px 20px"><div class="ei" style="width:52px;height:52px"><Icon name="alert" size="l" /></div><h3>集群加载失败</h3><div>{{ detailError }}</div>
    <div style="margin-top:14px"><button class="btn" @click="store.details.lke = null">返回列表</button></div></div>
  <template v-else>
    <div class="panel khead">
      <span class="ico hi" v-html="icons.k8s"></span>
      <div style="min-width:0"><div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><b style="font-size:20.9px">{{ d.label }}</b>
        <Pill :tone="allReady ? 'ok' : 'warn'" :spin="!allReady">{{ allReady ? '就绪' : (d.nodes - d.ready) + ' 个节点启动中' }}</Pill>
        <span class="chip b">v{{ d.k8s_version }}</span><span v-if="d.upgradeTo" class="ver"><Icon name="up" size="xs" />可升级 {{ d.upgradeTo }}</span>
        <span class="chip" :class="{ g: d.ha }">{{ d.ha ? '控制平面高可用' : '标准控制平面' }}</span>
        <span v-if="ops[selKey]" class="chip o"><span class="spin-ring" style="width:9px;height:9px"></span>调整中 {{ elapsed(ops[selKey].start) }}</span></div>
        <div class="dim" style="font-size:13.8px;margin-top:2px">{{ d.accountName }} · {{ regionName(d.region) }} · #{{ d.id }} · 创建于 {{ fmtDate(d.created).split(' ')[0] }}</div></div>
      <span class="sp"></span>
      <button class="btn" @click="dashboard(d)"><Icon name="terminal" size="s" />Dashboard</button>
      <button class="btn p" :disabled="!writable" :title="writable ? '' : KCFG_TIP" @click="kubeconfig(d)"><Icon name="download" size="s" />下载 kubeconfig</button>
      <button class="btn icon r" style="width:36px" :disabled="!writable || !!ops[selKey]" :title="writable ? '删除集群' : RO_TIP" @click="askDelete(d)"><Icon name="trash" size="s" /></button>
    </div>
    <div v-if="!writable" class="alert o"><Icon name="lock" size="s" /><span>{{ RO_TIP }}：可以查看，但不能调整节点池、回收节点、下载 kubeconfig 或删除集群。</span></div>

    <div class="kgrid">
      <div class="panel">
        <div class="ph"><Icon name="lb" size="s" />集群拓扑<span class="sub">控制平面 → 节点池 → 节点</span><span class="sp"></span>
          <span v-if="detailLoading" class="spin-ring" style="color:var(--b1)"></span>
          <span class="dim" style="font-size:13.2px;font-weight:400">{{ d.pools.length }} 个节点池 · {{ d.nodes }} 台 · {{ d.vcpu }} 核 · {{ gb(d.memory) }} GB</span></div>
        <div class="topo">
          <div class="cp"><span class="ci"><Icon name="k8s" /></span>
            <div style="min-width:0"><b>控制平面</b><div class="mono" style="font-size:12.1px;color:var(--dim);overflow-wrap:anywhere">{{ d.endpoints[0] || '-' }}
              <span v-if="d.endpoints[0]" class="copy" @click="copyText(d.endpoints[0])"><Icon name="copy" size="xs" /></span></div></div>
            <div class="rep" :title="d.ha ? '高可用：3 个控制平面副本' : '标准：1 个控制平面副本'"><i v-for="n in (d.ha ? 3 : 1)" :key="n">{{ n }}</i></div>
          </div>
          <svg v-if="d.pools.length" class="wires" viewBox="0 0 100 52" preserveAspectRatio="none">
            <path v-for="(x, i) in wireXs" :key="i" :d="'M50,0 C50,26 ' + x + ',26 ' + x + ',52'" fill="none" :stroke="POOL_COLORS[i % POOL_COLORS.length]" stroke-width="2" stroke-dasharray="5 4" vector-effect="non-scaling-stroke" opacity=".75" />
          </svg>
          <div v-if="!d.pools.length" class="dim" style="text-align:center;padding:30px">这个集群没有节点池</div>
          <div class="tcols" :style="{ gridTemplateColumns: 'repeat(' + cols + ', minmax(0, 1fr))' }">
            <div v-for="(p, i) in d.pools" :key="p.id" class="tcol" :style="{ '--pc': POOL_COLORS[i % POOL_COLORS.length] }">
              <div class="th"><i class="sw"></i><b>{{ poolName(p) }}</b><span class="chip" :title="'每台 ' + p.vcpus + ' 核 / ' + gb(p.memory) + ' GB'">{{ p.typeLabel }}</span>
                <span v-if="p.autoscaler" class="chip b" title="自动伸缩范围">{{ p.autoscaler.min }}–{{ p.autoscaler.max }}</span><span class="sp"></span>
                <button class="btn sm icon" style="border:0;background:transparent" :disabled="!writable" :title="writable ? '回收整个节点池' : RO_TIP" @click="recyclePool(p, $event)"><Icon name="reboot" size="s" /></button></div>
              <div class="nodes">
                <div v-for="n in p.nodes" :key="n.id" class="tnode"><span class="ni"><Icon name="server" /></span>
                  <div class="nb"><b :title="n.label">{{ n.label }}</b><div class="mono" style="font-size:12.1px;color:var(--dim);white-space:pre-line;line-height:1.45">{{ nodeIp(n) }}</div></div>
                  <Pill :tone="n.status === 'ready' ? 'ok' : 'warn'" :spin="n.status !== 'ready'">{{ n.status === 'ready' ? 'Ready' : '启动中' }}</Pill>
                  <button class="btn sm icon rc-btn" style="border:0;background:transparent" :disabled="!writable" title="回收此节点" @click="recycleNode(p, n, $event)"><Icon name="reboot" size="xs" /></button>
                </div>
                <div v-if="p.autoscaler && p.autoscaler.max > p.count" class="tnode ghost">自动伸缩最多可扩至 {{ p.autoscaler.max }} 台</div>
              </div>
              <div class="tsum"><span><b>{{ p.count }}</b> 台</span>·<span><b>{{ p.vcpuTotal }}</b> 核</span>·<span><b>{{ gb(p.memoryTotal) }}</b> GB</span><span class="sp"></span>
                <a v-if="writable" @click="openResize(p)">调整数量</a><span v-else class="mute" :title="RO_TIP">调整数量</span></div>
            </div>
          </div>
        </div>
      </div>

      <div class="panel">
        <div class="ph"><Icon name="gauge" size="s" />资源分布<span class="sub">各节点池占比</span></div>
        <div class="pb" style="display:grid;gap:16px">
          <div v-for="m in metrics" :key="m.key" class="donut">
            <svg viewBox="0 0 92 92"><circle cx="46" cy="46" r="36" fill="none" stroke="#edf2ef" stroke-width="12" />
              <circle v-for="(s, i) in donutSegs(d.pools, m.key)" :key="i" cx="46" cy="46" r="36" fill="none" :stroke="s.color" stroke-width="12" :stroke-dasharray="s.dash" :stroke-dashoffset="s.off" transform="rotate(-90 46 46)" />
              <text x="46" y="45" text-anchor="middle" font-size="18.7" font-weight="700" fill="#11251b">{{ m.fmt(m.total) }}</text><text x="46" y="61" text-anchor="middle" font-size="11" fill="#6e877a">{{ m.unit }}</text></svg>
            <div style="min-width:0;flex:1"><div class="dl">{{ m.label }}</div>
              <div v-for="(p, i) in d.pools" :key="p.id" class="drow"><i :style="{ background: POOL_COLORS[i % POOL_COLORS.length] }"></i><span class="nm">{{ poolName(p) }}</span><span class="sp"></span>
                <b class="mono">{{ m.fmt(p[m.key]) }}</b><span class="mute" style="width:34px;text-align:right">{{ m.total ? Math.round(p[m.key] / m.total * 100) : 0 }}%</span></div></div>
          </div>
          <div class="kv" style="border-top:1px solid var(--bd);padding-top:12px">
            <span class="k">Kubernetes</span><span>v{{ d.k8s_version }}<span v-if="d.upgradeTo" class="dim">（可升级到 {{ d.upgradeTo }}）</span></span>
            <span class="k">地域</span><span>{{ regionName(d.region) }}</span>
            <span class="k">Tags</span><span><span v-for="t in d.tags" :key="t" class="chip b" style="margin-right:4px">{{ t }}</span><span v-if="!d.tags?.length" class="dim">-</span></span>
          </div>
        </div>
      </div>
    </div>
  </template>
</template>

<Modal :show="resize.show" title="调整节点池" icon="server" :width="560" :sub="resize.pool ? poolName(resize.pool) + ' · ' + resize.pool.typeLabel + ' · 每台 ' + resize.pool.vcpus + ' 核 / ' + gb(resize.pool.memory) + ' GB' : ''" @close="resize.show = false">
  <template v-if="resize.pool">
    <div class="field"><label>节点数量</label><div style="width:180px"><Stepper v-model="resize.count" :min="1" :max="100" /></div>
      <div v-if="resize.auto && (resize.count < resize.min || resize.count > resize.max)" class="hint err">开启自动伸缩时，节点数需在 {{ resize.min }}–{{ resize.max }} 之间</div></div>
    <div class="field"><label style="display:flex;align-items:center;gap:10px">自动伸缩<span class="switch" :class="{ on: resize.auto }" @click="resize.auto = !resize.auto"><i></i>{{ resize.auto ? '已开启' : '已关闭' }}</span></label>
      <div v-if="resize.auto" class="row2" style="max-width:380px"><div><div class="dim" style="font-size:13.2px;margin-bottom:4px">最少</div><Stepper v-model="resize.min" :min="1" :max="100" /></div>
        <div><div class="dim" style="font-size:13.2px;margin-bottom:4px">最多</div><Stepper v-model="resize.max" :min="resize.min" :max="100" /></div></div>
      <div class="hint">开启后，集群会根据负载在最少和最多之间自动增减节点</div></div>
    <div class="delta" style="margin-bottom:12px">
      <div><div class="l">节点</div><div class="v">{{ resize.count }} 台<small v-if="dCount" :class="dCount > 0 ? 'up' : 'dn'">{{ dCount > 0 ? '+' : '' }}{{ dCount }}</small></div></div>
      <div><div class="l">vCPU</div><div class="v">{{ resize.count * resize.pool.vcpus }} 核<small v-if="dCount" :class="dCount > 0 ? 'up' : 'dn'">{{ dCount > 0 ? '+' : '' }}{{ dCount * resize.pool.vcpus }}</small></div></div>
      <div><div class="l">内存</div><div class="v">{{ gb(resize.count * resize.pool.memory) }} GB<small v-if="dCount" :class="dCount > 0 ? 'up' : 'dn'">{{ dCount > 0 ? '+' : '' }}{{ gb(dCount * resize.pool.memory) }}</small></div></div>
      <div><div class="l">集群合计</div><div class="v" style="font-size:14.3px;padding-top:3px">{{ d ? (d.vcpu + dCount * resize.pool.vcpus) + ' 核 / ' + gb(d.memory + dCount * resize.pool.memory) + ' GB' : '' }}</div></div>
    </div>
    <div v-if="dCount < 0" class="note o" style="margin-bottom:10px"><Icon name="alert" size="s" /><span>减少节点时会删除 {{ -dCount }} 台节点，上面运行的 Pod 会被重新调度到其他节点。请确认剩余节点的资源足够。</span></div>
    <div v-else-if="dCount > 0" class="note b" style="margin-bottom:10px"><Icon name="info" size="s" /><span>新增的 {{ dCount }} 台节点通常需要几分钟才能变为 Ready，费用按新增节点规格计算。</span></div>
  </template>
  <template #footer><button class="btn" @click="resize.show = false">取消</button>
    <button class="btn p" :disabled="!resizeValid || resize.saving" @click="saveResize"><span v-if="resize.saving" class="spin-ring"></span><Icon v-else name="check" size="s" />保存</button></template>
</Modal>

<DangerDialog :show="del.show" :title="'删除集群 ' + (del.row?.label || '')" :subject="del.subject" :items="del.items" :confirm-name="del.row?.label" :busy="del.busy"
  @close="del.show = false" @confirm="doDelete" />`,
  setup(props) {
    const list = useResourceList({
      name: 'lke',
      search: c => [c.label, c.id, c.region, regionName(c.region), c.k8s_version, ...(c.tags || []), c.accountName, ...((c.pools || []).flatMap(p => [p.typeLabel, ...(p.tags || [])]))],
      groupCtx: { typeOf: c => c.k8s_version, typeLabel: v => 'Kubernetes v' + v },
      active: () => props.active,
    });
    const modes = [{ value: 'account', label: '按账号' }, { value: 'region', label: '按地域' }, { value: 'type', label: '按版本' }];
    const items = computed(() => store.res.lke.items);
    const withPools = computed(() => items.value.filter(c => c.pools));
    const tot = computed(() => ({
      nodes: withPools.value.reduce((s, c) => s + c.nodes, 0), ready: withPools.value.reduce((s, c) => s + c.ready, 0),
      vcpu: withPools.value.reduce((s, c) => s + c.vcpu, 0), memory: withPools.value.reduce((s, c) => s + c.memory, 0),
    }));
    const upgradable = computed(() => items.value.filter(c => c.upgradeTo).length);
    const byCluster = (key, fmt) => withPools.value.map((c, i) => ({ label: c.label, value: c[key], text: fmt ? fmt(c[key]) : undefined, color: POOL_COLORS[i % POOL_COLORS.length] }));
    const accountEmail = id => store.accounts.find(a => a.id === id)?.email || '';

    // ----- detail -----
    const fetched = ref(null), detailLoading = ref(false), detailError = ref('');
    const selKey = computed(() => store.details.lke ? `${store.details.lke.accountId}:${store.details.lke.id}` : null);
    const d = computed(() => fetched.value && rowKey(fetched.value) === selKey.value ? fetched.value : null);
    const writable = computed(() => d.value && canWrite(d.value.accountId, 'lke'));
    const allReady = computed(() => d.value && d.value.ready === d.value.nodes);
    const cols = computed(() => Math.max(1, Math.min(d.value?.pools.length || 1, 3)));
    const wireXs = computed(() => Array.from({ length: Math.min(d.value?.pools.length || 0, cols.value) }, (_, i) => ((i + 0.5) / cols.value * 100).toFixed(2)));
    const metrics = computed(() => !d.value ? [] : [
      { key: 'count', label: '节点', unit: '台', total: d.value.nodes, fmt: v => v },
      { key: 'vcpuTotal', label: 'vCPU', unit: '核', total: d.value.vcpu, fmt: v => v },
      { key: 'memoryTotal', label: '内存', unit: 'GB', total: d.value.memory, fmt: gb },
    ]);
    const nodeIp = n => { const pub = n.ipv4.find(ip => !isPrivateIp(ip)); const pri = n.ipv4.find(isPrivateIp); return [pub, pri].filter(Boolean).join('\n') || '-'; };

    async function loadDetail({ quiet = false } = {}) {
      const sel = store.details.lke;
      if (!sel) return;
      if (!quiet) detailLoading.value = true;
      try {
        const r = await api(`/accounts/${sel.accountId}/lke/${sel.id}`);
        if (store.details.lke === sel) { fetched.value = r; detailError.value = ''; }
      } catch (e) { if (!quiet) { detailError.value = e.message; toast.push({ type: 'error', title: '集群加载失败', desc: e.message }); } }
      finally { detailLoading.value = false; }
    }
    function open(c) { store.details.lke = { accountId: c.accountId, id: c.id, label: c.label }; document.querySelector('.main')?.scrollTo(0, 0); }
    watch(() => store.details.lke, v => { if (v) loadDetail(); }, { immediate: true });
    watch(() => store.detailReload, () => { if (store.details.lke) loadDetail(); });
    // keep refreshing while nodes are still coming up
    let timer;
    onMounted(() => { timer = setInterval(() => { if (store.details.lke && d.value && !allReady.value && !ops[selKey.value] && !document.hidden) loadDetail({ quiet: true }); }, 10_000); });
    onUnmounted(() => clearInterval(timer));

    // ----- kubeconfig / dashboard -----
    async function kubeconfig(c) {
      try {
        const r = await api(`/accounts/${c.accountId}/lke/${c.id}/kubeconfig`);
        const text = new TextDecoder().decode(Uint8Array.from(atob(r.kubeconfig), ch => ch.charCodeAt(0)));
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([text], { type: 'application/x-yaml' }));
        a.download = `${c.label}-kubeconfig.yaml`; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        toast.push({ type: 'success', title: 'kubeconfig 已下载', desc: `${c.label}-kubeconfig.yaml · 请妥善保管，它包含集群管理员凭据` });
      } catch (e) { toast.push({ type: 'error', title: '下载失败', desc: e.message }); }
    }
    async function dashboard(c) {
      const w = window.open('about:blank', '_blank'); // open synchronously so the popup isn't blocked
      try {
        const r = await api(`/accounts/${c.accountId}/lke/${c.id}/dashboard`);
        if (w) w.location.href = r.url; else window.open(r.url, '_blank');
      } catch (e) { w?.close(); toast.push({ type: 'error', title: '无法打开 Dashboard', desc: e.message }); }
    }

    // ----- pool resize / recycle -----
    const resize = reactive({ show: false, pool: null, count: 1, auto: false, min: 1, max: 3, saving: false });
    const dCount = computed(() => resize.pool ? resize.count - resize.pool.count : 0);
    const resizeValid = computed(() => resize.pool && (!resize.auto || (resize.min <= resize.max && resize.count >= resize.min && resize.count <= resize.max))
      && (dCount.value !== 0 || resize.auto !== !!resize.pool.autoscaler || (resize.auto && (resize.min !== resize.pool.autoscaler?.min || resize.max !== resize.pool.autoscaler?.max))));
    function openResize(p) {
      Object.assign(resize, { show: true, pool: p, count: p.count, auto: !!p.autoscaler, min: p.autoscaler?.min ?? Math.max(1, p.count - 1), max: p.autoscaler?.max ?? p.count + 2, saving: false });
    }
    async function waitStable(label, verb, t) {
      const c = d.value, k = rowKey(c);
      ops[k] = ops[k] || { start: Date.now() };
      try {
        const ok = await pollUntil(() => api(`/accounts/${c.accountId}/lke/${c.id}`),
          r => r.ready === r.nodes && r.pools.every(p => p.nodes.length === p.count), r => { if (selKey.value === k) fetched.value = r; }, { timeout: 600_000 });
        if (ok) toast.update(t, { type: 'success', title: `${label} ${verb}完成`, desc: `用时 ${Math.round((Date.now() - ops[k].start) / 1000)} 秒，全部节点已 Ready` });
        else toast.update(t, { type: 'warn', title: `${label} 仍在${verb}中`, desc: '超过 10 分钟仍有节点未就绪，请稍后查看' });
      } finally { delete ops[k]; loadResource('lke', { quiet: true }); loadResource('instances', { quiet: true }); }
    }
    async function saveResize() {
      const c = d.value, p = resize.pool;
      resize.saving = true;
      try {
        const body = { count: resize.count };
        if (resize.auto !== !!p.autoscaler || resize.auto) body.autoscaler = resize.auto ? { enabled: true, min: resize.min, max: resize.max } : { enabled: false };
        await api(`/accounts/${c.accountId}/lke/${c.id}/pools/${p.id}`, { method: 'PUT', body });
        resize.show = false;
        const t = toast.push({ type: 'progress', title: `${poolName(p)} 正在调整`, desc: dCount.value ? `${p.count} → ${resize.count} 台，等待节点就绪` : '自动伸缩设置已更新' });
        await loadDetail({ quiet: true });
        await waitStable(poolName(p), '调整', t);
      } catch (e) { toast.push({ type: 'error', title: '调整失败', desc: e.message }); }
      finally { resize.saving = false; }
    }
    async function recyclePool(p, ev) {
      if (!await popconfirm(ev, { title: `回收节点池 ${poolName(p)}？`, desc: `${p.count} 台节点会逐台删除并替换为新节点，Pod 会被迁移，期间可能短暂影响服务。`, okText: '回收', danger: true })) return;
      const c = d.value;
      try {
        await api(`/accounts/${c.accountId}/lke/${c.id}/pools/${p.id}/recycle`, { method: 'POST' });
        const t = toast.push({ type: 'progress', title: `${poolName(p)} 正在回收`, desc: '节点会逐台替换' });
        await loadDetail({ quiet: true });
        await waitStable(poolName(p), '回收', t);
      } catch (e) { toast.push({ type: 'error', title: '回收失败', desc: e.message }); }
    }
    async function recycleNode(p, n, ev) {
      if (!await popconfirm(ev, { title: `回收节点 ${n.label}？`, desc: '该节点会被删除并替换为新节点，上面的 Pod 会被迁移到其他节点。', okText: '回收', danger: true })) return;
      const c = d.value;
      try {
        await api(`/accounts/${c.accountId}/lke/${c.id}/nodes/${encodeURIComponent(n.id)}/recycle`, { method: 'POST' });
        const t = toast.push({ type: 'progress', title: `${n.label} 正在回收`, desc: '等待新节点就绪' });
        await loadDetail({ quiet: true });
        await waitStable(n.label, '回收', t);
      } catch (e) { toast.push({ type: 'error', title: '回收失败', desc: e.message }); }
    }

    // ----- delete -----
    const del = reactive({ show: false, row: null, subject: null, items: [], busy: false });
    function askDelete(c) {
      const its = [];
      if (c.pools) its.push({ tone: 'r', icon: 'x', html: `删除 <b>${c.pools.length} 个</b>节点池中的全部 <b>${c.nodes} 台</b>节点（共 ${c.vcpu} 核 / ${gb(c.memory)} GB）` });
      its.push({ tone: 'r', icon: 'x', html: `删除控制平面${c.ha ? '（高可用，3 副本）' : ''}，现有 kubeconfig 全部失效，集群内所有工作负载会被销毁` });
      its.push({ tone: 'o', icon: 'alert', html: '通过 Kubernetes 创建的<b>负载均衡</b>（Service type=LoadBalancer）和<b>块存储</b>（PVC）可能不会随集群一起删除，删除后请到对应页面检查，避免继续计费' });
      Object.assign(del, { show: true, row: c, busy: false, items: its,
        subject: { icon: 'k8s', title: c.label, sub: `Kubernetes v${c.k8s_version} · ${regionName(c.region)} · ${c.accountName} · #${c.id}` } });
    }
    async function doDelete() {
      const c = del.row; del.busy = true;
      try {
        await api(`/accounts/${c.accountId}/lke/${c.id}`, { method: 'DELETE' });
        toast.push({ type: 'success', title: `集群 ${c.label} 已删除`, desc: '节点会在几分钟内陆续删除' });
        removeItem('lke', c.accountId, c.id);
        if (selKey.value === rowKey(c)) store.details.lke = null;
        del.show = false;
        setTimeout(() => loadResource('instances', { quiet: true }), 3000);
      } catch (e) { toast.push({ type: 'error', title: '删除失败', desc: e.message }); }
      finally { del.busy = false; }
    }

    const icons = { k8s: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M12 2.5l8.2 4v9L12 21.5l-8.2-6v-9z"/><circle cx="12" cy="12" r="2.6"/><path d="M12 5.5v3.9M12 14.6v3.9M6.4 8.6l3.4 2M14.2 13.4l3.4 2M17.6 8.6l-3.4 2M9.8 13.4l-3.4 2"/></svg>' };
    return { list, modes, store, items, tot, upgradable, byCluster, accountEmail, GRADS, POOL_COLORS, CLASS, RO_TIP, KCFG_TIP, icons, ops,
      d, selKey, detailLoading, detailError, writable, allReady, cols, wireXs, metrics, donutSegs, nodeIp, open,
      kubeconfig, dashboard, resize, dCount, resizeValid, openResize, saveResize, recyclePool, recycleNode,
      del, askDelete, doDelete, gb, poolName, hl, rowKey, elapsed, fmtDate, regionName, canWrite, copyText };
  },
};
