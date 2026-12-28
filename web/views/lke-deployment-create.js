import { reactive, ref, computed, watch } from 'vue';
import { api, toast } from '../common.js';
import { Icon } from '../ui.js';
import LkeConfirm from './lke-confirm.js';
import { toYaml } from './lke-yaml.js';
import { decodeYamlBytes, yamlFileProblem, inspectDeploymentYaml } from './lke-yaml-import.js';

const DNS_SUB = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?(\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*$/;
const DNS_LABEL = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/;
const QTY = /^(\d+(\.\d+)?)(m|Ki|Mi|Gi|Ti|K|M|G|T)?$/;
export default {
  components: { Icon, LkeConfirm },
  props: { accountId: String, clusterId: String, namespaces: { type: Array, default: () => [] }, initialNamespace: { type: String, default: '' } },
  emits: ['close', 'created'],
  setup(props, { emit }) {
    const pickNamespace = () => (props.initialNamespace && props.initialNamespace !== '_all' ? props.initialNamespace : null) || props.namespaces.find(n => n === 'default') || props.namespaces.filter(n => !n.startsWith('kube-'))[0] || props.namespaces[0] || 'default';
    const form = reactive({ name: '', namespace: pickNamespace(), replicas: 3, labels: [{ key: 'app', value: '' }], cname: 'app', image: 'ghcr.io/acme/api:v2.4.1', env: [{ key: '', value: '' }], ports: [{ name: 'http', port: 8080, protocol: 'TCP' }], reqCpu: '100m', reqMem: '128Mi', limCpu: '500m', limMem: '512Mi', strategy: 'RollingUpdate', paused: false });
    const submitting = ref(false), submitError = ref('');
    const mode = ref('form'), pendingMode = ref('');
    const fileInput = ref(null);
    const yamlText = ref(''), yamlOriginal = ref(''), yamlFileName = ref(''), yamlFileSize = ref(0);
    const yamlFileError = ref(''), yamlReading = ref(false), yamlDragOver = ref(false);
    const activeNamespace = computed(() => form.namespace === '_all' ? 'default' : form.namespace);
    const effectiveLabels = computed(() => {
      const out = {};
      for (const row of form.labels) { const k = row.key.trim(); if (k && k !== 'app') out[k] = row.value.trim(); }
      const appRow = form.labels.find(r => r.key.trim() === 'app');
      out.app = (appRow?.value || '').trim() || form.name.trim() || 'app';
      return out;
    });
    const errors = computed(() => {
      const e = [];
      const name = form.name.trim();
      if (!name) e.push('请填写 Deployment 名称');
      else if (name.length > 253 || !DNS_SUB.test(name)) e.push('名称需要符合 Kubernetes DNS-1123 子域名规则（小写字母、数字、-、.）');
      if (!activeNamespace.value) e.push('请选择命名空间');
      if (!Number.isInteger(form.replicas) || form.replicas < 0 || form.replicas > 1000) e.push('副本数必须是 0–1000 的整数');
      if (!form.image.trim()) e.push('请填写容器镜像');
      else if (/\s/.test(form.image.trim())) e.push('容器镜像不能包含空白字符');
      const cn = (form.cname || name).trim();
      if (!cn || cn.length > 63 || !DNS_LABEL.test(cn)) e.push('容器名称需要符合 DNS-1123 label 规则（最多 63 个字符）');
      for (const row of form.labels) {
        const k = row.key.trim(); if (!k) { if (row.value.trim()) e.push('标签的 key 不能为空'); continue; }
        if (!/^([a-z0-9]([-a-z0-9.]*[a-z0-9])?\/)?[A-Za-z0-9]([-A-Za-z0-9_.]*[A-Za-z0-9])?$/.test(k)) e.push(`标签 key「${k}」格式无效`);
        if (row.value.trim().length > 63) e.push(`标签「${k}」的 value 不能超过 63 个字符`);
      }
      const portNames = new Set();
      form.ports.forEach((p, i) => {
        const n = p.name.trim(); if (n) { if (!DNS_LABEL.test(n) || n.length > 15) e.push(`第 ${i + 1} 个端口名称无效（最多 15 个小写字母、数字或 -）`); if (portNames.has(n)) e.push(`端口名称「${n}」重复`); portNames.add(n); }
        const num = Number(p.port); if (!Number.isInteger(num) || num < 1 || num > 65535) e.push(`第 ${i + 1} 个容器端口必须是 1–65535`);
      });
      form.env.forEach((row, i) => {
        if (!row.key.trim() && !row.value.trim()) return;
        if (!row.key.trim()) e.push(`第 ${i + 1} 个环境变量缺少名称`);
        else if (!/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(row.key.trim())) e.push(`环境变量名「${row.key.trim()}」格式无效`);
      });
      for (const [label, val] of [['requests.cpu', form.reqCpu], ['requests.memory', form.reqMem], ['limits.cpu', form.limCpu], ['limits.memory', form.limMem]]) {
        if (val.trim() && !QTY.test(val.trim())) e.push(`${label} 的资源数量格式无效（例如 100m、128Mi）`);
      }
      return e;
    });
    const manifest = computed(() => {
      const requests = {}, limits = {};
      if (form.reqCpu.trim()) requests.cpu = form.reqCpu.trim();
      if (form.reqMem.trim()) requests.memory = form.reqMem.trim();
      if (form.limCpu.trim()) limits.cpu = form.limCpu.trim();
      if (form.limMem.trim()) limits.memory = form.limMem.trim();
      const container = { name: (form.cname || form.name || 'app').trim(), image: form.image.trim() || 'image:tag', ...(form.ports.length ? { ports: form.ports.map(p => ({ ...(p.name.trim() ? { name: p.name.trim() } : {}), containerPort: Number(p.port) || 0, protocol: p.protocol || 'TCP' })) } : {}), ...(form.env.some(e => e.key.trim()) ? { env: form.env.filter(e => e.key.trim()).map(e => ({ name: e.key.trim(), value: e.value })) } : {}), ...(Object.keys(requests).length || Object.keys(limits).length ? { resources: { ...(Object.keys(requests).length ? { requests } : {}), ...(Object.keys(limits).length ? { limits } : {}) } } : {}) };
      const name = form.name.trim() || 'deployment';
      return { apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name, namespace: activeNamespace.value, labels: { ...effectiveLabels.value } }, spec: { replicas: Number(form.replicas) || 0, selector: { matchLabels: { app: effectiveLabels.value.app } }, strategy: form.strategy === 'Recreate' ? { type: 'Recreate' } : { type: 'RollingUpdate', rollingUpdate: { maxSurge: '25%', maxUnavailable: '25%' } }, template: { metadata: { labels: { ...effectiveLabels.value } }, spec: { containers: [container] } } } };
    });
    const formYaml = computed(() => toYaml(manifest.value));
    const yamlCheck = computed(() => {
      if (!yamlText.value.trim()) return { ok: false, empty: true, error: '请选择 YAML 文件或粘贴 Deployment 清单。' };
      try {
        const checked = inspectDeploymentYaml(yamlText.value, { namespaces: props.namespaces, selectedNamespace: props.initialNamespace });
        return { ok: true, empty: false, error: '', ...checked };
      } catch (e) {
        return { ok: false, empty: false, error: e.message, code: e.code || '' };
      }
    });
    const importSummary = computed(() => (yamlCheck.value.ok ? yamlCheck.value.summary : null));
    const importError = computed(() => (yamlCheck.value.ok ? '' : yamlCheck.value.error));
    const yamlEdited = computed(() => !!yamlFileName.value && yamlText.value !== yamlOriginal.value);
    const yamlDirty = computed(() => !!yamlFileName.value || yamlText.value.length > 0);
    const yamlTargetLine = computed(() => {
      const summary = importSummary.value;
      if (!summary) return '上传或粘贴单份 Deployment YAML';
      return summary.namespace + ' · apps/v1' + (yamlFileName.value ? ' · ' + yamlFileName.value : '');
    });
    const formatFileSize = bytes => bytes < 1024 ? bytes + ' B' : (bytes / 1024).toFixed(bytes >= 10240 ? 0 : 1) + ' KB';
    watch(yamlText, () => { submitError.value = ''; });
    function resetYamlDraft() {
      yamlText.value = ''; yamlOriginal.value = ''; yamlFileName.value = ''; yamlFileSize.value = 0;
      yamlFileError.value = ''; yamlReading.value = false; yamlDragOver.value = false;
      if (fileInput.value) fileInput.value.value = '';
    }
    function chooseMode(next) {
      if (next === mode.value || submitting.value || yamlReading.value) return;
      submitError.value = '';
      if (mode.value === 'yaml' && next === 'form') {
        if (yamlDirty.value) { pendingMode.value = 'form'; return; }
        resetYamlDraft();
      }
      mode.value = next;
    }
    function confirmModeSwitch() {
      const next = pendingMode.value; pendingMode.value = '';
      if (next === 'form') resetYamlDraft();
      if (next) mode.value = next;
      submitError.value = '';
    }
    function openYamlPicker() {
      if (submitting.value || yamlReading.value) return;
      yamlFileError.value = '';
      fileInput.value?.click();
    }
    async function loadYamlFile(file) {
      if (submitting.value || yamlReading.value) return;
      const problem = yamlFileProblem(file);
      if (problem) { yamlFileError.value = problem; return; }
      yamlReading.value = true; yamlFileError.value = ''; submitError.value = '';
      try {
        const buffer = await file.arrayBuffer();
        const text = decodeYamlBytes(buffer);
        yamlText.value = text; yamlOriginal.value = text;
        yamlFileName.value = file.name; yamlFileSize.value = file.size;
      } catch (e) {
        yamlFileError.value = '读取失败：' + e.message;
      } finally {
        yamlReading.value = false;
        if (fileInput.value) fileInput.value.value = '';
      }
    }
    function onYamlPick(event) {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (file) loadYamlFile(file);
    }
    function onYamlDrop(event) {
      yamlDragOver.value = false;
      if (submitting.value || yamlReading.value) return;
      const files = event.dataTransfer?.files || [];
      if (files.length !== 1) { yamlFileError.value = '一次只能导入一个 YAML 文件'; return; }
      loadYamlFile(files[0]);
    }
    function removeYamlFile() {
      if (submitting.value) return;
      resetYamlDraft();
      submitError.value = '';
    }
    function step(d) { form.replicas = Math.max(0, Math.min(1000, Number(form.replicas || 0) + d)); }
    const addLabel = () => form.labels.push({ key: '', value: '' });
    const removeLabel = i => { if (form.labels[i].key.trim() === 'app' && form.labels.length === 1) form.labels[i].value = ''; else form.labels.splice(i, 1); };
    const addEnv = () => form.env.push({ key: '', value: '' });
    const addPort = () => form.ports.push({ name: '', port: 8080, protocol: 'TCP' });
    async function submit() {
      submitError.value = '';
      if (mode.value === 'yaml') {
        if (submitting.value || yamlReading.value) return;
        const check = yamlCheck.value;
        if (!check.ok) { submitError.value = check.error || '请先上传或填写 Deployment YAML'; return; }
        const body = check.manifest;
        const ns = check.summary.namespace;
        submitting.value = true;
        try {
          const out = await api(`/kube/${encodeURIComponent(props.accountId)}/${encodeURIComponent(props.clusterId)}/deployments?namespace=${encodeURIComponent(ns)}`, { method: 'POST', body });
          const made = out.resource || out;
          const replicas = made?.spec?.replicas ?? body.spec?.replicas ?? 1;
          toast.push({ type: 'success', title: 'Deployment 已创建', desc: `${ns}/${body.metadata.name} · ${replicas} 个期望副本`, ttl: 6000 });
          emit('created', made);
        } catch (e) { submitError.value = e.message; }
        finally { submitting.value = false; }
        return;
      }
      if (errors.value.length) { submitError.value = errors.value[0]; return; }
      if (submitting.value) return;
      submitting.value = true;
      try {
        const out = await api(`/kube/${encodeURIComponent(props.accountId)}/${encodeURIComponent(props.clusterId)}/deployments?namespace=${encodeURIComponent(activeNamespace.value)}`, { method: 'POST', body: manifest.value });
        toast.push({ type: 'success', title: 'Deployment 已创建', desc: `${manifest.value.metadata.namespace}/${manifest.value.metadata.name} · ${manifest.value.spec.replicas} 个期望副本` });
        emit('created', out.resource || out);
      } catch (e) { submitError.value = e.message; }
      finally { submitting.value = false; }
    }
    return { form, mode, pendingMode, submitting, submitError, errors, effectiveLabels, manifest, formYaml, yamlText, yamlCheck, importSummary, importError, yamlEdited, yamlFileError, yamlReading, yamlDragOver, yamlFileName, yamlFileSize, yamlTargetLine, fileInput, step, addLabel, removeLabel, addEnv, addPort, submit, chooseMode, confirmModeSwitch, openYamlPicker, onYamlPick, onYamlDrop, removeYamlFile, formatFileSize, close: () => emit('close'), activeNamespace };
  },
  template: `
<div class="exp-backline">
  <button type="button" class="backb" title="返回 Deployments" @click="$emit('close')"><Icon name="back" /></button>
  <header class="exp-head">
    <div><div class="eyebrow"><i></i>KUBERNETES <span class="slash">/</span> WORKLOADS <span class="slash">/</span> DEPLOYMENTS <span class="slash">/</span> CREATE</div><h1>创建 Deployment</h1><p v-if="mode === 'form'">定义副本、容器镜像、端口与环境变量；右侧 YAML 随表单实时生成，提交前由服务端校验。</p><p v-else>上传或编辑单份 Deployment YAML；命名空间以清单或当前选择为准，校验通过后由服务端创建。</p></div>
    <div class="head-actions"><span class="pill gray">apps/v1</span><template v-if="mode === 'form'"><span v-if="!errors.length" class="pill ok"><i></i>配置有效</span><span v-else class="pill warn"><i></i>{{ errors.length }} 项待修正</span></template><template v-else><span v-if="yamlCheck.empty" class="pill gray"><i></i>等待 YAML</span><span v-else-if="!yamlCheck.ok" class="pill warn"><i></i>YAML 待修正</span><span v-else class="pill ok"><i></i>格式有效 · 1 个 Deployment</span></template></div>
  </header>
</div>
<div class="dep-modebar">
  <div class="seg dep-mode-tabs" role="tablist" aria-label="Deployment 创建方式">
    <button type="button" role="tab" :aria-selected="mode === 'form'" :class="{ on: mode === 'form' }" :disabled="submitting || yamlReading" @click="chooseMode('form')">表单创建</button>
    <button type="button" role="tab" :aria-selected="mode === 'yaml'" :class="{ on: mode === 'yaml' }" :disabled="submitting || yamlReading" @click="chooseMode('yaml')">上传 YAML</button>
  </div>
  <span v-if="mode === 'yaml'" class="dep-mode-hint">{{ yamlCheck.ok ? (yamlFileName ? '已从文件载入 · 可在右侧继续编辑' : '可直接在右侧编辑 YAML') : '选择或拖入 YAML 文件，支持 .yaml / .yml' }}</span>
</div>
<div class="dep-create-grid">
  <section v-if="mode === 'form'" class="card dep-form-card">
    <div class="dep-sec">
      <div class="dep-sec-head"><span class="sno">01</span><b>基本信息</b><small>名称、命名空间与副本</small><span class="rt">METADATA</span></div>
      <div class="form-stack">
        <div class="form-row"><div class="form-label"><b>名称与命名空间</b><small>创建后名称不可修改</small></div><div class="inline2"><div class="input"><input v-model="form.name" maxlength="253" placeholder="api-gateway" autocomplete="off" aria-label="Deployment 名称" /><span class="counter">{{ form.name.length }} / 253</span></div><div class="input"><select v-model="form.namespace" class="lk-inline-select" aria-label="命名空间"><option v-for="n in namespaces" :key="n" :value="n">{{ n }}</option></select><Icon name="chev" class="caret" size="xs" /></div></div></div>
        <div class="form-row"><div class="form-label"><b>副本数</b><small>spec.replicas</small></div><div class="replicas-line"><div class="stepper"><button type="button" @click="step(-1)">−</button><input type="number" v-model.number="form.replicas" min="0" max="1000" aria-label="副本数" /><button type="button" @click="step(1)">+</button></div><span class="hint">期望副本数；设为 0 会停止所有 Pod，但保留 Deployment。</span></div></div>
        <div class="form-row"><div class="form-label"><b>Pod 标签</b><small>必须匹配 selector</small></div><div><div v-for="(row, i) in form.labels" :key="i" class="lk-kvrow"><div class="input"><input v-model="row.key" placeholder="key（例如 app）" aria-label="Pod 标签 key" /></div><div class="input"><input v-model="row.value" :placeholder="row.key === 'app' ? '默认与 Deployment 名称相同' : 'value'" aria-label="Pod 标签 value" /></div><button type="button" class="mini-remove" title="移除标签" @click="removeLabel(i)"><Icon name="x" size="xs" /></button></div><button type="button" class="add-inline" @click="addLabel"><Icon name="plus" size="xs" />添加标签</button><div class="form-hint">selector 固定使用 app={{ effectiveLabels.app }}，与 Pod template labels 自动匹配。</div></div></div>
      </div>
    </div>
    <div class="dep-sec">
      <div class="dep-sec-head"><span class="sno">02</span><b>容器</b><small>镜像、端口、环境变量与资源</small><span class="rt">POD TEMPLATE · 1 CONTAINER</span></div>
      <div class="container-block">
        <div class="container-top"><span class="cn">01</span><b>容器 · {{ form.cname || form.name || 'app' }}</b><span class="rt">containers[0]</span></div>
        <div class="cf-row"><label>容器名称</label><div class="input"><input v-model="form.cname" maxlength="63" placeholder="app" autocomplete="off" aria-label="容器名称" /></div></div>
        <div class="cf-row"><label>容器镜像</label><div class="input"><input v-model="form.image" placeholder="ghcr.io/acme/api:v2.4.1" autocomplete="off" spellcheck="false" aria-label="容器镜像" /></div></div>
        <div class="cf-row"><label>容器端口</label><div><div v-for="(p, i) in form.ports" :key="i" class="port-row"><div class="input"><input v-model="p.name" placeholder="http" maxlength="15" aria-label="端口名称" /></div><div class="input"><input type="number" v-model.number="p.port" min="1" max="65535" aria-label="容器端口" /><span class="hintin">port</span></div><div class="input"><select v-model="p.protocol" class="lk-inline-select" aria-label="端口协议"><option>TCP</option><option>UDP</option><option>SCTP</option></select><Icon name="chev" class="caret" size="xs" /></div><button type="button" class="mini-remove" title="移除端口" @click="form.ports.splice(i, 1)"><Icon name="x" size="xs" /></button></div><button type="button" class="add-inline" @click="addPort"><Icon name="plus" size="xs" />添加容器端口</button></div></div>
        <div class="cf-row"><label>环境变量</label><div><div v-for="(row, i) in form.env" :key="i" class="env-row"><div class="input"><input v-model="row.key" placeholder="DB_HOST" aria-label="环境变量名" /></div><div class="input"><input v-model="row.value" placeholder="value" aria-label="环境变量值" /></div><button type="button" class="mini-remove" title="移除环境变量" @click="form.env.splice(i, 1)"><Icon name="x" size="xs" /></button></div><button type="button" class="add-inline" @click="addEnv"><Icon name="plus" size="xs" />添加环境变量</button></div></div>
        <div class="cf-row"><label>资源 requests / limits</label><div class="resource-grid"><div class="resource-cell"><small>REQUESTS · CPU</small><div class="rv"><input v-model="form.reqCpu" aria-label="CPU requests" /> <span>核</span></div></div><div class="resource-cell"><small>REQUESTS · MEMORY</small><div class="rv"><input v-model="form.reqMem" aria-label="内存 requests" /> <span>MiB</span></div></div><div class="resource-cell"><small>LIMITS · CPU</small><div class="rv"><input v-model="form.limCpu" aria-label="CPU limits" /> <span>核</span></div></div><div class="resource-cell"><small>LIMITS · MEMORY</small><div class="rv"><input v-model="form.limMem" aria-label="内存 limits" /> <span>MiB</span></div></div></div></div>
      </div>
    </div>
    <div class="dep-sec">
      <div class="dep-sec-head"><span class="sno">03</span><b>更新策略</b><small>决定新版本 Pod 如何替换旧版本</small><span class="rt">STRATEGY</span></div>
      <div class="choice-row"><button type="button" class="acct-pick" :class="{ on: form.strategy === 'RollingUpdate' }" @click="form.strategy = 'RollingUpdate'"><span class="ad" style="background:#1e7f66">R</span><span><b>RollingUpdate · 滚动更新</b><small>maxSurge 25% · maxUnavailable 25%</small></span><span class="rad"></span></button><button type="button" class="acct-pick" :class="{ on: form.strategy === 'Recreate' }" @click="form.strategy = 'Recreate'"><span class="ad" style="background:#929f99">C</span><span><b>Recreate · 先停后启</b><small>删除全部旧 Pod 后再创建新版本</small></span><span class="rad"></span></button></div>
      <div v-if="errors.length" class="lk-error">请修正：{{ errors[0] }}{{ errors.length > 1 ? '（共 ' + errors.length + ' 项）' : '' }}</div>
      <div v-if="submitError" class="lk-error">创建失败：{{ submitError }}</div>
    </div>
  </section>
  <section v-else class="card dep-form-card dep-import-card">
    <div class="dep-sec">
      <div class="dep-sec-head"><span class="sno">01</span><b>选择 YAML 文件</b><small>导入单份 Deployment 清单</small><span class="rt">YAML IMPORT</span></div>
      <button type="button" class="dep-yaml-drop" :class="{ over: yamlDragOver, busy: yamlReading || submitting }" :disabled="yamlReading || submitting" aria-label="选择或拖入 Deployment YAML 文件" @click="openYamlPicker" @dragenter.prevent="yamlDragOver = true" @dragover.prevent="yamlDragOver = true" @dragleave.prevent="yamlDragOver = false" @drop.prevent="onYamlDrop">
        <span class="dep-drop-ic"><Icon name="upload" /></span>
        <b>{{ yamlReading ? '正在读取文件…' : '拖拽 YAML 文件到这里，或 点击选择文件' }}</b>
        <small>支持 .yaml / .yml · 单文件 · 最大 256 KB · UTF-8</small>
      </button>
      <input ref="fileInput" class="dep-yaml-input" type="file" accept=".yaml,.yml,application/yaml,text/yaml" aria-label="选择 YAML 文件" @change="onYamlPick" />
      <div v-if="yamlFileError" class="lk-error" role="alert">{{ yamlFileError }}</div>
      <div v-if="yamlFileName" class="dep-yaml-file">
        <span class="dep-file-ic"><Icon name="file" /></span>
        <div class="dep-file-copy"><b>{{ yamlFileName }}</b><small>{{ formatFileSize(yamlFileSize) }} · 读取完成 · UTF-8</small></div>
        <span class="pill ok"><i></i>{{ yamlEdited ? '已修改' : '已载入' }}</span>
        <button type="button" class="btn sm" :disabled="submitting" @click="openYamlPicker">重新选择</button>
        <button type="button" class="mini-remove" title="移除 YAML 草稿" aria-label="移除 YAML 草稿" :disabled="submitting" @click="removeYamlFile"><Icon name="x" size="xs" /></button>
      </div>
    </div>
    <div class="dep-sec">
      <div class="dep-sec-head"><span class="sno">02</span><b>校验结果</b><small>语法、资源类型与目标命名空间</small><span class="rt">VALIDATION</span></div>
      <div v-if="yamlCheck.ok" class="dep-import-ok">
        <div class="dep-import-okline"><b>可以创建</b><span class="pill ok"><i></i>格式有效</span><small>YAML 语法与对象字段通过</small></div>
        <div class="resource-grid dep-import-summary">
          <div class="resource-cell"><small>KIND</small><div class="rv">Deployment · apps/v1</div></div>
          <div class="resource-cell"><small>对象</small><div class="rv">{{ importSummary.name }}</div></div>
          <div class="resource-cell"><small>目标命名空间</small><div class="rv">{{ importSummary.namespace }} <span>{{ importSummary.namespaceLabel }}</span></div></div>
          <div class="resource-cell"><small>工作负载</small><div class="rv">{{ importSummary.replicas }} 个副本 · {{ importSummary.containers }} 个容器</div></div>
        </div>
      </div>
      <div v-else-if="yamlCheck.empty" class="callout info dep-import-note"><Icon name="info" size="xs" /><span>尚未导入 YAML。选择文件后会自动校验，也可以在右侧直接粘贴清单。</span></div>
      <div v-else class="lk-error" role="alert">YAML 校验失败：{{ importError }}</div>
    </div>
    <div v-if="importSummary?.namespaceNotice" class="callout warn dep-import-namespace-note"><Icon name="alert" size="xs" /><span>{{ importSummary.namespaceNotice }}</span></div>
    <div class="callout info dep-import-note"><Icon name="info" size="xs" /><span><b>导入范围：</b>一次只处理一个 Deployment 文档；List、多文档和其他 kind 会被拒绝。YAML 内容直接提交，不映射回表单，readinessProbe、envFrom 等高级字段会保留。</span></div>
  </section>
  <aside v-if="mode === 'form'" class="card dep-yaml-card">
    <div class="dep-yml-head"><span class="sum-mark"><Icon name="grid" /></span><div><div class="eyebrow" style="font-size:var(--fs-caption)"><i></i>DEPLOYMENT MANIFEST <span class="slash">/</span> PREVIEW</div><h3>{{ form.name.trim() || 'deployment' }}</h3><p>namespace {{ activeNamespace }} · apps/v1 · 由服务端校验后创建</p></div><span class="pill" :class="errors.length ? 'warn' : 'ok'" style="margin-left:auto"><i></i>{{ errors.length ? '待修正' : '可创建' }}</span></div>
    <div class="dep-yml-meta"><span class="pill blue">{{ form.replicas }} 个副本</span><span class="pill gray">1 个容器</span><span v-if="form.ports.length" class="pill gray">端口 {{ form.ports[0].port }}/{{ form.ports[0].protocol }}</span><span class="pill gray">{{ form.env.filter(e => e.key.trim()).length }} 个环境变量</span></div>
    <div class="codebox"><div class="codehead"><span class="dot"></span>deployment.yaml<span class="r">YAML · SYNCED TO FORM</span></div><pre>{{ formYaml }}</pre></div>
    <div class="dep-yml-actions"><button type="button" class="btn" :disabled="submitting" @click="$emit('close')">取消</button><button type="button" class="btn primary" :disabled="submitting || !!errors.length" @click="submit"><span v-if="submitting" class="lk-spin"></span><Icon v-else name="check" size="s" />{{ submitting ? '创建中…' : '创建 Deployment' }}</button><span class="note">POST apps/v1</span></div>
    <div class="dep-yml-foot"><Icon name="info" size="xs" />创建前会检查镜像引用、端口范围、标签选择器匹配与权限；创建后由 Kubernetes 控制器实际拉取镜像并调度 Pod。</div>
  </aside>
  <aside v-else class="card dep-yaml-card dep-yml-edit-card">
    <div class="dep-yml-head"><span class="sum-mark"><Icon name="file" /></span><div><div class="eyebrow" style="font-size:var(--fs-caption)"><i></i>DEPLOYMENT MANIFEST <span class="slash">/</span> EDITABLE YAML</div><h3>{{ importSummary ? importSummary.name : '待导入 Deployment' }}</h3><p>{{ yamlTargetLine }}</p></div><span class="pill" :class="yamlCheck.ok ? 'ok' : yamlCheck.empty ? 'gray' : 'warn'" style="margin-left:auto"><i></i>{{ yamlCheck.ok ? '格式有效' : yamlCheck.empty ? '等待 YAML' : '待修正' }}</span></div>
    <div class="dep-yml-meta">
      <template v-if="importSummary"><span class="pill blue">{{ importSummary.replicas }} 个副本</span><span class="pill gray">{{ importSummary.containers }} 个容器</span><span v-if="importSummary.port" class="pill gray">{{ importSummary.port }}</span><span class="pill gray">保留高级字段</span></template>
      <span v-else class="pill gray">单文档</span>
    </div>
    <div class="codebox yaml-edit"><div class="codehead"><span class="dot"></span>{{ yamlFileName || 'deployment.yaml' }}<span class="r">EDITABLE · YAML</span></div><textarea v-model="yamlText" class="dep-yaml-editor" spellcheck="false" autocomplete="off" autocapitalize="off" aria-label="Deployment YAML 编辑器" :disabled="submitting || yamlReading" placeholder="在此粘贴 Deployment YAML，或从左侧选择、拖入 .yaml / .yml 文件"></textarea></div>
    <div v-if="submitError" class="lk-error" role="alert">创建失败：{{ submitError }}</div>
    <div class="dep-yml-actions"><button type="button" class="btn" :disabled="submitting || yamlReading" @click="$emit('close')">取消</button><button type="button" class="btn primary" :disabled="submitting || yamlReading || !yamlCheck.ok" @click="submit"><span v-if="submitting" class="lk-spin"></span><Icon v-else name="check" size="s" />{{ submitting ? '创建中…' : '校验并创建' }}</button><span class="note">POST apps/v1</span></div>
    <div class="dep-yml-foot"><Icon name="info" size="xs" />提交前会再次校验 YAML 与权限；Kubernetes API 返回的具体字段错误会原样显示，不会静默丢弃高级配置。</div>
  </aside>
</div>
<LkeConfirm :show="!!pendingMode" title="切换创建方式？" sub="上传 YAML 模式中已有内容。切回表单会丢弃当前 YAML 草稿，但表单里已填写的参数保持不变。" :items="['已上传文件的信息和右侧 YAML 文本会被清空', '表单中的参数不会受影响']" confirm-text="丢弃 YAML 并切回表单" danger icon="alert" @close="pendingMode = ''" @confirm="confirmModeSwitch" />`,
};
