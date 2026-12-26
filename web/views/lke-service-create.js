import { reactive, ref, computed } from 'vue';
import { api, toast } from '../common.js';
import { Icon } from '../ui.js';
import { toYaml } from './lke-yaml.js';

const DNS_LABEL = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/;
const LABEL_KEY = /^([a-z0-9]([-a-z0-9.]*[a-z0-9])?\/)?[A-Za-z0-9]([-A-Za-z0-9_.]*[A-Za-z0-9])?$/;
export default {
  components: { Icon },
  props: { accountId: String, clusterId: String, namespaces: { type: Array, default: () => [] }, initialNamespace: { type: String, default: '' } },
  emits: ['close', 'created'],
  setup(props, { emit }) {
    const pickNamespace = () => (props.initialNamespace && props.initialNamespace !== '_all' ? props.initialNamespace : null) || props.namespaces.find(n => n === 'default') || props.namespaces.filter(n => !n.startsWith('kube-'))[0] || props.namespaces[0] || 'default';
    const form = reactive({ name: '', namespace: pickNamespace(), type: 'ClusterIP', headless: false, selector: [{ key: 'app', value: '' }], ports: [{ name: 'https', port: 443, protocol: 'TCP', targetPort: 8443, nodePort: '' }, { name: 'http', port: 80, protocol: 'TCP', targetPort: 8080, nodePort: '' }], sessionAffinity: 'None', externalTrafficPolicy: 'Cluster' });
    const submitting = ref(false), submitError = ref('');
    const activeNamespace = computed(() => form.namespace === '_all' ? 'default' : form.namespace);
    const selector = computed(() => { const out = {}; for (const row of form.selector) if (row.key.trim()) out[row.key.trim()] = row.value.trim(); return out; });
    const errors = computed(() => {
      const e = [];
      const name = form.name.trim();
      if (!name) e.push('请填写 Service 名称'); else if (name.length > 63 || !DNS_LABEL.test(name)) e.push('Service 名称需要符合 DNS-1123 label 规则（最多 63 个小写字母、数字或 -）');
      if (!activeNamespace.value) e.push('请选择命名空间');
      for (const row of form.selector) { if (!row.key.trim() && row.value.trim()) e.push('selector 的 key 不能为空'); else if (row.key.trim() && !LABEL_KEY.test(row.key.trim())) e.push(`selector key「${row.key.trim()}」格式无效`); }
      if (!Object.keys(selector.value).length) e.push('至少需要一个 selector 标签；没有 selector 的 Service 不会自动关联 Pod');
      if (!form.ports.length) e.push('至少需要一个端口');
      const names = new Set();
      form.ports.forEach((p, i) => {
        const n = p.name.trim(); if (!n) e.push(`第 ${i + 1} 个端口需要 name`); else if (!DNS_LABEL.test(n) || n.length > 15) e.push(`第 ${i + 1} 个端口名无效（最多 15 个小写字母、数字或 -）`); else if (names.has(n)) e.push(`端口名「${n}」重复`); names.add(n);
        const port = Number(p.port), tp = Number(p.targetPort);
        if (!Number.isInteger(port) || port < 1 || port > 65535) e.push(`第 ${i + 1} 个端口的 port 必须是 1–65535`);
        if (!Number.isInteger(tp) || tp < 1 || tp > 65535) e.push(`第 ${i + 1} 个端口的 targetPort 必须是 1–65535（也支持端口名，本表单使用数字端口）`);
        if (form.type === 'NodePort' && p.nodePort !== '' && p.nodePort != null) { const np = Number(p.nodePort); if (!Number.isInteger(np) || np < 30000 || np > 32767) e.push(`第 ${i + 1} 个端口的 nodePort 通常需要在 30000–32767 之间`); }
      });
      return e;
    });
    const manifest = computed(() => {
      const ports = form.ports.map(p => ({ name: p.name.trim() || 'http', protocol: p.protocol || 'TCP', port: Number(p.port) || 0, targetPort: Number(p.targetPort) || 0, ...(form.type === 'NodePort' && p.nodePort !== '' && p.nodePort != null ? { nodePort: Number(p.nodePort) } : {}) }));
      const spec = { type: form.type, ...(form.type === 'ClusterIP' && form.headless ? { clusterIP: 'None' } : {}), selector: selector.value, ports };
      if (form.type === 'NodePort') spec.externalTrafficPolicy = form.externalTrafficPolicy;
      if (form.type === 'LoadBalancer') spec.externalTrafficPolicy = form.externalTrafficPolicy;
      spec.sessionAffinity = form.sessionAffinity;
      const name = form.name.trim() || 'service';
      return { apiVersion: 'v1', kind: 'Service', metadata: { name, namespace: activeNamespace.value, labels: selector.value.app ? { app: selector.value.app } : {} }, spec };
    });
    const yamlText = computed(() => toYaml(manifest.value));
    const addSelector = () => form.selector.push({ key: '', value: '' });
    const addPort = () => form.ports.push({ name: '', port: 8080, protocol: 'TCP', targetPort: 8080, nodePort: '' });
    async function submit() {
      submitError.value = '';
      if (errors.value.length) { submitError.value = errors.value[0]; return; }
      if (submitting.value) return;
      submitting.value = true;
      try {
        const out = await api(`/kube/${encodeURIComponent(props.accountId)}/${encodeURIComponent(props.clusterId)}/services?namespace=${encodeURIComponent(activeNamespace.value)}`, { method: 'POST', body: manifest.value });
        toast.push({ type: 'success', title: 'Service 已创建', desc: `${manifest.value.metadata.namespace}/${manifest.value.metadata.name} · ${form.type}${form.type === 'LoadBalancer' ? '；Linode CCM 将创建 NodeBalancer，External IP 可能短暂为 Pending' : ''}`, ttl: 5000 });
        emit('created', out.resource || out);
      } catch (e) { submitError.value = e.message; }
      finally { submitting.value = false; }
    }
    return { form, submitting, submitError, errors, selector, manifest, yamlText, addSelector, addPort, submit, close: () => emit('close'), activeNamespace };
  },
  template: `
<div class="exp-backline">
  <button type="button" class="backb" title="返回 Services" @click="$emit('close')"><Icon name="back" /></button>
  <header class="exp-head">
    <div><div class="eyebrow"><i></i>KUBERNETES <span class="slash">/</span> SERVICE DISCOVERY <span class="slash">/</span> SERVICES <span class="slash">/</span> CREATE</div><h1>创建 Service</h1><p>选择 Service 类型、selector 与端口映射；右侧 YAML 随表单实时生成。</p></div>
    <div class="head-actions"><span class="pill gray">v1 · Service</span><span v-if="!errors.length" class="pill ok"><i></i>配置有效</span><span v-else class="pill warn"><i></i>{{ errors.length }} 项待修正</span></div>
  </header>
</div>
<div class="dep-create-grid">
  <section class="card dep-form-card">
    <div class="dep-sec">
      <div class="dep-sec-head"><span class="sno">01</span><b>基本信息</b><small>名称、命名空间与类型</small><span class="rt">METADATA</span></div>
      <div class="form-stack">
        <div class="form-row"><div class="form-label"><b>名称与命名空间</b><small>DNS-1123 名称</small></div><div class="inline2"><div class="input"><input v-model="form.name" maxlength="63" placeholder="api-gateway-lb" autocomplete="off" aria-label="Service 名称" /><span class="counter">{{ form.name.length }} / 63</span></div><div class="input"><select v-model="form.namespace" class="lk-inline-select" aria-label="命名空间"><option v-for="n in namespaces" :key="n" :value="n">{{ n }}</option></select><Icon name="chev" class="caret" size="xs" /></div></div></div>
        <div class="form-row"><div class="form-label"><b>Service 类型</b><small>决定流量入口方式</small></div><div><div class="plan-picks"><button v-for="t in [['ClusterIP', '仅集群内部虚拟 IP', '内部服务发现'], ['NodePort', '每个节点开放固定端口', '30000–32767'], ['LoadBalancer', '自动申请公网负载均衡', 'Linode CCM · NodeBalancer']]" :key="t[0]" type="button" class="plan-pick" :class="{ on: form.type === t[0] }" @click="form.type = t[0]"><span class="radio"></span><b>{{ t[0] }}</b><span class="spec">{{ t[1] }}</span><span class="ptag">{{ t[2] }}</span></button></div><div v-if="form.type === 'ClusterIP'" class="lk-checkrow"><label><input type="checkbox" v-model="form.headless" /> Headless Service（clusterIP: None），用于直接发现每个 Pod 的 DNS 记录</label></div><div v-if="form.type === 'LoadBalancer'" class="callout warn" style="margin-top:8px"><Icon name="alert" size="xs" /><span><b>LoadBalancer 会创建 Linode NodeBalancer。</b> 由 LKE 的 Linode Cloud Controller Manager 完成配置和 External IP 回填，可能产生独立费用；创建后等待外部地址变为可用。</span></div><div v-if="form.type === 'NodePort'" class="callout info" style="margin-top:8px"><Icon name="info" size="xs" /><span>NodePort 会在每个工作节点开放端口；可留空 nodePort 让 Kubernetes 自动从范围内分配。</span></div></div></div>
      </div>
    </div>
    <div class="dep-sec">
      <div class="dep-sec-head"><span class="sno">02</span><b>Selector 与端口</b><small>匹配工作负载，暴露容器端口</small><span class="rt">ROUTING</span></div>
      <div class="container-block">
        <div class="container-top"><span class="cn">SEL</span><b>标签选择器</b><span class="rt">spec.selector</span></div>
        <div v-for="(row, i) in form.selector" :key="'s' + i" class="env-row"><div class="input"><input v-model="row.key" placeholder="app" aria-label="Selector key" /></div><div class="input"><input v-model="row.value" placeholder="api-gateway" aria-label="Selector value" /></div><button type="button" class="mini-remove" title="移除 selector" @click="form.selector.splice(i, 1)"><Icon name="x" size="xs" /></button></div>
        <button type="button" class="add-inline" @click="addSelector"><Icon name="plus" size="xs" />添加 selector</button>
        <div class="container-top" style="margin-top:10px;padding-top:8px;border-top:1px solid rgba(17,37,29,.06)"><span class="cn">PORT</span><b>端口映射</b><span class="rt">spec.ports[]</span></div>
        <div v-for="(p, i) in form.ports" :key="'p' + i" class="lk-svc-portline"><div class="input"><input v-model="p.name" placeholder="https" maxlength="15" aria-label="Service 端口名称" /></div><div class="input"><input type="number" v-model.number="p.port" min="1" max="65535" aria-label="Service 端口" /><span class="hintin">port</span></div><div class="input"><select v-model="p.protocol" class="lk-inline-select" aria-label="端口协议"><option>TCP</option><option>UDP</option><option>SCTP</option></select><Icon name="chev" class="caret" size="xs" /></div><div class="input"><input type="number" v-model.number="p.targetPort" min="1" max="65535" aria-label="目标端口" /><span class="hintin">target</span></div><div v-if="form.type === 'NodePort'" class="input"><input type="number" v-model="p.nodePort" min="30000" max="32767" placeholder="自动" aria-label="nodePort" /><span class="hintin">node</span></div><button type="button" class="mini-remove" title="移除端口" @click="form.ports.splice(i, 1)"><Icon name="x" size="xs" /></button></div>
        <button type="button" class="add-inline" @click="addPort"><Icon name="plus" size="xs" />添加 Service 端口</button>
      </div>
    </div>
    <div class="dep-sec">
      <div class="dep-sec-head"><span class="sno">03</span><b>访问与会话</b><small>会话保持与流量策略</small><span class="rt">POLICY</span></div>
      <div class="inline2 tight"><div class="resource-cell"><small>SESSION AFFINITY</small><div class="rv"><select v-model="form.sessionAffinity" class="lk-inline-select" aria-label="会话亲和性"><option value="None">None · 不保持会话（默认）</option><option value="ClientIP">ClientIP · 按客户端 IP 保持</option></select></div></div><div class="resource-cell"><small>EXTERNAL TRAFFIC POLICY</small><div class="rv"><select v-model="form.externalTrafficPolicy" class="lk-inline-select" aria-label="外部流量策略" :disabled="form.type === 'ClusterIP'"><option value="Cluster">Cluster · 可转发到其他节点</option><option value="Local">Local · 仅使用本地 Pod</option></select></div></div></div>
      <div v-if="errors.length" class="lk-error">请修正：{{ errors[0] }}{{ errors.length > 1 ? '（共 ' + errors.length + ' 项）' : '' }}</div>
      <div v-if="submitError" class="lk-error">创建失败：{{ submitError }}</div>
    </div>
  </section>
  <aside class="card dep-yaml-card">
    <div class="dep-yml-head"><span class="sum-mark"><Icon name="network" /></span><div><div class="eyebrow" style="font-size:var(--fs-caption)"><i></i>SERVICE MANIFEST <span class="slash">/</span> PREVIEW</div><h3>{{ form.name.trim() || 'service' }}</h3><p>namespace {{ activeNamespace }} · v1 · Service · {{ form.type }}</p></div><span class="pill" :class="errors.length ? 'warn' : 'ok'" style="margin-left:auto"><i></i>{{ errors.length ? '待修正' : '可创建' }}</span></div>
    <div class="dep-yml-meta"><span class="pill blue">{{ form.type }}</span><span class="pill gray">selector {{ Object.keys(selector).length }} 项</span><span class="pill gray">{{ form.ports.length }} 个端口</span><span v-if="form.type === 'LoadBalancer'" class="pill warn">会申请 NodeBalancer</span></div>
    <div class="codebox"><div class="codehead"><span class="dot"></span>service.yaml<span class="r">YAML · SYNCED TO FORM</span></div><pre>{{ yamlText }}</pre></div>
    <div class="dep-yml-actions"><button type="button" class="btn" :disabled="submitting" @click="$emit('close')">取消</button><button type="button" class="btn primary" :disabled="submitting || !!errors.length" @click="submit"><span v-if="submitting" class="lk-spin"></span><Icon v-else name="check" size="s" />{{ submitting ? '创建中…' : '创建 Service' }}</button><span class="note">POST v1</span></div>
    <div class="dep-yml-foot"><Icon name="info" size="xs" />创建后 External IP 可能短暂显示 Pending；Endpoints 由 Kubernetes 在 selector 匹配到 Ready Pod 后自动填充。</div>
  </aside>
</div>`,
};

