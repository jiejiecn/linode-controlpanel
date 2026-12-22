import { reactive, computed, watch } from 'vue';
import { store, toast } from '../common.js';
import { Modal, Icon } from '../ui.js';

// Change the panel administrator password (signs out every other session)
export default {
  components: { Modal, Icon },
  template: `
<Modal :show="store.showPassword" title="修改登录密码" icon="lock" :width="460" sub="修改后，其他浏览器上的登录会全部失效，需要用新密码重新登录" @close="store.showPassword = false">
  <div v-if="store.auth?.fromEnv" class="note o"><Icon name="alert" size="s" /><span>登录账号由环境变量 PANEL_USER / PANEL_PASSWORD 设置，无法在页面上修改。请修改环境变量后重启服务。</span></div>
  <template v-else>
    <div class="field"><label>当前密码</label><div class="input"><input v-model="f.current" :type="f.reveal ? 'text' : 'password'" autocomplete="current-password" @keydown.enter="save" />
      <span class="eye" @click="f.reveal = !f.reveal"><Icon :name="f.reveal ? 'eyeoff' : 'eye'" size="s" /></span></div></div>
    <div class="field"><label>新密码</label><div class="input" :class="{ err: f.password && problem, ok: f.password && !problem }"><input v-model="f.password" :type="f.reveal ? 'text' : 'password'" autocomplete="new-password" @keydown.enter="save" /></div>
      <div class="hint" :class="{ err: f.password && problem, ok: f.password && !problem }">{{ f.password ? (problem || '密码可用') : '至少 8 位，同时包含字母和数字' }}</div></div>
    <div class="field"><label>确认新密码</label><div class="input" :class="{ err: f.confirm && f.confirm !== f.password, ok: f.confirm && f.confirm === f.password }"><input v-model="f.confirm" :type="f.reveal ? 'text' : 'password'" autocomplete="new-password" @keydown.enter="save" /></div>
      <div v-if="f.confirm && f.confirm !== f.password" class="hint err">两次输入的密码不一致</div></div>
    <div v-if="f.error" class="note r"><Icon name="alert" size="s" /><span>{{ f.error }}</span></div>
  </template>
  <template #footer><button class="btn" @click="store.showPassword = false">取消</button>
    <button v-if="!store.auth?.fromEnv" class="btn p" :disabled="!valid || f.saving" @click="save"><span v-if="f.saving" class="spin-ring"></span><Icon v-else name="check" size="s" />保存</button></template>
</Modal>`,
  setup() {
    const f = reactive({ current: '', password: '', confirm: '', reveal: false, saving: false, error: '' });
    watch(() => store.showPassword, v => { if (v) Object.assign(f, { current: '', password: '', confirm: '', reveal: false, error: '' }); });
    const problem = computed(() => {
      const p = f.password;
      if (p.length < 8) return '密码至少 8 位';
      if (!/[a-zA-Z]/.test(p) || !/\d/.test(p)) return '密码需要同时包含字母和数字';
      if (store.auth?.user && p.toLowerCase().includes(store.auth.user.toLowerCase())) return '密码不能包含用户名';
      if (p === f.current) return '新密码不能与当前密码相同';
      return '';
    });
    const valid = computed(() => f.current && f.password && !problem.value && f.confirm === f.password);
    async function save() {
      if (!valid.value || f.saving) return;
      f.saving = true; f.error = '';
      try {
        const res = await fetch('/api/auth/password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ current: f.current, password: f.password }) });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(d.error || `HTTP ${res.status}`);
        store.showPassword = false;
        toast.push({ type: 'success', title: '密码已修改', desc: '其他浏览器上的登录已失效' });
      } catch (e) { f.error = e.message; }
      finally { f.saving = false; }
    }
    return { store, f, problem, valid, save };
  },
};
