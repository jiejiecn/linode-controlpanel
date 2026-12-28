import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  linodeFetch, fetchAll, listAll, validateResize, parseScopes, scopeAllows, classifyError, nodeMatchesIps, LinodeError,
  EVENT_DAYS, eventsFilter, eventsFilterForEntity, slimEvent, summarizePools, upgradeTarget, slimMaintenance, normalizeInstanceIps,
  slimInvoice, slimInvoiceItem, GIB, parseTransferPrices, buildTransferPools, transferMonths, isTransferItem, peekCached,
} from './linode.js';
import { configureApiCache, getApiCache, runWithCacheContext } from './cache.js';
import { createAuth, createThrottle, sessionCookie, pendingCookie, clearCookie, clearPendingCookie, passwordProblem, usernameProblem } from './auth.js';
import { loadConfig } from './config.js';
import { buildOtpauthUri } from './totp.js';
import {
  slimTicket, slimReply, validateTicketInput, validateReplyInput, ticketCreateBody,
  sortTicketsNewestFirst, sortRepliesOldestFirst,
} from './tickets.js';
import { createBootService } from './boot.js';
import { createCredentialService } from './credentials.js';
import { createLoadBalancerService } from './loadbalancers.js';
import { createPlacementGroupService } from './placementgroups.js';
import { createFirewallService } from './firewalls.js';
import { createVpcService } from './vpcs.js';
import { createReservedIpService } from './reserved-ips.js';
import { createDomainService } from './domains.js';
import { createLkeService } from './lke.js';
import { createKubeService, KUBE_KINDS } from './kube.js';

const EVENT_MAX_PAGES = 2; // at most 1000 most recent events per account per request

// resource -> [Linode collection path, OAuth scope key, extra headers]
const COLLECTIONS = {
  instances: ['/linode/instances', 'linodes'],
  nodebalancers: ['/nodebalancers', 'nodebalancers'],
  volumes: ['/volumes', 'volumes'],
  lke: ['/lke/clusters', 'lke'],
  images: ['/images', 'images', { 'X-Filter': JSON.stringify({ is_public: false }) }],
  vpcs: ['/vpcs', 'vpc'],
  firewalls: ['/networking/firewalls', 'firewall'],
  placementgroups: ['/placement/groups'],
};
const daysParam = url => (EVENT_DAYS.includes(Number(url.searchParams.get('days'))) ? Number(url.searchParams.get('days')) : 30);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_FILE = process.env.DATA_FILE ? path.resolve(process.env.DATA_FILE) : path.join(__dirname, 'data', 'tokens.json');
const WEB_DIR = path.join(__dirname, '..', 'web');
const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || '127.0.0.1';
const CONFIG = loadConfig();
// login data (admin account hash + session signing secret) lives next to the token file unless AUTH_FILE is set
const AUTH_FILE = process.env.AUTH_FILE ? path.resolve(process.env.AUTH_FILE) : path.join(path.dirname(DATA_FILE), 'auth.json');
const auth = createAuth(AUTH_FILE);
auth.syncTwoFactorPolicy(CONFIG.security.require2fa);
const throttle = createThrottle();
const throttle2fa = createThrottle({ max: 5, lockMs: 5 * 60_000 });
const DATA_DIR = path.dirname(DATA_FILE);
configureApiCache({ dir: path.join(DATA_DIR, 'cache') });
let boot, creds, lbs, pgs, fws, vpcSvc, reservedIpSvc, domainSvc, lkeSvc, kubeSvc;
boot = createBootService({ loadAccounts, getMeta, dataDir: DATA_DIR, getCredentialService: () => creds });
creds = createCredentialService({ loadAccounts, dataDir: DATA_DIR, getBootService: () => boot, getLbService: () => lbs });
lbs = createLoadBalancerService({ loadAccounts, getMeta, getCredentialService: () => creds, dataDir: DATA_DIR });
pgs = createPlacementGroupService({ loadAccounts, getMeta });
fws = createFirewallService({ loadAccounts });
vpcSvc = createVpcService({ loadAccounts });
reservedIpSvc = createReservedIpService({ loadAccounts, getMeta });
domainSvc = createDomainService({ loadAccounts });
lkeSvc = createLkeService({ loadAccounts });
kubeSvc = createKubeService({ loadAccounts });

// The credential view records listeners created by this panel.  CCM-created or
// externally managed NodeBalancers are invisible to that bookkeeping, so match
// their live HTTPS configs by leaf-certificate SHA-1 before returning the view.
async function enrichCertificateUsage(view) {
  let added = 0;
  for (const cert of view?.certificates || []) {
    let fps = [];
    try { fps = creds.certificateSslFingerprints(cert.id); } catch {}
    if (!fps.length) continue;
    const normFp = value => String(value || '').replace(/[^0-9a-f]/gi, '').toUpperCase();
    const versionByFp = new Map(fps.map(x => [normFp(x.fingerprint), x.version]));
    let ext = [];
    try { ext = await lbs.externalCertificateRefs([...versionByFp.keys()]); } catch {}
    if (!cert.usage) cert.usage = { refs: [], total: 0 };
    const refs = cert.usage.refs || (cert.usage.refs = []);
    const seen = new Set(refs.map(r => `${r.accountId}:${r.nodebalancerId}:${r.port}`));
    for (const r of ext) {
      const key = `${r.accountId}:${r.nodebalancerId}:${r.port}`;
      if (seen.has(key)) continue;
      const ver = versionByFp.get(r.sslFingerprint) ?? null;
      refs.push({ ...r, certificateVersion: ver, versionMatch: ver != null && Number(ver) === Number(cert.version) });
      seen.add(key); added++;
    }
    cert.usage.total = refs.length;
  }
  if (added && view?.stats?.tls) {
    view.stats.tls.lbRefs = (view.stats.tls.lbRefs || 0) + added;
    view.stats.resourceRefs = (view.stats.resourceRefs || 0) + added;
  }
  return view;
}

// ---------- token store ----------
function loadAccounts() {
  try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch { return []; }
}
function saveAccounts(list) {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  fs.writeFileSync(DATA_FILE, JSON.stringify(list, null, 2));
}
const pub = a => ({ id: a.id, name: a.name, email: a.email, username: a.username, tokenTail: a.token.slice(-4), scopes: a.scopes || null });
const findAccount = id => {
  const a = loadAccounts().find(x => x.id === id);
  if (!a) throw new LinodeError(404, '账号不存在');
  return a;
};
// Persist scopes observed in API response headers (they change if the token is edited in Cloud Manager)
function rememberScopes(map) {
  const ids = Object.keys(map || {});
  if (!ids.length) return;
  const list = loadAccounts();
  let changed = false;
  for (const a of list) {
    if (map[a.id] && JSON.stringify(map[a.id]) !== JSON.stringify(a.scopes)) { a.scopes = map[a.id]; changed = true; }
  }
  if (changed) saveAccounts(list);
}
// Validate a token: /profile is reachable with any scope; X-OAuth-Scopes tells us what it may do
async function verifyToken(token) {
  let header;
  const p = await linodeFetch(token, '/profile', { onHeaders: h => { header = h.get('x-oauth-scopes'); } });
  return { email: p.email || '', username: p.username || '', scopes: parseScopes(header) };
}
function requireScope(a, key, need, label) {
  if (!scopeAllows(a.scopes, key, need)) {
    throw new LinodeError(403, `该账号的 Token 没有${label}${need === 'read_write' ? '的读写' : ''}权限`);
  }
}

// ---------- meta cache ----------
let metaCache = null, metaAt = 0;
async function getMeta() {
  if (metaCache && Date.now() - metaAt < 3600_000) return metaCache;
  const token = loadAccounts()[0]?.token || '';
  // regions & types are public endpoints; token optional
  const [regions, types] = await Promise.all([
    fetchAll(token, '/regions').catch(() => []),
    fetchAll(token, '/linode/types').catch(() => []),
  ]);
  metaCache = {
    regions: Object.fromEntries(regions.map(r => [r.id, r.label || r.id])),
    regionCaps: Object.fromEntries(regions.map(r => [r.id, r.capabilities || []])),
    placementGroupLimits: Object.fromEntries(regions.map(r => [r.id, r.placement_group_limits || null])),
    types: Object.fromEntries(types.map(t => [t.id, t.label])),
    typeSpecs: Object.fromEntries(types.map(t => [t.id, {
      label: t.label, vcpus: t.vcpus, memory: t.memory, disk: t.disk, class: t.class,
      priceMonthly: Number(t.price?.monthly) || null, priceHourly: Number(t.price?.hourly) || null,
    }])),
  };
  if (regions.length) metaAt = Date.now();
  return metaCache;
}

// LKE versions and public images are global; cache them for an hour
const globalCache = {};
async function cached(key, fn, ttl = 3600_000) {
  const c = globalCache[key];
  if (c && Date.now() - c.at < ttl) return c.value;
  const value = await fn();
  globalCache[key] = { at: Date.now(), value };
  return value;
}
const invoiceCache = new Map(); // `${accountId}:${token tail}:${invoiceId}` -> invoice with items
const invoiceCacheKey = (a, invoiceId) => `${a.id}:${a.token.slice(-8)}:${invoiceId}`;
// one invoice with its line items; invoices never change, so they are cached
async function invoiceDetail(a, invoiceId) {
  const id = encodeURIComponent(invoiceId);
  const key = invoiceCacheKey(a, invoiceId);
  let d = invoiceCache.get(key);
  if (!d) {
    const [inv, items] = await Promise.all([
      linodeFetch(a.token, `/account/invoices/${id}`),
      fetchAll(a.token, `/account/invoices/${id}/items`),
    ]);
    d = { ...slimInvoice(inv), items: items.map(slimInvoiceItem) };
    invoiceCache.set(key, d);
    if (invoiceCache.size > 200) invoiceCache.delete(invoiceCache.keys().next().value);
  }
  return d;
}
// Return a complete invoice detail from the unified GET cache (including pages persisted
// from an earlier process) without making a network request. Used by transfer history to
// decide which invoices can be shown now and which need background warming.
function peekInvoiceDetail(a, invoiceId) {
  const key = invoiceCacheKey(a, invoiceId);
  const existing = invoiceCache.get(key);
  if (existing) return existing;
  const id = encodeURIComponent(invoiceId);
  const invHit = peekCached(a.token, `/account/invoices/${id}`);
  if (!invHit) return null;
  const rawItems = [];
  let page = 1, pages = 1;
  do {
    const hit = peekCached(a.token, `/account/invoices/${id}/items?page=${page}&page_size=500`);
    if (!hit) return null;
    const value = hit.value || {};
    rawItems.push(...(value.data || []));
    pages = Number(value.pages) || 1;
    page++;
  } while (page <= pages);
  const d = { ...slimInvoice(invHit.value), items: rawItems.map(slimInvoiceItem) };
  invoiceCache.set(key, d);
  if (invoiceCache.size > 200) invoiceCache.delete(invoiceCache.keys().next().value);
  return d;
}
// overage prices are the same for every account; cache them for an hour
const transferPrices = accounts => cached('ntPrices', async () => {
  for (const a of accounts) {
    try { return parseTransferPrices(await fetchAll(a.token, '/network-transfer/prices')); } catch {}
  }
  throw new Error('no prices');
}).catch(() => parseTransferPrices([]));
// outbound bytes of one instance in one finished month (never changes, so cached; 0 when the instance did not exist)
const monthOutCache = new Map();
const monthOutKey = (a, linodeId, month) => `${a.id}:${a.token.slice(-8)}:${linodeId}:${month}`;
async function monthOut(a, linodeId, month) {
  const key = monthOutKey(a, linodeId, month);
  if (monthOutCache.has(key)) return monthOutCache.get(key);
  const [y, mo] = month.split('-').map(Number);
  let v;
  try { v = (await linodeFetch(a.token, `/linode/instances/${linodeId}/transfer/${y}/${mo}`)).bytes_out || 0; }
  catch (e) { if (e.status === 404) v = 0; else return 0; } // other errors (429 ...) are not cached
  monthOutCache.set(key, v);
  if (monthOutCache.size > 20000) monthOutCache.delete(monthOutCache.keys().next().value);
  return v;
}
// Batch (history) warming queue. The first transfer-history request after a cold start
// returns what is cached and enqueues the rest; this loop fills it at a bounded rate
// (one upstream transfer request per gap, globally) so it cannot burst through the
// per-token rate limit. Every successful month/invoice also reaches the persistent
// immutable cache, so a restart resumes from disk.
const sleep = ms => new Promise(r => setTimeout(r, ms));
const HISTORY_WARM_GAP_MS = Math.max(1, Number(process.env.HISTORY_WARM_GAP_MS || 500));
const historyWarm = { queue: [], queued: new Set(), running: false, last: new Map() };
function enqueueHistoryWarm(job) {
  const a = job.account;
  const key = job.type === 'invoice'
    ? `i:${a.id}:${a.token.slice(-8)}:${job.invoiceId}`
    : `m:${a.id}:${a.token.slice(-8)}:${job.linodeId}:${job.month}`;
  if (historyWarm.queued.has(key)) return;
  historyWarm.queued.add(key);
  historyWarm.queue.push({ ...job, key, principal: `${a.id}:${a.token.slice(-8)}` });
  if (!historyWarm.running) { historyWarm.running = true; void runHistoryWarm(); }
}
async function runHistoryWarm() {
  try {
    while (historyWarm.queue.length) {
      const t = Date.now();
      let idx = -1;
      for (let i = 0; i < historyWarm.queue.length; i++) {
        const j = historyWarm.queue[i];
        if (t - (historyWarm.last.get(j.principal) || 0) >= HISTORY_WARM_GAP_MS) { idx = i; break; }
      }
      if (idx < 0) {
        let wait = HISTORY_WARM_GAP_MS;
        for (const j of historyWarm.queue) {
          const gap = HISTORY_WARM_GAP_MS - (t - (historyWarm.last.get(j.principal) || 0));
          if (gap < wait) wait = gap;
        }
        await sleep(Math.max(10, wait));
        continue;
      }
      const [job] = historyWarm.queue.splice(idx, 1);
      historyWarm.queued.delete(job.key);
      historyWarm.last.set(job.principal, Date.now());
      try {
        if (job.type === 'invoice') await invoiceDetail(job.account, job.invoiceId);
        else await monthOut(job.account, job.linodeId, job.month);
      } catch {}
    }
  } finally {
    historyWarm.running = false;
    if (historyWarm.queue.length) { historyWarm.running = true; void runHistoryWarm(); }
  }
}
const lkeVersions = token => cached('lkeVersions', async () => (await fetchAll(token, '/lke/versions')).map(v => v.id)).catch(() => []);

// Add pool summary + totals to a cluster (list view and detail)
async function enrichCluster(token, c, meta, versions) {
  const pools = await fetchAll(token, `/lke/clusters/${c.id}/pools`);
  const sum = summarizePools(pools, meta.typeSpecs);
  // Linode's LKE cluster object does not always expose a status field. Infer readiness from
  // the actual node/pool state instead of leaving a freshly-ready cluster permanently "未就绪".
  const status = c.status || (sum.nodes > 0 && sum.ready === sum.nodes ? 'ready' : 'provisioning');
  return { ...c, status, ...sum, rawPools: pools, upgradeTo: upgradeTarget(c.k8s_version, versions), ha: !!c.control_plane?.high_availability };
}

// ---------- helpers ----------
function send(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}
async function readBody(req, maxBytes = 1_000_000) {
  let s = '', bytes = 0;
  for await (const c of req) {
    bytes += Buffer.byteLength(c);
    if (bytes > maxBytes) throw new LinodeError(413, '请求体过大');
    s += c;
  }
  try { return s ? JSON.parse(s) : {}; } catch { throw new LinodeError(400, '请求体不是合法的 JSON'); }
}
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };
// files the login page needs before signing in
const PUBLIC_FILES = new Set(['/login.html', '/login.js', '/i18n.js', '/i18n-en.js', '/login-2fa.css', '/typography.css', '/styles.css', '/lumen.css', '/fonts.css', '/vendor/qrcode.js']);
const isPublicFile = p => PUBLIC_FILES.has(p) || p.startsWith('/fonts/');
function serveStatic(req, res) {
  const requestUrl = new URL(req.url, 'http://x');
  let p = decodeURIComponent(requestUrl.pathname);
  const requestedLang = requestUrl.searchParams.get('lang');
  const langQuery = requestedLang === 'en' || requestedLang === 'zh' ? 'lang=' + requestedLang : '';
  if (p === '/') p = '/index.html';
  if (p === '/login') p = '/login.html';
  if (!isPublicFile(p) && !auth.session(req)) {
    // pages go to the login screen; other assets just refuse
    if (p.endsWith('.html')) {
      const target = '/login.html?' + (p === '/index.html' ? '' : 'next=' + encodeURIComponent(p) + '&') + langQuery;
      res.writeHead(302, { Location: target.replace(/\?$/, '') }); return res.end();
    }
    res.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('请先登录');
  }
  // already signed in: skip the login page
  if (p === '/login.html' && auth.session(req)) { res.writeHead(302, { Location: '/' + (langQuery ? '?' + langQuery : '') }); return res.end(); }
  const file = path.normalize(path.join(WEB_DIR, p));
  if (!file.startsWith(WEB_DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404); return res.end('Not found');
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
}
// Run async fn over items with limited concurrency
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); }
  }));
  return out;
}

let scopesReady = Promise.resolve();

// ---------- login ----------
const isSecure = req => !!req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https';
const clientKey = req => req.socket.remoteAddress || '?';
const isLoopback = req => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) && !req.headers['x-forwarded-for'];
const fmtWait = ms => (ms >= 60_000 ? `${Math.ceil(ms / 60_000)} 分钟` : `${Math.ceil(ms / 1000)} 秒`);

async function handleAuth(req, res, action) {
  const m = req.method;
  if (action === 'state' && m === 'GET') {
    const s = auth.session(req);
    const ch = s || !CONFIG.security.require2fa ? null : auth.challenge(req);
    const tf = auth.totpStatus();
    return send(res, 200, {
      configured: auth.configured(), authenticated: !!s, user: s ? s.user : null, expires: s ? s.exp : null,
      fromEnv: auth.fromEnv, needCode: !auth.configured() && !isLoopback(req),
      twoFactorRequired: CONFIG.security.require2fa, twoFactorEnrolled: tf.enrolled,
      pending: ch ? ch.purpose : null,
      recoveryRemaining: s ? tf.recoveryRemaining : null,
    });
  }
  if (m !== 'POST') return send(res, 404, { error: 'Not found' });
  const body = await readBody(req);
  const secure = isSecure(req);
  const issueSession = remember => {
    const s = auth.issue(remember);
    res.setHeader('Set-Cookie', sessionCookie(s.token, { ...s, secure }));
    return s;
  };
  const issuePending = (purpose, remember) => {
    const ch = auth.issueChallenge(purpose, remember);
    res.setHeader('Set-Cookie', pendingCookie(ch.token, { ttl: ch.ttl, secure }));
    return ch;
  };
  const finishSecondFactor = (ch, remember, extra = {}) => {
    auth.markChallengeUsed(ch);
    const s = auth.issue(remember);
    res.setHeader('Set-Cookie', [sessionCookie(s.token, { ...s, secure }), clearPendingCookie(secure)]);
    return send(res, 200, { ok: true, user: auth.username(), ...extra });
  };
  const twoFactorKey = () => '2fa:' + clientKey(req);
  const twoFactorWait = () => {
    const wait = throttle2fa.lockedFor(twoFactorKey());
    return wait ? send(res, 429, { error: `验证失败次数过多，请 ${fmtWait(wait)}后再试`, retryAfter: wait }) : 0;
  };
  const twoFactorFail = (label, hook) => {
    const r = throttle2fa.fail(twoFactorKey());
    if (hook) hook(r);
    return send(res, 401, { error: r.lockedFor ? `验证失败次数过多，请 ${fmtWait(r.lockedFor)}后再试` : `${label}${r.left <= 2 ? `，还可以再试 ${r.left} 次` : ''}`, retryAfter: r.lockedFor || 0, left: r.left });
  };

  if (action === 'setup') {
    if (auth.configured()) return send(res, 409, { error: '管理员账号已经设置过了，请直接登录' });
    // from another machine, the one-time code printed in the server console is required
    if (!isLoopback(req) && String(body.code || '').trim().toUpperCase() !== auth.setupCode) return send(res, 403, { error: '初始化码不正确，请查看服务器控制台输出' });
    const u = String(body.username || '').trim();
    const err = usernameProblem(u) || passwordProblem(body.password, u);
    if (err) return send(res, 400, { error: err });
    auth.setup(u, String(body.password));
    if (CONFIG.security.require2fa) {
      // The first session is only issued after the login token has been bound.
      issuePending('enroll', !!body.remember);
      return send(res, 200, { ok: true, user: u, next: 'enroll' });
    }
    issueSession(!!body.remember);
    return send(res, 200, { ok: true, user: u });
  }
  if (action === 'login') {
    if (!auth.configured()) return send(res, 409, { error: '还没有设置管理员账号' });
    const key = clientKey(req), wait = throttle.lockedFor(key);
    if (wait) return send(res, 429, { error: `登录失败次数过多，请 ${fmtWait(wait)}后再试`, retryAfter: wait });
    if (!auth.check(String(body.username || '').trim(), String(body.password || ''))) {
      const r = throttle.fail(key);
      return send(res, 401, { error: r.lockedFor ? `登录失败次数过多，请 ${fmtWait(r.lockedFor)}后再试` : `用户名或密码不正确${r.left <= 2 ? `，还可以再试 ${r.left} 次` : ''}`, retryAfter: r.lockedFor || 0 });
    }
    throttle.ok(key);
    if (CONFIG.security.require2fa) {
      const purpose = auth.totpStatus().enrolled ? 'totp' : 'enroll';
      issuePending(purpose, !!body.remember);
      return send(res, 200, { ok: true, user: auth.username(), next: purpose });
    }
    issueSession(!!body.remember);
    return send(res, 200, { ok: true, user: auth.username() });
  }
  if (['totp', 'recovery', 'enroll-start', 'enroll-verify'].includes(action) && !CONFIG.security.require2fa) {
    return send(res, 409, { error: '两步验证已在配置中关闭，请使用密码登录', expired: true });
  }
  if (action === 'totp' || action === 'recovery') {
    const ch = auth.challenge(req, ['totp']);
    if (!ch) return send(res, 401, { error: '两步验证已超时，请重新登录', expired: true });
    if (twoFactorWait()) return;
    const result = action === 'totp'
      ? auth.verifyTotpLogin(String(body.code || '').replace(/\s+/g, ''))
      : auth.verifyRecoveryCode(String(body.code || ''));
    if (!result.ok) {
      return twoFactorFail(action === 'totp' ? '动态令牌码不正确' : '恢复码无效或已使用');
    }
    throttle2fa.ok(twoFactorKey());
    return finishSecondFactor(ch, ch.remember, action === 'recovery' ? { recoveryRemaining: result.remaining } : {});
  }
  if (action === 'enroll-start') {
    const ch = auth.challenge(req, ['enroll']);
    if (!ch) return send(res, 401, { error: '绑定已超时，请重新登录', expired: true });
    const e = auth.startTotpEnrollment();
    if (!e.ok) return send(res, 409, { error: '登录令牌已经绑定，请直接登录', expired: true });
    return send(res, 200, {
      ok: true, secret: e.secret,
      otpauthUri: buildOtpauthUri({ secret: e.secret, account: auth.username() }),
      issuer: 'Linode Console', account: auth.username(), digits: 6, period: 30, expiresAt: e.expiresAt,
    });
  }
  if (action === 'enroll-verify') {
    const ch = auth.challenge(req, ['enroll']);
    if (!ch) return send(res, 401, { error: '绑定已超时，请重新登录', expired: true });
    if (twoFactorWait()) return;
    const result = auth.verifyTotpEnrollment(String(body.code || '').replace(/\s+/g, ''));
    if (!result.ok) {
      if (['expired', 'no-pending', 'pending-corrupt'].includes(result.reason)) {
        return send(res, 409, { error: result.reason === 'expired' ? '二维码已过期，请重新生成' : '绑定已失效，请重新登录', enrollExpired: result.reason === 'expired', expired: result.reason !== 'expired' });
      }
      return twoFactorFail('动态码不正确');
    }
    throttle2fa.ok(twoFactorKey());
    return finishSecondFactor(ch, ch.remember, { recoveryCodes: result.recoveryCodes, recoveryRemaining: result.recoveryCodes.length });
  }
  if (action === 'logout') {
    res.setHeader('Set-Cookie', [clearCookie(secure), clearPendingCookie(secure)]);
    return send(res, 200, { ok: true });
  }
  if (action === 'password') {
    if (!auth.session(req)) return send(res, 401, { error: '请先登录', auth: true });
    if (auth.fromEnv) return send(res, 400, { error: '密码由环境变量 PANEL_PASSWORD 设置，请修改环境变量后重启服务' });
    if (!auth.check(auth.username(), String(body.current || ''))) return send(res, 400, { error: '当前密码不正确' });
    const err = passwordProblem(body.password, auth.username());
    if (err) return send(res, 400, { error: err });
    if (body.password === body.current) return send(res, 400, { error: '新密码不能与当前密码相同' });
    auth.setPassword(String(body.password));
    // all other sessions are now invalid; keep this one signed in
    issueSession(false);
    return send(res, 200, { ok: true });
  }
  return send(res, 404, { error: 'Not found' });
}

// ---------- routes ----------
async function handleApi(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean).slice(1); // drop 'api'
  const m = req.method;
  if (parts[0] === 'auth') return handleAuth(req, res, parts[1]);
  if (!auth.session(req)) return send(res, 401, { error: '登录已过期，请重新登录', auth: true });
  // reject cross-site writes (in addition to the SameSite=Strict cookie)
  if (m !== 'GET' && req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) return send(res, 403, { error: '跨站请求被拒绝' });

  if (parts[0] === 'meta' && m === 'GET') return send(res, 200, await getMeta());
  if (parts[0] === 'cache-stats' && parts.length === 1 && m === 'GET') return send(res, 200, getApiCache().stats());
  // wait for the start-up scope refresh so the first page load does not use stale permission records
  await scopesReady;

  // ----- boot templates / quick provision -----
  const bootParam = s => { try { return decodeURIComponent(s); } catch { return s; } };
  if (parts[0] === 'boot-templates' && parts.length === 1 && m === 'GET') return send(res, 200, await boot.listTemplates());
  if (parts[0] === 'boot-templates' && parts.length === 1 && m === 'POST') return send(res, 201, await boot.createTemplate(await readBody(req)));
  if (parts[0] === 'boot-templates' && parts.length === 2 && m === 'GET') return send(res, 200, boot.getTemplate(bootParam(parts[1])));
  if (parts[0] === 'boot-templates' && parts.length === 2 && m === 'PUT') return send(res, 200, await boot.updateTemplate(bootParam(parts[1]), await readBody(req)));
  if (parts[0] === 'boot-templates' && parts.length === 2 && m === 'DELETE') return send(res, 200, boot.deleteTemplate(bootParam(parts[1])));
  if (parts[0] === 'boot-templates' && parts.length === 3 && parts[2] === 'clone' && m === 'POST') return send(res, 201, boot.cloneTemplate(bootParam(parts[1])));
  if (parts[0] === 'boot-templates' && parts.length === 3 && parts[2] === 'preflight' && m === 'POST') return send(res, 200, await boot.preflight(bootParam(parts[1]), await readBody(req)));
  if (parts[0] === 'boot-options' && parts.length === 1 && m === 'GET') return send(res, 200, await boot.options(url.searchParams.get('accountId') || ''));
  if (parts[0] === 'boot-jobs' && parts.length === 1 && m === 'POST') {
    const body = await readBody(req);
    if (!body.idempotencyKey && req.headers['idempotency-key']) body.idempotencyKey = req.headers['idempotency-key'];
    return send(res, 202, await boot.createJob(body));
  }
  if (parts[0] === 'boot-jobs' && parts.length === 2 && m === 'GET') {
    const job = boot.getJob(bootParam(parts[1]));
    if (!job) return send(res, 404, { error: '开机任务不存在' });
    return send(res, 200, job);
  }
  if (parts[0] === 'boot-jobs' && parts.length === 5 && parts[2] === 'hosts' && parts[4] === 'retry' && m === 'POST') {
    return send(res, 200, await boot.retryHost(bootParam(parts[1]), Number(parts[3])));
  }
  if (parts[0] === 'boot-jobs' && parts.length === 5 && parts[2] === 'hosts' && parts[4] === 'password' && m === 'POST') {
    return send(res, 200, boot.revealPassword(bootParam(parts[1]), Number(parts[3])));
  }

  // ----- credential library (SSH public keys + HTTPS certificates) -----
  if (parts[0] === 'credentials') {
    const rest = parts.slice(1);
    const param = s => { try { return decodeURIComponent(s); } catch { return s; } };
    if (!rest.length && m === 'GET') {
      // BootJobs are historical; reconcile host usage with live instances before
      // showing credential usage (a destroyed host must not keep a key "in use").
      try { await boot.refreshCredentialUsage(); } catch {}
      const view = await enrichCertificateUsage(creds.list({ accountId: url.searchParams.get('accountId') || undefined, usableFor: url.searchParams.get('usableFor') || undefined }));
      return send(res, 200, view);
    }
    if (rest[0] === 'ssh-keys') {
      if (rest.length === 2 && rest[1] === 'preview' && m === 'POST') {
        const body = await readBody(req, 64 * 1024);
        return send(res, 200, { key: creds.previewSshKey(body.publicKey ?? body.text ?? body.key) });
      }
      if (rest.length === 1 && m === 'POST') return send(res, 201, { key: creds.createSshKey(await readBody(req, 64 * 1024)) });
      if (rest.length === 2 && m === 'PUT') return send(res, 200, { key: creds.updateSshKey(param(rest[1]), await readBody(req, 64 * 1024)) });
      if (rest.length === 2 && m === 'DELETE') {
        try { await boot.refreshCredentialUsage(); } catch {}
        return send(res, 200, creds.deleteSshKey(param(rest[1])));
      }
      if (rest.length === 3 && rest[2] === 'status' && (m === 'POST' || m === 'PATCH')) {
        const body = await readBody(req, 8 * 1024);
        return send(res, 200, { key: creds.setSshKeyStatus(param(rest[1]), String(body.status || '')) });
      }
    }
    if (rest[0] === 'certificates') {
      if (rest.length === 2 && rest[1] === 'preview' && m === 'POST') return send(res, 200, creds.previewCertificate(await readBody(req, 2_000_000)));
      if (rest.length === 1 && m === 'POST') return send(res, 201, { certificate: creds.createCertificate(await readBody(req, 2_000_000)) });
      if (rest.length === 2 && m === 'GET') {
        const view = await enrichCertificateUsage(creds.list());
        const c = view.certificates.find(x => x.id === param(rest[1]));
        if (!c) return send(res, 404, { error: 'HTTPS 证书不存在' });
        return send(res, 200, { certificate: c });
      }
      if (rest.length === 2 && m === 'PUT') return send(res, 200, { certificate: creds.updateCertificate(param(rest[1]), await readBody(req, 64 * 1024)) });
      if (rest.length === 2 && m === 'DELETE') {
        let usage = null;
        try { usage = (await enrichCertificateUsage(creds.list())).certificates.find(x => x.id === param(rest[1]))?.usage || null; } catch {}
        if (usage && usage.total > 0) {
          const names = (usage.refs || []).map(r => r.label).filter(Boolean);
          return send(res, 409, { error: `该证书仍被 ${usage.total} 个监听引用${names.length ? '（' + [...new Set(names)].join('、') + '）' : ''}，不能删除；可以先停用，或先解除引用。` });
        }
        return send(res, 200, creds.deleteCertificate(param(rest[1])));
      }
      if (rest.length === 3 && rest[2] === 'status' && (m === 'POST' || m === 'PATCH')) {
        const body = await readBody(req, 8 * 1024);
        return send(res, 200, { certificate: creds.setCertificateStatus(param(rest[1]), String(body.status || '')) });
      }
      if (rest.length === 3 && rest[2] === 'replace' && m === 'POST') return send(res, 200, { certificate: creds.replaceCertificate(param(rest[1]), await readBody(req, 2_000_000)) });
    }
    return send(res, 404, { error: 'Not found' });
  }

  // ----- VPC creation (list/detail remain in the collection + account routes) -----
  if (parts[0] === 'vpc-options' && parts.length === 1 && m === 'GET') {
    const accounts = loadAccounts().map(a => ({ id: a.id, name: a.name, canWrite: scopeAllows(a.scopes, 'vpc', 'read_write') }));
    const meta = await getMeta();
    const regions = Object.keys(meta.regions || {}).filter(id => (meta.regionCaps?.[id] || []).includes('VPCs'))
      .map(id => ({ id, label: meta.regions[id] || id }));
    return send(res, 200, { accounts, regions });
  }
  if (parts[0] === 'vpcs' && parts.length === 1 && m === 'POST') {
    return send(res, 201, await vpcSvc.create(await readBody(req, 256 * 1024)));
  }

  // ----- LKE cluster creation / preflight (account id is in the body) -----
  if (parts[0] === 'lke-options' && parts.length === 1 && m === 'GET') {
    return send(res, 200, await lkeSvc.options(url.searchParams.get('accountId') || ''));
  }
  if (parts[0] === 'lke-clusters' && parts.length === 2 && parts[1] === 'preflight' && m === 'POST') {
    return send(res, 200, await lkeSvc.preflight(await readBody(req, 256 * 1024)));
  }
  if (parts[0] === 'lke-clusters' && parts.length === 1 && m === 'POST') {
    return send(res, 201, await lkeSvc.create(await readBody(req, 256 * 1024)));
  }

  // ----- create NodeBalancer (HTTPS terminates with a platform certificate) -----
  if (parts[0] === 'nodebalancer-options' && parts.length === 1 && m === 'GET') {
    return send(res, 200, await lbs.options(url.searchParams.get('accountId') || ''));
  }
  if (parts[0] === 'nodebalancers' && parts.length === 2 && parts[1] === 'preflight' && m === 'POST') {
    return send(res, 200, await lbs.preflight(await readBody(req)));
  }
  if (parts[0] === 'nodebalancers' && parts.length === 1 && m === 'POST') {
    const body = await readBody(req);
    if (!body.idempotencyKey && req.headers['idempotency-key']) body.idempotencyKey = req.headers['idempotency-key'];
    return send(res, 201, await lbs.create(body));
  }

  // ----- placement groups (create / edit label + membership) -----
  if (parts[0] === 'placement-group-options' && parts.length === 1 && m === 'GET') {
    return send(res, 200, await pgs.options(url.searchParams.get('accountId') || '', url.searchParams.get('groupId') || ''));
  }
  if (parts[0] === 'placement-groups' && parts.length === 1 && m === 'POST') {
    return send(res, 201, await pgs.create(await readBody(req)));
  }
  if (parts[0] === 'placement-groups' && parts.length === 3 && m === 'PUT') {
    let accountId, groupId;
    try { accountId = decodeURIComponent(parts[1]); groupId = decodeURIComponent(parts[2]); }
    catch { return send(res, 400, { error: '置放群组路径无效' }); }
    return send(res, 200, await pgs.update(accountId, groupId, await readBody(req)));
  }

  // ----- firewalls (create / edit metadata + full rule set) -----
  if (parts[0] === 'firewall-options' && parts.length === 1 && m === 'GET') {
    return send(res, 200, await fws.options(url.searchParams.get('accountId') || '', url.searchParams.get('firewallId') || ''));
  }
  if (parts[0] === 'firewalls' && parts.length === 1 && m === 'POST') {
    return send(res, 201, await fws.create(await readBody(req, 256 * 1024)));
  }
  if (parts[0] === 'firewalls' && parts.length === 3 && m === 'PUT') {
    let accountId, firewallId;
    try { accountId = decodeURIComponent(parts[1]); firewallId = decodeURIComponent(parts[2]); }
    catch { return send(res, 400, { error: '防火墙路径无效' }); }
    return send(res, 200, await fws.update(accountId, firewallId, await readBody(req, 256 * 1024)));
  }

  // ----- Reserved IPs (list / pricing / reserve / convert / assign / RDNS / tags / release) -----
  if (parts[0] === 'reserved-ips') {
    const dec = s => { try { return decodeURIComponent(s); } catch { return ''; } };
    if (parts.length === 1 && m === 'GET') {
      const d = await reservedIpSvc.list();
      rememberScopes(d.scopes);
      return send(res, 200, { accounts: d.accounts, items: d.items });
    }
    if (parts.length === 2 && parts[1] === 'options' && m === 'GET') {
      return send(res, 200, await reservedIpSvc.options());
    }
    if (parts.length === 2 && parts[1] === 'convertible' && m === 'GET') {
      const d = await reservedIpSvc.convertible();
      rememberScopes(d.scopes);
      return send(res, 200, { accounts: d.accounts, items: d.items });
    }
    if (parts.length === 2 && parts[1] === 'convert' && m === 'POST') {
      return send(res, 200, await reservedIpSvc.convert(await readBody(req, 64 * 1024)));
    }
    if (parts.length === 1 && m === 'POST') {
      return send(res, 201, await reservedIpSvc.reserve(await readBody(req, 64 * 1024)));
    }
    if (parts.length === 4 && m === 'PUT') {
      const accountId = dec(parts[1]), address = dec(parts[2]);
      if (!accountId || !address) return send(res, 400, { error: 'Reserved IP 路径无效' });
      const body = await readBody(req, 64 * 1024);
      if (parts[3] === 'tags') return send(res, 200, await reservedIpSvc.updateTags(accountId, address, body));
      if (parts[3] === 'rdns') return send(res, 200, await reservedIpSvc.updateRdns(accountId, address, body));
    }
    if (parts.length === 4 && parts[3] === 'assign' && m === 'POST') {
      const accountId = dec(parts[1]), address = dec(parts[2]);
      if (!accountId || !address) return send(res, 400, { error: 'Reserved IP 路径无效' });
      return send(res, 200, await reservedIpSvc.assign(accountId, address, await readBody(req, 64 * 1024)));
    }
    if (parts.length === 3 && m === 'DELETE') {
      const accountId = dec(parts[1]), address = dec(parts[2]);
      if (!accountId || !address) return send(res, 400, { error: 'Reserved IP 路径无效' });
      return send(res, 200, await reservedIpSvc.release(accountId, address));
    }
  }

  // ----- Domains / DNS Manager (domains, records, clone, AXFR import, zone file) -----
  if (parts[0] === 'domains') {
    const dec = s => { try { return decodeURIComponent(s); } catch { return ''; } };
    if (parts.length === 1 && m === 'GET') {
      const d = await domainSvc.list();
      rememberScopes(d.scopes);
      return send(res, 200, { accounts: d.accounts, items: d.items });
    }
    if (parts.length === 1 && m === 'POST') return send(res, 201, await domainSvc.create(await readBody(req, 128 * 1024)));
    if (parts.length === 2 && parts[1] === 'import' && m === 'POST') {
      return send(res, 201, await domainSvc.importDomain(await readBody(req, 64 * 1024)));
    }
    if (parts.length >= 3) {
      const accountId = dec(parts[1]);
      const domainId = dec(parts[2]);
      if (!accountId || !domainId) return send(res, 400, { error: '域名路径无效' });
      if (parts.length === 3 && m === 'GET') return send(res, 200, await domainSvc.get(accountId, domainId));
      if (parts.length === 3 && m === 'PUT') return send(res, 200, await domainSvc.update(accountId, domainId, await readBody(req, 128 * 1024)));
      if (parts.length === 3 && m === 'DELETE') return send(res, 200, await domainSvc.remove(accountId, domainId));
      if (parts.length === 4 && parts[3] === 'clone' && m === 'POST') {
        return send(res, 201, await domainSvc.clone(accountId, domainId, await readBody(req, 64 * 1024)));
      }
      if (parts.length === 4 && parts[3] === 'zone-file' && m === 'GET') return send(res, 200, await domainSvc.zoneFile(accountId, domainId));
      if (parts.length === 4 && parts[3] === 'records' && m === 'POST') {
        return send(res, 201, await domainSvc.createRecord(accountId, domainId, await readBody(req, 128 * 1024)));
      }
      if (parts.length === 5 && parts[3] === 'records') {
        const recordId = dec(parts[4]);
        if (!recordId) return send(res, 400, { error: '解析记录路径无效' });
        if (m === 'PUT') return send(res, 200, await domainSvc.updateRecord(accountId, domainId, recordId, await readBody(req, 128 * 1024)));
        if (m === 'DELETE') return send(res, 200, await domainSvc.deleteRecord(accountId, domainId, recordId));
      }
    }
  }

  // ----- accounts -----
  if (parts[0] === 'accounts' && parts.length === 1) {
    if (m === 'GET') return send(res, 200, loadAccounts().map(pub));
    if (m === 'POST') {
      const { token, name } = await readBody(req);
      const t = String(token || '').trim();
      if (!t) return send(res, 400, { error: 'Token 不能为空' });
      const list = loadAccounts();
      if (list.some(a => a.token === t)) return send(res, 409, { error: '该 Token 已添加' });
      const v = await verifyToken(t);
      const item = { id: crypto.randomUUID(), name: String(name || '').trim() || v.email || v.username || 'Linode 账号', email: v.email, username: v.username, scopes: v.scopes, token: t };
      list.push(item); saveAccounts(list); metaAt = 0;
      return send(res, 201, pub(item));
    }
  }
  // verify a token without saving (used by the add-account form)
  if (parts[0] === 'accounts' && parts[1] === 'verify' && m === 'POST') {
    const t = String((await readBody(req)).token || '').trim();
    if (!t) return send(res, 400, { error: 'Token 不能为空' });
    const dup = loadAccounts().find(a => a.token === t);
    return send(res, 200, { ...(await verifyToken(t)), duplicateOf: dup ? dup.name : null });
  }
  if (parts[0] === 'accounts' && parts.length === 2 && parts[1] !== 'verify') {
    const list = loadAccounts();
    const a = list.find(x => x.id === parts[1]);
    if (!a) return send(res, 404, { error: '账号不存在' });
    if (m === 'DELETE') {
      saveAccounts(list.filter(x => x.id !== a.id));
      // Templates are account-scoped; do not leave an unusable generation behind when an
      // account is removed and later re-added under a new id.
      boot.removeAccountTemplates(a.id);
      return send(res, 200, { ok: true });
    }
    if (m === 'PUT') {
      const { token, name } = await readBody(req);
      if (name !== undefined && String(name).trim()) a.name = String(name).trim();
      const t = String(token || '').trim();
      if (t && t !== a.token) {
        if (list.some(x => x.token === t && x.id !== a.id)) return send(res, 409, { error: '该 Token 已被其他账号使用' });
        const v = await verifyToken(t);
        Object.assign(a, { token: t, email: v.email, username: v.username, scopes: v.scopes });
      }
      saveAccounts(list);
      return send(res, 200, pub(a));
    }
  }

  // ----- events (operation log) across accounts -----
  if (parts[0] === 'events' && parts.length === 1 && m === 'GET') {
    const days = daysParam(url);
    const d = await listAll(loadAccounts(), '/account/events', {
      scopeKey: 'events', maxPages: EVENT_MAX_PAGES, headers: { 'X-Filter': eventsFilter(days) },
    });
    rememberScopes(d.scopes);
    const items = d.items.map(e => ({ ...slimEvent(e), accountId: e.accountId, accountName: e.accountName }))
      .sort((a, b) => (a.created < b.created ? 1 : a.created > b.created ? -1 : b.id - a.id));
    return send(res, 200, { accounts: d.accounts, items, days, limitPerAccount: EVENT_MAX_PAGES * 500 });
  }

  // ----- maintenance across accounts -----
  if (parts[0] === 'maintenance' && parts.length === 1 && m === 'GET') {
    const d = await listAll(loadAccounts(), '/account/maintenance', { scopeKey: 'account' });
    rememberScopes(d.scopes);
    const items = d.items.map((x, i) => {
      const s = slimMaintenance(x);
      return { ...s, accountId: x.accountId, accountName: x.accountName, key: `${x.accountId}:${s.entity?.type}:${s.entity?.id}:${s.when}:${s.type}:${i}` };
    });
    return send(res, 200, { accounts: d.accounts, items });
  }

  // ----- customer support tickets across accounts -----
  // Linode exposes tickets under the account scope: read for listing / viewing, read_write for create / reply.
  if (parts[0] === 'tickets' && parts.length === 1 && m === 'GET') {
    const d = await listAll(loadAccounts(), '/support/tickets', { scopeKey: 'account' });
    rememberScopes(d.scopes);
    const items = sortTicketsNewestFirst(d.items.map(t => ({ ...slimTicket(t), accountId: t.accountId, accountName: t.accountName })));
    return send(res, 200, { accounts: d.accounts, items });
  }
  if (parts[0] === 'tickets' && parts.length === 1 && m === 'POST') {
    const body = await readBody(req);
    const a = findAccount(body.accountId);
    requireScope(a, 'account', 'read_write', '支持工单');
    const bad = validateTicketInput(body);
    if (bad) return send(res, 400, { error: bad });
    const created = await linodeFetch(a.token, '/support/tickets', { method: 'POST', body: ticketCreateBody(body) });
    const normalized = slimTicket({ summary: body.summary, description: body.description, status: 'new', severity: body.severity, opened_by: a.username || null, created: new Date().toISOString().slice(0, 19), updated: new Date().toISOString().slice(0, 19), ...created });
    return send(res, 201, { ...normalized, accountId: a.id, accountName: a.name });
  }
  if (parts[0] === 'tickets' && parts.length === 3 && m === 'GET') {
    const a = findAccount(parts[1]);
    if (!scopeAllows(a.scopes, 'account')) throw new LinodeError(403, 'Token 没有账号（Account）权限，无法查看支持工单');
    const id = encodeURIComponent(parts[2]);
    const [t, replies] = await Promise.all([
      linodeFetch(a.token, `/support/tickets/${id}`),
      fetchAll(a.token, `/support/tickets/${id}/replies`, { maxPages: 5 }),
    ]);
    return send(res, 200, { ...slimTicket(t), accountId: a.id, accountName: a.name, replies: sortRepliesOldestFirst(replies.map(slimReply)) });
  }
  if (parts[0] === 'tickets' && parts.length === 4 && parts[3] === 'replies' && m === 'POST') {
    const a = findAccount(parts[1]);
    requireScope(a, 'account', 'read_write', '支持工单');
    const body = await readBody(req);
    const bad = validateReplyInput(body);
    if (bad) return send(res, 400, { error: bad });
    const id = encodeURIComponent(parts[2]);
    const reply = await linodeFetch(a.token, `/support/tickets/${id}/replies`, { method: 'POST', body: { description: String(body.description).trim() } });
    return send(res, 201, { ...slimReply({ ...reply, description: String(body.description).trim(), created: reply.created || new Date().toISOString().slice(0, 19), created_by: reply.created_by || a.username || '' }), ticketId: Number(parts[2]) });
  }

  // ----- overview: billing + account-wide transfer per account -----
  if (parts[0] === 'overview' && parts.length === 1 && m === 'GET') {
    const accounts = loadAccounts();
    const items = await mapLimit(accounts, 4, async a => {
      const base = { id: a.id, accountId: a.id, accountName: a.name };
      if (!scopeAllows(a.scopes, 'account')) return { ...base, error: 'Token 没有账号（Account）权限，无法查看账单', errorKind: 'scope' };
      try {
        const [acc, transfer] = await Promise.all([
          linodeFetch(a.token, '/account'),
          linodeFetch(a.token, '/account/transfer').catch(() => null),
        ]);
        return {
          ...base,
          billing: { company: acc.company || '', email: acc.email || '', balance: acc.balance ?? 0, accrued: acc.balance_uninvoiced ?? 0, activeSince: acc.active_since || null },
          // account transfer: all values in GB
          transfer: transfer ? { used: transfer.used ?? 0, quota: transfer.quota ?? 0, billable: transfer.billable ?? 0 } : null,
        };
      } catch (e) {
        return { ...base, error: e.message, errorKind: e.status === 401 && /invalid|expired|revoked/i.test(e.message) ? 'auth' : (e.status === 401 || e.status === 403 ? 'scope' : 'other') };
      }
    });
    return send(res, 200, { accounts: items.map(i => ({ id: i.id, name: i.accountName, error: i.error, errorKind: i.errorKind })), items });
  }

  // ----- billing history: every invoice per account + this period's accrued charges -----
  if (parts[0] === 'billing' && parts.length === 1 && m === 'GET') {
    const accounts = loadAccounts();
    const out = await mapLimit(accounts, 4, async a => {
      const acc = { id: a.id, name: a.name };
      if (!scopeAllows(a.scopes, 'account')) return { account: { ...acc, error: 'Token 没有账号（Account）权限，无法查看账单', errorKind: 'scope' }, list: [] };
      try {
        // one page holds 500 invoices (40+ years); the client picks the months it shows
        const [list, info] = await Promise.all([
          fetchAll(a.token, '/account/invoices', { maxPages: 1 }),
          linodeFetch(a.token, '/account').catch(() => null),
        ]);
        return { account: { ...acc, accrued: info ? info.balance_uninvoiced ?? 0 : null, activeSince: info?.active_since || null }, list };
      } catch (e) {
        return { account: { ...acc, error: e.message, errorKind: classifyError(e, a.scopes, 'account') }, list: [] };
      }
    });
    const items = out.flatMap(r => r.list.map(i => ({ ...slimInvoice(i), accountId: r.account.id, accountName: r.account.name })))
      .sort((x, y) => (x.date < y.date ? 1 : x.date > y.date ? -1 : 0));
    return send(res, 200, { accounts: out.map(r => r.account), items });
  }
  // one invoice with its line items (invoices never change, so they are cached)
  if (parts[0] === 'accounts' && parts[2] === 'invoices' && parts[3] && parts.length === 4 && m === 'GET') {
    const a = findAccount(parts[1]);
    const d = await invoiceDetail(a, parts[3]);
    return send(res, 200, { ...d, accountId: a.id, accountName: a.name });
  }

  // ----- network transfer: this month's pools per account -----
  if (parts[0] === 'transfer' && parts.length === 1 && m === 'GET') {
    const accounts = loadAccounts();
    const prices = await transferPrices(accounts);
    const out = await mapLimit(accounts, 3, async a => {
      const acc = { id: a.id, name: a.name };
      if (!scopeAllows(a.scopes, 'account')) return { account: { ...acc, error: 'Token 没有账号（Account）权限，无法查看流量池', errorKind: 'scope' } };
      try {
        const opt = p => p.catch(() => null);
        const [acct, insts, nbs, obj, buckets] = await Promise.all([
          linodeFetch(a.token, '/account/transfer'),
          opt(fetchAll(a.token, '/linode/instances')),
          opt(fetchAll(a.token, '/nodebalancers')),
          opt(linodeFetch(a.token, '/object-storage/transfer')), // 404 when object storage is not enabled
          opt(fetchAll(a.token, '/object-storage/buckets')),
        ]);
        const instances = await mapLimit(insts || [], 6, async l => {
          const t = await linodeFetch(a.token, `/linode/instances/${l.id}/transfer`).catch(() => null);
          return { region: l.region, used: t?.used || 0 };
        });
        const pools = buildTransferPools({ acct, prices, instances, nbs: nbs || [], obj, buckets: buckets?.length || 0 });
        return { account: acc, item: { id: a.id, accountId: a.id, accountName: a.name, pools, partial: !insts } };
      } catch (e) {
        return { account: { ...acc, error: e.message, errorKind: classifyError(e, a.scopes, 'account') } };
      }
    });
    return send(res, 200, { accounts: out.map(r => r.account), items: out.filter(r => r.item).map(r => r.item), at: new Date().toISOString() });
  }
  // ----- network transfer: last 12 finished months (outbound of current instances + overage from invoices) -----
  if (parts[0] === 'transfer' && parts[1] === 'history' && parts.length === 2 && m === 'GET') {
    const accounts = loadAccounts().filter(a => scopeAllows(a.scopes, 'account'));
    const months = transferMonths(new Date());
    const prices = await transferPrices(accounts);
    const items = await mapLimit(accounts, 2, async a => {
      try {
        const [acct, insts, invoices] = await Promise.all([
          linodeFetch(a.token, '/account/transfer'),
          fetchAll(a.token, '/linode/instances').catch(() => []),
          fetchAll(a.token, '/account/invoices', { maxPages: 1 }).catch(() => []),
        ]);
        const special = new Set([...(acct.region_transfers || []).map(r => r.id), ...Object.keys(prices.regions)]);
        const poolOf = region => (special.has(region) ? region : 'global');
        const pools = {};
        const pairs = insts.flatMap(l => months.map((mo, i) => ({ l, mo, i })));
        let pending = 0;
        for (const { l, mo, i } of pairs) {
          const [y, mm] = mo.split('-').map(Number);
          const mk = monthOutKey(a, l.id, mo);
          let out;
          if (monthOutCache.has(mk)) out = monthOutCache.get(mk) || 0;
          else {
            const hit = peekCached(a.token, `/linode/instances/${l.id}/transfer/${y}/${mm}`);
            if (!hit) {
              pending++;
              enqueueHistoryWarm({ type: 'month', account: a, linodeId: l.id, month: mo });
              continue;
            }
            out = Number(hit.value?.bytes_out) || 0;
            monthOutCache.set(mk, out);
            if (monthOutCache.size > 20000) monthOutCache.delete(monthOutCache.keys().next().value);
          }
          if (!out) continue;
          const p = (pools[poolOf(l.region)] ||= months.map(() => 0));
          p[i] = Math.round((p[i] + out / GIB) * 100) / 100;
        }
        // the invoice issued in month M+1 bills month M's overage
        const overage = months.map(() => 0);
        const next = mo => { const [y, mm] = mo.split('-').map(Number); return mm === 12 ? `${y + 1}-01` : `${y}-${String(mm + 1).padStart(2, '0')}`; };
        const targets = invoices.filter(v => months.some(mo => v.date?.startsWith(next(mo))));
        for (const v of targets) {
          const i = months.findIndex(mo => v.date.startsWith(next(mo)));
          const d = peekInvoiceDetail(a, v.id);
          if (!d) {
            pending++;
            enqueueHistoryWarm({ type: 'invoice', account: a, invoiceId: v.id });
            continue;
          }
          overage[i] = Math.round((overage[i] + d.items.filter(isTransferItem).reduce((s, x) => s + x.total, 0)) * 100) / 100;
        }
        return { accountId: a.id, accountName: a.name, pools, overage, pending, total: pairs.length + targets.length };
      } catch (e) {
        return { accountId: a.id, accountName: a.name, error: e.message };
      }
    });
    return send(res, 200, {
      months, items,
      pending: items.reduce((s, x) => s + (x.pending || 0), 0),
      total: items.reduce((s, x) => s + (x.total || 0), 0),
    });
  }

  // ----- collections across accounts -----
  if (parts.length === 1 && m === 'GET' && COLLECTIONS[parts[0]]) {
    const [p, scopeKey, headers] = COLLECTIONS[parts[0]];
    const accounts = loadAccounts();
    const d = await listAll(accounts, p, { scopeKey, headers });
    rememberScopes(d.scopes);
    if (parts[0] === 'lke') {
      // pool summary per cluster: node counts, readiness, vCPU / memory totals, upgrade target
      const tokenOf = Object.fromEntries(accounts.map(a => [a.id, a.token]));
      const meta = await getMeta();
      const versions = d.items.length ? await lkeVersions(tokenOf[d.items[0].accountId]) : [];
      d.items = await mapLimit(d.items, 6, async c => {
        try { const e = await enrichCluster(tokenOf[c.accountId], c, meta, versions); delete e.rawPools; return e; }
        catch { return { ...c, pools: null, upgradeTo: upgradeTarget(c.k8s_version, versions), ha: !!c.control_plane?.high_availability }; }
      });
    }
    if (parts[0] === 'nodebalancers') {
      // attach a per-port summary (ports + node health) so the list can show health without opening details
      const tokenOf = Object.fromEntries(accounts.map(a => [a.id, a.token]));
      await mapLimit(d.items, 6, async nb => {
        try {
          const cfgs = await fetchAll(tokenOf[nb.accountId], `/nodebalancers/${nb.id}/configs`);
          nb.ports = cfgs.map(c => ({ id: c.id, port: c.port, protocol: c.protocol, up: c.nodes_status?.up ?? 0, down: c.nodes_status?.down ?? 0 }));
        } catch { nb.ports = null; }
      });
    }
    return send(res, 200, { accounts: d.accounts, items: d.items });
  }

  // ----- instances -----
  if (parts[0] === 'accounts' && parts[2] === 'instances' && parts[3]) {
    const a = findAccount(parts[1]);
    const id = encodeURIComponent(parts[3]);
    if (parts.length === 4 && m === 'GET') {
      const [inst, stats, transfer, ipPayload] = await Promise.all([
        linodeFetch(a.token, `/linode/instances/${id}`),
        linodeFetch(a.token, `/linode/instances/${id}/stats`).catch(() => null),
        // this month's transfer: used is in BYTES, quota / billable in GB
        linodeFetch(a.token, `/linode/instances/${id}/transfer`).catch(() => null),
        linodeFetch(a.token, `/linode/instances/${id}/ips`).catch(() => null),
      ]);
      const network = normalizeInstanceIps(ipPayload);
      const allIpv4 = [...new Set([...(inst.ipv4 || []), network.publicIPv4, network.vpcIPv4, network.legacyPrivateIPv4].filter(Boolean))];
      return send(res, 200, {
        ...inst, ipv4: allIpv4, accountId: a.id, accountName: a.name, stats: stats?.data || null,
        transfer: transfer ? { used: transfer.used ?? 0, quota: transfer.quota ?? 0, billable: transfer.billable ?? 0 } : null,
        network: { publicIPv4: network.publicIPv4, vpcIPv4: network.vpcIPv4, vpcId: network.vpcId, subnetId: network.subnetId },
      });
    }
    // Lightweight status poll for power actions: one upstream GET instead of the full
    // detail's three (instance + stats + transfer), and never served stale from cache.
    if (parts.length === 5 && parts[4] === 'status' && m === 'GET') {
      const inst = await linodeFetch(a.token, `/linode/instances/${id}`, { cache: false });
      return send(res, 200, { id: inst.id, label: inst.label, status: inst.status, updatedAt: new Date().toISOString() });
    }
    // events where this instance is the primary entity
    if (parts.length === 5 && parts[4] === 'events' && m === 'GET') {
      // same data as the operation log page, filtered to this instance; no pre-check on recorded scopes, the API decides
      const days = daysParam(url);
      let list;
      try {
        list = await fetchAll(a.token, '/account/events', { maxPages: EVENT_MAX_PAGES, headers: { 'X-Filter': eventsFilterForEntity('linode', parts[3], days) } });
      } catch (e) {
        if (e.status !== 400) throw e;
        // older API without entity filtering: filter the time range ourselves
        list = (await fetchAll(a.token, '/account/events', { maxPages: EVENT_MAX_PAGES, headers: { 'X-Filter': eventsFilter(days) } }))
          .filter(ev => ev.entity?.type === 'linode' && String(ev.entity.id) === String(parts[3]));
      }
      const items = list.map(slimEvent).sort((x, y) => (x.created < y.created ? 1 : x.created > y.created ? -1 : y.id - x.id));
      return send(res, 200, { items, days });
    }
    // what a destroy would affect: disks, backups, IPs, attached volumes, NodeBalancer nodes pointing at it
    if (parts.length === 5 && parts[4] === 'impact' && m === 'GET') {
      const inst = await linodeFetch(a.token, `/linode/instances/${id}`);
      const ipPayload = await linodeFetch(a.token, `/linode/instances/${id}/ips`).catch(() => null);
      const network = normalizeInstanceIps(ipPayload);
      const matchIps = [...new Set([...(inst.ipv4 || []).map(x => String(x).split('/')[0]), network.publicIPv4, network.vpcIPv4, network.legacyPrivateIPv4].filter(Boolean))];
      const [volumes, backups, nbNodes] = await Promise.all([
        scopeAllows(a.scopes, 'volumes') ? fetchAll(a.token, `/linode/instances/${id}/volumes`).catch(() => []) : [],
        linodeFetch(a.token, `/linode/instances/${id}/backups`).catch(() => null),
        (async () => {
          if (!scopeAllows(a.scopes, 'nodebalancers')) return [];
          const nbs = await fetchAll(a.token, '/nodebalancers').catch(() => []);
          const found = [];
          await mapLimit(nbs.filter(n => n.region === inst.region), 4, async nb => {
            const cfgs = await fetchAll(a.token, `/nodebalancers/${nb.id}/configs`).catch(() => []);
            for (const c of cfgs) {
              const nodes = await fetchAll(a.token, `/nodebalancers/${nb.id}/configs/${c.id}/nodes`).catch(() => []);
              for (const n of nodes) if (nodeMatchesIps(n.address, matchIps)) found.push({ nodebalancer: nb.label, port: c.port, node: n.label, address: n.address });
            }
          });
          return found;
        })(),
      ]);
      const auto = backups?.automatic || [];
      return send(res, 200, {
        disk: inst.specs?.disk || 0,
        ipv4: [...new Set([...(inst.ipv4 || []), ...(network.vpcIPv4 ? [network.vpcIPv4] : [])])],
        ipv6: inst.ipv6 || null,
        network: { publicIPv4: network.publicIPv4, vpcIPv4: network.vpcIPv4, vpcId: network.vpcId, subnetId: network.subnetId },
        backups: { enabled: !!inst.backups?.enabled, count: auto.length + (backups?.snapshot?.current ? 1 : 0), last: inst.backups?.last_successful || null },
        volumes: volumes.map(v => ({ id: v.id, label: v.label, size: v.size })),
        nbNodes,
      });
    }
    if (parts.length === 4 && m === 'DELETE') {
      requireScope(a, 'linodes', 'read_write', '云主机');
      await linodeFetch(a.token, `/linode/instances/${id}`, { method: 'DELETE' });
      return send(res, 200, { ok: true });
    }
    if (parts.length === 5 && m === 'POST' && ['boot', 'shutdown', 'reboot'].includes(parts[4])) {
      requireScope(a, 'linodes', 'read_write', '云主机');
      await linodeFetch(a.token, `/linode/instances/${id}/${parts[4]}`, { method: 'POST', body: {} });
      return send(res, 200, { ok: true });
    }
  }

  // ----- nodebalancers -----
  if (parts[0] === 'accounts' && parts[2] === 'nodebalancers' && parts[3]) {
    const a = findAccount(parts[1]);
    const base = `/nodebalancers/${encodeURIComponent(parts[3])}`;
    const rest = parts.slice(4);
    if (!rest.length && m === 'GET') {
      const [nb, configs, stats] = await Promise.all([
        linodeFetch(a.token, base),
        fetchAll(a.token, `${base}/configs`),
        linodeFetch(a.token, `${base}/stats`).catch(() => null),
      ]);
      const withNodes = await Promise.all(configs.map(async c => ({
        ...c, nodes: await fetchAll(a.token, `${base}/configs/${c.id}/nodes`).catch(() => []),
      })));
      return send(res, 200, { ...nb, accountId: a.id, accountName: a.name, configs: withNodes, stats: stats?.data || null });
    }
    if (m !== 'GET') requireScope(a, 'nodebalancers', 'read_write', '负载均衡');
    if (rest.length === 1 && rest[0] === 'certificate' && m === 'POST') {
      const body = await readBody(req);
      return send(res, 200, await lbs.applyCertificate(a.id, parts[3], String(body.certificateId || '')));
    }
    if (!rest.length && m === 'PUT') {
      const { label, client_conn_throttle } = await readBody(req);
      const body = {};
      if (label !== undefined) body.label = label;
      if (client_conn_throttle !== undefined) body.client_conn_throttle = Number(client_conn_throttle);
      return send(res, 200, await linodeFetch(a.token, base, { method: 'PUT', body }));
    }
    if (!rest.length && m === 'DELETE') {
      await linodeFetch(a.token, base, { method: 'DELETE' });
      lbs.removeRecord(a.id, parts[3]);
      return send(res, 200, { ok: true });
    }
    if (rest[0] === 'configs' && rest[1] && rest[2] === 'nodes') {
      const nodesPath = `${base}/configs/${encodeURIComponent(rest[1])}/nodes`;
      if (rest.length === 3 && m === 'POST') {
        const { address, label, weight, mode } = await readBody(req);
        const body = { address, label, weight: Number(weight) || 100 };
        if (mode) body.mode = mode;
        return send(res, 201, await linodeFetch(a.token, nodesPath, { method: 'POST', body }));
      }
      if (rest.length === 4 && m === 'DELETE') {
        await linodeFetch(a.token, `${nodesPath}/${encodeURIComponent(rest[3])}`, { method: 'DELETE' });
        return send(res, 200, { ok: true });
      }
    }
  }

  // ----- public images (global, cached) -----
  if (parts[0] === 'images' && parts[1] === 'public' && parts.length === 2 && m === 'GET') {
    const token = loadAccounts()[0]?.token || '';
    const list = await cached('publicImages', async () => (await fetchAll(token, '/images', { headers: { 'X-Filter': JSON.stringify({ is_public: true }) } }))
      .map(i => ({ id: i.id, label: i.label, vendor: i.vendor, size: i.size, deprecated: i.deprecated, eol: i.eol || null, created: i.created, capabilities: i.capabilities || [] })));
    return send(res, 200, list);
  }

  // ----- LKE Explorer BFF: resources are read through the cluster's kubeconfig on the server -----
  // Create/update a Kubernetes TLS Secret from a platform certificate.  This is
  // deliberately a narrow endpoint (not a generic Secret writer): the private key
  // is decrypted on the server, sent only to the cluster API, and never returned.
  if (parts[0] === 'kube' && parts.length === 4 && parts[3] === 'tls-secrets' && m === 'POST') {
    const accountId = parts[1], clusterId = decodeURIComponent(parts[2]);
    const body = await readBody(req, 64 * 1024);
    const ns = url.searchParams.get('namespace') || String(body.namespace || '');
    const name = String(body.name || '').trim();
    const certificateId = String(body.certificateId || '');
    const certRes = creds.resolveCertificateForDeployment(accountId, certificateId);
    if (!certRes.ok) throw new LinodeError(400, certRes.errors.join('；') || '所选证书不可用于部署');
    const out = await kubeSvc.upsertTlsSecret(accountId, clusterId, ns, name, certRes.chainPem, certRes.privateKeyPem);
    return send(res, out.created ? 201 : 200, out);
  }
  if (parts[0] === 'kube' && parts.length >= 4) {
    const accountId = parts[1], clusterId = decodeURIComponent(parts[2]), kind = parts[3];
    const rest = parts.slice(4).map(x => { try { return decodeURIComponent(x); } catch { return x; } });
    const def = KUBE_KINDS[kind];
    if (!def) return send(res, 404, { error: '不支持的 Kubernetes 资源类型' });
    if (!rest.length) {
      if (m === 'GET') return send(res, 200, await kubeSvc.list(accountId, clusterId, kind, { namespace: url.searchParams.get('namespace') || '' }));
      if (m === 'POST') {
        if (def.clusterScoped && !def.creatable) return send(res, 405, { error: '此资源为集群级对象，不支持从此入口创建' });
        return send(res, 201, await kubeSvc.create(accountId, clusterId, kind, url.searchParams.get('namespace') || '', await readBody(req, 2_000_000)));
      }
      return send(res, 405, { error: '不支持的请求方法' });
    }
    if (kind === 'pods' && rest.length === 3 && rest[2] === 'logs' && m === 'GET') {
      return send(res, 200, await kubeSvc.podLogs(accountId, clusterId, rest[0], rest[1], {
        container: url.searchParams.get('container') || '', tailLines: url.searchParams.get('tailLines') || 200,
        timestamps: url.searchParams.get('timestamps') !== 'false', previous: url.searchParams.get('previous') === 'true',
      }));
    }
    if (kind === 'deployments' && rest.length === 3 && m === 'POST') {
      const [ns, name, action] = rest;
      if (action === 'scale') return send(res, 200, await kubeSvc.scaleDeployment(accountId, clusterId, ns, name, (await readBody(req, 8 * 1024)).replicas));
      if (action === 'restart') return send(res, 200, await kubeSvc.restartDeployment(accountId, clusterId, ns, name));
      if (action === 'pause') return send(res, 200, await kubeSvc.pauseDeployment(accountId, clusterId, ns, name, (await readBody(req, 8 * 1024)).paused === true));
      return send(res, 404, { error: '未知的 Deployment 操作' });
    }
    if (def.clusterScoped) {
      if (rest.length === 1) {
        if (m === 'GET') return send(res, 200, await kubeSvc.get(accountId, clusterId, kind, '', rest[0]));
        if (m === 'PUT') return send(res, 200, await kubeSvc.replace(accountId, clusterId, kind, '', rest[0], await readBody(req, 2_000_000)));
        if (m === 'DELETE') return send(res, 200, await kubeSvc.deleteResource(accountId, clusterId, kind, '', rest[0]));
      }
    } else if (rest.length === 2) {
      if (m === 'GET') return send(res, 200, await kubeSvc.get(accountId, clusterId, kind, rest[0], rest[1]));
      if (m === 'PUT') return send(res, 200, await kubeSvc.replace(accountId, clusterId, kind, rest[0], rest[1], await readBody(req, 2_000_000)));
      if (m === 'DELETE') return send(res, 200, await kubeSvc.deleteResource(accountId, clusterId, kind, rest[0], rest[1]));
    }
    return send(res, 404, { error: 'Not found' });
  }

  // ----- Kubernetes (LKE) -----
  if (parts[0] === 'accounts' && parts[2] === 'lke' && parts[3]) {
    const a = findAccount(parts[1]);
    const base = `/lke/clusters/${encodeURIComponent(parts[3])}`;
    const rest = parts.slice(4);
    if (!rest.length && m === 'GET') {
      const [c, meta, versions, endpoints, instances, acl] = await Promise.all([
        linodeFetch(a.token, base), getMeta(), lkeVersions(a.token),
        fetchAll(a.token, `${base}/api-endpoints`).catch(() => []),
        scopeAllows(a.scopes, 'linodes') ? fetchAll(a.token, '/linode/instances').catch(() => []) : [],
        lkeSvc.getAclFor(a.id, parts[3]).then(r => r.acl).catch(() => null),
      ]);
      const e = await enrichCluster(a.token, c, meta, versions);
      const byId = Object.fromEntries(instances.map(i => [i.id, i]));
      // attach node details (label, IPs, instance status) from the Linode instances list
      e.pools = e.pools.map((p, i) => ({
        ...p, nodes: (e.rawPools[i].nodes || []).map(n => {
          const inst = byId[n.instance_id];
          return { id: n.id, instance_id: n.instance_id, status: n.status, label: inst?.label || n.id, ipv4: inst?.ipv4 || [], instanceStatus: inst?.status || null, image: inst?.image || null };
        }), k8sVersion: (() => {
          const vs = (e.rawPools[i].nodes || []).map(n => {
            const img = byId[n.instance_id]?.image;
            return img ? (String(img).match(/-kube-v?(\d+\.\d+(?:\.\d+)?)/i) || [])[1] : null;
          }).filter(Boolean);
          return vs.length ? (new Set(vs).size === 1 ? vs[0] : 'mixed') : null;
        })(),
      }));
      delete e.rawPools;
      e.control_plane = { ...(e.control_plane || {}), acl: acl || { enabled: false, addresses: { ipv4: [], ipv6: [] } } };
      return send(res, 200, { ...e, accountId: a.id, accountName: a.name, endpoints: endpoints.map(x => x.endpoint), versions });
    }
    if (rest[0] === 'kubeconfig' && m === 'GET') {
      if (!scopeAllows(a.scopes, 'lke', 'read_write')) throw new LinodeError(403, '下载 kubeconfig 需要 Token 具有 Kubernetes 读写权限');
      return send(res, 200, await linodeFetch(a.token, `${base}/kubeconfig`));
    }
    if (rest[0] === 'dashboard' && m === 'GET') return send(res, 200, await linodeFetch(a.token, `${base}/dashboard`));
    if (m !== 'GET') requireScope(a, 'lke', 'read_write', 'Kubernetes');
    if (!rest.length && m === 'PUT') return send(res, 200, await lkeSvc.updateCluster(a.id, parts[3], await readBody(req)));
    if (rest[0] === 'control_plane_acl' && rest.length === 1) {
      if (m === 'GET') return send(res, 200, await lkeSvc.getAclFor(a.id, parts[3]));
      if (m === 'PUT') return send(res, 200, await lkeSvc.updateAcl(a.id, parts[3], await readBody(req)));
    }
    if (rest[0] === 'kubeconfig' && rest[1] === 'regenerate' && rest.length === 2 && m === 'POST') {
      const out = await lkeSvc.regenerateKubeconfig(a.id, parts[3]);
      kubeSvc?.invalidateCluster(a.id, parts[3]);
      return send(res, 200, out);
    }
    if (!rest.length && m === 'DELETE') {
      await lkeSvc.deleteCluster(a.id, parts[3]);
      kubeSvc?.invalidateCluster(a.id, parts[3]);
      return send(res, 200, { ok: true });
    }
    // pools/:pid  (PUT = count / autoscaler)   pools/:pid/recycle
    if (rest[0] === 'pools' && rest.length === 1 && m === 'POST') return send(res, 201, await lkeSvc.createPool(a.id, parts[3], await readBody(req)));
    if (rest[0] === 'pools' && rest[1]) {
      const pp = `${base}/pools/${encodeURIComponent(rest[1])}`;
      if (rest.length === 2 && m === 'PUT') {
        return send(res, 200, await lkeSvc.updatePool(a.id, parts[3], rest[1], await readBody(req)));
      }
      if (rest.length === 2 && m === 'DELETE') return send(res, 200, await lkeSvc.deletePool(a.id, parts[3], rest[1]));
      if (rest[2] === 'recycle' && m === 'POST') {
        await linodeFetch(a.token, `${pp}/recycle`, { method: 'POST', body: {} });
        kubeSvc?.invalidateCluster(a.id, parts[3]);
        return send(res, 200, { ok: true });
      }
    }
    if (rest[0] === 'nodes' && rest[1] && rest[2] === 'recycle' && m === 'POST') {
      await linodeFetch(a.token, `${base}/nodes/${encodeURIComponent(rest[1])}/recycle`, { method: 'POST', body: {} });
      return send(res, 200, { ok: true });
    }
  }

  // ----- images (id looks like "private/123", sent URL-encoded as one path segment) -----
  if (parts[0] === 'accounts' && parts[2] === 'images' && parts[3]) {
    const a = findAccount(parts[1]);
    const id = decodeURIComponent(parts[3]);
    if (!/^private\/\d+$/.test(id)) return send(res, 400, { error: '只能管理私有镜像' });
    const base = `/images/${id}`;
    if (parts.length === 4 && m === 'GET') return send(res, 200, { ...(await linodeFetch(a.token, base)), accountId: a.id, accountName: a.name });
    if (m !== 'GET') requireScope(a, 'images', 'read_write', '镜像');
    if (parts.length === 4 && m === 'PUT') {
      const { label, description, tags } = await readBody(req);
      const body = {};
      if (label !== undefined) body.label = String(label).trim();
      if (description !== undefined) body.description = String(description);
      if (Array.isArray(tags)) body.tags = tags.map(String).filter(Boolean);
      return send(res, 200, await linodeFetch(a.token, base, { method: 'PUT', body }));
    }
    if (parts.length === 4 && m === 'DELETE') {
      await linodeFetch(a.token, base, { method: 'DELETE' });
      return send(res, 200, { ok: true });
    }
    // regions: the full list of regions the image should exist in (add = replicate, omit = remove)
    if (parts[4] === 'regions' && m === 'POST') {
      const { regions } = await readBody(req);
      if (!Array.isArray(regions) || !regions.length) return send(res, 400, { error: '至少需要保留一个地域' });
      return send(res, 200, await linodeFetch(a.token, `${base}/regions`, { method: 'POST', body: { regions } }));
    }
  }

  // ----- VPC detail (subnets + per-interface IPs) -----
  if (parts[0] === 'accounts' && parts[2] === 'vpcs' && parts[3] && parts.length === 4 && m === 'GET') {
    const a = findAccount(parts[1]);
    const base = `/vpcs/${encodeURIComponent(parts[3])}`;
    let ipsError = null;
    const [vpc, ips] = await Promise.all([
      linodeFetch(a.token, base),
      fetchAll(a.token, `${base}/ips`).catch(e => { ipsError = e.message; return []; }),
    ]);
    return send(res, 200, { ...vpc, ips, ipsError, accountId: a.id, accountName: a.name });
  }

  // ----- volumes -----
  if (parts[0] === 'accounts' && parts[2] === 'volumes' && parts[3]) {
    const a = findAccount(parts[1]);
    const base = `/volumes/${encodeURIComponent(parts[3])}`;
    if (parts.length === 4 && m === 'GET') {
      const v = await linodeFetch(a.token, base);
      return send(res, 200, { ...v, accountId: a.id, accountName: a.name });
    }
    if (m !== 'GET') requireScope(a, 'volumes', 'read_write', '块存储');
    if (parts.length === 4 && m === 'DELETE') {
      const v = await linodeFetch(a.token, base);
      if (v.linode_id) return send(res, 400, { error: '该卷仍挂载在主机上，请先卸载' });
      await linodeFetch(a.token, base, { method: 'DELETE' });
      return send(res, 200, { ok: true });
    }
    if (parts.length === 5 && m === 'POST') {
      const body = await readBody(req);
      if (parts[4] === 'attach') {
        if (!body.linode_id) return send(res, 400, { error: '请选择要挂载的主机' });
        return send(res, 200, await linodeFetch(a.token, `${base}/attach`, { method: 'POST', body: { linode_id: Number(body.linode_id) } }));
      }
      if (parts[4] === 'detach') {
        await linodeFetch(a.token, `${base}/detach`, { method: 'POST', body: {} });
        return send(res, 200, { ok: true });
      }
      if (parts[4] === 'resize') {
        const v = await linodeFetch(a.token, base);
        const err = validateResize(v.size, body.size);
        if (err) return send(res, 400, { error: err });
        await linodeFetch(a.token, `${base}/resize`, { method: 'POST', body: { size: Number(body.size) } });
        return send(res, 200, { ok: true });
      }
    }
  }
  send(res, 404, { error: 'Not found' });
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (!url.pathname.startsWith('/api/')) return serveStatic(req, res);
  try {
    // The manual "刷新" button appends refresh=1. The cache uses an AsyncLocalStorage
    // flag so a forced refresh bypasses fresh/stale GET cache for this request only
    // (rate-limited by FORCE_MIN_INTERVAL and still single-flight).
    const force = url.searchParams.get('refresh') === '1';
    await runWithCacheContext({ force }, () => handleApi(req, res, url));
  }
  catch (e) {
    send(res, e instanceof LinodeError ? e.status : 500, { error: e.message || String(e) });
  }
}).listen(PORT, HOST, () => {
  console.log(`Linode Panel: http://${HOST}:${PORT}`);
  if (CONFIG.security.require2fa) console.log('安全：已开启强制两步验证（2FA），所有登录需输入登录令牌或恢复码');
  else console.log('安全：两步验证（2FA）已关闭（默认）。如需开启，请在 server/config.json 中设置 security.require2fa=true 后重启');
  if (auth.fromEnv) console.log('登录：使用环境变量 PANEL_USER / PANEL_PASSWORD 中的账号');
  else if (!auth.configured()) console.log(`登录：尚未设置管理员账号。请打开页面完成初始化；从其他机器访问时需要输入初始化码 ${auth.setupCode}`);
  scopesReady = Promise.race([refreshAllScopes(), new Promise(r => setTimeout(r, 8000))]);
  boot.resume().catch(e => console.error('boot resume failed:', e));
});

process.once('exit', () => { try { getApiCache().flush(); } catch {} });

// Re-read every token's scopes from /profile at start-up. This also repairs records that an older
// version overwrote with "no permissions" after an endpoint answered "X-OAuth-Scopes: unknown".
async function refreshAllScopes() {
  const map = {};
  await mapLimit(loadAccounts(), 4, async a => {
    try { const v = await verifyToken(a.token); if (v.scopes) map[a.id] = v.scopes; } catch {}
  });
  rememberScopes(map);
}
