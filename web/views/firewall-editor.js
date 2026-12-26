import { computed, reactive, ref, watch, onMounted, onUnmounted, nextTick } from 'vue';
import { api, store, toast, canWrite } from '../common.js';
import { Icon, Modal } from '../ui.js';
import {
  FW_RULES_MAX, FW_ADDRESSES_MAX, FW_TAGS_MAX, FW_LABEL_MAX, FW_RULE_LABEL_MAX, FW_RULE_DESC_MAX,
  validateFirewallLabel, normalizeTags, normalizeRuleSetInput, normalizeRuleInput, normalizeProtocol,
  protocolSupportsPorts, normalizePorts, classifyAddressEntry, ruleFingerprint, rulesFingerprint,
  fwRisks, fwRiskDelta, fwRuleSummary, FW_RISK_LABELS, portsInclude,
} from '../firewall.js';

const DIR_NAME = { inbound: '入站', outbound: '出站' };
const STATUS_NAME = { enabled: '已启用', disabled: '已停用' };
const POLICY_SHORT = { DROP: '拒绝', ACCEPT: '允许' };
const RULE_PROTOCOLS = ['TCP', 'UDP', 'ICMP', 'ALL', 'IPENCAP', 'OTHER'];

function clone(value) { return JSON.parse(JSON.stringify(value)); }
function plainRule(r) {
  if (!r) return null;
  if (r.ruleset !== undefined && r.ruleset !== null) return { ruleset: Number(r.ruleset) };
  const out = { protocol: r.protocol };
  if (r.ports) out.ports = r.ports;
  out.action = r.action;
  out.addresses = {};
  if (Array.isArray(r.addresses?.ipv4) && r.addresses.ipv4.length) out.addresses.ipv4 = [...r.addresses.ipv4];
  if (Array.isArray(r.addresses?.ipv6) && r.addresses.ipv6.length) out.addresses.ipv6 = [...r.addresses.ipv6];
  if (r.label) out.label = r.label;
  if (r.description) out.description = r.description;
  return out;
}
function safeBaseline() { return { inbound: [], inbound_policy: 'DROP', outbound: [], outbound_policy: 'ACCEPT' }; }
function policyKey(dir) { return dir === 'inbound' ? 'inbound_policy' : 'outbound_policy'; }
function displayAddress(a) {
  if (a === '0.0.0.0/0') return '所有 IPv4';
  if (a === '::/0') return '所有 IPv6';
  return String(a);
}
function protocolLabel(protocol) {
  const p = String(protocol == null ? '' : protocol).toUpperCase();
  if (p === '132') return 'SCTP';
  return p || '—';
}
function portsLabelFor(rule) {
  if (!protocolSupportsPorts(rule.protocol)) return rule.protocol === 'ICMP' || rule.protocol === '1' ? '–' : '—';
  return rule.ports || '全部';
}
function addressList(rule) {
  return [...(rule.addresses?.ipv4 || []), ...(rule.addresses?.ipv6 || [])];
}
function addressSummary(rule) {
  const list = addressList(rule).map(displayAddress);
  return list.length ? list.slice(0, 3).join('、') + (list.length > 3 ? ` +${list.length - 3}` : '') : '未指定地址';
}
function shortRuleText(rule) {
  if (!rule) return '—';
  if (rule.ruleset != null) return `规则集 #${rule.ruleset}`;
  return `${rule.action === 'ACCEPT' ? '允许' : '拒绝'} ${protocolLabel(rule.protocol)}/${portsLabelFor(rule)}`;
}
function fullRuleText(rule) {
  if (!rule) return '—';
  if (rule.ruleset != null) return `规则集引用 #${rule.ruleset}`;
  return `${shortRuleText(rule)} · ${addressSummary(rule)}`;
}

export default {
  name: 'FirewallEditor',
  components: { Icon, Modal },
  props: {
    mode: { type: String, default: 'create' },
    firewall: { type: Object, default: null },
  },
  emits: ['close', 'saved'],
  template: `
<div class="lbcreate-overlay fw-overlay">
  <div class="fw-editor">
    <header class="fw-head">
      <button type="button" class="lum-back fw-back" :disabled="submitting" :title="isEdit ? '返回防火墙详情' : '返回防火墙列表'" @click="requestClose"><Icon name="back" size="s" /></button>
      <div class="lum-page-title fw-title">
        <div class="eyebrow"><i></i>LINODE<span class="slash">/</span><span class="cn">网络</span><span class="slash">/</span><span>防火墙</span><span class="slash">/</span><span>{{ isEdit ? 'EDIT FIREWALL' : 'CREATE FIREWALL' }}</span></div>
        <h1>{{ isEdit ? '编辑防火墙' : '新建防火墙' }}</h1>
        <p>{{ headSubtitle }}</p>
      </div>
      <span class="sp"></span>
      <div v-if="options" class="fw-headmeta">
        <span v-if="!isEdit" class="fw-headpill" :class="selectedCanWrite ? 'good' : 'warn'"><i></i>{{ selectedCanWrite ? '可写' : '只读' }} · {{ writableCount }} 个账号可用</span>
        <span v-else class="fw-headpill" :class="riskDeltaKeys.length ? 'warn' : (hasChanges ? 'unsaved' : 'good')"><i></i>{{ headStatus }}</span>
        <span v-if="isEdit" class="fw-headpill mono">规则 v{{ currentVersion }}<template v-if="rulesChanged"> → v{{ expectedVersion }}</template></span>
        <span v-else class="fw-headpill mono">firewall:read_write</span>
      </div>
    </header>

    <div v-if="partialNotice" class="fw-alert"><Icon name="alert" size="s" /><div class="fw-alertcopy"><b>部分变更已保存：</b>{{ partialNotice }}</div><div class="fw-alertacts"><button type="button" class="fw-alertbtn" :disabled="submitting" @click="submit"><Icon name="refresh" size="xs" />重试规则更新</button></div></div>

    <div v-if="loadingOptions" class="fw-centerstate">
      <div class="fw-centericon"><span class="spin-ring" style="width:22px;height:22px"></span></div>
      <h3>正在读取防火墙配置…</h3>
      <div>正在检查账号权限与防火墙最新规则。</div>
    </div>
    <div v-else-if="!options" class="fw-centerstate">
      <div class="fw-centericon"><Icon name="alert" size="l" /></div>
      <h3>无法打开防火墙工作台</h3>
      <div>{{ optionsError || '暂时没有可用的账号资源。' }}</div>
      <div class="fw-centeracts"><button type="button" class="btn" @click="requestClose">返回</button><button v-if="optionsError" type="button" class="btn p" @click="retry"><Icon name="refresh" size="s" />重试</button></div>
    </div>

    <div v-else class="fw-body">
      <div class="fw-grid">
        <div class="fw-flow">
          <!-- 01 基本信息 -->
          <section class="fw-sec fw-basics">
            <div class="fw-sechead">
              <span class="fw-stepno">01</span><h2>基本信息</h2>
              <span class="fw-secdesc">{{ isEdit ? '名称、标签与启停状态' : '名称、标签与归属账号' }}</span>
              <span class="sp"></span>
              <span v-if="!isEdit" class="fw-sechint"><Icon name="edit" size="xs" />名称和标签创建后仍可修改</span>
              <span v-else class="fw-sechint"><Icon name="lock" size="xs" />所属账号创建后不可更换</span>
            </div>

            <template v-if="!isEdit">
              <div class="fw-fields fw-bfields">
                <div class="fw-field">
                  <label class="fw-fieldlabel" for="fw-label-input">防火墙名称 <em class="fw-req">*</em><span class="fw-count">{{ form.label.trim().length }} / {{ FW_LABEL_MAX }}</span></label>
                  <div class="fw-control" :class="{ focus: activeField === 'label', err: showLabelError }">
                    <input id="fw-label-input" ref="labelInput" v-model="form.label" :maxlength="FW_LABEL_MAX" spellcheck="false" placeholder="例如 checkout-edge" aria-label="防火墙名称" :disabled="submitting" @focus="activeField = 'label'" @blur="activeField = ''; touched.label = true" />
                  </div>
                  <div class="fw-hint" :class="{ err: showLabelError }">{{ nameHint }}</div>
                </div>
                <div class="fw-field">
                  <label class="fw-fieldlabel" for="fw-tag-input">标签 <span class="fw-optional">可选</span></label>
                  <div class="fw-control fw-tagsbox" :class="{ err: tagInputShowsError }">
                    <span v-for="(t, i) in form.tags" :key="t" class="fw-tag">{{ t }}<button type="button" class="fw-tagx" :aria-label="'移除标签 ' + t" :disabled="submitting" @click="removeTag(i)">×</button></span>
                    <input v-if="form.tags.length < FW_TAGS_MAX" id="fw-tag-input" v-model="tagInput" class="fw-taginput" placeholder="+ 添加标签" aria-label="添加标签" :disabled="submitting" @keydown.enter.prevent="commitTag" @blur="commitTag" @input="tagError = ''" />
                  </div>
                  <div class="fw-hint" :class="{ err: tagInputShowsError }">{{ tagHint }}</div>
                </div>
              </div>
              <div class="fw-acctlabel">
                <label class="fw-fieldlabel">归属账号 <em class="fw-req">*</em></label>
                <span class="fw-accounthint">决定 Token、设备范围与写入权限；创建后不可更换。</span>
              </div>
              <div class="fw-acctrow">
                <button v-for="a in accounts" :key="a.id" type="button" class="fw-acct" :class="{ on: form.accountId === a.id, ro: !a.canWrite }" :disabled="submitting || !a.canWrite" :aria-pressed="form.accountId === a.id ? 'true' : 'false'" @click="selectAccount(a)">
                  <span class="fw-acct-avatar">{{ accountAvatar(a) }}</span>
                  <span class="fw-acct-copy"><b>{{ a.name }}</b><small>{{ a.email || '未提供邮箱' }}</small></span>
                  <span v-if="!a.canWrite" class="fw-acct-addperm">只读</span>
                  <span class="fw-acct-radio"><Icon :name="a.canWrite ? 'check' : 'lock'" size="xs" /></span>
                </button>
              </div>
              <div v-if="!writableCount" class="fw-field-error">没有具备 firewall:read_write 权限的账号；请先在账号管理中为 Token 开启防火墙读写权限。</div>
            </template>

            <template v-else>
              <div class="fw-fields fw-editfields">
                <div class="fw-field">
                  <label class="fw-fieldlabel" for="fw-label-input">防火墙名称 <em class="fw-req">*</em><span class="fw-count">{{ form.label.trim().length }} / {{ FW_LABEL_MAX }}</span><span v-if="labelChanged" class="fw-dirty">已修改</span></label>
                  <div class="fw-control" :class="{ focus: activeField === 'label', err: showLabelError }">
                    <input id="fw-label-input" v-model="form.label" :maxlength="FW_LABEL_MAX" spellcheck="false" aria-label="防火墙名称" :disabled="submitting" @focus="activeField = 'label'" @blur="activeField = ''; touched.label = true" />
                  </div>
                  <div class="fw-hint" :class="{ err: showLabelError }">{{ nameHint }}</div>
                </div>
                <div class="fw-field">
                  <label class="fw-fieldlabel">归属账号</label>
                  <div class="fw-control locked"><Icon name="lock" size="xs" />{{ options.account?.name || '—' }}<span class="fw-controlsub">不可更换</span></div>
                  <div class="fw-hint">{{ options.account?.email || '' }}</div>
                </div>
                <div class="fw-field">
                  <label class="fw-fieldlabel">状态 <span class="fw-optional">可启停</span></label>
                  <button type="button" class="fw-control fw-statuscontrol" :class="{ locked: submitting }" role="switch" :aria-checked="form.status === 'enabled' ? 'true' : 'false'" :disabled="submitting" @click="toggleStatus">
                    <span class="fw-switch" :class="{ on: form.status === 'enabled', off: form.status === 'disabled' }"><i></i></span><b>{{ STATUS_NAME[form.status] }}</b><span class="fw-controlsub">保存后生效</span>
                  </button>
                  <div class="fw-hint">停用后规则保留但不生效。</div>
                </div>
                <div class="fw-field">
                  <label class="fw-fieldlabel" for="fw-tag-input">标签 <span class="fw-optional">可选</span></label>
                  <div class="fw-control fw-tagsbox" :class="{ err: tagInputShowsError }">
                    <span v-for="(t, i) in form.tags" :key="t" class="fw-tag" :class="{ add: isNewTag(t) }">{{ t }}<button type="button" class="fw-tagx" :aria-label="'移除标签 ' + t" :disabled="submitting" @click="removeTag(i)">×</button></span>
                    <input v-if="form.tags.length < FW_TAGS_MAX" id="fw-tag-input" v-model="tagInput" class="fw-taginput" placeholder="+ 添加标签" aria-label="添加标签" :disabled="submitting" @keydown.enter.prevent="commitTag" @blur="commitTag" @input="tagError = ''" />
                  </div>
                  <div class="fw-hint" :class="{ err: tagInputShowsError }">{{ tagHint }}</div>
                </div>
              </div>
            </template>
          </section>

          <!-- 02 规则与默认策略 -->
          <section class="fw-sec fw-rules">
            <div class="fw-sechead">
              <span class="fw-stepno">02</span><h2>规则与默认策略</h2>
              <span class="fw-secdesc">按顺序匹配 · 命中第一条后停止</span>
              <span class="sp"></span>
              <div class="fw-tabs" role="tablist" aria-label="规则方向">
                <button v-for="tab in ['inbound', 'outbound']" :key="tab" type="button" role="tab" class="fw-tab" :class="{ on: direction === tab }" :aria-selected="direction === tab ? 'true' : 'false'" :disabled="submitting" @click="direction = tab">
                  <span :class="{ outarrow: tab === 'outbound' }"><Icon name="arrowr" size="xs" /></span>{{ DIR_NAME[tab] }} <span class="cnt">{{ ruleCount(tab) }}</span><span v-if="dirBadge(tab)" class="newmark">{{ dirBadge(tab) }}</span>
                </button>
              </div>
            </div>

            <div class="fw-policybar">
              <span class="fw-policycopy"><span class="fw-dirico" :class="{ out: direction === 'outbound' }"><Icon name="arrowr" size="xs" /></span>{{ DIR_NAME[direction] }}默认策略</span>
              <span class="fw-polopts">
                <button type="button" class="fw-polopt" :class="{ on: activePolicy === 'DROP', deny: true }" :disabled="submitting" :aria-pressed="activePolicy === 'DROP' ? 'true' : 'false'" @click="setPolicy(direction, 'DROP')"><Icon name="x" size="xs" />拒绝 DROP</button>
                <button type="button" class="fw-polopt" :class="{ on: activePolicy === 'ACCEPT', allow: true }" :disabled="submitting" :aria-pressed="activePolicy === 'ACCEPT' ? 'true' : 'false'" @click="setPolicy(direction, 'ACCEPT')"><Icon name="check" size="xs" />允许 ACCEPT</button>
              </span>
              <span v-if="policyChangedFor(direction)" class="fw-policytag"><Icon name="edit" size="xs" />已修改 · 当前保存后生效</span>
              <span v-else class="fw-policytext">未命中的连接将被<b>{{ POLICY_SHORT[activePolicy] }}</b></span>
            </div>

            <div class="fw-rtabwrap">
              <table class="fw-rtab">
                <colgroup><col style="width:38px"><col style="width:66px"><col style="width:102px"><col><col style="width:78px"><col style="width:148px"><col style="width:118px"><col style="width:54px"></colgroup>
                <thead><tr><th>#</th><th>协议</th><th>端口</th><th>{{ direction === 'inbound' ? '来源' : '目标' }}</th><th>动作</th><th>规则名称</th><th>说明</th><th></th></tr></thead>
                <tbody>
                  <tr v-if="!activeRules.length"><td colspan="8" class="fw-emptycell"><b>还没有{{ DIR_NAME[direction] }}规则</b>没有命中的流量将按默认策略（{{ POLICY_SHORT[activePolicy] }}）处理。点击下方按钮添加第一条规则。</td></tr>
                  <template v-for="(r, idx) in activeRules" :key="r._clientId">
                    <tr v-if="r.ruleset != null" class="fw-rule-locked">
                      <td><span class="fw-ord"><Icon name="lock" size="xs" /><span>{{ idx + 1 }}</span></span></td>
                      <td><span class="fw-ruleset-chip">RULE SET</span></td>
                      <td>—</td><td>—</td><td><span class="fw-rulelock"><Icon name="lock" size="xs" />只读</span></td>
                      <td><span class="fw-strong">规则集 #{{ r.ruleset }}</span></td>
                      <td class="fw-desc">引用项原样保留</td>
                      <td><span class="fw-rulelock"><Icon name="lock" size="xs" />锁定</span></td>
                    </tr>
                    <tr v-else :class="[rowClass(r), { 'fw-dragging': dragFrom === idx, 'fw-dragover': dragOver === idx }]" @dragover.prevent="onDragOver(idx)" @drop.prevent="dropRule(idx)">
                      <td><span class="fw-ord"><button type="button" class="fw-gripbtn" draggable="true" :disabled="submitting || r._deleted" :aria-label="'拖动排序，或按上下方向键调整第 ' + (idx + 1) + ' 条规则'" title="拖动排序；聚焦后按 ↑ / ↓ 调整" @dragstart="startDrag(idx, $event)" @dragend="endDrag" @keydown.up.prevent="moveRule(idx, -1)" @keydown.down.prevent="moveRule(idx, 1)"><Icon name="grip" size="xs" /></button><span>{{ idx + 1 }}</span></span></td>
                      <td><span class="proto" :class="protoClass(r)">{{ protoLabel(r) }}</span></td>
                      <td class="fw-ports"><span class="mono">{{ portsLabelFor(r) }}</span></td>
                      <td><div v-if="addressChips(r).length" class="fw-addrs"><span v-for="(a, ai) in addressChips(r)" :key="ai + ':' + a.text + ':' + a.cls" class="fw-addr" :class="a.cls">{{ a.text }}</span></div><span v-else class="mute">—</span></td>
                      <td><span class="act" :class="r.action"><Icon :name="r.action === 'ACCEPT' ? 'check' : 'x'" size="xs" />{{ r.action === 'ACCEPT' ? '允许' : '拒绝' }}</span></td>
                      <td><div class="fw-labelwrap"><b class="fw-strong fw-drag">{{ r.label || '未命名规则' }}</b><span v-if="rowMark(r)" class="fw-rowmark" :class="rowMark(r).cls">{{ rowMark(r).text }}</span></div></td>
                      <td class="fw-desc">{{ r.description || '—' }}</td>
                      <td>
                        <button v-if="r._deleted" type="button" class="fw-undo" :disabled="submitting" @click="undoDelete(idx)"><Icon name="refresh" size="xs" />撤销</button>
                        <span v-else class="fw-rowacts">
                          <button type="button" class="fw-iconbtn" :disabled="submitting" :aria-label="'编辑规则 ' + (r.label || '未命名规则')" title="编辑规则" @click="openEditRule(direction, idx)"><Icon name="edit" size="xs" /></button>
                          <button type="button" class="fw-iconbtn rm" :disabled="submitting" :aria-label="'删除规则 ' + (r.label || '未命名规则')" title="删除规则" @click="deleteRule(direction, idx)"><Icon name="trash" size="xs" /></button>
                        </span>
                      </td>
                    </tr>
                  </template>
                </tbody>
              </table>
              <button type="button" class="fw-addrule" :disabled="submitting || allRuleCount >= FW_RULES_MAX" @click="openAddRule(direction)"><Icon name="plus" size="xs" />添加{{ DIR_NAME[direction] }}规则<span class="fw-addmeta">{{ allRuleCount >= FW_RULES_MAX ? '已达 25 条上限' : '还可添加 ' + remainingRules + ' 条' }}</span></button>
            </div>

            <div class="fw-rulefoot" :class="{ changed: isEdit && hasDirChanges(direction) }">
              <Icon :name="hasDirChanges(direction) ? 'info' : 'info'" size="xs" />
              <span v-if="isEdit && hasDirChanges(direction)">{{ DIR_NAME[direction] }}规则已修改：保存时用以上 <b>{{ ruleCount(direction) }} 条</b>整组替换原规则，顺序与上方一致。拖动左侧手柄可调整优先级。</span>
              <span v-else>只在 TCP / UDP / SCTP 规则中填写端口；<b>ALL</b> 或其他协议不填写端口。入站与出站合计最多 25 条，顺序即优先级。</span>
            </div>
          </section>

          <div v-if="isEdit" class="fw-readonlystrip">
            <span class="fw-rslabel"><Icon name="link" size="xs" />关联设备（只读）</span>
            <template v-if="entities.length">
              <span v-for="dv in deviceTags" :key="dv.key" class="fw-devicetag"><Icon :name="deviceIcon(dv)" size="xs" />{{ deviceLabel(dv) }}</span>
              <span v-if="entities.length > deviceTags.length" class="fw-devicetag">+{{ entities.length - deviceTags.length }}</span>
            </template>
            <span v-else class="fw-rsnote">暂未关联任何设备</span>
            <span class="fw-rsnote">共 {{ entities.length }} 个 · 关联设备增删不在本次编辑范围</span>
          </div>

          <div v-else class="fw-afterstrip">
            <div class="fw-afteritem"><span class="fw-afi"><Icon name="shield" size="s" /></span><div><b>创建后立即启用</b><small>规则版本从 v1 开始；停用需进入编辑。</small></div></div>
            <div class="fw-afteritem"><span class="fw-afi"><Icon name="link" size="s" /></span><div><b>绑定设备后才生效</b><small>关联设备不在本表单内修改，创建后单独绑定。</small></div></div>
            <div class="fw-afteritem"><span class="fw-afi"><Icon name="layers" size="s" /></span><div><b>只写入本防火墙</b><small>不改动其它规则组、标签或账号下的资源。</small></div></div>
          </div>
        </div>

        <!-- 右侧摘要 -->
        <aside class="fw-side" :class="{ risk: isEdit && riskDeltaKeys.length }">
          <template v-if="!isEdit">
            <div class="fw-sidehead"><span class="fw-overline"><i></i>本次创建</span><span class="fw-overline-en">CREATION REVIEW</span><span class="sp"></span><span class="fw-ready"><i></i>{{ selectedCanWrite ? '就绪' : '不可创建' }}</span></div>
            <div class="fw-ident">
              <span class="fw-mark"><Icon name="shield" size="l" /></span>
              <div class="fw-identcopy"><h2>{{ summaryTitle }}</h2><p>新建防火墙 · 规则版本 v1</p><div class="fw-identtags"><span v-for="t in form.tags" :key="t" class="fw-identtag">{{ t }}</span></div></div>
            </div>
            <div class="fw-acctline"><span class="fw-acctdot">{{ selectedAccount ? accountAvatar(selectedAccount) : '—' }}</span><b>{{ selectedAccount?.name || '未选择账号' }}</b><small>{{ selectedAccount?.email || '' }}</small><span class="sp"></span><span class="fw-perm"><Icon :name="selectedCanWrite ? 'check' : 'lock'" size="xs" />{{ selectedCanWrite ? 'firewall:read_write' : '只读权限' }}</span></div>
            <div class="fw-facts">
              <div class="fw-fact"><span>入站规则</span><b>{{ ruleCount('inbound') }} <small style="font-weight:400;color:#8ca096;font-size:var(--fs-caption)">条</small></b></div>
              <div class="fw-fact"><span>出站规则</span><b>{{ ruleCount('outbound') }} <small style="font-weight:400;color:#8ca096;font-size:var(--fs-caption)">条</small></b></div>
              <div class="fw-fact"><span>入站默认策略</span><b><i :class="form.inbound_policy === 'DROP' ? 'deny' : 'allow'">{{ form.inbound_policy === 'DROP' ? '拒绝 DROP' : '允许 ACCEPT' }}</i></b></div>
              <div class="fw-fact"><span>出站默认策略</span><b><i :class="form.outbound_policy === 'DROP' ? 'deny' : 'allow'">{{ form.outbound_policy === 'DROP' ? '拒绝 DROP' : '允许 ACCEPT' }}</i></b></div>
            </div>
            <div class="fw-sumbox">
              <div class="fw-boxhead"><span>风险检查</span><em>EXPOSURE CHECK</em><span class="sp"></span><span class="sum" :class="{ warn: riskCheck.warn }"><i></i>{{ riskCheck.summary }}</span></div>
              <div v-for="c in riskCheck.items" :key="c.id" class="fw-check" :class="{ warn: c.warn }"><span class="fw-checkico"><Icon :name="c.warn ? 'alert' : 'check'" size="xs" /></span><span><b>{{ c.title }}</b><small>{{ c.detail }}</small></span></div>
            </div>
            <div class="fw-flowsteps">
              <div class="fw-boxhead"><span>创建后自动完成</span><em>NEXT</em></div>
              <div class="fw-steps"><span class="fw-stepitem on"><b>1</b>创建防火墙</span><span class="fw-steparrow">→</span><span class="fw-stepitem"><b>2</b>立即启用</span><span class="fw-steparrow">→</span><span class="fw-stepitem"><b>3</b>绑定设备后生效</span></div>
              <div class="fw-stepnote">规则会先写入，但在绑定设备前<b>不会拦截任何流量</b>。</div>
            </div>
            <div class="fw-saveorder"><Icon name="info" size="xs" /><span>写入前会检查公网 SSH / RDP 与全端口放行；创建后可在编辑中停用。</span></div>
            <div class="fw-ctaarea">
              <div v-if="errorLines.length" class="fw-side-errors"><Icon name="alert" size="xs" /><div><span v-for="(e, i) in errorLines.slice(0, 4)" :key="i">{{ e }}</span></div></div>
              <div class="fw-ctameta"><Icon :name="canSubmit ? 'check' : 'info'" size="xs" />{{ ctaMeta }}</div>
              <div class="fw-ctaactions">
                <button type="button" class="fw-cancel" :disabled="submitting" @click="requestClose">取消</button>
                <button type="button" class="fw-primary" :disabled="!canSubmit" @click="submit"><span v-if="submitting" class="spin-ring"></span><Icon v-else name="plus" size="s" />{{ submitting ? '正在创建…' : '创建防火墙' }}<span v-if="!submitting" class="tailarrow"><Icon name="arrowr" size="s" /></span></button>
              </div>
              <div class="fw-ctafoot">创建后立即启用 · <b>规则版本从 v1 开始</b></div>
            </div>
          </template>

          <template v-else>
            <div class="fw-sidehead"><span class="fw-overline"><i></i>本次变更</span><span class="fw-overline-en">CHANGE REVIEW</span><span class="sp"></span><span class="fw-ready" :class="{ unsaved: hasChanges }"><i></i>{{ hasChanges ? changeCount + ' 项未保存' : '没有未保存的更改' }}</span></div>
            <div class="fw-ident">
              <span class="fw-mark"><Icon name="shield" size="l" /></span>
              <div class="fw-identcopy"><h2>{{ summaryTitle }}</h2><p v-if="labelChanged"><span class="old">原名 {{ original?.label }}</span><span class="slash">/</span>#{{ original?.id }}</p><p v-else>#{{ original?.id }} · 当前规则版本 v{{ currentVersion }}</p>
                <div class="fw-identtags"><span v-for="t in form.tags" :key="t" class="fw-identtag" :class="{ new: isNewTag(t) }">{{ t }}<template v-if="isNewTag(t)"> · 新增</template></span></div></div>
            </div>
            <div class="fw-acctline"><span class="fw-acctdot">{{ options.account ? accountAvatar(options.account) : '—' }}</span><b>{{ options.account?.name || '所属账号' }}</b><small>{{ options.account?.email || '' }}</small><span class="sp"></span><span class="fw-perm"><Icon :name="options.can?.write ? 'check' : 'lock'" size="xs" />{{ options.can?.write ? 'firewall:read_write' : '只读权限' }}</span></div>

            <div class="fw-changes">
              <div class="fw-boxhead"><span>变更清单</span><em>DIFF · {{ changeCount }}</em><span class="sp"></span><span v-if="changeCount" class="sum" :class="{ warn: riskDeltaKeys.length }"><i></i>{{ riskDeltaKeys.length ? '包含新增公网风险' : '本地校验通过' }}</span></div>
              <div v-if="!changeItems.length" class="fw-changefoot" style="border-top:0;padding-top:22px;padding-bottom:20px;white-space:normal;justify-content:center;display:flex">尚未做任何更改。修改名称、标签、状态、默认策略或规则后，这里会列出即将提交的内容。</div>
              <div v-for="(ch, i) in changeItems" :key="i" class="fw-change"><span class="ci" :class="ch.tone"><Icon :name="ch.icon" size="xs" /></span><span class="verb">{{ ch.verb }}</span><span v-if="ch.old" class="old">{{ ch.old }}</span><span v-if="ch.old && ch.new" class="arrow">→</span><span v-if="ch.new" class="new">{{ ch.new }}</span><span v-if="ch.tail" class="tail" :class="ch.tailTone">{{ ch.tail }}</span></div>
              <div v-if="changeItems.length" class="fw-changefoot"><Icon name="info" size="xs" />未改动：{{ unchangedSummary }}</div>
            </div>

            <div class="fw-facts">
              <div class="fw-fact"><span>规则版本</span><b><template v-if="rulesChanged"><span class="oldv">v{{ currentVersion }}</span><span class="arrow">→</span>v{{ expectedVersion }}</template><template v-else>v{{ currentVersion }}</template></b></div>
              <div class="fw-fact"><span>入站规则</span><b><template v-if="ruleCount('inbound') !== originalRuleCount('inbound')"><span class="oldv">{{ originalRuleCount('inbound') }}</span><span class="arrow">→</span>{{ ruleCount('inbound') }} <small style="font-weight:400;color:#8ca096;font-size:var(--fs-caption)">条</small></template><template v-else>{{ ruleCount('inbound') }} <small style="font-weight:400;color:#8ca096;font-size:var(--fs-caption)">条</small></template></b></div>
              <div class="fw-fact"><span>出站规则</span><b><template v-if="ruleCount('outbound') !== originalRuleCount('outbound')"><span class="oldv">{{ originalRuleCount('outbound') }}</span><span class="arrow">→</span>{{ ruleCount('outbound') }} <small style="font-weight:400;color:#8ca096;font-size:var(--fs-caption)">条</small></template><template v-else>{{ ruleCount('outbound') }} <small style="font-weight:400;color:#8ca096;font-size:var(--fs-caption)">条</small></template></b></div>
              <div class="fw-fact"><span>关联设备</span><b>{{ entities.length }} <small style="font-weight:400;color:#8ca096;font-size:var(--fs-caption)">{{ entities.length ? '自动生效' : '仅保存规则' }}</small></b></div>
            </div>

            <div class="fw-sumbox">
              <div class="fw-boxhead"><span>风险检查</span><em>EXPOSURE CHECK</em><span class="sp"></span><span class="sum" :class="{ warn: riskCheck.warn }"><i></i>{{ riskCheck.summary }}</span></div>
              <div v-for="c in riskCheck.items" :key="c.id" class="fw-check" :class="{ warn: c.warn }"><span class="fw-checkico"><Icon :name="c.warn ? 'alert' : 'check'" size="xs" /></span><span><b>{{ c.title }}</b><small>{{ c.detail }}</small></span></div>
            </div>
            <div class="fw-saveorder"><Icon name="info" size="xs" /><span v-if="hasChanges">保存顺序：<b>基本信息 → 规则整组替换</b>。只有实际变化的区块才会调用对应写接口；规则失败时页面会保留未保存内容并说明已生效部分。</span><span v-else>只有实际发生变化的区块才会写入 Linode；只改名称或标签不会递增规则版本。</span></div>

            <div class="fw-ctaarea">
              <div v-if="errorLines.length" class="fw-side-errors"><Icon name="alert" size="xs" /><div><span v-for="(e, i) in errorLines.slice(0, 4)" :key="i">{{ e }}</span></div></div>
              <div class="fw-ctameta"><Icon :name="canSubmit ? 'check' : 'info'" size="xs" />{{ ctaMeta }}</div>
              <div class="fw-ctaactions">
                <button type="button" class="fw-cancel" :disabled="submitting" @click="requestClose">取消</button>
                <button type="button" class="fw-primary" :disabled="!canSubmit" @click="submit"><span v-if="submitting" class="spin-ring"></span><Icon v-else name="check" size="s" />{{ ctaLabel }}<span v-if="!submitting" class="tailarrow"><Icon name="arrowr" size="s" /></span></button>
              </div>
              <div class="fw-ctafoot">{{ isEdit ? (hasChanges ? '写入前不会应用任何变更 · 保存后以 API 返回的版本与指纹为准' : '修改任意字段后即可保存') : '创建后立即启用 · 规则版本从 v1 开始' }}</div>
            </div>
          </template>
        </aside>
      </div>

      <div class="fw-pagefoot"><span>页面数据通过面板服务读取自当前账号的 Linode API；实际写入结果以 Linode API 返回为准。</span><span class="sp"></span><span class="mono">{{ isEdit ? 'LUMEN · FIREWALLS · EDIT' : 'LUMEN · FIREWALLS · CREATE' }}</span></div>
    </div>
  </div>

  <Modal :show="confirmLeave" title="放弃未保存的更改？" icon="alert" :width="460" @close="confirmLeave = false">
    <div class="note o" style="margin-bottom:4px">{{ discardText }}</div>
    <template #footer><button type="button" class="btn" @click="confirmLeave = false">继续编辑</button><button type="button" class="btn d" @click="discardAndClose"><Icon name="trash" size="s" />放弃更改</button></template>
  </Modal>

  <Teleport to="body">
    <div v-if="ruleModal.open" class="fw-shade" @mousedown.self="closeRuleModal">
      <div class="fw-modal fw-rulemodal" role="dialog" aria-modal="true" aria-label="规则编辑器">
        <header class="fw-modal-head">
          <span class="fw-modal-mark"><Icon name="filter" size="l" /></span>
          <div class="fw-modal-titlewrap">
            <div class="fw-modal-eyebrow"><i></i>{{ ruleModal.direction === 'inbound' ? 'INBOUND' : 'OUTBOUND' }} RULE / {{ ruleModal.mode === 'add' ? 'ADD RULE' : 'EDIT RULE' }}</div>
            <h2>{{ ruleModal.mode === 'add' ? '添加' : '编辑' }}{{ DIR_NAME[ruleModal.direction] }}规则</h2>
            <p class="fw-modal-sub">{{ summaryTitle }} · {{ DIR_NAME[ruleModal.direction] }}规则 · {{ rulePositionText }}</p>
          </div>
          <button type="button" class="fw-close" aria-label="关闭规则编辑器" :disabled="submitting" @click="closeRuleModal"><Icon name="x" size="s" /></button>
        </header>
        <div class="fw-modal-body">
          <div class="fw-modal-sec">
            <div class="fw-modal-sechead"><span>匹配流量</span><em>MATCH</em><span class="sp"></span><span class="muted">按顺序匹配，命中后停止</span></div>
            <div class="fw-formrow matchrow">
              <div class="fw-field">
                <label class="fw-fieldlabel">协议 <em class="fw-req">*</em></label>
                <div class="fw-segment fw-proto-seg" :class="{ err: ruleErrors.protocol }">
                  <button v-for="p in RULE_PROTOCOLS" :key="p" type="button" :class="{ on: ruleDraft.protocolMode === p }" :disabled="submitting" @click="setRuleProtocol(p)">{{ p === 'OTHER' ? '其他协议' : p }}</button>
                </div>
                <div v-if="ruleDraft.protocolMode === 'OTHER'" class="fw-otherproto"><div class="fw-control" :class="{ err: ruleErrors.protocol }"><input v-model="ruleDraft.protocolOther" inputmode="numeric" maxlength="3" placeholder="IANA 协议号，如 50（ESP）" aria-label="IANA 协议号" :disabled="submitting" @input="ruleDraft.protocolOther = ruleDraft.protocolOther.replace(/[^0-9]/g, '')" /></div></div>
                <div class="fw-hint" :class="{ err: ruleErrors.protocol }">{{ ruleErrors.protocol || (ruleDraft.protocolMode === 'OTHER' ? '填写 0–255 的十进制 IANA 协议号；6 / 17 / 132 支持端口。' : 'TCP / UDP / SCTP 支持端口；其他协议不填写端口。') }}</div>
              </div>
              <div class="fw-field">
                <label class="fw-fieldlabel">端口 <span v-if="ruleSupportsPorts" class="fw-optional">可留空</span></label>
                <template v-if="ruleSupportsPorts">
                  <div class="fw-inputgroup"><div class="fw-control" :class="{ focus: activeRuleField === 'ports', err: ruleErrors.ports }"><input v-model="ruleDraft.ports" inputmode="numeric" placeholder="全部端口" aria-label="端口" :disabled="submitting" @focus="activeRuleField = 'ports'" @blur="activeRuleField = ''" /></div><span class="suffix">1–65535</span></div>
                  <div class="fw-hint" :class="{ err: ruleErrors.ports }">{{ ruleErrors.ports || '留空 = 全部端口；如 80, 443, 8000-8010' }}</div>
                </template>
                <template v-else>
                  <div class="fw-control locked"><Icon name="lock" size="xs" />该协议不携带端口</div>
                  <div class="fw-hint">仅 TCP / UDP / SCTP（6 / 17 / 132）可填写端口。</div>
                </template>
              </div>
            </div>
          </div>

          <div class="fw-modal-sec">
            <div class="fw-fieldlabel">{{ ruleModal.direction === 'inbound' ? '来源地址' : '目标地址' }} <em class="fw-req">*</em><span class="fw-count">{{ ruleDraft.tokens.length }} / {{ FW_ADDRESSES_MAX }}</span></div>
            <div class="fw-addressbox" :class="{ err: ruleErrors.addresses }">
              <span v-for="(tok, ti) in ruleDraft.tokens" :key="tok.family + ':' + tok.address" class="fw-addr" :class="{ any: tok.address === '0.0.0.0/0' || tok.address === '::/0', mono: tok.family === 'ipv6' || tok.address.includes('/') || tok.locked, locked: tok.locked }">{{ displayToken(tok) }}<button v-if="!tok.locked" type="button" class="fw-tagx" :aria-label="'移除地址 ' + tok.address" :disabled="submitting" @click="removeToken(ti)">×</button><Icon v-else name="lock" size="xs" /></span>
              <input v-model="ruleDraft.addressInput" class="fw-addrin" placeholder="添加 IP 或 CIDR，按 Enter" aria-label="添加地址或 CIDR" :disabled="submitting" @keydown.enter.prevent="addAddressToken" @input="ruleDraft.addressError = ''" />
            </div>
            <div v-if="ruleErrors.addresses" class="fw-field-error">{{ ruleErrors.addresses }}</div>
            <div class="fw-quickaddrs">
              <span>快速加入</span>
              <button type="button" class="fw-quickchip" :disabled="submitting || hasToken('0.0.0.0/0')" @click="quickAdd('v4')"><Icon name="plus" size="xs" />所有 IPv4</button>
              <button type="button" class="fw-quickchip" :disabled="submitting || hasToken('::/0')" @click="quickAdd('v6')"><Icon name="plus" size="xs" />所有 IPv6</button>
              <span class="note">裸 IP 会自动补全为 /32 或 /128</span>
            </div>
          </div>

          <div class="fw-formrow metarow">
            <div class="fw-field">
              <label class="fw-fieldlabel">动作 <em class="fw-req">*</em></label>
              <div class="fw-segment fw-action-seg"><button type="button" class="allow" :class="{ on: ruleDraft.action === 'ACCEPT' }" :disabled="submitting" @click="ruleDraft.action = 'ACCEPT'">允许</button><button type="button" class="deny" :class="{ on: ruleDraft.action === 'DROP' }" :disabled="submitting" @click="ruleDraft.action = 'DROP'">拒绝</button></div>
              <div class="fw-hint" :class="{ err: ruleErrors.action }">{{ ruleErrors.action || '命中后立即停止继续匹配。' }}</div>
            </div>
            <div class="fw-field">
              <label class="fw-fieldlabel" for="fw-rule-name">规则名称 <span class="fw-optional">可选</span><span class="fw-count">{{ ruleDraft.label.trim().length }} / {{ FW_RULE_LABEL_MAX }}</span></label>
              <div class="fw-control" :class="{ err: ruleErrors.label }"><input id="fw-rule-name" v-model="ruleDraft.label" :maxlength="FW_RULE_LABEL_MAX" placeholder="例如 metrics-office" aria-label="规则名称" :disabled="submitting" /></div>
              <div class="fw-hint" :class="{ err: ruleErrors.label }">{{ ruleErrors.label || '3–32 个字符；留空时显示为未命名规则。' }}</div>
            </div>
            <div class="fw-field">
              <label class="fw-fieldlabel" for="fw-rule-desc">说明 <span class="fw-optional">可选</span><span class="fw-count">{{ ruleDraft.description.trim().length }} / {{ FW_RULE_DESC_MAX }}</span></label>
              <div class="fw-control" :class="{ err: ruleErrors.description }"><input id="fw-rule-desc" v-model="ruleDraft.description" :maxlength="FW_RULE_DESC_MAX" placeholder="仅用于展示，不影响匹配" aria-label="说明" :disabled="submitting" /></div>
              <div class="fw-hint" :class="{ err: ruleErrors.description }">{{ ruleErrors.description || '仅用于描述，不影响流量匹配。' }}</div>
            </div>
          </div>

          <div class="fw-rulepreview" :class="{ deny: ruleDraft.action === 'DROP' }">
            <span class="fw-previewico"><Icon name="shield" size="s" /></span>
            <div class="fw-previewcopy"><small>规则预览 · {{ DIR_NAME[ruleModal.direction] }}</small><p>{{ rulePreviewText }}</p></div>
            <span class="fw-previewpos">{{ rulePositionText }}</span>
          </div>
        </div>
        <footer class="fw-modal-foot">
          <span class="fw-modalfoot-note"><Icon name="info" size="xs" />仅加入本次编辑草稿，保存防火墙后才会生效。</span>
          <button type="button" class="fw-cancel" :disabled="submitting" @click="closeRuleModal">取消</button>
          <button type="button" class="fw-primary witharrow" :disabled="submitting" @click="saveRule"><Icon :name="ruleModal.mode === 'add' ? 'plus' : 'check'" size="xs" />{{ ruleModal.mode === 'add' ? '添加' + DIR_NAME[ruleModal.direction] + '规则' : '更新规则' }}</button>
        </footer>
      </div>
    </div>

    <div v-if="riskModal" class="fw-shade" @mousedown.self="riskModal = false">
      <div class="fw-modal fw-riskmodal" role="dialog" aria-modal="true" aria-label="确认新增公网风险">
        <header class="fw-modal-head">
          <span class="fw-modal-mark red"><Icon name="alert" size="l" /></span>
          <div class="fw-modal-titlewrap">
            <div class="fw-modal-eyebrow"><i></i>SAVE GUARD / RISK CONFIRMATION</div>
            <h2>{{ riskDialog.title }}</h2>
            <p class="fw-modal-sub">{{ riskDialog.subtitle }}</p>
          </div>
          <button type="button" class="fw-close" aria-label="关闭风险确认" :disabled="submitting" @click="riskModal = false"><Icon name="x" size="s" /></button>
        </header>
        <div class="fw-modal-body fw-riskbody">
          <div class="fw-riskhero">
            <div class="rhtop"><span class="riskglyph"><Icon name="alert" size="xs" /></span><span>{{ riskDialog.heroLabel }}</span><span class="pill">{{ riskDialog.primaryLabel }}</span><span class="sp"></span><span class="mono" style="font-size:var(--fs-caption);color:#a38877">INBOUND{{ riskDialog.position ? ' · #' + riskDialog.position : '' }}</span></div>
            <p class="rhsentence">{{ riskDialog.sentence }}</p>
            <div class="fw-flowpills">
              <span v-for="(p, pi) in riskDialog.pills" :key="p.text + pi" class="fw-rp" :class="p.cls">{{ p.text }}</span>
            </div>
          </div>
          <ul class="fw-riskpoints">
            <li v-for="(b, bi) in riskDialog.bullets" :key="bi"><span class="bullet"></span><span><b>{{ b.title }}</b>{{ b.text }}</span></li>
          </ul>
          <div class="fw-safealt"><Icon name="shield" size="xs" /><span><b>更安全的做法：</b>{{ riskDialog.alternative }}</span></div>
        </div>
        <footer class="fw-modal-foot">
          <span class="fw-modalfoot-note"><Icon name="info" size="xs" />返回修改不会丢失当前编辑</span>
          <button type="button" class="fw-primary" :disabled="submitting" @click="riskModal = false"><Icon name="arrowl" size="xs" />返回修改</button>
          <button type="button" class="fw-dangerbtn" :disabled="submitting" @click="confirmRisk"><Icon name="alert" size="xs" />仍然保存</button>
        </footer>
      </div>
    </div>
  </Teleport>
</div>`,
  setup(props, { emit }) {
    const isEdit = computed(() => props.mode === 'edit');
    const options = ref(null);
    const loadingOptions = ref(true);
    const optionsError = ref('');
    const submitting = ref(false);
    const submitErrors = ref([]);
    const partialNotice = ref('');
    const confirmLeave = ref(false);
    const attempted = ref(false);
    const activeField = ref('');
    const activeRuleField = ref('');
    const tagInput = ref('');
    const tagError = ref('');
    const touched = reactive({ label: false, tags: false });
    const original = ref(null);
    const baselineRules = ref(safeBaseline());
    const direction = ref('inbound');
    const dragFrom = ref(-1);
    const dragOver = ref(-1);
    const riskModal = ref(false);
    const pendingRisk = ref([]);
    let seq = 0;

    const form = reactive({
      accountId: '', label: '', tags: [], status: 'enabled',
      rules: { inbound: [], outbound: [] },
      inbound_policy: 'DROP', outbound_policy: 'ACCEPT',
    });
    const ruleModal = reactive({ open: false, mode: 'add', direction: 'inbound', index: -1, touched: false });
    const ruleDraft = reactive({
      protocolMode: 'TCP', protocolOther: '', ports: '', action: 'ACCEPT', label: '', description: '',
      tokens: [], addressInput: '', addressError: '',
    });

    const accounts = computed(() => options.value?.accounts || []);
    const selectedAccount = computed(() => accounts.value.find(a => a.id === form.accountId) || null);
    const selectedCanWrite = computed(() => !!selectedAccount.value?.canWrite);
    const writableCount = computed(() => accounts.value.filter(a => a.canWrite).length);
    const entities = computed(() => Array.isArray(original.value?.entities) ? original.value.entities : []);
    const deviceTags = computed(() => entities.value.slice(0, 4).map((dv, i) => ({ ...dv, key: `${dv.type || 'device'}:${dv.id ?? i}` })));
    const originalTags = computed(() => Array.isArray(original.value?.tags) ? original.value.tags : []);
    const currentVersion = computed(() => Number(original.value?.rules?.version) || 1);

    function accountAvatar(a) { return String(a?.name || '?').trim().slice(0, 1) || '?'; }
    function ruleCount(dir) { return form.rules[dir].filter(r => !r._deleted).length; }
    function originalRuleCount(dir) { return (baselineRules.value?.[dir] || []).length; }
    const allRuleCount = computed(() => ruleCount('inbound') + ruleCount('outbound'));
    const remainingRules = computed(() => Math.max(0, FW_RULES_MAX - allRuleCount.value));
    const activeRules = computed(() => form.rules[direction.value]);
    const activePolicy = computed(() => form[policyKey(direction.value)]);
    const origPolicy = dir => baselineRules.value?.[policyKey(dir)] || 'DROP';
    function policyChangedFor(dir) { return form[policyKey(dir)] !== origPolicy(dir); }

    function makeClientRule(rule, { isNew = false, origIndex = -1, origKey = null } = {}) {
      return { ...clone(rule), _clientId: 'rule-' + (++seq), _new: !!isNew, _deleted: false, _origIndex: origIndex, _orig: origKey ?? ruleFingerprint(rule) };
    }
    function ruleChanged(r) { return !!r && !r._new && !r._deleted && ruleFingerprint(plainRule(r)) !== r._orig; }
    function dirReordered(dir) {
      const arr = form.rules[dir].filter(r => !r._new && !r._deleted);
      for (let i = 1; i < arr.length; i++) if (arr[i]._origIndex < arr[i - 1]._origIndex) return true;
      return false;
    }
    function hasDirChanges(dir) {
      if (!isEdit.value) return ruleCount(dir) > 0 || !!(allRuleCount.value === 0 && (dir === 'inbound' ? form.inbound_policy !== 'DROP' : form.outbound_policy !== 'ACCEPT'));
      const arr = form.rules[dir];
      return arr.some(r => r._deleted || r._new || ruleChanged(r)) || policyChangedFor(dir) || dirReordered(dir);
    }
    function dirBadge(dir) {
      if (!isEdit.value) return '';
      const arr = form.rules[dir];
      const add = arr.filter(r => r._new && !r._deleted).length;
      const mod = arr.filter(r => ruleChanged(r)).length;
      const del = arr.filter(r => r._deleted).length;
      if (!add && !mod && !del && !policyChangedFor(dir) && !dirReordered(dir)) return '';
      if (add && !mod && !del) return '+' + add;
      if (del || mod || policyChangedFor(dir) || dirReordered(dir)) return add ? '+' + add : '已改';
      return '';
    }

    const origRulesForCompare = computed(() => baselineRules.value);
    const currentNormalized = computed(() => normalizeRuleSetInput({
      inbound: form.rules.inbound.filter(r => !r._deleted).map(plainRule),
      outbound: form.rules.outbound.filter(r => !r._deleted).map(plainRule),
      inbound_policy: form.inbound_policy,
      outbound_policy: form.outbound_policy,
    }));
    const rulesChanged = computed(() => !!currentNormalized.value.rules && rulesFingerprint(currentNormalized.value.rules) !== rulesFingerprint(origRulesForCompare.value));
    const expectedVersion = computed(() => currentVersion.value + (rulesChanged.value ? 1 : 0));

    const labelChanged = computed(() => isEdit.value && form.label.trim() !== String(original.value?.label || ''));
    const tagsChanged = computed(() => isEdit.value && JSON.stringify(form.tags) !== JSON.stringify(originalTags.value));
    const statusChanged = computed(() => isEdit.value && form.status !== (original.value?.status === 'disabled' ? 'disabled' : 'enabled'));
    function isNewTag(t) { return isEdit.value && !originalTags.value.includes(t); }

    function entityLabel(dv) {
      if (dv.type === 'linode_interface' && dv.parent_entity?.label) return `${dv.parent_entity.label} · 接口 #${dv.id}`;
      return dv.label || `#${dv.id}`;
    }
    function deviceIcon(dv) { return dv.type === 'nodebalancer' ? 'lb' : dv.type === 'linode_interface' ? 'link' : 'server'; }
    function deviceLabel(dv) { return entityLabel(dv); }

    const labelProblem = computed(() => validateFirewallLabel(form.label));
    const duplicateFirewall = computed(() => {
      const s = form.label.trim().toLowerCase();
      if (!s) return null;
      return store.res.firewalls.items.find(f => f.accountId === form.accountId
        && String(f.label || '').toLowerCase() === s
        && !(isEdit.value && String(f.id) === String(original.value?.id))) || null;
    });
    const nameProblem = computed(() => labelProblem.value || (duplicateFirewall.value ? `该账号下已存在同名防火墙「${form.label.trim()}」，请换一个名称` : null));
    const showLabelError = computed(() => !!nameProblem.value && (touched.label || (isEdit.value && labelChanged.value)));
    const nameHint = computed(() => {
      if (showLabelError.value) return nameProblem.value;
      if (isEdit.value && labelChanged.value) return `原名称：${original.value?.label}`;
      return '字母或数字开头结尾；支持 - _ .；全账号唯一。';
    });

    function pendingTagParts() { return tagInput.value.split(/[,，]/).map(s => s.trim()).filter(Boolean); }
    const tagProblem = computed(() => {
      if (tagError.value) return tagError.value;
      if (!tagInput.value.trim()) return '';
      const n = normalizeTags([...form.tags, ...pendingTagParts()]);
      return n.errors[0] || '';
    });
    const tagInputShowsError = computed(() => !!tagProblem.value && (!!tagError.value || touched.tags || !!tagInput.value.trim()));
    const tagHint = computed(() => tagProblem.value || (form.tags.length >= FW_TAGS_MAX ? `标签最多 ${FW_TAGS_MAX} 个` : '用于检索与分组；沿用全局标签规则。'));
    function commitTag() {
      if (submitting.value) return true;
      const parts = pendingTagParts();
      if (!parts.length) { tagInput.value = ''; tagError.value = ''; return true; }
      const n = normalizeTags([...form.tags, ...parts]);
      if (n.errors.length) { tagError.value = n.errors[0]; return false; }
      form.tags = n.tags; tagInput.value = ''; tagError.value = ''; touched.tags = true; submitErrors.value = []; return true;
    }
    function removeTag(i) { if (submitting.value) return; form.tags.splice(i, 1); tagError.value = ''; submitErrors.value = []; }
    function toggleStatus() { if (submitting.value) return; form.status = form.status === 'enabled' ? 'disabled' : 'enabled'; submitErrors.value = []; }
    function setPolicy(dir, policy) { if (submitting.value) return; form[policyKey(dir)] = policy; submitErrors.value = []; }
    function selectAccount(account) { if (submitting.value || !account.canWrite) return; form.accountId = account.id; submitErrors.value = []; }

    function protoLabel(r) { return protocolLabel(r?.protocol); }
    function protoClass(r) { const p = String(r?.protocol || '').toUpperCase(); return ['TCP', 'UDP', 'ICMP', 'ALL', 'IPENCAP'].includes(p) ? p : ''; }
    function addressChips(r) {
      return addressList(r).map(a => ({ text: displayAddress(a), cls: (a === '0.0.0.0/0' || a === '::/0') ? 'any' : (String(a).startsWith('pl::') ? 'mono locked' : 'mono') }));
    }
    function rowClass(r) {
      if (!isEdit.value) return {};
      return { 'fw-newrow': !!r._new && !r._deleted, 'fw-modrow': ruleChanged(r), 'fw-removerow': !!r._deleted };
    }
    function rowMark(r) {
      if (!isEdit.value) return null;
      if (r._deleted) return { text: '保存后删除', cls: 'rm' };
      if (r._new) return { text: '新增', cls: '' };
      if (ruleChanged(r)) return { text: '已修改', cls: 'mod' };
      return null;
    }

    const changeItems = computed(() => {
      if (!isEdit.value || !original.value) return [];
      const out = [];
      if (labelChanged.value) out.push({ icon: 'edit', tone: '', verb: '名称', old: original.value.label, new: form.label.trim() });
      if (tagsChanged.value) {
        const added = form.tags.filter(t => !originalTags.value.includes(t)).length;
        const removed = originalTags.value.filter(t => !form.tags.includes(t)).length;
        out.push({ icon: 'tag', tone: added ? 'add' : 'rm', verb: '标签', old: originalTags.value.join(', ') || '无', new: form.tags.join(', ') || '无', tail: added ? `+${added}` : (removed ? `−${removed}` : ''), tailTone: added ? 'green' : '' });
      }
      if (statusChanged.value) out.push({ icon: 'power', tone: '', verb: '状态', old: STATUS_NAME[original.value.status === 'disabled' ? 'disabled' : 'enabled'], new: STATUS_NAME[form.status] });
      for (const dir of ['inbound', 'outbound']) {
        if (policyChangedFor(dir)) out.push({ icon: 'shield', tone: '', verb: `${DIR_NAME[dir]}默认策略`, old: POLICY_SHORT[origPolicy(dir)], new: POLICY_SHORT[form[policyKey(dir)]] });
        for (const r of form.rules[dir]) {
          if (r._deleted) out.push({ icon: 'minus', tone: 'rm', verb: `${DIR_NAME[dir]}规则`, old: r.label || '未命名规则', new: '', tail: '保存后移除' });
          else if (r._new) out.push({ icon: 'plus', tone: 'add', verb: `${DIR_NAME[dir]}规则`, new: '+ ' + (r.label || '未命名规则'), tail: fullRuleText(r), tailTone: 'green' });
          else if (ruleChanged(r)) {
            const before = baselineRules.value?.[dir]?.[r._origIndex];
            out.push({ icon: 'edit', tone: '', verb: `${DIR_NAME[dir]}规则`, old: before?.label || '未命名规则', new: r.label || '未命名规则', tail: '已修改' });
          }
        }
        if (dirReordered(dir)) out.push({ icon: 'grip', tone: '', verb: `${DIR_NAME[dir]}规则顺序`, new: '调整匹配优先级', tail: '顺序变更' });
      }
      return out;
    });
    const changeCount = computed(() => changeItems.value.length);
    const hasChanges = computed(() => isEdit.value && changeItems.value.length > 0);
    const unchangedSummary = computed(() => {
      const list = [];
      if (!labelChanged.value) list.push('名称');
      if (!tagsChanged.value) list.push('标签');
      if (!statusChanged.value) list.push('状态');
      if (!policyChangedFor('inbound')) list.push('入站默认策略');
      if (!policyChangedFor('outbound')) list.push('出站默认策略');
      if (!changeItems.value.some(c => c.verb.includes('规则'))) list.push('规则');
      list.push('关联设备');
      return list.join('、');
    });

    const currentRulesForRisk = computed(() => currentNormalized.value.rules);
    const riskDeltaKeys = computed(() => fwRiskDelta(origRulesForCompare.value, currentRulesForRisk.value || {}));
    const afterRiskKeys = computed(() => currentRulesForRisk.value ? fwRisks({ rules: currentRulesForRisk.value }).map(r => r.key) : []);
    const riskCheck = computed(() => {
      const keys = afterRiskKeys.value;
      const warn = keys.length > 0;
      const items = [];
      const policy = form.inbound_policy;
      if (policy === 'DROP') items.push({ id: 'default', warn: false, title: '默认拒绝入站', detail: '未命中规则的连接将被拒绝' });
      else if (keys.includes('open')) items.push({ id: 'default', warn: true, title: '入站默认允许', detail: '未命中规则的连接会被直接放行' });
      else items.push({ id: 'default', warn: false, title: '默认允许入站 · 有 DROP 规则兜底', detail: '请确认 DROP 规则位于所有 ACCEPT 规则之前' });
      if (keys.includes('ssh')) items.push({ id: 'ssh', warn: true, title: 'SSH 对公网', detail: '任意公网地址可访问 TCP 22' });
      else items.push({ id: 'ssh', warn: false, title: 'SSH 未对公网开放', detail: '未发现从所有地址放行 22 端口的规则' });
      if (keys.includes('rdp')) items.push({ id: 'rdp', warn: true, title: 'RDP 对公网', detail: '任意公网地址可访问 TCP 3389' });
      if (keys.includes('open')) items.push({ id: 'open', warn: true, title: '全端口公网放行', detail: '存在 ALL、无端口限制或默认允许的公网入站' });
      else items.push({ id: 'open', warn: false, title: '无全端口公网放行', detail: '未发现 ALL 或缺少端口限制的公网允许规则' });
      return {
        warn,
        summary: keys.length ? (riskDeltaKeys.value.length ? `新增 ${riskDeltaKeys.value.length} 项风险` : `已有 ${keys.length} 项风险，未扩大`) : '未发现明显风险',
        items,
      };
    });

    const validationErrors = computed(() => {
      if (!options.value) return ['仍在读取账号资源'];
      const out = [];
      if (!selectedCanWrite.value) out.push('该账号的 Token 没有防火墙（Firewalls）的读写权限，无法创建或编辑防火墙');
      if (!form.accountId) out.push('请选择归属账号');
      if (nameProblem.value) out.push(nameProblem.value);
      if (tagProblem.value) out.push(tagProblem.value);
      if (currentNormalized.value.errors.length) out.push(...currentNormalized.value.errors);
      return [...new Set(out)];
    });
    const errorLines = computed(() => {
      const out = [...submitErrors.value];
      if (showLabelError.value) out.unshift(nameProblem.value);
      if (tagProblem.value && (tagError.value || touched.tags || tagInput.value.trim())) out.unshift(tagProblem.value);
      if (!selectedCanWrite.value) out.unshift('该账号的 Token 没有防火墙（Firewalls）的读写权限，无法创建或编辑防火墙');
      return [...new Set(out.filter(Boolean))];
    });
    const canSubmit = computed(() => {
      if (!options.value || loadingOptions.value || submitting.value) return false;
      if (!selectedCanWrite.value || !currentNormalized.value.rules) return false;
      if (validationErrors.value.length) return false;
      if (!isEdit.value) return form.label.trim().length > 0 && !!form.accountId;
      return changeItems.value.length > 0;
    });

    const summaryTitle = computed(() => form.label.trim() || '未命名防火墙');
    const writable = computed(() => writableCount.value > 0);
    const headSubtitle = computed(() => isEdit.value
      ? `修改 ${original.value?.label || '防火墙'} 的名称、标签、启停与规则；右侧汇总实际的未保存变更。`
      : '定义默认策略与入站 / 出站规则；创建后仍可继续编辑。');
    const headStatus = computed(() => {
      if (submitting.value) return '正在保存…';
      if (!hasChanges.value) return '没有未保存的更改';
      const bad = !selectedCanWrite.value || !!nameProblem.value || !!tagProblem.value || currentNormalized.value.errors.length > 0;
      return `${changeCount.value} 项未保存${bad ? ' · 需要修正' : ' · 本地校验通过'}`;
    });
    const ctaMeta = computed(() => {
      if (!selectedCanWrite.value) return '当前账号只有只读权限，无法保存';
      if (isEdit.value) {
        if (!hasChanges.value) return '尚未修改任何内容';
        const bits = [];
        if (labelChanged.value || tagsChanged.value || statusChanged.value) bits.push('基本信息');
        if (rulesChanged.value) bits.push('规则');
        return `${changeCount.value} 项变更将在保存后生效：${bits.join(' + ') || '基本信息'}`;
      }
      if (!form.label.trim()) return '请先填写防火墙名称';
      if (nameProblem.value) return '请先修正防火墙名称';
      if (tagProblem.value) return '请先修正标签';
      if (currentNormalized.value.errors.length) return '请先修正规则错误';
      return `名称、标签与 ${allRuleCount.value} 条规则已填写完整`;
    });
    const ctaLabel = computed(() => submitting.value ? '正在保存…' : (partialNotice.value ? '重试规则更新' : '保存变更'));
    const discardText = computed(() => isEdit.value
      ? '名称、状态、默认策略或规则变更尚未保存；放弃后，防火墙会保持修改前的状态。'
      : '当前填写的防火墙名称、标签或规则尚未保存；放弃后不会创建防火墙。');
    const isDirty = computed(() => {
      if (!options.value || submitting.value) return false;
      if (isEdit.value) return changeItems.value.length > 0 || !!tagInput.value.trim();
      return !!form.label.trim() || form.tags.length > 0 || form.rules.inbound.length > 0 || form.rules.outbound.length > 0
        || form.inbound_policy !== 'DROP' || form.outbound_policy !== 'ACCEPT';
    });

    // ----- rule editor -----
    const ruleProtocolValue = computed(() => ruleDraft.protocolMode === 'OTHER' ? ruleDraft.protocolOther.trim() : ruleDraft.protocolMode);
    const ruleSupportsPorts = computed(() => protocolSupportsPorts(ruleProtocolValue.value));
    function draftAddresses() {
      const out = {};
      for (const t of ruleDraft.tokens) {
        const family = t.family === 'ipv6' ? 'ipv6' : 'ipv4';
        if (!out[family]) out[family] = [];
        if (!out[family].includes(t.address)) out[family].push(t.address);
      }
      return out;
    }
    const ruleDraftRaw = computed(() => {
      const rule = { protocol: ruleProtocolValue.value, action: ruleDraft.action, label: ruleDraft.label.trim(), description: ruleDraft.description.trim(), addresses: draftAddresses() };
      if (ruleSupportsPorts.value && ruleDraft.ports.trim()) rule.ports = ruleDraft.ports.trim();
      if (!ruleDraft.label.trim()) delete rule.label;
      if (!ruleDraft.description.trim()) delete rule.description;
      return rule;
    });
    const ruleValidation = computed(() => normalizeRuleInput(ruleDraftRaw.value));
    const ruleErrors = computed(() => {
      const out = ruleModal.touched ? { ...ruleValidation.value.fields } : {};
      if (ruleDraft.addressError && !out.addresses) out.addresses = ruleDraft.addressError;
      return out;
    });
    const rulePreviewText = computed(() => {
      const action = ruleDraft.action === 'ACCEPT' ? '允许' : '拒绝';
      const verb = ruleModal.direction === 'outbound' ? '发往' : '来自';
      const addrs = [...new Set(ruleDraft.tokens.map(displayToken))];
      const proto = ruleProtocolValue.value ? (ruleDraft.protocolMode === 'OTHER' ? protocolLabel(ruleDraft.protocolOther) : ruleDraft.protocolMode) : '其他协议';
      const portText = ruleSupportsPorts.value ? (ruleDraft.ports.trim() ? ` / ${ruleDraft.ports.trim()}` : ' / 全部端口') : '';
      return `${action} ${verb} ${addrs.join('、') || '尚未选择地址'} 的 ${proto}${portText} 流量`;
    });
    const rulePositionText = computed(() => {
      if (ruleModal.mode === 'edit' && ruleModal.index >= 0) return `排在第 ${ruleModal.index + 1} 位`;
      return `排在第 ${ruleCount(ruleModal.direction) + 1} 位`;
    });
    function displayToken(tok) { return displayAddress(tok.address); }
    function hasToken(address) { return ruleDraft.tokens.some(t => t.address === address); }
    function setRuleProtocol(p) { if (submitting.value) return; ruleDraft.protocolMode = p; if (p !== 'OTHER') ruleDraft.protocolOther = ''; ruleDraft.addressError = ''; }
    function addAddressToken() {
      if (submitting.value) return false;
      const raw = ruleDraft.addressInput.trim();
      if (!raw) { ruleDraft.addressError = ''; return true; }
      const parts = raw.split(/[\s,，]+/).filter(Boolean);
      const added = [];
      const invalid = [];
      for (const part of parts) {
        const c = classifyAddressEntry(part);
        if (c.error) { invalid.push(part); continue; }
        if (ruleDraft.tokens.some(t => t.address === c.address) || added.some(t => t.address === c.address)) continue;
        if (ruleDraft.tokens.length + added.length >= FW_ADDRESSES_MAX) { invalid.push(part); ruleDraft.addressError = `每条规则最多 ${FW_ADDRESSES_MAX} 个地址或网段`; break; }
        added.push({ address: c.address, family: c.family, locked: false });
      }
      ruleDraft.tokens.push(...added);
      if (invalid.length) {
        const first = invalid[0];
        ruleDraft.addressError = ruleDraft.addressError || classifyAddressEntry(first).error || '请输入有效的 IPv4 / IPv6 地址或 CIDR';
        ruleDraft.addressInput = invalid.join(', ');
        ruleModal.touched = true;
        return false;
      }
      ruleDraft.addressInput = '';
      ruleDraft.addressError = '';
      return true;
    }
    function removeToken(i) { if (submitting.value || ruleDraft.tokens[i]?.locked) return; ruleDraft.tokens.splice(i, 1); ruleDraft.addressError = ''; }
    function quickAdd(kind) {
      if (submitting.value) return;
      const address = kind === 'v6' ? '::/0' : '0.0.0.0/0';
      if (hasToken(address)) return;
      if (ruleDraft.tokens.length >= FW_ADDRESSES_MAX) { ruleDraft.addressError = `每条规则最多 ${FW_ADDRESSES_MAX} 个地址或网段`; return; }
      ruleDraft.tokens.push({ address, family: kind === 'v6' ? 'ipv6' : 'ipv4', locked: false });
      ruleDraft.addressError = '';
    }
    function resetRuleDraft() {
      Object.assign(ruleDraft, { protocolMode: 'TCP', protocolOther: '', ports: '', action: 'ACCEPT', label: '', description: '', tokens: [], addressInput: '', addressError: '' });
      activeRuleField.value = '';
    }
    function openAddRule(dir) {
      if (submitting.value) return;
      if (allRuleCount.value >= FW_RULES_MAX) { toast.push({ type: 'warn', title: '已达到规则上限', desc: `入站与出站规则合计最多 ${FW_RULES_MAX} 条` }); return; }
      direction.value = dir;
      ruleModal.mode = 'add'; ruleModal.direction = dir; ruleModal.index = -1; ruleModal.touched = false;
      resetRuleDraft();
      ruleModal.open = true;
      nextTick(() => document.querySelector('.fw-rulemodal input[aria-label="端口"]')?.focus());
    }
    function openEditRule(dir, idx) {
      if (submitting.value) return;
      const r = form.rules[dir][idx];
      if (!r || r._deleted || r.ruleset != null) return;
      direction.value = dir;
      const p = normalizeProtocol(r.protocol) || String(r.protocol || '').toUpperCase();
      const known = ['TCP', 'UDP', 'ICMP', 'ALL', 'IPENCAP'];
      Object.assign(ruleDraft, {
        protocolMode: known.includes(p) ? p : 'OTHER', protocolOther: known.includes(p) ? '' : p,
        ports: r.ports || '', action: r.action === 'DROP' ? 'DROP' : 'ACCEPT', label: r.label || '', description: r.description || '',
        tokens: [
          ...(r.addresses?.ipv4 || []).map(a => ({ address: a, family: 'ipv4', locked: String(a).startsWith('pl::') })),
          ...(r.addresses?.ipv6 || []).map(a => ({ address: a, family: 'ipv6', locked: String(a).startsWith('pl::') })),
        ],
        addressInput: '', addressError: '',
      });
      activeRuleField.value = '';
      ruleModal.mode = 'edit'; ruleModal.direction = dir; ruleModal.index = idx; ruleModal.touched = false; ruleModal.open = true;
      nextTick(() => document.querySelector('.fw-rulemodal input[aria-label="端口"]')?.focus());
    }
    function closeRuleModal() { if (submitting.value) return; ruleModal.open = false; }
    function saveRule() {
      if (submitting.value) return;
      ruleModal.touched = true;
      if (ruleDraft.addressInput.trim() && !addAddressToken()) return;
      if (ruleValidation.value.errors.length) {
        ruleModal.touched = true;
        nextTick(() => document.querySelector('.fw-rulemodal .fw-addressbox.err .fw-addrin, .fw-rulemodal .fw-addressbox.err')?.focus?.());
        return;
      }
      const norm = ruleValidation.value.rule;
      if (!norm) return;
      const dir = ruleModal.direction;
      if (ruleModal.mode === 'add') {
        if (allRuleCount.value >= FW_RULES_MAX) { toast.push({ type: 'warn', title: '已达到规则上限', desc: `入站与出站规则合计最多 ${FW_RULES_MAX} 条` }); return; }
        form.rules[dir].push(makeClientRule(norm, { isNew: true }));
      } else {
        const row = form.rules[dir][ruleModal.index];
        if (!row || row._deleted) return;
        Object.assign(row, makeClientRule(norm, { isNew: row._new, origIndex: row._origIndex, origKey: row._new ? null : row._orig }), { _clientId: row._clientId });
      }
      ruleModal.open = false;
      submitErrors.value = [];
    }

    // ----- list operations -----
    function startDrag(i, e) {
      if (submitting.value || form.rules[direction.value][i]?._deleted) { e.preventDefault(); return; }
      dragFrom.value = i; dragOver.value = i;
      try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); } catch {}
    }
    function onDragOver(i) { const arr = form.rules[direction.value]; if (dragFrom.value >= 0 && arr[i] && !arr[i]._deleted) dragOver.value = i; }
    function endDrag() { dragFrom.value = -1; dragOver.value = -1; }
    function dropRule(i) {
      const arr = form.rules[direction.value];
      if (dragFrom.value < 0 || dragFrom.value === i || !arr[i] || arr[i]._deleted) { endDrag(); return; }
      const [moved] = arr.splice(dragFrom.value, 1);
      arr.splice(i, 0, moved);
      endDrag(); submitErrors.value = [];
    }
    function moveRule(i, delta) {
      if (submitting.value) return;
      const arr = form.rules[direction.value];
      const j = i + delta;
      if (j < 0 || j >= arr.length || arr[i]?._deleted || arr[j]?._deleted) return;
      const [moved] = arr.splice(i, 1);
      arr.splice(j, 0, moved);
      nextTick(() => document.querySelector(`.fw-rtab tbody tr:nth-child(${j + 1}) .fw-gripbtn`)?.focus());
      submitErrors.value = [];
    }
    function deleteRule(dir, idx) {
      if (submitting.value) return;
      const r = form.rules[dir][idx];
      if (!r || r._deleted || r.ruleset != null) return;
      if (r._new) form.rules[dir].splice(idx, 1); else r._deleted = true;
      submitErrors.value = [];
    }
    function undoDelete(idx) {
      if (submitting.value) return;
      const r = form.rules[direction.value][idx];
      if (r && r._deleted) { r._deleted = false; submitErrors.value = []; }
    }

    // ----- risk confirmation -----
    const riskDialog = computed(() => {
      const keys = pendingRisk.value.length ? pendingRisk.value : [];
      const after = currentRulesForRisk.value || {};
      const inbound = after.inbound || [];
      const anyRule = k => inbound.find(r => {
        if (String(r.action || '').toUpperCase() !== 'ACCEPT') return false;
        const v4 = (r.addresses?.ipv4 || []).includes('0.0.0.0/0'), v6 = (r.addresses?.ipv6 || []).includes('::/0');
        if (!v4 && !v6) return false;
        const p = String(r.protocol || '').toUpperCase();
        if (k === 'ssh') return ['TCP', 'ALL', '6'].includes(p) && portsInclude(r.ports, 22);
        if (k === 'rdp') return ['TCP', 'ALL', '6'].includes(p) && portsInclude(r.ports, 3389);
        return p === 'ALL' || (!['ICMP', '1'].includes(p) && !String(r.ports || '').trim());
      });
      const primary = keys.find(k => k === 'ssh' || k === 'rdp') || keys[0] || 'open';
      const evidence = (primary === 'ssh' || primary === 'rdp' || primary === 'open') ? anyRule(primary) : null;
      const title = primary === 'ssh' ? '确认开放公网 SSH？' : primary === 'rdp' ? '确认开放公网 RDP？' : '确认放宽公网访问？';
      const label = FW_RISK_LABELS[primary] || '公网风险';
      const willEnable = !isEdit.value || form.status === 'enabled';
      const hasBound = isEdit.value && entities.value.length > 0;
      const targets = hasBound ? `当前关联的 ${entities.value.length} 个设备` : (isEdit.value ? '之后绑定到该防火墙的设备' : '绑定的设备');
      const when = hasBound ? (willEnable ? '保存后立即' : '保存并启用后') : (isEdit.value ? (willEnable ? '保存后' : '保存并启用后') : '创建并绑定后');
      let subtitle, heroLabel, sentence, pills, alternative;
      if (evidence) {
        const fams = [];
        if ((evidence.addresses?.ipv4 || []).includes('0.0.0.0/0')) fams.push('IPv4');
        if ((evidence.addresses?.ipv6 || []).includes('::/0')) fams.push('IPv6');
        const famText = fams.length === 2 ? '所有 IPv4 与 IPv6 地址' : fams[0] === 'IPv6' ? '所有 IPv6 地址' : '所有 IPv4 地址';
        const proto = protocolLabel(evidence.protocol);
        const ports = primary === 'ssh' ? '22' : primary === 'rdp' ? '3389' : (evidence.ports || '全部端口');
        subtitle = `入站规则 ${evidence.label || '未命名规则'} 将允许${famText}访问 ${proto} ${ports}，${when}对${targets}生效。`;
        heroLabel = `新增入站规则 · ${evidence.label || '未命名规则'}`;
        sentence = `允许来自 ${famText} 的 ${proto}${primary === 'open' ? '' : ' / ' + ports} 流量，${when}作用于${targets}。`;
        pills = [
          ...(evidence.addresses?.ipv4 || []).includes('0.0.0.0/0') ? [{ text: '0.0.0.0/0', cls: 'mono' }] : [],
          ...(evidence.addresses?.ipv6 || []).includes('::/0') ? [{ text: '::/0', cls: 'mono' }] : [],
          { text: compactProtoPort(evidence, primary), cls: 'mono' },
          { text: '✓ 允许 ACCEPT', cls: 'allow' },
        ];
        alternative = primary === 'ssh' || primary === 'rdp'
          ? '返回并把来源限制为办公网 CIDR（例如 203.0.113.0/24），或沿用现有的受限规则。'
          : '返回并缩小来源范围、补齐端口限制，或恢复入站默认拒绝策略。';
      } else {
        subtitle = `入站默认策略将改为允许 ACCEPT，${when}对${targets}生效，未命中任何显式规则的流量也会被放行。`;
        heroLabel = '默认策略变更 · 入站';
        sentence = `未命中任何入站规则的连接将被放行，${when}作用于${targets}。`;
        pills = [{ text: '默认策略', cls: '' }, { text: '→', cls: '' }, { text: '✓ 允许 ACCEPT', cls: 'allow' }];
        alternative = '返回并把入站默认策略改回 DROP，仅对必要端口和受限来源添加 ACCEPT 规则。';
      }
      const bullets = [];
      if (keys.includes('ssh')) bullets.push({ title: '暴力破解风险上升：', text: '任意公网主机都可以尝试 SSH 登录，而当前 SSH 通常只需要来自办公网的访问。' });
      if (keys.includes('rdp')) bullets.push({ title: '远程桌面暴露面扩大：', text: '任意公网主机都可以尝试 RDP 登录，凭据填充与勒索软件扫描的风险会明显增加。' });
      if (keys.includes('open')) bullets.push({ title: '默认拒绝保护被绕过：', text: '公网流量可以命中全端口放行或没有端口限制的允许规则，应确认这是预期行为。' });
      bullets.push({
        title: hasBound ? (willEnable ? '立即影响范围：' : '启用后影响范围：') : '生效范围：',
        text: hasBound ? `${targets}会应用这组规则；已有设备无需重新绑定。` : (isEdit.value ? '当前尚未绑定设备；之后绑定到该防火墙的设备会应用这组规则。' : '当前是新建防火墙，尚未绑定设备；创建并绑定后这组规则才会生效。'),
      });
      return { title, primaryLabel: label, subtitle, heroLabel, sentence, pills, bullets, alternative, position: evidence ? form.rules.inbound.findIndex(r => r.ruleset == null && r.label === evidence.label && ruleFingerprint(plainRule(r)) === ruleFingerprint(plainRule(evidence))) + 1 : 0 };
    });
    function compactProtoPort(rule, primary) {
      const proto = protocolLabel(rule.protocol);
      if (primary === 'ssh') return `TCP / 22`;
      if (primary === 'rdp') return `TCP / 3389`;
      if (String(rule.protocol || '').toUpperCase() === 'ALL') return 'ALL / 全部端口';
      return protocolSupportsPorts(rule.protocol) ? `${proto} / ${rule.ports || '全部端口'}` : `${proto} / 无端口`;
    }

    // ----- API load / save -----
    async function loadOptions() {
      loadingOptions.value = true; optionsError.value = '';
      try {
        if (isEdit.value) {
          const f = props.firewall;
          if (!f?.id || !f?.accountId) throw new Error('缺少要编辑的防火墙信息。');
          const res = await api(`/firewall-options?accountId=${encodeURIComponent(f.accountId)}&firewallId=${encodeURIComponent(f.id)}`);
          options.value = res;
          const fw = res.firewall;
          if (!fw) throw new Error('防火墙不存在或已被删除');
          original.value = clone(fw);
          form.accountId = fw.accountId || f.accountId;
          form.label = fw.label || '';
          form.tags = Array.isArray(fw.tags) ? [...fw.tags] : [];
          form.status = fw.status === 'disabled' ? 'disabled' : 'enabled';
          const raw = fw.rules || {};
          const n = normalizeRuleSetInput({ inbound: raw.inbound || [], outbound: raw.outbound || [], inbound_policy: raw.inbound_policy, outbound_policy: raw.outbound_policy });
          if (n.errors.length) throw new Error('当前防火墙规则无法编辑：' + n.errors[0]);
          baselineRules.value = clone(n.rules);
          form.inbound_policy = n.rules.inbound_policy; form.outbound_policy = n.rules.outbound_policy;
          form.rules.inbound = n.rules.inbound.map((r, i) => makeClientRule(r, { isNew: false, origIndex: i }));
          form.rules.outbound = n.rules.outbound.map((r, i) => makeClientRule(r, { isNew: false, origIndex: i }));
        } else {
          const res = await api('/firewall-options');
          options.value = res;
          original.value = null; baselineRules.value = safeBaseline();
          form.accountId = res.accounts.find(a => a.canWrite)?.id || res.accounts[0]?.id || '';
          form.label = ''; form.tags = []; form.status = 'enabled';
          form.inbound_policy = 'DROP'; form.outbound_policy = 'ACCEPT';
          form.rules.inbound = []; form.rules.outbound = [];
        }
        direction.value = 'inbound';
        tagInput.value = ''; tagError.value = ''; activeField.value = ''; submitErrors.value = []; partialNotice.value = '';
        touched.label = false; touched.tags = false; ruleModal.open = false; riskModal.value = false; dragFrom.value = -1; dragOver.value = -1;
      } catch (e) {
        options.value = null; optionsError.value = e.message || '读取防火墙配置失败';
      } finally { loadingOptions.value = false; }
    }
    async function retry() { if (loadingOptions.value) return; await loadOptions(); }

    async function submitNow() {
      if (submitting.value) return;
      riskModal.value = false;
      submitting.value = true;
      submitErrors.value = [];
      partialNotice.value = '';
      try {
        const normalized = currentNormalized.value;
        if (!normalized.rules) { submitErrors.value = normalized.errors.length ? normalized.errors : ['规则校验未通过']; return; }
        if (isEdit.value) {
          const res = await api(`/firewalls/${encodeURIComponent(form.accountId)}/${encodeURIComponent(original.value.id)}`, {
            method: 'PUT',
            body: { label: form.label.trim(), tags: [...form.tags], status: form.status, rules: normalized.rules },
          });
          if (res.ok) { emit('saved', { mode: 'edit', result: res }); return; }
          if (res.firewall) {
            const fw = res.firewall;
            original.value = { ...original.value, ...fw, rules: fw.rules || original.value.rules, accountId: form.accountId };
          }
          const failed = (res.steps || []).filter(s => !s.ok);
          partialNotice.value = res.partial
            ? `基本信息已保存，但${failed.map(s => s.label).join('、') || '规则更新'}未保存。页面已保留规则草稿，修正或稍后重试即可，不必重复提交已保存的基本信息。`
            : '';
          submitErrors.value = res.errors?.length ? res.errors : (failed.length ? failed.map(s => `${s.label}失败：${s.message}`) : ['保存失败，请稍后重试']);
          emit('saved', { mode: 'edit', result: res, partial: !!res.partial });
        } else {
          const res = await api('/firewalls', {
            method: 'POST',
            body: { accountId: form.accountId, label: form.label.trim(), tags: [...form.tags], rules: normalized.rules },
          });
          if (res.ok && res.firewall) { emit('saved', { mode: 'create', result: res }); return; }
          submitErrors.value = res.errors?.length ? res.errors : ['创建结果未知，请刷新防火墙列表确认'];
        }
      } catch (e) {
        submitErrors.value = [e.message || '提交失败，请稍后重试'];
      } finally { submitting.value = false; }
    }

    function submit() {
      if (!canSubmit.value || submitting.value) return;
      attempted.value = true; touched.label = true; touched.tags = true;
      if (tagInput.value.trim() && !commitTag()) return;
      if (validationErrors.value.length) return;
      const after = currentNormalized.value.rules;
      const before = origRulesForCompare.value;
      const keys = fwRiskDelta(before, after || {});
      if (keys.length) { pendingRisk.value = keys; riskModal.value = true; nextTick(() => document.querySelector('.fw-riskmodal .fw-primary')?.focus()); return; }
      submitNow();
    }
    function confirmRisk() { if (submitting.value) return; riskModal.value = false; submitNow(); }
    function requestClose() { if (submitting.value) return; if (isDirty.value) { confirmLeave.value = true; return; } emit('close'); }
    function discardAndClose() { confirmLeave.value = false; emit('close'); }

    function modalFocusables() {
      const root = ruleModal.open ? document.querySelector('.fw-rulemodal') : (riskModal.value ? document.querySelector('.fw-riskmodal') : null);
      if (!root) return null;
      return {
        root,
        items: [...root.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
          .filter(el => el.offsetParent !== null),
      };
    }
    function onKey(e) {
      if (e.key === 'Tab') {
        const f = modalFocusables();
        if (f?.items.length) {
          const first = f.items[0], last = f.items[f.items.length - 1];
          if (!f.root.contains(document.activeElement)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
          else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
          else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        }
        return;
      }
      if (e.key !== 'Escape') return;
      if (ruleModal.open) { e.preventDefault(); closeRuleModal(); }
      else if (riskModal.value) { e.preventDefault(); riskModal.value = false; }
    }
    function onBeforeUnload(e) { if (isDirty.value) { e.preventDefault(); e.returnValue = ''; } }

    watch(() => [form.label, form.tags.join(','), form.status, form.inbound_policy, form.outbound_policy], () => { submitErrors.value = []; });
    onMounted(async () => {
      window.addEventListener('keydown', onKey);
      window.addEventListener('beforeunload', onBeforeUnload);
      await loadOptions();
    });
    onUnmounted(() => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('beforeunload', onBeforeUnload);
    });

    return {
      Icon, Modal, isEdit, options, loadingOptions, optionsError, submitting, submitErrors, partialNotice, confirmLeave, attempted,
      form, direction, accounts, selectedAccount, selectedCanWrite, writableCount, writable, entities, deviceTags, original, originalTags, baselineRules,
      ruleModal, ruleDraft, ruleErrors, ruleProtocolValue, ruleSupportsPorts, rulePreviewText, rulePositionText, RULE_PROTOCOLS,
      riskModal, pendingRisk, riskDialog, riskCheck, riskDeltaKeys, afterRiskKeys, currentNormalized, rulesChanged, expectedVersion, currentVersion,
      changeItems, changeCount, hasChanges, unchangedSummary, labelChanged, tagsChanged, statusChanged, isDirty, canSubmit, validationErrors, errorLines,
      summaryTitle, headSubtitle, headStatus, ctaMeta, ctaLabel, discardText, activeField, activeRuleField, tagInput, tagError, touched,
      FW_LABEL_MAX, FW_TAGS_MAX, FW_RULES_MAX, FW_ADDRESSES_MAX, FW_RULE_LABEL_MAX, FW_RULE_DESC_MAX, POLICY_SHORT, STATUS_NAME, DIR_NAME,
      ruleCount, originalRuleCount, allRuleCount, remainingRules, activeRules, activePolicy, policyChangedFor, hasDirChanges, dirBadge, origPolicy,
      isNewTag, tagInputShowsError, tagHint, nameHint, showLabelError, nameProblem, tagProblem,
      loadOptions, retry, requestClose, discardAndClose, submit, submitNow, confirmRisk,
      accountAvatar, selectAccount, commitTag, removeTag, toggleStatus, setPolicy,
      protoLabel, protoClass, portsLabelFor, addressChips, rowClass, rowMark, ruleChanged, dirReordered,
      startDrag, onDragOver, endDrag, dropRule, moveRule, deleteRule, undoDelete,
      openAddRule, openEditRule, closeRuleModal, saveRule, setRuleProtocol, addAddressToken, removeToken, quickAdd, hasToken, displayToken,
      deviceIcon, deviceLabel,
    };
  },
};
