// Full-page Domain workbench: create master / create slave / import from AXFR.
// Opened from the Domain list header (or the empty state). Submits the real
// /api/domains and /api/domains/import endpoints and hands the result back to
// the list view, which refreshes the store and opens the new domain detail.
import { reactive, ref, computed, watch, nextTick, onMounted, onUnmounted } from 'vue';
import { api, store, canWrite, accountColor, copyText } from './common.js';
import { Icon, Pill } from './ui.js';
import { normalizeTags, FW_TAGS_MAX } from './firewall.js';

export const NS_HOSTS = ['ns1.linode.com', 'ns2.linode.com', 'ns3.linode.com', 'ns4.linode.com', 'ns5.linode.com'];
export const AXFR_SOURCES = ['96.126.114.97', '96.126.114.98', '2600:3c00::5e', '2600:3c00::5f'];
export const NS_GUIDE_URL = 'https://techdocs.akamai.com/cloud-computing/docs/configure-your-domains-authoritative-name-servers';
export const AXFR_GUIDE_URL = 'https://techdocs.akamai.com/cloud-computing/docs/incoming-dns-zone-transfers';

// Timer values accepted by the Linode Domains API. 0 means "use the API defaults".
export const DOMAIN_TTLS = [0, 30, 120, 300, 3600, 7200, 14400, 28800, 57600, 86400, 172800, 345600, 604800, 1209600, 2419200];
export const TIMER_DEFAULTS = { ttl_sec: 86400, refresh_sec: 14400, retry_sec: 14400, expire_sec: 1209600 };
const TTL_UNITS = {
  30: '30 秒', 120: '2 分钟', 300: '5 分钟', 3600: '1 小时', 7200: '2 小时', 14400: '4 小时',
  28800: '8 小时', 57600: '16 小时', 86400: '24 小时', 172800: '2 天', 345600: '4 天',
  604800: '7 天', 1209600: '14 天', 2419200: '28 天',
};
export const ttlUnit = sec => TTL_UNITS[Number(sec)] || (Number(sec) ? Number(sec) + 's' : '默认');
export const timerLabel = (field, sec) => {
  const n = Number(sec);
  if (!n) return '默认 · ' + ttlUnit(TIMER_DEFAULTS[field]) + '（' + TIMER_DEFAULTS[field] + 's）';
  return ttlUnit(n) + '（' + n + 's）';
};
export const timerOptions = (current, field = 'ttl_sec') => {
  const list = [...DOMAIN_TTLS];
  const cur = Number(current ?? 0);
  if (!list.includes(cur)) list.push(cur);
  return list.map(v => ({ value: v, label: timerLabel(field, v) }));
};

// Same shapes as the server-side validators (server/domains.js) so obvious mistakes
// are caught before a round trip; Linode remains authoritative.
const DOMAIN_RE = /^(?=.{1,253}$)(?:[a-zA-Z0-9_](?:[a-zA-Z0-9_-]{0,61}[a-zA-Z0-9_])?\.)+(?:[a-zA-Z]{2,63}|xn--[a-zA-Z0-9-]{2,59})$/;
const HOST_LABEL_RE = /^[A-Za-z0-9_*](?:[A-Za-z0-9_*-]{0,61}[A-Za-z0-9_*])?$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const trim = v => String(v == null ? '' : v).trim();
export const normalizeDomainInput = v => trim(v).toLowerCase();
export const isValidDomainName = v => {
  const s = normalizeDomainInput(v);
  return s.length > 0 && s.length <= 253 && DOMAIN_RE.test(s);
};
const isIPv4 = s => {
  const p = String(s).split('.');
  return p.length === 4 && p.every(x => /^(0|[1-9]\d{0,2})$/.test(x) && Number(x) <= 255);
};
const isIPv6 = s => {
  const t = String(s);
  if (!/^[0-9a-fA-F:]+$/.test(t) || t.indexOf(':') < 0) return false;
  const parts = t.split('::');
  if (parts.length > 2) return false;
  const seg = p => (p ? p.split(':') : []);
  const a = seg(parts[0]), b = parts.length === 2 ? seg(parts[1]) : [];
  const ok = g => /^[0-9a-fA-F]{1,4}$/.test(g);
  if (parts.length === 1) return a.length === 8 && a.every(ok);
  return a.length + b.length < 8 && a.every(ok) && b.every(ok);
};
export const isIpAddress = s => isIPv4(s) || isIPv6(s);
const isHostname = (value, { allowSingleLabel = false, allowWildcard = false } = {}) => {
  let s = trim(value);
  if (!s) return false;
  if (s.endsWith('.')) s = s.slice(0, -1);
  if (!s || s.length > 253) return false;
  if (s.startsWith('*.')) { if (!allowWildcard) return false; s = s.slice(2); }
  if (s.startsWith('*') || s.endsWith('*')) return false;
  const parts = s.split('.');
  if (!allowSingleLabel && parts.length < 2) return false;
  return parts.every(p => p.length > 0 && p.length <= 63 && HOST_LABEL_RE.test(p));
};

const TABS = [
  { value: 'master', label: '新建主域', en: 'MASTER', icon: 'plus' },
  { value: 'slave', label: '创建从域', en: 'SLAVE', icon: 'network' },
  { value: 'import', label: '从 AXFR 导入', en: 'IMPORT', icon: 'download' },
];
const FIELD_IDS = {
  accountId: 'dom-wb-account',
  domain: 'dom-wb-domain',
  soa_email: 'dom-wb-soa',
  master_ips: 'dom-wb-master',
  remote_nameserver: 'dom-wb-remote',
  ttl_sec: 'dom-wb-ttl',
  refresh_sec: 'dom-wb-refresh',
  retry_sec: 'dom-wb-retry',
  expire_sec: 'dom-wb-expire',
  description: 'dom-wb-desc',
  axfr_ips: 'dom-wb-axfr',
  tags: 'dom-wb-tag',
};

export default {
  name: 'DomainWorkbench',
  props: { open: Boolean, mode: { type: String, default: 'master' } },
  emits: ['close', 'created'],
  components: { Icon, Pill },
  template: `
<Teleport to="body">
<Transition name="fade">
<div v-if="open" class="lbcreate-overlay dom-work" role="dialog" aria-modal="true" :aria-label="headTitle">
  <div class="dom-wb">
    <header class="dom-wb-head">
      <div class="dom-wb-headcopy">
        <div class="eyebrow"><i></i>LINODE<span class="slash">/</span><span class="cn">网络 · 域名</span><span class="slash">/</span><span>{{ crumbTail }}</span></div>
        <h1>{{ headTitle }}</h1>
        <p>{{ headSub }}</p>
      </div>
      <div class="dom-wb-headright">
        <div class="dom-wb-draft" :class="{ dirty: dirty }"><i></i>{{ dirty ? '草稿 · 未提交' : '新草稿 · 未提交' }}</div>
        <button type="button" class="btn dom-wb-cancel" :disabled="submitting" @click="requestClose"><Icon name="x" size="xs" />取消</button>
      </div>
    </header>
    <div class="dom-wb-tabs" role="tablist" aria-label="域名创建方式">
      <button v-for="t in tabs" :key="t.value" type="button" role="tab" :aria-selected="tab === t.value ? 'true' : 'false'" class="dom-wb-tab" :class="{ on: tab === t.value }" :disabled="submitting" @click="switchTab(t.value)">
        <Icon :name="t.icon" size="s" /><span>{{ t.label }}</span><small>{{ t.en }}</small>
      </button>
    </div>

    <div v-if="error" class="alert r dom-wb-error" role="alert">
      <Icon name="alert" size="s" />
      <div><div>{{ error }}</div>
        <div v-if="errorStatus === 403" class="dom-errhint">域名写操作还需要 IAM 角色：创建域名 / 记录需要 <b>account_domain_creator</b>，更新 / 删除 / 克隆 / 导入需要 <b>domain_admin</b>。Token 具备 domains:read_write 并不代表已获得该角色。</div>
      </div>
    </div>
    <div v-if="!writableAccounts.length" class="alert o dom-wb-alert" role="alert"><Icon name="lock" size="s" /><span>没有具备域名读写权限（domains:read_write）的账号。请先为 Token 授予 domains:read_write；只读账号仍可查看域名，但不能创建或导入。</span></div>
    <div v-if="tab !== 'import' && readonlyAccounts.length" class="dom-wb-rohint"><Icon name="lock" size="xs" /><span>只读账号（{{ readonlyNames }}）没有 domains:read_write，不能创建或编辑域名；仍可查看该账号已有的域名。</span></div>

    <div class="dom-wb-grid">
      <div class="dom-wb-flow">

        <!-- ============ 01 · master / slave: account + domain ============ -->
        <section v-if="tab !== 'import'" class="dom-wb-sec">
          <div class="dom-sechead">
            <span class="dom-stepno">01</span>
            <div class="dom-secmeta"><h2>归属与域名</h2><span>{{ tab === 'master' ? '填写你拥有并准备委托给 Linode 的根域名' : '填写从域根域名；主服务器地址在下一步填写' }}</span></div>
            <span class="sp"></span>
            <span class="dom-secright">创建后域名不可更改</span>
          </div>
          <div class="dom-field" :class="{ bad: showErr('accountId') }">
            <label>归属账号 <em>*</em></label>
            <div class="dom-acct-grid" role="radiogroup" aria-label="归属账号">
              <button v-for="a in store.accounts" :key="a.id" type="button" class="dom-acct" :class="{ on: form.accountId === a.id, dis: !canAccount(a) || submitting }" role="radio" :aria-checked="form.accountId === a.id ? 'true' : 'false'" :disabled="submitting || !canAccount(a)" @click="pickAccount(a.id)">
                <span class="dom-acct-av" :style="{ background: accountColor(a.id) }">{{ (a.name || '?')[0] }}</span>
                <span class="dom-acct-copy"><b>{{ a.name }}</b><small>{{ a.email || a.username || a.id }}</small></span>
                <span v-if="canAccount(a)" class="dom-radio"></span>
                <span v-else class="dom-acct-lock"><Icon name="lock" size="xs" />只读</span>
              </button>
            </div>
            <div v-if="showErr('accountId')" class="hint err"><Icon name="alert" size="xs" />{{ check.fields.accountId }}</div>
            <div v-else-if="readonlyAccounts.length" class="hint">只读账号没有 domains:read_write，不能创建或编辑域名，但可作为查看上下文保留。</div>
          </div>
          <div class="dom-field">
            <label for="dom-wb-domain">根域名 <em>*</em></label>
            <div class="dom-domainline">
              <div class="input dom-domaininput" :class="{ err: showErr('domain') }">
                <input id="dom-wb-domain" v-model="form.domain" :disabled="submitting" maxlength="253" autocomplete="off" spellcheck="false" placeholder="例如 gateway.example" @blur="touch('domain')" />
                <span class="dom-authtag">AUTHORITATIVE</span>
              </div>
              <span class="dom-counter" :class="{ over: form.domain.length > 253 }">{{ form.domain.length }} / 253</span>
            </div>
            <div v-if="showErr('domain')" class="hint err"><Icon name="alert" size="xs" />{{ check.fields.domain }}</div>
            <div v-else class="hint">只填写根域名（例：example.com）；不要带协议、路径、端口或 www。域名全局唯一，由 Linode API 在提交时校验。</div>
            <div class="dom-example"><Icon name="globe" size="xs" /><span>示例记录预览</span><b class="mono">www.{{ domainPreview }}</b><span>→</span><span class="chip">待添加 A 记录</span></div>
          </div>
        </section>

        <!-- ============ 02 · master: SOA + cache ============ -->
        <section v-if="tab === 'master'" class="dom-wb-sec">
          <div class="dom-sechead">
            <span class="dom-stepno">02</span>
            <div class="dom-secmeta"><h2>SOA 与缓存参数</h2><span>主域必须提供 SOA 邮箱；TTL 与计时使用 API 的合法档位</span></div>
            <span class="sp"></span>
            <span class="dom-secright">可在创建后调整</span>
          </div>
          <div class="dom-formgrid two">
            <div class="dom-field">
              <label for="dom-wb-soa">SOA 邮箱 <em>*</em></label>
              <div class="input" :class="{ err: showErr('soa_email') }"><input id="dom-wb-soa" v-model="form.soa_email" :disabled="submitting" autocomplete="off" spellcheck="false" placeholder="hostmaster@example.com" @blur="touch('soa_email')" /></div>
              <div v-if="showErr('soa_email')" class="hint err"><Icon name="alert" size="xs" />{{ check.fields.soa_email }}</div>
              <div v-else class="hint">Start of Authority 邮箱，用于接收 DNS 相关通知；不会自动创建邮箱。</div>
            </div>
            <div class="dom-field">
              <label for="dom-wb-ttl">默认 TTL <em>*</em></label>
              <div class="dom-select" :class="{ err: showErr('ttl_sec') }">
                <select id="dom-wb-ttl" v-model.number="form.ttl_sec" :disabled="submitting"><option v-for="o in ttlOptions" :key="o.value" :value="o.value">{{ o.label }}</option></select>
                <Icon name="chev" size="xs" />
              </div>
              <div class="hint">0 等价 86400s；未单独指定 TTL 的记录跟随此值。</div>
            </div>
          </div>
          <div class="dom-formgrid four">
            <div class="dom-field">
              <label for="dom-wb-refresh">Refresh 间隔</label>
              <div class="dom-select"><select id="dom-wb-refresh" v-model.number="form.refresh_sec" :disabled="submitting"><option v-for="o in timerOpts.refresh_sec" :key="o.value" :value="o.value">{{ o.label }}</option></select><Icon name="chev" size="xs" /></div>
            </div>
            <div class="dom-field">
              <label for="dom-wb-retry">Retry 间隔</label>
              <div class="dom-select"><select id="dom-wb-retry" v-model.number="form.retry_sec" :disabled="submitting"><option v-for="o in timerOpts.retry_sec" :key="o.value" :value="o.value">{{ o.label }}</option></select><Icon name="chev" size="xs" /></div>
            </div>
            <div class="dom-field">
              <label for="dom-wb-expire">Expire 过期时间</label>
              <div class="dom-select"><select id="dom-wb-expire" v-model.number="form.expire_sec" :disabled="submitting"><option v-for="o in timerOpts.expire_sec" :key="o.value" :value="o.value">{{ o.label }}</option></select><Icon name="chev" size="xs" /></div>
            </div>
            <div class="dom-field dom-field-note">
              <div class="dom-inlinehint"><Icon name="info" size="xs" /><span>0 使用默认值：Refresh / Retry 14400s，Expire 1209600s。非合法档位 API 会向上取整。</span></div>
            </div>
          </div>
          <div class="dom-formgrid two">
            <div class="dom-field">
              <label for="dom-wb-desc">描述 <span class="dom-opt">可选</span></label>
              <textarea id="dom-wb-desc" v-model="form.description" class="ta dom-ta" rows="2" maxlength="253" :disabled="submitting" placeholder="说明这个域名的用途，例如：Gateway public entry zone"></textarea>
              <div class="hint" :class="{ err: showErr('description') }" style="justify-content:space-between"><span>{{ (showErr('description') && check.fields.description) || '最多 253 个字符。' }}</span><span class="mono dom-counter">{{ form.description.length }} / 253</span></div>
            </div>
            <div class="dom-field">
              <label for="dom-wb-tag">标签 <span class="dom-opt">可选</span></label>
              <div class="dom-tags" :class="{ err: !!tagError || showErr('tags') }">
                <span v-for="(t, i) in form.tags" :key="t" class="dom-tag">{{ t }}<button type="button" :aria-label="'移除标签 ' + t" :disabled="submitting" @click="removeTag(i)"><Icon name="x" size="xs" /></button></span>
                <input id="dom-wb-tag" v-model="form.tagInput" :disabled="submitting" :maxlength="50" autocomplete="off" placeholder="+ 添加标签" @keydown="onTagKey" @blur="blurTag" @input="tagError = ''" />
              </div>
              <div class="hint" :class="{ err: !!tagError || showErr('tags') }">{{ tagError || (showErr('tags') && check.fields.tags) || '用于整理与检索；最多 ' + tagsMax + ' 个。按 Enter 或逗号添加。' }}</div>
            </div>
          </div>
          <div class="dom-axfr">
            <button type="button" class="dom-axfr-toggle" :aria-expanded="form.showAxfr ? 'true' : 'false'" :disabled="submitting" @click="form.showAxfr = !form.showAxfr">
              <span class="dom-axfr-ico"><Icon name="shield" size="xs" /></span>
              <span class="dom-axfr-copy"><b>高级 · 区域传送（AXFR）</b><small>{{ form.axfr_ips.length ? '已配置 ' + form.axfr_ips.length + ' 个白名单 IP' : '白名单未配置，保持为空最安全' }}</small></span>
              <span class="sp"></span>
              <span class="dom-axfr-link">{{ form.showAxfr ? '收起' : '配置白名单' }} <Icon name="chev" size="xs" /></span>
            </button>
            <div v-if="form.showAxfr" class="dom-axfr-body">
              <div class="dom-field">
                <label for="dom-wb-axfr">AXFR 白名单 IP <span class="dom-opt">可选；每个 IP 一行 / 逗号分隔</span></label>
                <div class="dom-iptags" :class="{ err: !!ipErr('axfr') || showErr('axfr_ips') }">
                  <span v-for="(ip, i) in form.axfr_ips" :key="ip" class="dom-iptag mono">{{ ip }}<button type="button" :aria-label="'移除 ' + ip" :disabled="submitting" @click="removeIp('axfr', i)"><Icon name="x" size="xs" /></button></span>
                  <input id="dom-wb-axfr" v-model="form.axfrInput" :disabled="submitting" autocomplete="off" spellcheck="false" placeholder="例如 203.0.113.10" @keydown.enter.prevent="addIps('axfr')" @blur="blurIps('axfr')" @input="ipError = { key: '', msg: '' }" />
                  <button type="button" class="btn sm" :disabled="submitting" @click="addIps('axfr')"><Icon name="plus" size="xs" />添加 IP</button>
                </div>
                <div class="hint" :class="{ err: !!ipErr('axfr') || showErr('axfr_ips') }"><Icon v-if="ipErr('axfr') || showErr('axfr_ips')" name="alert" size="xs" />{{ ipErr('axfr') || (showErr('axfr_ips') && check.fields.axfr_ips) || '仅允许这些 IP 拉取完整区域文件；总长不超过 1000 字符。' }}</div>
              </div>
              <div class="dom-wb-warn"><Icon name="alert" size="xs" /><span>AXFR 会把完整区域内容暴露给获准来源。除非远端确实需要拉取区域，否则请保持为空。</span></div>
            </div>
          </div>
        </section>

        <!-- ============ 02 · slave: master servers + cache ============ -->
        <section v-if="tab === 'slave'" class="dom-wb-sec">
          <div class="dom-sechead">
            <span class="dom-stepno">02</span>
            <div class="dom-secmeta"><h2>主服务器与同步</h2><span>从域是主服务器的只读副本，记录由主服务器同步</span></div>
            <span class="sp"></span>
            <span class="dom-secright">至少 1 个 IP</span>
          </div>
          <div class="dom-field">
            <label for="dom-wb-master">主服务器 IP <em>*</em> <span class="dom-opt">至少 1 个，总长不超过 1000 字符</span></label>
            <div class="dom-iptags" :class="{ err: !!ipErr('master') || showErr('master_ips') }">
              <span v-for="(ip, i) in form.master_ips" :key="ip" class="dom-iptag mono">{{ ip }}<button type="button" :aria-label="'移除 ' + ip" :disabled="submitting" @click="removeIp('master', i)"><Icon name="x" size="xs" /></button></span>
              <input id="dom-wb-master" v-model="form.masterInput" :disabled="submitting" autocomplete="off" spellcheck="false" placeholder="例如 198.51.100.10" @keydown.enter.prevent="addIps('master')" @blur="blurIps('master')" @input="ipError = { key: '', msg: '' }" />
              <button type="button" class="btn sm" :disabled="submitting" @click="addIps('master')"><Icon name="plus" size="xs" />添加 IP</button>
            </div>
            <div v-if="ipErr('master') || showErr('master_ips')" class="hint err"><Icon name="alert" size="xs" />{{ ipErr('master') || check.fields.master_ips }}</div>
            <div v-else class="hint">填写主名称服务器的公网 IPv4 / IPv6 地址；支持多个，按 Enter 或逗号添加。</div>
          </div>
          <div class="dom-formgrid four">
            <div class="dom-field">
              <label for="dom-wb-ttl-s">默认 TTL</label>
              <div class="dom-select"><select id="dom-wb-ttl-s" v-model.number="form.ttl_sec" :disabled="submitting"><option v-for="o in ttlOptions" :key="o.value" :value="o.value">{{ o.label }}</option></select><Icon name="chev" size="xs" /></div>
            </div>
            <div class="dom-field">
              <label for="dom-wb-refresh">Refresh 间隔</label>
              <div class="dom-select"><select id="dom-wb-refresh" v-model.number="form.refresh_sec" :disabled="submitting"><option v-for="o in timerOpts.refresh_sec" :key="o.value" :value="o.value">{{ o.label }}</option></select><Icon name="chev" size="xs" /></div>
            </div>
            <div class="dom-field">
              <label for="dom-wb-retry">Retry 间隔</label>
              <div class="dom-select"><select id="dom-wb-retry" v-model.number="form.retry_sec" :disabled="submitting"><option v-for="o in timerOpts.retry_sec" :key="o.value" :value="o.value">{{ o.label }}</option></select><Icon name="chev" size="xs" /></div>
            </div>
            <div class="dom-field">
              <label for="dom-wb-expire">Expire 过期时间</label>
              <div class="dom-select"><select id="dom-wb-expire" v-model.number="form.expire_sec" :disabled="submitting"><option v-for="o in timerOpts.expire_sec" :key="o.value" :value="o.value">{{ o.label }}</option></select><Icon name="chev" size="xs" /></div>
            </div>
          </div>
          <div class="dom-formgrid two">
            <div class="dom-field">
              <label for="dom-wb-desc-s">描述 <span class="dom-opt">可选</span></label>
              <textarea id="dom-wb-desc-s" v-model="form.description" class="ta dom-ta" rows="2" maxlength="253" :disabled="submitting" placeholder="说明这个从域的用途"></textarea>
              <div class="hint" :class="{ err: showErr('description') }" style="justify-content:space-between"><span>{{ (showErr('description') && check.fields.description) || '最多 253 个字符。' }}</span><span class="mono dom-counter">{{ form.description.length }} / 253</span></div>
            </div>
            <div class="dom-field">
              <label for="dom-wb-tag-s">标签 <span class="dom-opt">可选</span></label>
              <div class="dom-tags" :class="{ err: !!tagError || showErr('tags') }">
                <span v-for="(t, i) in form.tags" :key="t" class="dom-tag">{{ t }}<button type="button" :aria-label="'移除标签 ' + t" :disabled="submitting" @click="removeTag(i)"><Icon name="x" size="xs" /></button></span>
                <input id="dom-wb-tag-s" v-model="form.tagInput" :disabled="submitting" :maxlength="50" autocomplete="off" placeholder="+ 添加标签" @keydown="onTagKey" @blur="blurTag" @input="tagError = ''" />
              </div>
              <div class="hint" :class="{ err: !!tagError || showErr('tags') }">{{ tagError || (showErr('tags') && check.fields.tags) || '用于整理与检索；最多 ' + tagsMax + ' 个。按 Enter 或逗号添加。' }}</div>
            </div>
          </div>
          <div class="dom-wb-warn"><Icon name="info" size="xs" /><span>从域记录由主服务器只读同步，不能在面板中逐条编辑；需要修改记录请到主服务器操作。</span></div>
        </section>

        <!-- ============ 03 · master / slave: launch checklist ============ -->
        <section v-if="tab !== 'import'" class="dom-wb-sec dom-wb-checksec">
          <div class="dom-sechead">
            <span class="dom-stepno">03</span>
            <div class="dom-secmeta"><h2>上线前检查</h2><span>创建域名后按顺序完成，解析才会在公网生效</span></div>
            <span class="sp"></span>
            <span class="dom-secright">3 步</span>
          </div>
          <div class="dom-steps">
            <div class="dom-step">
              <span class="dom-stepbadge">01</span>
              <div><b>{{ tab === 'master' ? '创建权威域名' : '创建从域' }}</b><p>{{ tab === 'master' ? '确认账号、根域名与 SOA 参数；成功后进入域名详情。' : '确认账号、根域名与主服务器 IP；成功后进入域名详情。' }}</p></div>
            </div>
            <div class="dom-step">
              <span class="dom-stepbadge">02</span>
              <div><b>{{ tab === 'master' ? '添加业务记录' : '等待从主服务器同步' }}</b><p>{{ tab === 'master' ? '至少添加 A / AAAA / CNAME 等记录；NS / SOA 由系统生成，无需手工添加。' : '记录由主服务器只读同步，不能在面板中编辑；如未同步请检查主服务器 ACL 与 IP。' }}</p></div>
            </div>
            <div class="dom-step">
              <span class="dom-stepbadge">03</span>
              <div><b>注册商 NS 委托</b><p>将 NS 指向 Linode 的 5 个 nameserver；委托与缓存生效后才可公网解析。DNS Manager 创建域名后会生成 SOA / NS 基础记录。</p></div>
            </div>
          </div>
        </section>

        <!-- ============ import 01 · source ============ -->
        <section v-if="tab === 'import'" class="dom-wb-sec">
          <div class="dom-sechead">
            <span class="dom-stepno">01</span>
            <div class="dom-secmeta"><h2>归属与导入来源</h2><span>远端 nameserver 必须允许 Linode 发起 AXFR 区域传送</span></div>
            <span class="sp"></span>
            <span class="dom-secright">导入后域名由 Linode 托管</span>
          </div>
          <div class="dom-field" :class="{ bad: showErr('accountId') }">
            <label>归属账号 <em>*</em></label>
            <div class="dom-acct-grid" role="radiogroup" aria-label="归属账号">
              <button v-for="a in store.accounts" :key="a.id" type="button" class="dom-acct" :class="{ on: form.accountId === a.id, dis: !canAccount(a) || submitting }" role="radio" :aria-checked="form.accountId === a.id ? 'true' : 'false'" :disabled="submitting || !canAccount(a)" @click="pickAccount(a.id)">
                <span class="dom-acct-av" :style="{ background: accountColor(a.id) }">{{ (a.name || '?')[0] }}</span>
                <span class="dom-acct-copy"><b>{{ a.name }}</b><small>{{ a.email || a.username || a.id }}</small></span>
                <span v-if="canAccount(a)" class="dom-radio"></span>
                <span v-else class="dom-acct-lock"><Icon name="lock" size="xs" />只读</span>
              </button>
            </div>
            <div v-if="showErr('accountId')" class="hint err"><Icon name="alert" size="xs" />{{ check.fields.accountId }}</div>
            <div v-else class="hint">需要 domains:read_write 与 domain_admin 角色；普通 Token scope 满足也可能被角色拒绝。</div>
          </div>
          <div class="dom-formgrid two">
            <div class="dom-field">
              <label for="dom-wb-domain-i">根域名 <em>*</em></label>
              <div class="input" :class="{ err: showErr('domain') }"><input id="dom-wb-domain-i" v-model="form.domain" :disabled="submitting" maxlength="253" autocomplete="off" spellcheck="false" placeholder="例如 imported.example" @blur="touch('domain')" /><span class="dom-authtag">ROOT ZONE</span></div>
              <div v-if="showErr('domain')" class="hint err"><Icon name="alert" size="xs" />{{ check.fields.domain }}</div>
              <div v-else class="hint">必须是远端 nameserver 上存在的完整区域；不要带协议或路径。</div>
            </div>
            <div class="dom-field">
              <label for="dom-wb-remote">远端主名称服务器 <em>*</em></label>
              <div class="input" :class="{ err: showErr('remote_nameserver') }"><input id="dom-wb-remote" v-model="form.remote_nameserver" :disabled="submitting" maxlength="253" autocomplete="off" spellcheck="false" placeholder="ns1.provider.example" @blur="touch('remote_nameserver')" /></div>
              <div v-if="showErr('remote_nameserver')" class="hint err"><Icon name="alert" size="xs" />{{ check.fields.remote_nameserver }}</div>
              <div v-else class="hint">示例：ns1.provider.example；Linode 会向它发起 AXFR 查询。</div>
            </div>
          </div>
        </section>

        <!-- ============ import 02 · AXFR ACL ============ -->
        <section v-if="tab === 'import'" class="dom-wb-sec">
          <div class="dom-sechead">
            <span class="dom-stepno">02</span>
            <div class="dom-secmeta"><h2>AXFR 放行要求</h2><span>请先在远端 nameserver 的安全策略 / ACL 中加入以下来源 IP</span></div>
            <span class="sp"></span>
            <span class="dom-secright">TCP 53 · AXFR</span>
          </div>
          <div class="dom-axfrreq">
            <div class="dom-axfrreq-h"><span class="dom-axfrreq-ico"><Icon name="link" size="s" /></span><div><b>Linode DNS Manager 的 AXFR 来源地址</b><span>远端服务器需要允许这些 IP 发起 TCP/53 的 AXFR 请求；否则导入会被拒绝，并在表单中显示上游原因。</span></div></div>
            <div class="dom-axfrgrid">
              <div v-for="ip in axfrSources" :key="ip" class="dom-axfrip"><span class="mono">{{ ip }}</span><button type="button" class="dom-copybtn" :aria-label="'复制 ' + ip" title="复制 IP" @click="copyIp(ip)"><Icon name="copy" size="xs" /></button></div>
            </div>
          </div>
          <div class="dom-wb-warn"><Icon name="alert" size="xs" /><span>AXFR 会把完整区域内容暴露给获准来源。如果无法修改远端 ACL，请改为手动新建主域并逐条添加记录。</span></div>
          <div class="dom-wb-tips">
            <span><i></i>允许 TCP/53 的 AXFR 请求（不是普通查询 UDP/53）</span>
            <span><i></i>白名单需包含以上全部 4 个来源地址</span>
            <span><i></i>远端 SOA 需开启区域传送（allow-transfer）</span>
          </div>
        </section>

        <!-- ============ import 03 · what happens ============ -->
        <section v-if="tab === 'import'" class="dom-wb-sec">
          <div class="dom-sechead">
            <span class="dom-stepno">03</span>
            <div class="dom-secmeta"><h2>导入后会发生什么</h2><span>操作是同步等待的；大区域可能需要更久</span></div>
            <span class="sp"></span>
            <span class="dom-secright">1 个主域 + 远端记录</span>
          </div>
          <div class="dom-checks">
            <div class="dom-check"><span class="dom-check-ico ok"><Icon name="check" size="xs" /></span><div><b>导入成功后</b><p>进入域名详情查看导入的记录；SOA / NS 由 Linode 规范化生成，其他记录按远端区域文件复制；域名初始状态为 active。</p></div></div>
            <div class="dom-check"><span class="dom-check-ico"><Icon name="clock" size="xs" /></span><div><b>同步等待</b><p>提交后请勿重复点击；请求会等待远端响应，大区域可能需要更久。</p></div></div>
            <div class="dom-check"><span class="dom-check-ico warn"><Icon name="alert" size="xs" /></span><div><b>若导入失败</b><p>保留当前表单和已填字段，不创建域名；错误会就地显示（例如远端拒绝 AXFR、域名已存在、NS 无响应）。</p></div></div>
          </div>
        </section>

        <!-- ============ import 04 · alternative ============ -->
        <section v-if="tab === 'import'" class="dom-wb-sec">
          <div class="dom-sechead">
            <span class="dom-stepno">04</span>
            <div class="dom-secmeta"><h2>无法开启 AXFR?</h2><span>改用「新建主域」手动录入记录</span></div>
            <span class="sp"></span>
            <span class="dom-secright">替代路径</span>
          </div>
          <div class="dom-altpath">
            <span class="dom-altpath-ico"><Icon name="edit" size="s" /></span>
            <div><b>手动新建主域不需要远端放行 AXFR</b><p>创建后在「解析记录」中逐条添加 A / AAAA / CNAME / MX / TXT 等记录。适合无法修改远端 ACL 或只需要少量记录的场景。</p></div>
            <button type="button" class="btn sm" :disabled="submitting" @click="switchTab('master')">改为新建主域 <Icon name="arrowr" size="xs" /></button>
          </div>
        </section>

      </div>

      <!-- ============================= summary rail ============================= -->
      <aside class="dom-wb-side">
        <div class="dom-wb-card">
          <div class="dom-wb-cardh"><span><Icon :name="summaryIcon" size="s" />{{ summaryTitle }}</span><span class="chip dom-wb-badge">{{ summaryBadge }}</span></div>
          <div class="dom-wb-preview">
            <b class="mono">{{ previewDomain }}</b>
            <Pill :tone="tab === 'import' ? 'ok' : 'ok'">{{ tab === 'master' || tab === 'import' ? '主域' : '从域' }} · active</Pill>
          </div>
          <div class="dom-wb-tagrow">
            <span v-for="t in form.tags" :key="t" class="chip b">{{ t }}</span>
            <span v-if="!form.tags.length" class="dom-wb-notags">{{ tab === 'import' ? '导入不修改标签；成功后可在域名设置中添加' : '尚未添加标签' }}</span>
          </div>

          <div v-if="tab === 'master'" class="dom-wb-kv">
            <span class="k">归属账号</span><span>{{ accountName || '未选择' }}</span>
            <span class="k">类型</span><span>主域 · master</span>
            <span class="k">SOA 邮箱</span><span class="ell" :title="form.soa_email">{{ form.soa_email.trim() || '待填写' }}</span>
            <span class="k">默认 TTL</span><span>{{ summaryTtl }}</span>
            <span class="k">状态</span><span>active · 立即渲染</span>
          </div>
          <div v-else-if="tab === 'slave'" class="dom-wb-kv">
            <span class="k">归属账号</span><span>{{ accountName || '未选择' }}</span>
            <span class="k">类型</span><span>从域 · slave</span>
            <span class="k">主服务器</span><span>{{ form.master_ips.length ? form.master_ips.join('、') : '待填写' }}</span>
            <span class="k">默认 TTL</span><span>{{ summaryTtl }}</span>
            <span class="k">状态</span><span>active · 立即渲染</span>
          </div>
          <div v-else class="dom-wb-kv">
            <span class="k">归属账号</span><span>{{ accountName || '未选择' }}</span>
            <span class="k">导入来源</span><span class="mono ell" :title="form.remote_nameserver">{{ form.remote_nameserver.trim() || '待填写' }}</span>
            <span class="k">传输方式</span><span>AXFR · TCP 53</span>
            <span class="k">结果类型</span><span>主域 · master</span>
            <span class="k">初始状态</span><span>活跃 · active</span>
          </div>

          <template v-if="tab !== 'import'">
            <div class="dom-wb-ns">
              <div class="dom-wb-nsh"><Icon name="globe" size="xs" /><b>Linode nameserver</b></div>
              <p>创建后，把注册商的 NS 指向以下 5 个 nameserver；NS 委托需在注册商处手动完成，Linode 不会自动切换。</p>
              <div class="dom-wb-nslist"><span v-for="n in nsHosts" :key="n" class="mono">{{ n }}</span></div>
            </div>
            <div class="dom-wb-notes">
              <div class="dom-wb-note"><Icon name="arrowr" size="xs" /><div><b>创建后下一步</b><span>{{ tab === 'master' ? '进入域名详情 → 添加 A / CNAME 等解析记录 → 在注册商处设置 NS。DNS Manager 创建域名后会生成 SOA / NS 基础记录。' : '进入域名详情 → 等待从主服务器同步记录 → 在注册商处设置 NS。' }}</span></div></div>
              <div class="dom-wb-note"><Icon name="lock" size="xs" /><div><b>创建后不可更改</b><span>归属账号、根域名与域名类型会锁定。{{ tab === 'master' ? 'SOA 邮箱、TTL、标签与描述仍可在「域名设置」中调整。' : '主服务器 IP、TTL、标签与描述仍可在「域名设置」中调整。' }}</span></div></div>
            </div>
          </template>

          <template v-else>
            <div class="dom-wb-notes">
              <div class="dom-wb-note"><Icon name="check" size="xs" /><div><b>开始前确认</b><span>1 远端已放行 Linode 的 4 个 AXFR 来源 IP；2 域名尚未存在于 Linode 平台（全局唯一）；3 你拥有该区域的管理权限。</span></div></div>
              <div class="dom-wb-note"><Icon name="globe" size="xs" /><div><b>导入后仍需</b><span>把注册商 NS 指向 Linode nameserver。导入只接管区域文件，不会更改注册商的 NS 委托。</span></div></div>
              <div class="dom-wb-note"><Icon name="info" size="xs" /><div><b>适合 / 不适合</b><span>适合：已有可导出的区域文件，想快速迁移全部记录。不适合：远端禁止 AXFR，或需要保留 Linode 不支持记录类型；此时请手动新建主域。</span></div></div>
            </div>
            <div class="dom-wb-warn"><Icon name="alert" size="xs" /><span>导入不会覆盖已有域名。若域名已存在，API 会返回冲突错误，表单保持不动。</span></div>
          </template>

          <button type="button" class="btn p dom-wb-cta" :disabled="submitting || !writableAccounts.length" @click="submit">
            <span v-if="submitting" class="spin-ring"></span><Icon v-else :name="ctaIcon" size="s" />{{ submitting ? submittingLabel : ctaLabel }}
          </button>
          <div class="dom-wb-ctanote">{{ ctaNote }}</div>
        </div>
      </aside>
    </div>
  </div>
</div>
</Transition>
</Teleport>`,
  setup(props, { emit }) {
    const tabs = TABS;
    const nsHosts = NS_HOSTS;
    const axfrSources = AXFR_SOURCES;
    const tagsMax = FW_TAGS_MAX;
    const tab = ref('master');
    const tried = ref(false);
    const touched = reactive({});
    const submitting = ref(false);
    const error = ref('');
    const errorStatus = ref(0);
    const tagError = ref('');
    const ipError = reactive({ key: '', msg: '' });

    const blankForm = () => ({
      accountId: '', domain: '', soa_email: '', ttl_sec: 0, refresh_sec: 0, retry_sec: 0, expire_sec: 0,
      description: '', tags: [], tagInput: '', axfr_ips: [], axfrInput: '', showAxfr: false,
      master_ips: [], masterInput: '', remote_nameserver: '',
    });
    const form = reactive(blankForm());

    const writableAccounts = computed(() => store.accounts.filter(a => canWrite(a.id, 'domains')));
    const readonlyAccounts = computed(() => store.accounts.filter(a => !canWrite(a.id, 'domains')));
    const readonlyNames = computed(() => {
      const list = readonlyAccounts.value.map(a => a.name || a.id);
      return list.length > 2 ? list.slice(0, 2).join('、') + ' 等 ' + list.length + ' 个' : list.join('、');
    });
    const canAccount = a => canWrite(a.id, 'domains');
    const accountName = computed(() => store.accounts.find(a => a.id === form.accountId)?.name || '');
    const domainPreview = computed(() => normalizeDomainInput(form.domain) || 'example.com');

    const ttlOptions = computed(() => timerOptions(form.ttl_sec, 'ttl_sec'));
    const timerOpts = computed(() => ({
      refresh_sec: timerOptions(form.refresh_sec, 'refresh_sec'),
      retry_sec: timerOptions(form.retry_sec, 'retry_sec'),
      expire_sec: timerOptions(form.expire_sec, 'expire_sec'),
    }));

    const dirty = computed(() => {
      const f = form;
      return !!(trim(f.domain) || trim(f.soa_email) || trim(f.description) || f.tags.length || f.axfr_ips.length
        || f.master_ips.length || trim(f.masterInput) || trim(f.remote_nameserver) || Number(f.ttl_sec) || Number(f.refresh_sec)
        || Number(f.retry_sec) || Number(f.expire_sec));
    });

    const headTitle = computed(() => (tab.value === 'import' ? '从 AXFR 导入域名' : '新增域名'));
    const crumbTail = computed(() => (tab.value === 'import' ? '从 AXFR 导入' : '新增域名'));
    const headSub = computed(() => (tab.value === 'import'
      ? '从远端 nameserver 拉取完整区域文件并由 Linode DNS Manager 接管 · 导入后生成一个主域'
      : '创建一个 Linode DNS Manager 权威域名 · 先在面板创建，再到注册商处把 NS 指向 Linode'));

    // ----- validation -----
    const check = computed(() => {
      const fields = {};
      const t = tab.value;
      const f = form;
      const writableIds = writableAccounts.value.map(a => a.id);
      if (!f.accountId) fields.accountId = writableIds.length ? '请选择要归属的账号' : '没有具备 domains:read_write 权限的账号';
      else if (!writableIds.includes(f.accountId)) fields.accountId = '所选账号没有域名读写权限，请重新选择';

      const domain = normalizeDomainInput(f.domain);
      if (!domain) fields.domain = '请填写根域名';
      else if (domain.length > 253) fields.domain = '根域名不能超过 253 个字符';
      else if (!DOMAIN_RE.test(domain)) fields.domain = '根域名格式无效；只填写根域名（如 example.com），不要带协议、路径、端口或 www';

      if (t === 'master') {
        const email = trim(f.soa_email);
        if (!email) fields.soa_email = '请填写 SOA 邮箱';
        else if (email.length > 254 || !EMAIL_RE.test(email)) fields.soa_email = 'SOA 邮箱格式无效（例：hostmaster@example.com）';
      }
      if (t === 'slave') {
        if (ipError.key === 'master') fields.master_ips = ipError.msg;
        else if (!f.master_ips.length) fields.master_ips = '请至少填写 1 个主服务器 IP';
        else if (f.master_ips.join('').length > 1000) fields.master_ips = '主服务器 IP 总长度不能超过 1000 个字符';
        else {
          const bad = f.master_ips.find(ip => !isIpAddress(ip));
          if (bad) fields.master_ips = '「' + bad + '」不是有效的 IPv4 / IPv6 地址';
        }
      }
      if (t === 'import') {
        const ns = trim(f.remote_nameserver);
        if (!ns) fields.remote_nameserver = '请填写远端主名称服务器';
        else if (ns.length > 253 || (!isHostname(ns) && !isIpAddress(ns))) fields.remote_nameserver = '远端主名称服务器格式无效（例：ns1.provider.example）';
      }
      if (t === 'master' && ipError.key === 'axfr') fields.axfr_ips = ipError.msg;
      else if (t === 'master' && f.axfr_ips.join('').length > 1000) fields.axfr_ips = 'AXFR 白名单 IP 总长度不能超过 1000 个字符';

      if (t !== 'import') {
        const desc = trim(f.description);
        if (desc.length > 253) fields.description = '描述不能超过 253 个字符';
        const tagRes = normalizeTags(f.tags);
        if (tagRes.errors.length) fields.tags = tagRes.errors[0];
        else if (tagError.value) fields.tags = tagError.value;
      }
      const order = ['accountId', 'domain', 'soa_email', 'master_ips', 'remote_nameserver', 'ttl_sec', 'refresh_sec', 'retry_sec', 'expire_sec', 'description', 'tags', 'axfr_ips'];
      const first = order.find(k => fields[k]) || '';
      return { fields, count: Object.keys(fields).length, first };
    });

    const showErr = key => !!check.value.fields[key] && (tried.value || !!touched[key] || (key === 'tags' && !!tagError.value) || (key === 'master_ips' && ipError.key === 'master') || (key === 'axfr_ips' && ipError.key === 'axfr'));
    const touch = key => { touched[key] = true; };
    const ipErr = key => (ipError.key === key ? ipError.msg : '');

    function pickAccount(id) { if (submitting.value || !canWrite(id, 'domains')) return; form.accountId = id; touched.accountId = true; }
    function onTagKey(e) {
      if (e.key === 'Enter' || e.key === ',' || e.key === '，') { e.preventDefault(); commitTag(); }
    }
    function switchTab(next) {
      if (submitting.value || next === tab.value) return;
      tab.value = next;
      tried.value = false;
      error.value = ''; errorStatus.value = 0;
      Object.keys(touched).forEach(k => { delete touched[k]; });
      tagError.value = ''; ipError.key = ''; ipError.msg = '';
      nextTick(() => {
        const el = document.getElementById(next === 'import' ? 'dom-wb-domain-i' : 'dom-wb-domain');
        if (el) el.focus();
      });
    }

    // ----- tags -----
    function commitTag() {
      const raw = trim(form.tagInput);
      if (!raw) { form.tagInput = ''; tagError.value = ''; return true; }
      const parts = raw.split(/[,，]/).map(s => s.trim()).filter(Boolean);
      const res = normalizeTags([...form.tags, ...parts]);
      if (res.errors.length) { tagError.value = res.errors[0]; return false; }
      form.tags = res.tags;
      form.tagInput = '';
      tagError.value = '';
      return true;
    }
    function blurTag() {
      if (submitting.value) return;
      if (form.tagInput.trim()) commitTag();
    }
    function removeTag(i) { if (submitting.value) return; form.tags.splice(i, 1); tagError.value = ''; }

    // ----- IP lists (master_ips / axfr_ips) -----
    function addIps(kind) {
      if (submitting.value) return true;
      const inputKey = kind === 'axfr' ? 'axfrInput' : 'masterInput';
      const arrKey = kind === 'axfr' ? 'axfr_ips' : 'master_ips';
      const raw = trim(form[inputKey]);
      if (!raw) return true;
      const parts = raw.split(/[\s,，;；]+/).map(s => s.trim()).filter(Boolean);
      for (const p of parts) {
        if (!isIpAddress(p)) { ipError.key = kind; ipError.msg = '「' + p + '」不是有效的 IPv4 / IPv6 地址'; return false; }
      }
      const next = [...form[arrKey]];
      for (const p of parts) if (!next.includes(p)) next.push(p);
      if (next.join('').length > 1000) { ipError.key = kind; ipError.msg = (kind === 'axfr' ? 'AXFR 白名单' : '主服务器') + ' IP 总长度不能超过 1000 个字符'; return false; }
      form[arrKey] = next;
      form[inputKey] = '';
      ipError.key = ''; ipError.msg = '';
      return true;
    }
    function blurIps(kind) {
      if (submitting.value) return;
      const inputKey = kind === 'axfr' ? 'axfrInput' : 'masterInput';
      if (form[inputKey].trim()) addIps(kind);
    }
    function removeIp(kind, i) {
      if (submitting.value) return;
      const arrKey = kind === 'axfr' ? 'axfr_ips' : 'master_ips';
      form[arrKey].splice(i, 1);
      if (ipError.key === kind) { ipError.key = ''; ipError.msg = ''; }
    }

    function copyIp(ip) { copyText(ip); }

    const summaryIcon = computed(() => (tab.value === 'import' ? 'download' : tab.value === 'slave' ? 'network' : 'plus'));
    const summaryTitle = computed(() => (tab.value === 'import' ? '本次导入' : '本次创建'));
    const summaryBadge = computed(() => (tab.value === 'import' ? 'AXFR' : tab.value === 'master' ? '主域 · 权威' : '从域'));
    const previewDomain = computed(() => normalizeDomainInput(form.domain) || 'your-domain.example');
    const summaryTtl = computed(() => timerLabel('ttl_sec', form.ttl_sec));
    const ctaLabel = computed(() => (tab.value === 'import' ? '开始导入' : tab.value === 'master' ? '创建域名' : '创建从域'));
    const ctaIcon = computed(() => (tab.value === 'import' ? 'download' : tab.value === 'master' ? 'globe' : 'network'));
    const submittingLabel = computed(() => (tab.value === 'import' ? '正在导入…' : '正在创建…'));
    const ctaNote = computed(() => (tab.value === 'import'
      ? '导入请求会等待远端响应；请勿在提交中重复点击。'
      : '创建成功后进入域名详情；创建失败不会产生半成品域名。'));

    function resetForm() {
      Object.assign(form, blankForm());
      const first = writableAccounts.value[0];
      form.accountId = first ? first.id : '';
      tried.value = false;
      Object.keys(touched).forEach(k => { delete touched[k]; });
      tagError.value = ''; ipError.key = ''; ipError.msg = '';
      error.value = ''; errorStatus.value = 0; submitting.value = false;
    }

    function focusFirst() {
      const key = check.value.first;
      if (!key) return;
      let id = FIELD_IDS[key];
      if (key === 'domain') id = tab.value === 'import' ? 'dom-wb-domain-i' : 'dom-wb-domain';
      const el = document.getElementById(id);
      if (el && typeof el.focus === 'function') el.focus();
      else if (key === 'accountId') { const a = document.querySelector('.dom-acct:not(:disabled)'); a?.focus?.(); }
    }

    async function submit() {
      if (submitting.value) return;
      tried.value = true;
      error.value = ''; errorStatus.value = 0;
      commitTag();
      if (tab.value === 'master') addIps('axfr');
      if (tab.value === 'slave') addIps('master');
      const c = check.value;
      if (c.count) { await nextTick(); focusFirst(); return; }
      const accountId = form.accountId;
      const domain = normalizeDomainInput(form.domain);
      let path = '/domains';
      let body;
      if (tab.value === 'import') {
        path = '/domains/import';
        body = { accountId, domain, remote_nameserver: trim(form.remote_nameserver) };
      } else if (tab.value === 'master') {
        body = {
          accountId, domain, type: 'master', soa_email: trim(form.soa_email), status: 'active',
          ttl_sec: Number(form.ttl_sec), refresh_sec: Number(form.refresh_sec), retry_sec: Number(form.retry_sec), expire_sec: Number(form.expire_sec),
          ...(trim(form.description) ? { description: trim(form.description) } : {}),
          ...(form.tags.length ? { tags: [...form.tags] } : {}),
          ...(form.axfr_ips.length ? { axfr_ips: [...form.axfr_ips] } : {}),
        };
      } else {
        body = {
          accountId, domain, type: 'slave', master_ips: [...form.master_ips], status: 'active',
          ttl_sec: Number(form.ttl_sec), refresh_sec: Number(form.refresh_sec), retry_sec: Number(form.retry_sec), expire_sec: Number(form.expire_sec),
          ...(trim(form.description) ? { description: trim(form.description) } : {}),
          ...(form.tags.length ? { tags: [...form.tags] } : {}),
        };
      }
      submitting.value = true;
      try {
        const res = await api(path, { method: 'POST', body });
        submitting.value = false;
        const made = res?.domain || {};
        emit('created', { mode: tab.value, accountId, domain: made.domain || domain, raw: made });
      } catch (e) {
        submitting.value = false;
        error.value = e?.message || '请求失败，请稍后重试';
        errorStatus.value = e?.status || 0;
        await nextTick();
        const box = document.querySelector('.dom-wb-error');
        if (box && typeof box.scrollIntoView === 'function') box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    }

    function requestClose() {
      if (submitting.value) return;
      emit('close');
    }

    function onKey(e) {
      if (!props.open) return;
      if (e.key === 'Escape' && !submitting.value) { e.stopPropagation(); emit('close'); }
    }

    watch(() => props.open, v => {
      if (!v) return;
      const m = ['master', 'slave', 'import'].includes(props.mode) ? props.mode : 'master';
      tab.value = m;
      resetForm();
      nextTick(() => {
        const el = document.getElementById(m === 'import' ? 'dom-wb-domain-i' : 'dom-wb-domain');
        if (el) el.focus();
      });
    }, { immediate: true });

    onMounted(() => window.addEventListener('keydown', onKey));
    onUnmounted(() => window.removeEventListener('keydown', onKey));

    return {
      store, tabs, nsHosts, axfrSources, tagsMax, tab, form, tried, submitting, error, errorStatus, tagError, ipError,
      accountColor, writableAccounts, readonlyAccounts, readonlyNames, canAccount, accountName, domainPreview,
      ttlOptions, timerOpts, dirty, headTitle, crumbTail, headSub, check, showErr, touch, ipErr,
      pickAccount, switchTab, onTagKey, commitTag, blurTag, removeTag, addIps, blurIps, removeIp, copyIp,
      summaryIcon, summaryTitle, summaryBadge, previewDomain, summaryTtl, ctaLabel, ctaIcon, submittingLabel, ctaNote,
      submit, requestClose,
    };
  },
};
