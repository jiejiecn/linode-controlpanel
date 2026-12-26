import { ref, reactive, computed, watch, onMounted, onUnmounted } from 'vue';
import { api, store, toast, accountColor } from '../common.js';
import { Icon } from '../ui.js';

const ALG_LABEL = { ED25519: 'ED25519', 'ssh-rsa': 'RSA' };
function certAccountLabel(ids) {
  const all = (store.accounts || []).map(a => a.id);
  if (all.length && ids.length === all.length && all.every(id => ids.includes(id))) return '全部账号';
  const names = ids.map(id => (store.accounts || []).find(a => a.id === id)?.name || id);
  return names.map(n => n === '海外业务' ? '海外' : n.replace(/账号$/, '')).join('、');
}
export default {
  name: 'LoadBalancerCreate',
  components: { Icon },
  emits: ['close', 'created'],
  setup(props, { emit }) {
    const options = ref(null), optionsLoading = ref(false), optionsError = ref('');
    const certs = ref([]), certsLoading = ref(false), certsError = ref('');
    const preflight = ref(null), preflightLoading = ref(false), preflightError = ref('');
    const submitting = ref(false);
    let preflightSeq = 0, preflightTimer = null, idemKey = null;
    const form = reactive({ accountId: store.accounts[0]?.id || '', label: 'lb-https-01', region: '', type: 'common', nodes: [],
      backendPort: 8443, httpEnabled: true, httpPort: 80, httpBackendPort: 80, healthPath: '/healthz', certificateId: '' });

    const regionInstances = computed(() => (options.value?.instances || []).filter(i => i.region === form.region));
    const selectedNodes = computed(() => form.nodes.map(id => regionInstances.value.find(i => String(i.id) === String(id))).filter(Boolean));
    const selectedCert = computed(() => certs.value.find(c => c.id === form.certificateId) || null);
    const regions = computed(() => options.value?.regions || []);
    const types = computed(() => options.value?.types || [{ id: 'common', label: '普通', hint: 'NodeBalancer', priceMonthly: 10 }, { id: 'premium', label: '高级', hint: 'Premium NodeBalancer', priceMonthly: null }]);
    const accountName = computed(() => options.value?.account?.name || store.accounts.find(a => a.id === form.accountId)?.name || '—');
    const accountEmail = computed(() => options.value?.account?.email || '');
    const regionObj = computed(() => regions.value.find(r => r.id === form.region) || null);
    const typeObj = computed(() => types.value.find(t => t.id === form.type) || types.value[0]);
    const certDays = c => c ? `剩余 ${c.daysLeft} 天` : '';
    const selectedNodeLabels = computed(() => selectedNodes.value.map(n => n.label));
    const certAccounts = c => certAccountLabel(c.accountIds || []);
    const preflightErrors = computed(() => preflight.value?.errors?.length ? preflight.value.errors : (preflightError.value ? [preflightError.value] : []));
    const checks = computed(() => preflight.value?.checks || [
      { id: 'name', label: '名称可用', detail: '提交时由 Linode 校验', state: 'info' },
      { id: 'nodes', label: '后端节点', detail: '请选择同地域节点', state: 'info' },
      { id: 'certificate', label: '证书覆盖', detail: '请选择有效证书', state: 'info' },
    ]);
    const canSubmit = computed(() => !!(preflight.value?.ok && !preflightLoading.value && !submitting.value && !optionsLoading.value && !certsLoading.value && options.value?.can?.nodebalancersWrite));
    const costValue = computed(() => form.type === 'common' ? '$10' : '按量');
    const certsUsable = computed(() => certs.value);

    function schedulePreflight(delay = 320) {
      clearTimeout(preflightTimer); idemKey = null;
      preflightTimer = setTimeout(runPreflight, delay);
    }
    async function runPreflight() {
      clearTimeout(preflightTimer); const seq = ++preflightSeq;
      if (!form.accountId) { preflight.value = null; preflightLoading.value = false; return; }
      preflightLoading.value = true; preflightError.value = '';
      try {
        const r = await api('/nodebalancers/preflight', { method: 'POST', body: {
          accountId: form.accountId, label: form.label, region: form.region, type: form.type, nodes: [...form.nodes],
          backendPort: Number(form.backendPort), httpEnabled: form.httpEnabled, httpPort: 80, httpBackendPort: 80,
          healthPath: form.healthPath, certificateId: form.certificateId,
        } });
        if (seq !== preflightSeq) return;
        preflight.value = r;
      } catch (e) { if (seq === preflightSeq) { preflight.value = null; preflightError.value = e.message; } }
      finally { if (seq === preflightSeq) preflightLoading.value = false; }
    }
    function autoPickNodes() {
      // D-01 follow-up: VPC addresses are now resolved from /instances/{id}/ips.
      // Prefer same-subnet VPC hosts; legacy private-IP hosts (e.g. LKE workers) must
      // not be auto-selected together with a VPC host, which makes preflight fail.
      const eligible = regionInstances.value.filter(i => i.privateIPv4 && i.status === 'running');
      const vpc = eligible.filter(i => i.vpcId != null && i.subnetId != null);
      const picks = (vpc.length ? vpc : eligible).slice(0, 2).map(i => String(i.id));
      form.nodes = picks;
    }
    async function loadCerts(selectId = null) {
      certsLoading.value = true; certsError.value = '';
      try {
        const d = await api(`/credentials?type=tls&accountId=${encodeURIComponent(form.accountId)}&usableFor=lb`);
        certs.value = d.certificates || [];
        if (selectId && certs.value.some(c => c.id === selectId)) form.certificateId = selectId;
        else if (!certs.value.some(c => c.id === form.certificateId)) form.certificateId = certs.value[0]?.id || '';
      } catch (e) { certs.value = []; certsError.value = e.message; form.certificateId = ''; }
      finally { certsLoading.value = false; }
    }
    async function loadOptions(accountId) {
      optionsLoading.value = true; optionsError.value = '';
      try {
        const o = await api('/nodebalancer-options?accountId=' + encodeURIComponent(accountId));
        options.value = o;
        if (!o.regions.some(r => r.id === form.region)) {
          const withInstances = o.regions.find(r => o.instances.some(i => i.region === r.id && i.privateIPv4));
          form.region = (withInstances || o.regions[0])?.id || '';
        }
        autoPickNodes();
      } catch (e) { options.value = null; optionsError.value = e.message; form.region = ''; form.nodes = []; }
      finally { optionsLoading.value = false; }
      schedulePreflight(120);
    }
    async function onAccountChange() {
      form.region = ''; form.nodes = []; form.certificateId = ''; preflight.value = null; options.value = null; certs.value = [];
      await Promise.all([loadOptions(form.accountId), loadCerts()]);
      schedulePreflight(120);
    }
    function onRegionChange() { autoPickNodes(); schedulePreflight(80); }
    function toggleNode(inst) {
      if (!inst.privateIPv4) return;
      const id = String(inst.id), i = form.nodes.indexOf(id);
      if (i >= 0) form.nodes.splice(i, 1); else form.nodes.push(id);
    }
    function selectCert(c) { form.certificateId = c.id; }
    function openUploadCert() {
      Object.assign(store.credentialDialog, { show: true, type: 'tls', mode: 'create', item: null, onSaved: async cert => {
        await loadCerts(cert?.id || null);
        schedulePreflight(80);
      } });
    }
    function goCredentials() { emit('close'); store.goto('credentials', ''); }
    function openDetailCert() { goCredentials(); }
    async function submit() {
      if (!canSubmit.value || submitting.value) return;
      submitting.value = true; preflightError.value = '';
      try {
        if (!idemKey) idemKey = crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random();
        const res = await api('/nodebalancers', { method: 'POST', body: {
          accountId: form.accountId, label: form.label, region: form.region, type: form.type, nodes: [...form.nodes],
          backendPort: Number(form.backendPort), httpEnabled: form.httpEnabled, httpPort: 80, httpBackendPort: 80,
          healthPath: form.healthPath, certificateId: form.certificateId, idempotencyKey: idemKey,
        } });
        idemKey = null; submitting.value = false; emit('created', res);
      } catch (e) { preflightError.value = e.message; submitting.value = false; toast.push({ type: 'error', title: '创建负载均衡失败', desc: e.message }); }
    }
    function close() { if (!submitting.value) emit('close'); }
    function onKey(e) { if (e.key === 'Escape' && !store.credentialDialog.show) close(); }
    onMounted(async () => {
      window.addEventListener('keydown', onKey);
      if (form.accountId) { await Promise.all([loadOptions(form.accountId), loadCerts()]); schedulePreflight(120); }
    });
    onUnmounted(() => { window.removeEventListener('keydown', onKey); clearTimeout(preflightTimer); preflightSeq++; });
    watch(() => [form.label, form.type, form.nodes.slice(), form.backendPort, form.httpEnabled, form.healthPath, form.certificateId, form.accountId, form.region], () => {
      if (options.value) schedulePreflight();
    });
    return { store, accountColor, options, optionsLoading, optionsError, certs, certsLoading, certsError, preflight, preflightLoading, preflightError, preflightErrors, submitting,
      form, regionInstances, selectedNodes, selectedCert, regions, types, accountName, accountEmail, regionObj, typeObj, certDays, certAccounts, selectedNodeLabels,
      checks, canSubmit, costValue, certsUsable, loadCerts, onAccountChange, onRegionChange, toggleNode, selectCert, openUploadCert, goCredentials, openDetailCert, submit, close, runPreflight };
  },
  template: `
<div class="lbcreate-overlay">
  <div class="boot-view lbcreate">
    <div class="pagehead lbhead">
      <button type="button" class="lb-back" title="返回负载均衡" @click="close"><Icon name="back" size="s" /></button>
      <div class="htitle"><div class="eyebrow"><i></i>NETWORK<span class="sl">/</span><span class="cn">负载均衡</span><span class="sl">/</span><span>CREATE NODEBALANCER</span></div><h1>创建负载均衡</h1><p>配置监听规则与后端节点；HTTPS 证书直接引用平台凭据中心，不再临时上传。</p></div>
      <div class="headacts"><span class="ver gray"><i></i>HTTPS 终止 · NodeBalancer</span></div>
    </div>

    <div v-if="optionsError || certsError" class="lb-alert"><Icon name="alert" size="s" /><span>{{ optionsError || certsError }}</span></div>
    <div class="lbgrid">
      <div class="lbflow">
        <section class="lbsec">
          <div class="lbsec-head"><span class="stepno">01</span><h2>基础信息</h2><span class="desc">名称、账号、区域与类型；创建后可调整名称与连接限速</span></div>
          <div class="basicros">
            <div class="lb-field"><label>负载均衡名称</label><div class="lb-input"><input v-model.trim="form.label" maxlength="64" spellcheck="false" placeholder="例如 lb-checkout-prod" /></div></div>
            <div class="lb-field"><label>账号</label><div class="lb-input selectwrap"><span class="acctdot" :style="{ background: accountColor(form.accountId) }"></span><select v-model="form.accountId" aria-label="账号" :disabled="submitting" @change="onAccountChange"><option v-for="a in store.accounts" :key="a.id" :value="a.id">{{ a.name }}</option></select><Icon name="chev" size="xs" /></div></div>
            <div class="lb-field"><label>区域</label><div class="lb-input selectwrap"><select v-model="form.region" aria-label="区域" :disabled="optionsLoading || submitting" @change="onRegionChange"><option value="">{{ optionsLoading ? '读取区域中…' : '选择区域' }}</option><option v-for="r in regions" :key="r.id" :value="r.id">{{ r.label }} {{ r.id }}</option></select><Icon name="chev" size="xs" /></div></div>
            <div class="lb-field"><label>类型</label><div class="lb-input selectwrap"><select v-model="form.type" aria-label="类型"><option v-for="t in types" :key="t.id" :value="t.id">{{ t.label }} {{ t.hint }}</option></select><Icon name="chev" size="xs" /></div></div>
          </div>
          <div v-if="options && !options.can.nodebalancersWrite" class="lb-inlinewarn"><Icon name="lock" size="xs" />该账号的 Token 没有负载均衡读写权限，只能查看此页面，无法创建。</div>
        </section>

        <section class="lbsec">
          <div class="lbsec-head"><span class="stepno">02</span><h2>转发规则与后端节点</h2><span class="desc">选择同账号、同地域且带私网 IPv4 的主机</span><span class="sp"></span><label class="lb-mini"><span>HTTPS 后端端口</span><input type="number" min="1" max="65535" v-model.number="form.backendPort" /></label><label class="lb-mini"><span>健康检查路径</span><input v-model.trim="form.healthPath" maxlength="120" spellcheck="false" /></label></div>
          <div class="lb-nodes" v-if="optionsLoading"><span class="dim">正在读取账号内的云主机…</span></div>
          <div class="lb-nodes" v-else-if="!regionInstances.length"><span class="dim">这个区域还没有云主机；请先创建带私网 IP 的主机，或更换区域。</span></div>
          <div class="lb-nodes" v-else><button v-for="i in regionInstances" :key="i.id" type="button" class="lb-node" :class="{ on: form.nodes.includes(String(i.id)), dis: !i.privateIPv4 }" :disabled="!i.privateIPv4" :title="i.privateIPv4 ? '点击选择 / 取消后端节点' : '这台主机没有私网 IPv4，不能作为 NodeBalancer 后端'" @click="toggleNode(i)"><span class="ndot"></span><b>{{ i.label }}</b><small>{{ i.privateIPv4 || '无私网 IP' }}</small><em v-if="i.status !== 'running'">{{ i.status }}</em></button></div>
          <div class="lbrules">
            <div class="lbrule"><span class="lbpill https">HTTPS</span><b class="port">443</b><span class="fa"><Icon name="arrowr" size="xs" /></span><div class="lbdest"><template v-if="selectedNodes.length"><span v-for="n in selectedNodes" :key="n.id" class="lbnodechip"><i></i>{{ n.label }}:{{ form.backendPort }}</span></template><span v-else class="dim">尚未选择后端节点</span></div><div class="lbpolicy"><b>轮询 · {{ selectedNodes.length }} 个后端节点</b><small>健康检查 GET {{ form.healthPath }} · TLS 在负载均衡终止</small></div></div>
            <div class="lbrule" v-if="form.httpEnabled"><span class="lbpill http">HTTP</span><b class="port">80</b><span class="fa"><Icon name="arrowr" size="xs" /></span><div class="lbdest"><span class="lbredirect"><em>转发</em>到后端 :80（HTTP→HTTPS 请在后端应用处理）</span></div><div class="lbpolicy"><b>HTTP 转发</b><small>不提供自动 301；避免在 LB 层误标为重定向</small></div></div>
          </div>
          <label class="lb-httptoggle"><input type="checkbox" v-model="form.httpEnabled" /><span>同时创建 HTTP 80 转发监听</span><small>Linode NodeBalancer 不提供自动 HTTP→HTTPS 重定向，需要由后端应用返回 301。</small></label>
        </section>

        <section class="lbsec lbcertsec">
          <div class="lbsec-head"><span class="stepno">03</span><h2>HTTPS 终止</h2><span class="desc">从凭据中心选择已通过验证的证书，不在此处粘贴私钥</span><span class="sp"></span><button type="button" class="rightlink" @click="goCredentials">管理证书 <Icon name="arrowr" size="xs" /></button></div>
          <div class="lbsourcebar"><span class="srctab on">使用平台证书 <i>{{ certs.length }}</i></span><span class="hint">仅显示适用于「{{ accountName }}」且未过期的证书</span></div>
          <div v-if="certsLoading" class="lbcertgrid"><div v-for="i in 2" :key="i" class="lbcert skelcert"><div class="skel" style="width:72%"></div><div class="skel" style="width:48%;margin-top:10px"></div><div class="skel" style="width:90%;margin-top:16px"></div></div><div class="lbcert upload"><span class="upico"><Icon name="upload" size="s" /></span><b>上传新证书</b><small>还没有合适的证书？直接上传并验证</small><span class="uplink">打开凭据上传 →</span></div></div>
          <div v-else class="lbcertgrid">
            <div v-for="c in certsUsable" :key="c.id" class="lbcert" :class="{ on: form.certificateId === c.id }" role="button" tabindex="0" @click="selectCert(c)" @keydown.enter.prevent="selectCert(c)">
              <div class="lctop"><span class="cmark"><Icon name="cert" size="s" /></span><div class="lcname"><b>{{ c.name }}</b><small>{{ c.issuer }} · {{ c.keyType }}</small></div><span v-if="form.certificateId === c.id" class="seldot"><Icon name="check" size="xs" /></span></div>
              <div class="lcdom"><small>PRIMARY DOMAIN / 主域名</small><b>{{ c.primaryDomain }}</b></div>
              <div class="lcrows"><div class="lcrow"><span>适用账号</span><b>{{ certAccounts(c) }}</b></div><div class="lcrow"><span>当前引用</span><b>{{ c.usage?.refs?.length ? c.usage.refs.length + ' 个 LB 引用' : '尚未被引用' }}</b></div></div>
              <div class="lcbottom"><span class="pill" :class="c.state === 'expiring' ? 'warn' : 'ok'"><i></i>{{ c.state === 'expiring' ? '即将到期' : '有效' }} · {{ certDays(c) }}</span><span class="ctag">{{ form.certificateId === c.id ? '已选' : '可选' }}</span></div>
            </div>
            <div class="lbcert upload" role="button" tabindex="0" @click="openUploadCert" @keydown.enter.prevent="openUploadCert"><span class="upico"><Icon name="upload" size="s" /></span><b>上传新证书</b><small>自动解析域名、签发机构与有效期</small><span class="uplink">打开凭据上传 →</span></div>
          </div>
          <div class="certsummary" v-if="selectedCert"><span class="csic"><Icon name="shield" size="s" /></span><div class="cscopy"><b>已选：{{ selectedCert.name }}</b><small>{{ selectedCert.primaryDomain }}{{ selectedCert.sans?.length > 1 ? ' 等 ' + selectedCert.sans.length + ' 个名称' : '' }} · 私钥与证书配对已验证</small></div><button type="button" class="cslink" @click="openDetailCert">查看详情 <Icon name="arrowr" size="xs" /></button></div>
          <div class="certsummary empty" v-else><span class="csic"><Icon name="cert" size="s" /></span><div class="cscopy"><b>尚未选择 HTTPS 证书</b><small>选择一张可用证书，或上传新证书后再创建。</small></div></div>
          <div class="tlssetrow"><div class="tlsset"><span class="tic"><Icon name="lock" size="s" /></span><div class="tcopy"><b>TLS 推荐加密套件</b><small>cipher_suite = recommended，使用平台推荐的安全套件</small></div><span class="tval">recommended</span></div><div class="tlsset"><span class="tic"><Icon name="shield" size="s" /></span><div class="tcopy"><b>每个 HTTPS 监听 1 张证书</b><small>Linode NodeBalancer 不支持 SNI 多证书；多域名请使用一张 SAN 证书</small></div><span class="tval">不支持 SNI</span></div></div>
          <div class="certnote"><span class="cnic"><Icon name="shield" size="s" /></span><div><b>仅用于本次创建的 {{ form.label || '负载均衡' }}</b><small>不会把证书推送到其他负载均衡；后续替换凭据后，也不会自动切换已运行的监听。</small></div></div>
          <div class="certfoot"><Icon name="info" size="xs" />以下情况会自动阻止创建：证书已过期或停用、私钥无法解密，或证书不适用于当前账号。</div>
        </section>
      </div>

      <aside class="lbcheckout">
        <div class="lbc-head"><b>本次创建</b><span class="ready"><i></i>{{ preflight?.ok ? 'READY TO CREATE' : 'CHECKING…' }}</span></div>
        <div class="lbc-ident"><span class="lbmark"><Icon name="lb" size="s" /></span><div class="copy"><h2>{{ form.label || 'lb-https-01' }}</h2><p>{{ typeObj?.label }} NodeBalancer · {{ regionObj?.label || '选择区域' }} {{ regionObj?.id || '' }}</p></div><span class="tag orange">HTTPS 终止</span></div>
        <div class="lbc-acct"><span class="acct"><i :style="{ background: accountColor(form.accountId) }"></i>{{ accountName }}</span><span>·</span><span>{{ accountEmail }}</span><span class="ok" :class="{ bad: preflight && !preflight.ok }">{{ preflight?.ok ? '✓ 节点与证书已校验' : preflight ? '请检查下方提示' : '正在校验…' }}</span></div>
        <div class="lbc-spec"><div class="sp"><span class="si"><Icon name="server" size="s" /></span><div><small>后端节点</small><b>{{ selectedNodes.length }} 个节点 <span class="sub">{{ selectedNodes.length ? '私网可达' : '待选择' }}</span></b></div></div><div class="sp"><span class="si"><Icon name="activity" size="s" /></span><div><small>监听规则</small><b>{{ form.httpEnabled ? 2 : 1 }} 条 <span class="sub">{{ form.httpEnabled ? 'HTTPS · HTTP' : 'HTTPS' }}</span></b></div></div></div>
        <div class="lbc-flowbox"><div class="ft">流量路径 <span>TRAFFIC FLOW</span></div>
          <div class="lbcflow"><span class="lbpill"><Icon name="lock" size="xs" /> HTTPS 443</span><span class="fa"><Icon name="arrowr" size="xs" /></span><span class="dest"><b>{{ selectedCert?.primaryDomain || '未选择证书' }}</b> · TLS 终止</span><span class="smalltag">主证书</span></div>
          <div class="lbcflow"><span class="lbpill">HTTPS 443</span><span class="fa"><Icon name="arrowr" size="xs" /></span><span class="dest"><b>{{ selectedNodes.length }} 个后端节点</b> :{{ form.backendPort }} · 轮询</span></div>
          <div class="lbcflow" v-if="form.httpEnabled"><span class="lbpill http">HTTP 80</span><span class="fa"><Icon name="arrowr" size="xs" /></span><span class="dest">转发到后端 :80</span><span class="smalltag">后端处理重定向</span></div>
        </div>
        <div class="lbc-certbox"><div class="cbhead"><span class="cbic"><Icon name="cert" size="s" /></span><div><b>{{ selectedCert?.name || '尚未选择证书' }}</b><small v-if="selectedCert">{{ selectedCert.issuer }} · {{ selectedCert.primaryDomain }}</small><small v-else>请选择可用证书或上传新证书</small></div><span class="exp" v-if="selectedCert">{{ certDays(selectedCert) }}</span></div><div class="cbchecks" v-if="selectedCert"><span><i>✓</i>证书有效</span><span><i>✓</i>私钥配对</span><span><i>✓</i>证书链完整</span><span style="margin-left:auto;color:#719180">recommended</span></div></div>
        <div class="lbc-checks"><div v-for="c in checks" :key="c.id" class="lbcheck" :class="{ bad: c.state === 'fail' }"><b>{{ c.state === 'ok' ? '✓' : c.state === 'info' ? 'i' : '!' }} {{ c.label }}</b><small>{{ c.detail }}</small></div></div>
        <div class="lbc-auto"><div class="at">创建后自动完成<span>AUTOMATION</span></div><div class="alist"><div class="astep"><i>1</i><div><b>分配公网地址</b><small>自动完成</small></div></div><span class="aa">→</span><div class="astep"><i>2</i><div><b>配置监听与后端</b><small>{{ selectedNodes.length }} 个节点</small></div></div><span class="aa">→</span><div class="astep"><i>3</i><div><b>部署证书与规则</b><small>HTTPS 443</small></div></div><span class="aa">→</span><div class="astep final"><i>✓</i><div><b>就绪</b><small>可接管流量</small></div></div></div></div>
        <div class="lbc-privacy"><span class="lpic"><Icon name="shield" size="s" /></span><div><b>证书只用于本次创建</b><small>私钥在服务端解密，不会出现在浏览器或操作日志中。</small></div></div>
        <div v-if="preflightErrors.length" class="lb-errors"><Icon name="alert" size="xs" /><div><span v-for="(e, i) in preflightErrors.slice(0, 4)" :key="i">{{ e }}</span></div></div>
        <div class="lbc-costarea"><div class="lbc-cost"><div><small>估算费用 · {{ typeObj?.label }} NodeBalancer</small><b>{{ costValue }}<span v-if="form.type === 'common'">/ 月</span></b></div><div class="lbc-costside">按小时计费，可随时释放<br>{{ form.type === 'premium' ? '高级类型最终价格以 Linode 账单为准' : '最终以 Linode 实际账单为准' }}</div></div><button type="button" class="lbc-cta" :disabled="!canSubmit" @click="submit"><span v-if="submitting" class="spin-ring"></span><Icon v-else name="bolt" size="s" class="bolt" />{{ submitting ? '正在创建…' : '创建负载均衡' }}<Icon v-if="!submitting" name="arrowr" size="s" class="arrow" /></button><div class="lbc-foot">创建后自动分配公网地址；后端节点需与 LB 同账号同地域。</div></div>
      </aside>
    </div>
    <div class="footnote lbcreate-foot"><span>HTTPS 在 NodeBalancer 终止；每个监听使用 1 张证书（不支持 SNI 多证书）。HTTP→HTTPS 跳转由后端应用配置，平台不会把未实现的能力写成自动 301。</span><span class="mono">LUMEN · CREATE NODEBALANCER</span></div>
  </div>
</div>`,
};
