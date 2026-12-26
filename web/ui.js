import { ref, computed, watch, onMounted, onUnmounted, nextTick } from 'vue';
import { ICONS } from './icons.js';
import { toast, pop, popDone, accountColor, store } from './common.js';

export const Icon = {
  props: { name: String, size: { type: String, default: '' } },
  computed: { svg() { return ICONS[this.name] || ''; } },
  template: `<span class="ico" :class="size" v-html="svg"></span>`,
};

export const Pill = {
  props: { tone: { type: String, default: 'off' }, spin: Boolean },
  template: `<span class="pill" :class="tone"><span v-if="spin" class="spin-ring"></span><i v-else></i><slot /></span>`,
};

// Esc closes the top-most layer only
const layers = [];
function useEsc(isOpen, close) {
  const me = { close };
  watch(isOpen, v => {
    const i = layers.indexOf(me);
    if (v && i < 0) layers.push(me);
    if (!v && i >= 0) layers.splice(i, 1);
  }, { immediate: true });
  onUnmounted(() => { const i = layers.indexOf(me); if (i >= 0) layers.splice(i, 1); });
}
window.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if (pop.show) return popDone(false);
  layers.at(-1)?.close();
});

export const Modal = {
  components: { Icon },
  props: { show: Boolean, title: String, sub: String, icon: { type: String, default: 'info' }, danger: Boolean, width: { type: Number, default: 540 } },
  emits: ['close'],
  setup(props, { emit }) { useEsc(() => props.show, () => emit('close')); },
  template: `
<Teleport to="body"><Transition name="fade">
  <div v-if="show" class="mask" @mousedown.self="$emit('close')">
    <div class="modal" :style="{ width: width + 'px' }">
      <div class="mh"><div class="mi" :class="{ d: danger }"><Icon :name="icon" /></div>
        <div style="min-width:0"><h3>{{ title }}</h3><p v-if="sub">{{ sub }}</p><slot name="sub" /></div>
        <button class="x" @click="$emit('close')"><Icon name="x" /></button></div>
      <div class="mb"><slot /></div>
      <div class="mf"><slot name="footer-left"><span></span></slot><span class="sp"></span><slot name="footer" /></div>
    </div>
  </div>
</Transition></Teleport>`,
};

export const Drawer = {
  props: { show: Boolean },
  emits: ['close'],
  setup(props, { emit }) { useEsc(() => props.show, () => emit('close')); },
  template: `<Teleport to="body"><Transition name="drawer"><aside v-if="show" class="drawer"><slot /></aside></Transition></Teleport>`,
};

export const Toasts = {
  components: { Icon },
  setup() {
    const ICON = { progress: 'refresh', success: 'check', error: 'x', info: 'info', warn: 'alert' };
    return { toast, ICON };
  },
  template: `
<div class="toasts"><TransitionGroup name="toast">
  <div v-for="t in toast.list" :key="t.id" class="toast">
    <span class="ti" :class="t.type"><span v-if="t.type==='progress'" class="spin-ring" style="width:11px;height:11px"></span><Icon v-else :name="ICON[t.type]" /></span>
    <div style="flex:1;min-width:0"><b>{{ t.title }}</b><span class="d">{{ t.desc }}</span>
      <a v-if="t.action" style="margin-left:6px" @click="t.action.fn(); toast.close(t.id)">{{ t.action.label }}</a></div>
    <button class="close" @click="toast.close(t.id)"><Icon name="x" size="xs" /></button>
    <span v-if="t.type==='progress'" class="pg"></span>
  </div>
</TransitionGroup></div>`,
};

export const PopConfirm = {
  components: { Icon },
  setup() {
    const el = ref(null);
    const outside = e => { if (pop.show && el.value && !el.value.contains(e.target)) popDone(false); };
    const close = () => pop.show && popDone(false);
    onMounted(() => { document.addEventListener('mousedown', outside, true); window.addEventListener('scroll', close, true); window.addEventListener('resize', close); });
    onUnmounted(() => { document.removeEventListener('mousedown', outside, true); window.removeEventListener('scroll', close, true); window.removeEventListener('resize', close); });
    return { pop, popDone, el };
  },
  template: `
<div v-if="pop.show" ref="el" class="pop" :class="{ up: pop.up, danger: pop.danger }"
  :style="{ left: pop.x + 'px', top: pop.up ? 'auto' : pop.y + 'px', bottom: pop.up ? (innerHeight - pop.y) + 'px' : 'auto' }">
  <span class="arrow" :style="{ left: pop.arrowX + 'px' }"></span>
  <div class="t"><Icon name="alert" size="s" />{{ pop.title }}</div>
  <p>{{ pop.desc }}</p>
  <div class="a"><button class="btn sm" @click="popDone(false)">取消</button>
    <button class="btn sm" :class="pop.danger ? 'd' : 'p'" @click="popDone(true)">{{ pop.okText }}</button></div>
</div>`,
  computed: { innerHeight: () => window.innerHeight },
};

// KPI card with a proportional bar instead of a fake sparkline
export const Kpi = {
  components: { Icon },
  props: { icon: String, label: String, value: [String, Number], small: String, smallTone: { type: String, default: '' }, grad: String, parts: Array },
  computed: {
    total() { return (this.parts || []).reduce((s, p) => s + p.value, 0); },
  },
  template: `
<div class="kpi">
  <div class="t"><span class="ico" :style="{ background: grad }" v-html="$options.icons[icon]"></span>{{ label }}</div>
  <div class="v">{{ value }}<small v-if="small" :class="smallTone">{{ small }}</small></div>
  <template v-if="parts && parts.length">
    <div class="kbar"><i v-for="p in parts.filter(p => p.value > 0)" :key="p.label" :style="{ width: (total ? p.value / total * 100 : 0) + '%', background: p.color }"></i></div>
    <div class="kleg"><span v-for="p in parts" :key="p.label"><b :style="{ background: p.color }"></b>{{ p.label }} {{ p.text ?? p.value }}</span></div>
  </template>
</div>`,
  icons: ICONS,
};
export const GRADS = {
  blue: 'linear-gradient(135deg,#263d32,#5d8ca8)', green: 'linear-gradient(135deg,#1c946b,#4daa88)',
  gray: 'linear-gradient(135deg,#6e877a,#9eb2a7)', violet: 'linear-gradient(135deg,#6c95af,#c48d74)', amber: 'linear-gradient(135deg,#d9884f,#ff6434)',
  cyan: 'linear-gradient(135deg,#4c7a94,#263d32)', red: 'linear-gradient(135deg,#d5533a,#ff6434)',
};

// Real time-series sparkline: points = [[ts, value], ...]
let sparkId = 0;
export const Spark = {
  props: { title: String, points: Array, color: { type: String, default: '#263d32' }, fmt: Function },
  setup(props) {
    const id = 'sg' + (++sparkId);
    const d = computed(() => {
      const vals = (props.points || []).map(p => p[1]).filter(v => v != null);
      if (vals.length < 2) return null;
      const step = Math.max(1, Math.floor(vals.length / 120));
      const v = vals.filter((_, i) => i % step === 0);
      const max = Math.max(...v) * 1.1 || 1, w = 400, h = 56, dx = w / (v.length - 1);
      const pts = v.map((y, i) => `${(i * dx).toFixed(1)},${(h - (y / max) * (h - 2)).toFixed(1)}`);
      const line = 'M' + pts.join(' L');
      return { line, area: `${line} L${w},${h} L0,${h} Z`, avg: vals.reduce((a, b) => a + b, 0) / vals.length, max: Math.max(...vals), last: vals.at(-1) };
    });
    return { d, id };
  },
  template: `
<div class="chart"><div class="h"><span>{{ title }}<span v-if="d" class="mute" style="margin-left:6px">平均 {{ fmt(d.avg) }} · 峰值 {{ fmt(d.max) }}</span></span><b v-if="d">{{ fmt(d.last) }}</b><span v-else class="mute">暂无数据</span></div>
  <svg v-if="d" viewBox="0 0 400 56" preserveAspectRatio="none">
    <defs><linearGradient :id="id" x1="0" y1="0" x2="0" y2="1"><stop offset="0" :stop-color="color" stop-opacity=".25"/><stop offset="1" :stop-color="color" stop-opacity="0"/></linearGradient></defs>
    <path :d="d.area" :fill="'url(#' + id + ')'"/><path :d="d.line" fill="none" :stroke="color" stroke-width="1.6" vector-effect="non-scaling-stroke"/>
  </svg><div v-else style="height:56px"></div>
</div>`,
};

// Toolbar + grouped cards. Table goes in the default scoped slot: #default="{ group }"
export const GroupList = {
  components: { Icon },
  props: { list: Object, modes: Array, unit: String, resource: String },
  setup(props) {
    const avatar = g => {
      const m = props.list.groupMode.value;
      if (m === 'account') return { text: (g.label || '?')[0], bg: accountColor(g.key) };
      if (m === 'region') return { icon: 'globe', bg: 'linear-gradient(135deg,#5a8da8,#263d32)' };
      if (m === 'attach') return g.key === '__none__' ? { icon: 'disk', bg: 'linear-gradient(135deg,#9eb2a7,#6e877a)' } : { icon: 'server', bg: 'linear-gradient(135deg,#263d32,#5d8ca8)' };
      return { icon: 'layers', bg: 'linear-gradient(135deg,#6c95af,#5a7f93)' };
    };
    const showAcc = () => { store.showAccounts = true; };
    return { avatar, showAcc };
  },
  template: `
<div>
  <div class="bar">
    <div class="seg"><button v-for="m in modes" :key="m.value" :class="{ on: list.groupMode.value === m.value }" @click="list.groupMode.value = m.value">{{ m.label }}</button></div>
    <slot name="bar-extra" />
    <span v-if="list.keyword.value" class="dim" style="font-size:var(--fs-body)">搜索「{{ list.keyword.value }}」· 匹配 {{ list.filtered.value.length }} {{ unit }}</span>
    <span class="sp"></span>
    <span v-if="list.res.loading" class="dim" style="display:inline-flex;align-items:center;gap:6px;font-size:var(--fs-body)"><span class="spin-ring"></span>同步中</span>
    <span class="switch" :class="{ on: list.autoRefresh.value }" @click="list.autoRefresh.value = !list.autoRefresh.value"><i></i>每 30 秒自动刷新</span>
  </div>
  <template v-if="list.groupMode.value !== 'account'">
    <div v-for="a in list.failedAccounts.value" :key="a.id" class="alert" :class="a.errorKind === 'scope' ? 'o' : 'r'">
      <Icon name="alert" size="s" /><span><b>{{ a.name }}</b> {{ a.errorKind === 'scope' ? '没有权限查看此类资源' : '加载失败' }}：{{ a.error }}</span>
      <span class="sp"></span><a @click="showAcc">{{ a.errorKind === 'auth' ? '更新 Token' : '查看账号' }}</a>
    </div>
  </template>
  <div v-if="!list.res.loaded && list.res.loading" class="grp" style="padding:16px">
    <div v-for="i in 4" :key="i" class="skel" :style="{ width: (90 - i * 12) + '%', margin: '10px 0' }"></div>
  </div>
  <div v-else-if="list.res.loaded && !list.groups.value.length" class="grp empty-state" style="padding:50px 20px">
    <div class="ei" style="width:52px;height:52px"><Icon :name="list.keyword.value ? 'search' : 'layers'" size="l" /></div>
    <h3>{{ list.keyword.value ? '没有匹配的结果' : '暂无资源' }}</h3>
    <div>{{ list.keyword.value ? '换个关键词试试' : '这些账号下还没有该类资源' }}</div>
  </div>
  <div v-for="g in list.groups.value" :key="g.key" class="grp">
    <div class="gh">
      <span class="av" :style="{ background: avatar(g).bg }"><Icon v-if="avatar(g).icon" :name="avatar(g).icon" />{{ avatar(g).text }}</span>
      {{ g.label }}<span class="n">{{ g.items.length }}</span><slot name="group-sub" :group="g" />
      <span v-if="g.error" class="pill" :class="list.res.accounts.find(a => a.id === g.key)?.errorKind === 'scope' ? 'warn' : 'err'" style="margin-left:4px"><i></i>{{ g.error }}</span>
    </div>
    <div class="tw"><slot :group="g" /></div>
  </div>
</div>`,
};

// Combo box: pick from options or type a free value
export const Combo = {
  components: { Icon },
  props: { modelValue: String, options: Array, placeholder: String, groupLabel: String, mono: Boolean },
  emits: ['update:modelValue', 'pick'],
  setup(props, { emit }) {
    const open = ref(false), root = ref(null);
    const onDoc = e => { if (root.value && !root.value.contains(e.target)) open.value = false; };
    onMounted(() => document.addEventListener('mousedown', onDoc));
    onUnmounted(() => document.removeEventListener('mousedown', onDoc));
    const pick = o => { if (o.disabled) return; emit('update:modelValue', o.value); emit('pick', o); open.value = false; };
    const current = computed(() => (props.options || []).find(o => o.value === props.modelValue));
    return { open, root, pick, current };
  },
  template: `
<div class="combo" ref="root">
  <div class="input" :class="{ focus: open }">
    <input :value="modelValue" :placeholder="placeholder" :class="{ mono }" @focus="open = true" @input="$emit('update:modelValue', $event.target.value)" />
    <span v-if="current" class="dim" style="font-size:var(--fs-body)">{{ current.label }}</span>
    <span class="dim" style="cursor:pointer" @mousedown.prevent="open = !open"><Icon name="chev" size="s" /></span>
  </div>
  <div v-if="open" class="dd">
    <div v-if="groupLabel" class="gl">{{ groupLabel }}</div>
    <div v-for="o in options" :key="o.value" class="op" :class="{ dis: o.disabled, on: o.value === modelValue }" @mousedown.prevent="pick(o)">
      <span class="dot"></span><b style="font-weight:600">{{ o.label }}</b><span class="mono">{{ o.value }}</span>
      <span v-if="o.tag" class="chip" style="margin-left:auto">{{ o.tag }}</span><span v-else-if="o.value === modelValue" class="ck"><Icon name="check" size="s" /></span>
    </div>
    <div v-if="!options || !options.length" class="empty">没有可选项，可以直接输入</div>
  </div>
</div>`,
};

export const Stepper = {
  props: { modelValue: Number, min: { type: Number, default: 0 }, max: { type: Number, default: 1e9 }, step: { type: Number, default: 1 } },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    const set = v => emit('update:modelValue', Math.min(props.max, Math.max(props.min, Math.round(Number(v) || props.min))));
    return { set };
  },
  template: `<div class="stepper"><button type="button" @click="set(modelValue - step)">−</button><input :value="modelValue" @change="set($event.target.value)" /><button type="button" @click="set(modelValue + step)">+</button></div>`,
};

// Destructive confirm: impact list + type-the-name
export const DangerDialog = {
  components: { Modal, Icon, Pill },
  props: { show: Boolean, title: String, subject: Object, items: Array, loading: Boolean, confirmName: String, okText: { type: String, default: '永久删除' }, busy: Boolean, note: String },
  emits: ['close', 'confirm'],
  setup(props) {
    const typed = ref('');
    const input = ref(null);
    watch(() => props.show, v => { typed.value = ''; if (v) nextTick(() => setTimeout(() => input.value?.focus(), 60)); });
    const match = computed(() => typed.value === props.confirmName);
    return { typed, match, input };
  },
  template: `
<Modal :show="show" :title="title" icon="trash" danger :width="580" @close="$emit('close')">
  <template #sub><p>此操作<b style="color:var(--red)">不可撤销</b>，请确认下列影响</p></template>
  <div v-if="subject" class="subject n">
    <span class="ico si" style="color:var(--sub)" v-html="$options.icons[subject.icon]"></span>
    <div style="min-width:0"><b>{{ subject.title }}</b><div class="dim" style="font-size:var(--fs-body)">{{ subject.sub }}</div></div>
    <span class="sp"></span><Pill v-if="subject.pill" :tone="subject.pill.tone">{{ subject.pill.text }}</Pill>
  </div>
  <div style="font-size:var(--fs-body);font-weight:600;color:var(--sub);margin:4px 0 2px">执行后将会：</div>
  <div v-if="loading"><div v-for="i in 3" :key="i" class="skel" style="margin:12px 0" :style="{ width: (95 - i * 15) + '%' }"></div></div>
  <div v-else>
    <div v-for="(it, i) in items" :key="i" class="impact"><span class="ii" :class="it.tone"><Icon :name="it.icon" size="xs" /></span><span style="line-height:1.6" v-html="it.html"></span></div>
  </div>
  <div class="field" style="margin-top:14px"><label>请输入名称 <span class="mono" style="background:#fae8e1;color:#b33b24;padding:1px 6px;border-radius:4px">{{ confirmName }}</span> 以确认</label>
    <div class="input" :class="{ ok: match, err: typed && !match }"><input ref="input" v-model="typed" class="mono" spellcheck="false" autocomplete="off" @keydown.enter="match && !busy && $emit('confirm')" />
      <span v-if="match" style="color:var(--ok)"><Icon name="check" size="s" /></span></div>
    <div v-if="match" class="hint ok"><Icon name="check" size="xs" />名称匹配</div>
    <div v-else-if="typed" class="hint err">名称不匹配</div>
  </div>
  <template #footer-left><span class="dim" style="font-size:var(--fs-body)">{{ note || '名称不匹配时按钮保持禁用' }}</span></template>
  <template #footer><button class="btn" @click="$emit('close')">取消</button>
    <button class="btn d" :disabled="!match || busy || loading" @click="$emit('confirm')"><span v-if="busy" class="spin-ring"></span><Icon v-else name="trash" size="s" />{{ okText }}</button></template>
</Modal>`,
  icons: ICONS,
};
