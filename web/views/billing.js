import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import { store, api, loadResource, accountColor, bindDrawer, toast } from '../common.js';
import { Icon, Pill, Kpi, Drawer, GRADS } from '../ui.js';
import {
  monthWindow, monthLabel, monthLong, addMonths, periodOf, periodText, invoiceMonth, invoiceDay, billingSummary, niceScale, money,
  summarizeItems, categoryOf, usageText, itemAmount, toCsv,
} from '../billing.js';

const usd = v => money(v, 2);
const usd0 = v => money(v, 0);
const fmtPct = p => (p == null ? '—' : `${p >= 0 ? '▲' : '▼'} ${Math.abs(p).toFixed(1)}%`);
const tr = s => window.LumI18n?.isEnglish ? (window.LumI18n.lookup(s) || s) : s;
function download(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
// path for a bar segment with rounded top corners
const topRounded = (x, y, w, h, r) => {
  r = Math.min(r, h, w / 2);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
};

// ---------- stacked monthly bar chart ----------
// series: [{ id, name, color, values: (number|null)[], accrued }], current: unbilled amount (null = no extra bar)
const BarChart = {
  props: { months: Array, series: Array, change: Array, current: { type: Number, default: null }, avg: Number, height: { type: Number, default: 300 }, single: Boolean, sel: { type: Number, default: null } },
  emits: ['pick'],
  setup(props, { emit }) {
    const el = ref(null), width = ref(1000), hover = ref(null);
    let ro;
    onMounted(() => {
      width.value = Math.max(520, Math.round(el.value.clientWidth));
      ro = new ResizeObserver(e => { width.value = Math.max(520, Math.round(e[0].contentRect.width)); });
      ro.observe(el.value);
    });
    onUnmounted(() => ro?.disconnect());
    const g = computed(() => {
      const padL = 64, padR = 12, padT = 24, padB = 42, Hh = props.height;
      const H = Hh - padT - padB, n = props.months.length + (props.current != null ? 1 : 0);
      const W = width.value - padL - padR, gap = W / n, bw = Math.min(58, gap * 0.58);
      const totals = props.months.map((_, i) => props.series.reduce((s, x) => s + Math.max(0, x.values[i] || 0), 0));
      const { top, step } = niceScale(Math.max(...totals, props.current || 0, props.avg || 0) * 1.1);
      const y = v => padT + H - v / top * H;
      const ticks = [];
      for (let v = 0; v <= top + 1e-9; v += step) ticks.push({ v, y: y(v) });
      const bars = props.months.map((m, i) => {
        const x = padL + gap * i + (gap - bw) / 2;
        let base = 0;
        const segs = [];
        for (const s of props.series) {
          const v = s.values[i];
          if (!(v > 0)) continue;
          segs.push({ id: s.id, color: s.color, y0: y(base + v), y1: y(base) });
          base += v;
        }
        // stacked: a thin white gap between segments, rounded corners on the top one
        const shapes = segs.map((s, k) => {
          const last = k === segs.length - 1, h = Math.max(0, s.y1 - s.y0 - (k ? 1.5 : 0));
          return { id: s.id, color: s.color, d: last ? topRounded(x, s.y0, bw, h, 5) : `M${x},${s.y0}h${bw}v${h}h${-bw}Z` };
        });
        return { i, m, x, cx: x + bw / 2, shapes, total: base, has: props.series.some(s => s.values[i] != null), yTop: y(base),
          year: i === 0 || m.endsWith('-01') ? m.slice(0, 4) : '' };
      });
      const cur = props.current != null ? (() => {
        const i = props.months.length, x = padL + gap * i + (gap - bw) / 2, v = Math.max(0, props.current);
        return { i, x, cx: x + bw / 2, y: y(v), h: y(0) - y(v), v };
      })() : null;
      const avgY = props.avg > 0 ? y(props.avg) : null;
      return { padL, padR, padT, padB, H, Hh, W, gap, bw, y, ticks, bars, cur, avgY, avgEnd: padL + gap * props.months.length, base: y(0) };
    });
    const tip = computed(() => {
      const i = hover.value;
      if (i == null) return null;
      const G = g.value, colX = G.padL + G.gap * i;
      const left = colX > 260 ? colX - 248 : colX + G.gap + 6;
      if (i === props.months.length) {
        return { left, title: '本期（未出账）', sub: '本月 1 日起累计，次月 1 日出账', rows: props.series.map(s => ({ id: s.id, name: s.name, color: s.color, text: s.accrued == null ? '-' : usd(s.accrued) })), total: usd(props.current), change: null };
      }
      const m = props.months[i];
      return {
        left, title: `${monthLong(m)}账单`, sub: `费用周期 ${periodText(m)}`,
        rows: props.series.map(s => ({ id: s.id, name: s.name, color: s.color, text: s.values[i] == null ? '无账单' : usd(s.values[i]) })),
        total: g.value.bars[i].has ? usd(g.value.bars[i].total) : '无账单', change: g.value.bars[i].has ? props.change?.[i] ?? null : null,
      };
    });
    const pick = i => emit('pick', i);
    return { el, g, hover, tip, pick, usd0, fmtPct, monthLabel };
  },
  template: `
<div ref="el" class="bchart-wrap" @mouseleave="hover = null">
  <svg :width="g.padL + g.W + g.padR" :height="g.Hh" class="bchart">
    <defs>
      <pattern id="bhatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="#eef4f7"/><line x1="0" y1="0" x2="0" y2="6" stroke="#a6c2d3" stroke-width="3"/></pattern>
      <linearGradient id="bhov" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#263d32" stop-opacity=".09"/><stop offset="1" stop-color="#263d32" stop-opacity=".02"/></linearGradient>
    </defs>
    <g v-for="t in g.ticks" :key="t.v">
      <line :x1="g.padL" :x2="g.padL + g.W" :y1="t.y" :y2="t.y" :stroke="t.v ? '#edf2ef' : '#cbd9d0'" :stroke-dasharray="t.v ? '4 4' : null" />
      <text :x="g.padL - 10" :y="t.y + 4" text-anchor="end" font-size="var(--fs-label)" fill="#9eb2a7">{{ usd0(t.v) }}</text>
    </g>
    <rect v-if="sel != null" :x="g.padL + g.gap * sel + 2" :y="g.padT - 8" :width="g.gap - 4" :height="g.H + 8" rx="8" fill="#263d32" fill-opacity=".05" stroke="#c7dae5" stroke-dasharray="4 3" />
    <rect v-if="hover != null" :x="g.padL + g.gap * hover + 2" :y="g.padT - 8" :width="g.gap - 4" :height="g.H + 8" rx="8" fill="url(#bhov)" />
    <g v-for="b in g.bars" :key="b.m">
      <path v-for="s in b.shapes" :key="s.id" :d="s.d" :fill="s.color" :opacity="hover == null || hover === b.i ? 1 : .55" />
      <text v-if="b.has" :x="b.cx" :y="b.yTop - 7" text-anchor="middle" font-size="var(--fs-label)" font-weight="600" :fill="hover === b.i ? '#11251b' : '#6e877a'">{{ usd0(b.total) }}</text>
      <text v-else-if="single" :x="b.cx" :y="g.base - 8" text-anchor="middle" font-size="var(--fs-label)" fill="#9eb2a7">无账单</text>
      <text :x="b.cx" :y="g.Hh - g.padB + 18" text-anchor="middle" font-size="var(--fs-body)" :fill="hover === b.i || sel === b.i ? '#263d32' : '#6e877a'" :font-weight="hover === b.i || sel === b.i ? 700 : 400">{{ monthLabel(b.m) }}</text>
      <text v-if="b.year" :x="b.cx" :y="g.Hh - g.padB + 33" text-anchor="middle" font-size="var(--fs-caption)" fill="#9eb2a7">{{ b.year }}</text>
    </g>
    <g v-if="g.cur">
      <rect :x="g.cur.x" :y="g.cur.y" :width="g.bw" :height="Math.max(0, g.cur.h)" rx="5" fill="url(#bhatch)" stroke="#6c95af" stroke-dasharray="3 3" />
      <text :x="g.cur.cx" :y="g.cur.y - 7" text-anchor="middle" font-size="var(--fs-label)" font-weight="600" fill="#263d32">{{ usd0(g.cur.v) }}</text>
      <text :x="g.cur.cx" :y="g.Hh - g.padB + 18" text-anchor="middle" font-size="var(--fs-body)" fill="#263d32">本期</text>
      <text :x="g.cur.cx" :y="g.Hh - g.padB + 33" text-anchor="middle" font-size="var(--fs-caption)" fill="#9eb2a7">未出账</text>
    </g>
    <g v-if="g.avgY != null">
      <line :x1="g.padL" :x2="g.avgEnd" :y1="g.avgY" :y2="g.avgY" stroke="#d9884f" stroke-width="1.5" stroke-dasharray="6 4" />
      <rect :x="g.avgEnd - 104" :y="g.avgY - 22" width="100" height="18" rx="5" fill="#fbf7ef" stroke="#f4dfbe" />
      <text :x="g.avgEnd - 54" :y="g.avgY - 9" text-anchor="middle" font-size="var(--fs-label)" fill="#a4562d">月均 {{ usd0(avg) }}</text>
    </g>
    <rect v-for="b in g.bars" :key="'h' + b.m" :x="g.padL + g.gap * b.i" :y="0" :width="g.gap" :height="g.Hh" fill="transparent" :style="{ cursor: b.has ? 'pointer' : 'default' }"
      @mouseenter="hover = b.i" @click="b.has && pick(b.i)" />
    <rect v-if="g.cur" :x="g.padL + g.gap * g.cur.i" :y="0" :width="g.gap" :height="g.Hh" fill="transparent" @mouseenter="hover = g.cur.i" />
  </svg>
  <div v-if="tip" class="btip" :style="{ left: tip.left + 'px' }">
    <div class="th">{{ tip.title }}<span>{{ tip.sub }}</span></div>
    <div v-for="r in tip.rows" :key="r.id" class="tr"><i :style="{ background: r.color }"></i><span class="ell">{{ r.name }}</span><span class="sp"></span><b>{{ r.text }}</b></div>
    <div class="tt"><span>合计</span><b>{{ tip.total }}</b><span v-if="tip.change != null" class="chg" :class="tip.change >= 0 ? 'up' : 'dn'">{{ fmtPct(tip.change) }}</span></div>
  </div>
</div>`,
};

export default {
  props: ['active'],
  components: { Icon, Pill, Kpi, Drawer, BarChart },
  template: `
<div class="kpis">
  <Kpi icon="dollar" label="近 12 个月合计" :value="usd0(sum.sum)" :small="months[0] + ' ~ ' + months[months.length - 1] + ' 账单'" small-tone="d" :grad="GRADS.amber"
    :parts="acc ? [] : okAccounts.map(a => ({ label: a.name, value: sum.accTotals[a.id] || 0, text: usd0(sum.accTotals[a.id] || 0), color: accountColor(a.id) }))" />
  <Kpi icon="activity" label="月均费用" :value="usd0(sum.avg)" :small="sum.count ? (acc ? '最高 ' + usd0(sum.max) + ' · 最低 ' + usd0(sum.min) : '按 ' + sum.count + ' 期账单平均') : '暂无账单'" small-tone="d" :grad="GRADS.blue" />
  <Kpi icon="calendar" :label="sum.last >= 0 ? '最近一期（' + monthLabel(months[sum.last]) + '账单）' : '最近一期'" :value="sum.last >= 0 ? usd0(sum.totals[sum.last]) : '-'"
    :small="lastChange == null ? '' : '环比 ' + fmtPct(lastChange)" :small-tone="lastChange == null ? 'd' : lastChange >= 0 ? 'r' : ''" :grad="GRADS.violet"
    :parts="acc || sum.last < 0 ? [] : okAccounts.map(a => ({ label: a.name, value: sum.byAccount[a.id][sum.last]?.total || 0, text: usd0(sum.byAccount[a.id][sum.last]?.total || 0), color: accountColor(a.id) }))" />
  <Kpi icon="clock" label="本期未出账" :value="accruedTotal == null ? '-' : usd(accruedTotal)" :small="monthLabel(curMonth) + '用量 · ' + monthLabel(addMonths(curMonth, 1)) + ' 1 日出账'" small-tone="d" :grad="GRADS.green"
    :parts="acc ? [] : okAccounts.filter(a => accrued(a.id) != null).map(a => ({ label: a.name, value: Math.max(0, accrued(a.id)), text: usd(accrued(a.id)), color: accountColor(a.id) }))" />
</div>

<div class="bar">
  <div class="acc-filter" style="margin:0"><span class="afl">账号</span>
    <button class="achip" :class="{ on: !acc }" @click="setAcc(null)">全部账号<b>{{ usd0(allSum) }}</b></button>
    <button v-for="a in store.accounts" :key="a.id" class="achip" :class="{ on: acc === a.id, err: accErr(a.id) }" @click="setAcc(a.id)">
      <i :style="{ background: accountColor(a.id) }"></i>{{ a.name }}<b v-if="!accErr(a.id)">{{ res.loaded ? usd0(accSum(a.id)) : '…' }}</b><span v-else class="ico xs" style="color:var(--red)" :title="accErr(a.id).error"><Icon name="alert" size="xs" /></span></button>
  </div>
  <span class="sp"></span>
  <span v-if="res.loading" class="dim" style="display:inline-flex;align-items:center;gap:6px;font-size:var(--fs-body)"><span class="spin-ring"></span>同步中</span>
  <button class="btn sm" :disabled="!sum.invoiceCount" @click="exportPage"><Icon name="download" size="s" />导出 CSV</button>
</div>

<div v-for="a in failedShown" :key="a.id" class="alert" :class="a.errorKind === 'scope' ? 'o' : 'r'">
  <Icon name="alert" size="s" /><span><b>{{ a.name }}</b> {{ a.errorKind === 'scope' ? '的 Token 没有账号（Account）权限，无法查看账单' : '的账单加载失败' }}：{{ a.error }}</span>
  <span class="sp"></span><a @click="store.showAccounts = true">{{ a.errorKind === 'auth' ? '更新 Token' : '查看账号' }}</a>
</div>

<div v-if="!res.loaded" class="panel"><div class="pb"><div v-for="i in 6" :key="i" class="skel" :style="{ width: (95 - i * 9) + '%', margin: '14px 0' }"></div></div></div>
<div v-else-if="acc && accErr(acc)" class="grp empty-state" style="padding:50px 20px">
  <div class="ei" style="width:52px;height:52px"><Icon name="lock" size="l" /></div><h3>无法查看该账号的账单</h3><div>{{ accErr(acc).error }}</div>
</div>
<template v-else>
  <div class="panel">
    <div class="ph bph"><Icon name="activity" size="s" /><span class="nowrap">月度费用趋势</span><span class="sub ell" :title="'按出账月份 · 每月 1 日出账，金额为上月用量（含税）'">{{ acc ? accName(acc) + ' · ' : '' }}按出账月份 · 每月 1 日出账，金额为上月用量（含税）</span><span class="sp"></span>
      <div class="legend2"><span v-for="s in series" :key="s.id"><i :style="{ background: s.color }"></i>{{ acc ? '账单金额' : s.name }}</span><span v-if="accruedTotal != null"><i class="hatch"></i>本期未出账</span><span v-if="sum.avg"><i class="avg"></i>月均</span></div></div>
    <div class="pb" style="padding:10px 16px 6px">
      <BarChart :months="months" :series="series" :change="sum.change" :current="accruedTotal" :avg="sum.avg" :height="acc ? 270 : 300" :single="!!acc" :sel="acc ? null : selMonth" @pick="pickMonth" />
    </div>
  </div>

  <!-- all accounts: account x month matrix -->
  <div v-if="!acc" class="panel">
    <div class="ph"><Icon name="layers" size="s" />账单明细<span class="sub">账号 × 月份 · 点击金额查看该期账单明细</span><span class="sp"></span><span class="dim" style="font-size:var(--fs-body);font-weight:400">共 {{ sum.invoiceCount }} 张账单</span></div>
    <div class="tw"><table class="mx">
      <thead><tr><th style="width:150px">账号</th><th v-for="(m, i) in months" :key="m" :class="{ sel: selMonth === i }" class="clickh" @click="selMonth = selMonth === i ? null : i">{{ monthLabel(m) }}<div v-if="i === 0 || m.endsWith('-01')" class="mute" style="font-size:var(--fs-label)">{{ m.slice(0, 4) }}</div></th>
        <th>本期<div class="mute" style="font-size:var(--fs-label)">未出账</div></th><th>12 个月合计</th></tr></thead>
      <tbody>
        <tr v-for="a in okAccounts" :key="a.id">
          <td><a class="accl" @click="setAcc(a.id)"><i :style="{ background: accountColor(a.id) }"></i><b style="font-weight:600">{{ a.name }}</b></a></td>
          <template v-for="(c, i) in sum.byAccount[a.id]" :key="i">
            <td v-if="c" class="hm" :class="{ sel: selMonth === i, z: !c.total }" :style="heat(a.id, i)" :title="c.invoices.map(x => '#' + x.id + ' ' + usd(x.total)).join('\\n')" @click="openInvoice(c.invoices[0])"><span>{{ c.total ? usd0(c.total) : '$0' }}<sup v-if="c.invoices.length > 1">×{{ c.invoices.length }}</sup></span></td>
            <td v-else class="z" :class="{ sel: selMonth === i }">—</td>
          </template>
          <td class="cur">{{ accrued(a.id) == null ? '-' : usd0(accrued(a.id)) }}</td>
          <td style="font-weight:700;color:var(--text)">{{ usd0(sum.accTotals[a.id]) }}</td>
        </tr>
        <tr class="tot"><td>合计</td><td v-for="(t, i) in sum.totals" :key="i" :class="{ sel: selMonth === i }">{{ t == null ? '—' : usd0(t) }}</td>
          <td class="cur">{{ accruedTotal == null ? '-' : usd0(accruedTotal) }}</td><td>{{ usd0(sum.sum) }}</td></tr>
      </tbody></table></div>
    <div class="mxfoot"><span>— 表示该月没有账单（账号尚未开通或当月没有出账）</span><span>$0 表示有账单但金额为 0</span><span>颜色越深表示该月费用在该账号 12 个月中越高</span></div>
  </div>

  <!-- one account: invoice list -->
  <div v-else class="grp">
    <div class="accrow"><span class="av" :style="{ background: accountColor(acc) }">{{ accName(acc)[0] }}</span><b>{{ accName(acc) }}</b><span class="dim" style="font-size:var(--fs-body)">{{ store.accounts.find(a => a.id === acc)?.email }}</span><span class="sp"></span>
      <div class="stat"><span>{{ sum.count }} 期合计</span><b>{{ usd(sum.sum) }}</b></div><div class="stat" style="margin-left:18px"><span>月均</span><b>{{ usd(sum.avg) }}</b></div></div>
    <div class="tw"><table class="list">
      <thead><tr><th>账单号</th><th>出账日期</th><th>费用周期</th><th class="num">小计</th><th class="num">税费</th><th class="num">合计</th><th>环比</th><th>相对最高月</th><th style="width:30px"></th></tr></thead>
      <tbody>
        <tr v-for="x in accInvoices" :key="x.id" class="click" :class="{ sel: showInv && cur?.id === x.id }" @click="openInvoice(x)">
          <td><span class="invno">#{{ x.id }}</span></td><td class="mono">{{ invoiceDay(x) }}</td><td class="dim">{{ periodText(invoiceMonth(x)) }}</td>
          <td class="num">{{ usd(x.subtotal) }}</td><td class="num dim">{{ usd(x.tax) }}</td><td class="num" style="font-weight:700;color:var(--text)">{{ usd(x.total) }}</td>
          <td><span class="chg2" :class="x.change == null ? 'z' : x.change >= 0 ? 'up' : 'dn'">{{ fmtPct(x.change) }}</span></td>
          <td><span class="share-bar"><i :style="{ width: (sum.max ? Math.max(0, x.total) / sum.max * 100 : 0) + '%', background: accountColor(acc) }"></i></span></td>
          <td class="dim"><span style="display:inline-flex;transform:rotate(-90deg)"><Icon name="chev" size="s" /></span></td>
        </tr>
        <tr v-if="!accInvoices.length"><td colspan="9" class="empty">近 12 个月没有账单</td></tr>
      </tbody></table></div>
    <div v-if="accInvoices.length && missingMonths" class="mxfoot"><span>近 12 个月中有 {{ missingMonths }} 个月没有账单</span><span>环比按上一个月的账单计算，上月没有账单时显示 —</span></div>
  </div>
</template>

<Drawer :show="showInv" @close="showInv = false">
  <template v-if="cur">
    <div class="dtop amber">
      <div class="tr"><Pill tone="ok">已出账</Pill><button class="x" @click="showInv = false"><Icon name="x" size="s" /></button></div>
      <h2>账单 #{{ cur.id }}</h2>
      <div class="m">{{ cur.accountName }} · 出账 {{ invoiceDay(cur) }} · 费用周期 {{ periodText(invoiceMonth(cur)) }}</div>
      <div class="specs dsum"><div><div class="l">小计</div><div class="v">{{ usd(cur.subtotal) }}</div></div><div><div class="l">税费</div><div class="v">{{ usd(cur.tax) }}</div></div><div><div class="l">合计</div><div class="v">{{ usd(cur.total) }}</div></div></div>
    </div>
    <div class="scroll"><div class="dbody" style="padding-top:14px">
      <div v-if="invErr" class="alert r" style="margin-top:4px"><Icon name="alert" size="s" /><span>账单明细加载失败：{{ invErr }}</span><span class="sp"></span><a @click="loadInvoice(cur, true)">重试</a></div>
      <template v-else-if="!detail"><div v-for="i in 7" :key="i" class="skel" :style="{ width: (96 - i * 8) + '%', margin: '14px 0' }"></div></template>
      <template v-else>
        <h4 style="margin-top:0">费用构成<span class="sp"></span><span class="dim" style="font-weight:400;font-size:var(--fs-body)">{{ detail.items.length }} 项</span></h4>
        <div v-for="gr in cats.groups.filter(x => x.total)" :key="gr.key" class="catrow">
          <span class="cat nm"><i :style="{ background: gr.color }"></i>{{ gr.label }}</span>
          <div class="pbar"><i :style="{ width: (gr.total > 0 && cats.positive ? gr.total / cats.positive * 100 : 0) + '%', background: gr.color }"></i></div>
          <b :style="gr.total < 0 ? { color: '#1b765c' } : null">{{ usd(gr.total) }}</b><span class="cpc">{{ gr.total > 0 && cats.positive ? (gr.total / cats.positive * 100).toFixed(1) + '%' : '' }}</span>
        </div>
        <div v-if="!detail.items.length" class="dim" style="font-size:var(--fs-body)">这张账单没有明细项目</div>
        <div v-if="cur.taxSummary?.length" class="dim" style="font-size:var(--fs-body);margin-top:6px">税费：<span v-for="t in cur.taxSummary" :key="t.name" style="margin-right:10px">{{ t.name }} {{ usd(t.tax) }}</span></div>

        <h4>账单明细<span class="sp"></span><button class="btn sm" :disabled="!detail.items.length" @click="exportInvoice"><Icon name="download" size="s" />导出本期 CSV</button></h4>
        <div v-if="detail.items.length" class="card"><table class="items">
          <thead><tr><th>项目</th><th>用量</th><th style="text-align:right">金额</th></tr></thead>
          <tbody>
            <template v-for="gr in cats.groups" :key="gr.key">
              <tr class="sub"><td colspan="2"><span class="cat"><i :style="{ background: gr.color }"></i>{{ gr.label }}<span class="mute" style="font-weight:400">{{ gr.items.length }} 项</span></span></td><td class="amt">{{ usd(gr.total) }}</td></tr>
              <tr v-for="(it, k) in shown(gr)" :key="k">
                <td style="white-space:normal;line-height:1.45">{{ it.label }}<div class="mute" style="font-size:var(--fs-label)">{{ [it.region, span(it)].filter(Boolean).join(' · ') || '—' }}</div></td>
                <td class="dim">{{ usageText(it) || '—' }}</td>
                <td class="amt" :style="itemAmount(it) < 0 ? { color: '#1b765c' } : null">{{ usd(itemAmount(it)) }}</td>
              </tr>
              <tr v-if="gr.items.length > LIMIT"><td colspan="3" class="more" @click="toggle(gr.key)">{{ open[gr.key] ? '收起' : '展开其余 ' + (gr.items.length - LIMIT) + ' 项' }} <span :style="{ display: 'inline-flex', transform: open[gr.key] ? 'rotate(180deg)' : '' }"><Icon name="chev" size="xs" /></span></td></tr>
            </template>
          </tbody></table></div>
      </template>
    </div></div>
  </template>
</Drawer>`,
  setup() {
    const res = store.res.billing;
    const months = monthWindow(new Date(), 12);
    const curMonth = monthWindow(new Date(), 1)[0];
    const acc = ref(localStorage.billingAccount || null);
    watch(() => store.accounts.map(a => a.id).join(), () => { if (acc.value && !store.accounts.some(a => a.id === acc.value)) acc.value = null; }, { immediate: true });
    const setAcc = id => { acc.value = id; localStorage.billingAccount = id || ''; selMonth.value = null; };
    const selMonth = ref(null);

    const accErr = id => res.accounts.find(a => a.id === id && a.error);
    const accInfo = id => res.accounts.find(a => a.id === id);
    const accName = id => store.accounts.find(a => a.id === id)?.name || '';
    const accrued = id => { const a = accInfo(id); return a && !a.error && a.accrued != null ? a.accrued : null; };
    const okAccounts = computed(() => store.accounts.filter(a => !accErr(a.id)));
    const ids = computed(() => (acc.value ? [acc.value] : okAccounts.value.map(a => a.id)));
    const sum = computed(() => billingSummary(res.items, months, ids.value));
    const all = computed(() => billingSummary(res.items, months, okAccounts.value.map(a => a.id)));
    const allSum = computed(() => all.value.sum);
    const accSum = id => all.value.accTotals[id] || 0;
    const lastChange = computed(() => (sum.value.last >= 0 ? sum.value.change[sum.value.last] : null));
    const accruedTotal = computed(() => {
      const v = ids.value.map(accrued).filter(x => x != null);
      return v.length ? Math.round(v.reduce((s, x) => s + x, 0) * 100) / 100 : null;
    });
    const series = computed(() => ids.value.map(id => ({ id, name: accName(id), color: accountColor(id), values: sum.value.byAccount[id].map(c => (c ? c.total : null)), accrued: accrued(id) })));
    const failedShown = computed(() => res.accounts.filter(a => a.error && (!acc.value || a.id === acc.value)));

    // heat shading: darker = higher within that account's 12 months
    const heat = (id, i) => {
      const cells = sum.value.byAccount[id], v = cells[i]?.total || 0;
      const mx = Math.max(...cells.map(c => c?.total || 0));
      return v > 0 && mx ? { '--hc': accountColor(id), '--ho': (0.06 + v / mx * 0.16).toFixed(3) } : null;
    };
    // single account: invoices in the window, newest first, with month-over-month change
    const accInvoices = computed(() => {
      if (!acc.value) return [];
      return res.items.filter(i => i.accountId === acc.value && months.includes(invoiceMonth(i)))
        .map(i => ({ ...i, change: sum.value.change[months.indexOf(invoiceMonth(i))] }))
        .sort((a, b) => (a.date < b.date ? 1 : -1));
    });
    const missingMonths = computed(() => (acc.value ? sum.value.totals.filter(t => t == null).length : 0));
    const pickMonth = i => {
      if (acc.value) { const c = sum.value.byAccount[acc.value][i]; if (c) openInvoice(c.invoices[0]); }
      else selMonth.value = selMonth.value === i ? null : i;
    };

    // ---------- invoice drawer ----------
    const showInv = ref(false), cur = ref(null), detail = ref(null), invErr = ref('');
    bindDrawer(showInv);
    const cache = new Map();
    const LIMIT = 8;
    const open = ref({});
    async function loadInvoice(inv, force = false) {
      const key = `${inv.accountId}:${inv.id}`;
      invErr.value = '';
      if (!force && cache.has(key)) { detail.value = cache.get(key); return; }
      detail.value = null;
      try {
        const d = await api(`/accounts/${inv.accountId}/invoices/${inv.id}`);
        cache.set(key, d);
        if (cur.value && `${cur.value.accountId}:${cur.value.id}` === key) detail.value = d;
      } catch (e) { if (cur.value?.id === inv.id) invErr.value = e.message; }
    }
    function openInvoice(inv) {
      cur.value = inv; open.value = {}; showInv.value = true;
      loadInvoice(inv);
    }
    const cats = computed(() => summarizeItems(detail.value?.items || []));
    const shown = gr => (open.value[gr.key] ? gr.items : gr.items.slice(0, LIMIT));
    const toggle = k => { open.value = { ...open.value, [k]: !open.value[k] }; };
    // item period in UTC dates ("11-09 – 11-14"); whole-month items just say 整月
    const span = it => {
      if (!it.from || !it.to) return '';
      const p = periodOf(invoiceMonth(cur.value));
      const f = it.from.slice(0, 10), t = it.to.slice(0, 10);
      if (f <= p.from && t >= p.to) return '整月';
      return `${f.slice(5)} – ${t.slice(5)}`;
    };

    // ---------- CSV ----------
    function exportPage() {
      const rows = [['账号', '账单号', '出账日期', '费用周期', '小计 (USD)', '税费 (USD)', '合计 (USD)'].map(tr)];
      const list = res.items.filter(i => ids.value.includes(i.accountId) && months.includes(invoiceMonth(i)))
        .sort((a, b) => ids.value.indexOf(a.accountId) - ids.value.indexOf(b.accountId) || (a.date < b.date ? -1 : 1));
      for (const i of list) rows.push([i.accountName, i.id, invoiceDay(i), periodText(invoiceMonth(i)), i.subtotal.toFixed(2), i.tax.toFixed(2), i.total.toFixed(2)]);
      download(`linode-billing-${acc.value ? accName(acc.value) + '-' : ''}${months[0]}_${months[months.length - 1]}.csv`, toCsv(rows));
      toast.push({ type: 'success', title: '已导出', desc: `${list.length} 张账单`, ttl: 2500 });
    }
    function exportInvoice() {
      const rows = [['类别', '项目', '地域', '开始 (UTC)', '结束 (UTC)', '数量', '单价 (USD)', '金额 (USD)', '税费 (USD)', '合计 (USD)'].map(tr)];
      for (const gr of cats.value.groups) for (const it of gr.items) {
        rows.push([tr(gr.label), it.label, it.region || '', (it.from || '').replace('T', ' '), (it.to || '').replace('T', ' '), it.quantity ?? '', it.unit_price ?? '', it.amount.toFixed(2), it.tax.toFixed(2), itemAmount(it).toFixed(2)]);
      }
      download(`linode-invoice-${cur.value.accountName}-${cur.value.id}.csv`, toCsv(rows));
    }

    onMounted(() => { if (!res.loaded && !res.loading) loadResource('billing'); });
    watch(() => store.accounts.map(a => a.id + a.name).join(), () => loadResource('billing', { quiet: true }));

    return {
      store, res, months, curMonth, acc, setAcc, selMonth, accErr, accName, accrued, okAccounts, sum, allSum, accSum, lastChange, accruedTotal, series, failedShown,
      heat, accInvoices, missingMonths, pickMonth, showInv, cur, detail, invErr, loadInvoice, openInvoice, cats, shown, toggle, open, LIMIT, span, exportPage, exportInvoice,
      GRADS, usd, usd0, fmtPct, monthLabel, addMonths, periodText, invoiceMonth, invoiceDay, usageText, itemAmount, accountColor, categoryOf,
    };
  },
};
