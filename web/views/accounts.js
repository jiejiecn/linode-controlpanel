import { ref, reactive, watch, computed } from 'vue';
import { api, store, toast, loadAccounts, loadMeta, loadAll, accountColor, accountHealth, popconfirm } from '../common.js';
import { Modal, Icon, Pill } from '../ui.js';

const RES = [['linodes', '云主机', '开机、关机、重启或销毁'], ['nodebalancers', '负载均衡', '修改配置、增删节点或删除'], ['volumes', '块存储', '挂载、卸载、扩容或删除'], ['lke', 'Kubernetes', '调整节点池、回收节点、下载 kubeconfig 或删除集群'], ['images', '镜像', '编辑、复制到其他地域或删除'], ['firewall', '防火墙', null], ['account', '账号与账单', null], ['events', '操作日志', null]];
const LEVEL = { read_write: ['读写', 'g', 'check'], read_only: ['只读', 'o', 'eye'], none: ['无权限', 'r', 'x'] };
const HEALTH = { ok: ['ok', '正常'], warn: ['warn', '部分权限'], err: ['err', 'Token 已失效'], idle: ['off', '未加载'] };

export default {
  components: { Modal, Icon, Pill },
  template: `
<Modal :show="store.showAccounts" title="账号与 Token 管理" icon="key" :width="740" @close="store.showAccounts = false"
  sub="Token 只保存在服务器本地（server/data/tokens.json），页面上只显示最后 4 位">
  <div v-if="store.accounts.length" class="acct-list">
    <template v-for="a in store.accounts" :key="a.id">
      <div class="acct">
        <span class="av" :style="{ background: accountColor(a.id) }">{{ a.name[0] }}</span>
        <div style="min-width:0;flex:1">
          <div style="display:flex;align-items:center;gap:8px;min-width:0"><b class="nowrap">{{ a.name }}</b><span class="dim nowrap" style="font-size:var(--fs-body);overflow:hidden;text-overflow:ellipsis">{{ a.email || a.username }}</span><span class="mono mute" style="font-size:var(--fs-label)">••••{{ a.tokenTail }}</span></div>
          <div style="display:flex;gap:6px;margin-top:5px;flex-wrap:wrap">
            <span v-for="c in chips(a.scopes)" :key="c.label" class="chip" :class="c.cls"><Icon :name="c.icon" size="xs" />{{ c.label }}</span>
          </div>
        </div>
        <Pill :tone="health(a.id)[0]">{{ health(a.id)[1] }}</Pill>
        <div style="display:flex;gap:6px">
          <button v-if="accountHealth(a.id) === 'err'" class="btn sm ghost-b" @click="startEdit(a, true)"><Icon name="refresh" size="s" />更新 Token</button>
          <button v-else class="btn sm icon" title="编辑" @click="startEdit(a)"><Icon name="edit" size="s" /></button>
          <button class="btn sm icon r" title="删除" @click="remove(a, $event)"><Icon name="trash" size="s" /></button>
        </div>
      </div>
      <div v-if="edit.id === a.id" class="acct-edit">
        <div class="row2" style="grid-template-columns:180px 1fr auto;align-items:end">
          <div class="field"><label>显示名称</label><div class="input"><input v-model="edit.name" /></div></div>
          <div class="field"><label>新 Token <span class="dim" style="font-weight:400">（留空则不修改）</span></label>
            <div class="input"><input v-model="edit.token" :type="edit.reveal ? 'text' : 'password'" class="mono" autocomplete="off" :ref="el => (tokenInput = el)" placeholder="粘贴新的 Personal Access Token" />
              <span class="eye" @click="edit.reveal = !edit.reveal"><Icon :name="edit.reveal ? 'eyeoff' : 'eye'" size="s" /></span></div></div>
          <div class="field" style="display:flex;gap:6px"><button class="btn" @click="edit.id = null">取消</button>
            <button class="btn p" :disabled="edit.saving" @click="saveEdit(a)"><span v-if="edit.saving" class="spin-ring"></span>保存</button></div>
        </div>
      </div>
    </template>
  </div>

  <div class="divider"><Icon name="plus" size="s" style="color:var(--b1)" />添加账号</div>
  <div class="row2" style="grid-template-columns:200px 1fr">
    <div class="field"><label>显示名称</label><div class="input"><input v-model="form.name" placeholder="例如：生产账号" /></div><div class="hint">可选，默认使用账号邮箱</div></div>
    <div class="field"><label>Personal Access Token <em>*</em></label>
      <div class="input" :class="{ ok: v.status === 'ok' && !v.result?.duplicateOf, err: v.status === 'err' || v.result?.duplicateOf }">
        <input v-model="form.token" :type="form.reveal ? 'text' : 'password'" class="mono" autocomplete="off" spellcheck="false" placeholder="粘贴后会自动验证" />
        <span v-if="v.status === 'checking'" class="spin-ring" style="color:var(--b1)"></span>
        <span class="eye" @click="form.reveal = !form.reveal"><Icon :name="form.reveal ? 'eyeoff' : 'eye'" size="s" /></span></div>
      <div v-if="v.status === 'checking'" class="hint">正在验证…</div>
      <div v-else-if="v.status === 'ok' && v.result.duplicateOf" class="hint err"><Icon name="alert" size="xs" />这个 Token 已经添加过（{{ v.result.duplicateOf }}）</div>
      <div v-else-if="v.status === 'ok'" class="hint ok"><Icon name="check" size="xs" />验证通过 · 用时 {{ v.ms }} 毫秒</div>
      <div v-else-if="v.status === 'err'" class="hint err"><Icon name="x" size="xs" />{{ v.error }}</div>
      <div v-else class="hint">在 Cloud Manager → API Tokens 中创建</div>
    </div>
  </div>
  <div v-if="v.status === 'ok' && !v.result.duplicateOf" class="note g" style="margin-bottom:14px;align-items:flex-start"><Icon name="shield" size="s" />
    <div style="flex:1"><b>{{ v.result.email || v.result.username }}</b> · 读取到以下权限：
      <div style="display:flex;gap:6px;margin:6px 0 4px;flex-wrap:wrap"><span v-for="c in chips(v.result.scopes)" :key="c.label" class="chip" :class="c.cls"><Icon :name="c.icon" size="xs" />{{ c.label }}</span></div>
      <div v-for="w in warnings(v.result.scopes)" :key="w" style="color:#97502c">{{ w }}</div>
    </div></div>

  <template #footer-left><a href="https://cloud.linode.com/profile/tokens" target="_blank" style="font-size:var(--fs-body);display:inline-flex;align-items:center;gap:5px"><Icon name="info" size="xs" />如何创建 Token？建议勾选 Linodes、NodeBalancers、Volumes、Kubernetes、Images 读写，Firewalls、VPCs、Account、Events 只读</a></template>
  <template #footer><button class="btn" @click="store.showAccounts = false">关闭</button>
    <button class="btn p" :disabled="!canAdd || adding" @click="add"><span v-if="adding" class="spin-ring"></span><Icon v-else name="plus" size="s" />添加账号</button></template>
</Modal>`,
  setup() {
    const form = reactive({ name: '', token: '', reveal: false });
    const v = reactive({ status: 'idle', result: null, error: '', ms: 0 });
    const edit = reactive({ id: null, name: '', token: '', reveal: false, saving: false });
    const adding = ref(false);
    let tokenInput = null, timer, seq = 0;

    const chips = s => !s ? [{ label: '权限未知', cls: '', icon: 'info' }]
      : RES.filter(([k]) => k in s).map(([k, name, ops]) => {
        const [t, cls, icon] = LEVEL[s[k] || 'none'];
        // the operation log only needs read access
        return !ops && s[k] === 'read_only' ? { label: `${name} · 可查看`, cls: 'g', icon: 'check' } : { label: `${name} · ${t}`, cls, icon };
      });
    const warnings = s => !s ? [] : RES.filter(([k]) => k in s).flatMap(([k, name, ops]) => s[k] === 'read_only' ? (ops ? [`${name}是只读权限：可以查看，但不能${ops}。`] : [])
      : s[k] === 'none' || !s[k] ? [`${name}没有权限：该页签不会显示这个账号的资源。`] : []);
    const health = id => HEALTH[accountHealth(id)];

    watch(() => form.token, t => {
      clearTimeout(timer);
      const tok = t.trim();
      if (tok.length < 20) { Object.assign(v, { status: 'idle', result: null, error: '' }); return; }
      v.status = 'checking';
      timer = setTimeout(async () => {
        const my = ++seq, t0 = performance.now();
        try {
          const r = await api('/accounts/verify', { method: 'POST', body: { token: tok } });
          if (my === seq) Object.assign(v, { status: 'ok', result: r, ms: Math.round(performance.now() - t0) });
        } catch (e) { if (my === seq) Object.assign(v, { status: 'err', error: e.status === 401 ? 'Token 无效或已过期' : e.message }); }
      }, 500);
    });
    const canAdd = computed(() => v.status === 'ok' && !v.result?.duplicateOf);

    async function add() {
      adding.value = true;
      try {
        const a = await api('/accounts', { method: 'POST', body: { token: form.token.trim(), name: form.name } });
        toast.push({ type: 'success', title: '账号已添加', desc: a.name });
        Object.assign(form, { name: '', token: '', reveal: false });
        await loadAccounts(); loadMeta(); loadAll();
      } catch (e) { toast.push({ type: 'error', title: '添加失败', desc: e.message }); }
      finally { adding.value = false; }
    }
    function startEdit(a, focusToken = false) {
      Object.assign(edit, { id: a.id, name: a.name, token: '', reveal: false, saving: false });
      if (focusToken) setTimeout(() => tokenInput?.focus(), 50);
    }
    async function saveEdit(a) {
      edit.saving = true;
      try {
        await api('/accounts/' + a.id, { method: 'PUT', body: { name: edit.name, token: edit.token.trim() || undefined } });
        toast.push({ type: 'success', title: '已保存', desc: edit.token ? 'Token 已更新并重新验证' : edit.name });
        edit.id = null;
        await loadAccounts(); loadAll({ quiet: true });
      } catch (e) { toast.push({ type: 'error', title: '保存失败', desc: e.status === 401 ? 'Token 无效或已过期' : e.message }); }
      finally { edit.saving = false; }
    }
    async function remove(a, ev) {
      if (!await popconfirm(ev, { title: `删除账号「${a.name}」？`, desc: '只是从面板中移除 Token，不会影响 Linode 账号本身。', okText: '删除', danger: true })) return;
      try { await api('/accounts/' + a.id, { method: 'DELETE' }); } catch (e) { return toast.push({ type: 'error', title: '删除失败', desc: e.message }); }
      toast.push({ type: 'success', title: '账号已移除', desc: a.name });
      await loadAccounts(); loadAll({ quiet: true });
    }
    return { store, form, v, edit, adding, canAdd, chips, warnings, health, accountColor, accountHealth, add, startEdit, saveEdit, remove,
      get tokenInput() { return tokenInput; }, set tokenInput(el) { tokenInput = el; } };
  },
};
