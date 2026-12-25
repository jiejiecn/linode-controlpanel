// Shared region picker for LKE cluster creation and boot-template host creation.
// First level: continent (count computed from the regions actually available in the form).
// Second level: region cards with country / state and Linode region id.
import { ref, computed, watch } from 'vue';
import { Icon } from './ui.js';
import { CONTINENTS, enrichRegion, sortRegions } from './regions.js';

const ALL_CONTINENTS = [...CONTINENTS, { id: 'other', name: '其他', en: 'OTHER' }];

export default {
  name: 'RegionPicker',
  components: { Icon },
  props: {
    modelValue: { type: String, default: '' },
    regions: { type: Array, default: () => [] },
    badge: { type: String, default: '可用' },
    hint: { type: String, default: '仅显示当前账号可用且支持 Kubernetes 的地域；地域创建后不可更改。切换大区不会改变已选地域。' },
    placeholder: { type: String, default: '搜索城市 / 国家 / Region ID' },
    showSearch: { type: Boolean, default: true },
  },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    const keyword = ref('');
    const active = ref('');
    const items = computed(() => sortRegions((props.regions || []).map(enrichRegion)));
    const selected = computed(() => items.value.find(r => r.id === props.modelValue) || null);
    const counts = computed(() => Object.fromEntries(ALL_CONTINENTS.map(c => [c.id, items.value.filter(r => r.continent === c.id).length])));
    const tabList = computed(() => ALL_CONTINENTS.filter(c => c.id !== 'other' || counts.value.other > 0));
    const continentOf = id => ALL_CONTINENTS.find(c => c.id === id) || ALL_CONTINENTS[0];
    const keywordTrimmed = computed(() => keyword.value.trim().toLowerCase());
    const searching = computed(() => !!keywordTrimmed.value);

    const visible = computed(() => {
      if (searching.value) {
        const k = keywordTrimmed.value;
        return items.value.filter(r => [r.city, r.country, r.state, r.id, r.label, r.api]
          .some(v => String(v ?? '').toLowerCase().includes(k)));
      }
      return items.value.filter(r => r.continent === active.value);
    });

    const activeContinent = computed(() => continentOf(active.value));
    const paneTitle = computed(() => searching.value ? '搜索结果' : activeContinent.value.name);
    const paneEn = computed(() => searching.value ? `${visible.value.length} MATCHES` : activeContinent.value.en);
    const paneNote = computed(() => searching.value ? '跨大区搜索，点击卡片选择地域' : '国家 / 州标注在区域名称旁');

    watch(() => props.modelValue, id => {
      const cur = items.value.find(r => r.id === id);
      if (cur?.continent) active.value = cur.continent;
    }, { immediate: true });
    watch(items, list => {
      const cur = list.find(r => r.id === props.modelValue);
      if (cur && (!active.value || !list.some(r => r.continent === active.value))) active.value = cur.continent;
      else if (!active.value || !list.some(r => r.continent === active.value)) active.value = list[0]?.continent || 'asia';
    });

    function setActive(id) {
      if (!counts.value[id]) return;
      active.value = id;
      keyword.value = '';
    }
    function choose(r) {
      if (!r || r.id === props.modelValue) return;
      keyword.value = '';
      emit('update:modelValue', r.id);
    }

    return {
      keyword, active, items, selected, counts, tabList, continentOf, searching,
      visible, activeContinent, paneTitle, paneEn, paneNote, setActive, choose,
    };
  },
  template: `
<div class="region-v2">
  <div class="rp-current">
    <span class="rp-current-ico"><Icon name="globe" /></span>
    <template v-if="selected">
      <span class="rp-current-copy">
        <small>当前选择 · SELECTED REGION</small>
        <b><span>{{ selected.city }}</span><em>{{ selected.country }}{{ selected.state ? ' · ' + selected.state : '' }}</em></b>
      </span>
      <span class="rp-current-cont">{{ continentOf(selected.continent).name }}</span>
      <span class="rp-current-id mono">{{ selected.id }}</span>
      <span class="rp-current-pill"><i></i>{{ badge }}</span>
    </template>
    <span v-else class="rp-current-empty">尚未选择地域</span>
  </div>

  <div class="rp-toolbar">
    <div class="rp-tabwrap">
      <span class="rp-tablabel">区域大类</span>
      <div class="rp-tabs" role="tablist" aria-label="选择区域大类">
        <button v-for="c in tabList" :key="c.id" type="button" class="rp-tab" :class="{ on: c.id === active }" role="tab" :aria-selected="c.id === active" :disabled="!counts[c.id]" :title="counts[c.id] ? '' : '当前账号没有该大区的可用地域'" @click="setActive(c.id)">{{ c.name }}<b>{{ counts[c.id] || 0 }}</b></button>
      </div>
    </div>
    <label v-if="showSearch" class="rp-search">
      <Icon name="search" />
      <input v-model="keyword" type="search" :placeholder="placeholder" autocomplete="off" aria-label="搜索地域" />
    </label>
  </div>

  <div class="rp-pane">
    <div class="rp-panehead">
      <span class="rp-continent"><span>{{ paneTitle }}</span><small>{{ paneEn }}</small></span>
      <span class="rp-count">{{ visible.length }} 个可用地域</span>
      <span class="rp-note">{{ paneNote }}</span>
    </div>
    <div class="rp-grid" role="listbox" aria-label="可用地域">
      <button v-for="r in visible" :key="r.id" type="button" class="rp-tile" :class="{ on: r.id === modelValue }" role="option" :aria-selected="r.id === modelValue" :title="r.label || r.api || r.id" @click="choose(r)">
        <span class="rp-tile-copy">
          <span class="rp-tile-top">
            <b>{{ r.city }}</b>
            <span v-if="r.country" class="rp-country">{{ r.country }}</span>
            <span v-if="r.preferredRegion" class="rp-rec">推荐</span>
          </span>
          <span class="rp-tile-sub">{{ (r.state ? r.state + ' · ' : '') + r.id }}</span>
        </span>
        <span class="rp-tick" aria-hidden="true">✓</span>
      </button>
    </div>
    <div v-if="!visible.length" class="rp-empty">当前大区暂无可用地域，试试其他大区或搜索条件。</div>
  </div>

  <div class="rp-foot"><Icon name="info" /><span>{{ hint }}</span></div>
</div>`,
};
