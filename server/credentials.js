// Platform credential library: uploaded SSH public keys and HTTPS certificates.
//
// - SSH keys are public material. They are validated as OpenSSH public keys and can be
//   injected into a host's authorized_keys at creation time.
// - HTTPS private keys never leave the server. They are decrypted only in memory while
//   creating a NodeBalancer (or validating a newly uploaded bundle), encrypted at rest
//   with AES-256-GCM, and omitted from every API response.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import tls from 'node:tls';
import { LinodeError } from './linode.js';

const DAY = 86_400_000;
const MAX_SSH_KEY_BYTES = 16 * 1024;
const MAX_CERT_CHAIN_BYTES = 512 * 1024;
const MAX_PRIVATE_KEY_BYTES = 128 * 1024;
const EXPIRING_DAYS = 30;
const MAX_CERT_VERSIONS = 3;
const KEY_ALGORITHM = 'aes-256-gcm';

const iso = ms => new Date(ms).toISOString();

function readJson(file, fallback) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); }
  catch (e) { if (e.code === 'ENOENT') return typeof fallback === 'function' ? fallback() : fallback; throw e; }
  return JSON.parse(raw);
}
function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

// ---------- OpenSSH public key parser ----------
function readU32(buf, off) {
  if (off + 4 > buf.length) throw new Error('truncated length');
  return buf.readUInt32BE(off);
}
function readSshString(buf, off) {
  const len = readU32(buf, off);
  if (off + 4 + len > buf.length) throw new Error('truncated string');
  return { value: buf.subarray(off + 4, off + 4 + len), next: off + 4 + len };
}
function sshString(value) {
  const b = Buffer.isBuffer(value) ? value : Buffer.from(String(value), 'utf8');
  const len = Buffer.alloc(4); len.writeUInt32BE(b.length, 0);
  return Buffer.concat([len, b]);
}

/** Build a structurally valid OpenSSH ed25519 public key (used by tests and demos). */
export function makeDemoEd25519Key(seedText) {
  const raw = crypto.createHash('sha256').update(String(seedText)).digest();
  return 'ssh-ed25519 ' + Buffer.concat([sshString('ssh-ed25519'), sshString(raw)]).toString('base64');
}

export function parseOpenSshPublicKey(input) {
  const text = String(input == null ? '' : input).trim();
  if (!text) throw new LinodeError(400, '请粘贴或上传 SSH 公钥');
  if (text.length > MAX_SSH_KEY_BYTES) throw new LinodeError(400, 'SSH 公钥文件过大（最多 16 KB）');
  if (/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(text)) throw new LinodeError(400, '只能上传 SSH 公钥，不能上传私钥');
  if (/-----BEGIN [A-Z0-9 ]*PUBLIC KEY-----/.test(text)) throw new LinodeError(400, '请上传 OpenSSH 公钥（通常以 ssh-ed25519、ssh-rsa 或 ecdsa-sha2- 开头），不要上传 PEM 公钥');
  const lines = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  if (lines.length !== 1) throw new LinodeError(400, '一次只能上传一把 OpenSSH 公钥（应为一行文本）');
  if (lines[0].length > 8192) throw new LinodeError(400, 'SSH 公钥过长');
  if (/(^|\s)(sk-|cert-v01@openssh\.com)/.test(lines[0])) throw new LinodeError(400, '暂不支持 FIDO 安全密钥或 SSH 证书类型，请上传普通公钥');
  const m = lines[0].match(/^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(?:256|384|521))[ \t]+([A-Za-z0-9+/]+={0,2})(?:[ \t]+(.+))?$/);
  if (!m) throw new LinodeError(400, 'SSH 公钥格式不正确，应为“算法 公钥 Base64 [注释]”');
  const type = m[1], b64 = m[2], comment = (m[3] || '').trim();
  if (comment.length > 200) throw new LinodeError(400, '公钥注释不能超过 200 个字符');
  let blob;
  try { blob = Buffer.from(b64, 'base64'); } catch { blob = null; }
  if (!blob || blob.length < 4 || blob.toString('base64').replace(/=+$/, '') !== b64.replace(/=+$/, '')) {
    throw new LinodeError(400, 'SSH 公钥的 Base64 内容无效');
  }
  let off = 0, fields = {};
  try {
    const t = readSshString(blob, off); off = t.next;
    if (t.value.toString('ascii') !== type) throw new Error('type mismatch');
    if (type === 'ssh-ed25519') {
      const pk = readSshString(blob, off); off = pk.next;
      if (pk.value.length !== 32 || pk.value.length > 64) throw new Error('invalid ed25519 key length');
      fields = { keyBits: 256 };
    } else if (type.startsWith('ecdsa-sha2-')) {
      const curve = readSshString(blob, off); off = curve.next;
      const expectedCurve = type.slice('ecdsa-sha2-'.length);
      if (curve.value.toString('ascii') !== expectedCurve) throw new Error('curve mismatch');
      const pk = readSshString(blob, off); off = pk.next;
      if (pk.value.length < 8 || pk.value[0] !== 4) throw new Error('invalid ecdsa point');
      fields = { keyBits: { nistp256: 256, nistp384: 384, nistp521: 521 }[expectedCurve], curve: expectedCurve };
    } else {
      const e = readSshString(blob, off); off = e.next;
      const n = readSshString(blob, off); off = n.next;
      if (!e.value.length || !n.value.length) throw new Error('missing RSA component');
      const hex = n.value.toString('hex').replace(/^0+/, '');
      const bits = hex ? parseInt(hex[0], 16).toString(2).length + (hex.length - 1) * 4 : 0;
      if (bits < 2048) throw new LinodeError(400, 'RSA 公钥长度至少需要 2048 位');
      fields = { keyBits: bits };
    }
    if (off !== blob.length) throw new Error('trailing data');
  } catch (e) {
    if (e instanceof LinodeError) throw e;
    throw new LinodeError(400, 'SSH 公钥数据不完整或已损坏');
  }
  const fingerprint = 'SHA256:' + crypto.createHash('sha256').update(blob).digest('base64').replace(/=+$/, '');
  return {
    publicKey: `${type} ${b64}${comment ? ' ' + comment : ''}`,
    keyType: type, keyBits: fields.keyBits, curve: fields.curve || null,
    fingerprint, comment,
  };
}

// ---------- X.509 helpers ----------
let defaultRoots = null;
function systemRoots() {
  if (!defaultRoots) {
    defaultRoots = [];
    for (const pem of tls.rootCertificates || []) {
      try { defaultRoots.push(new crypto.X509Certificate(pem)); } catch {}
    }
  }
  return defaultRoots;
}
function pemBlocks(input, label) {
  const text = String(input == null ? '' : input).replace(/\r\n/g, '\n').trim();
  const re = new RegExp(`-----BEGIN ${label}-----[\\s\\S]*?-----END ${label}-----`, 'g');
  return { text, blocks: text.match(re) || [], leftover: text.replace(re, '').trim() };
}
function parseDn(text) {
  const s = String(text || '');
  const m = s.match(/(?:^|\n)CN=([^\n]+)/);
  return m ? m[1].trim() : '';
}
function normalizeDomain(d) {
  return String(d || '').trim().toLowerCase().replace(/\.$/, '');
}
function normalizeCertChain(input) {
  const raw = String(input == null ? '' : input);
  if (raw.length > MAX_CERT_CHAIN_BYTES) throw new LinodeError(400, '证书链内容过大（最多 512 KB）');
  if (/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(raw)) throw new LinodeError(400, '证书链中不能包含私钥，请将证书与私钥分别上传');
  const { blocks, leftover } = pemBlocks(raw, 'CERTIFICATE');
  if (!blocks.length) throw new LinodeError(400, '没有找到 PEM 格式的证书（-----BEGIN CERTIFICATE-----）');
  if (leftover) throw new LinodeError(400, '证书链中包含无法识别的内容，请只粘贴证书 PEM 块');
  if (blocks.length > 12) throw new LinodeError(400, '证书链过长（最多 12 张证书）');
  let certs;
  try { certs = blocks.map(pem => new crypto.X509Certificate(pem)); }
  catch { throw new LinodeError(400, '证书内容无法解析，请确认上传的是 PEM / CRT 格式的 X.509 证书'); }
  return { certs, chainPem: certs.map(c => c.toString().trim()).join('\n') + '\n' };
}
function certKeyLabel(keyObj) {
  const type = keyObj.asymmetricKeyType;
  if (type === 'rsa') return `RSA ${keyObj.asymmetricKeyDetails?.modulusLength || ''}`.trim();
  if (type === 'ec') {
    const map = { prime256v1: 'P-256', secp384r1: 'P-384', secp521r1: 'P-521' };
    const c = keyObj.asymmetricKeyDetails?.namedCurve || '';
    return `ECDSA ${map[c] || c}`.trim();
  }
  return String(type || 'UNKNOWN').toUpperCase();
}
function parseCertificateBundle(input, { trustedRoots, nowMs = Date.now() } = {}) {
  const chainInput = input?.certificateChain ?? input?.chain ?? input?.cert;
  const keyInput = input?.privateKey ?? input?.key;
  const passphrase = input?.passphrase == null ? undefined : String(input.passphrase);
  const { certs, chainPem } = normalizeCertChain(chainInput);
  if (!String(keyInput || '').trim()) throw new LinodeError(400, '请上传与证书配对的私钥');
  if (String(keyInput).length > MAX_PRIVATE_KEY_BYTES) throw new LinodeError(400, '私钥文件过大（最多 128 KB）');
  if (/-----BEGIN CERTIFICATE-----/.test(String(keyInput))) throw new LinodeError(400, '私钥字段中包含证书内容，请分别上传证书链与私钥');
  let keyObj;
  try {
    keyObj = crypto.createPrivateKey({ key: String(keyInput), format: 'pem', ...(passphrase ? { passphrase } : {}) });
  } catch (e) {
    if (/ENCRYPTED|passphrase|bad decrypt/i.test(String(e.message || ''))) throw new LinodeError(400, passphrase ? '私钥密码不正确，无法解密私钥' : '私钥已加密，请填写私钥密码');
    throw new LinodeError(400, '私钥无法解析，请上传 PEM 格式的 PKCS#8 或传统 RSA / EC 私钥');
  }
  const leaf = certs[0];
  const keyPem = keyObj.export({ type: 'pkcs8', format: 'pem' }).toString();
  // 1) exact public-key match; 2) OpenSSL-style context check catches structural issues.
  let leafSpki, keySpki;
  try { leafSpki = leaf.publicKey.export({ type: 'spki', format: 'der' }); keySpki = crypto.createPublicKey(keyObj).export({ type: 'spki', format: 'der' }); } catch {}
  if (!leafSpki || !keySpki || !Buffer.from(leafSpki).equals(Buffer.from(keySpki))) {
    throw new LinodeError(400, '证书与私钥不匹配，请确认两者来自同一次签发');
  }
  try { tls.createSecureContext({ cert: chainPem, key: keyPem }); }
  catch { throw new LinodeError(400, '证书链与私钥无法组成有效的 TLS 凭据'); }
  // Chain order: leaf → intermediate(s). Each child must be issued and signed by the next.
  for (let i = 0; i < certs.length - 1; i++) {
    let ok = false;
    try { ok = certs[i].checkIssued(certs[i + 1]) && certs[i].verify(certs[i + 1].publicKey); } catch {}
    if (!ok) throw new LinodeError(400, '证书链顺序不正确或中间证书不匹配；请把服务器证书放在最前，其后依次上传中间证书');
  }
  const roots = trustedRoots ? trustedRoots.map(p => p instanceof crypto.X509Certificate ? p : new crypto.X509Certificate(p)) : systemRoots();
  const last = certs[certs.length - 1];
  let trusted = false;
  for (const root of roots) {
    try {
      if (root.fingerprint256 === last.fingerprint256 || (last.checkIssued(root) && last.verify(root.publicKey))) { trusted = true; break; }
    } catch {}
  }
  if (!trusted) throw new LinodeError(400, '证书链不完整或根证书不受信任，请上传包含中间证书的完整证书链');
  const notBeforeMs = Date.parse(leaf.validFrom), notAfterMs = Date.parse(leaf.validTo);
  if (!Number.isFinite(notBeforeMs) || !Number.isFinite(notAfterMs)) throw new LinodeError(400, '证书有效期无法解析');
  if (notBeforeMs > nowMs + 5 * 60_000) throw new LinodeError(400, '证书尚未生效，请检查服务器时间或上传正确的证书');
  if (notAfterMs <= nowMs) throw new LinodeError(400, '证书已过期，不能上传。请先续期后再添加');
  const sans = [...new Set((leaf.subjectAltName || '').split(/,\s*/).map(x => x.trim()).filter(x => /^DNS:/i.test(x)).map(x => normalizeDomain(x.slice(4))).filter(Boolean))];
  if (!sans.length) throw new LinodeError(400, '证书中没有 DNS 类型的 SAN 域名，无法用于 HTTPS 负载均衡');
  const cn = normalizeDomain(parseDn(leaf.subject));
  const primaryDomain = sans.includes(cn) ? cn : sans[0];
  const issuer = parseDn(leaf.issuer) || String(leaf.issuer || '未知签发机构').split('\n')[0];
  const fingerprint = 'SHA256:' + crypto.createHash('sha256').update(leaf.raw).digest('base64').replace(/=+$/, '');
  const serialHex = String(leaf.serialNumber || '').toUpperCase();
  const serialNumber = (serialHex.match(/../g) || []).join(':');
  const daysLeft = Math.ceil((notAfterMs - nowMs) / DAY);
  const warnings = [];
  if (daysLeft <= EXPIRING_DAYS) warnings.push(`证书将在 ${Math.max(0, daysLeft)} 天后到期，仍可保存并用于新建，但会标记为“即将到期”。`);
  return {
    primaryDomain, sans, issuer, fingerprint, fingerprint256: leaf.fingerprint256, serialNumber,
    keyType: certKeyLabel(keyObj), keyBits: null,
    notBefore: iso(notBeforeMs), notAfter: iso(notAfterMs), daysLeft,
    chainLength: certs.length, warnings,
    chainPem, keyPem,
  };
}

function validateName(input, label = '显示名称', max = 64) {
  const name = String(input == null ? '' : input).trim();
  if (!name) throw new LinodeError(400, `请填写${label}`);
  if (name.length > max) throw new LinodeError(400, `${label}不能超过 ${max} 个字符`);
  if (/[\u0000-\u001f\u007f]/.test(name)) throw new LinodeError(400, `${label}不能包含控制字符`);
  return name;
}
function validateDescription(input, max = 200) {
  const s = String(input == null ? '' : input).trim();
  if (s.length > max) throw new LinodeError(400, `用途备注不能超过 ${max} 个字符`);
  return s;
}
function certState(c, nowMs) {
  if (c.status === 'disabled') return 'disabled';
  const ms = Date.parse(c.notAfter);
  if (ms <= nowMs) return 'expired';
  if (Math.ceil((ms - nowMs) / DAY) <= EXPIRING_DAYS) return 'expiring';
  return 'valid';
}
function sanitizeRecord(o) {
  return {
    id: o.id, name: o.name, description: o.description || '', accountIds: [...(o.accountIds || [])],
    status: o.status || 'active', createdAt: o.createdAt, updatedAt: o.updatedAt, createdBy: o.createdBy || 'admin',
    history: (o.history || []).slice(-20),
  };
}
function publicCertShape(c, usage, nowMs) {
  const state = certState(c, nowMs);
  const daysLeft = Math.ceil((Date.parse(c.notAfter) - nowMs) / DAY);
  return {
    ...sanitizeRecord(c),
    type: 'tls', primaryDomain: c.primaryDomain, sans: [...c.sans], issuer: c.issuer,
    fingerprint: c.fingerprint, fingerprint256: c.fingerprint256, serialNumber: c.serialNumber,
    keyType: c.keyType, notBefore: c.notBefore, notAfter: c.notAfter, chainLength: c.chainLength,
    version: c.version || 1, previousVersions: (c.versions || []).map(v => ({ version: v.version, replacedAt: v.replacedAt, notAfter: v.notAfter })),
    state, daysLeft: Math.max(0, daysLeft),
    history: (c.history || []).slice(-12),
    usage,
    hasPrivateKey: true, keyProtected: true,
  };
}
function publicSshShape(k, usage) {
  return {
    id: k.id, type: 'ssh', name: k.name, description: k.description || '', accountIds: [...k.accountIds],
    publicKey: k.publicKey, comment: k.comment || '', keyType: k.keyType, keyBits: k.keyBits, curve: k.curve || null,
    fingerprint: k.fingerprint, status: k.status, state: k.status,
    createdAt: k.createdAt, updatedAt: k.updatedAt, createdBy: k.createdBy || 'admin',
    usage, history: (k.history || []).slice(-12),
  };
}

/**
 * @param {object} opts
 * @param {() => any[]} opts.loadAccounts
 * @param {string} opts.dataDir
 * @param {() => any} [opts.getBootService]
 * @param {() => any} [opts.getLbService]
 * @param {string[]|crypto.X509Certificate[]} [opts.trustedRoots] override trust store (tests / private CAs)
 */
export function createCredentialService({ loadAccounts, dataDir, getBootService, getLbService, trustedRoots } = {}) {
  const dataFile = process.env.CREDENTIALS_FILE ? path.resolve(process.env.CREDENTIALS_FILE) : path.join(dataDir, 'credentials.json');
  const keyFile = process.env.CREDENTIAL_KEY_FILE ? path.resolve(process.env.CREDENTIAL_KEY_FILE) : path.join(dataDir, 'credential-secrets.key');
  const extraRootsFile = process.env.CREDENTIAL_TRUSTED_ROOTS_FILE ? path.resolve(process.env.CREDENTIAL_TRUSTED_ROOTS_FILE) : '';
  let extraRoots;
  function getTrustedRoots() {
    if (trustedRoots) return trustedRoots;
    if (extraRoots === undefined && extraRootsFile) {
      try { extraRoots = (fs.readFileSync(extraRootsFile, 'utf8').match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g) || []); }
      catch { extraRoots = []; }
    }
    return extraRoots?.length ? [...extraRoots, ...systemRoots()] : undefined;
  }
  const now = () => Date.now();
  let secretKey = null;

  function loadStore() {
    const d = readJson(dataFile, () => ({ version: 1, sshKeys: [], certificates: [] }));
    if (!Array.isArray(d.sshKeys)) d.sshKeys = [];
    if (!Array.isArray(d.certificates)) d.certificates = [];
    return d;
  }
  function saveStore(d) { writeJson(dataFile, d); }

  function getKey() {
    if (secretKey) return secretKey;
    if (fs.existsSync(keyFile)) {
      try { secretKey = Buffer.from(fs.readFileSync(keyFile, 'utf8').trim(), 'base64'); } catch {}
      if (!secretKey || secretKey.length !== 32) throw new LinodeError(500, '凭据密钥文件损坏或格式不正确，无法解密已保存的 HTTPS 私钥；请恢复 credential-secrets.key 后重试');
      return secretKey;
    }
    secretKey = crypto.randomBytes(32);
    fs.mkdirSync(path.dirname(keyFile), { recursive: true });
    fs.writeFileSync(keyFile, secretKey.toString('base64'), { mode: 0o600 });
    return secretKey;
  }
  function encryptSecret(value) {
    const iv = crypto.randomBytes(12), c = crypto.createCipheriv(KEY_ALGORITHM, getKey(), iv);
    const ct = Buffer.concat([c.update(String(value), 'utf8'), c.final()]);
    return JSON.stringify({ v: 1, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: ct.toString('base64') });
  }
  function decryptSecret(value) {
    try {
      const o = JSON.parse(value);
      const d = crypto.createDecipheriv(KEY_ALGORITHM, getKey(), Buffer.from(o.iv, 'base64'));
      d.setAuthTag(Buffer.from(o.tag, 'base64'));
      return Buffer.concat([d.update(Buffer.from(o.data, 'base64')), d.final()]).toString('utf8');
    } catch { throw new LinodeError(500, '已保存的私钥无法解密，请检查服务端密钥文件是否被替换'); }
  }
  function accountList() { return loadAccounts() || []; }
  function normalizeAccounts(input, existing) {
    if (input === undefined) return existing ? [...existing] : [];
    if (!Array.isArray(input)) throw new LinodeError(400, '适用账号格式不正确');
    const raw = [...new Set(input.map(x => String(x)).filter(Boolean))];
    if (!raw.length) throw new LinodeError(400, '请至少选择一个适用账号');
    const valid = new Set(accountList().map(a => a.id));
    const bad = raw.filter(id => !valid.has(id));
    if (bad.length) throw new LinodeError(400, '适用账号已不存在，请刷新后重试');
    return raw;
  }
  function ensureUniqueName(list, name, ignoreId, what) {
    if (list.some(x => x.id !== ignoreId && x.name.toLowerCase() === name.toLowerCase())) throw new LinodeError(409, `已存在同名的${what}「${name}」，请换一个显示名称`);
  }
  function ensureSshExists(store, id) {
    const k = store.sshKeys.find(x => x.id === id);
    if (!k) throw new LinodeError(404, 'SSH 公钥不存在');
    return k;
  }
  function ensureCertExists(store, id) {
    const c = store.certificates.find(x => x.id === id);
    if (!c) throw new LinodeError(404, 'HTTPS 证书不存在');
    return c;
  }
  function pushHistory(rec, type, detail) {
    (rec.history ||= []).push({ type, at: iso(now()), by: 'admin', detail: detail || '' });
    if (rec.history.length > 50) rec.history.splice(0, rec.history.length - 50);
  }

  function sshUsageMap() {
    const boot = getBootService?.();
    try { return boot?.credentialUsage?.() || {}; } catch { return {}; }
  }
  function certUsage(certId, currentVersion) {
    const lb = getLbService?.();
    try { return lb?.certificateUsage?.(certId, currentVersion) || { refs: [], total: 0 }; } catch { return { refs: [], total: 0 }; }
  }
  // SHA-1 fingerprints of the leaf certificate for every retained version.  The
  // NodeBalancer API reports `ssl_fingerprint` as SHA-1, so this lets the view
  // reconcile HTTPS listeners created outside the platform (e.g. by CCM) without
  // exposing the certificate chain or key.
  function certificateSslFingerprints(id) {
    const rec = loadStore().certificates.find(c => c.id === id);
    if (!rec) return [];
    const out = [];
    const add = (chainPem, version) => {
      try {
        const m = String(chainPem || '').match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/);
        if (!m) return;
        const leaf = new crypto.X509Certificate(m[0]);
        const hex = crypto.createHash('sha1').update(leaf.raw).digest('hex').toUpperCase();
        out.push({ version: Number(version) || 1, fingerprint: hex.match(/../g).join(':') });
      } catch {}
    };
    add(rec.chainPem, rec.version || 1);
    for (const v of rec.versions || []) add(v.chainPem, v.version);
    return out;
  }
  function keyUsageFor(id) {
    const u = sshUsageMap()[id] || {};
    const hosts = u.hosts || 0, templates = u.templates || 0, activeJobs = u.activeJobs || 0;
    return { hosts, templates, activeJobs, total: hosts + templates + activeJobs, lastUsedAt: u.lastUsedAt || null };
  }
  function buildView(store = loadStore()) {
    const accounts = accountList();
    const nowMs = now();
    const keyUsage = sshUsageMap();
    const sshKeys = store.sshKeys.map(k => {
      const u = keyUsage[k.id] || {};
      const usage = { hosts: u.hosts || 0, templates: u.templates || 0, activeJobs: u.activeJobs || 0,
        total: (u.hosts || 0) + (u.templates || 0) + (u.activeJobs || 0), lastUsedAt: u.lastUsedAt || null };
      return publicSshShape(k, usage);
    });
    const certificates = store.certificates.map(c => publicCertShape(c, certUsage(c.id, c.version || 1), nowMs));
    const ssh = { total: sshKeys.length, active: sshKeys.filter(k => k.status === 'active').length, disabled: sshKeys.filter(k => k.status !== 'active').length,
      hosts: sshKeys.reduce((s, k) => s + k.usage.hosts, 0), templates: sshKeys.reduce((s, k) => s + k.usage.templates, 0) };
    const tlsStats = { total: certificates.length, valid: certificates.filter(c => c.state === 'valid').length, expiring: certificates.filter(c => c.state === 'expiring').length,
      expired: certificates.filter(c => c.state === 'expired').length, disabled: certificates.filter(c => c.state === 'disabled').length,
      lbRefs: certificates.reduce((s, c) => s + (c.usage?.total || 0), 0) };
    return { sshKeys, certificates, accounts: accounts.map(a => ({ id: a.id, name: a.name })), stats: { ssh, tls: tlsStats,
      total: ssh.total + tlsStats.total, resourceRefs: ssh.hosts + ssh.templates + tlsStats.lbRefs, attention: tlsStats.expiring + tlsStats.expired }, serverTime: iso(nowMs) };
  }
  function list({ accountId, usableFor } = {}) {
    const view = buildView();
    if (accountId) {
      view.sshKeys = view.sshKeys.filter(k => k.accountIds.includes(accountId));
      view.certificates = view.certificates.filter(c => c.accountIds.includes(accountId));
    }
    if (usableFor === 'lb') view.certificates = view.certificates.filter(c => c.state === 'valid' || c.state === 'expiring');
    if (usableFor === 'host') view.sshKeys = view.sshKeys.filter(k => k.status === 'active');
    return view;
  }

  // ---------- SSH CRUD ----------
  function previewSshKey(publicKey) {
    const p = parseOpenSshPublicKey(publicKey);
    return { keyType: p.keyType, keyBits: p.keyBits, curve: p.curve, comment: p.comment, fingerprint: p.fingerprint, normalized: p.publicKey };
  }
  function createSshKey(body = {}) {
    const parsed = parseOpenSshPublicKey(body.publicKey ?? body.text ?? body.key);
    const name = validateName(body.name, '显示名称');
    const description = validateDescription(body.description);
    const accountIds = normalizeAccounts(body.accountIds);
    const store = loadStore();
    ensureUniqueName(store.sshKeys, name, null, 'SSH 公钥');
    const dup = store.sshKeys.find(k => k.fingerprint === parsed.fingerprint);
    if (dup) throw new LinodeError(409, `相同的 SSH 公钥已存在（${dup.name}），无需重复上传`);
    const ts = iso(now());
    const rec = { id: `ssh_${crypto.randomUUID()}`, ...parsed, name, description, accountIds, status: 'active', createdAt: ts, updatedAt: ts, createdBy: 'admin',
      history: [{ type: 'created', at: ts, by: 'admin', detail: '上传并启用' }] };
    store.sshKeys.unshift(rec); saveStore(store);
    return publicSshShape(rec, keyUsageFor(rec.id));
  }
  function updateSshKey(id, body = {}) {
    const store = loadStore(); const rec = ensureSshExists(store, id);
    const name = body.name !== undefined ? validateName(body.name, '显示名称') : rec.name;
    ensureUniqueName(store.sshKeys, name, id, 'SSH 公钥');
    if (body.description !== undefined) rec.description = validateDescription(body.description);
    if (body.accountIds !== undefined) rec.accountIds = normalizeAccounts(body.accountIds);
    rec.name = name; rec.updatedAt = iso(now()); pushHistory(rec, 'updated', '编辑信息');
    saveStore(store); return publicSshShape(rec, keyUsageFor(id));
  }
  function setSshKeyStatus(id, status) {
    if (!['active', 'disabled'].includes(status)) throw new LinodeError(400, '状态只能是 active 或 disabled');
    const store = loadStore(); const rec = ensureSshExists(store, id);
    if (rec.status !== status) { rec.status = status; rec.updatedAt = iso(now()); pushHistory(rec, status === 'active' ? 'enabled' : 'disabled', status === 'active' ? '重新启用' : '停用'); saveStore(store); }
    return publicSshShape(rec, keyUsageFor(id));
  }
  function deleteSshKey(id) {
    const store = loadStore(); const rec = ensureSshExists(store, id); const usage = keyUsageFor(id);
    if (usage.total > 0) {
      const parts = [];
      if (usage.templates) parts.push(`${usage.templates} 个开机模板`);
      if (usage.hosts) parts.push(`${usage.hosts} 台主机`);
      if (usage.activeJobs) parts.push(`${usage.activeJobs} 个正在运行的开机任务`);
      throw new LinodeError(409, `该 SSH 公钥仍被 ${parts.join('、')} 引用，不能删除；可以先停用，或先解除引用。`);
    }
    store.sshKeys = store.sshKeys.filter(x => x.id !== id); saveStore(store); return { ok: true };
  }

  // ---------- certificate CRUD ----------
  function previewCertificate(body = {}, { nowMs = now() } = {}) {
    const parsed = parseCertificateBundle(body, { trustedRoots: getTrustedRoots(), nowMs });
    const checks = {
      keyMatch: true, chainComplete: true, trusted: true, currentlyValid: true,
      soonExpiring: parsed.daysLeft <= EXPIRING_DAYS,
    };
    return {
      ok: true,
      certificate: {
        name: parsed.name, primaryDomain: parsed.primaryDomain, sans: parsed.sans, issuer: parsed.issuer,
        fingerprint: parsed.fingerprint, fingerprint256: parsed.fingerprint256, serialNumber: parsed.serialNumber,
        keyType: parsed.keyType, notBefore: parsed.notBefore, notAfter: parsed.notAfter, daysLeft: parsed.daysLeft,
        chainLength: parsed.chainLength,
      },
      warnings: parsed.warnings, checks,
    };
  }
  function createCertificate(body = {}) {
    const parsed = parseCertificateBundle(body, { trustedRoots: getTrustedRoots(), nowMs: now() });
    const name = validateName(body.name, '显示名称');
    const description = validateDescription(body.description);
    const accountIds = normalizeAccounts(body.accountIds);
    const store = loadStore();
    ensureUniqueName(store.certificates, name, null, 'HTTPS 证书');
    const dup = store.certificates.find(c => c.fingerprint === parsed.fingerprint);
    if (dup) throw new LinodeError(409, `相同的 HTTPS 证书已存在（${dup.name}），如需更新请使用“替换证书”`);
    const ts = iso(now());
    const rec = {
      id: `cert_${crypto.randomUUID()}`, name, description, accountIds, status: 'active',
      primaryDomain: parsed.primaryDomain, sans: parsed.sans, issuer: parsed.issuer,
      fingerprint: parsed.fingerprint, fingerprint256: parsed.fingerprint256, serialNumber: parsed.serialNumber,
      keyType: parsed.keyType, notBefore: parsed.notBefore, notAfter: parsed.notAfter, chainLength: parsed.chainLength,
      chainPem: parsed.chainPem, encryptedPrivateKey: encryptSecret(parsed.keyPem), keyVersion: 1, version: 1, versions: [],
      createdAt: ts, updatedAt: ts, createdBy: 'admin',
      history: [{ type: 'created', at: ts, by: 'admin', detail: `上传 v1${parsed.warnings.length ? ' · ' + parsed.warnings[0] : ''}` }],
    };
    store.certificates.unshift(rec); saveStore(store);
    return publicCertShape(rec, certUsage(rec.id, rec.version || 1), now());
  }
  function updateCertificate(id, body = {}) {
    const store = loadStore(); const rec = ensureCertExists(store, id);
    const name = body.name !== undefined ? validateName(body.name, '显示名称') : rec.name;
    ensureUniqueName(store.certificates, name, id, 'HTTPS 证书');
    if (body.description !== undefined) rec.description = validateDescription(body.description);
    if (body.accountIds !== undefined) rec.accountIds = normalizeAccounts(body.accountIds, rec.accountIds);
    rec.name = name; rec.updatedAt = iso(now()); pushHistory(rec, 'updated', '编辑信息');
    saveStore(store); return publicCertShape(rec, certUsage(id, rec.version || 1), now());
  }
  function setCertificateStatus(id, status) {
    if (!['active', 'disabled'].includes(status)) throw new LinodeError(400, '状态只能是 active 或 disabled');
    const store = loadStore(); const rec = ensureCertExists(store, id);
    if (rec.status !== status) { rec.status = status; rec.updatedAt = iso(now()); pushHistory(rec, status === 'active' ? 'enabled' : 'disabled', status === 'active' ? '重新启用' : '停用'); saveStore(store); }
    return publicCertShape(rec, certUsage(id, rec.version || 1), now());
  }
  function replaceCertificate(id, body = {}) {
    const store = loadStore(); const rec = ensureCertExists(store, id);
    const parsed = parseCertificateBundle(body, { trustedRoots: getTrustedRoots(), nowMs: now() });
    if (parsed.fingerprint === rec.fingerprint) throw new LinodeError(409, '新证书与当前版本相同，无需替换');
    const dup = store.certificates.find(c => c.id !== id && c.fingerprint === parsed.fingerprint);
    if (dup) throw new LinodeError(409, `新证书与已有证书「${dup.name}」相同，无需替换`);
    const ts = iso(now());
    (rec.versions ||= []).unshift({ version: rec.version || 1, notBefore: rec.notBefore, notAfter: rec.notAfter,
      chainPem: rec.chainPem, encryptedPrivateKey: rec.encryptedPrivateKey, keyVersion: rec.keyVersion || 1, replacedAt: ts });
    if (rec.versions.length > MAX_CERT_VERSIONS) rec.versions.length = MAX_CERT_VERSIONS;
    Object.assign(rec, {
      primaryDomain: parsed.primaryDomain, sans: parsed.sans, issuer: parsed.issuer, fingerprint: parsed.fingerprint,
      fingerprint256: parsed.fingerprint256, serialNumber: parsed.serialNumber, keyType: parsed.keyType,
      notBefore: parsed.notBefore, notAfter: parsed.notAfter, chainLength: parsed.chainLength,
      chainPem: parsed.chainPem, encryptedPrivateKey: encryptSecret(parsed.keyPem),
      version: (rec.version || 1) + 1, updatedAt: ts, keyVersion: (rec.keyVersion || 1) + 1,
    });
    pushHistory(rec, 'replaced', `生成 v${rec.version}；已引用的 LB 不会自动切换`);
    saveStore(store); return publicCertShape(rec, certUsage(id, rec.version || 1), now());
  }
  function deleteCertificate(id) {
    const store = loadStore(); ensureCertExists(store, id); const usage = certUsage(id);
    if (usage.total > 0) {
      const names = (usage.refs || []).map(r => r.label).filter(Boolean);
      throw new LinodeError(409, `该证书仍被 ${usage.total} 个监听引用${names.length ? '（' + names.join('、') + '）' : ''}，不能删除；可以先停用，或先解除引用。`);
    }
    store.certificates = store.certificates.filter(x => x.id !== id); saveStore(store); return { ok: true };
  }
  function certificateForAccount(id, accountId) {
    const store = loadStore(); const rec = ensureCertExists(store, id);
    return { rec, public: publicCertShape(rec, certUsage(id, rec.version || 1), now()) };
  }

  // ---------- lookups for boot + NodeBalancer services ----------
  /** Resolve platform SSH keys referenced by a host-create job. Public material only. */
  function resolveSshKeys(accountId, ids = []) {
    const store = loadStore(); const errors = []; const keys = [];
    for (const id of [...new Set(ids.map(String).filter(Boolean))]) {
      const k = store.sshKeys.find(x => x.id === id);
      if (!k) { errors.push(`SSH 公钥不存在（ID ${id}）`); continue; }
      if (k.status !== 'active') { errors.push(`SSH 公钥「${k.name}」已停用，不能用于新建`); continue; }
      if (!k.accountIds.includes(accountId)) { errors.push(`SSH 公钥「${k.name}」不适用于当前账号`); continue; }
      keys.push({ id: k.id, name: k.name, keyType: k.keyType, keyBits: k.keyBits, fingerprint: k.fingerprint,
        comment: k.comment || '', description: k.description || '', publicKey: k.publicKey });
    }
    return { ok: errors.length === 0, errors, keys };
  }
  function listSshForAccount(accountId, { activeOnly = true } = {}) {
    return loadStore().sshKeys.filter(k => k.accountIds.includes(accountId) && (!activeOnly || k.status === 'active'))
      .map(k => ({ id: k.id, name: k.name, keyType: k.keyType, keyBits: k.keyBits, fingerprint: k.fingerprint,
        description: k.description || '', comment: k.comment || '', status: k.status }));
  }
  /** Validate a certificate for deployment and decrypt its private key in memory. */
  function resolveCertificateForDeployment(accountId, certificateId) {
    const store = loadStore(); const errors = [];
    const rec = store.certificates.find(c => c.id === certificateId);
    if (!rec) return { ok: false, errors: ['请选择要使用的 HTTPS 证书'], certificate: null, chainPem: null, privateKeyPem: null };
    if (rec.status !== 'active') errors.push(`HTTPS 证书「${rec.name}」已停用，不能用于新建`);
    if (!rec.accountIds.includes(accountId)) errors.push(`HTTPS 证书「${rec.name}」不适用于当前账号`);
    const st = certState(rec, now());
    if (st === 'expired') errors.push(`HTTPS 证书「${rec.name}」已过期，不能用于新建`);
    let privateKeyPem = null;
    if (!errors.length) { try { privateKeyPem = decryptSecret(rec.encryptedPrivateKey); } catch (e) { errors.push(e.message); } }
    return { ok: errors.length === 0, errors, certificate: publicCertShape(rec, certUsage(rec.id, rec.version || 1), now()),
      chainPem: rec.chainPem, privateKeyPem };
  }

  return {
    files: { dataFile, keyFile },
    list, buildView, sshUsageMap,
    previewSshKey, createSshKey, updateSshKey, setSshKeyStatus, deleteSshKey,
    previewCertificate, createCertificate, updateCertificate, setCertificateStatus, replaceCertificate, deleteCertificate, certificateForAccount,
    resolveSshKeys, listSshForAccount, resolveCertificateForDeployment,
    certificateSslFingerprints,
    // exported for tests / other services
    _internals: { parseCertificateBundle, certState, encryptSecret, decryptSecret },
  };
}

export const credentialConstants = { EXPIRING_DAYS, MAX_SSH_KEY_BYTES, MAX_CERT_CHAIN_BYTES };
