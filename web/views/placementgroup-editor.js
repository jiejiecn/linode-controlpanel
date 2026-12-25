import { computed, reactive, ref, watch, onMounted } from 'vue';
import { api, store, toast, accountColor, regionName, canWrite } from '../common.js';
import { Icon, Pill, Modal } from '../ui.js';
import { PG_CREATE_TYPE, pgTypeShort, pgPolicyOf, pgLabelProblem, pgLimitFor, pgInitialRegion } from '../placementgroup.js';
import { STATUS } from './instances.js';

const POLICY_OPTIONS = [
  {
    id: 'strict', name: '严格', tag: '高可用优先',
    desc: '加入时必须保持反亲和。无法将主机分配到独立宿主机时，Linode 会拒绝加入。',
    rule: '不合规即拒绝',
  },
  {
    id: 'flexible', name: '宽松', tag: '容量优先',
    desc: '即使暂时无法分散也允许加入；群组会标记不合规，由 Linode 在容量允许时迁移恢复。',
    rule: '迁移时可能重启',
  },
];

export default {
  name: 'PlacementGroupEditor',
  components: { Icon, Pill, Modal },
  props: {
    mode: { type: String, default: 'create' },
    group: { type: Object, default: null },
  },
  emits: ['close', 'saved'],
  template: `
<div class="lbcreate-overlay pgx-overlay">
  <div class="boot-view lbcreate pgx" :class="isEdit ? 'pgx-edit' : 'pgx-create'">
    <div class="pagehead lbhead pgx-head">
      <button type="button" class="lb-back" :title="isEdit ? '返回置放群组详情' : '返回置放群组列表'" @click="requestClose"><Icon name="back" size="s" /></button>
      <div class="htitle">
        <div class="eyebrow"><i></i>COMPUTE<span class="sl">/</span><span class="cn">置放群组</span><span class="sl">/</span><span>{{ isEdit ? 'EDIT PLACEMENT GROUP' : 'CREATE PLACEMENT GROUP' }}</span></div>
        <h1>{{ isEdit ? '编辑置放群组' : '创建置放群组' }}</h1>
        <p>{{ isEdit ? '修改名称与成员；归属账号、地域、类型和策略由 Linode 在创建后锁定。' : '为同一账号、同一地域的云主机定义宿主机分布规则；创建后仍可调整名称与成员。' }}</p>
      </div>
      <div class="headacts"><span class="ver" :class="{ gray: isEdit }"><i></i>{{ headStatus }}</span></div>
    </div>

    <div v-if="!options && loadingOptions" class="empty-state pgx-centerstate">
      <div class="ei"><span class="spin-ring" style="width:20px;height:20px"></span></div>
      <h3>正在读取账号资源…</h3>
      <div>正在检查置放群组能力与云主机列表。</div>
    </div>
    <div v-else-if="!options" class="empty-state pgx-centerstate">
      <div class="ei"><Icon name="alert" size="l" /></div>
      <h3>无法打开置放群组工作台</h3>
      <div>{{ optionsError || '暂时没有可用的账号资源。' }}</div>
      <div class="pgx-stateacts"><button type="button" class="btn" @click="requestClose">返回</button><button v-if="optionsError" type="button" class="btn p" @click="retry"><Icon name="refresh" size="s" />重试</button></div>
    </div>

    <template v-else>
      <div class="lbgrid">
        <div class="lbflow">
          <!-- 01 基本信息：创建 -->
          <section v-if="!isEdit" class="lbsec pgx-basesec">
            <div class="lbsec-head"><span class="stepno">01</span><h2>基本信息</h2><span class="desc">确定归属、地域与分布策略</span></div>
            <div class="basicros pgx-fields">
              <div class="lb-field">
                <label>置放群组名称 <em class="pgx-req">*</em></label>
                <div class="lb-input" :class="{ 'pgx-focus': activeField === 'label', 'pgx-err': showLabelError }">
                  <input v-model="form.label" maxlength="255" spellcheck="false" placeholder="例如 checkout-ha-prod" aria-label="置放群组名称" :disabled="submitting" @focus="activeField = 'label'" @blur="activeField = ''; touched.label = true" />
                </div>
                <div class="pgx-fieldhint" :class="{ err: showLabelError }">{{ nameHint }}</div>
              </div>
              <div class="lb-field">
                <label>归属账号 <em class="pgx-req">*</em></label>
                <div class="lb-input selectwrap">
                  <span class="acctdot" :style="{ background: accountColor(form.accountId) }"></span>
                  <select v-model="form.accountId" aria-label="归属账号" :disabled="submitting || loadingOptions" @change="onAccountChange">
                    <option v-for="a in store.accounts" :key="a.id" :value="a.id" :disabled="!accountWritable(a.id)">{{ a.name }}{{ accountWritable(a.id) ? '' : '（只读）' }}</option>
                  </select><Icon name="chev" size="xs" />
                </div>
              </div>
              <div class="lb-field">
                <label>地域 <em class="pgx-req">*</em></label>
                <div class="lb-input selectwrap">
                  <select v-model="form.region" aria-label="地域" :disabled="submitting || loadingOptions" @change="onRegionChange">
                    <option value="">选择地域</option>
                    <option v-for="r in options.regions" :key="r.id" :value="r.id">{{ regionName(r.id) }}</option>
                  </select><Icon name="chev" size="xs" />
                </div>
              </div>
              <div class="lb-field">
                <label>类型</label>
                <div class="lb-input pgx-typefield"><Icon name="grid" /><b>{{ pgTypeShort(PG_CREATE_TYPE) }}</b><span class="pgx-typeuniq">当前唯一可用</span></div>
              </div>
            </div>

            <div class="pgx-pol-labelrow">
              <span class="pgx-pol-label">成员加入策略 <em class="pgx-req">*</em></span>
              <span class="pgx-pol-lock"><Icon name="lock" />创建后不可更改</span>
            </div>
            <div class="pgx-policies">
              <button v-for="p in policyOptions" :key="p.id" type="button" class="pgx-policy" :class="{ on: form.policy === p.id, alt: p.id === 'flexible' }" :disabled="submitting" :aria-pressed="form.policy === p.id" @click="setPolicy(p.id)">
                <div class="pgx-ptop"><span class="pgx-pcheck"><Icon name="check" /></span><span class="pgx-pname">{{ p.name }}</span><span class="pgx-pmono">{{ p.id }}</span><span class="pgx-ptag">{{ p.tag }}</span></div>
                <div class="pgx-pdesc">{{ p.desc }}</div>
                <div class="pgx-pfoot"><span class="pgx-pcap" :class="{ orange: p.id === 'flexible' }">{{ p.cap }}</span><span class="pgx-prule" :class="{ warn: p.id === 'flexible' }"><i></i>{{ p.rule }}</span></div>
              </button>
            </div>
            <div class="pgx-note"><Icon name="lock" /><span><b>创建后锁定：</b>归属账号、地域、类型与策略不可更改；名称和成员可以继续调整。</span></div>
            <div v-if="options.errors && options.errors.length" class="pgx-inlinewarn"><Icon name="alert" size="xs" /><span>{{ options.errors.map(e => e.message).join('；') }}</span></div>
            <div v-if="!options.can.write" class="pgx-inlinewarn"><Icon name="lock" size="xs" /><span>该账号的 Token 没有云主机（Linodes）的读写权限，无法创建置放群组。</span></div>
          </section>

          <!-- 01 基本信息：编辑 -->
          <section v-else class="lbsec pgx-basesec">
            <div class="lbsec-head"><span class="stepno">01</span><h2>基本信息</h2><span class="desc">名称可修改；其余字段保持只读</span></div>
            <div class="basicros pgx-fields">
              <div class="lb-field">
                <label>置放群组名称 <em class="pgx-req">*</em><span v-if="labelChanged" class="pgx-dirty">已修改</span></label>
                <div class="lb-input" :class="{ 'pgx-focus': activeField === 'label', 'pgx-err': showLabelError }">
                  <input v-model="form.label" maxlength="255" spellcheck="false" aria-label="置放群组名称" :disabled="submitting" @focus="activeField = 'label'" @blur="activeField = ''; touched.label = true" />
                </div>
                <div class="pgx-fieldhint" :class="{ err: showLabelError }">{{ editNameHint }}</div>
              </div>
              <div class="lb-field">
                <label>归属账号</label>
                <div class="lb-input pgx-locked"><span class="acctdot" :style="{ background: accountColor(form.accountId) }"></span><b>{{ options.account.name }}</b><span class="pgx-lockicon"><Icon name="lock" /></span></div>
              </div>
              <div class="lb-field">
                <label>地域</label>
                <div class="lb-input pgx-locked"><b>{{ regionName(form.region) }}</b><span class="pgx-lockicon"><Icon name="lock" /></span></div>
              </div>
              <div class="lb-field">
                <label>类型</label>
                <div class="lb-input pgx-locked"><Icon name="grid" class="pgx-lockglyph" /><b>{{ typeLabel }}</b><span class="pgx-lockicon"><Icon name="lock" /></span></div>
              </div>
            </div>
            <div class="pgx-policylock">
              <span class="pl-ic"><Icon name="shield" /></span>
              <div class="pl-copy"><b>{{ policyLabel }}策略 <span class="mono">{{ form.policy }}</span></b><small>{{ lockedPolicyDesc }}</small></div>
              <span class="pl-lock"><Icon name="lock" />创建后不可更改</span>
            </div>
            <div class="pgx-note"><Icon name="info" /><span><b>可调整范围：</b>名称与成员。若需更换归属账号、地域、类型或策略，请新建置放群组并迁移成员。</span></div>
            <div v-if="options.errors && options.errors.length" class="pgx-inlinewarn"><Icon name="alert" size="xs" /><span>{{ options.errors.map(e => e.message).join('；') }}</span></div>
            <div v-if="!options.can.write" class="pgx-inlinewarn"><Icon name="lock" size="xs" /><span>该账号的 Token 没有云主机（Linodes）的读写权限，无法编辑置放群组。</span></div>
          </section>

          <!-- 02 初始成员（创建） -->
          <section v-if="!isEdit" class="lbsec pgx-membersec">
            <div class="lbsec-head"><span class="stepno">02</span><h2>初始成员</h2><span class="desc">可选；加入时由 Linode 校验分布策略</span><span class="pgx-optional">可选</span><span class="pgx-mem-headright"><Icon name="server" />已选 <b>{{ selectedCreateInstances.length }}</b> / {{ memberLimit }} 台</span></div>
            <div class="pgx-memtools">
              <label class="pgx-search"><Icon name="search" /><input v-model="keyword" placeholder="搜索主机名 / IP / 标签" aria-label="搜索主机" /></label>
              <div class="pgx-filters">
                <button type="button" class="pgx-filter" :class="{ on: candFilter === 'all' }" @click="candFilter = 'all'">全部 <b>{{ regionInstances.length }}</b></button>
                <button type="button" class="pgx-filter" :class="{ on: candFilter === 'eligible' }" @click="candFilter = 'eligible'">可加入 <b>{{ eligibleRegionInstances.length }}</b></button>
                <button type="button" class="pgx-filter" :class="{ on: candFilter === 'selected' }" @click="candFilter = 'selected'">已选 <b>{{ selectedCreateInstances.length }}</b></button>
              </div>
              <span class="pgx-toolhint">仅列出同账号、同地域主机</span>
            </div>
            <div class="pgx-candidates">
              <div v-for="i in filteredCreateInstances" :key="i.id" class="pgx-cand" :class="{ on: isSelected(i), dis: !!i.placementGroup }" role="button" :tabindex="i.placementGroup ? -1 : 0" :aria-disabled="i.placementGroup ? 'true' : 'false'" :aria-pressed="isSelected(i) ? 'true' : 'false'" @click="toggleCreateMember(i)" @keydown.enter.prevent="toggleCreateMember(i)" @keydown.space.prevent="toggleCreateMember(i)">
                <span class="pgx-check"><Icon :name="i.placementGroup ? 'lock' : 'check'" /></span>
                <span class="pgx-cico"><Icon name="server" /></span>
                <div class="pgx-ccopy"><b>{{ i.label }}</b><small>{{ specText(i) }}</small></div>
                <div class="pgx-cmeta">
                  <Pill :tone="statusOf(i)[0]">{{ statusOf(i)[1] }}</Pill>
                  <span v-if="isSelected(i)" class="pgx-wait">待加入</span>
                  <span v-else-if="i.placementGroup" class="chip">已在 {{ i.placementGroup.label }}</span>
                </div>
              </div>
            </div>
            <div v-if="!regionInstances.length" class="pgx-rowempty">{{ form.region ? '这个地域还没有云主机；仍可创建空群组，稍后再添加成员。' : '请先选择地域。' }}</div>
            <div v-else-if="!filteredCreateInstances.length" class="pgx-rowempty">没有符合当前搜索或筛选条件的主机。</div>
            <div class="pgx-memfoot"><Icon name="info" /><span>每台主机只能加入一个置放群组；已属于其他群组的主机不可重复加入。</span></div>
          </section>

          <!-- 02 成员主机（编辑） -->
          <section v-else class="lbsec pgx-membersec">
            <div class="lbsec-head"><span class="stepno">02</span><h2>成员主机</h2><span class="desc">增删在保存时提交；加入结果由 Linode 校验</span><span class="pgx-mem-headright">当前 <b>{{ currentMembers.length }}</b> 台 <span class="pgx-countarrow">→</span> 保存后 <b>{{ finalMembersCount }}</b> 台 <span class="pgx-sapecdiv">/</span> 上限 {{ memberLimit }} 台</span></div>
            <div class="pgx-memberstack">
              <div class="pgx-memcol">
                <div class="pgx-colhead"><b>当前成员</b><span class="n">{{ currentMembers.length }}</span><span class="r">保存后生效</span></div>
                <template v-if="currentMembers.length">
                  <div v-for="m in currentMembers" :key="m.id" class="pgx-mrow" :class="{ rm: m.removed }">
                    <span class="pgx-cico"><Icon name="server" /></span>
                    <div class="pgx-ccopy"><b>{{ m.label }}</b><small>{{ m.detail }}</small></div>
                    <Pill :tone="m.compliant ? 'ok' : 'err'">{{ m.compliant ? '合规' : '不合规' }}</Pill>
                    <template v-if="m.removed"><span class="pgx-rmtag undo">保存后移出</span><button type="button" class="pgx-rowact undo" @click="toggleRemove(m.id)"><Icon name="refresh" />撤销</button></template>
                    <button v-else type="button" class="pgx-rowact rm" @click="toggleRemove(m.id)"><Icon name="x" />移出</button>
                  </div>
                </template>
                <div v-else class="pgx-rowempty">这个置放群组还没有成员。</div>
                <div class="pgx-colfoot"><Icon name="info" /><span>移出后主机继续运行，不再受本群组的分布约束。</span></div>
              </div>
              <div class="pgx-memcol">
                <div class="pgx-colhead"><b>可加入的主机</b><span class="n">{{ addableCandidates.length }}</span><span class="r">同账号 · 同地域 · 尚未入组</span></div>
                <div v-if="addableCandidates.length" class="pgx-candgrid">
                  <div v-for="i in addableCandidates" :key="i.id" class="pgx-cand mini" :class="{ on: isAdded(i) }" role="button" tabindex="0" :aria-pressed="isAdded(i) ? 'true' : 'false'" @click="toggleAdd(i)" @keydown.enter.prevent="toggleAdd(i)" @keydown.space.prevent="toggleAdd(i)">
                    <span class="pgx-check"><Icon name="check" /></span>
                    <span class="pgx-cico"><Icon name="server" /></span>
                    <div class="pgx-ccopy"><b>{{ i.label }}</b><small>{{ specText(i) }}</small></div>
                    <div class="pgx-cmeta">
                      <Pill :tone="statusOf(i)[0]">{{ statusOf(i)[1] }}</Pill>
                      <span v-if="isAdded(i)" class="pgx-wait">待加入</span>
                    </div>
                  </div>
                </div>
                <div v-else class="pgx-rowempty">该地域暂时没有可加入的主机。</div>
                <div class="pgx-colfoot"><Icon name="info" /><span>仅显示尚未加入任何置放群组的可用主机。</span></div>
              </div>
            </div>
            <div class="pgx-policyalert"><Icon name="shield" /><span><b>{{ policyAlertTitle }}</b>{{ policyAlertText }}</span></div>
          </section>
        </div>

        <!-- 右侧摘要 -->
        <aside class="lbcheckout pgx-summary">
          <template v-if="!isEdit">
            <div class="lbc-head"><b>本次创建</b><span class="ready"><i></i>READY TO CREATE</span></div>
            <div class="lbc-ident">
              <span class="lbmark"><Icon name="grid" /></span>
              <div class="copy"><h2>{{ summaryTitle }}</h2><p>{{ summarySubtitle }}</p></div>
              <span class="tag orange">新群组</span>
            </div>
            <div class="lbc-acct"><span class="acct"><i class="acctdot" :style="{ background: accountColor(form.accountId) }"></i>{{ options.account.name }}</span><span>·</span><span>{{ options.account.email }}</span><span class="ok" :class="{ bad: !options.can.write }">{{ options.can.write ? '✓ 权限与字段校验通过' : '仅只读，无法创建' }}</span></div>
            <div class="lbc-spec">
              <div class="sp"><span class="si"><Icon name="globe" /></span><div><small>归属地域</small><b>{{ form.region ? regionName(form.region) : '尚未选择' }}</b></div></div>
              <div class="sp"><span class="si"><Icon name="server" /></span><div><small>初始成员</small><b>{{ selectedCreateInstances.length }} 台 <span class="sub">{{ selectedCreateInstances.length ? '待加入' : '可选' }}</span></b></div></div>
            </div>
            <div class="pgx-sumbox">
              <div class="ft">成员分布预览 <span>PLACEMENT PREVIEW</span></div>
              <div v-for="row in hostRows" :key="row.key" class="pgx-hostline" :class="{ empty: row.empty }"><span class="pgx-hostno">{{ row.slot }}</span><span class="fa"><Icon name="arrowr" /></span><span class="pgx-hostmem"><i></i>{{ row.label }}</span><span v-if="row.tail" class="tail">{{ row.tail }}</span></div>
              <div class="cap"><Icon name="info" /><span>{{ previewCaption }}</span></div>
            </div>
            <div class="lbc-checks"><div v-for="c in checks" :key="c.id" class="lbcheck" :class="{ bad: c.bad }"><b>{{ c.b }}</b><small>{{ c.small }}</small></div></div>
            <div class="lbc-auto">
              <div class="at">创建后自动完成<span>AUTOMATION</span></div>
              <div class="alist">
                <div class="astep"><i>1</i><div><b>创建群组</b><small>{{ policyLabel }} · {{ form.region ? regionName(form.region).split(' ')[0] : '—' }}</small></div></div><span class="aa">→</span>
                <div class="astep"><i>2</i><div><b>加入成员</b><small>{{ selectedCreateInstances.length ? selectedCreateInstances.length + ' 台主机' : '未选成员' }}</small></div></div><span class="aa">→</span>
                <div class="astep"><i>3</i><div><b>校验分布</b><small>Linode 执行</small></div></div><span class="aa">→</span>
                <div class="astep final"><i>✓</i><div><b>就绪</b><small>合规可用</small></div></div>
              </div>
            </div>
            <div class="lbc-privacy" :class="{ 'pgx-privacy-info': privacyTone === 'warn' }"><span class="lpic"><Icon :name="privacyIcon" /></span><div><b>{{ privacyTitle }}</b><small>{{ privacyText }}</small></div></div>
            <div class="pgx-ctaarea">
              <div v-if="errorLines.length" class="lb-errors pgx-errors"><Icon name="alert" size="xs" /><div><span v-for="(e, i) in errorLines.slice(0, 4)" :key="i">{{ e }}</span></div></div>
              <div class="pgx-ctameta"><Icon name="check" />{{ createMeta }}</div>
              <button type="button" class="lbc-cta" :disabled="!canSubmit" @click="submit"><span v-if="submitting" class="spin-ring"></span><Icon v-else name="bolt" size="s" class="bolt" />{{ ctaLabel }}<Icon v-if="!submitting" name="arrowr" size="s" class="arrow" /></button>
              <div class="lbc-foot">创建后可继续编辑名称与成员</div>
            </div>
          </template>
          <template v-else>
            <div class="lbc-head"><b>本次变更</b><span class="ready" style="color:#b86b43"><i style="background:#ff7747;box-shadow:0 0 0 3px rgba(255,119,71,.11)"></i>{{ hasChanges ? 'UNSAVED CHANGES' : 'NO CHANGES' }}</span></div>
            <div class="lbc-ident">
              <span class="lbmark"><Icon name="grid" /></span>
              <div class="copy"><h2>{{ summaryTitle }}</h2><p>{{ options.account.name }} · {{ regionName(form.region) }} · #{{ originalId }}</p></div>
              <span class="tag orange">编辑中</span>
            </div>
            <div class="lbc-acct"><span class="acct"><i class="acctdot" :style="{ background: accountColor(form.accountId) }"></i>{{ options.account.name }}</span><span>·</span><span>{{ options.account.email }}</span><span class="ok">{{ currentComplianceText }}</span></div>
            <div class="pgx-changes">
              <div class="ft">即将保存的更改 <span>PENDING CHANGES · {{ changeItemCount }}</span></div>
              <div v-if="!hasChanges" class="pgx-changeempty">尚未做任何更改。修改名称或成员后，这里会列出本次将要提交的内容。</div>
              <div v-if="labelChanged" class="pgx-change"><span class="ci"><Icon name="edit" /></span><span class="old">{{ originalLabel }}</span><span class="arrow">→</span><span class="new">{{ form.label.trim() }}</span><span class="tail">名称</span></div>
              <div v-for="m in removedMembers" :key="'r' + m.id" class="pgx-change"><span class="ci rm"><Icon name="minus" /></span><span class="new">{{ m.label }}</span><span class="verb">移出群组</span><span class="tail">−1 台</span></div>
              <div v-for="m in addedMembers" :key="'a' + m.id" class="pgx-change"><span class="ci add"><Icon name="plus" /></span><span class="new">{{ m.label }}</span><span class="verb">加入群组</span><span class="tail">+1 台</span></div>
            </div>
            <div class="pgx-sumbox">
              <div class="ft">保存后的成员预览 <span>AFTER SAVE</span></div>
              <div v-for="row in hostRows" :key="row.key" class="pgx-hostline" :class="{ empty: row.empty }"><span class="pgx-hostno">{{ row.slot }}</span><span class="fa"><Icon name="arrowr" /></span><span class="pgx-hostmem"><i></i>{{ row.label }}</span><span v-if="row.tail" class="tail">{{ row.tail }}</span></div>
              <div class="cap"><Icon name="info" /><span>{{ previewCaption }}</span></div>
            </div>
            <div class="lbc-checks"><div v-for="c in checks" :key="c.id" class="lbcheck" :class="{ bad: c.bad }"><b>{{ c.b }}</b><small>{{ c.small }}</small></div></div>
            <div class="lbc-privacy pgx-privacy-info"><span class="lpic"><Icon name="info" /></span><div><b>每一步都会如实反馈</b><small>若某一步被 Linode 拒绝，名称修改与移出仍可能生效；页面不会显示虚假成功。</small></div></div>
            <div class="pgx-ctaarea">
              <div v-if="errorLines.length" class="lb-errors pgx-errors"><Icon name="alert" size="xs" /><div><span v-for="(e, i) in errorLines.slice(0, 4)" :key="i">{{ e }}</span></div></div>
              <div class="pgx-ctameta"><Icon name="check" />{{ editMeta }}</div>
              <div class="pgx-actions">
                <button type="button" class="pgx-cancel" :disabled="submitting" @click="requestClose">取消</button>
                <button type="button" class="lbc-cta" :disabled="!canSubmit" @click="submit"><span v-if="submitting" class="spin-ring"></span><Icon v-else name="check" size="s" />{{ ctaLabel }}<Icon v-if="!submitting" name="arrowr" size="s" class="arrow" /></button>
              </div>
              <div class="lbc-foot">成员变更会在保存后由 Linode 校验并提交</div>
            </div>
          </template>
        </aside>
      </div>
      <div class="footnote lbcreate-foot pgx-foot">
        <span v-if="!isEdit">置放群组只约束成员的宿主机分布，不更改实例规格与 IP；账号、地域、类型与策略创建后不可更改，成员分配以 Linode 实际校验为准。</span>
        <span v-else>保存时仅在名称有变更时更新名称；成员变更分别提交，最终以 Linode 实际响应为准。若平台为恢复合规执行迁移，主机可能短暂重启。</span>
        <span class="mono">{{ isEdit ? 'LUMEN · EDIT PLACEMENT GROUP' : 'LUMEN · CREATE PLACEMENT GROUP' }}</span>
      </div>
    </template>
  </div>

  <Modal :show="confirmLeave" title="放弃未保存的更改？" icon="alert" :width="460" @close="confirmLeave = false">
    <div class="note o" style="margin-bottom:4px">{{ discardText }}</div>
    <template #footer><button type="button" class="btn" @click="confirmLeave = false">继续编辑</button><button type="button" class="btn d" @click="discardAndClose"><Icon name="trash" size="s" />放弃更改</button></template>
  </Modal>
</div>`,
  setup(props, { emit }) {
    const isEdit = computed(() => props.mode === 'edit');
    const options = ref(null);
    const loadingOptions = ref(false);
    const optionsError = ref('');
    const form = reactive({ accountId: '', label: '', region: '', policy: 'strict', memberIds: [] });
    const original = ref(null);
    const initial = ref({ accountId: '', label: '', region: '', policy: 'strict', memberIds: [] });
    let initialSet = false;
    const removedIds = ref([]);
    const addedIds = ref([]);
    const keyword = ref('');
    const candFilter = ref('all');
    const touched = reactive({ label: false });
    const activeField = ref('');
    const submitting = ref(false);
    const submitErrors = ref([]);
    const confirmLeave = ref(false);

    const accountWritable = id => canWrite(id, 'instances');
    const allInstances = computed(() => options.value?.instances || []);
    const regionInstances = computed(() => allInstances.value.filter(i => i.region === form.region));
    const eligibleRegionInstances = computed(() => regionInstances.value.filter(i => !i.placementGroup));
    const selectedCreateInstances = computed(() => regionInstances.value.filter(i => !i.placementGroup && form.memberIds.includes(Number(i.id))));
    const originalId = computed(() => original.value?.id ?? '—');
    const originalLabel = computed(() => original.value?.label || '');
    const effectiveType = computed(() => isEdit.value ? (original.value?.placement_group_type || PG_CREATE_TYPE) : PG_CREATE_TYPE);
    const typeLabel = computed(() => pgTypeShort(effectiveType.value));
    const policyLabel = computed(() => pgPolicyOf(form.policy)[0] || form.policy || '—');
    const summaryTitle = computed(() => form.label.trim() || '未命名置放群组');
    const summarySubtitle = computed(() => `${typeLabel.value} ${effectiveType.value} · ${form.region ? regionName(form.region) : '尚未选择地域'}`);

    const regionObject = computed(() => {
      const found = options.value?.regions?.find(r => r.id === form.region);
      if (found) return found;
      return isEdit.value && form.region ? { id: form.region, limits: null } : null;
    });
    const memberLimit = computed(() => pgLimitFor(regionObject.value, form.policy));
    const memberLimitStrict = computed(() => pgLimitFor(regionObject.value, 'strict'));
    const memberLimitFlexible = computed(() => pgLimitFor(regionObject.value, 'flexible'));

    const instanceById = id => allInstances.value.find(i => Number(i.id) === Number(id)) || null;
    function statusOf(inst) {
      return STATUS[inst?.status] || ['off', inst?.status || '未知'];
    }
    function specText(inst) {
      const parts = [];
      const sp = store.meta.typeSpecs?.[inst?.type];
      if (sp?.vcpus) parts.push(`${sp.vcpus} vCPU`);
      if (sp?.memory) parts.push(`${(sp.memory / 1024).toFixed(sp.memory % 1024 ? 1 : 0)} GB`);
      if (inst?.ipv4?.[0]) parts.push(inst.ipv4[0]);
      return parts.join(' · ') || inst?.type || '—';
    }

    const currentMembers = computed(() => (original.value?.members || []).map(m => {
      const id = Number(m.linode_id);
      const info = instanceById(id);
      return { id, info, label: info?.label || `#${id}`, detail: info ? specText(info) : '主机信息暂不可用', compliant: !!m.is_compliant, removed: removedIds.value.includes(id) };
    }));
    const removedMembers = computed(() => currentMembers.value.filter(m => m.removed));
    const addedMembers = computed(() => addedIds.value.map(id => instanceById(id)).filter(Boolean));
    const finalMembersCount = computed(() => (original.value?.members || []).length - removedIds.value.length + addedIds.value.length);
    const addableCandidates = computed(() => {
      if (!isEdit.value) return [];
      const cur = new Set((original.value?.members || []).map(m => Number(m.linode_id)));
      return allInstances.value.filter(i => i.region === form.region && !i.placementGroup && !cur.has(Number(i.id)));
    });

    const filteredCreateInstances = computed(() => {
      let list = regionInstances.value;
      if (candFilter.value === 'eligible') list = list.filter(i => !i.placementGroup);
      else if (candFilter.value === 'selected') list = list.filter(i => form.memberIds.includes(Number(i.id)) && !i.placementGroup);
      const kw = keyword.value.trim().toLowerCase();
      if (!kw) return list;
      return list.filter(i => [i.label, i.id, i.type, ...(i.tags || []), ...(i.ipv4 || [])].join(' ').toLowerCase().includes(kw));
    });
    function isSelected(i) { return form.memberIds.includes(Number(i.id)); }
    function isAdded(i) { return addedIds.value.includes(Number(i.id)); }

    const labelError = computed(() => pgLabelProblem(form.label));
    const duplicateGroup = computed(() => {
      const s = form.label.trim().toLowerCase();
      if (!s) return null;
      return store.res.placementgroups.items.find(p => p.accountId === form.accountId
        && String(p.label || '').toLowerCase() === s
        && !(isEdit.value && String(p.id) === String(original.value?.id))) || null;
    });
    const nameProblem = computed(() => labelError.value || (duplicateGroup.value ? `名称「${form.label.trim()}」在该账号下已存在，请换一个名称` : null));
    const showLabelError = computed(() => !!nameProblem.value && (touched.label || form.label.length > 0));
    const nameHint = computed(() => showLabelError.value ? nameProblem.value : '字母或数字开头和结尾，可含 - _ .');
    const labelChanged = computed(() => isEdit.value && form.label.trim() !== originalLabel.value);
    const editNameHint = computed(() => showLabelError.value ? nameProblem.value : (labelChanged.value ? `原名称：${originalLabel.value}` : '字母或数字开头和结尾，可含 - _ .'));

    const hasChanges = computed(() => labelChanged.value || removedIds.value.length > 0 || addedIds.value.length > 0);
    const changeItemCount = computed(() => (labelChanged.value ? 1 : 0) + removedIds.value.length + addedIds.value.length);
    const memberOverLimit = computed(() => {
      if (!options.value) return false;
      const n = isEdit.value ? finalMembersCount.value : selectedCreateInstances.value.length;
      return n > memberLimit.value;
    });
    const overLimitMessage = computed(() => `${policyLabel.value}策略每组最多 ${memberLimit.value} 台成员，当前为 ${isEdit.value ? finalMembersCount.value : selectedCreateInstances.value.length} 台`);
    const validationErrors = computed(() => {
      const out = [];
      if (!options.value) return out;
      if (!options.value.can?.write) out.push('该账号的 Token 没有云主机（Linodes）的读写权限，无法创建或编辑置放群组');
      if (nameProblem.value) out.push(nameProblem.value);
      if (!isEdit.value) {
        if (!form.region) out.push('请选择地域');
        else if (!regionObject.value) out.push('所选地域不支持置放群组');
      }
      if (memberOverLimit.value) out.push(overLimitMessage.value);
      return out;
    });
    const displayErrors = computed(() => {
      const out = [];
      if (!options.value) return out;
      if (!options.value.can?.write) out.push('该账号的 Token 没有云主机（Linodes）的读写权限，无法创建或编辑置放群组');
      if (nameProblem.value && (touched.label || form.label.length > 0)) out.push(nameProblem.value);
      if (!isEdit.value) {
        if (!form.region) out.push('请选择地域');
        else if (!regionObject.value) out.push('所选地域不支持置放群组');
      }
      if (memberOverLimit.value) out.push(overLimitMessage.value);
      return out;
    });
    const errorLines = computed(() => [...new Set([...displayErrors.value, ...submitErrors.value])]);

    const isDirty = computed(() => {
      if (!options.value) return false;
      if (isEdit.value) return hasChanges.value;
      const init = initial.value;
      return form.accountId !== init.accountId
        || form.label.trim() !== init.label
        || form.region !== init.region
        || form.policy !== init.policy
        || selectedCreateInstances.value.length !== init.memberIds.length
        || selectedCreateInstances.value.some(i => !init.memberIds.includes(Number(i.id)));
    });
    const discardText = computed(() => isEdit.value
      ? '名称或成员变更尚未保存；放弃后，置放群组会保持修改前的状态。'
      : '当前填写的群组名称、策略或成员选择尚未保存；放弃后不会创建置放群组。');

    const canSubmit = computed(() => !!(options.value && options.value.can?.write && !loadingOptions.value && !submitting.value && validationErrors.value.length === 0 && (!isEdit.value || hasChanges.value)));

    const policyOptions = computed(() => POLICY_OPTIONS.map(p => ({
      ...p,
      cap: `每组上限 ${p.id === 'strict' ? memberLimitStrict.value : memberLimitFlexible.value} 台`,
    })));

    const checks = computed(() => {
      const out = [];
      const n = isEdit.value ? finalMembersCount.value : selectedCreateInstances.value.length;
      const nameOk = !nameProblem.value;
      out.push({ id: 'name', b: `${nameOk ? '✓' : '!'} 名称合规`, small: nameOk ? '满足 Linode 标签规则' : (nameProblem.value || '请检查名称'), bad: !nameOk });
      if (!isEdit.value) {
        const regionOk = !!form.region && !!regionObject.value;
        out.push({ id: 'members', b: `${n > 0 ? '✓' : '○'} 同账号同地域`, small: !regionOk ? '请先选择地域' : (n > 0 ? `${n} 台成员均来自所选地域` : '可选，尚未选择成员'), bad: !regionOk });
        out.push({ id: 'quota', b: `${n <= memberLimit.value ? '✓' : '!'} 成员配额`, small: `${n} / ${memberLimit.value} 台 · ${policyLabel.value}策略`, bad: n > memberLimit.value });
      } else {
        out.push({ id: 'members', b: `${n > 0 ? '✓' : '○'} 成员同地域`, small: n > 0 ? `最终 ${n} 台均在${regionName(form.region).split(' ')[0]}` : '最终无成员', bad: false });
        out.push({ id: 'quota', b: `${n <= memberLimit.value ? '✓' : '!'} 配额充足`, small: `${n} / ${memberLimit.value} 台，${policyLabel.value}策略上限`, bad: n > memberLimit.value });
      }
      return out;
    });

    const finalMemberInfos = computed(() => {
      if (!isEdit.value) return selectedCreateInstances.value;
      const kept = currentMembers.value.filter(m => !m.removed).map(m => m.info || { id: m.id, label: m.label });
      return [...kept, ...addedMembers.value];
    });
    const hostRows = computed(() => {
      const items = finalMemberInfos.value;
      const lim = memberLimit.value || 0;
      const isAnti = effectiveType.value !== 'affinity:local';
      const prefix = isAnti ? 'HOST' : '成员';
      const pad = n => String(n).padStart(2, '0');
      const rows = [];
      items.slice(0, 3).forEach((m, i) => rows.push({ key: `m${m.id || i}`, slot: `${prefix} ${pad(i + 1)}`, label: m.label || `#${m.id}`, empty: false, tail: '' }));
      if (items.length < 3 && items.length < lim) {
        const next = items.length + 1;
        const remaining = Math.max(0, lim - next);
        rows.push({ key: `e${next}`, slot: `${prefix} ${pad(next)}`, label: isAnti ? '空余宿主机位' : '尚未选择成员', empty: true, tail: remaining > 0 ? `另有 ${remaining} 个空位` : '' });
      }
      return rows;
    });
    const previewCaption = computed(() => {
      if (effectiveType.value === 'affinity:local') return '示意图，亲和策略会将成员集中到同一宿主机；最终分配由 Linode 决定。';
      return form.policy === 'strict'
        ? '示意图，实际宿主机由 Linode 分配；严格策略要求成员分属不同宿主机。'
        : '示意图，实际宿主机由 Linode 分配；宽松策略允许暂时不合规，由平台迁移恢复。';
    });
    const createMeta = computed(() => {
      const n = selectedCreateInstances.value.length;
      return n ? `将创建 1 个群组，并尝试加入 ${n} 台主机` : '将创建 1 个空群组；稍后仍可添加成员';
    });
    const editMeta = computed(() => {
      if (!hasChanges.value) return '尚未修改任何内容';
      const parts = [];
      if (labelChanged.value) parts.push('名称 1 处');
      if (removedMembers.value.length) parts.push(`移出 ${removedMembers.value.length} 台`);
      if (addedMembers.value.length) parts.push(`加入 ${addedMembers.value.length} 台`);
      return `将保存：${parts.join(' · ')}`;
    });
    const ctaLabel = computed(() => {
      if (submitting.value) return isEdit.value ? '保存中…' : '正在创建…';
      if (isEdit.value) return '保存变更';
      const n = selectedCreateInstances.value.length;
      return n ? `创建并加入 ${n} 台主机` : '创建置放群组';
    });

    const privacyTitle = computed(() => {
      if (!selectedCreateInstances.value.length) return '初始成员可稍后添加';
      return '成员分配由 Linode 校验';
    });
    const privacyText = computed(() => {
      if (!selectedCreateInstances.value.length) return '先创建空群组；创建后可在编辑页继续添加成员。';
      if (form.policy === 'strict') return '严格策略无法满足反亲和时，本次加入会被拒绝；群组仍会创建，可稍后调整成员。';
      return '宽松策略允许暂时不合规，由 Linode 在容量允许时迁移恢复；迁移期间主机可能短暂重启。';
    });
    const privacyTone = computed(() => form.policy === 'flexible' && selectedCreateInstances.value.length > 0 ? 'warn' : 'normal');
    const privacyIcon = computed(() => privacyTone.value === 'warn' ? 'info' : 'shield');
    const headStatus = computed(() => {
      if (!isEdit.value) return `${typeLabel.value} · ${policyLabel.value}策略`;
      return changeItemCount.value ? `编辑中 · ${changeItemCount.value} 项待保存` : '编辑中 · 尚未修改';
    });
    const lockedPolicyDesc = computed(() => {
      if (form.policy === 'strict') return `加入时必须保持${typeLabel.value}；无法满足规则时，Linode 会拒绝加入。`;
      return '允许暂时不满足规则；由 Linode 在容量允许时迁移恢复合规。';
    });
    const currentComplianceText = computed(() => {
      const g = original.value;
      if (!g) return '';
      return `当前${g.is_compliant ? '合规' : '不合规'} · ${(g.members || []).length} 台成员`;
    });
    const policyAlertTitle = computed(() => `${policyLabel.value}策略校验：`);
    const policyAlertText = computed(() => {
      if (effectiveType.value === 'affinity:local') {
        return form.policy === 'strict'
          ? '保存时 Linode 会校验成员是否满足亲和规则；无法满足时，本次加入会被拒绝，名称修改与移出不受影响。'
          : '若新增成员暂时不满足亲和规则，群组会被标记不合规，由 Linode 在容量允许时迁移恢复；迁移期间主机可能短暂重启。';
      }
      return form.policy === 'strict'
        ? '保存时 Linode 会尝试将新增主机放入独立宿主机。若无法保持反亲和，本次加入会被拒绝；名称修改与移出操作不受影响。'
        : '若新增成员暂时无法满足反亲和，群组会被标记不合规，由 Linode 在容量允许时迁移恢复；迁移期间主机可能短暂重启。';
    });

    async function loadOptions(accountId, { groupId = '', resetRegion = false } = {}) {
      if (!accountId) { optionsError.value = '没有可用的 Linode 账号。'; options.value = null; return; }
      loadingOptions.value = true;
      optionsError.value = '';
      options.value = null;
      try {
        const q = '/placement-group-options?accountId=' + encodeURIComponent(accountId) + (groupId ? '&groupId=' + encodeURIComponent(groupId) : '');
        const res = await api(q);
        if (isEdit.value) {
          const g = res.group;
          if (!g) throw new Error('置放群组不存在或已被删除');
          options.value = res;
          original.value = { ...g, members: (g.members || []).map(m => ({ ...m })) };
          form.accountId = g.accountId || accountId;
          form.label = g.label || '';
          form.region = g.region || '';
          form.policy = ['strict', 'flexible'].includes(g.placement_group_policy) ? g.placement_group_policy : 'strict';
          form.memberIds = (g.members || []).map(m => Number(m.linode_id));
          removedIds.value = [];
          addedIds.value = [];
          touched.label = false;
          submitErrors.value = [];
          activeField.value = '';
        } else {
          const prevRegion = form.region;
          options.value = res;
          let region = form.region;
          if (!res.regions?.length) region = '';
          else if (resetRegion || !region || !res.regions.some(r => r.id === region)) region = pgInitialRegion(res.regions, res.instances || []);
          form.region = region;
          if (resetRegion || region !== prevRegion) form.memberIds = [];
          if (!['strict', 'flexible'].includes(form.policy)) form.policy = 'strict';
          if (!initialSet) {
            initialSet = true;
            initial.value = { accountId: form.accountId, label: form.label.trim(), region: form.region, policy: form.policy, memberIds: [] };
          }
        }
      } catch (e) {
        options.value = null;
        optionsError.value = e.message || '读取置放群组配置失败';
      } finally {
        loadingOptions.value = false;
      }
    }

    async function retry() {
      if (isEdit.value) {
        if (!props.group?.accountId || !props.group?.id) { optionsError.value = '缺少要编辑的置放群组信息'; return; }
        await loadOptions(props.group.accountId, { groupId: props.group.id });
      } else {
        const first = store.accounts.find(a => accountWritable(a.id));
        await loadOptions(form.accountId || first?.id || '', { resetRegion: !form.region });
      }
    }

    async function onAccountChange() {
      if (isEdit.value || submitting.value) return;
      form.region = '';
      form.memberIds = [];
      keyword.value = '';
      candFilter.value = 'all';
      submitErrors.value = [];
      await loadOptions(form.accountId, { resetRegion: true });
    }
    function onRegionChange() {
      if (isEdit.value) return;
      form.memberIds = [];
      keyword.value = '';
      candFilter.value = 'all';
      submitErrors.value = [];
    }

    function setPolicy(p) {
      if (submitting.value || form.policy === p) return;
      form.policy = p;
      if (p === 'strict' && selectedCreateInstances.value.length > memberLimit.value) {
        form.memberIds = selectedCreateInstances.value.slice(0, memberLimit.value).map(i => Number(i.id));
        toast.push({ type: 'info', title: '已切换为严格策略', desc: `每组最多 ${memberLimit.value} 台，超出的成员已取消选择。` });
      }
    }
    function toggleCreateMember(inst) {
      if (submitting.value || inst.placementGroup) return;
      const id = Number(inst.id);
      const idx = form.memberIds.indexOf(id);
      if (idx >= 0) { form.memberIds.splice(idx, 1); return; }
      if (selectedCreateInstances.value.length >= memberLimit.value) {
        toast.push({ type: 'warn', title: '已达到成员上限', desc: `${policyLabel.value}策略每组最多 ${memberLimit.value} 台` });
        return;
      }
      form.memberIds.push(id);
    }
    function toggleRemove(id) {
      if (submitting.value) return;
      const n = Number(id);
      const idx = removedIds.value.indexOf(n);
      if (idx >= 0) removedIds.value.splice(idx, 1);
      else removedIds.value.push(n);
    }
    function toggleAdd(inst) {
      if (submitting.value || inst.placementGroup) return;
      const id = Number(inst.id);
      const idx = addedIds.value.indexOf(id);
      if (idx >= 0) { addedIds.value.splice(idx, 1); return; }
      if (finalMembersCount.value >= memberLimit.value) {
        toast.push({ type: 'warn', title: '已达到成员上限', desc: `${policyLabel.value}策略每组最多 ${memberLimit.value} 台` });
        return;
      }
      addedIds.value.push(id);
    }

    function requestClose() {
      if (submitting.value) return;
      if (isDirty.value) { confirmLeave.value = true; return; }
      emit('close');
    }
    function discardAndClose() { confirmLeave.value = false; emit('close'); }

    async function submit() {
      if (!canSubmit.value || submitting.value) return;
      touched.label = true;
      submitting.value = true;
      submitErrors.value = [];
      try {
        if (isEdit.value) {
          const payload = { label: form.label.trim(), removeMemberIds: [...removedIds.value], addMemberIds: [...addedIds.value] };
          const res = await api(`/placement-groups/${encodeURIComponent(form.accountId)}/${encodeURIComponent(original.value.id)}`, { method: 'PUT', body: payload });
          if (res.ok || res.partial) { emit('saved', { mode: 'edit', result: res }); return; }
          const failed = (res.steps || []).filter(s => s.ok === false);
          submitErrors.value = failed.length ? failed.map(s => `${s.label}失败：${s.message}`) : (res.errors?.length ? res.errors : ['保存失败，请稍后重试']);
        } else {
          const payload = { accountId: form.accountId, label: form.label.trim(), region: form.region, policy: form.policy, memberIds: selectedCreateInstances.value.map(i => Number(i.id)) };
          const res = await api('/placement-groups', { method: 'POST', body: payload });
          if (res.groupCreated) { emit('saved', { mode: 'create', result: res }); return; }
          submitErrors.value = res.errors?.length ? res.errors : ['创建结果未知，请刷新置放群组列表确认'];
        }
      } catch (e) {
        submitErrors.value = [e.message || '提交失败，请稍后重试'];
      } finally {
        submitting.value = false;
      }
    }

    watch(
      () => [form.accountId, form.label, form.region, form.policy, form.memberIds.join(','), removedIds.value.join(','), addedIds.value.join(',')].join('|'),
      () => { submitErrors.value = []; },
    );

    onMounted(async () => {
      if (isEdit.value) {
        const g = props.group;
        if (!g?.id || !g?.accountId) { optionsError.value = '缺少要编辑的置放群组信息。'; return; }
        form.accountId = g.accountId;
        form.label = g.label || '';
        form.region = g.region || '';
        form.policy = g.placement_group_policy || 'strict';
        await loadOptions(g.accountId, { groupId: g.id });
      } else {
        const first = store.accounts.find(a => accountWritable(a.id));
        if (!first) { optionsError.value = '没有具备云主机（Linodes）读写权限的账号，无法创建置放群组。'; return; }
        form.accountId = first.id;
        form.label = '';
        form.policy = 'strict';
        await loadOptions(first.id, { resetRegion: true });
      }
    });

    return {
      store, Icon, options, loadingOptions, optionsError, form, touched, activeField, submitting, submitErrors, confirmLeave,
      isEdit, original, originalId, originalLabel, effectiveType, typeLabel, policyLabel, summaryTitle, summarySubtitle,
      accountWritable, accountColor, regionName, PG_CREATE_TYPE, pgTypeShort,
      policyOptions, memberLimit, memberLimitStrict, memberLimitFlexible, regionInstances, eligibleRegionInstances,
      selectedCreateInstances, filteredCreateInstances, currentMembers, removedMembers, addedMembers, addableCandidates,
      finalMembersCount, isSelected, isAdded, labelChanged, hasChanges, changeItemCount, nameProblem, showLabelError,
      nameHint, editNameHint, errorLines, isDirty, discardText, canSubmit, checks, hostRows, previewCaption,
      createMeta, editMeta, ctaLabel, privacyTitle, privacyText, privacyTone, privacyIcon, headStatus, lockedPolicyDesc,
      currentComplianceText, policyAlertTitle, policyAlertText, statusOf, specText,
      setPolicy, toggleCreateMember, toggleRemove, toggleAdd, onAccountChange, onRegionChange, retry,
      requestClose, discardAndClose, submit,
    };
  },
};
