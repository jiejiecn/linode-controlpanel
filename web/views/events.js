import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import { store, loadResource, toDate, hl, accountColor, findItem, pop } from '../common.js';
import { Icon, Pill, Kpi, GRADS } from '../ui.js';

import { CATS, catOf, STATUS, ENTITY, TAB_OF, actionName } from '../eventvocab.js';
export { actionName };

const pad = n => String(n).padStart(2, '0');
const dayKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
function relative(d, nowMs) {
  const s = Math.round((nowMs - d.getTime()) / 1000);
  if (s < 60) return '刚刚';
  if (s < 3600) return `${Math.floor(s / 60)} 分钟前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小时前`;
  return `${Math.floor(s / 86400)} 天前`;
}
const dur = s => s == null ? '-' : s >= 3600 ? `${Math.floor(s / 3600)}h${pad(Math.floor(s % 3600 / 60))}m` : s >= 60 ? `${Math.floor(s / 60)}m${pad(Math.round(s % 60))}s` : `${Math.round(s)}s`;

export default {
  props: ['active'],
  components: { Icon, Pill, Kpi },
  template: `
<div class="kpis">
  <Kpi icon="activity" label="事件总数" :value="scoped.length" :small="'最近 ' + store.eventsDays + ' 天'" small-tone="d" :grad="GRADS.blue" :parts="byAccount" />
  <Kpi icon="power" label="电源操作" :value="countCat('power')" small="开机 · 关机 · 重启" small-tone="d" :grad="GRADS.green" />
  <Kpi icon="server" label="创建 / 删除" :value="countCat('lifecycle')" :small="deletes ? deletes + ' 次删除' : ''" small-tone="o" :grad="GRADS.violet" />
  <Kpi icon="alert" label="失败事件" :value="failed" :small="failed ? '需要关注' : '无'" :small-tone="failed ? 'r' : 'd'" :grad="failed ? 'linear-gradient(135deg,#d5533a,#ff6434)' : GRADS.gray" />
</div>

<div class="bar">
  <div class="seg"><button v-for="d in [7, 30, 90]" :key="d" :class="{ on: store.eventsDays === d }" @click="setDays(d)">最近 {{ d }} 天</button></div>
  <div class="seg"><button v-for="c in CATS" :key="c.key" :class="{ on: cat === c.key }" @click="cat = c.key">{{ c.label }}</button></div>
  <span v-if="keyword" class="dim" style="font-size:var(--fs-body)">搜索「{{ keyword }}」· 匹配 {{ filtered.length }} 条</span>
  <span class="sp"></span>
  <span v-if="res.loading" class="dim" style="display:inline-flex;align-items:center;gap:6px;font-size:var(--fs-body)"><span class="spin-ring"></span>同步中</span>
  <span class="switch" :class="{ on: autoRefresh }" @click="autoRefresh = !autoRefresh"><i></i>每 60 秒自动刷新</span>
</div>

<div class="acc-filter">
  <span class="afl">账号</span>
  <button class="achip" :class="{ on: !acc }" @click="setAcc(null)">全部账号<b>{{ countAcc(null) }}</b></button>
  <button v-for="a in store.accounts" :key="a.id" class="achip" :class="{ on: acc === a.id, err: accErr(a.id) }" @click="setAcc(a.id)">
    <i :style="{ background: accountColor(a.id) }"></i>{{ a.name }}<b v-if="!accErr(a.id)">{{ countAcc(a.id) }}</b><span v-else class="ico xs" style="color:var(--red)" :title="accErr(a.id).error"><Icon name="alert" size="xs" /></span>
  </button>
</div>

<div v-for="a in failedShown" :key="a.id" class="alert" :class="a.errorKind === 'scope' ? 'o' : 'r'">
  <Icon name="alert" size="s" /><span><b>{{ a.name }}</b> {{ a.errorKind === 'scope' ? '的 Token 没有查看操作日志（Events）的权限' : '的操作日志加载失败' }}：{{ a.error }}</span>
  <span class="sp"></span><a @click="store.showAccounts = true">{{ a.errorKind === 'auth' ? '更新 Token' : '查看账号' }}</a>
</div>

<div v-if="!res.loaded && res.loading" class="grp" style="padding:16px"><div v-for="i in 6" :key="i" class="skel" :style="{ width: (95 - i * 10) + '%', margin: '12px 0' }"></div></div>
<div v-else-if="res.loaded && !days.length" class="grp empty-state" style="padding:50px 20px">
  <div class="ei" style="width:52px;height:52px"><Icon :name="keyword ? 'search' : 'activity'" size="l" /></div>
  <h3>{{ keyword || cat !== 'all' || acc ? '没有符合条件的记录' : '最近 ' + store.eventsDays + ' 天没有操作记录' }}</h3>
  <div>{{ keyword || cat !== 'all' || acc ? '可以调整筛选条件或时间范围' : '可以切换到更长的时间范围查看' }}</div>
</div>

<div v-for="day in days" :key="day.key" class="grp">
  <div class="gh"><span class="av" style="background:linear-gradient(135deg,#5a8da8,#263d32)"><Icon name="activity" /></span>{{ day.label }}<span class="n">{{ day.items.length }}</span><span class="e">{{ day.sub }}</span></div>
  <div class="tw"><table class="evt"><thead><tr><th style="width:110px">时间</th><th v-if="!acc">账号</th><th>事件</th><th>对象</th><th>状态</th><th>操作人</th><th style="text-align:right">耗时</th></tr></thead>
    <tbody><tr v-for="e in day.items" :key="e.accountId + ':' + e.id">
      <td><span class="mono" style="color:var(--text)" :title="e.full">{{ e.time }}</span><div class="mute" style="font-size:var(--fs-label)">{{ e.rel }}</div></td>
      <td v-if="!acc"><a class="accl" @click="setAcc(e.accountId)"><i :style="{ background: accountColor(e.accountId) }"></i>{{ e.accountName }}</a></td>
      <td><div class="evn"><span class="eic" :class="e.cat?.key || 'other'"><Icon :name="e.cat?.icon || 'activity'" size="xs" /></span>
        <div><b v-html="hl(e.name, keyword)"></b><div class="mono mute" style="font-size:var(--fs-label)">{{ e.action }}</div></div></div></td>
      <td><template v-if="e.entity"><span class="chip">{{ ENTITY[e.entity.type] || e.entity.type }}</span>
        <a v-if="e.link" style="margin-left:6px;font-weight:500" title="在资源列表中查看" @click="go(e)" v-html="hl(e.entity.label, keyword)"></a>
        <span v-else style="margin-left:6px" v-html="hl(e.entity.label || ('#' + e.entity.id), keyword)"></span>
        <span v-if="e.gone" class="mute" style="font-size:var(--fs-label);margin-left:4px">已不存在</span>
        <div v-if="e.secondary" class="mute" style="font-size:var(--fs-label)">→ {{ ENTITY[e.secondary.type] || e.secondary.type }} {{ e.secondary.label }}</div></template>
        <span v-else class="mute">-</span></td>
      <td><Pill :tone="(STATUS[e.status] || ['off'])[0]" :spin="e.status === 'started'">{{ (STATUS[e.status] || [0, e.status])[1] }}</Pill></td>
      <td><span v-html="hl(e.username || '系统', keyword)" :class="{ mute: !e.username }"></span></td>
      <td class="mono" style="text-align:right">{{ dur(e.duration) }}</td>
    </tr></tbody></table></div>
</div>
<div v-if="res.loaded && truncatedNote" class="dim" style="font-size:var(--fs-body);text-align:center;margin-top:6px">{{ truncatedNote }}</div>`,
  setup(props) {
    const res = store.res.events;
    const acc = ref(localStorage.eventsAccount || null);
    const cat = ref('all');
    const autoRefresh = ref(localStorage.eventsAuto === '1');
    watch(autoRefresh, v => { localStorage.eventsAuto = v ? '1' : '0'; });
    // forget a filter for an account that was removed
    watch(() => store.accounts.map(a => a.id).join(), () => { if (acc.value && !store.accounts.some(a => a.id === acc.value)) acc.value = null; }, { immediate: true });
    const setAcc = id => { acc.value = id; localStorage.eventsAccount = id || ''; };
    const setDays = d => { store.eventsDays = d; localStorage.eventsDays = d; loadResource('events'); };
    const keyword = computed(() => store.search.events.trim());
    const nowMs = ref(Date.now());

    // decorate once per load
    const all = computed(() => res.items.map(e => {
      const d = toDate(e.created);
      const tab = e.entity && TAB_OF[e.entity.type];
      const exists = tab && store.res[tab[1]].loaded ? !!findItem(tab[1], e.accountId, e.entity.id) : null;
      return {
        ...e, d, day: dayKey(d), name: actionName(e.action), cat: catOf(e.action),
        time: `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`, full: d.toLocaleString('zh-CN', { hour12: false }),
        rel: relative(d, nowMs.value), link: exists === true, gone: exists === false && !/_delete$/.test(e.action),
      };
    }));
    const byCatAndKw = list => list.filter(e => {
      if (cat.value !== 'all' && e.cat?.key !== cat.value) return false;
      const k = keyword.value.toLowerCase();
      if (!k) return true;
      return [e.name, e.action, e.entity?.label, e.username, e.accountName, e.secondary?.label].some(x => x && String(x).toLowerCase().includes(k));
    });
    const scoped = computed(() => all.value.filter(e => !acc.value || e.accountId === acc.value));
    const filtered = computed(() => byCatAndKw(scoped.value));
    const countAcc = id => byCatAndKw(all.value.filter(e => !id || e.accountId === id)).length;
    const accErr = id => res.accounts.find(a => a.id === id && a.error);
    const failedShown = computed(() => res.accounts.filter(a => a.error && (!acc.value || a.id === acc.value)));
    const countCat = k => scoped.value.filter(e => e.cat?.key === k).length;
    const deletes = computed(() => scoped.value.filter(e => /_delete$/.test(e.action) && e.cat?.key === 'lifecycle').length);
    const failed = computed(() => scoped.value.filter(e => e.status === 'failed').length);
    const byAccount = computed(() => store.accounts.map(a => ({ label: a.name, value: all.value.filter(e => e.accountId === a.id).length, color: accountColor(a.id) })));

    const days = computed(() => {
      const today = dayKey(new Date(nowMs.value)), yest = dayKey(new Date(nowMs.value - 86400_000));
      const map = new Map();
      for (const e of filtered.value) {
        if (!map.has(e.day)) {
      const label = e.day === today ? '今天' : e.day === yest ? '昨天' : (window.LumI18n?.isEnglish ? `${e.d.getMonth() + 1}/${e.d.getDate()}` : `${e.d.getMonth() + 1} 月 ${e.d.getDate()} 日`);
          map.set(e.day, { key: e.day, label, sub: `${e.day} ${WEEK[e.d.getDay()]}`, items: [] });
        }
        map.get(e.day).items.push(e);
      }
      return [...map.values()];
    });
    const truncatedNote = computed(() => {
      const per = {};
      for (const e of res.items) per[e.accountId] = (per[e.accountId] || 0) + 1;
      return Object.values(per).some(n => n >= 1000) ? '部分账号事件较多，每个账号最多显示最近 1000 条，可缩短时间范围查看。' : '';
    });
    const go = e => { const [tab] = TAB_OF[e.entity.type]; store.goto?.(tab, e.entity.label); };

    let timer;
    onMounted(() => {
      if (!res.loaded && !res.loading) loadResource('events');
      timer = setInterval(() => {
        nowMs.value = Date.now();
        if (autoRefresh.value && props.active && !document.hidden && !res.loading && !pop.show) loadResource('events', { quiet: true });
      }, 60_000);
    });
    onUnmounted(() => clearInterval(timer));

    return { store, res, acc, cat, autoRefresh, keyword, CATS, STATUS, ENTITY, GRADS, setAcc, setDays, scoped, filtered, countAcc, accErr, failedShown,
      countCat, deletes, failed, byAccount, days, truncatedNote, go, hl, dur, accountColor };
  },
};
