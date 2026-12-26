import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import { store, loadResource, loadAll, accountColor, accountHealth, fmtDate, pop } from '../common.js';
import { Icon, Pill, Kpi, GRADS } from '../ui.js';
import { fmtUSD, fmtGB, accountTransfer } from '../format.js';
import { ticketStats, latestTicket as latestOf, ticketStatus } from '../tickets.js';

const HEALTH = { ok: ['ok', '正常'], warn: ['warn', '部分权限'], err: ['err', 'Token 已失效'], idle: ['off', '加载中'] };
const sum = (list, f) => list.reduce((s, x) => s + (f(x) || 0), 0);

export default {
  props: ['active'],
  components: { Icon, Pill, Kpi },
  template: `
<div class="kpis">
  <Kpi icon="key" label="账号" :value="store.accounts.length" :small="badAccounts ? badAccounts + ' 个异常' : '全部正常'" :small-tone="badAccounts ? 'r' : ''" :grad="GRADS.blue"
    :parts="store.accounts.map(a => ({ label: a.name, value: 1, text: '', color: accountColor(a.id) }))" />
  <Kpi icon="server" label="云主机" :value="inst.length + ' 台'" :small="running + ' 运行中'" :grad="GRADS.green"
    :parts="[{ label: '运行中', value: running, color: '#1c946b' }, { label: '其他', value: inst.length - running, color: '#9eb2a7' }]" />
  <Kpi icon="dollar" label="待付账单合计" :value="fmtUSD(totalAccrued)" :small="billed.length < store.accounts.length ? '仅含 ' + billed.length + ' 个账号' : '本计费周期 · 未出账'" small-tone="d" :grad="GRADS.amber"
    :parts="billed.map(b => ({ label: b.accountName, value: Math.max(0, b.billing.accrued), text: fmtUSD(b.billing.accrued), color: accountColor(b.accountId) }))" />
  <Kpi icon="activity" label="本月流量" :value="fmtGB(tUsed)" :small="tQuota ? '配额 ' + fmtGB(tQuota) + ' · ' + Math.round(tUsed / tQuota * 100) + '%' : ''" small-tone="d" :grad="GRADS.violet"
    :parts="tQuota ? [{ label: '已用', value: tUsed, text: fmtGB(tUsed), color: '#6c95af' }, { label: '剩余', value: Math.max(0, tQuota - tUsed), text: fmtGB(Math.max(0, tQuota - tUsed)), color: '#e1eae5' }] : []" />
</div>

<section class="ov-ticket">
  <div class="ovt-head">
    <span class="ovt-icon"><Icon name="message" /></span>
    <div class="ovt-title"><b>支持工单</b><span>Customer Support · 跨账号工单状态</span></div>
    <span class="ovt-total"><b>{{ ticketSummary.total }}</b> 张工单</span>
    <button class="btn sm ovt-open" @click="store.goto('tickets', '')">查看全部工单<Icon name="arrowr" size="xs" /></button>
  </div>
  <div class="ovt-body">
    <div class="ovt-stats">
      <button class="ovt-stat" :class="{ hot: ticketSummary.new > 0 }" @click="goTicketStatus('new')"><span>待处理</span><b>{{ ticketSummary.new }}</b><small>{{ ticketSummary.new ? '新提交，等待支持团队响应' : '没有等待响应的工单' }}</small></button>
      <button class="ovt-stat" @click="goTicketStatus('open')"><span>处理中</span><b>{{ ticketSummary.open }}</b><small>正在跟进的工单</small></button>
      <button class="ovt-stat" @click="goTicketStatus('closed')"><span>已关闭</span><b>{{ ticketSummary.closed }}</b><small>已解决并归档</small></button>
    </div>
    <div class="ovt-latest">
      <button v-if="ticketLatest" class="ovt-latest-main" @click="openTicket(ticketLatest)">
        <span class="ovt-latest-top"><span class="ovt-id">#{{ ticketLatest.id }}</span><Pill :tone="ticketStatus(ticketLatest.status).tone">{{ ticketStatus(ticketLatest.status).label }}</Pill><span class="ovt-acc"><i :style="{ background: accountColor(ticketLatest.accountId) }"></i>{{ ticketLatest.accountName }}</span></span>
        <b>{{ ticketLatest.summary }}</b>
        <small>{{ ticketLatest.updated ? '最近更新 ' + fmtDate(ticketLatest.updated) : '刚刚创建' }} · 点击查看会话</small>
      </button>
      <span v-else-if="tickets.loading" class="ovt-empty"><span class="spin-ring"></span>同步工单状态中…</span>
      <span v-else class="ovt-empty">还没有支持工单，<a @click="store.goto('tickets', '')">去支持工单创建一个</a></span>
    </div>
  </div>
</section>

<div class="bar"><b style="font-size:var(--fs-body)">账号概况</b><span class="dim" style="font-size:var(--fs-body)">按账号显示资源数量与本期待付费用</span><span class="sp"></span>
  <span v-if="ov.loading" class="dim" style="display:inline-flex;align-items:center;gap:6px;font-size:var(--fs-body)"><span class="spin-ring"></span>同步中</span>
  <span class="switch" :class="{ on: autoRefresh }" @click="toggleAuto"><i></i>每 60 秒自动刷新</span></div>

<div class="ovgrid">
  <div v-for="c in cards" :key="c.id" class="acard" :class="{ err: c.err }">
    <div class="ah"><span class="av" :style="{ background: accountColor(c.id) }">{{ c.name[0] }}</span>
      <div style="min-width:0;flex:1"><b class="nowrap" style="font-size:var(--fs-card)">{{ c.name }}</b>
        <div class="dim nowrap" style="font-size:var(--fs-body);overflow:hidden;text-overflow:ellipsis">{{ [c.billing?.company, c.billing?.email || c.email].filter(Boolean).join(' · ') || '-' }}</div></div>
      <Pill :tone="HEALTH[accountHealth(c.id)][0]">{{ HEALTH[accountHealth(c.id)][1] }}</Pill></div>

    <div class="bill">
      <template v-if="c.billing">
        <div class="l">待付账单 · Accrued Charges</div>
        <div class="v">{{ fmtUSD(c.billing.accrued) }}<small>USD</small></div>
        <div class="row"><span>账户余额 <b>{{ fmtUSD(c.billing.balance) }}</b><span v-if="c.billing.balance < 0" style="opacity:.8">（抵扣额度）</span><span v-else-if="c.billing.balance > 0" style="opacity:.8">（待支付）</span></span><span class="sp"></span>
          <span v-if="c.billing.activeSince" style="opacity:.8">开通于 {{ fmtDate(c.billing.activeSince).split(' ')[0] }}</span></div>
      </template>
      <template v-else-if="c.err">
        <div class="l">待付账单 · Accrued Charges</div>
        <div class="v" style="font-size:var(--fs-title)">无法获取</div>
        <div class="row"><span style="opacity:.9;white-space:normal">{{ c.err }}</span></div>
      </template>
      <template v-else><div class="l">待付账单 · Accrued Charges</div><div class="v">…</div><div class="row">&nbsp;</div></template>
    </div>

    <div class="tr-row">
      <template v-if="c.transfer">
        <div class="h"><span>本月流量</span><span><b>{{ c.transfer.used.toLocaleString('en-US') }} GB</b> / {{ c.transfer.quota.toLocaleString('en-US') }} GB · {{ Math.round(c.transfer.rawPct) }}%</span></div>
        <div class="pbar" :class="{ w: c.transfer.rawPct > 80 }"><i :style="{ width: c.transfer.pct + '%' }"></i></div>
        <div v-if="c.transfer.billable > 0" class="warn-line r"><Icon name="alert" size="xs" />已超出配额 {{ c.transfer.billable.toLocaleString('en-US') }} GB，将按流量计费</div>
        <div v-else-if="c.transfer.rawPct > 80" class="warn-line"><Icon name="alert" size="xs" />已用 {{ Math.round(c.transfer.rawPct) }}%，超出配额的部分会按流量计费</div>
      </template>
      <div v-else class="h"><span>本月流量</span><span class="mute">{{ c.err || !ov.loaded ? '-' : '暂无数据' }}</span></div>
    </div>

    <div class="rgrid">
      <div v-for="x in c.cells" :key="x.key" class="rcell" :class="{ zero: x.zero, na: x.na }" :title="x.tip" @click="store.goto(x.tab, c.name)">
        <div class="l"><Icon :name="x.icon" />{{ x.label }}</div><div class="v">{{ x.value }}<small>{{ x.small }}</small></div></div>
    </div>
  </div>
</div>
<div class="dim" style="font-size:var(--fs-body);margin-top:12px;display:flex;align-items:center;gap:6px"><Icon name="info" size="xs" />待付账单取自 Linode 账户的 balance_uninvoiced（本期已产生、尚未出账的费用），最终金额以 Linode 账单为准。点击资源格可跳到对应列表并按该账号搜索。</div>`,
  setup(props) {
    const ov = store.res.overview;
    const R = store.res;
    const inst = computed(() => R.instances.items);
    const running = computed(() => inst.value.filter(i => i.status === 'running').length);
    const billed = computed(() => ov.items.filter(i => i.billing));
    const totalAccrued = computed(() => sum(billed.value, b => b.billing.accrued));
    const transfers = computed(() => ov.items.map(i => accountTransfer(i.transfer)).filter(Boolean));
    const tUsed = computed(() => sum(transfers.value, t => t.used));
    const tQuota = computed(() => sum(transfers.value, t => t.quota));
    const badAccounts = computed(() => store.accounts.filter(a => ['err', 'warn'].includes(accountHealth(a.id))).length);
    const tickets = computed(() => store.res.tickets);
    const ticketSummary = computed(() => ticketStats(tickets.value.items));
    const ticketLatest = computed(() => latestOf(tickets.value.items));
    function openTicket(t) { store.ticketFocus = { accountId: t.accountId, id: t.id }; store.ticketFilter = null; store.goto('tickets', ''); }
    function goTicketStatus(status) { store.ticketFilter = status; store.ticketFocus = null; store.goto('tickets', ''); }

    // one resource cell: value is '-' if that collection failed for the account, '…' while loading
    function cell(key, tab, icon, label, accId, fn) {
      const r = R[tab];
      const failed = r.accounts.find(a => a.id === accId && a.error);
      if (!r.loaded) return { key, tab, icon, label, value: '…', small: '' };
      if (failed) return { key, tab, icon, label, value: '-', small: '', na: true, tip: failed.error };
      const items = r.items.filter(i => i.accountId === accId);
      const out = fn(items);
      return { key, tab, icon, label, zero: !out.n, tip: '点击查看该账号的' + label, value: out.v ?? out.n, small: out.s || '' };
    }
    const cards = computed(() => store.accounts.map(a => {
      const o = ov.items.find(i => i.accountId === a.id);
      const err = o?.error || null;
      return {
        id: a.id, name: a.name, email: a.email, billing: o?.billing || null, err,
        transfer: accountTransfer(o?.transfer), cells: [
          cell('inst', 'instances', 'server', '云主机', a.id, l => ({ n: l.length, s: ` 台 · ${l.filter(i => i.status === 'running').length} 运行` })),
          cell('vcpu', 'instances', 'cpu', 'vCPU', a.id, l => ({ n: sum(l, i => i.specs?.vcpus), s: ' 核' })),
          cell('mem', 'instances', 'memory', '内存', a.id, l => { const g = sum(l, i => i.specs?.memory) / 1024; return { n: g, v: +g.toFixed(g % 1 ? 1 : 0), s: ' GB' }; }),
          cell('vol', 'volumes', 'disk', '块存储', a.id, l => ({ n: l.length, v: sum(l, v => v.size), s: ` GB · ${l.length} 卷` })),
          cell('nb', 'nodebalancers', 'lb', '负载均衡', a.id, l => ({ n: l.length, s: ' 个' })),
          cell('lke', 'lke', 'k8s', 'Kubernetes', a.id, l => ({ n: l.length, s: ` 集群 · ${sum(l, c => c.nodes)} 节点` })),
          cell('vpc', 'vpcs', 'network', 'VPC', a.id, l => ({ n: l.length, s: ` 个 · ${sum(l, v => (v.subnets || []).length)} 子网` })),
          cell('fw', 'firewalls', 'shield', '防火墙', a.id, l => ({ n: l.length, s: ' 个' })),
          cell('pg', 'placementgroups', 'grid', '置放群组', a.id, l => ({ n: l.length, s: ' 个' })),
        ],
      };
    }));

    // auto refresh (billing + all collections) every 60 s while this page is visible
    const autoRefresh = ref(localStorage.overviewAuto === '1');
    const toggleAuto = () => { autoRefresh.value = !autoRefresh.value; localStorage.overviewAuto = autoRefresh.value ? '1' : '0'; };
    let timer;
    onMounted(() => {
      if (!ov.loaded && !ov.loading) loadResource('overview');
      if (!store.res.tickets.loaded && !store.res.tickets.loading) loadResource('tickets', { quiet: true });
      timer = setInterval(() => {
        if (autoRefresh.value && props.active && !document.hidden && !pop.show && !ov.loading) { loadResource('overview', { quiet: true }); loadAll({ quiet: true }); }
      }, 60_000);
    });
    onUnmounted(() => clearInterval(timer));
    // accounts added / removed / renamed: reload billing
    watch(() => store.accounts.map(a => a.id + a.name).join(), () => loadResource('overview', { quiet: true }));

    return { store, ov, GRADS, HEALTH, inst, running, billed, totalAccrued, tUsed, tQuota, badAccounts, cards, autoRefresh, toggleAuto,
      accountColor, accountHealth, fmtUSD, fmtGB, fmtDate, tickets, ticketSummary, ticketLatest, openTicket, goTicketStatus, ticketStatus };
  },
};
