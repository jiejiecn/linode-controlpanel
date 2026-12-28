import { reactive, ref, computed, watch, onMounted, onUnmounted } from 'vue';
import { groupItems } from './group.js';
import { regionMeta } from './regions.js';

// ---------- api ----------
export async function api(path, opts = {}) {
  const method = opts.method || 'GET';
  let url = '/api' + path;
  // Explicit user-triggered refreshes should bypass the short server TTL. The server
  // rate-limits force refreshes per cache key (5s) and keeps them single-flight.
  if (opts.force && method === 'GET') url += (url.includes('?') ? '&' : '?') + 'refresh=1';
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  // session expired / signed out elsewhere: back to the login page, then return here
  if (res.status === 401 && data.auth) {
    location.href = '/login.html?expired=1&next=' + encodeURIComponent(location.pathname + location.search);
    return new Promise(() => {});
  }
  if (!res.ok) { const e = new Error(data.error || `HTTP ${res.status}`); e.status = res.status; throw e; }
  return data;
}
export async function logout() {
  try { await fetch('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); } catch {}
  location.href = '/login.html?out=1';
}

// ---------- formatters ----------
export const toDate = s => s ? new Date(s + (/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? '' : 'Z')) : null;
export const fmtDate = s => { const d = toDate(s); return d ? d.toLocaleString('zh-CN', { hour12: false }) : '-'; };
export const mb = v => v >= 1024 ? (v / 1024).toFixed(v % 1024 ? 1 : 0) + ' GB' : (v || 0) + ' MB';
export const gbFromMb = v => v >= 1024 * 1024 ? (v / 1024 / 1024).toFixed(1) + ' TB' : v >= 1024 ? (v / 1024).toFixed(1) + ' GB' : (v || 0).toFixed(1) + ' MB';
export const bps = v => v >= 1e6 ? (v / 1e6).toFixed(2) + ' Mbps' : (v / 1e3).toFixed(1) + ' Kbps';
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const rowKey = r => `${r.accountId}:${r.id}`;
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
// escape + highlight keyword
export function hl(text, kw) {
  const t = String(text ?? '');
  const k = String(kw || '').trim();
  if (!k) return esc(t);
  const i = t.toLowerCase().indexOf(k.toLowerCase());
  if (i < 0) return esc(t);
  return esc(t.slice(0, i)) + `<mark class="hlite">${esc(t.slice(i, i + k.length))}</mark>` + esc(t.slice(i + k.length));
}
export async function copyText(t) {
  try { await navigator.clipboard.writeText(t); toast.push({ type: 'success', title: '已复制', desc: t, ttl: 2000 }); }
  catch { toast.push({ type: 'warn', title: '复制失败', desc: '浏览器不允许访问剪贴板，请手动选择复制' }); }
}

// ---------- regions ----------
const REGION_ZH = {
  'us-east': '纽瓦克', 'us-central': '达拉斯', 'us-west': '弗里蒙特', 'us-southeast': '亚特兰大', 'ca-central': '多伦多',
  'eu-west': '伦敦', 'eu-central': '法兰克福', 'ap-south': '新加坡', 'ap-northeast': '东京', 'ap-west': '孟买', 'ap-southeast': '悉尼',
  'us-iad': '华盛顿', 'us-ord': '芝加哥', 'fr-par': '巴黎', 'us-sea': '西雅图', 'br-gru': '圣保罗', 'nl-ams': '阿姆斯特丹',
  'se-sto': '斯德哥尔摩', 'es-mad': '马德里', 'in-maa': '钦奈', 'jp-osa': '大阪', 'it-mil': '米兰', 'us-mia': '迈阿密',
  'id-cgk': '雅加达', 'us-lax': '洛杉矶', 'gb-lon': '伦敦 2', 'au-mel': '墨尔本', 'in-bom-2': '孟买 2', 'de-fra-2': '法兰克福 2',
  'sg-sin-2': '新加坡 2', 'jp-tyo-3': '东京 3',
};
export const regionName = k => {
  if (!k) return '-';
  const city = regionMeta(k)?.city || REGION_ZH[k] || store.meta.regions[k] || '';
  const localized = window.LumI18n?.isEnglish ? (window.LumI18n.lookup(city) || city) : city;
  return `${localized} ${k}`.trim();
};
export const typeName = k => store.meta.types[k] || k || '-';

// ---------- global store ----------
const emptyRes = () => ({ items: [], accounts: [], loading: false, loaded: false });
export const store = reactive({
  accounts: [],
  accountsLoaded: false,
  meta: { regions: {}, types: {}, typeSpecs: {}, regionCaps: {} },
  res: Object.fromEntries(['overview', 'instances', 'nodebalancers', 'volumes', 'lke', 'images', 'vpcs', 'firewalls', 'reservedips', 'domains', 'placementgroups', 'events', 'maintenance', 'billing', 'transfer', 'tickets', 'credentials'].map(k => [k, emptyRes()])),
  search: { overview: '', instances: '', nodebalancers: '', volumes: '', lke: '', images: '', vpcs: '', firewalls: '', reservedips: '', domains: '', placementgroups: '', events: '', maintenance: '', billing: '', transfer: '', tickets: '' },
  // detail pages inside a tab: { accountId, id, label } or null
  details: { lke: null, vpcs: null, firewalls: null, reservedips: null, domains: null, placementgroups: null },
  detailReload: 0, // bumped by the refresh button while a detail page is open
  eventsDays: [7, 30, 90].includes(Number(localStorage.eventsDays)) ? Number(localStorage.eventsDays) : 30,
  goto: null, // (tab, keyword) => void, set by the app shell
  showAccounts: false,
  showPassword: false,
  auth: null, // { user, expires, fromEnv } of the signed-in panel administrator
  drawer: false, // a detail drawer is open (main area shrinks)
  ticketFocus: null, // { accountId, id } set by overview / create -> ticket view opens this conversation
  ticketFilter: null, // status preset when jumping from an overview ticket stat
  // global credential dialog: { show, type:'ssh'|'tls', mode:'create'|'edit'|'replace', item, onSaved }
  credentialDialog: { show: false, type: 'ssh', mode: 'create', item: null, onSaved: null },
});
export function openDetail(tab, item) {
  store.details[tab] = { accountId: item.accountId, id: item.id, label: item.label };
  document.querySelector('.main')?.scrollTo(0, 0);
}
export function closeDetail(tab) { store.details[tab] = null; }
// keep store.drawer in sync with a view's drawer state
export function bindDrawer(showRef) {
  watch(showRef, v => { store.drawer = v; });
  onUnmounted(() => { store.drawer = false; });
}
export const isPrivateIp = ip => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
const PALETTE = ['#263d32', '#6c95af', '#ff6434', '#8a9e94', '#b6a179', '#7b8b9d'];
export const accountColor = id => PALETTE[Math.max(0, store.accounts.findIndex(a => a.id === id)) % PALETTE.length];
export const accountById = id => store.accounts.find(a => a.id === id);
const SCOPE_OF = { instances: 'linodes', nodebalancers: 'nodebalancers', volumes: 'volumes', lke: 'lke', images: 'images', firewalls: 'firewall', reservedips: 'ips', domains: 'domains', tickets: 'account', vpc: 'vpc', vpcs: 'vpc' };
// scopes unknown (null) -> assume allowed; the API will tell us otherwise
export function canWrite(accountId, resource) {
  const s = accountById(accountId)?.scopes;
  if (!s) return true;
  if (s[SCOPE_OF[resource] || resource] === 'read_write') return true;
  // Current X-OAuth-Scopes headers do not advertise vpc; VPC permissions follow linodes.
  return (resource === 'vpc' || resource === 'vpcs') && s.linodes === 'read_write';
}
export const READONLY_TIP = '该账号的 Token 只有只读权限';

// collections loaded at start-up (cross-referenced by other tabs and the overview)
export const RESOURCES = ['instances', 'nodebalancers', 'volumes', 'lke', 'images', 'vpcs', 'firewalls', 'placementgroups'];
// account health for the sidebar dot: err (token invalid) > warn (missing scopes) > ok
export function accountHealth(id) {
  const errs = RESOURCES.map(n => store.res[n].accounts.find(a => a.id === id)).filter(Boolean);
  if (errs.some(a => a.errorKind === 'auth')) return 'err';
  const s = accountById(id)?.scopes;
  if (errs.some(a => a.error) || (s && ['linodes', 'nodebalancers', 'volumes', 'lke', 'images', 'firewall'].some(k => k in s && s[k] !== 'read_write'))) return 'warn';
  return Object.values(store.res).some(r => r.loaded) ? 'ok' : 'idle';
}

export async function loadAccounts() {
  try { store.accounts = await api('/accounts'); } catch (e) { toast.push({ type: 'error', title: '账号加载失败', desc: e.message }); }
  store.accountsLoaded = true;
}
export async function loadMeta() { try { store.meta = await api('/meta'); } catch {} }
const pendingResources = new Map();
const RESOURCE_PATH = { reservedips: '/reserved-ips' };
export function loadResource(name, { quiet = false, force = false } = {}) {
  const pendingKey = name === 'events' ? `events:${store.eventsDays}` : name;
  if (pendingResources.has(pendingKey)) return pendingResources.get(pendingKey);
  const r = store.res[name];
  const p = (async () => {
    r.loading = true;
    try {
      const path = name === 'events' ? `/events?days=${store.eventsDays}` : (RESOURCE_PATH[name] || '/' + name);
      const d = await api(path, { force });
      if (name === 'credentials') {
        r.items = [...(d.sshKeys || []), ...(d.certificates || [])];
        r.extra = { sshKeys: d.sshKeys || [], certificates: d.certificates || [], stats: d.stats || null, serverTime: d.serverTime, accounts: d.accounts || [] };
        r.accounts = d.accounts || [];
      } else {
        r.items = d.items; r.accounts = d.accounts;
      }
      r.loaded = true;
    } catch (e) { if (!quiet) toast.push({ type: 'error', title: '加载失败', desc: e.message }); }
    finally { r.loading = false; pendingResources.delete(pendingKey); }
  })();
  pendingResources.set(pendingKey, p);
  return p;
}
// Tickets are loaded alongside the resource collections so the overview can show their status.
export const loadAll = opts => Promise.all([...RESOURCES, 'tickets'].map(n => loadResource(n, opts)));
export const loadMissing = opts => Promise.all([...RESOURCES, 'tickets']
  .filter(n => !store.res[n].loaded && !store.res[n].loading)
  .map(n => loadResource(n, opts)));
export const findItem = (name, accountId, id) => store.res[name].items.find(x => x.accountId === accountId && x.id === id);
export function patchItem(name, accountId, id, patch) { const i = findItem(name, accountId, id); if (i) Object.assign(i, patch); }
export function removeItem(name, accountId, id) { const r = store.res[name]; r.items = r.items.filter(x => !(x.accountId === accountId && x.id === id)); }
export const linodeLabel = (accountId, linodeId) => findItem('instances', accountId, linodeId)?.label;

// ---------- ticking clock (for elapsed timers) ----------
export const now = ref(Date.now());
setInterval(() => { now.value = Date.now(); }, 1000);
export const elapsed = start => { const s = Math.max(0, Math.round((now.value - start) / 1000)); return s >= 60 ? `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}s` : `${s}s`; };

// ---------- polling ----------
export async function pollUntil(fetchFn, done, onUpdate, { interval = 5000, timeout = 180_000 } = {}) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    await sleep(interval);
    let d;
    try { d = await fetchFn(); } catch { return false; }
    onUpdate?.(d);
    if (done(d)) return true;
  }
  return false;
}

// ---------- toasts ----------
let tid = 0;
export const toast = reactive({
  list: [],
  push(t) {
    const item = { id: ++tid, type: 'info', title: '', desc: '', ...t };
    this.list.push(item);
    if (this.list.length > 5) this.list.shift();
    this.arm(item);
    return item.id;
  },
  update(id, patch) {
    const item = this.list.find(x => x.id === id);
    if (!item) return this.push(patch);
    Object.assign(item, patch);
    this.arm(item);
    return id;
  },
  close(id) { this.list = this.list.filter(x => x.id !== id); },
  arm(item) {
    clearTimeout(item._t);
    if (item.type === 'progress') return;
    const ttl = item.ttl ?? (item.type === 'error' ? 9000 : 4500);
    item._t = setTimeout(() => this.close(item.id), ttl);
  },
});

// ---------- popconfirm (anchored to a button) ----------
export const pop = reactive({ show: false, x: 0, y: 0, up: false, arrowX: 0, title: '', desc: '', okText: '确认', danger: false, _resolve: null });
export function popconfirm(evOrEl, { title, desc = '', okText = '确认', danger = false } = {}) {
  const el = evOrEl?.currentTarget || evOrEl?.target || evOrEl;
  const r = el.getBoundingClientRect();
  const w = 270, h = 140;
  const x = Math.min(Math.max(8, r.left + r.width / 2 - w + 40), window.innerWidth - w - 8);
  const up = r.bottom + h + 12 > window.innerHeight;
  if (pop._resolve) pop._resolve(false);
  Object.assign(pop, { show: true, x, y: up ? r.top - 10 : r.bottom + 10, up, arrowX: r.left + r.width / 2 - x - 6, title, desc, okText, danger });
  return new Promise(res => { pop._resolve = res; });
}
export function popDone(v) { pop.show = false; const r = pop._resolve; pop._resolve = null; r?.(v); }

// ---------- running operations (for elapsed display & button locking) ----------
export const ops = reactive({}); // key -> { start, label }
export const busyKey = r => !!ops[rowKey(r)];

// ---------- shared list-view logic ----------
// opts: { name, search(item) -> string[], groupCtx?, active: () => boolean }
export function useResourceList(opts) {
  const lsKey = 'groupMode.' + opts.name;
  const groupMode = ref(localStorage[lsKey] || 'account');
  watch(groupMode, v => { localStorage[lsKey] = v; });
  const autoRefresh = ref(localStorage.autoRefresh === '1'); // off unless the user turned it on
  watch(autoRefresh, v => { localStorage.autoRefresh = v ? '1' : '0'; });
  const res = store.res[opts.name];
  const keyword = computed(() => store.search[opts.name]);

  const filtered = computed(() => {
    const k = keyword.value.trim().toLowerCase();
    const base = opts.filter ? res.items.filter(opts.filter) : res.items;
    if (!k) return base;
    return base.filter(i => opts.search(i).some(x => x != null && String(x).toLowerCase().includes(k)));
  });
  const groups = computed(() => {
    // opts.expand lets one item appear in several groups (e.g. an image replicated to several regions)
    const src = opts.expand ? opts.expand(filtered.value, groupMode.value) : filtered.value;
    const g = groupItems(src, groupMode.value, {
      meta: store.meta, regionLabel: regionName, accounts: res.accounts, linodeLabel, ...(opts.groupCtx || {}),
    });
    // while searching, hide account groups with no matches (they'd only say "nothing here")
    return keyword.value.trim() ? g.filter(x => x.items.length) : g;
  });
  // in non-account modes, failed accounts are shown as a banner instead of a group
  const failedAccounts = computed(() => res.accounts.filter(a => a.error));

  const refresh = () => loadResource(opts.name, { force: true });
  let timer;
  onMounted(() => {
    timer = setInterval(() => {
      if (autoRefresh.value && opts.active() && !document.hidden && !Object.keys(ops).length && !res.loading && !pop.show) loadResource(opts.name, { quiet: true });
    }, 30_000);
  });
  onUnmounted(() => clearInterval(timer));

  return { groupMode, autoRefresh, res, keyword, filtered, groups, failedAccounts, refresh };
}
