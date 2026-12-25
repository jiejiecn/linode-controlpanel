// Panel login: one administrator account, scrypt password hash, HMAC-signed session cookie.
// Sessions are stateless (they survive server restarts); changing the password invalidates all of them.
// Optional second factor: TOTP login token + one-time recovery codes, stored encrypted/hashed in auth.json.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { randomTotpSecret, verifyTotp, generateRecoveryCodes, normalizeRecoveryCode } from './totp.js';

export const COOKIE = 'lp_session';
export const PENDING_COOKIE = 'lp_2fa';
const SHORT_TTL = 12 * 3600_000;      // without "remember me"
const LONG_TTL = 30 * 86400_000;      // with "remember me"
const PENDING_TTL = 5 * 60_000;       // password verified, waiting for a TOTP / recovery code
const ENROLL_TTL = 10 * 60_000;       // pending challenge + QR validity while binding the first token
const MAX_FAILS = 3, LOCK_MS = 10 * 60_000;
const MAX_2FA_FAILS = 5, LOCK_2FA_MS = 5 * 60_000;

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

// ---------- short-lived pending challenges (after password, before 2FA) ----------
// Signed with the same server secret but stored in a separate cookie and never accepted as a session.
export function signChallenge(secret, { user, ver, purpose, remember = false, ttl, now = Date.now(), jti = crypto.randomBytes(12).toString('base64url') }) {
  const body = b64u(JSON.stringify({ u: user, v: ver, p: purpose, r: !!remember, j: jti, e: now + ttl }));
  const sig = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return { token: `${body}.${sig}`, ttl, purpose, jti, exp: now + ttl, remember: !!remember };
}
export function readChallenge(secret, token, { ver, now = Date.now() } = {}) {
  const [body, sig] = String(token || '').split('.');
  if (!body || !sig) return null;
  const want = crypto.createHmac('sha256', secret).update(body).digest();
  const got = Buffer.from(sig, 'base64url');
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
  let p; try { p = JSON.parse(Buffer.from(body, 'base64url').toString()); } catch { return null; }
  if (!p || p.e < now || p.v !== ver || !['totp', 'enroll'].includes(p.p) || !p.j) return null;
  return { user: p.u, purpose: p.p, remember: !!p.r, jti: p.j, exp: p.e };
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

// ---------- TOTP secret protection ----------
function deriveKey(secret, label) {
  return Buffer.from(crypto.hkdfSync('sha256', Buffer.from(String(secret), 'base64'), Buffer.alloc(0), Buffer.from(`linode-panel:${label}`), 32));
}
function sealText(text, secret, label) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(secret, label), iv);
  const data = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
  return { v: 1, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
}
function openText(box, secret, label) {
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', deriveKey(secret, label), Buffer.from(box.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(box.tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(box.data, 'base64')), decipher.final()]).toString('utf8');
  } catch { return null; }
}
function recoveryHash(code, secret) {
  return crypto.createHmac('sha256', deriveKey(secret, 'recovery-codes')).update(normalizeRecoveryCode(code)).digest('hex');
}

// ---------- the auth store ----------
// PANEL_USER / PANEL_PASSWORD (env) take precedence over the stored account and disable in-panel password changes.
export function createAuth(file) {
  let cache = null;
  const usedChallenges = new Map();
  const load = () => {
    if (cache) return cache;
    try { cache = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { cache = {}; }
    if (!cache.secret) { cache.secret = crypto.randomBytes(32).toString('base64'); save(cache); }
    return cache;
  };
  const save = d => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(d, null, 2), { mode: 0o600 }); cache = d; };
  const envUser = process.env.PANEL_USER, envPass = process.env.PANEL_PASSWORD;
  const fromEnv = !!(envUser && envPass);
  // Different signing key from regular sessions: a pending-2FA token must never be accepted as a session cookie.
  const challengeSecret = () => crypto.createHmac('sha256', load().secret).update('lumen:pending-challenge').digest();
  // one-time code required to initialise the admin account from a non-local address
  const setupCode = crypto.randomBytes(4).toString('hex').toUpperCase();
  const pruneChallenges = (now = Date.now()) => {
    for (const [jti, exp] of usedChallenges) if (exp <= now) usedChallenges.delete(jti);
  };

  return {
    fromEnv, setupCode,
    configured: () => fromEnv || !!load().user,
    username: () => (fromEnv ? envUser : load().user || null),
    ver: () => load().ver || 0,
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

    // ----- pending 2FA challenges -----
    issueChallenge(purpose, remember = false, now = Date.now()) {
      const ttl = purpose === 'enroll' ? ENROLL_TTL : PENDING_TTL;
      return signChallenge(challengeSecret(), { user: this.username(), ver: this.ver(), purpose, remember, ttl, now });
    },
    challenge(req, allowedPurposes = ['totp', 'enroll']) {
      pruneChallenges();
      const tok = parseCookies(req.headers?.cookie)[PENDING_COOKIE];
      if (!tok) return null;
      const ch = readChallenge(challengeSecret(), tok, { ver: this.ver() });
      if (!ch || ch.user !== this.username() || usedChallenges.has(ch.jti) || !allowedPurposes.includes(ch.purpose)) return null;
      return ch;
    },
    markChallengeUsed(ch) {
      if (ch?.jti) usedChallenges.set(ch.jti, ch.exp);
    },

    // ----- 2FA state -----
    totpStatus() {
      const d = load();
      return {
        enrolled: !!d.totp?.secret,
        enrolledAt: d.totp?.enrolledAt || null,
        recoveryRemaining: Array.isArray(d.recovery?.hashes) ? d.recovery.hashes.length : 0,
      };
    },
    // When `require2fa` flips from off -> on at startup, revoke existing sessions so they must re-authenticate with 2FA.
    syncTwoFactorPolicy(required) {
      const d = load();
      if (required === true) {
        if (d.twoFactorPolicy !== true) { d.ver = (d.ver || 0) + 1; d.twoFactorPolicy = true; save(d); }
      } else if (d.twoFactorPolicy === true) {
        d.twoFactorPolicy = false;
        save(d);
      }
      return required === true;
    },

    // ----- enrollment (first login with 2FA required) -----
    startTotpEnrollment(now = Date.now()) {
      const d = load();
      if (d.totp?.secret) return { ok: false, reason: 'already-enrolled' };
      const secret = randomTotpSecret();
      d.totpPending = sealText(JSON.stringify({ secret, createdAt: now }), d.secret, 'totp-pending');
      save(d);
      return { ok: true, secret, createdAt: now, expiresAt: now + ENROLL_TTL };
    },
    verifyTotpEnrollment(token, now = Date.now()) {
      const d = load();
      if (!d.totpPending) return { ok: false, reason: 'no-pending' };
      const text = openText(d.totpPending, d.secret, 'totp-pending');
      if (!text) { delete d.totpPending; save(d); return { ok: false, reason: 'pending-corrupt' }; }
      let pending; try { pending = JSON.parse(text); } catch { delete d.totpPending; save(d); return { ok: false, reason: 'pending-corrupt' }; }
      if (!(now - pending.createdAt <= ENROLL_TTL)) { delete d.totpPending; save(d); return { ok: false, reason: 'expired' }; }
      const v = verifyTotp(pending.secret, token, { now, lastUsedStep: 0 });
      if (!v.ok) return { ok: false, reason: v.reason === 'format' ? 'format' : 'code' };
      const codes = generateRecoveryCodes(10);
      const hashes = codes.map(c => recoveryHash(c, d.secret));
      d.totp = { secret: sealText(pending.secret, d.secret, 'totp-active'), enrolledAt: new Date(now).toISOString(), lastUsedStep: v.step };
      d.recovery = { hashes, createdAt: new Date(now).toISOString() };
      delete d.totpPending;
      save(d);
      return { ok: true, recoveryCodes: codes };
    },
    verifyTotpLogin(token, now = Date.now()) {
      const d = load();
      if (!d.totp?.secret) return { ok: false, reason: 'not-enrolled' };
      const secret = openText(d.totp.secret, d.secret, 'totp-active');
      if (!secret) return { ok: false, reason: 'secret-corrupt' };
      const v = verifyTotp(secret, token, { now, lastUsedStep: Number(d.totp.lastUsedStep) || 0 });
      if (!v.ok) return { ok: false, reason: v.reason };
      d.totp.lastUsedStep = v.step;
      d.totp.lastUsedAt = new Date(now).toISOString();
      save(d);
      return { ok: true };
    },
    verifyRecoveryCode(code, now = Date.now()) {
      const d = load();
      if (!d.totp?.secret) return { ok: false, reason: 'not-enrolled' };
      if (normalizeRecoveryCode(code).length !== 8) return { ok: false, reason: 'format' };
      const hashes = Array.isArray(d.recovery?.hashes) ? d.recovery.hashes : [];
      const h = recoveryHash(code, d.secret);
      const hb = Buffer.from(h, 'hex');
      let idx = -1;
      for (let i = 0; i < hashes.length; i++) {
        const hb2 = Buffer.from(hashes[i], 'hex');
        if (hb2.length === hb.length && crypto.timingSafeEqual(hb2, hb)) { idx = i; break; }
      }
      if (idx < 0) return { ok: false, reason: 'code' };
      hashes.splice(idx, 1);
      d.recovery = { ...d.recovery, hashes, lastUsedAt: new Date(now).toISOString() };
      save(d);
      return { ok: true, remaining: hashes.length };
    },
  };
}

export function sessionCookie(token, { ttl, remember, secure }) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict${remember ? `; Max-Age=${Math.floor(ttl / 1000)}` : ''}${secure ? '; Secure' : ''}`;
}
export function pendingCookie(token, { ttl, secure }) {
  return `${PENDING_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(ttl / 1000)}${secure ? '; Secure' : ''}`;
}
export const clearCookie = secure => `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure ? '; Secure' : ''}`;
export const clearPendingCookie = secure => `${PENDING_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure ? '; Secure' : ''}`;
export { MAX_2FA_FAILS, LOCK_2FA_MS };
