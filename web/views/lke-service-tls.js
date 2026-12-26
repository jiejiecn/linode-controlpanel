import { reactive, ref, computed, onMounted, onUnmounted } from 'vue';
import { api, toast, store } from '../common.js';
import { Icon } from '../ui.js';

/* PURE_TLS_HELPERS_START */
// Linode Cloud Controller Manager reads these annotations to add an HTTPS listener to the
// NodeBalancer that already backs the Service. Keeping this in one pure block lets tests
// exercise the merge without a browser.
const TLS_ANNOTATION_DEFAULT_PROTOCOL = 'service.beta.kubernetes.io/linode-loadbalancer-default-protocol';
const TLS_ANNOTATION_PORT_443 = 'service.beta.kubernetes.io/linode-loadbalancer-port-443';
const DNS_SUBDOMAIN = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?(\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*$/;

function tlsSecretNameError(value) {
  const s = String(value ?? '').trim();
  if (!s) return '请填写 TLS Secret 名称';
  if (s.length > 253 || !DNS_SUBDOMAIN.test(s)) return 'TLS Secret 名称需要符合 DNS-1123 规则（小写字母、数字、- 或 .，最多 253 字符）';
  return '';
}
function tlsTargetPortError(value) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? '' : '443 端口的 targetPort 必须是 1–65535 的整数';
}
function defaultTlsSecretName(serviceName) {
  const base = String(serviceName || '').trim() || 'service';
  const suffix = '-tls';
  return base.length + suffix.length > 253 ? base.slice(0, 253 - suffix.length) + suffix : base + suffix;
}
function defaultTlsTargetPort(service) {
  const ports = Array.isArray(service?.spec?.ports) ? service.spec.ports : [];
  const p = ports.find(x => Number(x.port) === 80) || ports[0] || null;
  const tp = Number(p?.targetPort ?? p?.port);
  return Number.isInteger(tp) && tp >= 1 && tp <= 65535 ? tp : 80;
}
function findTcpPort(service, port) {
  const ports = Array.isArray(service?.spec?.ports) ? service.spec.ports : [];
  return ports.find(p => Number(p.port) === Number(port) && String(p.protocol || 'TCP') === 'TCP') || null;
}
function parseTlsSecretAnnotation(annotations) {
  const raw = annotations?.[TLS_ANNOTATION_PORT_443];
  if (raw == null || raw === '') return null;
  try { const o = JSON.parse(raw); return o && typeof o === 'object' && !Array.isArray(o) ? o : null; } catch { return null; }
}
function buildTlsAnnotations(existing, secretName) {
  return {
    ...(existing && typeof existing === 'object' ? existing : {}),
    [TLS_ANNOTATION_DEFAULT_PROTOCOL]: 'http',
    [TLS_ANNOTATION_PORT_443]: JSON.stringify({ protocol: 'https', 'tls-secret-name': secretName }),
  };
}
// In-place Service update: keep every existing port (80, nodePort, targetPort, appProtocol...),
// add a TCP 443 port only when one is missing, and merge the two Linode CCM annotations while
// preserving all unrelated annotations. `status` is left on the clone; the caller/BFF strips it.
function buildServiceTlsUpdate(service, secretName, targetPort) {
  const next = structuredClone(service || {});
  const spec = next.spec || {};
  const ports = Array.isArray(spec.ports) ? spec.ports.map(p => ({ ...p })) : [];
  const existing443 = ports.find(p => Number(p.port) === 443 && String(p.protocol || 'TCP') === 'TCP') || null;
  let addedPort = false;
  if (!existing443) {
    const used = new Set(ports.map(p => p.name).filter(Boolean));
    const uniqueName = base => { let n = base, i = 2; while (used.has(n)) n = base + '-' + i++; used.add(n); return n; };
    // Once a Service has more than one port, Kubernetes requires every port to be named. If the
    // existing single port omitted its name, give it a stable name before appending 443.
    for (const p of ports) if (!p.name) p.name = uniqueName('port-' + p.port);
    ports.push({ name: uniqueName('https'), protocol: 'TCP', port: 443, targetPort: Number(targetPort) });
    addedPort = true;
  }
  next.spec = { ...spec, ports };
  next.metadata = { ...(next.metadata || {}), annotations: buildTlsAnnotations(next.metadata?.annotations, secretName) };
  return { service: next, addedPort, existing443: !!existing443 };
}
/* PURE_TLS_HELPERS_END */

function fmtDay(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  return Number.isFinite(d.getTime()) ? d.toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' }) : '—';
}

export default {
  components: { Icon },
  props: { accountId: String, clusterId: String, service: { type: Object, required: true } },
  emits: ['close', 'saved'],
  setup(props, { emit }) {
    const kbase = `/kube/${encodeURIComponent(props.accountId)}/${encodeURIComponent(props.clusterId)}`;
    const ns0 = props.service?.metadata?.namespace || '';
    const name0 = props.service?.metadata?.name || '';
    const initialAnnotation = parseTlsSecretAnnotation(props.service?.metadata?.annotations);
    const initial443 = findTcpPort(props.service, 443);
    const initialTargetPort = Number(initial443?.targetPort);
    const current = ref(props.service);
    const currentLoading = ref(true), currentError = ref('');
    const certs = ref([]), certsLoading = ref(true), certsError = ref('');
    const submitting = ref(false), submitError = ref(''), step = ref('');
    const form = reactive({
      certificateId: '',
      secretName: typeof initialAnnotation?.['tls-secret-name'] === 'string' && initialAnnotation['tls-secret-name'].trim() ? initialAnnotation['tls-secret-name'].trim() : defaultTlsSecretName(name0),
      targetPort: Number.isInteger(initialTargetPort) && initialTargetPort >= 1 && initialTargetPort <= 65535 ? initialTargetPort : defaultTlsTargetPort(props.service),
    });

    const namespace = computed(() => current.value?.metadata?.namespace || ns0);
    const serviceName = computed(() => current.value?.metadata?.name || name0);
    const serviceType = computed(() => current.value?.spec?.type || 'ClusterIP');
    const existing443 = computed(() => findTcpPort(current.value, 443));
    const existingAnnotation = computed(() => parseTlsSecretAnnotation(current.value?.metadata?.annotations));
    const selectedCert = computed(() => certs.value.find(c => c.id === form.certificateId) || null);
    const external = computed(() => (current.value?.status?.loadBalancer?.ingress || []).map(x => x.ip || x.hostname).filter(Boolean).join(', ') || (current.value?.spec?.externalIPs || []).join(', '));
    const portsText = computed(() => (current.value?.spec?.ports || []).map(p => `${p.port}/${p.protocol || 'TCP'}→${p.targetPort ?? p.port}${p.nodePort ? ' (node ' + p.nodePort + ')' : ''}`).join(' · ') || '—');
    const port443Preview = computed(() => JSON.stringify({ protocol: 'https', 'tls-secret-name': form.secretName.trim() || '…' }));
    const nextPortSummary = computed(() => existing443.value
      ? `保留现有 443 端口：${existing443.value.name || 'https'} · ${existing443.value.protocol || 'TCP'} → ${existing443.value.targetPort ?? 443}${existing443.value.nodePort ? ' · nodePort ' + existing443.value.nodePort : ''}`
      : `新增 443/TCP → targetPort ${Number(form.targetPort) || '—'}（Kubernetes 自动分配 nodePort）`);
    const errors = computed(() => {
      const e = [];
      if (serviceType.value !== 'LoadBalancer') e.push('仅 LoadBalancer 类型的 Service 支持通过此入口配置 TLS');
      if (certsError.value) e.push('平台证书加载失败：' + certsError.value);
      else if (!form.certificateId) e.push('请选择平台 HTTPS 证书');
      else if (!certs.value.some(c => c.id === form.certificateId)) e.push('所选平台证书不可用，请重新选择');
      const se = tlsSecretNameError(form.secretName);
      if (se) e.push(se);
      if (!existing443.value) { const pe = tlsTargetPortError(form.targetPort); if (pe) e.push(pe); }
      return e;
    });
    const canSubmit = computed(() => !submitting.value && !currentLoading.value && !certsLoading.value && !errors.value.length);
    const loading = computed(() => currentLoading.value || certsLoading.value);

    function adoptService(svc) {
      if (!svc || typeof svc !== 'object') return;
      current.value = svc;
      const p443 = findTcpPort(svc, 443);
      if (p443) { const tp = Number(p443.targetPort); if (Number.isInteger(tp) && tp >= 1 && tp <= 65535) form.targetPort = tp; }
      const ann = parseTlsSecretAnnotation(svc.metadata?.annotations);
      const annName = typeof ann?.['tls-secret-name'] === 'string' ? ann['tls-secret-name'].trim() : '';
      if (annName && (!form.secretName.trim() || form.secretName.trim() === defaultTlsSecretName(name0))) form.secretName = annName;
    }
    async function loadCurrent() {
      currentLoading.value = true; currentError.value = '';
      try {
        const r = await api(`${kbase}/services/${encodeURIComponent(ns0)}/${encodeURIComponent(name0)}`);
        adoptService(r.resource || r);
      } catch (e) { currentError.value = e.message; }
      finally { currentLoading.value = false; }
    }
    async function loadCerts() {
      certsLoading.value = true; certsError.value = '';
      try {
        const d = await api(`/credentials?type=tls&accountId=${encodeURIComponent(props.accountId)}&usableFor=lb`);
        certs.value = Array.isArray(d.certificates) ? d.certificates : [];
        if (!certs.value.some(c => c.id === form.certificateId)) form.certificateId = certs.value.length === 1 ? certs.value[0].id : '';
      } catch (e) { certs.value = []; certsError.value = e.message; form.certificateId = ''; }
      finally { certsLoading.value = false; }
    }
    function close() { if (!submitting.value) emit('close'); }
    function goCredentials() { if (submitting.value) return; emit('close'); store.goto?.('credentials', ''); }
    function onKey(e) { if (e.key === 'Escape' && !submitting.value) close(); }

    async function submit() {
      submitError.value = '';
      if (submitting.value) return;
      if (errors.value.length) { submitError.value = errors.value[0]; return; }
      if (current.value?.spec?.type !== 'LoadBalancer') { submitError.value = '仅 LoadBalancer 类型的 Service 支持配置 TLS'; return; }
      const ns = namespace.value, nm = serviceName.value;
      const secretName = form.secretName.trim(), certificateId = form.certificateId;
      let secretWritten = false;
      submitting.value = true; step.value = 'secret';
      try {
        // 1) Create/update the TLS Secret server-side from the platform certificate. Only the id goes up.
        await api(`${kbase}/tls-secrets?namespace=${encodeURIComponent(ns)}`, { method: 'POST', body: { name: secretName, certificateId } });
        secretWritten = true; step.value = 'service';
        // 2) Re-read the latest Service, merge annotations + 443, then PUT the existing Service (no delete/recreate).
        let lastErr = null;
        for (let attempt = 0; attempt < 2; attempt++) {
          const r = await api(`${kbase}/services/${encodeURIComponent(ns)}/${encodeURIComponent(nm)}`);
          const fresh = r.resource || r;
          if (fresh?.spec?.type !== 'LoadBalancer') throw new Error('该 Service 当前已不是 LoadBalancer 类型，已停止写入 annotations / 443 端口');
          const built = buildServiceTlsUpdate(fresh, secretName, Number(form.targetPort));
          const body = built.service; delete body.status;
          try {
            await api(`${kbase}/services/${encodeURIComponent(ns)}/${encodeURIComponent(nm)}`, { method: 'PUT', body });
            step.value = 'done';
            toast.push({ type: 'success', title: 'Service TLS 已配置', desc: `${ns}/${nm} · Secret ${secretName} · 已${built.addedPort ? '新增 443 端口' : '保留现有 443 端口'}并写入 annotations；由 Linode CCM 在现有 NodeBalancer 上生效，不会新建或删除 Service / NodeBalancer`, ttl: 7000 });
            emit('saved', { namespace: ns, name: nm, secretName, addedPort: built.addedPort });
            return;
          } catch (e) { lastErr = e; if (e.status === 409 && attempt === 0) continue; throw e; }
        }
        throw lastErr;
      } catch (e) {
        const afterSecret = secretWritten && step.value !== 'done';
        submitError.value = (afterSecret ? 'TLS Secret 已写入，但更新现有 Service 失败：' : '') + e.message + (afterSecret ? '（可重试；同一 Secret 会被复用/更新）' : '');
      } finally { submitting.value = false; }
    }

    onMounted(() => { window.addEventListener('keydown', onKey); loadCurrent(); loadCerts(); });
    onUnmounted(() => { window.removeEventListener('keydown', onKey); });

    return { form, namespace, serviceName, serviceType, current, currentLoading, currentError, existing443, existingAnnotation, certs, certsLoading, certsError, selectedCert, external, portsText, port443Preview, nextPortSummary, errors, canSubmit, loading, submitting, submitError, step, loadCurrent, loadCerts, submit, close, goCredentials, fmtDay };
  },
  template: `
<Teleport to="body">
  <div class="lke-app lk-modal-layer" @mousedown.self="close">
    <section class="lk-tls-modal" role="dialog" aria-modal="true" aria-labelledby="lk-tls-title">
      <div class="lk-tls-head">
        <div class="lk-tls-headcopy">
          <div class="mdl-eyebrow"><i></i>SERVICE TLS <span>/</span> CERTIFICATE INJECTION</div>
          <h2 id="lk-tls-title">配置 Service TLS</h2>
          <p><span class="mono">{{ namespace }}/{{ serviceName }}</span> · LoadBalancer · 仅原地更新现有 Service 的 annotations 与 443 端口；不创建新 NodeBalancer，也不删除 Service。</p>
        </div>
        <button type="button" class="mdl-close" aria-label="关闭 TLS 配置" :disabled="submitting" @click="close"><Icon name="x" /></button>
      </div>
      <div class="lk-tls-body">
        <div v-if="currentError" class="lk-error">无法刷新当前 Service（将使用列表快照，提交时仍会重新读取）：{{ currentError }} <button type="button" class="btn" :disabled="submitting" @click="loadCurrent">重试</button></div>
        <div v-if="currentLoading" class="tls-inline-state"><span class="lk-spin"></span>正在刷新当前 Service…</div>
        <div class="tls-target">
          <div class="tls-target-main"><span class="tls-target-ic"><Icon name="network" size="s" /></span><div><small>目标 SERVICE</small><b class="mono">{{ namespace }}/{{ serviceName }}</b></div></div>
          <div><small>类型</small><b>{{ serviceType }}</b></div>
          <div><small>外部地址</small><b class="mono">{{ external || 'Pending' }}</b></div>
          <div class="tls-target-wide"><small>当前端口（将全部保留）</small><b class="mono">{{ portsText }}</b></div>
        </div>
        <div class="mdl-sec">
          <div class="mdl-label"><b>01 · 平台 HTTPS 证书</b><small>从凭据中心读取（usableFor=lb，仅有效 / 即将到期）</small><span class="r">CERTIFICATE</span></div>
          <div v-if="certsLoading" class="tls-inline-state"><span class="lk-spin"></span>正在读取平台证书…</div>
          <div v-else-if="certsError" class="lk-error">读取平台证书失败：{{ certsError }} <button type="button" class="btn" :disabled="submitting" @click="loadCerts">重试</button></div>
          <div v-else-if="!certs.length" class="callout warn"><Icon name="alert" size="xs" /><span>当前账号没有可用于 LoadBalancer 的 HTTPS 证书。请先到「凭据中心 → HTTPS 证书」上传证书并授权给该账号。<button type="button" class="lk-textbtn" @click="goCredentials">前往凭据中心 →</button></span></div>
          <template v-else>
            <div class="input"><select v-model="form.certificateId" class="lk-inline-select" aria-label="平台证书" :disabled="submitting"><option value="" disabled>请选择平台证书</option><option v-for="c in certs" :key="c.id" :value="c.id">{{ c.name }}</option></select><Icon name="chev" class="caret" size="xs" /></div>
            <div v-if="selectedCert" class="tls-cert-info"><span class="pill" :class="selectedCert.state === 'expiring' ? 'warn' : 'ok'"><i></i>{{ selectedCert.state === 'expiring' ? '即将到期' : '有效' }} · 剩余 {{ selectedCert.daysLeft }} 天</span><span>主域名 <b class="mono">{{ selectedCert.primaryDomain }}</b></span><span>签发机构 {{ selectedCert.issuer || '—' }}</span><span>到期 {{ fmtDay(selectedCert.notAfter) }}</span><span v-if="selectedCert.sans?.length > 1">SAN {{ selectedCert.sans.length }} 个</span></div>
            <div class="callout info" style="margin-top:8px"><Icon name="info" size="xs" /><span>浏览器只提交 <span class="mono">certificateId</span>；服务端从凭据中心解密私钥后写入 Kubernetes Secret，私钥与 Secret 的 <span class="mono">data</span> 不会返回浏览器，也不会出现在本次请求的响应中。</span></div>
          </template>
        </div>
        <div class="mdl-sec">
          <div class="mdl-label"><b>02 · TLS Secret</b><small>写入 / 更新到命名空间 {{ namespace }}</small><span class="r">KUBERNETES SECRET</span></div>
          <div class="input"><input v-model="form.secretName" maxlength="253" placeholder="例如 api-gateway-tls" autocomplete="off" spellcheck="false" aria-label="TLS Secret 名称" :disabled="submitting" /><span class="hintin">name</span></div>
          <div class="tls-hint">Secret 将创建或更新为 <span class="mono">type: kubernetes.io/tls</span>，<span class="mono">data</span> 为 base64 的 <span class="mono">tls.crt</span> / <span class="mono">tls.key</span>。同名 TLS Secret 已存在时带 <span class="mono">resourceVersion</span> 更新；同名非 TLS Secret 会被拒绝而不会覆盖。名称须符合 DNS-1123（小写字母、数字、- 或 .，最多 253 字符）。</div>
          <div v-if="existingAnnotation && existingAnnotation['tls-secret-name'] && existingAnnotation['tls-secret-name'] !== form.secretName.trim()" class="callout warn" style="margin-top:7px"><Icon name="alert" size="xs" /><span>现有 <span class="mono">port-443</span> 注解指向 Secret「{{ existingAnnotation['tls-secret-name'] }}」；提交后将改为「{{ form.secretName.trim() || '…' }}」。旧 Secret 不会被删除。</span></div>
        </div>
        <div class="mdl-sec">
          <div class="mdl-label"><b>03 · 443 端口与 Linode CCM annotations</b><small>在现有 Service 上合并，保留已有端口与 status</small><span class="r">ROUTING</span></div>
          <div class="tls-portline"><span class="pill" :class="existing443 ? 'ok' : 'warn'"><i></i>{{ existing443 ? '保留现有 443 端口' : '将新增 443 端口' }}</span><span class="mono tls-portcopy">{{ nextPortSummary }}</span></div>
          <div v-if="!existing443" class="tls-targetportrow"><label class="tls-targetport"><span>443 → 后端 targetPort</span><input type="number" min="1" max="65535" v-model.number="form.targetPort" aria-label="443 targetPort" :disabled="submitting" /><span class="hintin">1–65535</span></label><span class="tls-hint">默认沿用现有 80 端口的 targetPort；也可填写自定义后端端口。已有 port 80、nodePort、targetPort 与其他端口原样保留。</span></div>
          <div class="tls-ann">
            <div><span class="tls-ann-k">service.beta.kubernetes.io/linode-loadbalancer-default-protocol</span><b class="mono">http</b></div>
            <div><span class="tls-ann-k">service.beta.kubernetes.io/linode-loadbalancer-port-443</span><b class="mono">{{ port443Preview }}</b></div>
          </div>
          <div class="callout warn" style="margin-top:8px"><Icon name="alert" size="xs" /><span>提交只 PUT 更新当前 Service 的 <span class="mono">metadata.annotations</span> 与 <span class="mono">spec.ports</span>（保留其它 annotations、labels、selector、已有端口、nodePort / targetPort 与 status）。<b>不会创建或删除 NodeBalancer</b>；由 Linode CCM 同步到同一个 NodeBalancer，生效通常需要一些时间。</span></div>
        </div>
        <div v-if="errors.length && !submitting" class="lk-error">请修正：{{ errors[0] }}{{ errors.length > 1 ? '（共 ' + errors.length + ' 项）' : '' }}</div>
        <div v-if="submitError" class="lk-error" role="alert">{{ submitError }}</div>
      </div>
      <div class="lk-tls-foot">
        <span v-if="submitting" class="tls-step"><span class="lk-spin"></span>{{ step === 'secret' ? '1/2 正在写入 TLS Secret…' : step === 'service' ? '2/2 正在读取最新 Service 并应用 annotations / 443…' : '正在完成…' }}</span>
        <span v-else class="tls-footnote"><Icon name="info" size="xs" />先创建 / 更新 TLS Secret，再重新读取当前 Service 并 PUT 更新；任一步失败都会保留错误信息，可安全重试。</span>
        <button type="button" class="btn" :disabled="submitting" @click="close">取消</button>
        <button type="button" class="btn primary" :disabled="!canSubmit" @click="submit"><span v-if="submitting" class="lk-spin"></span><Icon v-else name="shield" size="s" />{{ submitting ? '正在应用 TLS…' : '写入 Secret 并应用 TLS' }}</button>
      </div>
    </section>
  </div>
</Teleport>`,
};
