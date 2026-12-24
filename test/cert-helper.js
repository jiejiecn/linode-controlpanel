// Minimal X.509 test-fixture generator (ECDSA P-256 + SHA-256) built on node:crypto.
// It is intentionally test-only: production code only parses/validates real certificates.
import crypto from 'node:crypto';

const TLV = (tag, content) => {
  const len = content.length;
  let l;
  if (len < 128) l = Buffer.from([len]);
  else { const out = []; let n = len; while (n) { out.unshift(n & 255); n >>= 8; } l = Buffer.from([0x80 | out.length, ...out]); }
  return Buffer.concat([Buffer.from([tag]), l, content]);
};
const SEQ = (...xs) => TLV(0x30, Buffer.concat(xs.flat()));
const SET = (...xs) => TLV(0x31, Buffer.concat(xs.flat()));
const OCTET = buf => TLV(0x04, Buffer.isBuffer(buf) ? buf : Buffer.from(buf));
const NULL = () => Buffer.from([0x05, 0x00]);
const BOOL = v => TLV(0x01, Buffer.from([v ? 0xff : 0x00]));
const BIT = (buf, unused = 0) => TLV(0x03, Buffer.concat([Buffer.from([unused]), buf]));
const UTF8 = s => TLV(0x0c, Buffer.from(String(s), 'utf8'));
const CTX = (n, content, constructed = true) => TLV((constructed ? 0xa0 : 0x80) + n, content);
const RAW = (tag, content) => TLV(tag, content);

function oid(str) {
  const parts = str.split('.').map(Number);
  const out = [40 * parts[0] + parts[1]];
  for (const n of parts.slice(2)) {
    if (n < 128) out.push(n);
    else { const b = []; let v = n; while (v) { b.unshift(v & 127); v >>= 7; } for (let i = 0; i < b.length - 1; i++) b[i] |= 128; out.push(...b); }
  }
  return TLV(0x06, Buffer.from(out));
}
const OID = s => oid(s);
const INT = v => {
  let b;
  if (typeof v === 'number') { const out = []; let n = v; do { out.unshift(n & 255); n >>= 8; } while (n); b = Buffer.from(out); }
  else b = Buffer.from(v);
  while (b.length > 1 && b[0] === 0 && !(b[1] & 0x80)) b = b.subarray(1);
  if (b[0] & 0x80) b = Buffer.concat([Buffer.from([0]), b]);
  return TLV(0x02, b);
};
function time(d) {
  const pad = n => String(n).padStart(2, '0');
  const y = d.getUTCFullYear();
  const s = `${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
  return y >= 1950 && y <= 2049 ? TLV(0x17, Buffer.from(pad(y % 100) + s)) : TLV(0x18, Buffer.from(String(y) + s));
}
function name(cn) {
  return SEQ(SET(SEQ(OID('2.5.4.3'), UTF8(cn))));
}
const SIG_OID = '1.2.840.10045.4.3.2'; // ecdsa-with-SHA256
const SIG_ALG = SEQ(OID(SIG_OID));
const EC_PUBLIC_KEY_OID = '1.2.840.10045.2.1';
const PRIME256_OID = '1.2.840.10045.3.1.7';
function ski(keyObj) {
  const spki = keyObj.export({ type: 'spki', format: 'der' });
  return crypto.createHash('sha1').update(spki).digest();
}
function ext(id, value, critical = false) {
  return SEQ(OID(id), ...(critical ? [BOOL(true)] : []), OCTET(value));
}

/**
 * Create a root → intermediate → leaf chain using ECDSA P-256.
 * @param {{domains?: string[], days?: number, notBeforeDays?: number, commonName?: string}} opts
 */
export function makeCertChain({ domains = ['app.example.test'], days = 90, notBeforeDays = 0, commonName } = {}) {
  const mk = () => crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const rootKeys = mk(), interKeys = mk(), leafKeys = mk();
  const now = Date.now();
  const notBefore = new Date(now + notBeforeDays * 86_400_000);
  const notAfter = new Date(notBefore.getTime() + days * 86_400_000);
  const rootName = 'Lumen Test Root CA', interName = 'Lumen Test Intermediate CA';
  const rootSki = ski(rootKeys.publicKey), interSki = ski(interKeys.publicKey), leafSki = ski(leafKeys.publicKey);
  function makeCert({ subject, issuer, pubKey, issuerPrivate, issuerSki, selfSki, ca, leafDomains }) {
    const isCA = ca === 'root' || ca === 'inter';
    const exts = [
      ext('2.5.29.19', isCA ? SEQ(BOOL(true), INT(ca === 'root' ? 1 : 0)) : SEQ(BOOL(false)), true),
      ext('2.5.29.15', BIT(Buffer.from([isCA ? 0x06 : 0x80]), isCA ? 1 : 7), true),
      ext('2.5.29.14', OCTET(selfSki)),
    ];
    if (ca === 'leaf') exts.push(ext('2.5.29.17', SEQ(...leafDomains.map(d => TLV(0x82, Buffer.from(d, 'ascii'))))));
    if (issuerSki && ca !== 'root') exts.push(ext('2.5.29.35', SEQ(TLV(0x80, issuerSki))));
    const serial = crypto.randomBytes(15); serial[0] &= 0x7f; if (serial[0] === 0) serial[0] = 1;
    const tbs = SEQ(
      CTX(0, INT(2)),
      INT(serial),
      SIG_ALG,
      name(issuer),
      SEQ(time(notBefore), time(notAfter)),
      name(subject),
      pubKey.export({ type: 'spki', format: 'der' }),
      CTX(3, SEQ(...exts)),
    );
    const sig = crypto.sign('sha256', tbs, issuerPrivate);
    return { der: SEQ(tbs, SIG_ALG, BIT(sig)), pem: toPem(SEQ(tbs, SIG_ALG, BIT(sig))) };
  }
  const root = makeCert({ subject: rootName, issuer: rootName, pubKey: rootKeys.publicKey, issuerPrivate: rootKeys.privateKey, selfSki: rootSki, ca: 'root' });
  const inter = makeCert({ subject: interName, issuer: rootName, pubKey: interKeys.publicKey, issuerPrivate: rootKeys.privateKey, issuerSki: rootSki, selfSki: interSki, ca: 'inter' });
  const cn = commonName || domains[0];
  const leaf = makeCert({ subject: cn, issuer: interName, pubKey: leafKeys.publicKey, issuerPrivate: interKeys.privateKey, issuerSki: interSki, selfSki: leafSki, ca: 'leaf', leafDomains: domains });
  const privateKeyPem = leafKeys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  return {
    fullchain: leaf.pem + '\n' + inter.pem + '\n',
    chainPem: leaf.pem + '\n' + inter.pem + '\n',
    leafPem: leaf.pem, intermediatePem: inter.pem, rootPem: root.pem,
    privateKeyPem, certificateChain: leaf.pem + '\n' + inter.pem + '\n', privateKey: privateKeyPem,
    rootKeyPem: rootKeys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    domains, notBefore, notAfter,
  };
}
function toPem(der) {
  const b = der.toString('base64').match(/.{1,64}/g).join('\n');
  return `-----BEGIN CERTIFICATE-----\n${b}\n-----END CERTIFICATE-----\n`;
}

/** Encrypt a private key with a passphrase, PKCS#8 + AES-256-CBC, for passphrase tests. */
export function encryptPrivateKey(privateKeyPem, passphrase) {
  return crypto.createPrivateKey(privateKeyPem).export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase }).toString();
}

/** Self-signed leaf (not a chain) for invalid-chain tests. */
export function makeSelfSigned({ domains = ['self.example.test'], days = 30 } = {}) {
  return makeCertChain({ domains, days });
}
