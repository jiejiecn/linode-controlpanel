import { reactive, ref, computed, watch, onMounted, onUnmounted } from 'vue';
import { Icon } from '../ui.js';

export default {
  components: { Icon },
  props: {
    show: Boolean, mode: { type: String, default: 'create' }, pool: Object, region: String, types: { type: Array, default: () => [] },
    saving: Boolean, error: String,
  },
  emits: ['close', 'save'],
  setup(props, { emit }) {
    const form = reactive({ type: '', count: 1, auto: false, min: 1, max: 3, labels: [], taints: [] });
    const localError = ref('');
    const memoryGB = t => { const g = (Number(t?.memory) || 0) / 1024; return Number.isInteger(g) ? g : +g.toFixed(1); };
    const diskGB = t => Math.round((Number(t?.disk) || 0) / 1024);
    const typeMonthly = t => {
      const rp = (t?.regionPrices || []).find(x => x.id === props.region);
      return Number(rp?.monthly ?? t?.priceMonthly ?? 0) || 0;
    };
    const selected = computed(() => props.types.find(t => t.id === form.type));
    const monthly = computed(() => (selected.value ? typeMonthly(selected.value) * (Number(form.count) || 0) : 0));
    const reset = () => {
      localError.value = '';
      if (props.mode === 'edit' && props.pool) {
        const p = props.pool;
        form.type = p.type;
        form.count = p.count;
        form.auto = !!p.autoscaler?.enabled;
        form.min = p.autoscaler?.enabled ? p.autoscaler.min : Math.max(1, p.count);
        form.max = p.autoscaler?.enabled ? p.autoscaler.max : Math.max(p.count, p.count + 1 > 100 ? 100 : p.count + 1);
        form.labels = Object.entries(p.labels || {}).map(([key, value]) => ({ key, value }));
        form.taints = (p.taints || []).map(t => ({ key: t.key, value: t.value, effect: t.effect || 'NoSchedule' }));
      } else {
        const first = props.types.find(t => t.class === 'standard' && /4GB/.test(t.label)) || props.types[0];
        form.type = first?.id || '';
        form.count = 1; form.auto = false; form.min = 1; form.max = 3; form.labels = []; form.taints = [];
      }
    };
    watch(() => props.show, v => { if (v) reset(); }, { immediate: true });
    watch(() => props.pool, () => { if (props.show) reset(); });
    const close = () => { if (!props.saving) emit('close'); };
    const onKey = e => { if (e.key === 'Escape' && props.show) close(); };
    onMounted(() => window.addEventListener('keydown', onKey));
    onUnmounted(() => window.removeEventListener('keydown', onKey));
    const step = n => { const v = Math.max(1, Math.min(100, (Number(form.count) || 1) + n)); form.count = v; if (!form.auto) { form.min = v; form.max = Math.min(100, v + 1); } if (form.auto) { form.min = Math.min(form.min, v); form.max = Math.max(form.max, v); } };
    const addLabel = () => form.labels.push({ key: '', value: '' });
    const addTaint = () => form.taints.push({ key: '', value: '', effect: 'NoSchedule' });
    const submit = () => {
      localError.value = '';
      if (!form.type) localError.value = '请选择节点规格';
      const n = Number(form.count), min = Number(form.min), max = Number(form.max);
      if (!localError.value && (!Number.isInteger(n) || n < 1 || n > 100)) localError.value = '节点数量必须是 1–100 之间的整数';
      if (!localError.value && form.auto && (!Number.isInteger(min) || !Number.isInteger(max) || min < 1 || max < min || max > 100)) localError.value = '自动伸缩范围不正确（1 ≤ 最小值 ≤ 最大值 ≤ 100）';
      if (!localError.value && form.auto && (n < min || n > max)) localError.value = '开启自动伸缩时，节点数量必须在最小与最大值之间';
      const labels = {}, taints = [];
      for (const row of form.labels) {
        if (!row.key.trim() && !row.value.trim()) continue;
        if (!row.key.trim()) { localError.value = '节点标签的 key 不能为空'; break; }
        labels[row.key.trim()] = row.value.trim();
      }
      for (const row of form.taints) {
        if (!row.key.trim() && !row.value.trim()) continue;
        if (!row.key.trim()) { localError.value = '污点的 key 不能为空'; break; }
        taints.push({ key: row.key.trim(), value: row.value.trim(), effect: row.effect || 'NoSchedule' });
      }
      if (localError.value) return;
      emit('save', { type: form.type, count: n, autoscaler: form.auto ? { enabled: true, min, max } : { enabled: false }, labels, taints });
    };
    return { form, localError, memoryGB, diskGB, typeMonthly, selected, monthly, close, step, addLabel, addTaint, submit };
  },
  template: `
<Teleport to="body">
  <div v-if="show" class="lke-app lk-modal-layer" @mousedown.self="close">
    <section class="pool-modal" role="dialog" aria-modal="true">
      <header class="mdl-head">
        <span class="mdl-mark"><Icon name="k8s" /></span>
        <div class="mdl-title">
          <div class="mdl-eyebrow"><i></i>NODE POOL <span>/</span> {{ mode === 'edit' ? 'EDIT POOL' : 'ADD POOL' }}</div>
          <h2>{{ mode === 'edit' ? '编辑节点池' : '添加节点池' }}</h2>
          <p v-if="mode === 'edit'">修改数量、自动伸缩、标签与污点；节点规格不可更改。</p>
          <p v-else>选择节点规格与数量，设置标签和污点；稍后仍可在节点池中修改。</p>
        </div>
        <button type="button" class="mdl-close" @click="close"><Icon name="x" /></button>
      </header>
      <div class="mdl-divider"></div>

      <div class="mdl-sec">
        <div class="mdl-label">节点规格 <small>来自 <span class="mono">/linode/types</span>，价格按当前区域计算</small><span class="r">PLAN SIZE</span></div>
        <div class="plan-picks lk-pool-planpicks">
          <button v-for="t in types" :key="t.id" type="button" class="plan-pick" :class="{ on: form.type === t.id }" :disabled="mode === 'edit' && form.type !== t.id" @click="mode === 'create' && (form.type = t.id)">
            <span class="radio"></span><b>{{ t.label }}</b><span class="spec">{{ t.vcpus }} vCPU · {{ memoryGB(t) }} GB · {{ diskGB(t) }} GB SSD</span><span class="pr">\${{ typeMonthly(t) }}<small>/ 节点 / 月</small></span>
            <span class="ptag">{{ t.class === 'dedicated' ? '专用 CPU' : t.class === 'highmem' ? '高内存' : '共享 CPU' }}</span>
          </button>
        </div>
      </div>

      <div class="mdl-sec">
        <div class="mdl-label">数量与自动伸缩 <small>自动伸缩会在最小与最大节点数之间调整</small><span class="r">CAPACITY</span></div>
        <div class="pool-edit-row">
          <span class="mini-label">节点数</span><div class="stepper"><button type="button" @click="step(-1)">−</button><b>{{ form.count }}</b><button type="button" @click="step(1)">+</button></div>
          <span class="toggle" :class="{ on: form.auto }" role="switch" :aria-checked="form.auto" tabindex="0" @click="form.auto = !form.auto" @keydown.enter.prevent="form.auto = !form.auto"></span><span class="vt">{{ form.auto ? '开启自动伸缩' : '关闭自动伸缩' }}</span>
          <span v-if="form.auto" class="auto-details"><input type="number" class="numfield" v-model.number="form.min" min="1" max="100" aria-label="最少节点数" />最少 <span style="color:#9aada1">–</span> <input type="number" class="numfield" v-model.number="form.max" min="1" max="100" aria-label="最多节点数" />最多</span>
          <span class="rhint">当前 {{ form.count }} 台{{ form.auto ? ' · 自动范围 ' + form.min + '–' + form.max : '' }}</span>
        </div>
      </div>

      <div class="mdl-sec">
        <div class="mdl-label">节点标签 <small>按 key / value 匹配工作负载</small><span class="r">LABELS · {{ form.labels.length }}</span></div>
        <div v-for="(row, i) in form.labels" :key="'l' + i" class="kv-edit">
          <div class="sliminput"><input v-model="row.key" placeholder="key，例如 workload" aria-label="标签 key" /></div>
          <div class="sliminput"><input v-model="row.value" placeholder="value" aria-label="标签 value" /></div>
          <button type="button" class="kv-remove" @click="form.labels.splice(i, 1)"><Icon name="x" /></button>
        </div>
        <div class="kvaddline"><button type="button" class="kvadd" @click="addLabel"><Icon name="plus" />添加标签</button><span class="kvhint">保存时会整组覆盖现有 labels 并原地更新节点。</span></div>
      </div>

      <div class="mdl-sec">
        <div class="mdl-label">节点污点 <small>让节点排斥未配置 toleration 的 Pod</small><span class="r">TAINTS · {{ form.taints.length }}</span></div>
        <div v-for="(row, i) in form.taints" :key="'t' + i" class="kv-edit inputs">
          <div class="sliminput"><input v-model="row.key" placeholder="key" aria-label="污点 key" /></div>
          <div class="sliminput"><input v-model="row.value" placeholder="value" aria-label="污点 value" /></div>
          <div class="sliminput"><select v-model="row.effect" aria-label="污点效果"><option>NoSchedule</option><option>PreferNoSchedule</option><option>NoExecute</option></select></div>
          <button type="button" class="kv-remove" @click="form.taints.splice(i, 1)"><Icon name="x" /></button>
        </div>
        <div class="kvaddline"><button type="button" class="kvadd" @click="addTaint"><Icon name="plus" />添加污点</button><span class="kvhint">效果可选 NoSchedule / PreferNoSchedule / NoExecute；保存时整组覆盖。</span></div>
      </div>

      <div class="mdl-note"><Icon name="info" /><span>标签与污点会原地更新现有节点，不需要回收；但每次保存都会覆盖整组设置。减少数量或删除节点池会删除实际 Linode 并清空本地存储。</span></div>
      <div v-if="localError || error" class="lk-error">{{ localError || error }}</div>
      <footer class="mdl-footer">
        <span class="price">按当前配置 <b>\${{ monthly.toLocaleString() }} / 月</b> · {{ form.count }} 台 × {{ selected?.label || '未选择规格' }}{{ form.auto ? '；自动伸缩最多 ' + form.max + ' 台' : '' }}</span>
        <span class="sp"></span>
        <button type="button" class="btn" :disabled="saving" @click="close">取消</button>
        <button type="button" class="btn primary" :disabled="saving" @click="submit"><span v-if="saving" class="lk-spin"></span><Icon v-else name="check" size="s" />{{ mode === 'edit' ? '保存修改' : '添加节点池' }}</button>
      </footer>
    </section>
  </div>
</Teleport>`,
};

