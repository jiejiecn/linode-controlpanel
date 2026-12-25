// Central GET cache for Linode API v4.
//
// Design goals:
//  - one shared cache at the linodeFetch layer (all routes benefit)
//  - per-endpoint TTLs, single-flight, stale-while-revalidate, stale-if-error
//  - 429 cooldown per token, never overwrite a good value with an error
//  - writes invalidate the whole account's non-persistent GET cache (epoch bump)
//  - long-lived reference / immutable data survives restarts on disk
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const requestContext = new AsyncLocalStorage();
export function runWithCacheContext(ctx, fn) { return requestContext.run(ctx, fn); }
const forceRequested = () => requestContext.getStore()?.force === true;

// If the user hits the manual refresh button repeatedly, do not bypass the cache again
// within this window. Single-flight still protects against concurrent refreshes.
const FORCE_MIN_INTERVAL_ENV = Number(process.env.CACHE_FORCE_MIN_INTERVAL_MS ?? 5000);
const FORCE_MIN_INTERVAL = Number.isFinite(FORCE_MIN_INTERVAL_ENV) && FORCE_MIN_INTERVAL_ENV >= 0 ? FORCE_MIN_INTERVAL_ENV : 5000;
const DEFAULT_NEGATIVE_TTL = 10 * MINUTE;
const GROUP_CAPS = { reference: 500, invoices: 5000, monthly: 30000 };

export function headerValue(headers, name) {
  if (!headers) return undefined;
  if (typeof headers.get === 'function') return headers.get(name) ?? undefined;
  const low = String(name).toLowerCase();
  for (const key of Object.keys(headers)) if (key.toLowerCase() === low) return headers[key];
  return undefined;
}

export function tokenPrincipal(token = '') {
  return crypto.createHash('sha256').update(String(token)).digest('hex').slice(0, 16);
}

function canonicalQuery(query) {
  if (!query) return '';
  const pairs = [...new URLSearchParams(query)];
  pairs.sort(([a, av], [b, bv]) => (a === b ? (av < bv ? -1 : av > bv ? 1 : 0) : (a < b ? -1 : 1)));
  return pairs.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
}

function splitPath(raw) {
  const s = String(raw || '');
  const i = s.indexOf('?');
  if (i < 0) return { pathname: s, query: '' };
  return { pathname: s.slice(0, i), query: canonicalQuery(s.slice(i + 1)) };
}

function canonicalFilter(raw) {
  try {
    const walk = v => {
      if (Array.isArray(v)) return v.map(walk);
      if (v && typeof v === 'object') {
        const out = {};
        for (const k of Object.keys(v).sort()) out[k] = walk(v[k]);
        // Events filters contain a rolling "created >= now - N days" timestamp. Using the
        // literal timestamp would make every request a different cache key. Represent it
        // as the relative day bucket instead, which is what callers actually ask for.
        if (out.created && typeof out.created === 'object' && typeof out.created['+gte'] === 'string') {
          const s = out.created['+gte'];
          const ts = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`);
          if (!Number.isNaN(ts)) out.created['+gte'] = `@days:${Math.max(0, Math.round((Date.now() - ts) / DAY))}`;
        }
        return out;
      }
      return v;
    };
    return JSON.stringify(walk(JSON.parse(raw)));
  } catch { return String(raw); }
}

function canonicalHeaders(headers) {
  if (!headers) return '';
  const parts = [];
  for (const key of Object.keys(headers)) {
    const low = key.toLowerCase();
    if (low === 'authorization' || low === 'content-type') continue;
    let value = String(headers[key] ?? '');
    if (low === 'x-filter') value = canonicalFilter(value);
    parts.push([low, value]);
  }
  parts.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return parts.map(([k, v]) => `${k}:${v}`).join('\n');
}

function canonicalPath(raw) {
  const { pathname, query } = splitPath(raw);
  return query ? `${pathname}?${query}` : pathname;
}

// ---------- policies ----------
const pol = (freshMs, staleMs = DAY, extra = {}) => ({ freshMs, staleMs, ...extra });
const ref = freshMs => ({ freshMs, staleMs: 7 * DAY, global: true, persist: 'reference', epoch: false });
const immutable = persist => ({ freshMs: Infinity, staleMs: Infinity, persist, epoch: false });

/**
 * Return the cache policy for a Linode API GET path. `path` may contain a query string.
 * `headers` are the extra request headers (not Authorization); X-Filter decides whether
 * /images is the global public list or the per-account private list.
 */
export function policyFor(pathArg, headers = {}) {
  const { pathname } = splitPath(pathArg);

  // No cache for token verification / anything not listed here that is sensitive.
  if (pathname === '/profile') return null;

  if (pathname === '/regions' || pathname === '/linode/types') return ref(DAY);
  if (pathname === '/lke/versions' || pathname === '/lke/types') return ref(6 * HOUR);
  if (pathname === '/network-transfer/prices') return ref(DAY);
  if (pathname === '/images') {
    const filter = String(headerValue(headers, 'X-Filter') ?? '');
    if (/["']?is_public["']?\s*:\s*true/.test(filter)) return ref(6 * HOUR);
    return pol(5 * MINUTE, DAY);
  }

  if (pathname === '/account') return pol(5 * MINUTE, DAY);
  if (pathname === '/account/transfer') return pol(5 * MINUTE, DAY);
  if (pathname === '/account/invoices') return pol(30 * MINUTE, 7 * DAY);
  if (/^\/account\/invoices\/[^/]+(?:\/items)?$/.test(pathname)) return immutable('invoices');
  if (/^\/account\/events$/.test(pathname)) return pol(MINUTE, DAY);
  if (/^\/account\/maintenance$/.test(pathname)) return pol(30 * MINUTE, DAY);
  if (/^\/support\/tickets$/.test(pathname)) return pol(5 * MINUTE, DAY);
  if (/^\/support\/tickets\/[^/]+(?:\/replies)?$/.test(pathname)) return pol(MINUTE, DAY);
  if (/^\/object-storage\/(?:transfer|buckets)$/.test(pathname)) {
    return pol(5 * MINUTE, DAY, { negativeStatuses: [404], negativeFreshMs: 10 * MINUTE });
  }
  if (pathname === '/profile/sshkeys') return pol(5 * MINUTE, DAY);

  // Compute
  if (pathname === '/linode/instances') return pol(5 * MINUTE, DAY);
  if (/^\/linode\/instances\/[^/]+\/transfer\/\d{4}\/\d{1,2}$/.test(pathname)) return immutable('monthly');
  if (/^\/linode\/instances\/[^/]+\/transfer$/.test(pathname)) return pol(5 * MINUTE, DAY);
  if (/^\/linode\/instances\/[^/]+\/stats$/.test(pathname)) return pol(5 * MINUTE, DAY);
  if (/^\/linode\/instances\/[^/]+\/(?:ips|volumes|backups)$/.test(pathname)) return pol(MINUTE, DAY);
  if (/^\/linode\/instances\/[^/]+$/.test(pathname)) return pol(15_000, DAY);

  // NodeBalancers
  if (pathname === '/nodebalancers') return pol(5 * MINUTE, DAY);
  if (/^\/nodebalancers\/[^/]+\/stats$/.test(pathname)) return pol(5 * MINUTE, DAY);
  if (/^\/nodebalancers\/[^/]+\/configs\/[^/]+\/nodes$/.test(pathname)) return pol(2 * MINUTE, DAY);
  if (/^\/nodebalancers\/[^/]+\/configs$/.test(pathname)) return pol(5 * MINUTE, DAY);
  if (/^\/nodebalancers\/[^/]+$/.test(pathname)) return pol(30_000, DAY);

  // Volumes
  if (pathname === '/volumes') return pol(5 * MINUTE, DAY);
  if (/^\/volumes\/[^/]+$/.test(pathname)) return pol(2 * MINUTE, DAY);

  // LKE
  if (pathname === '/lke/clusters') return pol(5 * MINUTE, DAY);
  if (/^\/lke\/clusters\/[^/]+\/pools$/.test(pathname)) return pol(5 * MINUTE, DAY);
  if (/^\/lke\/clusters\/[^/]+\/api-endpoints$/.test(pathname)) return pol(10 * MINUTE, DAY);
  if (/^\/lke\/clusters\/[^/]+\/control_plane_acl$/.test(pathname)) {
    return pol(5 * MINUTE, DAY, { negativeStatuses: [404, 400], negativeFreshMs: 10 * MINUTE });
  }
  if (/^\/lke\/clusters\/[^/]+\/kubeconfig$/.test(pathname)) return pol(5 * MINUTE, DAY);
  if (/^\/lke\/clusters\/[^/]+\/dashboard$/.test(pathname)) return pol(MINUTE, DAY);
  if (/^\/lke\/clusters\/[^/]+$/.test(pathname)) return pol(30_000, DAY);

  // Images / VPC / firewalls / placement groups
  if (/^\/images\/[^/]+$/.test(pathname)) return pol(5 * MINUTE, DAY);
  if (pathname === '/vpcs') return pol(5 * MINUTE, DAY);
  if (/^\/vpcs\/[^/]+(?:\/(?:ips|subnets))?$/.test(pathname)) return pol(5 * MINUTE, DAY);
  if (pathname === '/networking/firewalls') return pol(5 * MINUTE, DAY);
  if (/^\/networking\/firewalls\/[^/]+\/devices$/.test(pathname)) return pol(2 * MINUTE, DAY);
  if (/^\/networking\/firewalls\/[^/]+$/.test(pathname)) return pol(5 * MINUTE, DAY);
  if (pathname === '/placement/groups') return pol(5 * MINUTE, DAY);
  if (/^\/placement\/groups\/[^/]+$/.test(pathname)) return pol(5 * MINUTE, DAY);

  // Unknown GETs: a small safety cache so newly added read endpoints do not hammer the API.
  return pol(30_000, DAY);
}

function parseRetryAfterMs(headers, now) {
  const h = headers || {};
  const retry = h['retry-after'];
  if (retry != null) {
    const seconds = Number(retry);
    if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
    const date = Date.parse(retry);
    if (!Number.isNaN(date)) return Math.max(0, date - now);
  }
  const reset = Number(h['x-ratelimit-reset']);
  if (Number.isFinite(reset) && reset > 0) {
    const ms = reset > 1e12 ? reset - now : reset * 1000 - now;
    if (ms > 0) return ms;
  }
  return 10_000;
}

function cachedError(entry) {
  const e = new Error(entry.message || `HTTP ${entry.status}`);
  e.status = entry.status;
  e.cached = true;
  e.headers = entry.headers || {};
  return e;
}

export function createApiCache({ dir = null, now = () => Date.now(), logger = console, maxMemoryEntries = 5000 } = {}) {
  const entries = new Map();
  const inflight = new Map();
  const epochs = new Map();
  const cooldown = new Map(); // principal -> { until, limit? }
  const groups = new Map(); // group -> Set(key)
  const dirty = new Set();
  let saveTimer = null;
  const stats = {
    hits: 0, staleHits: 0, misses: 0, upstreamCalls: 0, coalesced: 0,
    negativeHits: 0, staleOnError: 0, rateLimited: 0, forceRequests: 0,
  };

  if (dir) {
    for (const group of Object.keys(GROUP_CAPS)) {
      try {
        const raw = fs.readFileSync(path.join(dir, `${group}.json`), 'utf8');
        const doc = JSON.parse(raw);
        const saved = doc && typeof doc === 'object' ? (doc.entries || {}) : {};
        const set = groups.get(group) || new Set();
        for (const [key, entry] of Object.entries(saved)) {
          if (!entry || typeof entry !== 'object') continue;
          entry.persistGroup = group;
          entries.set(key, entry);
          set.add(key);
        }
        groups.set(group, set);
      } catch (e) {
        if (e.code !== 'ENOENT') logger.warn?.(`cache: cannot load ${group}.json: ${e.message}`);
      }
    }
  }

  function addGroupEntry(key, entry) {
    if (!entry.persistGroup) return;
    const set = groups.get(entry.persistGroup) || new Set();
    set.add(key);
    groups.set(entry.persistGroup, set);
  }

  function evictGroupIfNeeded(group) {
    const set = groups.get(group);
    if (!set) return;
    const cap = GROUP_CAPS[group] || 1000;
    while (set.size > cap) {
      const key = set.values().next().value;
      set.delete(key);
      entries.delete(key);
      dirty.add(group);
    }
  }

  function markGroupDirty(group) {
    if (!dir || !group) return;
    dirty.add(group);
    if (saveTimer) return;
    saveTimer = setTimeout(() => { saveTimer = null; flush(); }, 300);
    saveTimer.unref?.();
  }

  function saveGroup(group) {
    if (!dir) return;
    const set = groups.get(group) || new Set();
    const map = {};
    for (const key of set) {
      const entry = entries.get(key);
      if (entry) map[key] = entry;
    }
    try {
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `${group}.json`);
      const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, savedAt: now(), entries: map }));
      fs.renameSync(tmp, file);
    } catch (e) {
      logger.warn?.(`cache: cannot save ${group}.json: ${e.message}`);
    }
  }

  function flush() {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    if (!dir || !dirty.size) return;
    const groupsToSave = [...dirty];
    dirty.clear();
    for (const group of groupsToSave) saveGroup(group);
  }

  function putEntry(key, entry, policy) {
    const existed = entries.has(key);
    if (entry.persistGroup) addGroupEntry(key, entry);
    entries.set(key, entry);
    if (entry.persistGroup) {
      evictGroupIfNeeded(entry.persistGroup);
      if (!existed || !groups.get(entry.persistGroup)?.has(key)) markGroupDirty(entry.persistGroup);
      else markGroupDirty(entry.persistGroup);
    } else if (entries.size > maxMemoryEntries) {
      // Evict the oldest non-persistent entries first. Persistent groups have their own caps.
      for (const [k, e] of entries) {
        if (entries.size <= maxMemoryEntries) break;
        if (e.persistGroup) continue;
        entries.delete(k);
      }
    }
  }

  function principalOf(token) { return tokenPrincipal(token); }
  function epochOf(principal) { return epochs.get(principal) || 0; }

  function buildKey(principal, policy, path, headers) {
    const p = canonicalPath(path);
    const h = canonicalHeaders(headers);
    if (policy.global) return `g|${p}|${h}`;
    const scope = policy.epoch === false ? 'fixed' : `e${epochOf(principal)}`;
    return `a:${principal}:${scope}|${p}|${h}`;
  }

  function inCooldown(principal, t) {
    if (!principal) return 0;
    const until = cooldown.get(principal) || 0;
    return until > t ? until - t : 0;
  }

  function rateLimitError(waitMs) {
    const secs = Math.max(1, Math.ceil(waitMs / 1000));
    const e = new Error(`请求过于频繁，已暂停请求 Linode（约 ${secs} 秒后恢复）`);
    e.status = 429;
    e.retryAfterMs = waitMs;
    e.cached = true;
    return e;
  }

  function noteRateHeaders(principal, headers) {
    if (!principal || !headers) return;
    const remaining = headers['x-ratelimit-remaining'];
    if (remaining != null && Number(remaining) <= 0) {
      const reset = Number(headers['x-ratelimit-reset']);
      const t = now();
      const resetMs = Number.isFinite(reset) && reset > 0 ? (reset > 1e12 ? reset : reset * 1000) : t + 10_000;
      if (resetMs > t) cooldown.set(principal, Math.max(cooldown.get(principal) || 0, resetMs));
    }
  }

  function noteError(e, principal) {
    if (!principal || !e) return;
    if (e.status === 429) {
      const wait = parseRetryAfterMs(e.headers || {}, now());
      cooldown.set(principal, Math.max(cooldown.get(principal) || 0, now() + wait));
    }
  }

  function result(entry, cache) {
    return { value: entry.value, headers: entry.headers || {}, cache, fetchedAt: entry.fetchedAt };
  }

  function canUseStale(e, entry, policy, t) {
    if (!entry || entry.negative) return false;
    const status = e && e.status;
    if (status && status !== 429 && status < 500) return false;
    return t - entry.fetchedAt < policy.staleMs;
  }

  async function runRefresh(key, policy, principal, loader, fallback, isForce) {
    if (inflight.has(key)) {
      stats.coalesced++;
      return await inflight.get(key);
    }
    const waitMs = inCooldown(principal, now());
    if (waitMs > 0) {
      stats.rateLimited++;
      if (fallback && canUseStale(null, fallback, policy, now())) return result(fallback, 'stale');
      throw rateLimitError(waitMs);
    }
    const promise = (async () => {
      try {
        stats.upstreamCalls++;
        const out = await loader();
        const value = out && Object.prototype.hasOwnProperty.call(out, 'value') ? out.value : out;
        const headers = (out && out.headers) || {};
        const entry = {
          value, headers, fetchedAt: now(), principal: principal || null,
          persistGroup: policy.persist || null,
        };
        putEntry(key, entry, policy);
        noteRateHeaders(principal, headers);
        return result(entry, isForce ? 'force-miss' : 'miss');
      } catch (e) {
        noteError(e, principal);
        if (policy.negativeStatuses?.includes(e?.status)) {
          const entry = {
            negative: true, status: e.status, message: e.message,
            headers: e.headers || {}, fetchedAt: now(), principal: principal || null,
            persistGroup: null,
          };
          putEntry(key, entry, policy);
          throw e;
        }
        if (fallback && canUseStale(e, fallback, policy, now())) {
          stats.staleOnError++;
          return result(fallback, 'stale');
        }
        throw e;
      }
    })();
    inflight.set(key, promise);
    try { return await promise; }
    finally { if (inflight.get(key) === promise) inflight.delete(key); }
  }

  function startBackgroundRefresh(key, policy, principal, loader) {
    // runRefresh returns the same in-flight promise for concurrent callers; failures are
    // swallowed here because the caller has already received the stale value.
    runRefresh(key, policy, principal, loader, null, false).catch(() => {});
  }

  async function getOrLoad(token, path, headers, loader) {
    const policy = policyFor(path, headers);
    if (!policy) {
      const out = await loader();
      return { value: out?.value ?? out, headers: out?.headers || {}, cache: 'bypass' };
    }
    const principal = policy.global ? null : principalOf(token);
    const key = buildKey(principal, policy, path, headers);
    const t = now();
    let entry = entries.get(key);
    const force = forceRequested();

    if (entry && entry.negative) {
      const freshMs = policy.negativeFreshMs || DEFAULT_NEGATIVE_TTL;
      if (t - entry.fetchedAt < freshMs && !force) {
        stats.negativeHits++;
        throw cachedError(entry);
      }
      entries.delete(key);
      entry = undefined;
    }

    if (entry && !force) {
      const age = t - entry.fetchedAt;
      if (age < policy.freshMs) {
        stats.hits++;
        return result(entry, 'hit');
      }
      if (age < policy.staleMs) {
        stats.staleHits++;
        if (inCooldown(principal, t) <= 0) startBackgroundRefresh(key, policy, principal, loader);
        return result(entry, 'stale');
      }
      entries.delete(key);
      entry = undefined;
    }

    if (entry && force) {
      if (t - entry.fetchedAt < FORCE_MIN_INTERVAL) {
        stats.hits++;
        return result(entry, 'hit');
      }
      stats.forceRequests++;
      return await runRefresh(key, policy, principal, loader, entry, true);
    }

    stats.misses++;
    return await runRefresh(key, policy, principal, loader, null, false);
  }

  function peek(token, path, headers = {}) {
    const policy = policyFor(path, headers);
    if (!policy) return undefined;
    const principal = policy.global ? null : principalOf(token);
    const key = buildKey(principal, policy, path, headers);
    const entry = entries.get(key);
    if (!entry || entry.negative) return undefined;
    return { value: entry.value, headers: entry.headers || {}, fetchedAt: entry.fetchedAt };
  }

  function invalidateToken(token) {
    const principal = principalOf(token);
    epochs.set(principal, epochOf(principal) + 1);
    for (const [key, entry] of entries) {
      if (entry.principal === principal && !entry.persistGroup) entries.delete(key);
    }
  }

  function statsSnapshot() {
    return {
      ...stats,
      entries: entries.size,
      inflight: inflight.size,
      cooldowns: cooldown.size,
      groups: Object.fromEntries([...groups].map(([k, v]) => [k, v.size])),
    };
  }

  return { getOrLoad, peek, invalidateToken, flush, stats: statsSnapshot, _keyFor: (token, path, headers = {}) => { const p = policyFor(path, headers); return p ? buildKey(p.global ? null : principalOf(token), p, path, headers) : null; } };
}

let defaultCache = null;

export function configureApiCache(opts) {
  if (defaultCache) { try { defaultCache.flush(); } catch {} }
  defaultCache = createApiCache(opts);
  return defaultCache;
}

export function getApiCache() {
  if (!defaultCache) defaultCache = createApiCache();
  return defaultCache;
}
