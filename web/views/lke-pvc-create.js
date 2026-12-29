import { reactive, ref, computed, onMounted } from 'vue';
import { api, toast } from '../common.js';
import { Icon } from '../ui.js';
import { toYaml } from './lke-yaml.js';

const DNS_SUBDOMAIN = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?(\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*$/;
const QUANTITY = /^[1-9]\d*(Ki|Mi|Gi|Ti|Pi|Ei|K|M|G|T|P|E)$/;
const ACCESS_MODES = [
  { value: 'ReadWriteOnce', short: 'RWO', desc: '单节点读写' },
  { value: 'ReadOnlyMany', short: 'ROX', desc: '多节点只读' },
  { value: 'ReadWriteMany', short: 'RWX', desc: '多节点读写' },
  { value: 'ReadWriteOncePod', short: 'RWOP', desc: '仅单个 Pod 读写' },
];

export default {
  components: { Icon },
  props: { accountId: String, clusterId: String, namespaces: { type: Array, default: () => [] }, initialNamespace: { type: String, default: '' } },
  emits: ['close', 'created'],
  setup(props, { emit }) {
    const pickNamespace = () => (props.initialNamespace && props.initialNamespace !== '_all' ? props.initialNamespace : null) || props.namespaces.find(n => n === 'default') || props.namespaces.filter(n => !n.startsWith('kube-'))[0] || props.namespaces[0] || 'default';
    const form = reactive({ name: '', namespace: pickNamespace(), storageClassName: '', capacity: '10Gi', accessModes: ['ReadWriteOnce'] });
    const classes = ref([]), classesLoading = ref(true), classesError = ref('');
    const submitting = ref(false), submitError = ref('');
    const kbase = `/kube/${encodeURIComponent(props.accountId)}/${encodeURIComponent(props.clusterId)}`;

    const selectedClass = computed(() => classes.value.find(c => c.metadata?.name === form.storageClassName) || null);
    const activeNamespace = computed(() => form.namespace === '_all' ? '' : form.namespace);
    const errors = computed(() => {
      const e = [];
      const name = form.name.trim();
      if (!name) e.push('请填写 PVC 名称'); else if (name.length > 253 || !DNS_SUBDOMAIN.test(name)) e.push('PVC 名称需要符合 DNS-1123 规则（小写字母、数字、- 或 .，最多 253 字符）');
      if (!activeNamespace.value) e.push('请选择命名空间');
      if (classesError.value) e.push('StorageClass 加载失败：' + classesError.value);
      else if (!form.storageClassName) e.push('请显式选择一个 StorageClass（集群可能没有默认 StorageClass）');
      else if (!classes.value.some(c => c.metadata?.name === form.storageClassName)) e.push('所选 StorageClass 不存在，请重新选择');
      const cap = form.capacity.trim();
      if (!cap) e.push('请填写容量'); else if (!QUANTITY.test(cap)) e.push('容量必须为正整数并带单位，例如 10Gi、500Mi（支持 Ki/Mi/Gi/Ti/Pi/Ei 或 K/M/G/T/P/E）');
      if (!form.accessModes.length) e.push('至少选择一种访问模式');
      return e;
    });
    const manifest = computed(() => {
      const spec = {
        accessModes: [...form.accessModes],
        ...(form.storageClassName ? { storageClassName: form.storageClassName } : {}),
        resources: { requests: { storage: form.capacity.trim() } },
        volumeMode: 'Filesystem',
      };
      return { apiVersion: 'v1', kind: 'PersistentVolumeClaim', metadata: { name: form.name.trim(), namespace: form.namespace || 'default' }, spec };
    });
    const yamlText = computed(() => toYaml(manifest.value));
    const canSubmit = computed(() => !submitting.value && !classesLoading.value && !errors.value.length);

    async function loadStorageClasses() {
      classesLoading.value = true; classesError.value = '';
      try {
        const r = await api(kbase + '/storageclasses');
        classes.value = (Array.isArray(r.items) ? r.items : []).filter(c => c?.metadata?.name).slice().sort((a, b) => String(a.metadata.name).localeCompare(String(b.metadata.name)));
        if (form.storageClassName && !classes.value.some(c => c.metadata.name === form.storageClassName)) form.storageClassName = '';
      } catch (e) { classes.value = []; classesError.value = e.message; }
      finally { classesLoading.value = false; }
    }
    async function submit() {
      submitError.value = '';
      if (submitting.value) return;
      if (errors.value.length) { submitError.value = errors.value[0]; return; }
      submitting.value = true;
      try {
        const body = manifest.value;
        const ns = body.metadata.namespace;
        const out = await api(`${kbase}/pvc?namespace=${encodeURIComponent(ns)}`, { method: 'POST', body });
        const made = out.resource || out;
        const phase = made?.status?.phase || 'Pending';
        toast.push({ type: 'success', title: 'PVC 已创建', desc: `${ns}/${body.metadata.name} · ${body.spec.storageClassName} · ${body.spec.resources.requests.storage} · 当前状态 ${phase}${phase === 'Bound' ? '' : '（等待 StorageClass 供给/绑定，请稍后刷新查看）'}`, ttl: 6500 });
        emit('created', made);
      } catch (e) { submitError.value = e.message; }
      finally { submitting.value = false; }
    }
    onMounted(loadStorageClasses);

    return { form, namespaces: computed(() => props.namespaces), classes, classesLoading, classesError, submitting, submitError, errors, manifest, yamlText, selectedClass, activeNamespace, accessModeOptions: ACCESS_MODES, canSubmit, loadStorageClasses, submit, close: () => emit('close') };
  },
  template: `
<div class="exp-backline">
  <button type="button" class="backb" title="返回 PVC" @click="$emit('close')"><Icon name="back" /></button>
  <header class="exp-head">
    <div><h1>创建 PVC</h1></div>
  </header>
</div>
<div class="dep-create-grid">
  <section class="card dep-form-card">
    <div class="dep-sec">
      <div class="dep-sec-head"><span class="sno">01</span><b>基本信息</b></div>
      <div class="form-stack">
        <div class="form-row"><div class="form-label"><b>PVC 名称</b><small>DNS-1123 subdomain</small></div><div class="input"><input v-model="form.name" maxlength="253" placeholder="data-volume" autocomplete="off" spellcheck="false" aria-label="PVC 名称" /><span class="counter">{{ form.name.length }} / 253</span></div></div>
        <div class="form-row"><div class="form-label"><b>命名空间</b></div><div class="input"><select v-model="form.namespace" class="lk-inline-select" aria-label="命名空间" :disabled="submitting"><option v-for="n in namespaces" :key="n" :value="n">{{ n }}</option></select><Icon name="chev" class="caret" size="xs" /></div></div>
      </div>
    </div>
    <div class="dep-sec">
      <div class="dep-sec-head"><span class="sno">02</span><b>StorageClass</b></div>
      <div class="form-stack">
        <div class="form-row"><div class="form-label"><b>StorageClass</b></div><div>
          <div class="input"><select v-model="form.storageClassName" class="lk-inline-select" aria-label="StorageClass" :disabled="classesLoading || submitting || !classes.length"><option value="">{{ classesLoading ? '正在读取 StorageClass…' : (classes.length ? '请选择 StorageClass（必选）' : '当前集群没有可用 StorageClass') }}</option><option v-for="c in classes" :key="c.metadata.name" :value="c.metadata.name">{{ c.metadata.name }}</option></select><Icon name="chev" class="caret" size="xs" /></div>
          <div v-if="classesError" class="lk-error">无法读取 StorageClass：{{ classesError }} <button type="button" class="btn" style="margin-left:6px" @click="loadStorageClasses">重试</button></div>
          <div v-else-if="!classesLoading && !classes.length" class="callout warn" style="margin-top:8px"><Icon name="alert" size="xs" /><span><b>当前集群没有可用的 StorageClass。</b> 请先创建 StorageClass，再回来创建 PVC。</span></div>
          <div v-if="selectedClass" class="resource-grid pvc-sc-grid" style="margin-top:8px">
            <div class="resource-cell"><small>Provisioner</small><div class="rv">{{ selectedClass.provisioner || '—' }}</div></div>
            <div class="resource-cell"><small>回收策略</small><div class="rv">{{ selectedClass.reclaimPolicy || 'Delete' }}</div></div>
            <div class="resource-cell"><small>绑定模式</small><div class="rv">{{ selectedClass.volumeBindingMode || 'Immediate' }}</div></div>
            <div class="resource-cell"><small>允许扩容</small><div class="rv">{{ selectedClass.allowVolumeExpansion ? '是' : '否' }}</div></div>
          </div>
          <div v-if="selectedClass?.volumeBindingMode === 'WaitForFirstConsumer'" class="callout info" style="margin-top:8px"><Icon name="info" size="xs" /><span>该 StorageClass 使用 <b>WaitForFirstConsumer</b>：PVC 创建后会保持 Pending，直到有 Pod 调度并引用它，才会真正供给并绑定存储卷。</span></div>
          <div v-if="selectedClass && selectedClass.reclaimPolicy === 'Retain'" class="callout warn" style="margin-top:8px"><Icon name="alert" size="xs" /><span>该 StorageClass 的回收策略为 <b>Retain</b>：删除 PVC 后 PV 与底层 Linode 块存储可能仍保留并继续计费，请先确认数据与费用影响。</span></div>
        </div></div>
      </div>
    </div>
    <div class="dep-sec">
      <div class="dep-sec-head"><span class="sno">03</span><b>访问模式与容量</b></div>
      <div class="form-stack">
        <div class="form-row"><div class="form-label"><b>访问模式</b></div><div>
          <div class="pvc-modes"><label v-for="m in accessModeOptions" :key="m.value" class="pvc-mode" :class="{ on: form.accessModes.includes(m.value) }"><input type="checkbox" :value="m.value" v-model="form.accessModes" :aria-label="'访问模式 ' + m.value" /><span><b>{{ m.value }} <em>{{ m.short }}</em></b><small>{{ m.desc }}</small></span></label></div>
          <div class="callout info" style="margin-top:8px"><Icon name="info" size="xs" /><span>若选择的访问模式不被 StorageClass / CSI 支持，PVC 会保持 Pending。LKE Block Storage 通常只支持 ReadWriteOnce；多节点读写需要文件存储类。</span></div>
        </div></div>
        <div class="form-row"><div class="form-label"><b>容量</b></div><div>
          <div class="inline2 tight"><div class="input"><input v-model="form.capacity" placeholder="10Gi" maxlength="20" autocomplete="off" spellcheck="false" aria-label="容量" /><span class="hintin">storage</span></div><div class="pvc-cap-hint">正整数 + 单位，例如 10Gi、500Mi、1Ti</div></div>
        </div></div>
      </div>
      <div v-if="errors.length" class="lk-error">请修正：{{ errors[0] }}{{ errors.length > 1 ? '（共 ' + errors.length + ' 项）' : '' }}</div>
      <div v-if="submitError" class="lk-error">创建失败：{{ submitError }}</div>
    </div>
  </section>
  <aside class="card dep-yaml-card">
    <div class="dep-yml-head"><span class="sum-mark"><Icon name="disk" /></span><div><h3>YAML 预览</h3></div></div>
    <div class="codebox"><div class="codehead"><span class="dot"></span>pvc.yaml</div><pre>{{ yamlText }}</pre></div>
    <div class="dep-yml-actions"><button type="button" class="btn" :disabled="submitting" @click="$emit('close')">取消</button><button type="button" class="btn primary" :disabled="!canSubmit" @click="submit"><span v-if="submitting" class="lk-spin"></span><Icon v-else name="check" size="s" />{{ submitting ? '创建中…' : '创建 PVC' }}</button></div>
  </aside>
</div>`,
};
