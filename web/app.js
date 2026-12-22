import { createApp, ref, computed, watch, onMounted, onUnmounted } from 'vue';
import { store, loadAccounts, loadMeta, loadResource, loadAll, accountColor, accountHealth, closeDetail, logout } from './common.js';
import { Icon, Toasts, PopConfirm } from './ui.js';
import AccountsDialog from './views/accounts.js';
import PasswordDialog from './views/password.js';
import OverviewView from './views/overview.js';
import InstancesView from './views/instances.js';
import NodeBalancersView from './views/nodebalancers.js';
import VolumesView from './views/volumes.js';
import EventsView from './views/events.js';
import LkeView from './views/lke.js';
import ImagesView from './views/images.js';
import VpcsView from './views/vpcs.js';
import FirewallsView from './views/firewalls.js';
import PlacementGroupsView from './views/placementgroups.js';
import MaintenanceView from './views/maintenance.js';
import BillingView from './views/billing.js';
import TransferView from './views/transfer.js';
import TicketsView from './views/tickets.js';
import BootView, { openBoot } from './views/boot.js';

// section: the nav group a tab belongs to; noSearch: the page has no search box; noCount: no badge in the nav
const TABS = [
  { name: 'overview', label: '概览', icon: 'gauge', section: '资源', noSearch: true, noCount: true, view: 'OverviewView' },
  { name: 'instances', label: '云主机', icon: 'server', view: 'InstancesView' },
  { name: 'boot', label: '开机模板', icon: 'bolt', noSearch: true, noCount: true, view: 'BootView' },
  { name: 'nodebalancers', label: '负载均衡', icon: 'lb', view: 'NodeBalancersView' },
  { name: 'volumes', label: '块存储', icon: 'disk', view: 'VolumesView' },
  { name: 'lke', label: 'Kubernetes', icon: 'k8s', placeholder: '搜索集群、版本、节点池', view: 'LkeView', detail: true },
  { name: 'images', label: '镜像', icon: 'image', placeholder: '搜索镜像名称、ID、描述', view: 'ImagesView' },
  { name: 'vpcs', label: 'VPC', icon: 'network', section: '网络', placeholder: '搜索 VPC、子网、网段', view: 'VpcsView', detail: true },
  { name: 'firewalls', label: '防火墙', icon: 'shield', section: '网络', placeholder: '搜索防火墙、端口、IP、设备', view: 'FirewallsView', detail: true },
  { name: 'placementgroups', label: '置放群组', icon: 'grid', section: '网络', placeholder: '搜索置放群组、主机', view: 'PlacementGroupsView', detail: true },
  { name: 'events', label: '操作日志', icon: 'activity', section: '运维', placeholder: '搜索事件、对象、操作人', view: 'EventsView' },
  { name: 'maintenance', label: '维护日志', icon: 'wrench', section: '运维', placeholder: '搜索主机、类型、说明', view: 'MaintenanceView' },
  { name: 'tickets', label: '支持工单', icon: 'message', section: '支持', placeholder: '搜索工单主题、编号、账号或描述', view: 'TicketsView' },
  { name: 'billing', label: '历史账单', icon: 'dollar', section: '费用', noSearch: true, noCount: true, view: 'BillingView' },
  { name: 'transfer', label: '流量使用', icon: 'wifi', section: '费用', noSearch: true, noCount: true, view: 'TransferView' },
];
const SUBS = {
  overview: '跨账号云资源总览、待付费用与支持工单状态',
  instances: '管理 3 个账号下的云主机实例；查看规格、IP、流量与监控',
  boot: '用可复用的开机配方快速创建主机；一次确认，自动完成创建、凭据、网络与开机',
  nodebalancers: '管理公网入口、监听端口与后端节点健康状态',
  volumes: '管理块存储卷、挂载关系与容量',
  lke: '管理 LKE 集群、节点池与版本',
  images: '管理私有镜像、地域副本与公共镜像',
  vpcs: '跨地域虚拟私有网络与子网',
  firewalls: '统一管理云端防火墙规则与设备绑定',
  placementgroups: '通过亲和 / 反亲和策略控制实例的宿主机分布',
  events: '回看跨账号的每一次电源、网络与存储操作',
  maintenance: '查看平台维护计划与主机影响范围',
  tickets: '查看、回复并创建 Linode 支持工单',
  billing: '按月查看各账号的账单金额、费用构成与环比变化',
  transfer: '追踪各账号流量池使用、趋势与月底预测',
};
const PRIMARY = ['overview', 'instances', 'boot', 'nodebalancers', 'volumes', 'lke', 'images'];
const GROUPS = ['网络', '运维', '支持', '费用'];
const HEALTH_TIP = { ok: '正常', warn: '部分权限或部分资源加载失败', err: 'Token 已失效', idle: '尚未加载' };

const App = {
  components: { Icon, Toasts, PopConfirm, AccountsDialog, PasswordDialog, OverviewView, InstancesView, BootView, NodeBalancersView, VolumesView, EventsView, LkeView, ImagesView, VpcsView, FirewallsView, PlacementGroupsView, MaintenanceView, BillingView, TransferView, TicketsView },
  template: `
<header class="lum-topbar">
  <div class="lum-brand" @click="go('overview')" title="回到概览">
    <span class="lum-logo"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="5.4" width="14" height="3.4" rx="1.7" fill="#fff"/><rect x="5" y="10.3" width="10.4" height="3.4" rx="1.7" fill="#fff" opacity=".64"/><rect x="5" y="15.2" width="6.5" height="3.4" rx="1.7" fill="#ff7444"/></svg></span>
    <span class="lum-brand-word">Linode</span><span class="lum-brand-badge">CONSOLE</span>
  </div>
  <nav class="lum-nav">
    <button v-for="t in primaryTabs" :key="t.name" class="lum-nav-link" :class="{ on: tab === t.name }" @click="go(t.name)">{{ t.label }}<span v-if="!t.noCount && store.res[t.name].loaded" class="lum-nav-count">{{ store.res[t.name].items.length }}</span><i v-if="tab === t.name" class="lum-nav-active"></i></button>
    <span class="lum-nav-sep"></span>
    <div v-for="g in navGroups" :key="g.label" class="lum-nav-drop">
      <button class="lum-nav-link lum-nav-group" :class="{ on: g.items.some(t => t.name === tab) }" @click="toggleMenu(g.label)">{{ g.label }}<Icon name="chev" size="xs" /></button>
      <div v-if="openMenu === g.label" class="lum-dropdown">
        <div class="lum-drop-label">{{ g.label }} <span>/ {{ g.label === '支持' ? 'CUSTOMER SUPPORT' : g.label === '网络' ? 'NETWORK' : g.label === '运维' ? 'OPERATIONS' : 'COST' }}</span></div>
        <button v-for="t in g.items" :key="t.name" class="lum-drop-item" :class="{ on: tab === t.name }" @click="go(t.name)">
          <span class="lum-drop-icon"><Icon :name="t.icon" size="s" /></span>
          <span class="lum-drop-copy"><b>{{ t.label }}</b><small>{{ SUBS[t.name] }}</small></span>
          <span v-if="t.name === 'tickets' && ticketNewCount" class="lum-drop-badge">{{ ticketNewCount }} 待处理</span>
          <span v-else-if="!t.noCount && store.res[t.name].loaded" class="lum-drop-count">{{ store.res[t.name].items.length }}</span>
        </button>
      </div>
    </div>
  </nav>
  <span class="sp"></span>
  <div class="lum-top-actions">
    <label v-if="!current.noSearch" class="search lum-search">
      <Icon name="search" size="s" /><input ref="searchEl" v-model="store.search[tab]" :placeholder="current.placeholder || '搜索名称、IP、Tag'" @keydown.esc="store.search[tab] = ''; $event.target.blur()" /><kbd>Ctrl K</kbd>
    </label>
    <button class="btn lum-bootbtn" title="不用逐台配置，按开机模板快速创建主机" @click="openQuickBoot"><Icon name="bolt" size="s" />快速开机</button>
    <button class="btn lum-addbtn" @click="store.showAccounts = true"><Icon name="plus" size="s" />添加账号</button>
    <div class="lum-me" ref="meEl">
      <button class="lum-user-btn" :class="{ on: menu }" title="账号菜单" @click.stop="menu = !menu">{{ (store.auth?.user || '?')[0].toUpperCase() }}</button>
      <div v-if="menu" class="me-menu lum-me-menu" @mousedown.stop>
        <div class="lum-me-head"><b>{{ store.auth?.user || '…' }}</b><span>面板管理员</span></div>
        <div class="mi" @click="menu = false; store.showPassword = true"><Icon name="lock" size="s" />修改登录密码</div>
        <div class="mi r" @click="logout"><Icon name="power" size="s" />退出登录</div>
      </div>
    </div>
  </div>
</header>

<main class="main" :class="{ 'has-drawer': store.drawer }">
  <header v-if="tab !== 'boot'" class="hd lum-hd">
    <template v-if="detail">
      <button class="back lum-back" :title="'返回' + current.label + '列表'" @click="closeDetail(tab)"><Icon name="back" size="s" /></button>
      <div class="lum-page-title lum-detail-title">
        <div class="eyebrow"><i></i>LINODE<span class="slash">/</span><span class="cn">{{ sectionOf(tab) }} · {{ current.label }}</span></div>
        <h1>{{ detail.label }}</h1>
      </div>
    </template>
    <div v-else class="lum-page-title">
      <div class="eyebrow"><i></i>LINODE<span class="slash">/</span><span class="cn">{{ sectionOf(tab) }}</span><span class="slash">/</span><span>{{ current.label }}</span></div>
      <h1>{{ current.label }}</h1>
      <p>{{ SUBS[tab] }}</p>
    </div>
    <span class="sp"></span>
    <div class="lum-sync"><i></i><span>{{ syncText }}</span></div>
    <button class="btn lum-refresh" :disabled="store.res[tab].loading" @click="refresh"><span v-if="store.res[tab].loading || detailRefreshing" class="spin-ring"></span><Icon v-else name="refresh" size="s" />刷新</button>
  </header>
  <div class="body">
    <div v-if="!store.accountsLoaded" class="grp" style="padding:16px"><div v-for="i in 5" :key="i" class="skel" style="margin:12px 0" :style="{ width: (100 - i * 12) + '%' }"></div></div>
    <div v-else-if="!store.accounts.length" class="empty-state">
      <div class="ei"><Icon name="key" size="l" /></div>
      <h3>添加第一个 Linode 账号</h3>
      <div style="margin-bottom:18px">粘贴 Personal Access Token 即可管理该账号下的云主机、负载均衡、块存储等资源，并在同一个地方处理支持工单。<br>支持添加多个账号，资源会合并显示。</div>
      <button class="btn p" @click="store.showAccounts = true"><Icon name="plus" size="s" />添加账号</button>
    </div>
    <component v-else :is="current.view" :key="tab" :active="true" />
  </div>
</main>

<AccountsDialog />
<PasswordDialog />
<Toasts />
<PopConfirm />`,
  setup() {
    const initial = new URLSearchParams(location.search).get('tab') || localStorage.tab;
    const tab = ref(TABS.some(t => t.name === initial) ? initial : 'overview');
    const current = computed(() => TABS.find(t => t.name === tab.value));
    const detail = computed(() => (current.value.detail ? store.details[tab.value] : null));
    const sectionOf = name => { let s = '资源'; for (const t of TABS) { if (t.section) s = t.section; if (t.name === name) return s; } return s; };
    const primaryTabs = PRIMARY.map(n => TABS.find(t => t.name === n));
    const navGroups = GROUPS.map(label => ({ label, items: TABS.filter(t => t.section === label) })).filter(g => g.items.length);
    const searchEl = ref(null);
    const openMenu = ref(null);
    const toggleMenu = label => { openMenu.value = openMenu.value === label ? null : label; };
    const ticketNewCount = computed(() => store.res.tickets.items.filter(t => t.status === 'new').length);
    const syncedAt = ref(Date.now());
    const syncText = computed(() => '更新于 ' + new Date(syncedAt.value).toLocaleTimeString('zh-CN', { hour12: false }));
    const ensureLoaded = v => { if (v === 'boot' || !store.res[v]) return; if (!store.res[v].loaded && !store.res[v].loading) loadResource(v); };
    watch(tab, v => {
      localStorage.tab = v;
      openMenu.value = null;
      store.drawer = false;
      const u = new URL(location.href); u.searchParams.set('tab', v); history.replaceState(null, '', u);
      ensureLoaded(v);
    });
    // jump from another page to a resource list, pre-filled with a search keyword
    store.goto = (t, keyword) => { store.search[t] = keyword || ''; if (t in store.details) closeDetail(t); openMenu.value = null; tab.value = t; document.querySelector('.main')?.scrollTo(0, 0); };
    const countOf = id => store.res.instances.items.filter(i => i.accountId === id).length;
    const detailRefreshing = ref(false);
    const refresh = async () => {
      if (tab.value === 'boot') return;
      if (detail.value) {
        // on a detail page: reload the detail and the list behind it
        detailRefreshing.value = true; store.detailReload++;
        setTimeout(() => { detailRefreshing.value = false; }, 800);
      }
      await loadResource(tab.value);
      syncedAt.value = Date.now();
    };
    // clicking the active nav item again leaves a detail page
    const go = name => { openMenu.value = null; if (name === 'boot') openBoot('list'); if (name === tab.value && name in store.details) closeDetail(name); tab.value = name; };
    const openQuickBoot = () => { openBoot('create'); store.goto('boot', ''); };
    const onKey = e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); searchEl.value?.focus(); searchEl.value?.select(); }
    };
    // signed-in user menu and nav dropdown outside-click handling
    const menu = ref(false), meEl = ref(null);
    const onDoc = e => {
      if (menu.value && meEl.value && !meEl.value.contains(e.target)) menu.value = false;
      if (openMenu.value && !e.target.closest?.('.lum-nav-drop')) openMenu.value = null;
    };
    onMounted(async () => {
      window.addEventListener('keydown', onKey);
      document.addEventListener('mousedown', onDoc);
      fetch('/api/auth/state').then(r => r.json()).then(s => {
        if (!s.authenticated) { location.href = '/login.html?expired=1'; return; }
        store.auth = { user: s.user, expires: s.expires, fromEnv: s.fromEnv };
      }).catch(() => {});
      await loadAccounts();
      loadMeta();
      // collections (including tickets) are cross-referenced by other tabs and the overview, so load them once
      if (store.accounts.length) { loadAll().then(() => { syncedAt.value = Date.now(); }); if (tab.value !== 'boot' && !['instances', 'nodebalancers', 'volumes', 'lke', 'images', 'vpcs', 'firewalls', 'placementgroups'].includes(tab.value)) ensureLoaded(tab.value); }
      syncedAt.value = Date.now();
    });
    onUnmounted(() => { window.removeEventListener('keydown', onKey); document.removeEventListener('mousedown', onDoc); });
    return { TABS, SUBS, HEALTH_TIP, store, tab, current, detail, sectionOf, searchEl, countOf, refresh, go, openQuickBoot, detailRefreshing, closeDetail, accountColor, accountHealth, menu, meEl, logout,
      primaryTabs, navGroups, openMenu, toggleMenu, ticketNewCount, syncText };
  },
};

createApp(App).mount('#app');
