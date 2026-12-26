import { ref, reactive, computed, watch } from 'vue';
import {
  api, store, fmtDate, bps, gbFromMb, rowKey, hl, esc, popconfirm, toast, ops, copyText,
  useResourceList, patchItem, removeItem, regionName, canWrite, READONLY_TIP, bindDrawer, isPrivateIp, loadResource,
} from '../common.js';
import { Icon, Pill, Kpi, GRADS, Spark, GroupList, Drawer, Modal, DangerDialog, Combo, Stepper } from '../ui.js';
import LoadBalancerCreate from './loadbalancer-create.js';

const NB_TYPES = { common: '普通', premium: '高级' };
const ALGO = { roundrobin: '轮询', leastconn: '最少连接', source: '源地址哈希', ring_hash: '一致性哈希' };
const STICKY = { none: '无', table: '会话表', http_cookie: 'HTTP Cookie', source_ip: '源 IP' };
const CHECK = { none: '无', connection: 'TCP 连接', http: 'HTTP 状态', http_body: 'HTTP 内容' };
const NODE_ST = { UP: ['ok', 'UP'], DOWN: ['err', 'DOWN'] };
const nodeSt = s => NODE_ST[s] || ['off', '检测中'];
const health = nb => {
  if (!nb.ports) return null;
  const up = nb.ports.reduce((s, p) => s + p.up, 0), down = nb.ports.reduce((s, p) => s + p.down, 0);
  return { up, down, total: up + down };
};

export default {
  props: ['active'],
  components: { Icon, Pill, Kpi, Spark, GroupList, Drawer, Modal, DangerDialog, Combo, Stepper, LoadBalancerCreate },
  template: `
<div class="nb-createbar"><button class="btn p" @click="createOpen = true"><Icon name="plus" size="xs" />创建负载均衡</button></div>
<div class="kpis">
  <Kpi icon="lb" label="负载均衡" :value="items.length" :grad="GRADS.blue"
    :parts="[{ label: '普通', value: items.filter(n => (n.type || 'common') === 'common').length, color: '#263d32' }, { label: '高级', value: items.filter(n => n.type === 'premium').length, color: '#6c95af' }]" />
  <Kpi icon="check" label="后端节点健康" :value="totals.up + '/' + totals.total" :small="totals.down ? totals.down + ' 个异常' : (totals.total ? '全部正常' : '')" :small-tone="totals.down ? 'r' : ''" :grad="GRADS.green"
    :parts="[{ label: '正常', value: totals.up, color: '#1c946b' }, { label: '异常', value: totals.down, color: '#d5533a' }]" />
  <Kpi icon="activity" label="本月流量" :value="gbFromMb(totals.transfer)" :grad="GRADS.amber"
    :parts="[{ label: '入', value: totals.tin, text: gbFromMb(totals.tin), color: '#d9884f' }, { label: '出', value: totals.tout, text: gbFromMb(totals.tout), color: '#ff6434' }]" />
  <Kpi icon="layers" label="端口配置" :value="totals.ports" :small="totals.noNode ? totals.noNode + ' 个端口没有节点' : ''" small-tone="o" :grad="GRADS.violet" />
</div>

<GroupList :list="list" :modes="modes" unit="个" resource="nodebalancers">
  <template #group-sub="{ group }"><span v-if="list.groupMode.value === 'account'" class="e">{{ accountEmail(group.key) }}</span></template>
  <template #default="{ group }">
    <table v-if="group.items.length"><thead><tr><th>名称</th><th>类型</th><th>{{ list.groupMode.value === 'region' ? '账号' : '地域' }}</th><th>IPv4</th><th>端口</th><th>节点健康</th><th>本月流量</th><th>连接限速</th><th></th></tr></thead>
    <tbody><tr v-for="row in group.items" :key="rowKey(row)" class="click" :class="{ sel: selKey === rowKey(row) }" @click="openDetail(row)">
      <td class="nm" v-html="hl(row.label, list.keyword.value)"></td>
      <td><span class="chip" :class="{ v: row.type === 'premium' }">{{ NB_TYPES[row.type || 'common'] || row.type }}</span></td>
      <td :class="{ dim: list.groupMode.value === 'region' }">{{ list.groupMode.value === 'region' ? row.accountName : regionName(row.region) }}</td>
      <td class="mono" v-html="hl(row.ipv4, list.keyword.value)"></td>
      <td><span v-for="p in row.ports || []" :key="p.id" class="chip b" style="margin-right:4px">{{ p.port }}</span><span v-if="row.ports && !row.ports.length" class="dim">未配置</span></td>
      <td><template v-if="health(row)">
        <Pill v-if="health(row).total && !health(row).up" tone="err">全部异常</Pill>
        <span v-else-if="health(row).total" style="display:inline-flex;align-items:center;gap:8px"><span class="health"><i v-for="n in Math.min(health(row).total, 12)" :key="n" :class="{ d: n > health(row).up }"></i></span><span class="mono">{{ health(row).up }}/{{ health(row).total }}</span></span>
        <span v-else class="dim">无节点</span></template><span v-else class="dim">-</span></td>
      <td class="mono">{{ gbFromMb(row.transfer?.total || 0) }}</td>
      <td>{{ row.client_conn_throttle ? row.client_conn_throttle + '/秒' : '不限' }}</td>
      <td @click.stop><div class="ops">
        <button title="设置" @click="openDetail(row, 'settings')"><Icon name="settings" /></button>
        <button class="r" :disabled="!canWrite(row.accountId, 'nodebalancers')" :title="canWrite(row.accountId, 'nodebalancers') ? '删除' : READONLY_TIP" @click="askDelete(row)"><Icon name="trash" /></button>
      </div></td></tr></tbody></table>
    <table v-else><tbody><tr><td class="empty">{{ group.error ? '该账号的负载均衡暂时无法显示' : '没有负载均衡' }}</td></tr></tbody></table>
  </template>
</GroupList>

<Drawer :show="showDetail" @close="showDetail = false">
  <template v-if="d">
    <div class="dtop">
      <div class="tr"><Pill v-if="dHealth" :tone="dHealth.down ? (dHealth.up ? 'warn' : 'err') : 'ok'">{{ dHealth.total ? dHealth.up + '/' + dHealth.total + ' 节点正常' : '无节点' }}</Pill>
        <button class="x" @click="showDetail = false"><Icon name="x" size="s" /></button></div>
      <h2>{{ d.label }}</h2><div class="m">{{ d.accountName }} · {{ regionName(d.region) }} · {{ NB_TYPES[d.type || 'common'] }}</div>
      <div class="specs" style="grid-template-columns:1.5fr .7fr 1fr 1fr">
        <div><div class="l">公网 IPv4</div><div class="v">{{ d.ipv4 }}</div></div>
        <div><div class="l">端口</div><div class="v">{{ d.configs ? d.configs.length : (d.ports?.length ?? '-') }}</div></div>
        <div><div class="l">连接限速</div><div class="v">{{ d.client_conn_throttle ? d.client_conn_throttle + '/秒' : '不限' }}</div></div>
        <div><div class="l">本月流量</div><div class="v">{{ gbFromMb(d.transfer?.total || 0) }}</div></div>
      </div>
    </div>
    <div class="dtabs"><button v-for="t in DTABS" :key="t[0]" :class="{ on: dtab === t[0] }" @click="dtab = t[0]">{{ t[1] }}</button></div>
    <div class="scroll"><div class="dbody">
      <template v-if="dtab === 'ports'">
        <div class="kv" style="margin-bottom:12px"><span class="k">主机名</span><span class="mono">{{ d.hostname }} <span class="copy" @click="copyText(d.hostname)"><Icon name="copy" size="xs" /></span></span>
          <span class="k">IPv6</span><span class="mono">{{ d.ipv6 || '-' }}</span></div>
        <div v-if="detailLoading && !d.configs"><div v-for="i in 3" :key="i" class="skel" style="margin:14px 0"></div></div>
        <div v-else-if="d.configs && !d.configs.length" class="note b"><Icon name="info" size="s" />还没有端口配置。端口配置需要在 Linode Cloud Manager 中创建。</div>
        <div v-for="c in d.configs || []" :key="c.id" class="card">
          <div class="ch"><b style="font-size:var(--fs-body)">:{{ c.port }}</b><span class="chip b">{{ c.protocol.toUpperCase() }}</span>
            <span class="health" style="margin-left:6px"><i v-for="n in c.nodes" :key="n.id" :class="{ d: n.status === 'DOWN', n: !['UP', 'DOWN'].includes(n.status) }"></i></span>
            <span class="sp"></span><button class="btn sm ghost-b" :disabled="!writable" :title="writable ? '' : READONLY_TIP" @click="openAddNode(c)"><Icon name="plus" size="s" />添加节点</button></div>
          <div class="cm"><span>算法 <b>{{ ALGO[c.algorithm] || c.algorithm }}</b></span>·<span>会话保持 <b>{{ STICKY[c.stickiness] || c.stickiness }}</b></span>·<span>健康检查 <b>{{ CHECK[c.check] || c.check }}<template v-if="c.check_path"> · {{ c.check_path }}</template></b></span></div>
          <table v-if="c.nodes.length"><thead><tr><th>节点 / 地址</th><th>权重</th><th>模式</th><th>状态</th><th></th></tr></thead>
            <tbody><tr v-for="n in c.nodes" :key="n.id">
              <td><b style="font-weight:600">{{ n.label }}</b><div class="mono" style="font-size:var(--fs-label);color:var(--dim)">{{ n.address }}</div></td>
              <td><span class="mono">{{ n.weight }}</span><span class="wbar"><i :style="{ width: (n.weight / 255 * 100) + '%' }"></i></span></td>
              <td><span class="chip" :class="{ o: n.mode === 'drain', r: n.mode === 'reject', v: n.mode === 'backup' }">{{ n.mode }}</span></td>
              <td><Pill :tone="nodeSt(n.status)[0]">{{ nodeSt(n.status)[1] }}</Pill></td>
              <td><button class="btn sm icon" style="border:0" :disabled="!writable" title="移除节点" @click="removeNode(c, n, $event)"><Icon name="x" size="s" /></button></td></tr></tbody></table>
          <div v-else class="dim" style="padding:12px 14px;font-size:var(--fs-body)">这个端口还没有后端节点，流量无法转发。</div>
        </div>
        <div v-for="w in downNodes" :key="w" class="note o" style="margin-bottom:8px"><Icon name="alert" size="s" /><span v-html="w"></span></div>
      </template>

      <template v-else-if="dtab === 'monitor'">
        <div v-if="detailLoading && !d.configs"><div v-for="i in 3" :key="i" class="skel" style="margin:14px 0;height:60px"></div></div>
        <template v-else-if="d.stats">
          <Spark title="连接数" :points="d.stats.connections" color="#263d32" :fmt="v => v.toFixed(1)" />
          <Spark title="入流量" :points="d.stats.traffic?.in" color="#5d8ca8" :fmt="bps" />
          <Spark title="出流量" :points="d.stats.traffic?.out" color="#6c95af" :fmt="bps" />
        </template>
        <div v-else class="dim" style="font-size:var(--fs-body)">暂无统计数据（新建的负载均衡需要等待一段时间）</div>
      </template>

      <template v-else>
        <div v-if="!writable" class="note o" style="margin-bottom:14px"><Icon name="lock" size="s" />{{ READONLY_TIP }}，以下设置不能修改。</div>
        <div class="field"><label>名称</label><div class="input" :class="{ err: settings.label && !labelOk }"><input v-model="settings.label" :disabled="!writable" /></div>
          <div class="hint" :class="{ err: settings.label && !labelOk }">3–32 个字符，只能包含字母、数字、-、_、.</div></div>
        <div class="field"><label>连接限速 <span class="dim" style="font-weight:400">每个客户端 IP 每秒最多新建连接数，0 表示不限</span></label>
          <div style="width:180px"><Stepper v-model="settings.throttle" :min="0" :max="20" /></div></div>
        <button class="btn p" :disabled="!writable || !settingsDirty || !labelOk || settings.saving" @click="saveSettings"><span v-if="settings.saving" class="spin-ring"></span>保存设置</button>
        <div class="danger-zone"><div style="flex:1"><b>删除负载均衡</b><div class="dim" style="font-size:var(--fs-body)">公网 IP 会被释放，后端主机不受影响</div></div>
          <button class="btn r" :disabled="!writable" @click="askDelete(d)"><Icon name="trash" size="s" />删除</button></div>
      </template>
    </div></div>
  </template>
</Drawer>

<Modal :show="nodeDlg.show" title="添加后端节点" icon="plus" :width="560" :sub="d ? d.label + ' · ' + d.accountName + ' · ' + regionName(d.region) : ''" @close="nodeDlg.show = false">
  <div class="field"><label>端口配置 <em>*</em></label>
    <div class="segf"><button v-for="c in d?.configs || []" :key="c.id" :class="{ on: nodeDlg.config?.id === c.id }" @click="nodeDlg.config = c">:{{ c.port }} {{ c.protocol.toUpperCase() }} · {{ c.nodes.length }} 个节点</button></div></div>
  <div class="row2" style="grid-template-columns:1fr 130px">
    <div class="field"><label>后端地址（私网 IP）<em>*</em></label>
      <Combo v-model="nodeDlg.ip" :options="ipOptions" mono placeholder="选择主机或输入 IP" group-label="同账号 · 同地域主机的私网 IP" @pick="o => { if (!nodeDlg.labelTouched) nodeDlg.label = o.label }" />
      <div v-if="nodeDlg.ip && !ipOk" class="hint err">请输入有效的 IPv4 地址</div>
      <div v-else-if="!ipOptions.length" class="hint">同地域主机都没有私网 IP，可以直接输入地址</div></div>
    <div class="field"><label>端口 <em>*</em></label><Stepper v-model="nodeDlg.port" :min="1" :max="65535" /></div>
  </div>
  <div class="field"><label>节点名称</label><div class="input"><input v-model="nodeDlg.label" @input="nodeDlg.labelTouched = true" placeholder="默认使用主机名" /></div>
    <div class="hint" :class="{ err: nodeDlg.label && !nodeLabelOk }">3–32 个字符</div></div>
  <div class="row2">
    <div class="field"><label>权重 <span class="dim" style="font-weight:400">1–255</span></label>
      <div class="slider"><input type="range" class="range" min="1" max="255" v-model.number="nodeDlg.weight" :style="{ '--pct': (nodeDlg.weight / 255 * 100) + '%' }" /><b class="mono" style="color:var(--text);width:30px">{{ nodeDlg.weight }}</b></div></div>
    <div class="field"><label>模式</label><div class="segf"><button v-for="m in ['accept', 'reject', 'drain', 'backup']" :key="m" :class="{ on: nodeDlg.mode === m }" @click="nodeDlg.mode = m">{{ m }}</button></div></div>
  </div>
  <div v-if="ipOk && nodeDlg.config" class="note b" style="margin-bottom:10px"><Icon name="info" size="s" />
    <span>将添加 <b class="mono" style="color:#173c2d">{{ nodeDlg.ip }}:{{ nodeDlg.port }}</b> 到 <b>:{{ nodeDlg.config.port }}</b>，添加后约 30 秒内会显示健康检查结果。</span></div>
  <template #footer-left><span class="dim" style="font-size:var(--fs-body)">{{ nodeDlg.mode === 'drain' ? 'drain：只保持现有会话，不接收新连接' : nodeDlg.mode === 'backup' ? 'backup：其他节点都异常时才启用' : nodeDlg.mode === 'reject' ? 'reject：拒绝所有新连接' : 'accept：正常接收流量' }}</span></template>
  <template #footer><button class="btn" @click="nodeDlg.show = false">取消</button>
    <button class="btn p" :disabled="!ipOk || !nodeDlg.config || (nodeDlg.label && !nodeLabelOk) || nodeDlg.saving" @click="addNode"><span v-if="nodeDlg.saving" class="spin-ring"></span><Icon v-else name="check" size="s" />添加节点</button></template>
</Modal>

<DangerDialog :show="del.show" :title="'删除负载均衡 ' + (del.row?.label || '')" :subject="del.subject" :items="del.items" :confirm-name="del.row?.label" :busy="del.busy"
  @close="del.show = false" @confirm="doDelete" />
<LoadBalancerCreate v-if="createOpen" @close="createOpen = false" @created="onLbCreated" />`,
  setup(props) {
    const list = useResourceList({
      name: 'nodebalancers',
      search: n => [n.label, n.ipv4, n.ipv6, n.hostname, n.region, regionName(n.region), ...(n.tags || []), n.accountName],
      groupCtx: { typeOf: n => n.type || 'common', typeLabel: k => NB_TYPES[k] || k },
      active: () => props.active,
    });
    const modes = [{ value: 'account', label: '按账号' }, { value: 'region', label: '按地域' }, { value: 'type', label: '按类型' }];
    const items = computed(() => store.res.nodebalancers.items);
    const totals = computed(() => {
      const t = { up: 0, down: 0, total: 0, transfer: 0, tin: 0, tout: 0, ports: 0, noNode: 0 };
      for (const n of items.value) {
        const h = health(n);
        if (h) { t.up += h.up; t.down += h.down; t.total += h.total; }
        t.transfer += n.transfer?.total || 0; t.tin += n.transfer?.in || 0; t.tout += n.transfer?.out || 0;
        t.ports += n.ports?.length || 0; t.noNode += (n.ports || []).filter(p => !p.up && !p.down).length;
      }
      return t;
    });
    const accountEmail = id => store.accounts.find(a => a.id === id)?.email || '';
    const createOpen = ref(false);
    async function onLbCreated(res) {
      createOpen.value = false;
      toast.push({ type: 'success', title: '负载均衡已创建', desc: `${res.record?.label || res.nodebalancer?.label || ''} · 正在刷新列表` });
      await loadResource('nodebalancers', { quiet: true });
    }

    // ----- detail -----
    const DTABS = [['ports', '端口与节点'], ['monitor', '监控'], ['settings', '设置']];
    const showDetail = ref(false), selKey = ref(null), dtab = ref('ports'), detailLoading = ref(false), fetched = ref(null);
    bindDrawer(showDetail);
    const d = computed(() => {
      if (!selKey.value) return null;
      const live = items.value.find(x => rowKey(x) === selKey.value);
      return live ? { ...live, ...(fetched.value || {}), label: live.label, client_conn_throttle: live.client_conn_throttle } : fetched.value;
    });
    const writable = computed(() => d.value && canWrite(d.value.accountId, 'nodebalancers'));
    const dHealth = computed(() => {
      if (!d.value) return null;
      if (d.value.configs) {
        const all = d.value.configs.flatMap(c => c.nodes);
        return { up: all.filter(n => n.status === 'UP').length, down: all.filter(n => n.status === 'DOWN').length, total: all.length };
      }
      return health(d.value);
    });
    const downNodes = computed(() => (d.value?.configs || []).flatMap(c => c.nodes.filter(n => n.status === 'DOWN')
      .map(n => `端口 :${c.port} 的节点 <b>${esc(n.label)}</b>（<span class="mono">${esc(n.address)}</span>）健康检查失败${n.mode === 'drain' ? '，当前为 drain 模式，不再接收新连接' : ''}。`)));
    async function loadDetail(row) {
      detailLoading.value = true;
      try {
        const r = await api(`/accounts/${row.accountId}/nodebalancers/${row.id}`);
        if (selKey.value === rowKey(row)) {
          fetched.value = r;
          // keep the list summary in sync with what we just saw
          patchItem('nodebalancers', row.accountId, row.id, { ports: r.configs.map(c => ({ id: c.id, port: c.port, protocol: c.protocol, up: c.nodes.filter(n => n.status === 'UP').length, down: c.nodes.filter(n => n.status !== 'UP').length })) });
        }
      } catch (e) { toast.push({ type: 'error', title: '详情加载失败', desc: e.message }); }
      finally { detailLoading.value = false; }
    }
    function openDetail(row, tab = 'ports') {
      if (selKey.value !== rowKey(row)) fetched.value = null;
      selKey.value = rowKey(row); dtab.value = tab; showDetail.value = true;
      loadDetail(row);
    }

    // ----- settings -----
    const settings = reactive({ label: '', throttle: 0, saving: false });
    watch(() => [selKey.value, d.value?.label, d.value?.client_conn_throttle], () => {
      if (d.value) Object.assign(settings, { label: d.value.label, throttle: d.value.client_conn_throttle || 0 });
    }, { immediate: true });
    const labelOk = computed(() => /^[A-Za-z0-9][A-Za-z0-9._-]{1,30}[A-Za-z0-9]$/.test(settings.label));
    const settingsDirty = computed(() => d.value && (settings.label !== d.value.label || settings.throttle !== (d.value.client_conn_throttle || 0)));
    async function saveSettings() {
      const row = d.value;
      settings.saving = true;
      try {
        const r = await api(`/accounts/${row.accountId}/nodebalancers/${row.id}`, { method: 'PUT', body: { label: settings.label, client_conn_throttle: settings.throttle } });
        patchItem('nodebalancers', row.accountId, row.id, { label: r.label, client_conn_throttle: r.client_conn_throttle });
        toast.push({ type: 'success', title: '设置已保存', desc: r.label });
      } catch (e) { toast.push({ type: 'error', title: '保存失败', desc: e.message }); }
      finally { settings.saving = false; }
    }

    // ----- nodes -----
    const nodeDlg = reactive({ show: false, config: null, ip: '', port: 80, label: '', labelTouched: false, weight: 100, mode: 'accept', saving: false });
    const ipOptions = computed(() => {
      if (!d.value) return [];
      const used = new Set((nodeDlg.config?.nodes || []).map(n => n.address.replace(/:\d+$/, '')));
      return store.res.instances.items
        .filter(i => i.accountId === d.value.accountId && i.region === d.value.region)
        .flatMap(i => (i.ipv4 || []).filter(isPrivateIp).map(ip => ({ value: ip, label: i.label, disabled: used.has(ip), tag: used.has(ip) ? '已在此端口' : '' })));
    });
    const ipOk = computed(() => /^(\d{1,3})(\.\d{1,3}){3}$/.test(nodeDlg.ip.trim()) && nodeDlg.ip.trim().split('.').every(x => +x <= 255));
    const nodeLabelOk = computed(() => nodeDlg.label.trim().length >= 3 && nodeDlg.label.trim().length <= 32);
    function openAddNode(c) {
      Object.assign(nodeDlg, { show: true, config: c, ip: '', port: c.port === 443 ? 80 : c.port, label: '', labelTouched: false, weight: 100, mode: 'accept', saving: false });
    }
    async function addNode() {
      const row = d.value, c = nodeDlg.config, ip = nodeDlg.ip.trim();
      const label = nodeDlg.label.trim() || ipOptions.value.find(o => o.value === ip)?.label || `node-${ip.replace(/\./g, '-')}`;
      nodeDlg.saving = true;
      try {
        await api(`/accounts/${row.accountId}/nodebalancers/${row.id}/configs/${c.id}/nodes`, {
          method: 'POST', body: { address: `${ip}:${nodeDlg.port}`, label: label.slice(0, 32), weight: nodeDlg.weight, mode: nodeDlg.mode },
        });
        toast.push({ type: 'success', title: '节点已添加', desc: `${ip}:${nodeDlg.port} → :${c.port}，稍后会显示健康状态` });
        nodeDlg.show = false;
        await loadDetail(row);
      } catch (e) { toast.push({ type: 'error', title: '添加失败', desc: e.message }); }
      finally { nodeDlg.saving = false; }
    }
    async function removeNode(c, n, ev) {
      const last = c.nodes.length === 1;
      if (!await popconfirm(ev, { title: `移除节点 ${n.label}？`, desc: last ? `这是端口 :${c.port} 的最后一个节点，移除后该端口无法转发流量。` : `将从端口 :${c.port} 移除 ${n.address}，后端主机本身不受影响。`, okText: '移除', danger: true })) return;
      const row = d.value;
      try {
        await api(`/accounts/${row.accountId}/nodebalancers/${row.id}/configs/${c.id}/nodes/${n.id}`, { method: 'DELETE' });
        toast.push({ type: 'success', title: '节点已移除', desc: `${n.label} · :${c.port}` });
        await loadDetail(row);
      } catch (e) { toast.push({ type: 'error', title: '移除失败', desc: e.message }); }
    }

    // ----- delete -----
    const del = reactive({ show: false, row: null, subject: null, items: [], busy: false });
    function askDelete(row) {
      if (!canWrite(row.accountId, 'nodebalancers')) return toast.push({ type: 'warn', title: '无法删除', desc: READONLY_TIP });
      const live = items.value.find(x => rowKey(x) === rowKey(row)) || row;
      const h = health(live);
      const its = [{ tone: 'r', icon: 'x', html: `释放公网 IP <span class="mono">${esc(live.ipv4)}</span>${live.ipv6 ? ' 和 IPv6 地址' : ''}，指向它的域名将无法访问` }];
      if (live.ports?.length) its.push({ tone: 'r', icon: 'x', html: `删除 <b>${live.ports.length} 个</b>端口配置（${live.ports.map(p => ':' + p.port).join('、')}）${h?.total ? `及 <b>${h.total} 个</b>后端节点` : ''}` });
      its.push({ tone: 'b', icon: 'info', html: '后端主机本身<b>不受影响</b>' });
      Object.assign(del, { show: true, row: live, busy: false, items: its,
        subject: { icon: 'lb', title: live.label, sub: `${NB_TYPES[live.type || 'common']} · ${regionName(live.region)} · ${live.accountName}` } });
    }
    async function doDelete() {
      const row = del.row; del.busy = true;
      try {
        await api(`/accounts/${row.accountId}/nodebalancers/${row.id}`, { method: 'DELETE' });
        toast.push({ type: 'success', title: `${row.label} 已删除`, desc: regionName(row.region) });
        removeItem('nodebalancers', row.accountId, row.id);
        if (selKey.value === rowKey(row)) showDetail.value = false;
        del.show = false;
      } catch (e) { toast.push({ type: 'error', title: '删除失败', desc: e.message }); }
      finally { del.busy = false; }
    }

    return { list, modes, store, items, totals, accountEmail, createOpen, onLbCreated, health, GRADS, NB_TYPES, ALGO, STICKY, CHECK, nodeSt, DTABS,
      showDetail, selKey, dtab, d, dHealth, downNodes, detailLoading, writable, openDetail,
      settings, labelOk, settingsDirty, saveSettings, nodeDlg, ipOptions, ipOk, nodeLabelOk, openAddNode, addNode, removeNode,
      del, askDelete, doDelete, hl, rowKey, fmtDate, bps, gbFromMb, regionName, canWrite, READONLY_TIP, copyText };
  },
};
