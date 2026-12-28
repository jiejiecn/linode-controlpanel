import { createApp, ref, computed, watch, onMounted, onUnmounted } from 'vue';
import { store, loadAccounts, loadMeta, loadResource, RESOURCES, accountColor, accountHealth, closeDetail, logout } from './common.js';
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
import ReservedIpsView from './views/reserved-ips.js';
import DomainsView from './views/domains.js';
import PlacementGroupsView from './views/placementgroups.js';
import MaintenanceView from './views/maintenance.js';
import BillingView from './views/billing.js';
import TransferView from './views/transfer.js';
import TicketsView from './views/tickets.js';
import BootView, { openBoot } from './views/boot.js';
import CredentialsView from './views/credentials.js';
import CredentialDialog from './credentials-dialog.js';

// section: the nav group a tab belongs to; noSearch: the page has no search box; noCount: no badge in the nav
const TABS = [
  { name: 'overview', label: '概览', icon: 'gauge', section: '资源', noSearch: true, noCount: true, view: 'OverviewView' },
  { name: 'instances', label: '云主机', icon: 'server', section: '计算', view: 'InstancesView' },
  { name: 'boot', label: '开机模板', icon: 'bolt', section: '计算', noSearch: true, noCount: true, view: 'BootView' },
  { name: 'nodebalancers', label: '负载均衡', icon: 'lb', section: '网络', view: 'NodeBalancersView' },
  { name: 'volumes', label: '块存储', icon: 'disk', section: '存储', view: 'VolumesView' },
  { name: 'lke', label: 'Kubernetes', navLabel: 'LKE', icon: 'k8s', section: '计算', placeholder: '搜索集群、版本、节点池', view: 'LkeView', detail: true },
  { name: 'images', label: '镜像', icon: 'image', section: '计算', placeholder: '搜索镜像名称、ID、描述', view: 'ImagesView' },
  { name: 'credentials', label: '凭据', icon: 'key', section: '安全', noSearch: true, view: 'CredentialsView' },
  { name: 'vpcs', label: 'VPC', icon: 'network', section: '网络', placeholder: '搜索 VPC、子网、网段', view: 'VpcsView', detail: true },
  { name: 'firewalls', label: '防火墙', icon: 'shield', section: '网络', placeholder: '搜索防火墙、端口、IP、设备', view: 'FirewallsView', detail: true },
  { name: 'reservedips', label: 'Reserved IP', icon: 'globe', section: '网络', placeholder: '搜索 IP、标签、Linode、域名', view: 'ReservedIpsView', detail: true },
  { name: 'domains', label: '域名', icon: 'file', section: '网络', placeholder: '搜索域名、SOA 邮箱、标签', view: 'DomainsView', detail: true },
  { name: 'placementgroups', label: '置放群组', icon: 'grid', section: '计算', placeholder: '搜索置放群组、主机', view: 'PlacementGroupsView', detail: true },
  { name: 'events', label: '操作日志', icon: 'activity', section: '日志', placeholder: '搜索事件、对象、操作人', view: 'EventsView' },
  { name: 'maintenance', label: '维护日志', icon: 'wrench', section: '日志', placeholder: '搜索主机、类型、说明', view: 'MaintenanceView' },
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
  credentials: '集中管理 SSH 公钥与 HTTPS 证书，创建主机和负载均衡时直接引用',
  vpcs: '跨地域虚拟私有网络与子网',
  firewalls: '统一管理云端防火墙规则与设备绑定',
  reservedips: '管理独立的公网 IPv4 入口，与 Linode / NodeBalancer 生命周期解耦',
  domains: '管理 Linode DNS Manager 权威域名、解析记录与区域文件',
  placementgroups: '通过亲和 / 反亲和策略控制实例的宿主机分布',
  events: '回看跨账号的每一次电源、网络与存储操作',
  maintenance: '查看平台维护计划与主机影响范围',
  tickets: '查看、回复并创建 Linode 支持工单',
  billing: '按月查看各账号的账单金额、费用构成与环比变化',
  transfer: '追踪各账号流量池使用、趋势与月底预测',
};
// Resources each tab reads from the shared in-memory store. We no longer load every
// collection on startup: a page pull only what it renders (plus cross-referenced data).
const TAB_DEPS = {
  overview: [...RESOURCES, 'tickets', 'overview'],
  instances: ['instances', 'volumes'],
  nodebalancers: ['nodebalancers', 'instances'],
  volumes: ['volumes', 'instances'],
  lke: ['lke'],
  images: ['images', 'instances'],
  vpcs: ['vpcs', 'instances', 'nodebalancers'],
  firewalls: ['firewalls', 'instances', 'nodebalancers'],
  reservedips: ['reservedips', 'instances'],
  domains: ['domains'],
  placementgroups: ['placementgroups', 'instances'],
  events: ['events'],
  maintenance: ['maintenance', 'instances'],
  tickets: ['tickets'],
  billing: ['billing'],
  transfer: ['transfer'],
  credentials: ['credentials'],
  boot: ['firewalls'],
};
// Topbar navigation: eight first-level entries; related pages live in four submenus.
// `split` keeps 主机 as a direct link while its caret opens the other compute pages.
const NAV = [
  { type: 'tab', name: 'overview' },
  { type: 'split', key: 'compute', name: 'instances', label: '主机', en: 'COMPUTE', items: ['boot', 'images', 'placementgroups'] },
  { type: 'tab', name: 'lke' },
  { type: 'group', key: 'network', label: '网络', en: 'NETWORK', items: ['nodebalancers', 'vpcs', 'firewalls', 'reservedips', 'domains'] },
  { type: 'tab', name: 'volumes' },
  { type: 'tab', name: 'credentials' },
  { type: 'group', key: 'cost', label: '费用', en: 'COST', items: ['billing', 'transfer'] },
  { type: 'group', key: 'logs', label: '日志', en: 'LOGS', items: ['events', 'maintenance'] },
];
const HEALTH_TIP = { ok: '正常', warn: '部分权限或部分资源加载失败', err: 'Token 已失效', idle: '尚未加载' };

const App = {
  components: { Icon, Toasts, PopConfirm, AccountsDialog, PasswordDialog, OverviewView, InstancesView, BootView, NodeBalancersView, VolumesView, EventsView, LkeView, ImagesView, VpcsView, FirewallsView, ReservedIpsView, DomainsView, PlacementGroupsView, MaintenanceView, BillingView, TransferView, TicketsView, CredentialsView, CredentialDialog },
  template: `
<header class="lum-topbar">
  <div class="lum-brand" @click="go('overview')" title="回到概览">
    <span class="lum-logo"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="5.4" width="14" height="3.4" rx="1.7" fill="#fff"/><rect x="5" y="10.3" width="10.4" height="3.4" rx="1.7" fill="#fff" opacity=".64"/><rect x="5" y="15.2" width="6.5" height="3.4" rx="1.7" fill="#ff7444"/></svg></span>
    <span class="lum-brand-word">Linode</span><span class="lum-brand-badge">CONSOLE</span>
  </div>
  <nav class="lum-nav">
    <template v-for="n in navOrder" :key="n.key || n.name">
      <button v-if="n.type === 'tab'" class="lum-nav-link" :class="{ on: tab === n.name }" @click="go(n.name)">{{ n.label }}<span v-if="!n.noCount && store.res[n.name].loaded" class="lum-nav-count">{{ store.res[n.name].items.length }}</span><i v-if="tab === n.name" class="lum-nav-active"></i></button>
      <div v-else-if="n.type === 'split'" class="lum-nav-split" :class="{ on: tab === n.name || n.children.some(t => t.name === tab), open: openMenu === n.key }">
        <button type="button" class="lum-nav-main" :aria-current="tab === n.name ? 'page' : undefined" @click="go(n.name)">{{ n.label }}<span v-if="!n.noCount && store.res[n.name].loaded" class="lum-nav-count">{{ store.res[n.name].items.length }}</span><i v-if="tab === n.name" class="lum-nav-active"></i></button>
        <button type="button" class="lum-nav-caret" :aria-label="'展开' + n.label + '二级菜单'" aria-haspopup="menu" :aria-expanded="openMenu === n.key" @click.stop="toggleMenu(n.key)"><Icon name="chev" size="xs" /></button>
        <div v-if="openMenu === n.key" class="lum-dropdown" role="menu" :aria-label="n.label + '二级菜单'">
          <div class="lum-drop-label">{{ n.label }} <span>/ {{ n.en }}</span></div>
          <button v-for="t in n.children" :key="t.name" type="button" role="menuitem" class="lum-drop-item" :class="{ on: tab === t.name }" @click="go(t.name)">
            <span class="lum-drop-icon"><Icon :name="t.icon" size="s" /></span>
            <span class="lum-drop-copy"><b>{{ t.label }}</b><small>{{ SUBS[t.name] }}</small></span>
            <span v-if="!t.noCount && store.res[t.name].loaded" class="lum-drop-count">{{ store.res[t.name].items.length }}</span>
          </button>
        </div>
      </div>
      <div v-else class="lum-nav-drop">
        <button type="button" class="lum-nav-link lum-nav-group" :class="{ on: n.children.some(t => t.name === tab) }" aria-haspopup="menu" :aria-expanded="openMenu === n.key" @click="toggleMenu(n.key)">{{ n.label }}<Icon name="chev" size="xs" /></button>
        <div v-if="openMenu === n.key" class="lum-dropdown" role="menu" :aria-label="n.label + '二级菜单'">
          <div class="lum-drop-label">{{ n.label }} <span>/ {{ n.en }}</span></div>
          <button v-for="t in n.children" :key="t.name" type="button" role="menuitem" class="lum-drop-item" :class="{ on: tab === t.name }" @click="go(t.name)">
            <span class="lum-drop-icon"><Icon :name="t.icon" size="s" /></span>
            <span class="lum-drop-copy"><b>{{ t.label }}</b><small>{{ SUBS[t.name] }}</small></span>
            <span v-if="!t.noCount && store.res[t.name].loaded" class="lum-drop-count">{{ store.res[t.name].items.length }}</span>
          </button>
        </div>
      </div>
    </template>
  </nav>
  <span class="sp"></span>
  <div class="lum-top-actions">
    <label v-if="!current.noSearch" class="search lum-search">
      <Icon name="search" size="s" /><input ref="searchEl" v-model="store.search[tab]" :placeholder="current.placeholder || '搜索名称、IP、Tag'" @keydown.esc="store.search[tab] = ''; $event.target.blur()" /><kbd>Ctrl K</kbd>
    </label>
    <button type="button" class="btn lum-ticketbtn" :class="{ on: tab === 'tickets' }" :title="ticketNewCount ? ticketNewCount + ' 条工单待处理' : '查看 Linode 支持工单'" @click="go('tickets')"><Icon name="message" size="s" />工单<span v-if="ticketNewCount" class="lum-ticket-badge">{{ ticketNewCount }}</span></button>
    <button class="btn lum-bootbtn" title="不用逐台配置，按开机模板快速创建主机" @click="openQuickBoot"><Icon name="bolt" size="s" />快速开机</button>
    <button class="btn lum-addbtn" @click="store.showAccounts = true"><Icon name="plus" size="s" />添加账号</button>
    <a class="lang-link lum-lang" data-lang-switch data-i18n-skip href="?lang=en" hreflang="en" aria-label="Switch language"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3.5 12h17M12 3c2.5 2.6 3.8 5.6 3.8 9S14.5 18.4 12 21c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"/></svg><span class="lang-text" data-lang-label>English</span></a>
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
  <header v-if="tab !== 'boot' && tab !== 'credentials' && tab !== 'lke'" class="hd lum-hd">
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
    <span id="page-head-actions"></span>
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
  <footer class="lum-footer"><a class="gh-link" href="https://github.com/jiejiecn/linode-controlpanel" target="_blank" rel="noopener noreferrer" aria-label="GitHub: jiejiecn/linode-controlpanel"><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/></svg><span>jiejiecn/linode-controlpanel</span></a></footer>
</main>

<AccountsDialog />
<PasswordDialog />
<CredentialDialog />
<Toasts />
<PopConfirm />`,
  setup() {
    const initial = new URLSearchParams(location.search).get('tab') || localStorage.tab;
    const tab = ref(TABS.some(t => t.name === initial) ? initial : 'overview');
    const current = computed(() => TABS.find(t => t.name === tab.value));
    const detail = computed(() => (current.value.detail ? store.details[tab.value] : null));
    const sectionOf = name => TABS.find(t => t.name === name)?.section || '资源';
    const navOrder = NAV.map(item => {
      if (item.type === 'tab') {
        const t = TABS.find(x => x.name === item.name);
        return { ...item, label: t.navLabel || t.label, noCount: !!t.noCount };
      }
      return { ...item, children: item.items.map(name => TABS.find(t => t.name === name)) };
    });
    const searchEl = ref(null);
    const openMenu = ref(null);
    const toggleMenu = key => { openMenu.value = openMenu.value === key ? null : key; };
    const ticketNewCount = computed(() => store.res.tickets.items.filter(t => t.status === 'new').length);
    const syncedAt = ref(Date.now());
    const syncText = computed(() => '更新于 ' + new Date(syncedAt.value).toLocaleTimeString('zh-CN', { hour12: false }));
    const ensureLoaded = v => {
      for (const name of (TAB_DEPS[v] || [])) {
        const r = store.res[name];
        if (r && !r.loaded && !r.loading) loadResource(name);
      }
    };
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
      await loadResource(tab.value, { force: true });
      syncedAt.value = Date.now();
    };
    // clicking the active nav item again leaves a detail page
    const go = name => { openMenu.value = null; if (name === 'boot') openBoot('list'); if (name === tab.value && name in store.details) closeDetail(name); tab.value = name; };
    const openQuickBoot = () => { openBoot('create'); store.goto('boot', ''); };
    const onKey = e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); searchEl.value?.focus(); searchEl.value?.select(); }
      if (e.key === 'Escape' && openMenu.value) openMenu.value = null;
    };
    // signed-in user menu and nav dropdown outside-click handling
    const menu = ref(false), meEl = ref(null);
    const onDoc = e => {
      if (menu.value && meEl.value && !meEl.value.contains(e.target)) menu.value = false;
      if (openMenu.value && !e.target.closest?.('.lum-nav-drop, .lum-nav-split')) openMenu.value = null;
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
      // Load only the active tab's dependencies (the overview still needs every collection
      // because its cards show the accounts' resource counts).
      if (store.accounts.length) { loadResource('credentials', { quiet: true }); ensureLoaded(tab.value); }
      syncedAt.value = Date.now();
    });
    onUnmounted(() => { window.removeEventListener('keydown', onKey); document.removeEventListener('mousedown', onDoc); });
    return { TABS, SUBS, HEALTH_TIP, store, tab, current, detail, sectionOf, searchEl, countOf, refresh, go, openQuickBoot, detailRefreshing, closeDetail, accountColor, accountHealth, menu, meEl, logout,
      navOrder, openMenu, toggleMenu, ticketNewCount, syncText };
  },
};

createApp(App).mount('#app');
