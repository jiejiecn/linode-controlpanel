import { reactive, ref, computed, nextTick, onMounted, onUnmounted } from 'vue';
import { api, toast } from '../common.js';
import { Icon } from '../ui.js';

const DNS_LABEL = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/;
const DNS_SUBDOMAIN = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?(\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*$/;
const LABEL_NAME = /^[A-Za-z0-9]([-A-Za-z0-9_.]*[A-Za-z0-9])?$/;
const LABEL_VALUE = /^(([A-Za-z0-9][-A-Za-z0-9_.]*)?[A-Za-z0-9])?$/;

function labelKeyProblem(key) {
  if (!key) return '标签 key 不能为空';
  const slash = key.indexOf('/');
  let prefix = '', name = key;
  if (slash >= 0) {
    if (key.indexOf('/', slash + 1) >= 0) return `标签 key「${key}」只能包含一个 /`;
    prefix = key.slice(0, slash); name = key.slice(slash + 1);
    if (!prefix || prefix.length > 253 || !DNS_SUBDOMAIN.test(prefix)) return `标签 key 前缀「${prefix}」需要符合 DNS-1123 子域名规则`;
  }
  if (!name || name.length > 63 || !LABEL_NAME.test(name)) return `标签 key「${key}」格式无效（名称最多 63 个字符）`;
  return '';
}

function labelValueProblem(key, value) {
  if (value.length > 63 || !LABEL_VALUE.test(value)) return `标签「${key || 'key'}」的 value 必须符合 Kubernetes label value 规则（最多 63 个字符）`;
  return '';
}

export default {
  components: { Icon },
  props: { accountId: { type: String, required: true }, clusterId: { type: String, required: true } },
  emits: ['close', 'created'],
  setup(props, { emit }) {
    const form = reactive({ name: '', labels: [] });
    const touched = ref(false), submitting = ref(false), submitError = ref('');
    const nameInput = ref(null);
    const nameProblem = computed(() => {
      const name = form.name;
      if (!name) return '请填写 Namespace 名称';
      if (name.length > 63 || !DNS_LABEL.test(name)) return '名称需要符合 Kubernetes DNS-1123 label 规则（最多 63 个小写字母、数字或 -）';
      return '';
    });
    const showNameProblem = computed(() => (touched.value || form.name.length > 0) && !!nameProblem.value);
    const labelProblems = computed(() => {
      const problems = [], seen = new Set();
      form.labels.forEach((row, index) => {
        const key = row.key, value = row.value;
        if (!key && !value) return;
        const keyProblem = labelKeyProblem(key);
        const valueProblem = labelValueProblem(key, value);
        if (keyProblem) problems.push(`第 ${index + 1} 个标签：${keyProblem}`);
        else if (seen.has(key)) problems.push(`标签 key「${key}」重复`);
        if (valueProblem) problems.push(`第 ${index + 1} 个标签：${valueProblem}`);
        if (key) seen.add(key);
      });
      return problems;
    });
    const errors = computed(() => [nameProblem.value, ...labelProblems.value].filter(Boolean));
    const canSubmit = computed(() => !submitting.value && !errors.value.length);

    function addLabel() { form.labels.push({ key: '', value: '' }); }
    function removeLabel(index) { form.labels.splice(index, 1); }
    function close() { if (!submitting.value) emit('close'); }
    async function submit() {
      submitError.value = '';
      touched.value = true;
      if (submitting.value || errors.value.length) return;
      submitting.value = true;
      try {
        const labels = {};
        for (const row of form.labels) if (row.key) labels[row.key] = row.value;
        const payload = { apiVersion: 'v1', kind: 'Namespace', metadata: { name: form.name, ...(Object.keys(labels).length ? { labels } : {}) } };
        const out = await api(`/kube/${encodeURIComponent(props.accountId)}/${encodeURIComponent(props.clusterId)}/namespaces`, { method: 'POST', body: payload });
        const made = out?.resource || out;
        const name = made?.metadata?.name || form.name;
        toast.push({ type: 'success', title: 'Namespace 已创建', desc: `Namespace ${name} 已加入顶部筛选器` });
        emit('created', made);
      } catch (e) {
        submitError.value = e.message;
      } finally {
        submitting.value = false;
      }
    }
    function onKeydown(event) { if (event.key === 'Escape' && !submitting.value) close(); }
    onMounted(() => { window.addEventListener('keydown', onKeydown); nextTick(() => nameInput.value?.focus()); });
    onUnmounted(() => window.removeEventListener('keydown', onKeydown));
    return { form, touched, submitting, submitError, nameInput, nameProblem, showNameProblem, labelProblems, errors, canSubmit, addLabel, removeLabel, close, submit };
  },
  template: `
<Teleport to="body">
  <div class="lke-app lk-modal-layer" @mousedown.self="close">
    <section class="lk-confirm lk-ns-modal" role="dialog" aria-modal="true" aria-label="创建 Namespace">
      <div class="mdl-eyebrow"><i></i>CREATE <span>/</span> NAMESPACE</div>
      <div class="nsm-head">
        <span class="nsm-mark"><Icon name="layers" /></span>
        <div class="nsm-copy"><h2>创建 Namespace</h2><p>在当前集群中创建命名空间，可用于隔离工作负载、配置和存储。</p></div>
        <button type="button" class="nsm-close" title="关闭" aria-label="关闭创建 Namespace 弹窗" :disabled="submitting" @click="close"><Icon name="x" /></button>
      </div>
      <div class="nsm-field">
        <label class="nsm-fieldhead" for="lk-nsm-name"><b>名称 <em>必填</em></b><small>创建后名称不可修改</small></label>
        <div class="nsm-inputwrap" :class="{ invalid: showNameProblem }"><input id="lk-nsm-name" ref="nameInput" v-model="form.name" type="text" maxlength="63" placeholder="payments-prod" autocomplete="off" spellcheck="false" aria-label="Namespace 名称" :aria-invalid="showNameProblem ? 'true' : 'false'" @blur="touched = true" /><span class="nsm-counter">{{ form.name.length }} / 63</span></div>
        <div class="nsm-help">DNS-1123 label：小写字母、数字与连字符，首尾必须是字母或数字。支持 1–63 个字符。</div>
        <div v-if="showNameProblem" class="nsm-error">{{ nameProblem }}</div>
      </div>
      <div class="nsm-field">
        <div class="nsm-labelhead"><div><b>标签 <em>可选</em></b><small>用于标识和筛选，例如 env / payments</small></div><button type="button" class="nsm-add" :disabled="submitting" @click="addLabel"><Icon name="plus" size="xs" />添加标签</button></div>
        <div v-if="!form.labels.length" class="nsm-empty">尚未添加标签。</div>
        <div v-for="(row, i) in form.labels" :key="i" class="nsm-labelrow">
          <div class="nsm-inputwrap"><input v-model="row.key" type="text" placeholder="key，例如 env" autocomplete="off" spellcheck="false" :aria-label="'第 ' + (i + 1) + ' 个标签 key'" :disabled="submitting" /></div>
          <div class="nsm-inputwrap"><input v-model="row.value" type="text" placeholder="value，例如 payments" autocomplete="off" spellcheck="false" :aria-label="'第 ' + (i + 1) + ' 个标签 value'" :disabled="submitting" /></div>
          <button type="button" class="mini-remove nsm-remove" title="移除标签" :disabled="submitting" @click="removeLabel(i)"><Icon name="x" size="xs" /></button>
        </div>
        <div v-for="(problem, i) in labelProblems" :key="'e' + i" class="nsm-error">{{ problem }}</div>
      </div>
      <div class="nsm-note"><Icon name="info" size="xs" /><span>创建成功后，Namespace 会立即出现在顶部命名空间选择器中。本版本只开放创建，不提供 Namespace 的编辑或删除。</span></div>
      <div v-if="submitError" class="lk-error" role="alert">创建失败：{{ submitError }}</div>
      <div class="lk-foot">
        <span class="nsm-footnote">集群级资源 · 需要 Kubernetes 创建权限</span>
        <button type="button" class="btn" :disabled="submitting" @click="close">取消</button>
        <button type="button" class="btn primary" :disabled="!canSubmit" @click="submit"><span v-if="submitting" class="lk-spin"></span><Icon v-else name="check" size="s" />{{ submitting ? '创建中…' : '创建 Namespace' }}</button>
      </div>
    </section>
  </div>
</Teleport>`,
};
