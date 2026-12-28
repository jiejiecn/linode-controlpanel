import { ref, reactive, computed, watch, onMounted, onUnmounted } from 'vue';
import { api, store, loadResource, toast, accountColor, copyText } from '../common.js';
import { Icon } from '../ui.js';

const DAY = 86_400_000;
const HISTORY = { created: '上传并启用', updated: '编辑信息', enabled: '重新启用', disabled: '停用', replaced: '替换证书' };
const STATE_LABEL = { active: '可用', disabled: '已停用', valid: '有效', expiring: '即将到期', expired: '已过期' };

function sliceFp(fp) {
  const s = String(fp || '');
  return s.length > 28 ? s.slice(0, 17) + '…' + s.slice(-6) : s;
}
function openDialog(patch) {
  Object.assign(store.credentialDialog, { show: true, type: 'ssh', mode: 'create', item: null, onSaved: null, ...patch });
}
function dateOnly(iso) {
  if (!iso) return '—';
  const d = new Date(iso); if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' }).replaceAll('/', '-');
}
function whenText(iso) {
  if (!iso) return '从未使用';
  const d = new Date(iso), n = new Date();
  if (Number.isNaN(d.getTime())) return '—';
  const pad = x => String(x).padStart(2, '0');
  const hm = pad(d.getHours()) + ':' + pad(d.getMinutes());
  const same = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (same(d, n)) return '今天 ' + hm;
  const y = new Date(n.getFullYear(), n.getMonth(), n.getDate() - 1);
  if (same(d, y)) return '昨天 ' + hm;
    return window.LumI18n?.isEnglish ? `${d.getMonth() + 1}/${d.getDate()} ${hm}` : `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
}
function whenShort(iso) {
  if (!iso) return '—';
  const d = new Date(iso); if (Number.isNaN(d.getTime())) return '—';
  const pad = x => String(x).padStart(2, '0');
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function historyDetail(h) {
  const base = HISTORY[h.type] || h.type || '活动';
  return h.detail && h.detail !== base ? base + ' · ' + h.detail : base;
}
function algLabel(k) {
  const t = String(k.keyType || '');
  if (t === 'ssh-ed25519') return 'ED25519';
  if (t === 'ssh-rsa') return 'RSA ' + (k.keyBits || '');
  if (t.startsWith('ecdsa-sha2-')) return 'ECDSA P-' + (k.curve === 'nistp521' ? '521' : k.curve === 'nistp384' ? '384' : '256');
  return t || 'SSH';
}

export default {
  name: 'CredentialsView',
  components: { Icon },
  setup() {
    const res = store.res.credentials;
    const payload = computed(() => res.extra || { sshKeys: [], certificates: [], stats: null, accounts: [], serverTime: null });
    const sshAll = computed(() => payload.value.sshKeys || []);
    const certsAll = computed(() => payload.value.certificates || []);
    const loading = computed(() => res.loading && !res.loaded);
    const activeType = ref('ssh');
    const keyword = ref('');
    const accountFilter = ref('all');
    const stateFilter = ref('all');
    const selectedIds = reactive(new Set());
    const detailId = ref(null);
    const applyRefBusy = ref('');
    const menu = ref(null);
    const confirm = reactive({ show: false, kind: 'ssh', ids: [], busy: false });

    const stats = computed(() => payload.value.stats || {
      ssh: { total: 0, active: 0, disabled: 0, hosts: 0, templates: 0 },
      tls: { total: 0, valid: 0, expiring: 0, expired: 0, disabled: 0, lbRefs: 0 },
      total: 0, resourceRefs: 0, attention: 0,
    });
    const allAccountIds = computed(() => (store.accounts || []).map(a => a.id));
    const coveredAccounts = computed(() => new Set([...sshAll.value, ...certsAll.value].flatMap(x => x.accountIds || [])).size);
    const accountById = computed(() => Object.fromEntries([...(store.accounts || []), ...(payload.value.accounts || [])].map(a => [a.id, a])));
    function accountName(id) { return accountById.value[id]?.name || id; }
    function accountShort(id) {
      const n = accountName(id);
      return n === '海外业务' ? '海外' : n.replace(/账号$/, '');
    }
    function acctLabel(ids) {
      const all = allAccountIds.value;
      if (all.length && ids.length === all.length && all.every(id => ids.includes(id))) return '全部账号';
      if (ids.length <= 2) return ids.map(accountShort).join('、');
      return ids.map(accountShort).join('、');
    }
    function acctDots(ids) { return ids.map(id => accountColor(id)); }
    const keywordLower = computed(() => keyword.value.trim().toLowerCase());
    const accountNameBlob = ids => ids.map(accountName).join(' ');
    const sshFiltered = computed(() => sshAll.value.filter(k => {
      if (accountFilter.value !== 'all' && !k.accountIds.includes(accountFilter.value)) return false;
      if (stateFilter.value !== 'all' && k.status !== stateFilter.value) return false;
      if (!keywordLower.value) return true;
      return [k.name, k.description, k.fingerprint, k.comment, k.keyType, ...k.accountIds.map(accountName)].some(x => String(x || '').toLowerCase().includes(keywordLower.value));
    }));
    const certsFiltered = computed(() => certsAll.value.filter(c => {
      if (accountFilter.value !== 'all' && !c.accountIds.includes(accountFilter.value)) return false;
      if (stateFilter.value !== 'all' && c.state !== stateFilter.value) return false;
      if (!keywordLower.value) return true;
      return [c.name, c.primaryDomain, ...(c.sans || []), c.issuer, c.keyType, ...c.accountIds.map(accountName)].some(x => String(x || '').toLowerCase().includes(keywordLower.value));
    }));
    const visibleRows = computed(() => activeType.value === 'ssh' ? sshFiltered.value : certsFiltered.value);
    const stateOptions = computed(() => activeType.value === 'ssh'
      ? [['all', '全部状态'], ['active', '可用'], ['disabled', '已停用']]
      : [['all', '全部状态'], ['valid', '有效'], ['expiring', '即将到期'], ['expired', '已过期'], ['disabled', '已停用']]);
    const allVisibleSelected = computed(() => visibleRows.value.length > 0 && visibleRows.value.every(r => selectedIds.has(r.id)));
    const detail = computed(() => certsAll.value.find(c => c.id === detailId.value) || null);
    const detailHistory = computed(() => (detail.value?.history || []).slice(-3).reverse());

    function pct(value, total) { return total > 0 ? Math.round(value / total * 1000) / 10 + '%' : '0%'; }
    function expiredDays(c) {
      const ms = Date.parse(c.notAfter); return Number.isFinite(ms) ? Math.max(0, Math.ceil((Date.now() - ms) / DAY)) : 0;
    }
    function validityTitle(c) {
      if (c.state === 'expired') return `已过期 ${expiredDays(c)} 天`;
      if (c.state === 'disabled') return '已停用';
      return `剩余 ${c.daysLeft} 天`;
    }
    function validitySub(c) { return `${dateOnly(c.notAfter)} 到期`; }
    function validPct(c) {
      const a = Date.parse(c.notBefore), b = Date.parse(c.notAfter); if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return '0%';
      return Math.max(0, Math.min(100, Math.round((Date.now() - a) / (b - a) * 1000) / 10)) + '%';
    }
    function usedDays(c) { const a = Date.parse(c.notBefore); return Number.isFinite(a) ? Math.max(0, Math.floor((Date.now() - a) / DAY)) : 0; }
    function totalDays(c) { const a = Date.parse(c.notBefore), b = Date.parse(c.notAfter); return Number.isFinite(a) && Number.isFinite(b) ? Math.max(0, Math.round((b - a) / DAY)) : 0; }
    function sshUsageText(k) {
      const u = k.usage || {};
      if (u.hosts > 0) return { b: `${u.hosts} 台主机`, small: `${u.templates || 0} 个模板`, zero: false };
      if (u.templates > 0) return { b: '0 台主机', small: `${u.templates} 个模板`, zero: true };
      if (k.status !== 'active') return { b: '—', small: '停用后不计新增', zero: true };
      return { b: '未使用', small: '仅保存在凭据库', zero: true };
    }
    function certUsageText(c) {
      const refs = c.usage?.refs || [];
      if (!refs.length) return { b: '未引用', small: c.state === 'valid' || c.state === 'expiring' ? '可在创建时选择' : '不参与新建', zero: true };
      return { b: `${refs.length} 个 LB`, small: refs[0].label + (refs.length > 1 ? ` +${refs.length - 1}` : ''), zero: false };
    }
    function pillClass(state) { return state === 'valid' || state === 'active' ? 'ok' : state === 'expiring' ? 'warn' : state === 'expired' ? 'err' : 'off'; }
    function stateLabel(state) { return STATE_LABEL[state] || state; }
    function validityClass(c) { return c.state === 'expired' ? 'err-text' : c.state === 'expiring' ? 'soon-text' : 'valid-text'; }
    function visibleCountFor(type) { return type === 'ssh' ? stats.value.ssh.total : stats.value.tls.total; }
    function emptyTitle() {
      if (keywordLower.value || accountFilter.value !== 'all' || stateFilter.value !== 'all') return '没有匹配的凭据';
      return activeType.value === 'ssh' ? '还没有 SSH 公钥' : '还没有 HTTPS 证书';
    }
    function emptyCopy() {
      if (keywordLower.value || accountFilter.value !== 'all' || stateFilter.value !== 'all') return '换个关键词或筛选条件试试。';
      return activeType.value === 'ssh' ? '上传 OpenSSH 公钥后，创建主机时就能直接选择并注入，不需要重复粘贴。' : '上传完整证书链和私钥，验证通过后即可在创建负载均衡的 HTTPS 监听中复用。';
    }

    async function refresh(quiet = true) {
      await loadResource('credentials', { quiet });
      const ids = new Set([...sshAll.value, ...certsAll.value].map(x => x.id));
      for (const id of [...selectedIds]) if (!ids.has(id)) selectedIds.delete(id);
    }
    function openUpload() {
      openDialog({ type: activeType.value, mode: 'create', onSaved: async saved => {
        menu.value = null; await refresh(true);
        if (activeType.value === 'tls' && saved?.id) detailId.value = saved.id;
      } });
    }
    function switchType(t) { if (activeType.value === t) return; activeType.value = t; stateFilter.value = 'all'; selectedIds.clear(); menu.value = null; }
    function viewAttention() {
      const t = stats.value.tls;
      activeType.value = 'tls';
      stateFilter.value = t.expiring ? 'expiring' : t.expired ? 'expired' : 'all';
      selectedIds.clear(); menu.value = null;
    }
    function editItem(kind, item) { menu.value = null; openDialog({ type: kind, mode: 'edit', item, onSaved: async () => { await refresh(true); } }); }
    function replaceCert(c) { openDialog({ type: 'tls', mode: 'replace', item: c, onSaved: async () => { await refresh(true); } }); }

    function toggleSelect(id) { if (selectedIds.has(id)) selectedIds.delete(id); else selectedIds.add(id); }
    function toggleAllVisible() { const all = allVisibleSelected.value; for (const r of visibleRows.value) { if (all) selectedIds.delete(r.id); else selectedIds.add(r.id); } }
    async function bulkStatus(status) {
      const ids = [...selectedIds]; if (!ids.length) return;
      const kind = activeType.value;
      const endpoint = kind === 'ssh' ? 'ssh-keys' : 'certificates';
      let ok = 0; const errors = [];
      for (const id of ids) {
        try { await api(`/credentials/${endpoint}/${encodeURIComponent(id)}/status`, { method: 'PATCH', body: { status } }); ok++; }
        catch (e) { errors.push(e.message); }
      }
      if (ok) toast.push({ type: 'success', title: status === 'disabled' ? '已停用' : '已重新启用', desc: `${ok} 项凭据已更新` });
      if (errors.length) toast.push({ type: 'warn', title: '部分凭据未更新', desc: errors[0] });
      selectedIds.clear(); await refresh(true);
    }
    function openMenu(e, row) {
      const r = e.currentTarget.getBoundingClientRect();
      menu.value = { row, x: Math.max(8, Math.min(window.innerWidth - 186, r.right - 164)), y: Math.min(window.innerHeight - 140, r.bottom + 6) };
    }
    function toggleMenuStatus() {
      const row = menu.value?.row; menu.value = null; if (row) toggleStatus(row);
    }
    function menuEdit() { const row = menu.value?.row; if (row) editItem('ssh', row); }
    function menuDelete() { const row = menu.value?.row; menu.value = null; if (row) requestDelete('ssh', [row.id]); }
    async function toggleStatus(row) {
      const next = row.status === 'active' ? 'disabled' : 'active';
      try {
        await api(`/credentials/ssh-keys/${encodeURIComponent(row.id)}/status`, { method: 'PATCH', body: { status: next } });
        toast.push({ type: 'success', title: next === 'disabled' ? 'SSH 公钥已停用' : 'SSH 公钥已启用', desc: next === 'disabled' ? '之后的新建主机不再提供该密钥' : row.name });
        await refresh(true);
      } catch (e) { toast.push({ type: 'error', title: '操作失败', desc: e.message }); }
    }
    function requestDelete(kind, ids) {
      if (!ids.length) return;
      if (ids.length === 1) {
        const row = kind === 'ssh' ? sshAll.value.find(k => k.id === ids[0]) : certsAll.value.find(c => c.id === ids[0]);
        if (row?.usage?.total > 0) {
          const msg = kind === 'ssh' ? '该公钥仍被开机任务或模板引用，不能删除；可以先停用。' : '该证书仍被负载均衡监听引用，不能删除；可以先停用。';
          toast.push({ type: 'warn', title: '仍被引用，无法删除', desc: msg }); return;
        }
      }
      Object.assign(confirm, { show: true, kind, ids: [...ids], busy: false });
    }
    async function doConfirmDelete() {
      if (confirm.busy) return;
      confirm.busy = true;
      const kind = confirm.kind, ids = confirm.ids, endpoint = kind === 'ssh' ? 'ssh-keys' : 'certificates';
      let ok = 0; const errors = [];
      for (const id of ids) {
        try { await api(`/credentials/${endpoint}/${encodeURIComponent(id)}`, { method: 'DELETE' }); ok++; }
        catch (e) { errors.push(e.message); }
      }
      confirm.show = false; confirm.busy = false;
      if (ok) toast.push({ type: 'success', title: kind === 'ssh' ? 'SSH 公钥已删除' : 'HTTPS 证书已删除', desc: ok > 1 ? `${ok} 项已删除` : '' });
      if (errors.length) toast.push({ type: 'error', title: '部分凭据未删除', desc: errors[0] });
      selectedIds.clear(); await refresh(true);
      if (detailId.value && !certsAll.value.some(c => c.id === detailId.value)) detailId.value = null;
    }
    function openDetail(c) { menu.value = null; detailId.value = c.id; }
    async function drawerToggle() {
      if (!detail.value) return; const c = detail.value; const next = c.status === 'active' ? 'disabled' : 'active';
      try {
        await api(`/credentials/certificates/${encodeURIComponent(c.id)}/status`, { method: 'PATCH', body: { status: next } });
        toast.push({ type: 'success', title: next === 'disabled' ? 'HTTPS 证书已停用' : 'HTTPS 证书已启用', desc: next === 'disabled' ? '已运行的 LB 不会被改动' : c.name });
        await refresh(true);
      } catch (e) { toast.push({ type: 'error', title: '操作失败', desc: e.message }); }
    }
    function drawerDelete() { if (detail.value) requestDelete('tls', [detail.value.id]); }
    async function applyCertRef(ref) {
      if (!detail.value || applyRefBusy.value) return;
      applyRefBusy.value = ref.nodebalancerId;
      try {
        await api(`/accounts/${encodeURIComponent(ref.accountId)}/nodebalancers/${encodeURIComponent(ref.nodebalancerId)}/certificate`, { method: 'POST', body: { certificateId: detail.value.id } });
        toast.push({ type: 'success', title: 'HTTPS 监听已更新', desc: `${ref.label} 已切换到 ${detail.value.name} v${detail.value.version}` });
        await refresh(true);
      } catch (e) { toast.push({ type: 'error', title: '更新监听失败', desc: e.message }); }
      finally { applyRefBusy.value = ''; }
    }

    function onDocClick() { menu.value = null; }
    function onKey(e) { if (e.key === 'Escape') menu.value = null; }
    onMounted(async () => {
      document.addEventListener('mousedown', onDocClick); window.addEventListener('keydown', onKey);
      if (!res.loaded) await refresh(false); else refresh(true);
    });
    onUnmounted(() => { document.removeEventListener('mousedown', onDocClick); window.removeEventListener('keydown', onKey); });

    return { store, res, payload, sshAll, certsAll, loading, activeType, keyword, accountFilter, stateFilter, selectedIds, detailId, applyRefBusy, menu, confirm,
      stats, coveredAccounts, sshFiltered, certsFiltered, visibleRows, stateOptions, allVisibleSelected, detail, detailHistory,
      accountName, acctLabel, acctDots, algLabel, whenText, whenShort, sliceFp, dateOnly, pct, expiredDays, validityTitle, validitySub, validPct, usedDays, totalDays,
      sshUsageText, certUsageText, pillClass, stateLabel, validityClass, visibleCountFor, emptyTitle, emptyCopy, historyDetail,
      refresh, openUpload, switchType, viewAttention, editItem, replaceCert, toggleSelect, toggleAllVisible, bulkStatus, openMenu, toggleMenuStatus, menuEdit, menuDelete,
      toggleStatus, requestDelete, doConfirmDelete, openDetail, drawerToggle, drawerDelete, applyCertRef, copyText, closeMenu: () => { menu.value = null; },
      closeConfirm: () => { if (!confirm.busy) confirm.show = false; },
    };
  },
  template: `
<div class="boot-view cred-view">
  <div class="pagehead cv-head">
    <div class="htitle"><div class="eyebrow"><i></i>SECURITY<span class="sl">/</span><span class="cn">凭据</span><span class="sl">/</span><span>CREDENTIAL CENTER</span></div><h1>凭据中心</h1><p>集中管理 SSH 公钥与 HTTPS 证书。创建云主机或负载均衡时直接引用，不再重复上传。</p></div>
    <div class="headacts"><span class="cv-secure"><Icon name="lock" size="xs" />私钥 AES-256-GCM 加密 · 不可导出</span><button class="btn primary cv-uploadbtn" @click="openUpload"><Icon name="plus" size="xs" />{{ activeType === 'ssh' ? '上传 SSH 密钥' : '上传 HTTPS 证书' }}</button></div>
  </div>

  <div class="kpis cv-kpis">
    <div class="kpi"><div class="t"><span class="ic"><Icon name="key" /></span>SSH 公钥</div><div class="v">{{ stats.ssh.total }}<small>把公钥</small><small style="margin-left:auto;color:#6f8d7c">可用 {{ stats.ssh.active }} · 停用 {{ stats.ssh.disabled }}</small></div><div class="bar"><i :style="{ width: pct(stats.ssh.active, stats.ssh.total), background: '#263d32' }"></i><i :style="{ width: pct(stats.ssh.disabled, stats.ssh.total), background: '#c9d6cf' }"></i></div><div class="leg"><span><b style="background:#263d32"></b>{{ stats.ssh.active }} 把可用于新建</span><span><b style="background:#c9d6cf"></b>{{ stats.ssh.disabled }} 把已停用</span></div></div>
    <div class="kpi"><div class="t"><span class="ic orange"><Icon name="cert" /></span>HTTPS 证书</div><div class="v">{{ stats.tls.total }}<small>张证书</small><small style="margin-left:auto;color:#6f8d7c">有效 {{ stats.tls.valid }} · 需关注 {{ stats.tls.expiring + stats.tls.expired }}</small></div><div class="bar"><i :style="{ width: pct(stats.tls.valid, stats.tls.total), background: '#263d32' }"></i><i :style="{ width: pct(stats.tls.expiring, stats.tls.total), background: '#ff7a48' }"></i><i :style="{ width: pct(stats.tls.expired, stats.tls.total), background: '#df9a89' }"></i><i :style="{ width: pct(stats.tls.disabled, stats.tls.total), background: '#c9d6cf' }"></i></div><div class="leg"><span><b style="background:#263d32"></b>{{ stats.tls.valid }} 张有效</span><span><b style="background:#ff7a48"></b>{{ stats.tls.expiring }} 张即将到期</span><span><b style="background:#df9a89"></b>{{ stats.tls.expired }} 张已过期</span><span v-if="stats.tls.disabled"><b style="background:#c9d6cf"></b>{{ stats.tls.disabled }} 张已停用</span></div></div>
    <div class="kpi"><div class="t"><span class="ic blue"><Icon name="link" /></span>资源引用</div><div class="v">{{ stats.resourceRefs }}<small>处引用</small><small style="margin-left:auto;color:#6f8d7c">覆盖 {{ coveredAccounts }} 个账号</small></div><div class="bar"><i :style="{ width: pct(stats.ssh.hosts, stats.resourceRefs), background: '#263d32' }"></i><i :style="{ width: pct(stats.ssh.templates, stats.resourceRefs), background: '#6c95af' }"></i><i :style="{ width: pct(stats.tls.lbRefs, stats.resourceRefs), background: '#ff6434' }"></i></div><div class="leg"><span><b style="background:#263d32"></b>云主机 {{ stats.ssh.hosts }}</span><span><b style="background:#6c95af"></b>开机模板 {{ stats.ssh.templates }}</span><span><b style="background:#ff6434"></b>LB 引用 {{ stats.tls.lbRefs }}</span></div></div>
    <div class="kpi"><div class="t"><span class="ic orange"><Icon name="alert" /></span>需要关注</div><div class="v">{{ stats.attention }}<small>条提醒</small><small class="cv-attention-link" @click="viewAttention">查看 →</small></div><div class="bar"><i :style="{ width: stats.attention ? pct(stats.tls.expiring, stats.attention) : '0%', background: '#ff7a48' }"></i><i :style="{ width: stats.attention ? pct(stats.tls.expired, stats.attention) : '0%', background: '#df9a89' }"></i></div><div class="leg"><span><b style="background:#ff7a48"></b>{{ stats.tls.expiring }} 张即将到期</span><span><b style="background:#df9a89"></b>{{ stats.tls.expired }} 张已过期</span></div></div>
  </div>

  <div class="cv-toolbar">
    <div class="seg"><button type="button" :class="{ on: activeType === 'ssh' }" @click="switchType('ssh')"><i class="tabdot"></i>SSH 密钥 <b>{{ stats.ssh.total }}</b></button><button type="button" :class="{ on: activeType === 'tls' }" @click="switchType('tls')"><i class="tabdot"></i>HTTPS 证书 <b>{{ stats.tls.total }}</b></button></div>
    <span class="sp"></span>
    <label class="cv-search"><Icon name="search" size="xs" /><input v-model="keyword" :placeholder="activeType === 'ssh' ? '搜索名称、备注或 SHA-256 指纹' : '搜索名称、主域名或签发机构'" spellcheck="false" /></label>
    <label class="cv-select"><select v-model="accountFilter" aria-label="按适用账号筛选"><option value="all">全部账号</option><option v-for="a in store.accounts" :key="a.id" :value="a.id">{{ a.name }}</option></select><Icon name="chev" size="xs" /></label>
    <label class="cv-select"><select v-model="stateFilter" aria-label="按状态筛选"><option v-for="o in stateOptions" :key="o[0]" :value="o[0]">{{ o[1] }}</option></select><Icon name="chev" size="xs" /></label>
  </div>

  <div class="cv-tablepanel">
    <template v-if="activeType === 'tls' && (stats.tls.expiring > 0 || stats.tls.expired > 0)">
      <div class="cv-notice"><span class="bell"><Icon name="alert" size="xs" /></span><span><b>{{ stats.tls.expiring ? stats.tls.expiring + ' 张证书将在 30 天内到期' : '有证书已经过期' }}</b><template v-if="stats.tls.expiring"> · 即将到期的证书仍可用于新建，但会带出橙色提醒。</template><template v-if="stats.tls.expired"> · 已过期证书不会出现在创建页，但仍保留在凭据中心。</template></span><button class="link" type="button" @click="stateFilter = stats.tls.expiring ? 'expiring' : 'expired'">查看并替换 <Icon name="arrowr" size="xs" /></button></div>
    </template>
    <div v-if="selectedIds.size" class="cv-bulkbar"><b>已选 {{ selectedIds.size }} 项</b><button type="button" @click="bulkStatus('disabled')">停用</button><button type="button" @click="bulkStatus('active')">重新启用</button><button type="button" class="danger" @click="requestDelete(activeType, [...selectedIds])">删除</button><span class="sp"></span><button type="button" class="cancel" @click="selectedIds.clear()">取消选择</button></div>

    <template v-if="loading"><div class="cv-loading"><div v-for="i in 5" :key="i" class="skel" :style="{ width: (88 - i * 11) + '%' }"></div></div></template>
    <template v-else>
      <!-- SSH table -->
      <template v-if="activeType === 'ssh'">
        <div class="thead ssh-grid"><button type="button" class="cv-cb" :class="{ on: allVisibleSelected }" title="选择当前列表" @click="toggleAllVisible"><Icon v-if="allVisibleSelected" name="check" size="xs" /></button><span>名称 <span class="th-en">NAME</span></span><span>SHA-256 指纹 <span class="th-en">FINGERPRINT</span></span><span>算法</span><span>适用账号</span><span>使用情况</span><span>最近使用</span><span>状态</span><span style="text-align:right">操作</span></div>
        <template v-if="sshFiltered.length">
          <div v-for="k in sshFiltered" :key="k.id" class="trow ssh-grid">
            <button type="button" class="cv-cb" :class="{ on: selectedIds.has(k.id) }" @click="toggleSelect(k.id)"><Icon v-if="selectedIds.has(k.id)" name="check" size="xs" /></button>
            <div class="keycell"><span class="keymark ssh"><Icon name="key" size="s" /></span><div class="keycopy"><b>{{ k.name }}</b><small>{{ k.description || '未填写用途备注' }}</small></div></div>
            <div class="fp"><span :title="k.fingerprint">{{ sliceFp(k.fingerprint) }}</span><button type="button" class="copyico" title="复制指纹" @click="copyText(k.fingerprint)"><Icon name="copy" size="xs" /></button></div>
            <span class="alg">{{ algLabel(k) }}</span>
            <div class="acctline"><span class="acctdots"><i v-for="(c, i) in acctDots(k.accountIds)" :key="i" :style="{ background: c }"></i></span>{{ acctLabel(k.accountIds) }}</div>
            <div class="usage"><b :class="{ zero: sshUsageText(k).zero }">{{ sshUsageText(k).b }}</b><small>{{ sshUsageText(k).small }}</small></div>
            <div class="recent"><b :class="{ muted: !k.usage?.lastUsedAt }">{{ whenText(k.usage?.lastUsedAt) }}</b><small>{{ dateOnly(k.createdAt) }} 上传</small></div>
            <div><span class="pill" :class="pillClass(k.status)"><i></i>{{ stateLabel(k.status) }}</span></div>
            <div class="rowacts"><button type="button" class="ic-btn" title="复制公钥" @click="copyText(k.publicKey)"><Icon name="copy" size="xs" /></button><button type="button" class="ic-btn" title="更多操作" @click.stop="openMenu($event, k)"><span class="cv-more">•••</span></button></div>
          </div>
        </template>
        <div v-else class="cv-empty"><span class="cei"><Icon :name="keyword || accountFilter !== 'all' || stateFilter !== 'all' ? 'search' : 'key'" size="l" /></span><h3>{{ emptyTitle() }}</h3><p>{{ emptyCopy() }}</p><button v-if="!(keyword || accountFilter !== 'all' || stateFilter !== 'all')" class="btn primary" @click="openUpload"><Icon name="plus" size="xs" />上传 SSH 密钥</button></div>
      </template>
      <!-- HTTPS table -->
      <template v-else>
        <div class="thead cert-grid"><button type="button" class="cv-cb" :class="{ on: allVisibleSelected }" title="选择当前列表" @click="toggleAllVisible"><Icon v-if="allVisibleSelected" name="check" size="xs" /></button><span>证书 / 主域名 <span class="th-en">CERTIFICATE</span></span><span>适用账号</span><span>签发机构 / 算法 <span class="th-en">ISSUER</span></span><span>有效期 <span class="th-en">VALIDITY</span></span><span>引用</span><span>状态</span><span style="text-align:right">操作</span></div>
        <template v-if="certsFiltered.length">
          <div v-for="c in certsFiltered" :key="c.id" class="trow cert-grid">
            <button type="button" class="cv-cb" :class="{ on: selectedIds.has(c.id) }" @click="toggleSelect(c.id)"><Icon v-if="selectedIds.has(c.id)" name="check" size="xs" /></button>
            <div class="keycell"><span class="keymark tls"><Icon name="cert" size="s" /></span><div class="keycopy"><b class="mono">{{ c.name }}</b><small class="mono">{{ c.primaryDomain }}</small></div></div>
            <div class="acctline"><span class="acctdots"><i v-for="(col, i) in acctDots(c.accountIds)" :key="i" :style="{ background: col }"></i></span>{{ acctLabel(c.accountIds) }}</div>
            <div class="usage"><b class="issuer-name" style="font-weight:500" :title="c.issuer">{{ c.issuer }}</b><small>{{ c.keyType }}</small></div>
            <div class="recent"><b :class="validityClass(c)">{{ validityTitle(c) }}</b><small>{{ validitySub(c) }}</small></div>
            <div class="usage"><b :class="{ zero: certUsageText(c).zero }">{{ certUsageText(c).b }}</b><small>{{ certUsageText(c).small }}</small></div>
            <div><span class="pill" :class="pillClass(c.state)"><i></i>{{ stateLabel(c.state) }}</span></div>
            <div class="rowacts"><button type="button" class="minilink ghost" @click="openDetail(c)">详情 <Icon name="arrowr" size="xs" /></button></div>
          </div>
        </template>
        <div v-else class="cv-empty"><span class="cei"><Icon :name="keyword || accountFilter !== 'all' || stateFilter !== 'all' ? 'search' : 'cert'" size="l" /></span><h3>{{ emptyTitle() }}</h3><p>{{ emptyCopy() }}</p><button v-if="!(keyword || accountFilter !== 'all' || stateFilter !== 'all')" class="btn primary" @click="openUpload"><Icon name="plus" size="xs" />上传 HTTPS 证书</button></div>
      </template>
    </template>
    <div class="tfoot"><span v-if="activeType === 'ssh'">共 {{ stats.ssh.total }} 把公钥 · {{ stats.ssh.active }} 把可用于新建 · {{ stats.ssh.disabled }} 把已停用<span class="dot"></span>勾选后可批量停用或删除</span><span v-else>共 {{ stats.tls.total }} 张证书 · {{ stats.tls.valid }} 张有效 · {{ stats.tls.expiring }} 张即将到期 · {{ stats.tls.expired }} 张已过期<span class="dot"></span>过期与停用证书不会出现在创建页</span><span class="mono">LUMEN · CREDENTIALS / {{ payload.serverTime ? whenShort(payload.serverTime) : '—' }}</span></div>
  </div>

  <div class="cv-info-strip">
    <div class="cv-info-card"><span class="ic"><Icon :name="activeType === 'ssh' ? 'shield' : 'clock'" size="s" /></span><div v-if="activeType === 'ssh'"><b>删除有守卫，停用不伤存量</b><p>仍被主机、开机任务或模板引用的公钥不能直接删除；停用只影响之后的新建，不会回收已注入的公钥。</p></div><div v-else><b>有效期自动计算，续期不靠记忆</b><p>剩余不足 30 天标记为“即将到期”，过期后退出可选列表；平台不会自动续期，也不会自动删除证书。</p></div></div>
    <div class="cv-info-card"><span class="ic"><Icon :name="activeType === 'ssh' ? 'layers' : 'lock'" size="s" /></span><div v-if="activeType === 'ssh'"><b>选择即注入，不需要二次上传</b><p>创建主机时选择 1–N 把公钥写入 authorized_keys；刚上传的密钥会即时出现在可选列表。</p></div><div v-else><b>私钥只进不出</b><p>上传后用 AES-256-GCM 加密保存，仅在创建负载均衡时由服务端解密；界面不回显，也不提供下载或导出。</p></div></div>
  </div>

  <div class="footnote cv-foot"><span>凭据保存在本机数据目录；SSH 仅保存公钥，HTTPS 私钥加密存储；所有创建操作都会再次校验权限与引用关系。</span><span class="mono">LUMEN · CREDENTIAL CENTER / LOCAL VAULT</span></div>

  <!-- SSH more menu -->
  <div v-if="menu" class="cv-menu" :style="{ left: menu.x + 'px', top: menu.y + 'px' }" @mousedown.stop>
    <button type="button" @click="menuEdit"><Icon name="edit" size="xs" />编辑信息</button>
    <button type="button" @click="toggleMenuStatus"><Icon :name="menu.row.status === 'active' ? 'stop' : 'power'" size="xs" />{{ menu.row.status === 'active' ? '停用' : '重新启用' }}</button>
    <button type="button" class="danger" :disabled="menu.row.usage?.total > 0" :title="menu.row.usage?.total > 0 ? '仍被引用，不能删除' : ''" @click="menuDelete"><Icon name="trash" size="xs" />删除公钥</button>
  </div>

  <!-- certificate detail drawer -->
  <template v-if="detail">
    <div class="cv-drawer-scrim" @click="detailId = null"></div>
    <aside class="cv-drawer" aria-label="HTTPS 证书详情">
      <div class="cd-head">
        <div class="deyebrow"><i></i>HTTPS CERTIFICATE<span class="sl">/</span><span class="cn">证书详情</span><span class="sl">/</span>DETAIL</div>
        <div class="cdtitle"><span class="keymark tls"><Icon name="cert" size="s" /></span><div class="copy"><h2>{{ detail.name }}</h2><p>{{ detail.primaryDomain }} · {{ detail.issuer }}</p></div><span class="pill" :class="pillClass(detail.state)"><i></i>{{ stateLabel(detail.state) }}</span><button class="ic-btn cd-edit" title="编辑信息" @click="editItem('tls', detail)"><Icon name="edit" size="xs" /></button><button class="cd-close" title="关闭" @click="detailId = null"><Icon name="x" size="xs" /></button></div>
      </div>
      <div class="cd-body">
        <section class="valid-card"><div class="vctop"><span class="cap">证书有效期<span>VALIDITY WINDOW</span></span><span class="auto"><Icon name="clock" size="xs" />状态按服务器时间实时计算</span></div><div class="vcmain"><div class="days"><b v-if="detail.state !== 'expired' && detail.state !== 'disabled'">{{ detail.daysLeft }}</b><span v-if="detail.state !== 'expired' && detail.state !== 'disabled'">天后到期</span><span v-else>{{ detail.state === 'expired' ? '已过期 ' + expiredDays(detail) + ' 天' : '证书已停用' }}</span></div><div class="datebox"><small>有效期 · {{ detail.chainLength }} 张证书链</small><strong>{{ dateOnly(detail.notBefore) }} → {{ dateOnly(detail.notAfter) }}</strong></div></div><div class="vcbar"><i :style="{ width: validPct(detail) }"></i></div><div class="vclabels"><span>{{ dateOnly(detail.notBefore) }} 签发</span><span class="mid">已过 {{ usedDays(detail) }} 天 · 共 {{ totalDays(detail) }} 天</span><span>{{ dateOnly(detail.notAfter) }} 到期</span></div></section>
        <div class="cd-grid"><section class="dsec domains"><div class="sk">覆盖域名<span class="en">SUBJECT / SAN</span></div><div class="primary"><Icon name="globe" size="s" />{{ detail.primaryDomain }}</div><div class="santags"><span v-for="d in detail.sans" :key="d" class="santag">{{ d }}</span></div><div class="domnote"><Icon name="info" size="xs" />共 {{ detail.sans.length }} 个名称；通配符仅覆盖一级子域。</div></section><section class="dsec"><div class="sk">证书信息<span class="en">X.509</span></div><div class="metagrid"><div><small>ISSUER</small><b>{{ detail.issuer }}</b></div><div><small>ALGORITHM</small><b>{{ detail.keyType }}</b></div><div><small>SERIAL</small><b class="mono">{{ sliceFp(detail.serialNumber) }}</b></div><div><small>VERSION</small><b>v{{ detail.version }} · 链 {{ detail.chainLength }} 张</b></div><div class="wide"><small>SHA-256 FINGERPRINT</small><b class="mono cv-fpline">{{ detail.fingerprint }} <button type="button" class="copyico" @click="copyText(detail.fingerprint)"><Icon name="copy" size="xs" /></button></b></div></div></section></div>
        <div class="vault"><span class="vic"><Icon name="lock" size="s" /></span><div><b>私钥受保护 · 仅在创建负载均衡时由服务端解密</b><small>AES-256-GCM 加密保存；界面永不回显，不提供下载、复制或导出。</small></div><span class="vtag">不可导出</span></div>
        <section class="refs"><div class="rhead"><b>被引用<span>USED BY · {{ detail.usage?.total || 0 }}</span></b><span class="link">共 {{ detail.usage?.total || 0 }} 个监听</span></div>
          <div class="reflist" v-if="detail.usage?.refs?.length"><div v-for="r in detail.usage.refs" :key="(r.accountId || '') + ':' + r.nodebalancerId + ':' + r.port + ':' + (r.external ? 'ext' : 'platform')" class="refrow"><span class="ric"><Icon name="lb" size="s" /></span><div class="rcopy"><b>{{ r.label }}</b><small>{{ r.regionLabel || r.region }} {{ r.region }} · HTTPS {{ r.port }} · {{ r.external ? '外部/CCM 监听' : '主证书' }}</small></div><span class="rtag"><template v-if="r.external"><span class="pill" :class="r.versionMatch ? 'ok' : 'warn'" :title="'由 LKE CCM 或外部创建的 HTTPS 监听；证书库只读识别，不从此处更新'"><i></i>{{ r.versionMatch ? '外部/CCM 运行中' : (r.certificateVersion ? '外部/CCM v' + r.certificateVersion : '外部/CCM 旧版本') }}</span></template><template v-else-if="r.versionMatch"><span class="pill ok"><i></i>运行中</span></template><template v-else><span class="pill warn"><i></i>待更新</span><button type="button" class="refapply" :disabled="applyRefBusy === r.nodebalancerId" @click="applyCertRef(r)">{{ applyRefBusy === r.nodebalancerId ? '更新中…' : '更新监听' }}</button></template></span></div></div>
          <div v-else class="refs-empty"><Icon name="info" size="xs" /><span>尚未被任何负载均衡引用，可在创建 LB 时选择。</span></div>
          <div v-if="detail.usage?.refs?.some(r => r.external)" class="dim" style="font-size:var(--fs-label);margin-top:6px">“外部/CCM”监听由 LKE CCM 或外部创建，仅只读识别引用；不会从此处自动切换证书。</div>
        </section>
        <section class="history"><div class="hhead"><b>最近活动<span>ACTIVITY</span></b><span class="link">最近 {{ detailHistory.length }} 条</span></div><div class="hlist"><template v-for="(h, hi) in detailHistory" :key="hi"><div class="hevent" :class="{ latest: hi === 0 }"><span class="hdot"></span><div><b :title="historyDetail(h)">{{ historyDetail(h) }}</b><small>{{ whenShort(h.at) }}</small></div><span class="harrow" v-if="hi < detailHistory.length - 1">→</span></div></template></div></section>
        <section class="switchbox"><div class="shead"><b>替换证书时会发生什么<span>REPLACEMENT</span></b></div><div class="switchsteps"><div class="swstep"><i>01</i><div><b>验证新文件</b><small>证书链、私钥配对、有效期与域名</small></div></div><span class="swarrow">→</span><div class="swstep"><i>02</i><div><b>生成新版本</b><small>旧版本留在服务端供回滚</small></div></div><span class="swarrow">→</span><div class="swstep"><i>03</i><div><b>由你确认切换</b><small>已引用的 LB 不会自动更新监听</small></div></div></div></section>
        <section class="policybox"><div class="phead"><b>到期与提醒策略<span>EXPIRY POLICY</span></b><span class="pstate">当前：{{ detail.state === 'expiring' ? '已进入 30 天提醒窗口' : detail.state === 'expired' ? '已过期，退出可选列表' : detail.state === 'disabled' ? '已停用' : '距提醒窗口还有 ' + Math.max(0, detail.daysLeft - 30) + ' 天' }}</span></div><div class="policyrows"><div class="prow"><span class="pdot"></span><b>提前 30 天</b><small>标记为“即将到期”，在凭据列表与创建页提醒</small></div><div class="prow"><span class="pdot"></span><b>到期之后</b><small>退出可选列表，已引用的负载均衡会有证书风险</small></div><div class="prow"><span class="pdot"></span><b>任何阶段</b><small>不自动续期、不自动切换监听，也不会自动删除凭据</small></div></div></section>
      </div>
      <div class="cd-foot"><button v-if="detail.usage?.total" type="button" class="cannot" disabled><Icon name="lock" size="xs" />使用中，不能删除</button><button v-else type="button" class="cannot can" @click="drawerDelete"><Icon name="trash" size="xs" />删除证书</button><div class="acts"><button type="button" class="mbtn ghost" @click="drawerToggle">{{ detail.status === 'active' ? '停用' : '重新启用' }}</button><button type="button" class="mbtn primary" @click="replaceCert(detail)"><Icon name="refresh" size="xs" />替换证书</button></div></div>
    </aside>
  </template>

  <!-- delete confirm -->
  <div v-if="confirm.show" class="cred-confirm-mask" @mousedown.self="closeConfirm">
    <div class="cred-confirm" role="alertdialog" aria-modal="true">
      <span class="ci"><Icon name="trash" size="s" /></span>
      <h3>删除 {{ confirm.ids.length > 1 ? confirm.ids.length + ' 项' : '这' + (confirm.kind === 'ssh' ? '把 SSH 公钥' : '张 HTTPS 证书') }}？</h3>
      <p>删除后无法恢复。{{ confirm.kind === 'ssh' ? '已运行主机上的公钥不会被回收，但之后无法再用它在平台内创建主机。' : '已运行的负载均衡不会被改动；如果仍被引用，服务端会拒绝删除。' }}</p>
      <div class="cf-actions"><button type="button" class="btn sm" @click="closeConfirm">取消</button><button type="button" class="btn sm d" :disabled="confirm.busy" @click="doConfirmDelete"><span v-if="confirm.busy" class="spin-ring"></span>删除</button></div>
    </div>
  </div>
</div>`,
};
