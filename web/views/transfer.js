import { ref, reactive, computed, watch, onMounted, onUnmounted } from 'vue';
import { store, api, loadResource, accountColor, regionName } from '../common.js';
import { Icon, Pill, Kpi, GRADS } from '../ui.js';
import { niceScale, money, monthLabel, monthLong } from '../billing.js';
import { cycleOf, poolView, accountStatus, STATUS, composition, fmtGB, priceText, historySeries } from '../transfer.js';

const usd = v => money(v, 2);
const POOL_COLOR = { global: '#263d32', 'id-cgk': '#ff6434', 'br-gru': '#1c946b' };
const EXTRA = ['#c48d74', '#6c95af', '#3e9382'];
const poolColor = id => POOL_COLOR[id] || EXTRA[Math.abs([...id].reduce((s, c) => s + c.charCodeAt(0), 0)) % EXTRA.length];
const poolName = (id, short) => (id === 'global' ? (short ? '全局池' : '全局流量池') : regionName(id));
const topRounded = (x, y, w, h, r) => {
  r = Math.min(r, h, w / 2);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
};
const pctText = v => (v > 0 && v < 0.1 ? '< 0.1' : v > 0 && v < 1 ? v.toFixed(1) : String(Math.round(v || 0))) + '%';
const axisGB = v => (v >= 1000 ? `${+(v / 1000).toFixed(1)} TB` : `${+v.toFixed(0)} GB`);

// history is loaded once and kept while switching tabs
const hist = reactive({ data: null, loading: false, error: '' });
let histTimer = null;
let histBusy = false;
let histActive = false;
function stopHistoryPoll() { if (histTimer) { clearTimeout(histTimer); histTimer = null; } }
function scheduleHistoryPoll() {
  stopHistoryPoll();
  if (!histActive || hist.data?.pending <= 0) return;
  histTimer = setTimeout(() => { histTimer = null; loadHistory({ quiet: true }); }, 2500);
}
async function loadHistory({ quiet = false } = {}) {
  if (histBusy) return;
  histBusy = true;
  stopHistoryPoll();
  if (!quiet) hist.loading = true;
  if (!quiet) hist.error = '';
  try { hist.data = await api('/transfer/history'); hist.error = ''; }
  catch (e) { if (!quiet || !hist.data) hist.error = e.message; }
  finally { histBusy = false; hist.loading = false; scheduleHistoryPoll(); }
}

// ---------- stacked monthly bars + this month (used + projection) ----------
const TransferChart = {
  props: { months: Array, series: Array, overage: Array, current: Object, height: { type: Number, default: 240 } },
  setup(props) {
    const el = ref(null), width = ref(1000), hover = ref(null);
    let ro;
    onMounted(() => {
      width.value = Math.max(520, Math.round(el.value.clientWidth));
      ro = new ResizeObserver(e => { width.value = Math.max(520, Math.round(e[0].contentRect.width)); });
      ro.observe(el.value);
    });
    onUnmounted(() => ro?.disconnect());
    const g = computed(() => {
      const padL = 62, padR = 12, padT = 28, padB = 42, Hh = props.height, H = Hh - padT - padB;
      const n = props.months.length + (props.current ? 1 : 0), W = width.value - padL - padR, gap = W / n, bw = Math.min(56, gap * 0.56);
      const totals = props.months.map((_, i) => props.series.reduce((s, x) => s + (x.values[i] || 0), 0));
      const cur = props.current;
      const { top, step } = niceScale(Math.max(...totals, cur ? Math.max(cur.used, cur.proj || 0) : 0, 1) * 1.12);
      const y = v => padT + H - v / top * H;
      const ticks = [];
      for (let v = 0; v <= top + 1e-9; v += step) ticks.push({ v, y: y(v) });
      const bars = props.months.map((m, i) => {
        const x = padL + gap * i + (gap - bw) / 2;
        let base = 0;
        const segs = [];
        for (const s of props.series) { const v = s.values[i]; if (!(v > 0)) continue; segs.push({ id: s.id, color: s.color, y0: y(base + v), y1: y(base) }); base += v; }
        const shapes = segs.map((s, k) => {
          const last = k === segs.length - 1, h = Math.max(0, s.y1 - s.y0 - (k ? 1.5 : 0));
          return { id: s.id, color: s.color, d: last ? topRounded(x, s.y0, bw, h, 5) : `M${x},${s.y0}h${bw}v${h}h${-bw}Z` };
        });
        return { i, m, x, cx: x + bw / 2, shapes, total: base, yTop: y(base), over: props.overage?.[i] || 0, year: i === 0 || m.endsWith('-01') ? m.slice(0, 4) : '' };
      });
      const c = cur ? (() => {
        const i = props.months.length, x = padL + gap * i + (gap - bw) / 2;
        const over = cur.proj != null && cur.quota != null && cur.proj > cur.quota;
        return { i, x, cx: x + bw / 2, yU: y(cur.used), yP: cur.proj != null ? y(Math.max(cur.proj, cur.used)) : null, over };
      })() : null;
      return { padL, padB, padT, H, Hh, W, gap, bw, ticks, bars, cur: c, base: y(0) };
    });
    const tip = computed(() => {
      const i = hover.value;
      if (i == null) return null;
      const G = g.value, colX = G.padL + G.gap * i, left = colX > 260 ? colX - 250 : colX + G.gap + 6;
      if (i === props.months.length) {
        const c = props.current;
        return { left, title: '本月（进行中）', sub: c.proj != null ? '按本月日均速度估算月底用量' : '月初数据不足，第 3 天起估算', rows: [{ id: 'u', name: '已用', color: '#6e877a', text: fmtGB(c.used) }, { id: 'p', name: '月底预计', color: '#a6c2d3', text: c.proj != null ? fmtGB(c.proj) : '—' }], foot: null };
      }
      return {
        left, title: `${monthLong(props.months[i])}流量`, sub: '出站流量 · 超额费用见次月账单',
        rows: props.series.map(s => ({ id: s.id, name: s.name, color: s.color, text: fmtGB(s.values[i] || 0) })),
        foot: { label: '超额费用', text: usd(props.overage?.[i] || 0) },
      };
    });
    return { el, g, hover, tip, axisGB, fmtGB, usd, monthLabel };
  },
  template: `
<div ref="el" class="bchart-wrap" @mouseleave="hover = null">
  <svg :width="g.padL + g.W + 12" :height="g.Hh" class="bchart">
    <defs>
      <pattern id="thatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="#eef4f7"/><line x1="0" y1="0" x2="0" y2="6" stroke="#a6c2d3" stroke-width="3"/></pattern>
      <pattern id="thatchr" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="#fbf1ed"/><line x1="0" y1="0" x2="0" y2="6" stroke="#e4a897" stroke-width="3"/></pattern>
      <linearGradient id="thov" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#263d32" stop-opacity=".09"/><stop offset="1" stop-color="#263d32" stop-opacity=".02"/></linearGradient>
    </defs>
    <g v-for="t in g.ticks" :key="t.v">
      <line :x1="g.padL" :x2="g.padL + g.W" :y1="t.y" :y2="t.y" :stroke="t.v ? '#edf2ef' : '#cbd9d0'" :stroke-dasharray="t.v ? '4 4' : null" />
      <text :x="g.padL - 10" :y="t.y + 4" text-anchor="end" font-size="var(--fs-label)" fill="#9eb2a7">{{ t.v ? axisGB(t.v) : '0' }}</text>
    </g>
    <rect v-if="hover != null" :x="g.padL + g.gap * hover + 2" :y="g.padT - 10" :width="g.gap - 4" :height="g.H + 10" rx="8" fill="url(#thov)" />
    <g v-for="b in g.bars" :key="b.m">
      <path v-for="s in b.shapes" :key="s.id" :d="s.d" :fill="s.color" :opacity="hover == null || hover === b.i ? 1 : .55" />
      <template v-if="b.over >= 1">
        <rect :x="b.cx - 30" :y="b.yTop - 23" width="60" height="17" rx="5" fill="#fbf1ed" stroke="#f3d4c9" />
        <text :x="b.cx" :y="b.yTop - 11" text-anchor="middle" font-size="var(--fs-label)" font-weight="600" fill="#b33b24">{{ usd(b.over) }}</text>
      </template>
      <text v-else-if="b.total > 0" :x="b.cx" :y="b.yTop - 7" text-anchor="middle" font-size="var(--fs-label)" font-weight="600" :fill="hover === b.i ? '#11251b' : '#6e877a'">{{ fmtGB(b.total) }}</text>
      <text :x="b.cx" :y="g.Hh - g.padB + 18" text-anchor="middle" font-size="var(--fs-body)" :fill="hover === b.i ? '#263d32' : '#6e877a'" :font-weight="hover === b.i ? 700 : 400">{{ monthLabel(b.m) }}</text>
      <text v-if="b.year" :x="b.cx" :y="g.Hh - g.padB + 33" text-anchor="middle" font-size="var(--fs-caption)" fill="#9eb2a7">{{ b.year }}</text>
    </g>
    <g v-if="g.cur">
      <rect v-if="g.cur.yP != null" :x="g.cur.x" :y="g.cur.yP" :width="g.bw" :height="Math.max(0, g.cur.yU - g.cur.yP)" rx="5" :fill="g.cur.over ? 'url(#thatchr)' : 'url(#thatch)'" :stroke="g.cur.over ? '#df7b67' : '#6c95af'" stroke-dasharray="3 3" />
      <rect :x="g.cur.x" :y="g.cur.yU" :width="g.bw" :height="Math.max(0, g.base - g.cur.yU)" rx="3" fill="#6e877a" />
      <text :x="g.cur.cx" :y="(g.cur.yP ?? g.cur.yU) - 7" text-anchor="middle" font-size="var(--fs-label)" font-weight="600" :fill="g.cur.over ? '#b33b24' : '#263d32'">{{ current.proj != null ? '≈' + fmtGB(current.proj) : fmtGB(current.used) }}</text>
      <text :x="g.cur.cx" :y="g.Hh - g.padB + 18" text-anchor="middle" font-size="var(--fs-body)" fill="#263d32">本月</text>
      <text :x="g.cur.cx" :y="g.Hh - g.padB + 33" text-anchor="middle" font-size="var(--fs-caption)" fill="#9eb2a7">{{ current.proj != null ? '预计' : '进行中' }}</text>
    </g>
    <rect v-for="b in g.bars" :key="'h' + b.m" :x="g.padL + g.gap * b.i" :y="0" :width="g.gap" :height="g.Hh" fill="transparent" @mouseenter="hover = b.i" />
    <rect v-if="g.cur" :x="g.padL + g.gap * g.cur.i" :y="0" :width="g.gap" :height="g.Hh" fill="transparent" @mouseenter="hover = g.cur.i" />
  </svg>
  <div v-if="tip" class="btip" :style="{ left: tip.left + 'px' }">
    <div class="th">{{ tip.title }}<span>{{ tip.sub }}</span></div>
    <div v-for="r in tip.rows" :key="r.id" class="tr"><i :style="{ background: r.color }"></i><span class="ell">{{ r.name }}</span><span class="sp"></span><b>{{ r.text }}</b></div>
    <div v-if="tip.foot" class="tt"><span>{{ tip.foot.label }}</span><b>{{ tip.foot.text }}</b></div>
  </div>
</div>`,
};

export default {
  props: ['active'],
  components: { Icon, Pill, Kpi, TransferChart },
  template: `
<div class="kpis k3">
  <Kpi icon="activity" label="本月出站流量" :value="fmtGB(tot.used)" :small="'配额 ' + fmtGB(tot.quota) + (tot.quota ? ' · ' + pctText(tot.used / tot.quota * 100) : '')" small-tone="d" :grad="GRADS.blue" />
  <Kpi icon="gauge" label="月底预计" :value="tot.proj == null ? '—' : fmtGB(tot.proj)" :small="tot.proj == null ? '月初数据不足，第 3 天起估算' : '按本月日均估算'" small-tone="d" :grad="GRADS.cyan" />
  <Kpi icon="dollar" :label="tot.projCost == null ? '已产生超额费用' : '预计超额费用'" :value="usd(tot.projCost ?? tot.cost)" :small="kpiCostSmall" :small-tone="(tot.projCost ?? tot.cost) > 0 ? 'r' : 'd'" :grad="GRADS.red" />
</div>

<div class="bar">
  <div class="acc-filter" style="margin:0"><span class="afl">账号</span>
    <button class="achip" :class="{ on: !acc }" @click="setAcc(null)">全部账号</button>
    <button v-for="a in store.accounts" :key="a.id" class="achip" :class="{ on: acc === a.id, err: accErr(a.id) }" @click="setAcc(a.id)"><i :style="{ background: accountColor(a.id) }"></i>{{ a.name }}</button>
  </div>
  <span class="sp"></span>
  <span v-if="res.loading" class="dim" style="display:inline-flex;align-items:center;gap:6px;font-size:var(--fs-body)"><span class="spin-ring"></span>同步中</span>
  <span class="cyc" :title="'计费周期按 UTC 自然月计算：' + cyc.month + '-01 00:00 起'"><Icon name="clock" size="s" />{{ monthLabel(cyc.month) }}周期 · 已过 <b>{{ Math.round(cyc.frac * 100) }}%</b><span class="pbar"><i :style="{ width: cyc.frac * 100 + '%' }"></i></span>剩余 {{ cyc.daysLeft ? cyc.daysLeft + ' 天' : cyc.hoursLeft + ' 小时' }}</span>
</div>

<div v-for="a in failedShown" :key="a.id" class="alert" :class="a.errorKind === 'scope' ? 'o' : 'r'">
  <Icon name="alert" size="s" /><span><b>{{ a.name }}</b> {{ a.errorKind === 'scope' ? '的 Token 没有账号（Account）权限，无法查看流量池' : '的流量数据加载失败' }}：{{ a.error }}</span>
  <span class="sp"></span><a @click="store.showAccounts = true">{{ a.errorKind === 'auth' ? '更新 Token' : '查看账号' }}</a>
</div>

<div v-if="!res.loaded" class="panel"><div class="pb"><div v-for="i in 6" :key="i" class="skel" :style="{ width: (95 - i * 9) + '%', margin: '14px 0' }"></div></div></div>
<template v-else>
  <!-- all accounts: one card per account, one row per pool -->
  <div v-if="!acc" class="ovgrid" style="margin-bottom:16px">
    <div v-for="v in shownViews" :key="v.id" class="acard">
      <div class="ah"><span class="av" :style="{ background: accountColor(v.id) }">{{ v.name[0] }}</span>
        <div style="min-width:0;flex:1"><b style="font-size:var(--fs-card)">{{ v.name }}</b><div class="dim ell" style="font-size:var(--fs-body)">{{ v.email || (v.pools.length + ' 个流量池') }}</div></div>
        <Pill :tone="STATUS[v.status][0]">{{ STATUS[v.status][1] }}</Pill></div>
      <div v-for="p in v.pools" :key="p.id" class="prow">
        <div class="h"><i :style="{ background: poolColor(p.id) }"></i><b class="ell">{{ poolName(p.id, true) }}</b><span class="pr">{{ priceText(p.price) }}</span></div>
        <div class="ringrow">
          <div class="gauge sm"><svg width="92" height="92" viewBox="0 0 92 92">
            <circle cx="46" cy="46" r="38" fill="none" stroke="#edf2ef" stroke-width="9" />
            <circle v-if="p.proj != null && p.proj > p.used" cx="46" cy="46" r="38" fill="none" :stroke="p.projOver ? '#e4a897' : poolColor(p.id)" :stroke-opacity="p.projOver ? 1 : .3" stroke-width="9" :stroke-dasharray="arc(p.proj / (p.quota || 1), 38) + ' 999'" />
            <circle cx="46" cy="46" r="38" fill="none" :stroke="p.status === 'over' ? '#d5533a' : poolColor(p.id)" stroke-width="9" stroke-linecap="round" :stroke-dasharray="arc(p.used / (p.quota || 1), 38) + ' 999'" :opacity="p.used / (p.quota || 1) >= 0.004 ? 1 : 0" /></svg>
            <div class="c"><div><b :class="{ r: p.status === 'over' }">{{ pctText(p.pct) }}</b><span>已用</span></div></div></div>
          <div class="pkv">
            <span class="k">总额</span><span class="v">{{ fmtGB(p.quota) }}</span>
            <span class="k">已用</span><span class="v" :class="{ r: p.status === 'over' }">{{ fmtGB(p.used) }}</span>
            <span class="k">剩余天数</span><span class="v">{{ cyc.daysLeft ? cyc.daysLeft + ' 天' : cyc.hoursLeft + ' 小时' }}</span>
          </div>
        </div>
        <div v-if="p.status !== 'ok' || (!p.quota && !p.used)" class="s" :class="p.status === 'over' ? 'r' : p.status === 'warn' ? 'o' : ''">{{ poolLine(p) }}</div>
      </div>
      <div style="height:10px"></div>
      <div class="foot">{{ v.projCost == null ? '已产生超额费用' : '预计超额费用' }}<b :class="(v.projCost ?? v.cost) > 0 ? 'r' : 'g'">{{ usd(v.projCost ?? v.cost) }}</b><span class="sp"></span><a @click="setAcc(v.id)">明细<Icon name="arrowr" size="xs" /></a></div>
    </div>
  </div>

  <!-- one account: pool cards with composition -->
  <template v-else-if="curView">
    <div class="tpools">
      <div v-for="p in curView.pools" :key="p.id" class="pcard" :style="{ '--pc': poolColor(p.id) }">
        <div class="ph"><i></i>{{ poolName(p.id) }}{{ p.id === 'global' ? '' : '（独立池）' }}<span class="sub">{{ priceText(p.price) }}</span><span class="sp"></span><Pill :tone="STATUS[p.status][0]">{{ STATUS[p.status][1] }}</Pill></div>
        <div class="pb">
          <div class="gauge"><svg width="108" height="108" viewBox="0 0 108 108">
            <circle cx="54" cy="54" r="46" fill="none" stroke="#edf2ef" stroke-width="10" />
            <circle v-if="p.proj != null" cx="54" cy="54" r="46" fill="none" :stroke="p.projOver ? '#e4a897' : poolColor(p.id)" :stroke-opacity="p.projOver ? 1 : .3" stroke-width="10" :stroke-dasharray="arc(p.proj / (p.quota || 1)) + ' 999'" />
            <circle cx="54" cy="54" r="46" fill="none" :stroke="poolColor(p.id)" stroke-width="10" stroke-linecap="round" :stroke-dasharray="arc(p.used / (p.quota || 1)) + ' 999'" :opacity="p.used / (p.quota || 1) >= 0.004 ? 1 : 0" /></svg>
            <div class="c"><div><b>{{ pctText(p.pct) }}</b><span>已用</span></div></div></div>
          <div class="pkv">
            <span class="k">已用 / 配额</span><span class="v">{{ fmtGB(p.used) }} / {{ fmtGB(p.quota) }}</span>
            <span class="k">月底预计</span><span class="v" :class="{ d: p.proj == null }">{{ p.proj == null ? '月初数据不足' : fmtGB(p.proj) }}</span>
            <template v-if="p.billable"><span class="k">已超额</span><span class="v r">{{ fmtGB(p.billable) }} · {{ usd(p.cost) }}</span></template>
            <span class="k">预计超额费用</span><span class="v" :class="p.projCost == null ? 'd' : p.projCost > 0 ? 'r' : 'g'">{{ p.projCost == null ? '—' : usd(p.projCost) }}</span>
          </div>
        </div>
        <div class="comp">
          <div class="t">流量构成</div>
          <template v-if="comp(p).length">
            <div class="xbar"><i v-for="c in comp(p)" :key="c.key" :style="{ width: c.share + '%', background: c.color }" :title="c.label"></i></div>
            <div v-for="c in comp(p)" :key="c.key" class="crow">
              <span class="ci2" :style="{ background: c.color + '1a', color: c.color }"><Icon :name="c.icon" size="xs" /></span>
              <span>{{ c.label }}<span class="n">{{ c.key === 'other' ? c.note : c.count + ' ' + c.unit }}</span></span>
              <span class="pbar"><i :style="{ width: c.share + '%', background: c.color }"></i></span>
              <b>{{ fmtGB(c.used) }}</b><span class="pc2">{{ Math.round(c.share) }}%</span>
            </div>
          </template>
          <div v-else class="dim" style="font-size:var(--fs-body)">本月暂无流量</div>
        </div>
      </div>
    </div>
    <div v-if="curView.partial" class="alert o"><Icon name="alert" size="s" /><span>云主机列表读取失败，流量构成可能不完整</span></div>
  </template>
  <div v-else-if="acc && accErr(acc)" class="grp empty-state" style="padding:50px 20px">
    <div class="ei" style="width:52px;height:52px"><Icon name="lock" size="l" /></div><h3>无法查看该账号的流量</h3><div>{{ accErr(acc).error }}</div>
  </div>

  <div class="panel">
    <div class="ph"><Icon name="activity" size="s" />近 12 个月出站流量<span class="sub">红标为当月超额费用（$1 以上，悬停查看明细）</span><span class="sp"></span>
      <span v-if="hist.loading" class="dim" style="display:inline-flex;align-items:center;gap:6px;font-size:var(--fs-body);font-weight:400"><span class="spin-ring"></span>读取历史流量</span>
      <div class="legend2"><span v-for="s in chart.series" :key="s.id"><i :style="{ background: s.color }"></i>{{ s.name }}</span><span><i class="proj"></i>本月预计</span></div></div>
    <div v-if="hist.error" class="pb"><div class="alert r" style="margin:0"><Icon name="alert" size="s" /><span>历史流量加载失败：{{ hist.error }}</span><span class="sp"></span><a @click="loadHistory">重试</a></div></div>
    <div v-else-if="!hist.data" class="pb"><div v-for="i in 4" :key="i" class="skel" :style="{ width: (92 - i * 12) + '%', margin: '16px 0' }"></div></div>
    <template v-else>
      <div class="pb" style="padding:10px 16px 6px"><TransferChart :months="hist.data.months" :series="chart.series" :overage="chart.overage" :current="chart.current" :height="acc ? 230 : 240" /></div>
      <div v-if="hist.data.pending > 0" class="hnote" style="color:#8a6a2f"><Icon name="info" size="xs" /> 历史流量正在分批读取，剩余 {{ hist.data.pending }} 项，完成后会自动更新（已缓存 {{ Math.max(0, (hist.data.total || 0) - hist.data.pending) }} / {{ hist.data.total || 0 }}）</div>
      <div class="hnote"><Icon name="info" size="xs" />历史月份按现有云主机的出站流量统计，不含已删除的主机；超额费用取自次月账单</div>
    </template>
  </div>
</template>`,
  setup() {
    const res = store.res.transfer;
    const acc = ref(localStorage.transferAccount || null);
    watch(() => store.accounts.map(a => a.id).join(), () => { if (acc.value && !store.accounts.some(a => a.id === acc.value)) acc.value = null; }, { immediate: true });
    const setAcc = id => { acc.value = id; localStorage.transferAccount = id || ''; };
    // re-evaluated whenever the data is reloaded
    const cyc = computed(() => { void res.items; return cycleOf(new Date()); });

    const accErr = id => res.accounts.find(a => a.id === id && a.error);
    const failedShown = computed(() => res.accounts.filter(a => a.error && (!acc.value || a.id === acc.value)));
    const sumOrNull = arr => (arr.some(v => v == null) ? null : Math.round(arr.reduce((s, v) => s + v, 0) * 100) / 100);
    const views = computed(() => res.items.map(it => {
      const pools = it.pools.map(p => poolView(p, cyc.value));
      const a = store.accounts.find(x => x.id === it.accountId);
      return {
        id: it.accountId, name: a?.name || it.accountName, email: a?.email || '', pools, partial: it.partial, status: accountStatus(pools),
        cost: sumOrNull(pools.map(p => p.cost)), projCost: sumOrNull(pools.map(p => p.projCost)),
      };
    }));
    const order = id => store.accounts.findIndex(a => a.id === id);
    const shownViews = computed(() => [...views.value].sort((x, y) => order(x.id) - order(y.id)));
    const curView = computed(() => views.value.find(v => v.id === acc.value) || null);
    const sel = computed(() => (acc.value ? views.value.filter(v => v.id === acc.value) : views.value));
    const tot = computed(() => {
      const pools = sel.value.flatMap(v => v.pools);
      const s = f => pools.reduce((t, p) => t + f(p), 0);
      return {
        used: s(p => p.used), quota: s(p => p.quota), cost: Math.round(s(p => p.cost) * 100) / 100,
        proj: pools.length ? sumOrNull(pools.map(p => p.proj)) : null, projCost: pools.length ? sumOrNull(pools.map(p => p.projCost)) : null,
        overAccounts: sel.value.filter(v => v.status !== 'ok').length,
      };
    });
    const kpiCostSmall = computed(() => {
      const t = tot.value;
      if (window.LumI18n?.isEnglish) {
        if (t.projCost == null) return 'Not enough data yet — projections start on day 3';
        if (!t.projCost) return 'No overage projected this month';
        return acc.value ? (t.cost ? `${usd(t.cost)} accrued` : 'Based on the current daily rate') : `${t.overAccounts} accounts projected over quota`;
      }
      if (t.projCost == null) return '月初数据不足，第 3 天起估算';
      if (!t.projCost) return '本月不会超额';
      return acc.value ? (t.cost ? '已产生 ' + usd(t.cost) : '按当前速度估算') : t.overAccounts + ' 个账号将超额';
    });

    const poolLine = p => {
      if (window.LumI18n?.isEnglish) {
        if (p.status === 'over') return `Over quota by ${fmtGB(p.billable)} · ${usd(p.cost)} accrued${p.projCost != null ? ` · ${usd(p.projCost)} projected` : ''}`;
        if (p.status === 'warn') return `Projected overage ${fmtGB(p.projOver)} · ${usd(p.projCost)}`;
        if (!p.quota && !p.used) return 'No billable transfer resources';
        return p.proj == null ? `${pctText(p.pct)} used · no early-month estimate` : `Projected to use ${Math.round(p.proj / (p.quota || 1) * 100)}%`;
      }
      if (p.status === 'over') return `已超额 ${fmtGB(p.billable)} · 已产生 ${usd(p.cost)}${p.projCost != null ? ' · 预计 ' + usd(p.projCost) : ''}`;
      if (p.status === 'warn') return `预计超额 ${fmtGB(p.projOver)} · ${usd(p.projCost)}`;
      if (!p.quota && !p.used) return '没有贡献配额的资源';
      return p.proj == null ? `已用 ${pctText(p.pct)} · 月初暂不估算` : `预计用到 ${Math.round(p.proj / (p.quota || 1) * 100)}%`;
    };
    const arc = (f, r = 46) => 2 * Math.PI * r * Math.max(0, Math.min(1, f));
    const compCache = new WeakMap();
    const comp = p => { if (!compCache.has(p)) compCache.set(p, composition(p)); return compCache.get(p); };

    // history chart: all accounts -> stacked by account; one account -> stacked by pool
    const chart = computed(() => {
      const ids = acc.value ? [acc.value] : views.value.map(v => v.id);
      const h = historySeries(hist.data, ids, acc.value ? 'pool' : 'account');
      const series = h.series.map(s => acc.value
        ? { ...s, name: poolName(s.id, true), color: poolColor(s.id) }
        : { ...s, name: store.accounts.find(a => a.id === s.id)?.name || '', color: accountColor(s.id) });
      if (acc.value && curView.value) for (const p of curView.value.pools) if (!series.some(s => s.id === p.id) && p.used) series.push({ id: p.id, name: poolName(p.id, true), color: poolColor(p.id), values: [] });
      const t = tot.value;
      return { series, overage: h.overage, current: sel.value.length ? { used: t.used, proj: t.proj, quota: t.quota } : null };
    });

    onMounted(() => {
      histActive = true;
      if (!res.loaded && !res.loading) loadResource('transfer');
      if (!hist.data) loadHistory();
      else if (hist.data.pending > 0) loadHistory({ quiet: true });
    });
    onUnmounted(() => { histActive = false; stopHistoryPoll(); });
    // the refresh button reloads this month; reload the history too (finished months are cached on the server)
    watch(() => res.loading, (v, old) => { if (old && !v) loadHistory(); });
    watch(() => store.accounts.map(a => a.id + a.name).join(), () => { loadResource('transfer', { quiet: true }); loadHistory(); });

    return {
      store, res, acc, setAcc, cyc, accErr, failedShown, views, shownViews, curView, tot, kpiCostSmall, poolLine, arc, comp, chart, hist, loadHistory,
      GRADS, STATUS, usd, fmtGB, pctText, priceText, poolName, poolColor, accountColor, monthLabel,
    };
  },
};
