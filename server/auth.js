// Panel login: one administrator account, scrypt password hash, HMAC-signed session cookie.
// Sessions are stateless (they survive server restarts); changing the password invalidates all of them.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const COOKIE = 'lp_session';
const SHORT_TTL = 12 * 3600_000;      // without "remember me"
const LONG_TTL = 30 * 86400_000;      // with "remember me"
const MAX_FAILS = 5, LOCK_MS = 5 * 60_000;

// ---------- password hashing ----------
export function hashPassword(pw, salt = crypto.randomBytes(16)) {
  const hash = crypto.scryptSync(String(pw), salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$${salt.toString('base64')}$${hash.toString('base64')}`;
}
export function verifyPassword(pw, stored) {
  const [alg, n, salt, hash] = String(stored || '').split('$');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  const want = Buffer.from(hash, 'base64');
  const got = crypto.scryptSync(String(pw), Buffer.from(salt, 'base64'), want.length, { N: Number(n) || 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(want, got);
}
// Basic rules shown on the setup / change-password forms
export function passwordProblem(pw, username = '') {
  const s = String(pw || '');
  if (s.length < 8) return '密码至少 8 位';
  if (s.length > 128) return '密码不能超过 128 位';
  if (!/[a-zA-Z]/.test(s) || !/\d/.test(s)) return '密码需要同时包含字母和数字';
  if (username && s.toLowerCase().includes(String(username).toLowerCase())) return '密码不能包含用户名';
  return null;
}
export const usernameProblem = u => (/^[a-zA-Z0-9_.@-]{3,32}$/.test(String(u || '')) ? null : '用户名为 3–32 位字母、数字或 _ . @ -');

// ---------- signed session tokens ----------
const b64u = b => Buffer.from(b).toString('base64url');
export function signSession(secret, { user, ver, ttl, now = Date.now() }) {
  const body = b64u(JSON.stringify({ u: user, v: ver, e: now + ttl }));
  const sig = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}
export function readSession(secret, token, { ver, now = Date.now() } = {}) {
  const [body, sig] = String(token || '').split('.');
  if (!body || !sig) return null;
  const want = crypto.createHmac('sha256', secret).update(body).digest();
  const got = Buffer.from(sig, 'base64url');
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
  let p; try { p = JSON.parse(Buffer.from(body, 'base64url').toString()); } catch { return null; }
  if (!p || p.e < now || p.v !== ver) return null;
  return { user: p.u, exp: p.e };
}
export function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

// ---------- login throttling (per client address) ----------
export function createThrottle({ max = MAX_FAILS, lockMs = LOCK_MS } = {}) {
  const m = new Map();
  return {
    // ms until unlocked, 0 if allowed
    lockedFor(key, now = Date.now()) { const r = m.get(key); return r && r.until > now ? r.until - now : 0; },
    fail(key, now = Date.now()) {
      const r = m.get(key) || { n: 0, until: 0 };
      if (r.until && r.until <= now) { r.n = 0; r.until = 0; }
      r.n++;
      if (r.n >= max) r.until = now + lockMs;
      m.set(key, r);
      return { left: Math.max(0, max - r.n), lockedFor: r.until > now ? r.until - now : 0 };
    },
    ok(key) { m.delete(key); },
  };
}

// ---------- the auth store ----------
// PANEL_USER / PANEL_PASSWORD (env) take precedence over the stored account and disable in-panel password changes.
export function createAuth(file) {
  let cache = null;
  const load = () => {
    if (cache) return cache;
    try { cache = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { cache = {}; }
    if (!cache.secret) { cache.secret = crypto.randomBytes(32).toString('base64'); save(cache); }
    return cache;
  };
  const save = d => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(d, null, 2), { mode: 0o600 }); cache = d; };
  const envUser = process.env.PANEL_USER, envPass = process.env.PANEL_PASSWORD;
  const fromEnv = !!(envUser && envPass);
  // one-time code required to initialise the admin account from a non-local address
  const setupCode = crypto.randomBytes(4).toString('hex').toUpperCase();

  return {
    fromEnv, setupCode,
    configured: () => fromEnv || !!load().user,
    username: () => (fromEnv ? envUser : load().user || null),
    ver: () => (fromEnv ? 0 : load().ver || 0),
    secret: () => load().secret,
    check(username, password) {
      if (fromEnv) {
        const a = Buffer.from(String(username)), b = Buffer.from(envUser);
        const p = Buffer.from(String(password)), q = Buffer.from(envPass);
        return a.length === b.length && crypto.timingSafeEqual(a, b) && p.length === q.length && crypto.timingSafeEqual(p, q);
      }
      const d = load();
      if (!d.user || String(username) !== d.user) { verifyPassword(password, d.hash || hashPassword('x')); return false; } // keep timing similar
      return verifyPassword(password, d.hash);
    },
    setup(username, password) {
      const d = load();
      save({ ...d, user: String(username), hash: hashPassword(password), ver: (d.ver || 0) + 1, updated: new Date().toISOString() });
    },
    setPassword(password) {
      const d = load();
      save({ ...d, hash: hashPassword(password), ver: (d.ver || 0) + 1, updated: new Date().toISOString() });
    },
    issue(remember) {
      const ttl = remember ? LONG_TTL : SHORT_TTL;
      return { token: signSession(this.secret(), { user: this.username(), ver: this.ver(), ttl }), ttl, remember: !!remember };
    },
    session(req) {
      const tok = parseCookies(req.headers.cookie)[COOKIE];
      const s = readSession(this.secret(), tok, { ver: this.ver() });
      return s && s.user === this.username() ? s : null;
    },
  };
}

export function sessionCookie(token, { ttl, remember, secure }) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict${remember ? `; Max-Age=${Math.floor(ttl / 1000)}` : ''}${secure ? '; Secure' : ''}`;
}
export const clearCookie = secure => `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure ? '; Secure' : ''}`;
