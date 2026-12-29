import { Icon } from '../ui.js';

export default {
  components: { Icon },
  props: { show: Boolean, showEyebrow: { type: Boolean, default: true }, title: { type: String, default: '确认操作' }, sub: { type: String, default: '' }, items: { type: Array, default: () => [] }, confirmText: { type: String, default: '确认' }, busy: Boolean, danger: { type: Boolean, default: false }, icon: { type: String, default: 'alert' } },
  emits: ['close', 'confirm'],
  template: `
<Teleport to="body">
  <div v-if="show" class="lke-app lk-modal-layer" @mousedown.self="!busy && $emit('close')">
    <section class="lk-confirm" role="alertdialog" aria-modal="true" :aria-label="title">
      <div v-if="showEyebrow" class="mdl-eyebrow"><i></i>CONFIRM <span>/</span> LKE OPERATION</div>
      <div style="display:flex;gap:10px;align-items:flex-start;margin-top:8px"><span class="cp-ico" :style="{ background: danger ? '#fff0e9' : '#eaf6ef', color: danger ? '#b55236' : '#1c8764' }"><Icon :name="icon" /></span><div><h2 style="margin-top:0">{{ title }}</h2><p v-if="sub">{{ sub }}</p></div></div>
      <ul v-if="items.length" class="lk-impact"><li v-for="(it, i) in items" :key="i"><Icon name="alert" size="xs" /><span>{{ it }}</span></li></ul>
      <div class="lk-foot"><button type="button" class="btn" :disabled="busy" @click="$emit('close')">取消</button><button type="button" class="btn primary" :class="{ danger }" :disabled="busy" @click="$emit('confirm')"><span v-if="busy" class="lk-spin"></span><Icon v-else :name="danger ? 'trash' : 'check'" size="s" />{{ confirmText }}</button></div>
    </section>
  </div>
</Teleport>`,
};
