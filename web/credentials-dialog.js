import { reactive, computed, watch, onMounted, onUnmounted } from 'vue';
import { api, store, toast, copyText, accountColor } from './common.js';
import { Icon } from './ui.js';

const MAX_SSH = 16 * 1024;
const MAX_CERT = 512 * 1024;
const MAX_KEY = 128 * 1024;

function u32(b, o) { return ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0; }
function readStr(b, o) {
  if (o + 4 > b.length) throw new Error('truncated');
  const n = u32(b, o); if (o + 4 + n > b.length) throw new Error('truncated');
  return { bytes: b.slice(o + 4, o + 4 + n), next: o + 4 + n };
}
function b64(bytes) { let s = ''; for (const x of bytes) s += String.fromCharCode(x); return btoa(s); }

// Client-side preview only; the server parses and validates the key again before saving.
async function parseSshClient(text) {
  const raw = String(text || '').trim();
  if (!raw) throw new Error('请粘贴或上传 SSH 公钥');
  if (raw.length > MAX_SSH) throw new Error('SSH 公钥文件过大（最多 16 KB）');
  if (/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(raw)) throw new Error('只能上传 SSH 公钥，不能上传私钥');
  if (/-----BEGIN [A-Z0-9 ]*PUBLIC KEY-----/.test(raw)) throw new Error('请上传 OpenSSH 公钥，不要上传 PEM 公钥');
  const lines = raw.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
  if (lines.length !== 1) throw new Error('一次只能上传一把 OpenSSH 公钥（应为一行文本）');
  if (/(^|\s)(sk-|cert-v01@openssh\.com)/.test(lines[0])) throw new Error('暂不支持 FIDO 安全密钥或 SSH 证书类型');
  const m = lines[0].match(/^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(?:256|384|521))[ \t]+([A-Za-z0-9+/]+={0,2})(?:[ \t]+(.+))?$/);
  if (!m) throw new Error('SSH 公钥格式不正确，应为“算法 公钥 Base64 [注释]”');
  const type = m[1], key64 = m[2], comment = (m[3] || '').trim();
  let bin;
  try { bin = atob(key64); } catch { throw new Error('SSH 公钥的 Base64 内容无效'); }
  const blob = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) blob[i] = bin.charCodeAt(i);
  let off = 0, bits = 0, curve = null;
  try {
    const t = readStr(blob, off); off = t.next;
    if (new TextDecoder().decode(t.bytes) !== type) throw new Error('type');
    if (type === 'ssh-ed25519') { const k = readStr(blob, off); off = k.next; if (k.bytes.length !== 32) throw new Error('len'); bits = 256; }
    else if (type.startsWith('ecdsa-sha2-')) {
      const c = readStr(blob, off); off = c.next; curve = new TextDecoder().decode(c.bytes);
      const k = readStr(blob, off); off = k.next;
      if (type.slice(-c.bytes.length) !== curve || k.bytes.length < 8 || k.bytes[0] !== 4) throw new Error('curve');
      bits = { nistp256: 256, nistp384: 384, nistp521: 521 }[curve] || 0;
    } else {
      const e = readStr(blob, off); off = e.next; const n = readStr(blob, off); off = n.next;
      let i = 0; while (i < n.bytes.length && n.bytes[i] === 0) i++;
      const hex = Array.from(n.bytes.slice(i), x => x.toString(16).padStart(2, '0')).join('');
      bits = hex ? (parseInt(hex[0], 16).toString(2).length + (hex.length - 1) * 4) : 0;
      if (bits < 2048) throw new Error('short-rsa');
    }
    if (off !== blob.length) throw new Error('trailing');
  } catch (e) {
    if (e.message === 'short-rsa') throw new Error('RSA 公钥长度至少需要 2048 位');
    throw new Error('SSH 公钥数据不完整或已损坏');
  }
  const normalized = `${type} ${key64}${comment ? ' ' + comment : ''}`;
  if (globalThis.crypto?.subtle) {
    const d = await crypto.subtle.digest('SHA-256', blob);
    const fingerprint = 'SHA256:' + b64(new Uint8Array(d)).replace(/=+$/, '');
    return { keyType: type, keyBits: bits, curve, comment, fingerprint, normalized };
  }
  // crypto.subtle is unavailable when the panel is opened over plain HTTP on a LAN IP.
  // In that case let the server compute the same preview (still only public key material).
  const preview = await api('/credentials/ssh-keys/preview', { method: 'POST', body: { publicKey: normalized } });
  return preview.key;
}

function dateText(iso) {
  if (!iso) return '—';
  const d = new Date(iso); if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' }).replaceAll('/', '-');
}
function nameFromDomain(d) {
  return String(d || 'certificate').toLowerCase().replace(/^\*\./, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 44) + '-cert';
}
function sliceFp(fp) {
  const s = String(fp || '');
  return s.length > 26 ? s.slice(0, 17) + '…' + s.slice(-6) : s;
}

export default {
  name: 'CredentialDialog',
  components: { Icon },
  setup() {
    const dlg = store.credentialDialog;
    const accounts = computed(() => store.accounts || []);
    const type = computed(() => dlg.type);
    const mode = computed(() => dlg.mode);
    const item = computed(() => dlg.item);

    const ssh = reactive({ name: '', description: '', accountIds: [], source: 'file', fileName: '', rawKey: '', parsed: null,
      parseError: '', saving: false, saveError: '', existing: null });
    const tls = reactive({ source: 'file', chainName: '', keyName: '', chainText: '', keyText: '', passphrase: '',
      preview: null, previewError: '', validating: false, saving: false, saveError: '', name: '', description: '', accountIds: [] });

    const title = computed(() => {
      if (type.value === 'ssh') return mode.value === 'edit' ? '编辑 SSH 公钥信息' : '上传 SSH 公钥';
      if (mode.value === 'edit') return '编辑 HTTPS 证书信息';
      if (mode.value === 'replace') return '替换 HTTPS 证书';
      return '上传 HTTPS 证书';
    });
    const subtitle = computed(() => {
      if (type.value === 'ssh') return mode.value === 'edit' ? '修改显示名称、适用账号与用途备注；指纹和公钥内容不会改变。' : '选择本机生成的 .pub 文件，或直接粘贴一行 OpenSSH 公钥。';
      if (mode.value === 'edit') return '修改显示名称、适用账号与用途备注；证书和私钥内容不会改变。';
      if (mode.value === 'replace') return '上传新的证书链与私钥。验证通过后生成新版本；已引用的负载均衡不会自动切换。';
      return '上传完整证书链与私钥。平台验证配对关系、签名和有效期后才会入库。';
    });
    const mkText = computed(() => type.value === 'ssh'
      ? (mode.value === 'edit' ? 'SSH PUBLIC KEY / EDIT' : 'SSH PUBLIC KEY / NEW CREDENTIAL')
      : (mode.value === 'replace' ? 'HTTPS CERTIFICATE / REPLACE' : mode.value === 'edit' ? 'HTTPS CERTIFICATE / EDIT' : 'HTTPS CERTIFICATE / NEW CREDENTIAL'));

    const sshExisting = computed(() => mode.value === 'edit' && type.value === 'ssh' ? item.value : null);
    const sshInfo = computed(() => sshExisting.value || ssh.parsed);
    const sshAlgTitle = computed(() => {
      const k = sshInfo.value; if (!k) return '';
      const t = String(k.keyType || '');
      if (t === 'ssh-ed25519') return 'ED25519';
      if (t === 'ssh-rsa') return 'RSA ' + (k.keyBits || '');
      if (t.startsWith('ecdsa-sha2-')) return 'ECDSA P-' + (k.curve === 'nistp521' ? '521' : k.curve === 'nistp384' ? '384' : '256');
      return t;
    });
    const sshCanSave = computed(() => !ssh.saving && !!ssh.name.trim() && ssh.accountIds.length > 0 && (mode.value === 'edit' || !!ssh.parsed));
    const tlsCanSave = computed(() => {
      if (tls.saving) return false;
      if (mode.value === 'edit') return !!tls.name.trim() && tls.accountIds.length > 0;
      if (!tls.preview) return false;
      if (mode.value === 'replace') return true;
      return !!tls.name.trim() && tls.accountIds.length > 0;
    });
    const primary = computed(() => tls.preview?.certificate || item.value || null);

    function allAccountIds() { return accounts.value.map(a => a.id); }
    function toggleAll(state) {
      state.accountIds = state.accountIds.length === accounts.value.length ? [] : allAccountIds();
    }
    function toggleAccount(state, id) {
      const i = state.accountIds.indexOf(id);
      if (i >= 0) state.accountIds.splice(i, 1); else state.accountIds.push(id);
    }

    function init() {
      ssh.saving = false; ssh.saveError = ''; ssh.parseError = ''; ssh.parsed = null; ssh.rawKey = ''; ssh.fileName = '';
      ssh.name = ''; ssh.description = ''; ssh.accountIds = allAccountIds(); ssh.source = 'file'; ssh.existing = null;
      Object.assign(tls, { source: 'file', chainName: '', keyName: '', chainText: '', keyText: '', passphrase: '',
        preview: null, previewError: '', validating: false, saving: false, saveError: '', name: '', description: '', accountIds: allAccountIds() });
      const it = dlg.item;
      if (mode.value === 'edit' && it) {
        ssh.name = it.name || ''; ssh.description = it.description || ''; ssh.accountIds = [...(it.accountIds || [])]; ssh.existing = it;
        tls.name = it.name || ''; tls.description = it.description || ''; tls.accountIds = [...(it.accountIds || [])];
      }
    }
    watch(() => [dlg.show, dlg.type, dlg.mode, dlg.item?.id], ([show]) => { if (show) init(); });

    function close() {
      if (ssh.saving || tls.saving) return;
      dlg.show = false;
    }
    function onKey(e) { if (e.key === 'Escape' && dlg.show) close(); }
    onMounted(() => window.addEventListener('keydown', onKey));
    onUnmounted(() => window.removeEventListener('keydown', onKey));

    async function onSshFile(e) {
      const file = e.target.files?.[0]; if (!file) return;
      ssh.fileName = file.name; ssh.source = 'file';
      if (file.size > MAX_SSH) { ssh.parsed = null; ssh.parseError = 'SSH 公钥文件过大（最多 16 KB）'; return; }
      try { ssh.rawKey = await file.text(); await parseSshNow(); }
      catch (err) { ssh.parsed = null; ssh.parseError = err.message || '读取文件失败'; }
      finally { try { e.target.value = ''; } catch {} }
    }
    function onSshDrop(e) {
      const file = e.dataTransfer?.files?.[0]; if (!file) return;
      ssh.fileName = file.name; ssh.source = 'file';
      file.text().then(t => { ssh.rawKey = t; return parseSshNow(); }).catch(err => { ssh.parsed = null; ssh.parseError = err.message || '读取文件失败'; });
    }
    async function parseSshNow() {
      ssh.parseError = '';
      if (!String(ssh.rawKey || '').trim()) { ssh.parsed = null; return; }
      try { ssh.parsed = await parseSshClient(ssh.rawKey); }
      catch (err) { ssh.parsed = null; ssh.parseError = err.message || '公钥格式不正确'; }
    }
    function onSshPaste() { parseSshNow(); }
    function resetSshPaste() { ssh.parseError = ''; ssh.parsed = null; if (ssh.rawKey) parseSshNow(); }

    async function saveSsh() {
      if (!sshCanSave.value) return;
      ssh.saving = true; ssh.saveError = '';
      try {
        let saved;
        if (mode.value === 'edit') {
          saved = await api(`/credentials/ssh-keys/${encodeURIComponent(item.value.id)}`, { method: 'PUT',
            body: { name: ssh.name.trim(), description: ssh.description.trim(), accountIds: [...ssh.accountIds] } });
        } else {
          saved = await api('/credentials/ssh-keys', { method: 'POST', body: { publicKey: ssh.parsed.normalized, name: ssh.name.trim(),
            description: ssh.description.trim(), accountIds: [...ssh.accountIds] } });
        }
        const cb = dlg.onSaved; ssh.saving = false; dlg.show = false;
        toast.push({ type: 'success', title: mode.value === 'edit' ? 'SSH 公钥已更新' : 'SSH 公钥已启用', desc: saved.key.name });
        if (typeof cb === 'function') await cb(saved.key);
      } catch (e) { ssh.saveError = e.message; ssh.saving = false; }
    }

    async function readTlsFile(e, kind) {
      const file = e.target.files?.[0]; if (!file) return;
      const limit = kind === 'chain' ? MAX_CERT : MAX_KEY;
      if (file.size > limit) { tls.preview = null; tls.previewError = `${kind === 'chain' ? '证书链' : '私钥'}文件过大（最多 ${kind === 'chain' ? 512 : 128} KB）`; return; }
      try {
        const txt = await file.text();
        if (kind === 'chain') { tls.chainText = txt; tls.chainName = file.name; }
        else { tls.keyText = txt; tls.keyName = file.name; }
        resetTlsPreview();
      } catch (err) { tls.previewError = '读取文件失败'; }
      finally { try { e.target.value = ''; } catch {} }
    }
    function resetTlsPreview() { tls.preview = null; tls.previewError = ''; }
    async function validateTls() {
      tls.previewError = '';
      if (!String(tls.chainText || '').trim()) { tls.previewError = '请先上传或粘贴完整证书链（fullchain）'; return; }
      if (!String(tls.keyText || '').trim()) { tls.previewError = '请先上传或粘贴私钥'; return; }
      tls.validating = true;
      try {
        const r = await api('/credentials/certificates/preview', { method: 'POST', body: { certificateChain: tls.chainText, privateKey: tls.keyText, passphrase: tls.passphrase || undefined } });
        tls.preview = r;
        if (mode.value === 'create' && !tls.name.trim()) tls.name = nameFromDomain(r.certificate.primaryDomain);
      } catch (e) { tls.preview = null; tls.previewError = e.message; }
      finally { tls.validating = false; }
    }
    async function saveTls() {
      if (!tlsCanSave.value) return;
      tls.saving = true; tls.saveError = '';
      try {
        let saved;
        if (mode.value === 'edit') {
          saved = await api(`/credentials/certificates/${encodeURIComponent(item.value.id)}`, { method: 'PUT', body: { name: tls.name.trim(), description: tls.description.trim(), accountIds: [...tls.accountIds] } });
        } else if (mode.value === 'replace') {
          saved = await api(`/credentials/certificates/${encodeURIComponent(item.value.id)}/replace`, { method: 'POST', body: { certificateChain: tls.chainText, privateKey: tls.keyText, passphrase: tls.passphrase || undefined } });
        } else {
          saved = await api('/credentials/certificates', { method: 'POST', body: { certificateChain: tls.chainText, privateKey: tls.keyText, passphrase: tls.passphrase || undefined,
            name: tls.name.trim(), description: tls.description.trim(), accountIds: [...tls.accountIds] } });
        }
        const cb = dlg.onSaved; tls.saving = false; dlg.show = false;
        toast.push({ type: 'success', title: mode.value === 'edit' ? 'HTTPS 证书信息已更新' : mode.value === 'replace' ? '证书已替换' : 'HTTPS 证书已启用',
          desc: mode.value === 'replace' ? `已生成 v${saved.certificate.version}；已有负载均衡不会自动切换` : saved.certificate.name });
        if (typeof cb === 'function') await cb(saved.certificate);
      } catch (e) { tls.saveError = e.message; tls.saving = false; }
    }
    async function copyValue(v) { await copyText(v); }

    return { dlg, accounts, type, mode, item, title, subtitle, mkText, ssh, tls, sshExisting, sshInfo, sshAlgTitle, sshCanSave, tlsCanSave, primary,
      accountColor, close, toggleAll, toggleAccount, onSshFile, onSshDrop, onSshPaste, resetSshPaste, parseSshNow, saveSsh, readTlsFile, resetTlsPreview, validateTls, saveTls, copyValue,
      dateText, sliceFp };
  },
  template: `
<Teleport to="body">
  <div v-if="dlg.show" class="cred-modal-mask" @mousedown.self="close">
    <section class="cred-modal" :class="[type, mode]" role="dialog" aria-modal="true" :aria-label="title">
      <div class="cm-head">
        <span class="cm-micon" :class="type"><Icon :name="type === 'ssh' ? 'key' : 'cert'" /></span>
        <div class="cm-headcopy"><div class="cm-mk"><i></i>{{ mkText }}</div><h2>{{ title }}</h2><p>{{ subtitle }}</p></div>
        <button class="cm-x" type="button" title="关闭" @click="close"><Icon name="x" size="s" /></button>
      </div>

      <!-- SSH create / edit -->
      <template v-if="type === 'ssh'">
        <div class="cm-sshbody">
          <div class="cm-left">
            <template v-if="mode !== 'edit'">
              <div class="cm-sourcetabs"><button type="button" :class="{ on: ssh.source === 'file' }" @click="ssh.source = 'file'">上传 .pub 文件</button><button type="button" :class="{ on: ssh.source === 'paste' }" @click="ssh.source = 'paste'; resetSshPaste()">粘贴公钥</button><span>仅接受公钥，不读取私钥文件</span></div>
              <template v-if="ssh.source === 'file'">
                <div class="cm-dropfile" :class="{ loaded: ssh.parsed, bad: ssh.parseError }" @dragover.prevent @drop.prevent="onSshDrop">
                  <span class="cm-ficon"><Icon :name="ssh.parsed ? 'file' : 'upload'" /></span>
                  <div class="cm-fmeta"><b>{{ ssh.parseError ? '这个文件不可用' : ssh.parsed ? ssh.fileName : '拖入 .pub 文件，或点击选择' }}</b><small v-if="ssh.parsed">OpenSSH 公钥 · 已读取</small><small v-else-if="ssh.parseError">{{ ssh.parseError }}</small><small v-else>支持单个 OpenSSH 公钥 · 最大 16 KB</small></div>
                  <label class="cm-filebtn"><input type="file" accept=".pub,.txt,text/plain" @change="onSshFile" /><span>{{ ssh.parsed ? '更换文件' : '选择文件' }}</span></label>
                </div>
              </template>
              <template v-else>
                <div class="cm-pastebox" :class="{ bad: ssh.parseError }">
                  <textarea v-model="ssh.rawKey" spellcheck="false" placeholder="ssh-ed25519 AAAA… ops@lumen" @input="onSshPaste"></textarea>
                  <div><span v-if="ssh.parseError" class="cm-errline">{{ ssh.parseError }}</span><span v-else-if="ssh.parsed" class="cm-okline">✓ 格式有效</span><span v-else>只粘贴一行 OpenSSH 公钥（不是私钥）</span><span class="mono">OPENSSH</span></div>
                </div>
              </template>
            </template>
            <div v-else class="cm-existing">
              <span class="cm-ficon"><Icon name="key" /></span>
              <div><b>{{ sshExisting?.name }}</b><small class="mono">{{ sliceFp(sshExisting?.fingerprint) }} · {{ sshExisting?.keyType }}</small></div>
            </div>
            <div class="cm-frow">
              <div class="cm-field"><label>显示名称 <em>必填</em></label><div class="cm-inp"><input v-model="ssh.name" maxlength="64" placeholder="例如 ops-team" /><span>{{ ssh.name.length }} / 64</span></div><small>仅在平台内显示，不会写入服务器。</small></div>
              <div class="cm-field"><label>用途备注 <span>可选</span></label><div class="cm-inp"><input v-model="ssh.description" maxlength="200" placeholder="这把密钥用于什么？" /><span>{{ ssh.description.length }} / 200</span></div></div>
            </div>
            <div class="cm-field"><label>适用账号 <em>必填</em><span>只在这些账号创建主机时可选</span></label>
              <div class="cm-acctchips"><button type="button" class="cm-acctchip" :class="{ on: ssh.accountIds.length === accounts.length }" @click="toggleAll(ssh)">全部账号</button><button v-for="a in accounts" :key="a.id" type="button" class="cm-acctchip" :class="{ on: ssh.accountIds.includes(a.id) }" @click="toggleAccount(ssh, a.id)"><i :style="{ background: accountColor(a.id) }"></i>{{ a.name }}</button></div>
            </div>
            <template v-if="mode !== 'edit'">
              <div class="cm-keyline" v-if="sshInfo"><span class="kp-label">PUBLIC KEY</span><span class="kp-val">{{ sshInfo.normalized || sshInfo.publicKey }}</span><button type="button" class="kp-copy" @click="copyValue(sshInfo.normalized || sshInfo.publicKey)">复制</button></div>
              <div class="cm-secure"><Icon name="lock" size="s" /><div><b>只保存公钥，不接受私钥。</b><span>请勿上传 id_ed25519 等私钥文件。平台不会索取、保存或回显私钥；上传后仍可复制完整公钥。</span></div></div>
            </template>
          </div>
          <aside class="cm-inspector">
            <div class="ih"><span class="live"><i></i>{{ sshInfo ? '公钥解析成功' : '等待公钥' }}</span><span class="mono">OPENSSH · v1</span></div>
            <h3>{{ sshInfo ? '已识别的公钥' : '解析结果会显示在这里' }}</h3>
            <template v-if="sshInfo">
              <div class="algo-big">{{ sshAlgTitle }}<span>{{ sshInfo.keyBits }} bit{{ sshInfo.curve ? ' · ' + sshInfo.curve : '' }}</span></div>
              <div class="fpbox"><small>SHA256 FINGERPRINT</small><code>{{ sshInfo.fingerprint }}</code></div>
              <div class="ilist"><div><span>注释</span><b class="mono">{{ sshInfo.comment || '—' }}</b></div><div><span>公钥格式</span><b>OpenSSH Public Key</b></div><div><span>可用账号</span><b>{{ ssh.accountIds.length }} 个账号</b></div></div>
              <div class="ichecks"><span><i>✓</i>公钥格式正确，可被 OpenSSH 读取</span><span><i>✓</i>加密算法受支持，长度充足</span><span><i>✓</i>保存时服务端会再次校验指纹</span></div>
            </template>
            <template v-else><div class="cm-inspector-empty"><Icon :name="ssh.parseError ? 'alert' : 'upload'" size="l" /><b>{{ ssh.parseError ? '暂时无法识别这把公钥' : '上传或粘贴公钥后自动解析' }}</b><span>{{ ssh.parseError || '这里会显示算法、位宽、SHA-256 指纹与注释。' }}</span></div></template>
            <p class="ifoot"><i></i>保存后即可在创建主机时选择</p>
          </aside>
        </div>
        <div class="cm-foot"><span class="cm-tip"><Icon name="lock" size="xs" />上传后可随时停用；不会影响已经运行的主机。</span><div class="cm-acts"><span v-if="ssh.saveError" class="cm-saveerr">{{ ssh.saveError }}</span><button type="button" class="cmbtn cancel" @click="close">取消</button><button type="button" class="cmbtn primary" :disabled="!sshCanSave" @click="saveSsh"><span v-if="ssh.saving" class="spin-ring"></span><Icon v-else :name="mode === 'edit' ? 'check' : 'upload'" size="xs" />{{ ssh.saving ? '保存中…' : mode === 'edit' ? '保存修改' : '上传并启用' }}</button></div></div>
      </template>

      <!-- HTTPS certificate: create / replace / edit -->
      <template v-else>
        <div v-if="mode !== 'edit'" class="cm-stepper"><span class="st" :class="tls.preview ? 'done' : 'on'"><i>{{ tls.preview ? '✓' : '01' }}</i>上传文件</span><span class="stline"></span><span class="st" :class="{ on: !tls.preview, done: !!tls.preview }"><i>02</i>验证与信息</span><span class="stline"></span><span class="st" :class="{ on: !!tls.preview }"><i>03</i>保存并启用</span></div>
        <div v-if="mode === 'edit'" class="cm-editcert">
          <div class="cm-existing"><span class="cm-ficon"><Icon name="cert" /></span><div><b>{{ item?.name }}</b><small class="mono">{{ item?.primaryDomain }} · {{ item?.issuer }} · 剩余 {{ item?.daysLeft }} 天</small></div></div>
          <div class="cm-editfields">
            <div class="cm-field"><label>显示名称 <em>必填</em></label><div class="cm-inp"><input v-model="tls.name" maxlength="64" /><span>{{ tls.name.length }} / 64</span></div></div>
            <div class="cm-field"><label>用途备注 <span>可选</span></label><div class="cm-inp"><input v-model="tls.description" maxlength="200" placeholder="这把证书用于哪些服务？" /><span>{{ tls.description.length }} / 200</span></div></div>
            <div class="cm-field"><label>适用账号 <em>必填</em></label><div class="cm-acctchips"><button v-for="a in accounts" :key="a.id" type="button" class="cm-acctchip" :class="{ on: tls.accountIds.includes(a.id) }" @click="toggleAccount(tls, a.id)"><i :style="{ background: accountColor(a.id) }"></i>{{ a.name }}</button></div></div>
          </div>
        </div>
        <div v-else class="cm-tlsbody">
          <div class="cm-tlsleft">
            <div class="cm-sourcetabs"><button type="button" :class="{ on: tls.source === 'file' }" @click="tls.source = 'file'">上传文件</button><button type="button" :class="{ on: tls.source === 'paste' }" @click="tls.source = 'paste'; resetTlsPreview()">粘贴 PEM</button><span>支持 PEM / CRT / KEY · 单文件 ≤ 512 KB</span></div>
            <template v-if="tls.source === 'file'">
              <div class="cm-tfile" :class="{ keyfile: true, bad: tls.previewError && !tls.chainName }">
                <span class="cm-ficon"><Icon name="cert" /></span><div class="cm-fmeta"><b>完整证书链 <span>{{ tls.chainName || 'fullchain.pem / .crt' }}</span></b><small>{{ tls.chainText ? '内容已读取，等待验证' : '服务器证书放最前，其后是中间证书' }}</small></div>
                <label class="cm-filebtn"><input type="file" accept=".pem,.crt,.cer,.txt" @change="readTlsFile($event, 'chain')" /><span>{{ tls.chainName ? '更换' : '选择文件' }}</span></label>
              </div>
              <div class="cm-tfile keyfile">
                <span class="cm-ficon"><Icon name="key" /></span><div class="cm-fmeta"><b>私钥文件 <span>{{ tls.keyName || 'private.key' }}</span></b><small>{{ tls.keyText ? '内容已读取；仅提交到服务端用于验证与加密' : '与证书配对的私钥；平台不会在页面回显' }}</small></div>
                <label class="cm-filebtn"><input type="file" accept=".key,.pem,.txt" @change="readTlsFile($event, 'key')" /><span>{{ tls.keyName ? '更换' : '选择文件' }}</span></label>
              </div>
            </template>
            <template v-else>
              <div class="cm-pastegrid">
                <div class="cm-pastebox"><label>完整证书链</label><textarea v-model="tls.chainText" spellcheck="false" placeholder="-----BEGIN CERTIFICATE-----&#10;…服务器证书 + 中间证书…&#10;-----END CERTIFICATE-----" @input="resetTlsPreview"></textarea></div>
                <div class="cm-pastebox"><label>私钥</label><textarea v-model="tls.keyText" spellcheck="false" placeholder="-----BEGIN PRIVATE KEY-----&#10;…&#10;-----END PRIVATE KEY-----" @input="resetTlsPreview"></textarea></div>
              </div>
            </template>
            <div class="cm-field cm-pass"><label>私钥密码 <span>可选 · 仅用于本次验证与解密，不会保存</span></label><div class="cm-inp"><Icon name="lock" size="xs" /><input type="password" v-model="tls.passphrase" autocomplete="new-password" placeholder="如私钥已加密，请在此输入密码" @input="resetTlsPreview" /></div></div>
            <div v-if="tls.previewError" class="cm-badbox"><Icon name="alert" size="s" /><span>{{ tls.previewError }}</span></div>
            <div v-if="!tls.preview" class="cm-verifyrow"><button type="button" class="cmbtn primary verifybtn" :disabled="tls.validating || !tls.chainText.trim() || !tls.keyText.trim()" @click="validateTls"><span v-if="tls.validating" class="spin-ring"></span><Icon v-else name="shield" size="xs" />{{ tls.validating ? '正在验证证书链…' : '验证证书与私钥' }}</button><span>验证配对、证书链与有效期；不会保存任何内容。</span></div>
            <template v-else>
              <div class="cm-verify"><span class="vcheck"><Icon name="check" size="xs" /></span><div><b>验证通过，证书与私钥配对</b><small>签名有效、证书链完整，且证书当前在有效期内。</small></div><span class="vbadge">X.509 · CHAIN {{ tls.preview.certificate.chainLength }}</span></div>
              <div class="cm-domainline"><span class="dl">匹配域名</span><span v-for="d in tls.preview.certificate.sans" :key="d" class="dtag">{{ d }}</span><span class="san">SAN · {{ tls.preview.certificate.sans.length }} 个名称</span></div>
              <div v-for="(w, wi) in tls.preview.warnings" :key="wi" class="cm-warnline"><Icon name="alert" size="xs" />{{ w }}</div>
              <div v-if="mode === 'create'" class="cm-frow">
                <div class="cm-field"><label>显示名称 <em>必填</em></label><div class="cm-inp"><input v-model="tls.name" maxlength="64" placeholder="例如 api-prod-2027" /><span>{{ tls.name.length }} / 64</span></div></div>
                <div class="cm-field"><label>适用账号 <em>必填</em></label><div class="cm-acctchips compact"><button v-for="a in accounts" :key="a.id" type="button" class="cm-acctchip" :class="{ on: tls.accountIds.includes(a.id) }" @click="toggleAccount(tls, a.id)"><i :style="{ background: accountColor(a.id) }"></i>{{ a.name }}</button></div></div>
              </div>
              <div v-if="mode === 'create'" class="cm-field cm-desc"><label>用途备注 <span>可选</span></label><div class="cm-inp"><input v-model="tls.description" maxlength="200" placeholder="例如：生产环境通配符证书，2027 年续期" /><span>{{ tls.description.length }} / 200</span></div></div>
              <div v-else class="cm-replace-note"><Icon name="info" size="xs" /><span>将生成 <b>v{{ (item?.version || 1) + 1 }}</b>；旧版本保留在服务端供回滚。已引用的负载均衡不会自动切换，本页也不会修改它们的监听配置。</span></div>
            </template>
          </div>
          <aside class="cm-profile">
            <div class="ph"><span class="mono">CERTIFICATE PROFILE</span><span v-if="tls.preview" class="good"><i></i>验证通过</span><span v-else class="wait">待验证</span></div>
            <template v-if="primary">
              <h3>{{ primary.primaryDomain }}</h3>
              <div class="pissuer">{{ primary.issuer }} · {{ primary.keyType }}</div>
              <div class="pdivider"></div>
              <div class="pgrid"><div><small>VALID UNTIL</small><b class="mono">{{ dateText(primary.notAfter) }}</b></div><div><small>DAYS LEFT</small><b class="good">{{ primary.daysLeft }} 天</b></div><div><small>CERT CHAIN</small><b>{{ primary.chainLength }} 张 · 完整</b></div><div><small>KEY MATCH</small><b class="good">配对成功</b></div><div><small>SERIAL NO.</small><b class="mono">{{ sliceFp(primary.serialNumber) }}</b></div><div><small>FINGERPRINT</small><b class="mono">{{ sliceFp(primary.fingerprint) }}</b></div></div>
              <div class="pchecks"><span><i>✓</i>覆盖 {{ primary.sans.length }} 个域名</span><span><i>✓</i>根证书受信任</span><span><i>✓</i>链长度 {{ primary.chainLength }}</span><span><i>✓</i>私钥可解密</span></div>
              <div class="pdomainlist"><small>INCLUDED DOMAINS</small><span v-for="d in primary.sans" :key="d">{{ d }}</span></div>
              <p class="pfoot"><i></i>保存后即可在创建负载均衡的 HTTPS 监听中选择</p>
            </template>
            <div v-else class="cm-profile-empty"><Icon name="cert" size="l" /><b>等待证书与私钥</b><span>上传完整证书链和私钥并点击“验证”，这里会显示域名、签发机构、有效期与指纹。</span></div>
          </aside>
        </div>
        <div class="cm-foot"><span class="cm-tip"><Icon name="lock" size="xs" />私钥将以 AES-256-GCM 加密保存；保存后不再回显，不支持下载或导出。</span><div class="cm-acts"><span v-if="tls.saveError" class="cm-saveerr">{{ tls.saveError }}</span><button type="button" class="cmbtn cancel" @click="close">取消</button><button type="button" class="cmbtn primary" :disabled="!tlsCanSave" @click="saveTls"><span v-if="tls.saving" class="spin-ring"></span><Icon v-else :name="mode === 'edit' ? 'check' : 'lock'" size="xs" />{{ tls.saving ? '保存中…' : mode === 'edit' ? '保存修改' : mode === 'replace' ? '验证通过，替换证书' : '保存并启用' }}</button></div></div>
      </template>
    </section>
  </div>
</Teleport>`,
};
