// RFC 6238 TOTP (SHA-1, 6 digits, 30s) + recovery-code helpers. No external dependencies.
import crypto from 'node:crypto';

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const RECOVERY_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function base32Encode(buf) {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(input) {
  const s = String(input || '').toUpperCase().replace(/[=\s-]/g, '');
  let bits = 0, value = 0;
  const out = [];
  for (const ch of s) {
    const idx = BASE32.indexOf(ch);
    if (idx < 0) throw new Error('无效的 Base32 密钥');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
      value &= (1 << bits) - 1;
    }
  }
  return Buffer.from(out);
}

export function randomTotpSecret(bytes = 20) {
  return base32Encode(crypto.randomBytes(bytes));
}

export function hotp(secret, counter, { digits = 6 } = {}) {
  const key = typeof secret === 'string' ? base32Decode(secret) : Buffer.from(secret);
  const cnt = Buffer.alloc(8);
  cnt.writeBigUInt64BE(BigInt(counter));
  const digest = crypto.createHmac('sha1', key).update(cnt).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = ((digest[offset] & 0x7f) << 24) | (digest[offset + 1] << 16) | (digest[offset + 2] << 8) | digest[offset + 3];
  return String(binary % (10 ** digits)).padStart(digits, '0');
}

export function totpCode(secret, { now = Date.now(), period = 30, digits = 6 } = {}) {
  const step = Math.floor(now / 1000 / period);
  return hotp(secret, step, { digits });
}

// Accepts the current step or ±window steps. A code at or before lastUsedStep is rejected (one-time use).
export function verifyTotp(secret, token, { now = Date.now(), period = 30, digits = 6, window = 1, lastUsedStep = 0 } = {}) {
  const code = String(token ?? '').replace(/\s+/g, '');
  if (!new RegExp(`^\\d{${digits}}$`).test(code)) return { ok: false, reason: 'format' };
  let key;
  try { key = base32Decode(secret); } catch { return { ok: false, reason: 'format' }; }
  const base = Math.floor(now / 1000 / period);
  const offsets = [0];
  for (let d = 1; d <= window; d++) offsets.push(-d, d);
  for (const offset of offsets) {
    const step = base + offset;
    if (step < 0 || step <= Number(lastUsedStep) || step === 0) continue;
    const want = hotp(key, step, { digits });
    const a = Buffer.from(code), b = Buffer.from(want);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return { ok: true, step };
  }
  return { ok: false, reason: 'code' };
}

export function buildOtpauthUri({ secret, account, issuer = 'Linode Console', digits = 6, period = 30 }) {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
  return `otpauth://totp/${label}?secret=${encodeURIComponent(secret)}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${digits}&period=${period}`;
}

export function normalizeRecoveryCode(code) {
  return String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function generateRecoveryCodes(count = 10) {
  const codes = [];
  for (let i = 0; i < count; i++) {
    let raw = '';
    for (let j = 0; j < 8; j++) raw += RECOVERY_ALPHABET[crypto.randomInt(RECOVERY_ALPHABET.length)];
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4)}`);
  }
  return codes;
}
