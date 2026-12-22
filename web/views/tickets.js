import { ref, reactive, computed, watch, onMounted, onUnmounted } from 'vue';
import { api, store, loadResource, toast, toDate, accountColor, canWrite } from '../common.js';
import { Icon, Pill, Modal } from '../ui.js';
import {
  TICKET_STATUS_FILTERS, ticketStats, filterTickets, ticketStatus, ticketSeverity,
  ticketDescriptionPreview, ticketEntityText, canReplyTicket,
} from '../tickets.js';

const pad = n => String(n).padStart(2, '0');
function fmtWhen(s, withYear = false) {
  const d = toDate(s);
  if (!d) return '—';
  return `${withYear ? d.getFullYear() + '-' : ''}${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
const keyOf = t => `${t.accountId}:${t.id}`;
const isSupportReply = by => /support|linode/i.test(String(by || ''));

export default {
  props: ['active'],
  components: { Icon, Pill, Modal },
  template: `
<div class="tickets-page">
  <div class="kpis tk-kpis">
    <div class="kpi"><div class="t"><span class="ico"><Icon name="ticket" /></span>全部工单</div><div class="v">{{ stats.total }}<small>个工单</small></div></div>
    <div class="kpi"><div class="t"><span class="ico orange"><Icon name="message" /></span>待处理</div><div class="v">{{ stats.new }}<small :class="stats.new ? 'o' : ''">{{ stats.new ? '等待支持团队响应' : '没有新的工单' }}</small></div></div>
    <div class="kpi"><div class="t"><span class="ico blue"><Icon name="activity" /></span>处理中</div><div class="v">{{ stats.open }}<small>正在跟进</small></div></div>
    <div class="kpi"><div class="t"><span class="ico"><Icon name="check" /></span>已关闭</div><div class="v">{{ stats.closed }}<small>历史记录</small></div></div>
  </div>

  <div v-for="a in failedAccounts" :key="a.id" class="alert" :class="a.errorKind === 'scope' ? 'o' : 'r'">
    <Icon name="alert" size="s" /><span><b>{{ a.name }}</b> {{ a.errorKind === 'scope' ? '的 Token 没有账号（Account）只读权限，无法查看支持工单' : '的支持工单加载失败' }}：{{ a.error }}</span>
    <span class="sp"></span><a @click="store.showAccounts = true">查看账号</a>
  </div>

  <div class="tk-layout">
    <aside class="tk-list-panel">
      <div class="tk-list-head">
        <div><b>工单列表</b><span>{{ filtered.length }} / {{ items.length }} 个</span></div>
        <button class="btn p" :disabled="!canCreate" :title="canCreate ? '' : '添加具有 Account 读写权限的 Token 后可以创建工单'" @click="openCreate"><Icon name="plus" size="s" />新建工单</button>
      </div>
      <div class="tk-list-tools">
        <div class="tk-status-tabs">
          <button v-for="f in TICKET_STATUS_FILTERS" :key="f.value" :class="{ on: statusFilter === f.value }" @click="statusFilter = f.value">{{ f.label }}<b>{{ countForStatus(f.value) }}</b></button>
        </div>
        <div class="tk-account-chips">
          <button :class="{ on: accountFilter === null }" @click="accountFilter = null">全部账号<b>{{ items.length }}</b></button>
          <button v-for="a in store.accounts" :key="a.id" :class="{ on: accountFilter === a.id }" @click="accountFilter = a.id"><i :style="{ background: accountColor(a.id) }"></i>{{ a.name }}<b>{{ countForAccount(a.id) }}</b></button>
        </div>
      </div>
      <div v-if="!res.loaded && res.loading" class="tk-list-body">
        <div v-for="i in 4" :key="i" class="tk-skel"><div class="skel" style="width:38%;height:10px"></div><div class="skel" style="width:88%;height:14px;margin-top:12px"></div><div class="skel" style="width:64%;height:10px;margin-top:10px"></div></div>
      </div>
      <div v-else-if="!filtered.length" class="tk-list-empty">
        <div class="ei"><Icon :name="keyword || accountFilter || statusFilter !== 'all' ? 'search' : 'message'" size="l" /></div>
        <h3>{{ keyword || accountFilter || statusFilter !== 'all' ? '没有符合条件的工单' : '还没有支持工单' }}</h3>
        <p>{{ keyword || accountFilter || statusFilter !== 'all' ? '调整账号、状态或搜索关键词后再试。' : '遇到资源或计费问题时，可以直接在这里向 Linode 支持团队提交工单。' }}</p>
        <button v-if="!items.length && canCreate" class="btn p" @click="openCreate"><Icon name="plus" size="s" />新建工单</button>
      </div>
      <div v-else class="tk-list-body">
        <button v-for="t in filtered" :key="t.accountId + ':' + t.id" class="tk-item" :class="{ on: selected === keyOf(t) }" @click="select(t)">
          <div class="tk-item-top"><span class="tk-id">#{{ t.id }}</span><span class="tk-sev" :class="'sev-' + t.severity">{{ ticketSeverity(t.severity).label }}优先级</span><Pill :tone="ticketStatus(t.status).tone">{{ ticketStatus(t.status).label }}</Pill></div>
          <b>{{ t.summary }}</b>
          <p>{{ preview(t.description) }}</p>
          <div class="tk-item-meta"><span><i class="tk-dot" :style="{ background: accountColor(t.accountId) }"></i>{{ t.accountName }}</span><span class="tk-item-date">{{ fmtWhen(t.updated) }}</span></div>
        </button>
      </div>
      <div class="tk-list-foot"><span><span v-if="res.loading" class="spin-ring" style="width:9px;height:9px;margin-right:5px"></span>{{ res.loaded ? items.length + ' 个工单 · 跨 ' + store.accounts.length + ' 个账号' : '正在读取工单' }}</span>
        <span class="switch" :class="{ on: autoRefresh }" @click="toggleAuto"><i></i>每 60 秒自动刷新</span></div>
    </aside>

    <section class="tk-detail-panel">
      <div v-if="detailLoading" class="tk-detail-loading"><span class="spin-ring"></span>正在读取工单会话…</div>
      <div v-else-if="detailError" class="tk-detail-empty">
        <div class="ei"><Icon name="alert" size="l" /></div>
        <h3>工单读取失败</h3><p>{{ detailError }}</p>
        <button class="btn" @click="retryDetail"><Icon name="refresh" size="s" />重试</button>
      </div>
      <div v-else-if="!detail" class="tk-detail-empty">
        <div class="ei"><Icon name="message" size="l" /></div>
        <h3>选择一张工单查看会话</h3><p>左侧选择已提交的工单，查看问题描述、支持团队的回复以及处理进度。</p>
      </div>
      <template v-else>
        <header class="tk-detail-head">
          <div class="tk-detail-title">
            <div class="tk-detail-kickers"><span class="tk-id">#{{ detail.id }}</span><span class="tk-sev" :class="'sev-' + detail.severity">{{ ticketSeverity(detail.severity).label }}优先级</span><Pill :tone="ticketStatus(detail.status).tone">{{ ticketStatus(detail.status).label }}</Pill></div>
            <h2>{{ detail.summary }}</h2>
            <div class="tk-detail-sub"><span><i class="tk-dot" :style="{ background: accountColor(detail.accountId) }"></i>{{ detail.accountName }}</span><span>由 {{ detail.opened_by || '我们' }} 创建于 {{ fmtWhen(detail.created, true) }}</span><span v-if="detail.updated">最近更新 {{ fmtWhen(detail.updated, true) }}</span></div>
          </div>
          <button class="btn sm" :disabled="detailLoading" @click="retryDetail"><span v-if="detailLoading" class="spin-ring"></span><Icon v-else name="refresh" size="s" />刷新会话</button>
        </header>
        <div v-if="detail.entity || detail.attachments" class="tk-entity-row">
          <span v-if="detail.entity" class="tk-entity"><Icon name="link" size="xs" />{{ entityText(detail.entity) }}</span>
          <span v-if="detail.attachments" class="tk-entity"><Icon name="layers" size="xs" />{{ detail.attachments }} 个附件</span>
        </div>
        <div class="tk-thread" ref="threadEl">
          <div class="tk-day"><span>问题描述</span></div>
          <article class="tk-msg from-user">
            <div class="tk-avatar user">{{ (detail.opened_by || 'U')[0].toUpperCase() }}</div>
            <div class="tk-msg-main">
              <div class="tk-msg-meta"><b>{{ detail.opened_by || '提交人' }}</b><span>{{ fmtWhen(detail.created, true) }}</span></div>
              <div class="tk-bubble"><p>{{ detail.description }}</p></div>
            </div>
          </article>
          <template v-for="(r, i) in (detail.replies || [])" :key="r.id || i">
            <article class="tk-msg" :class="isSupportReply(r.created_by) ? 'from-support' : 'from-user'">
              <div class="tk-avatar" :class="isSupportReply(r.created_by) ? 'support' : 'user'"><Icon v-if="isSupportReply(r.created_by)" name="headset" size="s" /><template v-else>{{ (r.created_by || 'U')[0].toUpperCase() }}</template></div>
              <div class="tk-msg-main">
                <div class="tk-msg-meta"><b>{{ r.created_by || '支持团队' }}</b><span v-if="isSupportReply(r.created_by)" class="tk-support-tag">LINODE SUPPORT</span><span>{{ fmtWhen(r.created, true) }}</span></div>
                <div class="tk-bubble"><p>{{ r.description }}</p></div>
              </div>
            </article>
          </template>
          <div v-if="detail.status === 'new' && !(detail.replies || []).length" class="tk-waiting"><span class="spin-ring" style="width:10px;height:10px"></span>工单已提交，等待 Linode 支持团队响应。</div>
        </div>
        <footer class="tk-composer" :class="{ disabled: !replyAllowed }">
          <template v-if="replyAllowed">
            <div class="tk-composer-label"><Icon name="reply" size="s" /><span>回复工单</span><span class="dim">以 {{ store.auth?.user || '面板管理员' }} 的身份发送</span></div>
            <div class="tk-composer-row">
              <textarea v-model="replyText" class="tk-textarea" rows="3" maxlength="65000" :disabled="sending" placeholder="补充信息或回复支持团队…（Ctrl + Enter 发送）" @keydown.ctrl.enter="sendReply" @keydown.meta.enter="sendReply"></textarea>
              <button class="btn p tk-send" :disabled="sending || !replyText.trim()" @click="sendReply"><span v-if="sending" class="spin-ring"></span><Icon v-else name="send" size="s" />{{ sending ? '发送中' : '发送回复' }}</button>
            </div>
          </template>
          <div v-else class="tk-closed-note"><Icon :name="detail.status === 'closed' ? 'lock' : 'eye'" size="s" /><span>{{ !canWrite(detail.accountId, 'tickets') ? '当前账号的 Token 只有账号只读权限，无法回复这张工单。' : '这张工单已关闭，无法继续回复；如有新问题，请创建一张新工单。' }}</span></div>
        </footer>
      </template>
    </section>
  </div>

  <Modal :show="showCreate" title="创建支持工单" icon="message" :width="640" @close="showCreate = false" sub="工单会以所选 Linode 账号的身份提交给官方支持团队">
    <div class="tk-form">
      <div class="tk-form-row">
        <div class="field"><label>提交账号 <em>*</em></label>
          <select v-model="form.accountId" class="tk-select" :disabled="creating">
            <option v-for="a in writableAccounts" :key="a.id" :value="a.id">{{ a.name }}{{ a.email ? ' · ' + a.email : '' }}</option>
          </select>
          <div class="hint">只列出拥有 Account 读写权限的账号。</div>
        </div>
        <div class="field tk-sev-field"><label>优先级 <em>*</em></label>
          <div class="tk-sev-options">
            <button v-for="s in SEVERITY_OPTIONS" :key="s.value" type="button" :class="['tk-sev-opt', 'sev-' + s.value, { on: form.severity === s.value }]" :disabled="creating" @click="form.severity = s.value"><b>{{ s.label }}</b><span>{{ s.hint }}</span></button>
          </div>
        </div>
      </div>
      <div class="field"><label>工单主题 <em>*</em></label>
        <div class="input"><input v-model="form.summary" maxlength="255" :disabled="creating" placeholder="用一句话描述你遇到的问题" /></div>
        <div class="hint">{{ form.summary.length }} / 255</div>
      </div>
      <div class="field"><label>问题描述 <em>*</em></label>
        <textarea v-model="form.description" class="tk-textarea" rows="6" maxlength="65000" :disabled="creating" placeholder="请描述现象、发生时间、已经尝试过的步骤，以及受影响的资源名称或 ID。信息越完整，支持团队越容易定位问题。"></textarea>
        <div class="hint"><span>提示：同一账号下同一问题只需提交一张工单。</span><span>{{ form.description.length }} / 65000</span></div>
      </div>
      <div v-if="createError" class="alert r" style="margin:0"><Icon name="alert" size="s" /><span>{{ createError }}</span></div>
      <div class="tk-form-note"><Icon name="info" size="xs" /><span>工单会出现在「支持工单」中，支持团队的回复也会同步到这里。创建后也可以继续回复和补充信息。</span></div>
    </div>
    <template #footer>
      <button class="btn" :disabled="creating" @click="showCreate = false">取消</button>
      <button class="btn p" :disabled="creating || !canSubmit" @click="createTicket"><span v-if="creating" class="spin-ring"></span><Icon v-else name="send" size="s" />{{ creating ? '提交中' : '创建工单' }}</button>
    </template>
  </Modal>
</div>`,
  setup(props) {
    const res = computed(() => store.res.tickets);
    const items = computed(() => res.value.items || []);
    const keyword = computed(() => store.search.tickets || '');
    const statusFilter = ref(store.ticketFilter || 'all');
    store.ticketFilter = null;
    const accountFilter = ref(null);
    const autoRefresh = ref(localStorage.ticketsAuto === '1');
    const selected = ref(null);
    const detail = ref(null);
    const detailLoading = ref(false);
    const detailError = ref('');
    const threadEl = ref(null);
    const replyText = ref('');
    const sending = ref(false);
    const showCreate = ref(false);
    const creating = ref(false);
    const createError = ref('');
    const form = reactive({ accountId: '', summary: '', description: '', severity: 'moderate' });
    const SEVERITY_OPTIONS = [{ value: 'low', label: '低', hint: '一般咨询' }, { value: 'moderate', label: '中', hint: '影响业务' }, { value: 'major', label: '高', hint: '服务中断' }];
    let detailSeq = 0, timer = null;

    const stats = computed(() => ticketStats(items.value));
    const filtered = computed(() => filterTickets(items.value, { status: statusFilter.value, accountId: accountFilter.value, keyword: keyword.value }));
    const failedAccounts = computed(() => (res.value.accounts || []).filter(a => a.error));
    const writableAccounts = computed(() => store.accounts.filter(a => !a.scopes || !('account' in a.scopes) || a.scopes.account === 'read_write'));
    const canCreate = computed(() => writableAccounts.value.length > 0);
    const canSubmit = computed(() => !!(form.accountId && form.summary.trim() && form.description.trim()));
    const replyAllowed = computed(() => !!detail.value && canReplyTicket(detail.value) && canWrite(detail.value.accountId, 'tickets'));

    const countForStatus = value => value === 'all' ? items.value.filter(t => !accountFilter.value || t.accountId === accountFilter.value).length : ticketStats(items.value.filter(t => !accountFilter.value || t.accountId === accountFilter.value))[value];
    const countForAccount = id => items.value.filter(t => t.accountId === id).length;
    const preview = text => ticketDescriptionPreview(text, 62);
    const entityText = e => ticketEntityText({ entity: e });

    async function loadDetail(t) {
      if (!t) return;
      selected.value = keyOf(t);
      const seq = ++detailSeq;
      detailLoading.value = true; detailError.value = ''; detail.value = null;
      try {
        const d = await api(`/tickets/${encodeURIComponent(t.accountId)}/${encodeURIComponent(t.id)}`);
        if (seq === detailSeq) detail.value = d;
      } catch (e) {
        if (seq === detailSeq) detailError.value = e.message;
      } finally {
        if (seq === detailSeq) detailLoading.value = false;
      }
    }
    function pickInitial() {
      const f = filtered.value;
      const focus = store.ticketFocus;
      let target = null;
      if (focus) {
        target = f.find(t => t.accountId === focus.accountId && t.id === focus.id) || items.value.find(t => t.accountId === focus.accountId && t.id === focus.id) || null;
        if (target && (statusFilter.value !== 'all' || accountFilter.value || keyword.value)) {
          statusFilter.value = 'all'; accountFilter.value = null; store.search.tickets = '';
        }
        store.ticketFocus = null;
      }
      if (!target && selected.value) target = f.find(t => keyOf(t) === selected.value) || null;
      if (!target) target = f[0] || null;
      if (!target) { selected.value = null; detail.value = null; detailError.value = ''; return; }
      const cur = detail.value;
      if (keyOf(target) !== selected.value || !cur || cur.id !== target.id || cur.accountId !== target.accountId) loadDetail(target);
    }
    function select(t) { if (selected.value === keyOf(t) && detail.value) return; loadDetail(t); }
    function retryDetail() { const t = filtered.value.find(x => keyOf(x) === selected.value) || items.value.find(x => keyOf(x) === selected.value); if (t) loadDetail(t); }
    function openCreate() {
      if (!canCreate.value) return toast.push({ type: 'warn', title: '无法创建工单', desc: '需要先在账号管理中添加具有 Account 读写权限的 Token。' });
      form.accountId = writableAccounts.value[0]?.id || '';
      form.summary = ''; form.description = ''; form.severity = 'moderate'; createError.value = '';
      showCreate.value = true;
    }
    async function createTicket() {
      if (creating.value || !canSubmit.value) return;
      creating.value = true; createError.value = '';
      try {
        const created = await api('/tickets', { method: 'POST', body: { accountId: form.accountId, summary: form.summary.trim(), description: form.description.trim(), severity: form.severity } });
        showCreate.value = false;
        toast.push({ type: 'success', title: '工单已创建', desc: `#${created.id} · ${created.summary}` });
        statusFilter.value = 'all'; accountFilter.value = null; store.search.tickets = '';
        store.ticketFocus = { accountId: created.accountId, id: created.id };
        const activeAccount = created.accountId;
        // a newly created ticket has no replies yet; load the list first so it appears at the top, then open it
        await loadResource('tickets', { quiet: true });
        const t = items.value.find(x => x.accountId === activeAccount && x.id === created.id);
        if (t) await loadDetail(t);
      } catch (e) { createError.value = e.message; }
      finally { creating.value = false; }
    }
    async function sendReply() {
      const text = replyText.value.trim();
      if (!text || sending.value || !detail.value) return;
      sending.value = true;
      const d = detail.value;
      try {
        const r = await api(`/tickets/${encodeURIComponent(d.accountId)}/${encodeURIComponent(d.id)}/replies`, { method: 'POST', body: { description: text } });
        replyText.value = '';
        if (detail.value?.id === d.id) {
          detail.value.replies = [...(detail.value.replies || []), r];
          detail.value.updated = r.created || detail.value.updated;
        }
        const it = items.value.find(x => x.accountId === d.accountId && x.id === d.id);
        if (it) it.updated = r.created || it.updated;
        toast.push({ type: 'success', title: '回复已发送', desc: `#${d.id} · 支持团队会在处理工单时看到` });
        await loadResource('tickets', { quiet: true });
      } catch (e) { toast.push({ type: 'error', title: '回复发送失败', desc: e.message }); }
      finally { sending.value = false; }
    }
    function toggleAuto() { autoRefresh.value = !autoRefresh.value; localStorage.ticketsAuto = autoRefresh.value ? '1' : '0'; }

    watch([statusFilter, accountFilter, keyword], () => { pickInitial(); });
    watch([() => res.value.loaded, () => items.value.length], () => { if (res.value.loaded) pickInitial(); });
    onMounted(async () => {
      if (!res.value.loaded && !res.value.loading) await loadResource('tickets');
      if (res.value.loaded) pickInitial();
      timer = setInterval(() => {
        if (autoRefresh.value && props.active && !document.hidden && !res.value.loading) loadResource('tickets', { quiet: true });
      }, 60_000);
    });
    onUnmounted(() => { clearInterval(timer); detailSeq++; });

    return {
      store, res, items, keyword, statusFilter, accountFilter, autoRefresh, selected, detail, detailLoading, detailError, threadEl, replyText, sending,
      showCreate, creating, createError, form, SEVERITY_OPTIONS, stats, filtered, failedAccounts, writableAccounts, canCreate, canSubmit, replyAllowed,
      TICKET_STATUS_FILTERS, countForStatus, countForAccount, preview, entityText, ticketStatus, ticketSeverity, canWrite, accountColor, fmtWhen,
      isSupportReply, select, retryDetail, openCreate, createTicket, sendReply, toggleAuto, keyOf, loadDetail,
    };
  },
};
