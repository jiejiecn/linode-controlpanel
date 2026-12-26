import { ref, reactive, computed } from 'vue';
import {
  api, store, fmtDate, mb, bps, rowKey, hl, esc, pollUntil, popconfirm, toast, ops, elapsed, copyText,
  useResourceList, patchItem, removeItem, findItem, regionName, typeName, accountColor, canWrite, READONLY_TIP,
  bindDrawer, isPrivateIp, toDate,
} from '../common.js';
import { Icon, Pill, Kpi, GRADS, Spark, GroupList, Drawer, DangerDialog } from '../ui.js';
import { fmtBytes, fmtGB, fmtDur, fmtTransfer, transferUsage } from '../format.js';
import { actionName, catOf, STATUS as EV_STATUS } from '../eventvocab.js';

export const STATUS = {
  running: ['ok', '运行中'], offline: ['off', '已关机'], stopped: ['off', '已停止'], booting: ['info', '开机中'],
  rebooting: ['warn', '重启中'], shutting_down: ['warn', '关机中'], provisioning: ['info', '创建中'], deleting: ['err', '删除中'],
  migrating: ['warn', '迁移中'], rebuilding: ['warn', '重建中'], cloning: ['warn', '克隆中'], restoring: ['warn', '恢复中'],
  resizing: ['warn', '调整中'], billing_suspension: ['err', '欠费暂停'],
};
const STABLE = ['running', 'offline', 'stopped'];
const ACTION = {
  boot: { verb: '开机', transient: 'booting', done: '已开机', desc: '主机将按上次的配置启动。' },
  shutdown: { verb: '关机', transient: 'shutting_down', done: '已关机', desc: '主机将正常关机，正在运行的服务会中断。注意：关机状态仍会继续计费。' },
  reboot: { verb: '重启', transient: 'rebooting', done: '已重启', desc: '主机将重启，期间服务会短暂中断。' },
};

export default {
  props: ['active'],
  components: { Icon, Pill, Kpi, Spark, GroupList, Drawer, DangerDialog },
  template: `
<div class="kpis">
  <Kpi icon="server" label="云主机" :value="items.length" :grad="GRADS.blue" :parts="byAccount" />
  <Kpi icon="power" label="运行中" :value="count.running" :small="items.length ? Math.round(count.running / items.length * 100) + '%' : ''" :grad="GRADS.green"
    :parts="[{ label: '运行中', value: count.running, color: '#1c946b' }, { label: '已关机', value: count.offline, color: '#9eb2a7' }, { label: '其他', value: count.other, color: '#d9884f' }]" />
  <Kpi icon="stop" label="已关机" :value="count.offline" :small="count.other ? count.other + ' 台状态变化中' : '关机仍会计费'" :small-tone="count.other ? 'o' : 'd'" :grad="GRADS.gray" />
  <Kpi icon="disk" label="块存储" :value="volGB + ' GB'" :small="vols.length + ' 个卷'" :grad="GRADS.violet"
    :parts="[{ label: '已挂载', value: vols.filter(v => v.linode_id).length, color: '#6c95af' }, { label: '未挂载', value: vols.filter(v => !v.linode_id).length, color: '#e1eae5' }]" />
</div>

<GroupList :list="list" :modes="modes" unit="台" resource="instances">
  <template #group-sub="{ group }"><span v-if="list.groupMode.value === 'account'" class="e">{{ accountEmail(group.key) }}</span></template>
  <template #default="{ group }">
    <table v-if="group.items.length"><thead><tr><th>名称</th><th>状态</th><th>{{ list.groupMode.value === 'region' ? '账号' : '地域' }}</th>
      <th v-if="list.groupMode.value !== 'type'">类型</th><th v-else>账号</th><th>IPv4</th><th>镜像</th><th>创建时间</th><th></th></tr></thead>
    <tbody><tr v-for="row in group.items" :key="rowKey(row)" class="click" :class="{ sel: selKey === rowKey(row), busy: busy(row) }" @click="openDetail(row)">
      <td class="nm"><span v-html="hl(row.label, list.keyword.value)"></span><span v-if="row.lke_cluster_id" class="chip v" style="margin-left:6px" :title="'Kubernetes 集群 #' + row.lke_cluster_id + ' 的节点'">K8s</span></td>
      <td><Pill :tone="st(row)[0]" :spin="transitioning(row)">{{ st(row)[1] }}</Pill><span v-if="ops[rowKey(row)]" class="elapsed">{{ elapsed(ops[rowKey(row)].start) }}</span></td>
      <td :class="{ dim: list.groupMode.value === 'region' }">{{ list.groupMode.value === 'region' ? row.accountName : regionName(row.region) }}</td>
      <td v-if="list.groupMode.value !== 'type'">{{ typeName(row.type) }}</td><td v-else class="dim">{{ row.accountName }}</td>
      <td class="mono" v-html="hl(publicIp(row), list.keyword.value)"></td>
      <td>{{ (row.image || '-').replace('linode/', '') }}</td>
      <td class="dim">{{ fmtDate(row.created).split(' ')[0] }}</td>
      <td @click.stop><div class="ops">
        <button v-if="row.status === 'running'" :disabled="busy(row)" :title="canWrite(row.accountId, 'instances') ? '关机' : READONLY_TIP" @click="act(row, 'shutdown', $event)"><Icon name="stop" /></button>
        <button v-else :disabled="busy(row)" :title="canWrite(row.accountId, 'instances') ? '开机' : READONLY_TIP" @click="act(row, 'boot', $event)"><Icon name="power" /></button>
        <button :disabled="busy(row) || row.status !== 'running'" title="重启" @click="act(row, 'reboot', $event)"><Icon name="reboot" /></button>
        <button class="r" :disabled="!!ops[rowKey(row)]" title="销毁" @click="askDestroy(row)"><Icon name="trash" /></button>
      </div></td></tr></tbody></table>
    <table v-else><tbody><tr><td class="empty">{{ group.error ? '该账号的主机暂时无法显示' : '没有云主机' }}</td></tr></tbody></table>
  </template>
</GroupList>

<Drawer :show="showDetail" @close="showDetail = false">
  <template v-if="d">
    <div class="dtop">
      <div class="tr"><Pill :tone="st(d)[0]" :spin="transitioning(d)">{{ st(d)[1] }}<span v-if="ops[rowKey(d)]" style="margin-left:2px">{{ elapsed(ops[rowKey(d)].start) }}</span></Pill>
        <button class="x" @click="showDetail = false"><Icon name="x" size="s" /></button></div>
      <h2>{{ d.label }}</h2><div class="m">{{ d.accountName }} · {{ regionName(d.region) }} · {{ typeName(d.type) }}</div>
      <div class="specs">
        <div><div class="l">vCPU</div><div class="v">{{ d.specs?.vcpus ?? '-' }}</div></div>
        <div><div class="l">内存</div><div class="v">{{ mb(d.specs?.memory) }}</div></div>
        <div><div class="l">磁盘</div><div class="v">{{ mb(d.specs?.disk) }}</div></div>
        <div><div class="l">月流量配额</div><div class="v">{{ d.specs?.transfer >= 1000 ? (d.specs.transfer / 1000) + ' TB' : (d.specs?.transfer ?? '-') + ' GB' }}</div></div>
      </div>
      <div class="tagrow"><span class="tl"><Icon name="tag" size="xs" />标签 · {{ (d.tags || []).length }} 个</span>
        <span v-for="t in d.tags" :key="t" class="tg">{{ t }}</span><span v-if="!d.tags?.length" class="tl" style="opacity:.6">无标签</span></div>
    </div>
    <div class="scroll"><div class="dbody">
      <div class="traf">
        <div class="h"><Icon name="activity" size="s" />本月已用网络流量<span class="sp"></span><span class="chip">当前计费周期 · 本月 1 日起</span></div>
        <template v-if="traffic">
          <div class="v">{{ fmtTransfer(fetched.transfer.used) }}<small>/ {{ traffic.quotaGB ? fmtGB(traffic.quotaGB) + ' 配额 · ' + (traffic.rawPct < 1 && traffic.rawPct > 0 ? '<1' : Math.round(traffic.rawPct)) + '%' : '未配置流量配额' }}</small></div>
          <div v-if="traffic.quotaGB" class="pbar" :class="{ w: traffic.rawPct > 80, r: traffic.over }"><i :style="{ width: Math.max(traffic.pct, traffic.usedGB ? 0.6 : 0) + '%' }"></i></div>
          <div class="f"><span>已用 {{ traffic.usedGB < 1 ? fmtTransfer(fetched.transfer.used) : traffic.usedGB.toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' GB' }}</span>
            <span v-if="traffic.over" class="chip r">超出配额 {{ traffic.overGB.toLocaleString('en-US', { maximumFractionDigits: 1 }) }} GB</span>
            <span v-else-if="traffic.quotaGB">剩余 {{ (traffic.quotaGB - traffic.usedGB).toLocaleString('en-US', { maximumFractionDigits: 0 }) }} GB · 未产生超额费用</span></div>
        </template>
        <div v-else-if="detailLoading" class="skel" style="margin:10px 0 4px;width:60%"></div>
        <div v-else class="dim" style="font-size:var(--fs-body);margin-top:6px">暂无流量数据</div>
      </div>
      <div class="kv">
        <span class="k">IPv4</span><span><div v-for="ip in d.ipv4" :key="ip" class="mono">{{ ip }} <span v-if="isPrivateIp(ip)" class="chip" style="margin-left:4px">私网</span> <span class="copy" @click="copyText(ip)"><Icon name="copy" size="xs" /></span></div></span>
        <span class="k">IPv6</span><span class="mono">{{ d.ipv6 || '-' }}</span>
        <span class="k">镜像</span><span>{{ d.image || '-' }}</span>
        <span class="k">备份</span><span>{{ d.backups?.enabled ? '已启用' : '未启用' }}<span v-if="d.backups?.last_successful" class="dim"> · 最近 {{ fmtDate(d.backups.last_successful) }}</span></span>
        <span class="k">块存储</span><span><div v-for="v in volumes" :key="v.id">{{ v.label }} <span class="dim">（{{ v.size }} GB）</span></div><span v-if="!volumes.length" class="dim">未挂载</span></span>
        <span class="k">ID</span><span class="mono">{{ d.id }}</span>
        <span class="k">创建时间</span><span>{{ fmtDate(d.created) }}</span>
      </div>
      <h4>最近 24 小时<span v-if="detailLoading" class="spin-ring" style="color:var(--b1)"></span></h4>
      <template v-if="stats">
        <Spark title="CPU 使用率" :points="stats.cpu" color="#263d32" :fmt="v => v.toFixed(1) + '%'" />
        <Spark title="公网入流量" :points="stats.netv4?.in" color="#5d8ca8" :fmt="bps" />
        <Spark title="公网出流量" :points="stats.netv4?.out" color="#6c95af" :fmt="bps" />
        <Spark title="磁盘 IO" :points="stats.io?.io" color="#d9884f" :fmt="v => v.toFixed(1) + ' 块/秒'" />
      </template>
      <div v-else-if="!detailLoading" class="dim" style="font-size:var(--fs-body)">暂无统计数据（新建或刚开机的主机需要等待一段时间）</div>

      <h4>相关操作日志<span v-if="ev.loading" class="spin-ring" style="color:var(--b1)"></span><span class="sp"></span>
        <span class="seg sm"><button v-for="n in [7, 30, 90]" :key="n" :class="{ on: ev.days === n }" @click="setEvDays(n)">{{ n }} 天</button></span></h4>
      <div v-if="ev.error" class="note o" style="margin-bottom:6px"><Icon name="alert" size="s" /><span style="flex:1">操作日志加载失败：{{ ev.error }}</span><a @click="loadEvents()">重试</a></div>
      <div v-else-if="!ev.loaded && ev.loading"><div v-for="i in 3" :key="i" class="skel" style="margin:10px 0" :style="{ width: (95 - i * 15) + '%' }"></div></div>
      <div v-else-if="ev.loaded && !ev.items.length" class="dim" style="font-size:var(--fs-body);padding:6px 0 2px">最近 {{ ev.days }} 天没有与该主机相关的操作记录</div>
      <div v-else-if="ev.items.length" class="card" style="margin-bottom:6px"><table class="elog fixed">
        <colgroup><col style="width:92px"><col><col style="width:68px"><col style="width:84px"><col style="width:54px"></colgroup>
        <thead><tr><th>时间</th><th>事件</th><th>状态</th><th>操作人</th><th style="text-align:right">耗时</th></tr></thead>
        <tbody><tr v-for="e in ev.items.slice(0, 20)" :key="e.id">
          <td class="mono" style="color:var(--text)" :title="fmtDate(e.created)">{{ shortTime(e.created) }}</td>
          <td><div style="display:flex;align-items:center;gap:8px;min-width:0"><span class="eic" :class="catOf(e.action)?.key || 'other'"><Icon :name="catOf(e.action)?.icon || 'activity'" size="xs" /></span>
            <div style="min-width:0"><b class="ell" style="font-weight:600;display:block" :title="actionName(e.action)">{{ actionName(e.action) }}</b><div class="mono mute ell" style="font-size:var(--fs-label)">{{ e.action }}</div></div></div></td>
          <td><Pill :tone="(EV_STATUS[e.status] || ['off'])[0]" :spin="e.status === 'started'">{{ (EV_STATUS[e.status] || [0, e.status])[1] }}</Pill></td>
          <td class="ell" :class="{ mute: !e.username }" :title="e.username || ''">{{ e.username || '系统' }}</td>
          <td class="mono" style="text-align:right">{{ fmtDur(e.duration) }}</td></tr></tbody></table></div>
      <div v-if="ev.loaded && ev.items.length" style="display:flex;font-size:var(--fs-body);color:var(--dim)"><span>最近 {{ ev.days }} 天共 {{ ev.items.length }} 条<template v-if="ev.items.length > 20">，仅显示最近 20 条</template></span><span class="sp"></span>
        <a @click="store.goto('events', d.label)">在操作日志中查看全部 ›</a></div>

      <div class="dacts">
        <button class="btn g" :disabled="busy(d) || d.status === 'running'" @click="act(d, 'boot', $event)"><Icon name="power" size="s" />开机</button>
        <button class="btn" :disabled="busy(d) || d.status !== 'running'" @click="act(d, 'shutdown', $event)"><Icon name="stop" size="s" />关机</button>
        <button class="btn" :disabled="busy(d) || d.status !== 'running'" @click="act(d, 'reboot', $event)"><Icon name="reboot" size="s" />重启</button>
        <button class="btn r" :disabled="!!ops[rowKey(d)]" @click="askDestroy(d)"><Icon name="trash" size="s" />销毁</button>
      </div>
    </div></div>
  </template>
</Drawer>

<DangerDialog :show="destroy.show" :title="'销毁主机 ' + (destroy.row?.label || '')" :subject="destroy.subject" :items="destroy.items" :loading="destroy.loading"
  :confirm-name="destroy.row?.label" ok-text="永久销毁" :busy="destroy.busy" @close="destroy.show = false" @confirm="doDestroy" />`,
  setup(props) {
    const list = useResourceList({
      name: 'instances',
      search: i => [i.label, ...(i.ipv4 || []), ...(i.tags || []), i.region, regionName(i.region), i.type, typeName(i.type), i.accountName],
      active: () => props.active,
    });
    const modes = [{ value: 'account', label: '按账号' }, { value: 'region', label: '按地域' }, { value: 'type', label: '按类型' }];
    const items = computed(() => store.res.instances.items);
    const vols = computed(() => store.res.volumes.items);
    const volGB = computed(() => vols.value.reduce((s, v) => s + (v.size || 0), 0));
    const count = computed(() => {
      const c = { running: 0, offline: 0, other: 0 };
      for (const i of items.value) c[i.status === 'running' ? 'running' : ['offline', 'stopped'].includes(i.status) ? 'offline' : 'other']++;
      return c;
    });
    const byAccount = computed(() => store.accounts.map(a => ({ label: a.name, value: items.value.filter(i => i.accountId === a.id).length, color: accountColor(a.id) })));
    const accountEmail = id => store.accounts.find(a => a.id === id)?.email || '';
    const publicIp = r => (r.ipv4 || []).find(ip => !isPrivateIp(ip)) || (r.ipv4 || [])[0] || '-';

    const st = r => STATUS[r.status] || ['off', r.status];
    const transitioning = r => !!ops[rowKey(r)] || !STABLE.includes(r.status);
    const busy = r => transitioning(r) || !canWrite(r.accountId, 'instances');

    // ----- detail -----
    const showDetail = ref(false), selKey = ref(null), detailLoading = ref(false), fetched = ref(null);
    bindDrawer(showDetail);
    const d = computed(() => {
      if (!selKey.value) return null;
      const [acc, id] = selKey.value.split(':');
      const live = store.res.instances.items.find(x => x.accountId === acc && String(x.id) === id);
      return live ? { ...(fetched.value || {}), ...live } : fetched.value;
    });
    const stats = computed(() => fetched.value?.stats || null);
    const volumes = computed(() => !d.value ? [] : vols.value.filter(v => v.accountId === d.value.accountId && v.linode_id === d.value.id));
    const traffic = computed(() => fetched.value?.transfer ? transferUsage(fetched.value.transfer.used, fetched.value.transfer.quota) : null);
    async function openDetail(row) {
      selKey.value = rowKey(row); fetched.value = null; showDetail.value = true; detailLoading.value = true;
      loadEvents(row);
      try { const r = await api(`/accounts/${row.accountId}/instances/${row.id}`); if (selKey.value === rowKey(row)) fetched.value = r; }
      catch (e) { toast.push({ type: 'error', title: '详情加载失败', desc: e.message }); }
      finally { detailLoading.value = false; }
    }

    // ----- related operation log (events where this instance is the primary entity) -----
    const ev = reactive({ items: [], loading: false, loaded: false, error: '', days: [7, 30, 90].includes(Number(localStorage.instEventDays)) ? Number(localStorage.instEventDays) : 30 });
    let evSeq = 0;
    async function loadEvents(row) {
      const target = row || d.value;
      if (!target) return;
      const my = ++evSeq;
      Object.assign(ev, { loading: true, error: '' });
      if (row) Object.assign(ev, { items: [], loaded: false });
      try {
        const r = await api(`/accounts/${target.accountId}/instances/${target.id}/events?days=${ev.days}`);
        if (my === evSeq) Object.assign(ev, { items: r.items, loaded: true });
      } catch (e) {
        if (my !== evSeq) return;
        // fall back to the operation log already loaded on the events page, filtered to this instance
        const log = store.res.events;
        if (log.loaded && store.eventsDays >= ev.days && !log.accounts.find(a => a.id === target.accountId && a.error)) {
          const since = Date.now() - ev.days * 86400_000;
          Object.assign(ev, { loaded: true, items: log.items.filter(x => x.accountId === target.accountId && x.entity?.type === 'linode' && String(x.entity.id) === String(target.id) && toDate(x.created) >= since) });
        } else ev.error = e.message;
      }
      finally { if (my === evSeq) ev.loading = false; }
    }
    const setEvDays = n => { if (ev.days === n) return; ev.days = n; localStorage.instEventDays = n; ev.loaded = false; ev.items = []; loadEvents(); };
    const shortTime = s => { const t = toDate(s); if (!t) return '-'; const p = n => String(n).padStart(2, '0'); const today = new Date();
      return (t.toDateString() === today.toDateString() ? '今天' : `${p(t.getMonth() + 1)}-${p(t.getDate())}`) + ` ${p(t.getHours())}:${p(t.getMinutes())}`; };

    // ----- power actions -----
    async function act(row, action, ev) {
      if (!canWrite(row.accountId, 'instances')) return toast.push({ type: 'warn', title: '无法操作', desc: READONLY_TIP });
      const A = ACTION[action];
      if (!await popconfirm(ev, { title: `确定${A.verb} ${row.label}？`, desc: A.desc, okText: '确认' + A.verb, danger: action === 'shutdown' })) return;
      const k = rowKey(row), acc = row.accountId, id = row.id, label = row.label;
      ops[k] = { start: Date.now() };
      const t = toast.push({ type: 'progress', title: `${label} 正在${A.verb}`, desc: '指令已发送，每 5 秒查询一次状态' });
      try {
        await api(`/accounts/${acc}/instances/${id}/${action}`, { method: 'POST' });
        patchItem('instances', acc, id, { status: A.transient });
        const ok = await pollUntil(() => api(`/accounts/${acc}/instances/${id}/status`), r => STABLE.includes(r.status), r => patchItem('instances', acc, id, { status: r.status }));
        const secs = Math.round((Date.now() - ops[k].start) / 1000);
        if (ok) toast.update(t, { type: 'success', title: `${label} ${A.done}`, desc: `用时 ${secs} 秒 · ${regionName(row.region)}` });
        else toast.update(t, { type: 'warn', title: `${label} 仍在${A.verb}中`, desc: '超过 3 分钟未完成，请稍后刷新查看' });
      } catch (e) {
        toast.update(t, { type: 'error', title: `${label} ${A.verb}失败`, desc: e.message, action: { label: '重试', fn: () => act(row, action, ev) } });
      } finally { delete ops[k]; }
    }

    // ----- destroy -----
    const destroy = reactive({ show: false, row: null, subject: null, items: [], loading: false, busy: false });
    async function askDestroy(row) {
      if (!canWrite(row.accountId, 'instances')) return toast.push({ type: 'warn', title: '无法销毁', desc: READONLY_TIP });
      Object.assign(destroy, {
        show: true, row, loading: true, busy: false, items: [],
        subject: { icon: 'server', title: row.label, sub: `${typeName(row.type)} · ${regionName(row.region)} · ${row.accountName} · #${row.id}`, pill: { tone: st(row)[0], text: st(row)[1] } },
      });
      try {
        const im = await api(`/accounts/${row.accountId}/instances/${row.id}/impact`);
        if (destroy.row !== row) return;
        const pub = im.ipv4.filter(ip => !isPrivateIp(ip));
        const its = [{ tone: 'r', icon: 'x', html: `删除 <b>${esc(mb(im.disk))}</b> 系统磁盘及其中所有数据` }];
        if (row.lke_cluster_id) its.unshift({ tone: 'o', icon: 'alert', html: `这是 Kubernetes 集群 #${row.lke_cluster_id} 的节点。直接销毁后集群会自动补建一台新节点，建议在 Kubernetes 页面调整节点池数量` });
        if (im.backups.enabled) its.push({ tone: 'r', icon: 'x', html: `删除 <b>${im.backups.count} 份</b>备份${im.backups.last ? `（最近一次 ${esc(fmtDate(im.backups.last))}）` : ''}` });
        else its.push({ tone: 'r', icon: 'alert', html: '该主机<b>未启用备份</b>，删除后数据无法恢复' });
        if (pub.length) its.push({ tone: 'r', icon: 'x', html: `释放公网 IP <span class="mono">${pub.map(esc).join('、')}</span>${im.ipv6 ? ' 和 IPv6 地址' : ''}` });
        if (im.volumes.length) its.push({ tone: 'b', icon: 'unlink', html: `块存储 ${im.volumes.map(v => `<b>${esc(v.label)}</b>（${v.size} GB）`).join('、')} 会自动卸载，<b>数据保留</b>` });
        for (const n of im.nbNodes) its.push({ tone: 'o', icon: 'alert', html: `负载均衡 <b>${esc(n.nodebalancer)}</b> 端口 :${n.port} 的节点 ${esc(n.node)}（<span class="mono">${esc(n.address)}</span>）会变为 DOWN` });
        destroy.items = its;
      } catch (e) {
        destroy.items = [{ tone: 'o', icon: 'alert', html: `无法获取关联资源信息（${esc(e.message)}），仍可继续销毁` }];
      } finally { destroy.loading = false; }
    }
    async function doDestroy() {
      const row = destroy.row, k = rowKey(row);
      destroy.busy = true; ops[k] = { start: Date.now() };
      try {
        await api(`/accounts/${row.accountId}/instances/${row.id}`, { method: 'DELETE' });
        toast.push({ type: 'success', title: `${row.label} 已销毁`, desc: `${row.accountName} · ${regionName(row.region)}` });
        removeItem('instances', row.accountId, row.id);
        store.res.volumes.items.forEach(v => { if (v.accountId === row.accountId && v.linode_id === row.id) Object.assign(v, { linode_id: null, linode_label: null }); });
        if (selKey.value === k) showDetail.value = false;
        destroy.show = false;
      } catch (e) { toast.push({ type: 'error', title: '销毁失败', desc: e.message }); }
      finally { destroy.busy = false; delete ops[k]; }
    }

    return { list, modes, store, items, vols, volGB, count, byAccount, accountEmail, publicIp, ops, GRADS,
      st, transitioning, busy, act, showDetail, selKey, d, stats, volumes, detailLoading, openDetail,
      destroy, askDestroy, doDestroy, hl, rowKey, elapsed, fmtDate, mb, bps, regionName, typeName, canWrite, READONLY_TIP, copyText, isPrivateIp,
      fetched, traffic, fmtBytes, fmtTransfer, fmtGB, fmtDur, ev, loadEvents, setEvDays, shortTime, actionName, catOf, EV_STATUS };
  },
};
