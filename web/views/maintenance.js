import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import { store, loadResource, toDate, hl, accountColor, findItem, pop, now } from '../common.js';
import { Icon, Pill, Kpi, GRADS } from '../ui.js';
import { MSTATUS, MTYPE, MPOLICY, MGROUPS, maintenanceGroup, sortMaintenance } from '../maintenance.js';
import { ENTITY } from '../eventvocab.js';

const pad = n => String(n).padStart(2, '0');
const fmtShort = s => { const d = toDate(s); return d ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}` : '-'; };
function span(ms) {
  const m = Math.max(0, Math.round(ms / 60000));
  const en = typeof window !== 'undefined' && window.LumI18n?.isEnglish;
  if (m < 60) return en ? `${m}m` : `${m} 分钟`;
  const h = Math.floor(m / 60);
  if (h < 24) return en ? `${h}h ${m % 60}m` : `${h} 小时 ${m % 60} 分`;
  return en ? `${Math.floor(h / 24)}d ${h % 24}h` : `${Math.floor(h / 24)} 天 ${h % 24} 小时`;
}
const GRAD = { active: GRADS.amber, upcoming: GRADS.blue, done: GRADS.green };

export default {
  props: ['active'],
  components: { Icon, Pill, Kpi },
  template: `
<div class="kpis">
  <Kpi icon="refresh" label="进行中" :value="count.active" :small="count.active ? '主机可能短暂不可用' : '当前没有维护'" :small-tone="count.active ? 'o' : 'd'" :grad="count.active ? GRADS.amber : GRADS.gray" />
  <Kpi icon="calendar" label="待执行" :value="count.upcoming" :small="nextWhen ? '最近一次 ' + nextWhen : '暂无计划'" small-tone="d" :grad="GRADS.blue"
    :parts="[{ label: '已排期', value: countStatus(['scheduled']), color: '#263d32' }, { label: '待安排', value: countStatus(['pending']), color: '#a6c2d3' }]" />
  <Kpi icon="check" label="已完成" :value="count.done" :small="canceled ? '含 ' + canceled + ' 条已取消' : ''" small-tone="d" :grad="GRADS.green"
    :parts="[{ label: '已完成', value: count.done - canceled, color: '#1c946b' }, { label: '已取消', value: canceled, color: '#cbd9d0' }]" />
  <Kpi icon="server" label="涉及主机" :value="hostCount + ' 台'" :grad="GRADS.violet" :parts="byAccount" />
</div>

<div class="bar">
  <div class="acc-filter" style="margin:0"><span class="afl">账号</span>
    <button class="achip" :class="{ on: !acc }" @click="setAcc(null)">全部账号<b>{{ countAcc(null) }}</b></button>
    <button v-for="a in store.accounts" :key="a.id" class="achip" :class="{ on: acc === a.id, err: accErr(a.id) }" @click="setAcc(a.id)">
      <i :style="{ background: accountColor(a.id) }"></i>{{ a.name }}<b v-if="!accErr(a.id)">{{ countAcc(a.id) }}</b><span v-else class="ico xs" style="color:var(--red)" :title="accErr(a.id).error"><Icon name="alert" size="xs" /></span></button>
  </div>
  <span v-if="keyword" class="dim" style="font-size:var(--fs-body)">搜索「{{ keyword }}」· 匹配 {{ filtered.length }} 条</span>
  <span class="sp"></span>
  <span v-if="res.loading" class="dim" style="display:inline-flex;align-items:center;gap:6px;font-size:var(--fs-body)"><span class="spin-ring"></span>同步中</span>
  <span class="switch" :class="{ on: autoRefresh }" @click="autoRefresh = !autoRefresh"><i></i>每 60 秒自动刷新</span>
</div>

<div v-for="a in failedShown" :key="a.id" class="alert" :class="a.errorKind === 'scope' ? 'o' : 'r'">
  <Icon name="alert" size="s" /><span><b>{{ a.name }}</b> {{ a.errorKind === 'scope' ? '的 Token 没有账号（Account）权限，无法查看维护记录' : '的维护记录加载失败' }}：{{ a.error }}</span>
  <span class="sp"></span><a @click="store.showAccounts = true">{{ a.errorKind === 'auth' ? '更新 Token' : '查看账号' }}</a>
</div>

<div v-if="!res.loaded && res.loading" class="grp" style="padding:16px"><div v-for="i in 6" :key="i" class="skel" :style="{ width: (95 - i * 10) + '%', margin: '12px 0' }"></div></div>
<div v-else-if="res.loaded && !filtered.length" class="grp empty-state" style="padding:50px 20px">
  <div class="ei" style="width:52px;height:52px"><Icon :name="keyword ? 'search' : 'wrench'" size="l" /></div>
  <h3>{{ keyword || acc ? '没有符合条件的维护记录' : '没有维护记录' }}</h3>
  <div>{{ keyword || acc ? '可以调整筛选条件' : 'Linode 计划对宿主机进行维护时，受影响的主机会出现在这里' }}</div>
</div>

<template v-for="g in groups" :key="g.key">
  <div v-if="g.items.length" class="grp mgrp" :class="g.key">
    <div class="mgh"><span class="av" :style="{ background: GRAD[g.key] }"><Icon :name="g.icon" /></span>{{ g.label }}<span class="n">{{ g.items.length }}</span><span class="dim" style="font-weight:400;font-size:var(--fs-body)">{{ g.desc }}</span></div>
    <div class="tw"><table class="fixed"><colgroup><col style="width:140px"><col style="width:180px"><col style="width:90px"><col style="width:100px"><col style="width:240px"><col style="width:150px"><col style="width:90px"><col></colgroup>
      <thead><tr><th>账号</th><th>对象</th><th>类型</th><th>状态</th><th>{{ g.key === 'active' ? '开始 / 计划' : g.key === 'upcoming' ? '计划时间' : '完成时间' }}</th><th>维护方式</th><th>来源</th><th>说明</th></tr></thead>
      <tbody><tr v-for="m in g.items" :key="m.key">
        <td class="ell"><a class="accl" @click="setAcc(m.accountId)"><i :style="{ background: accountColor(m.accountId) }"></i>{{ m.accountName }}</a></td>
        <td class="ell"><template v-if="m.entity"><a v-if="entityLink(m)" class="hostl" :title="'在云主机列表中查看'" @click="store.goto('instances', m.entity.label)" v-html="hl(m.entity.label, keyword)"></a>
          <span v-else v-html="hl(m.entity.label || ('#' + m.entity.id), keyword)"></span>
          <div class="mute" style="font-size:var(--fs-label)">{{ ENTITY[m.entity.type] || m.entity.type }}<template v-if="m.entity.type === 'linode' && !entityLink(m) && store.res.instances.loaded"> · 已不存在</template></div></template><span v-else class="mute">-</span></td>
        <td><span class="chip">{{ MTYPE[m.type] || m.type || '-' }}</span></td>
        <td><Pill :tone="(MSTATUS[m.status] || ['off'])[0]" :spin="['started', 'in_progress', 'in-progress'].includes(m.status)">{{ (MSTATUS[m.status] || [0, m.status || '未知'])[1] }}</Pill></td>
        <td>
          <template v-if="g.key === 'active'"><div class="mono tt">开始 {{ fmtShort(m.start_time || m.when) }}</div><div class="mute ts">计划 {{ fmtShort(m.when) }}<template v-if="m.start_time"> · 已进行 {{ span(nowMs - toDate(m.start_time)) }}</template></div></template>
          <template v-else-if="g.key === 'upcoming'"><div class="mono tt">{{ fmtShort(m.when) }}</div>
            <div v-if="m.when" style="margin-top:2px"><span class="cd" :class="{ soon: toDate(m.when) - nowMs < 86400_000 }"><Icon name="clock" size="xs" />{{ toDate(m.when) > nowMs ? span(toDate(m.when) - nowMs) + '后' : '已到计划时间' }}</span></div></template>
          <template v-else-if="isCanceled(m)"><div class="mono tt" style="color:var(--dim)">计划 {{ fmtShort(m.when) }}</div><div class="mute ts">{{ m.complete_time ? fmtShort(m.complete_time) + ' 取消' : '已取消' }}</div></template>
          <template v-else><div class="mono tt">{{ fmtShort(m.complete_time || m.when) }} 完成</div><div v-if="m.start_time && m.complete_time" class="mute ts">开始 {{ fmtShort(m.start_time) }} · 用时 {{ span(toDate(m.complete_time) - toDate(m.start_time)) }}</div></template>
        </td>
        <td class="ell">{{ MPOLICY[m.policy] || m.policy || '-' }}<div v-if="m.policy" class="mono mute" style="font-size:var(--fs-label)">{{ m.policy }}</div></td>
        <td class="dim">{{ m.source === 'platform' ? '平台维护' : m.source === 'user' ? '客户发起' : (m.source || '-') }}</td>
        <td><div class="reason" :title="m.reason" v-html="hl(m.reason || m.description || '-', keyword)"></div></td>
      </tr></tbody></table></div>
  </div>
</template>`,
  setup(props) {
    const res = store.res.maintenance;
    const acc = ref(localStorage.maintAccount || null);
    const autoRefresh = ref(localStorage.maintAuto === '1');
    watch(autoRefresh, v => { localStorage.maintAuto = v ? '1' : '0'; });
    watch(() => store.accounts.map(a => a.id).join(), () => { if (acc.value && !store.accounts.some(a => a.id === acc.value)) acc.value = null; }, { immediate: true });
    const setAcc = id => { acc.value = id; localStorage.maintAccount = id || ''; };
    const keyword = computed(() => store.search.maintenance.trim());
    const nowMs = computed(() => Math.floor(now.value / 30000) * 30000); // refresh countdowns every 30 s

    const byKw = l => {
      const k = keyword.value.toLowerCase();
      if (!k) return l;
      return l.filter(m => [m.entity?.label, m.reason, m.description, m.type, MTYPE[m.type], MPOLICY[m.policy], m.accountName, (MSTATUS[m.status] || [])[1]].some(x => x && String(x).toLowerCase().includes(k)));
    };
    const scoped = computed(() => res.items.filter(m => !acc.value || m.accountId === acc.value));
    const filtered = computed(() => byKw(scoped.value));
    const groups = computed(() => MGROUPS.map(g => ({ ...g, items: sortMaintenance(filtered.value.filter(m => maintenanceGroup(m) === g.key), g.key) })));
    const count = computed(() => Object.fromEntries(MGROUPS.map(g => [g.key, scoped.value.filter(m => maintenanceGroup(m) === g.key).length])));
    const countStatus = list => scoped.value.filter(m => list.includes(m.status)).length;
    const isCanceled = m => ['canceled', 'cancelled'].includes(m.status);
    const canceled = computed(() => scoped.value.filter(isCanceled).length);
    const nextWhen = computed(() => { const u = sortMaintenance(scoped.value.filter(m => maintenanceGroup(m) === 'upcoming' && m.when), 'upcoming'); return u.length ? fmtShort(u[0].when).slice(5) : ''; });
    const hostKey = m => m.entity ? `${m.accountId}:${m.entity.type}:${m.entity.id}` : null;
    const hostCount = computed(() => new Set(scoped.value.map(hostKey).filter(Boolean)).size);
    const byAccount = computed(() => store.accounts.map(a => ({ label: a.name, value: new Set(res.items.filter(m => m.accountId === a.id).map(hostKey).filter(Boolean)).size, color: accountColor(a.id) })));
    const countAcc = id => byKw(res.items.filter(m => !id || m.accountId === id)).length;
    const accErr = id => res.accounts.find(a => a.id === id && a.error);
    const failedShown = computed(() => res.accounts.filter(a => a.error && (!acc.value || a.id === acc.value)));
    const entityLink = m => m.entity?.type === 'linode' && !!findItem('instances', m.accountId, m.entity.id);

    let timer;
    onMounted(() => {
      if (!res.loaded && !res.loading) loadResource('maintenance');
      timer = setInterval(() => { if (autoRefresh.value && props.active && !document.hidden && !res.loading && !pop.show) loadResource('maintenance', { quiet: true }); }, 60_000);
    });
    onUnmounted(() => clearInterval(timer));

    return { store, res, acc, setAcc, autoRefresh, keyword, filtered, groups, count, countStatus, canceled, isCanceled, nextWhen, hostCount, byAccount,
      countAcc, accErr, failedShown, entityLink, GRADS, GRAD, MSTATUS, MTYPE, MPOLICY, ENTITY, fmtShort, span, toDate, nowMs, hl, accountColor };
  },
};
