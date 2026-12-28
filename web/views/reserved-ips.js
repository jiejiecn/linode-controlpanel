import { reactive, ref, computed, watch, onMounted } from 'vue';
import {
  api, store, fmtDate, rowKey, hl, esc, toast, copyText, useResourceList, regionName,
  accountColor, canWrite, loadResource, findItem, openDetail, closeDetail, patchItem, removeItem,
  isPrivateIp, mb,
} from '../common.js';
import { Icon, Pill, Kpi, GRADS, GroupList, Modal, DangerDialog } from '../ui.js';
import RegionPicker from '../region-picker.js';
import { regionCity } from '../regions.js';
import { normalizeTags, FW_TAGS_MAX } from '../firewall.js';
import { STATUS as INSTANCE_STATUS } from './instances.js';

const HOURS_PER_MONTH = 730;
const DEFAULT_RDNS = 'ip.linodeusercontent.com';

// Binding types a Reserved IP can carry. This module only reassigns Linodes; the other
// two are explained in place instead of being offered a reassign action.
const ENTITY_KIND = {
  linode: { icon: 'server', label: 'Linode' },
  nodebalancer: { icon: 'lb', label: 'NodeBalancer' },
  natgateway: { icon: 'network', label: 'NAT Gateway' },
};
const WRITE_DENY = '该账号没有 Reserved IP 写权限（需要 ips:read_write）';
const ASSIGN_DENY = '该账号缺少 Linodes 写权限（需要 linodes:read_write），无法分配或改绑；保留、标签、RDNS 与释放仍可使用';
const LIST_WRITE_DENY = '没有具备 Reserved IP 读写权限（ips:read_write）的账号，暂时无法保留或转换地址';

const pad2 = n => String(n).padStart(2, '0');
const asArray = v => (Array.isArray(v) ? v : []);
const fmtRate = n => {
  const v = Number(n);
  if (n == null || !Number.isFinite(v)) return '—';
  return '$' + (v >= 0.01 ? v.toFixed(2) : v.toFixed(4));
};
const fmtMoney = n => {
  const v = Number(n);
  return n != null && Number.isFinite(v) ? '$' + v.toFixed(2) : '—';
};

function initial(name) {
  const chars = Array.from(String(name == null ? '' : name).trim());
  return chars[0] || '?';
}

function errText(e, fallback) {
  if (e && e.status) return e.message || fallback;
  return `${fallback}：网络异常或请求超时，请稍后重试（${e && e.message ? e.message : 'Network error'}）`;
}

function snapshotIp(ip) {
  return {
    ...ip,
    tags: asArray(ip.tags).slice(),
    assigned_entity: ip.assigned_entity && typeof ip.assigned_entity === 'object' ? { ...ip.assigned_entity } : null,
  };
}

export default {
  props: ['active'],
  components: { Icon, Pill, Kpi, GroupList, Modal, DangerDialog, RegionPicker },
  template: `
<template v-if="!store.details.reservedips">
  <Teleport to="#page-head-actions">
    <button type="button" class="btn rsv-convertbtn" :disabled="!canWriteAny" :title="canWriteAny ? '把一个已分配的公网 IPv4 转为 Reserved IP' : listWriteTitle" @click="openReserve('convert')"><Icon name="link" size="xs" />转换现有 IP</button>
    <button type="button" class="btn p rsv-reservebtn" :disabled="!canWriteAny" :title="canWriteAny ? '保留一个新的公网 IPv4 地址' : listWriteTitle" @click="openReserve('new')"><Icon name="plus" size="xs" />保留 IPv4 地址</button>
  </Teleport>

  <div class="kpis rsv-kpis">
    <Kpi icon="globe" label="Reserved IP" :value="kpiReady ? stats.count : '—'" :small="kpiReady ? (stats.count ? stats.accounts + ' 个账号 · ' + stats.regions + ' 个地域 · 全部为公网 IPv4' : '还没有保留地址') : kpiPendingText" small-tone="d" :grad="GRADS.blue" :parts="accountParts" />
    <Kpi icon="link" label="已绑定" :value="kpiReady ? stats.bound : '—'" :small="kpiReady ? boundSmall : kpiPendingText" small-tone="d" :grad="GRADS.green" :parts="boundParts" />
    <Kpi icon="plus" label="待分配" :value="kpiReady ? stats.unbound : '—'" :small="kpiReady ? unboundSmall : kpiPendingText" :small-tone="stats.unbound ? 'o' : 'd'" :grad="stats.unbound ? GRADS.amber : GRADS.gray" :parts="unboundParts" />
    <Kpi icon="dollar" label="预计月费" :value="kpiReady ? (totalMonthly == null ? '—' : '≈ $' + totalMonthly.toFixed(2)) : '—'" :small="feeSmall" small-tone="d" :grad="GRADS.cyan" :parts="feeParts" />
  </div>

  <div v-if="listLoadFailed" class="alert r" role="alert"><Icon name="alert" size="s" /><span>Reserved IP 列表加载失败，请检查网络或稍后重试。</span><span class="sp"></span><button type="button" class="btn link" :disabled="listLoading" @click="list.refresh()">重试</button></div>

  <div v-if="showEmptyAll" class="grp empty-state rsv-empty">
    <div class="ei"><Icon name="globe" size="l" /></div>
    <h3>还没有 Reserved IP</h3>
    <div>保留一个独立的公网 IPv4，可分配到同区域的 Linode；未绑定时也会按小时计费。{{ canWriteAny ? '' : '当前账号均为只读，无法发起保留或转换。' }}</div>
    <div class="rsv-emptyacts">
      <button type="button" class="btn" :disabled="!canWriteAny" :title="canWriteAny ? '把一个已分配的公网 IPv4 转为 Reserved IP' : listWriteTitle" @click="openReserve('convert')"><Icon name="link" size="s" />转换现有 IP</button>
      <button type="button" class="btn p" :disabled="!canWriteAny" :title="canWriteAny ? '保留一个新的公网 IPv4 地址' : listWriteTitle" @click="openReserve('new')"><Icon name="plus" size="s" />保留 IPv4 地址</button>
    </div>
  </div>

  <div v-else-if="showNoMatch" class="grp empty-state rsv-empty">
    <div class="ei"><Icon name="search" size="l" /></div>
    <h3>没有匹配的 Reserved IP</h3>
    <div>当前状态、地域筛选与搜索关键词没有匹配结果。</div>
    <div class="rsv-emptyacts"><button type="button" class="btn" @click="clearFilters"><Icon name="refresh" size="xs" />清除筛选</button></div>
  </div>

  <GroupList v-else :list="viewList" :modes="modes" unit="个" resource="reservedips">
    <template #bar-extra>
      <div class="seg sm rsv-filter" role="tablist" aria-label="按绑定状态筛选">
        <button v-for="f in statusFilters" :key="f.value" type="button" role="tab" :aria-selected="statusFilter === f.value ? 'true' : 'false'" :class="{ on: statusFilter === f.value }" @click="statusFilter = f.value">{{ f.label }}<span class="rsv-cnt">{{ f.count }}</span></button>
      </div>
      <label class="rsv-regionfilter" title="按地域筛选">
        <Icon name="globe" size="xs" />
        <select v-model="regionFilter" aria-label="按地域筛选">
          <option value="all">全部地域</option>
          <option v-for="r in regionChoices" :key="r" :value="r">{{ fmtRegion(r) }}</option>
        </select>
      </label>
    </template>

    <template #group-sub="{ group }">
      <template v-if="list.groupMode.value === 'account'">
        <span class="e rsv-gmail">{{ accountEmail(group.key) }}</span>
        <span class="rsv-gscope" :class="gCanWrite(group.key) ? 'rw' : 'ro'"><Icon :name="gCanWrite(group.key) ? 'check' : 'lock'" size="xs" />{{ gCanWrite(group.key) ? '可写' : '只读' }}</span>
        <span class="rsv-gcount">{{ group.items.length }} 个地址 · {{ groupBound(group.items) }} 个已绑定</span>
        <span class="rsv-gsp"></span>
        <span v-if="!gCanWrite(group.key)" class="rsv-gfee ro"><Icon name="lock" size="xs" />写操作已禁用</span>
        <span v-else-if="group.items.length" class="rsv-gfee">预计 <b>{{ groupFeeText(group.items) }}</b></span>
      </template>
      <template v-else>
        <span class="e">{{ groupAccounts(group.items) }} 个账号 · {{ groupBound(group.items) }} 个已绑定</span>
        <span class="rsv-gsp"></span>
        <span v-if="group.items.length" class="rsv-gfee">预计 <b>{{ groupFeeText(group.items) }}</b></span>
      </template>
    </template>

    <template #default="{ group }">
      <table v-if="group.items.length" class="fixed rsv-table">
        <colgroup><col style="width:232px"><col style="width:128px"><col style="width:220px"><col style="width:158px"><col><col style="width:124px"></colgroup>
        <thead><tr><th>RESERVED IP / 标签</th><th>区域</th><th>绑定对象</th><th>网关 / 掩码</th><th>RDNS</th><th class="rsv-thright">操作</th></tr></thead>
        <tbody>
          <tr v-for="ip in group.items" :key="rowKey(ip)" class="click rsv-row" @click="openIpDetail(ip)">
            <td>
              <div class="rsv-ipcell">
                <div class="rsv-ipmain">
                  <b class="rsv-ipaddr mono" v-html="hl(ip.address, list.keyword.value)"></b>
                  <button type="button" class="rsv-copybtn" :aria-label="'复制地址 ' + ip.address" title="复制地址" @click.stop="copyText(ip.address)"><Icon name="copy" size="xs" /></button>
                </div>
                <div v-if="ip.tags && ip.tags.length" class="rsv-iptags"><span v-for="t in ip.tags" :key="t" class="chip b rsv-minitag">{{ t }}</span></div>
                <div v-else class="rsv-iptags"><span class="rsv-tagempty">无标签</span></div>
              </div>
            </td>
            <td>
              <div class="rsv-region"><b>{{ regionCity(ip.region) }}</b><small class="mono">{{ ip.region }}</small></div>
            </td>
            <td>
              <div v-if="entityOf(ip)" class="rsv-entity">
                <span class="rsv-eico" :class="entityOf(ip).type"><Icon :name="kindOf(entityOf(ip)).icon" size="s" /></span>
                <span class="rsv-ecopy">
                  <b class="ell" v-html="hl(entityName(ip), list.keyword.value)"></b>
                  <small>{{ entitySub(entityOf(ip)) }}</small>
                </span>
              </div>
              <span v-else class="rsv-unbound"><Icon name="link" size="xs" />未绑定</span>
            </td>
            <td>
              <div class="rsv-net"><b class="mono">{{ ip.gateway || '—' }}</b><small class="mono">{{ ip.subnet_mask || '—' }}<template v-if="ip.prefix != null"> · /{{ ip.prefix }}</template></small></div>
            </td>
            <td>
              <div v-if="ip.rdns" class="rsv-rdnscell"><b class="ell" :title="ip.rdns">{{ ip.rdns }}</b><small>自定义 PTR</small></div>
              <span v-else class="rsv-rdnscell none">—</span>
            </td>
            <td>
              <div class="rsv-rowend">
                <template v-if="!canWriteIp(ip)">
                  <span class="rsv-ro" :title="WRITE_DENY"><Icon name="lock" size="xs" />只读</span>
                </template>
                <template v-else>
                  <button v-if="!entityOf(ip)" type="button" class="btn sm p rsv-rowact" :disabled="!canAssignIp(ip)" :title="assignDenyFor(ip) || '分配到同区域 Linode'" @click.stop="openAssign(ip)"><Icon name="plus" size="xs" />分配</button>
                  <button v-else-if="entityOf(ip).type === 'linode'" type="button" class="btn sm rsv-rowact" :disabled="!canAssignIp(ip)" :title="assignDenyFor(ip) || '改绑到同区域的其他 Linode'" @click.stop="openAssign(ip)"><Icon name="link" size="xs" />改绑</button>
                </template>
                <span class="rsv-chev" aria-hidden="true"><Icon name="chev" size="s" /></span>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
      <table v-else><tbody><tr><td class="empty">
        <template v-if="group.error"><Icon name="alert" size="s" /> {{ group.error }} <button type="button" class="btn link" style="margin-left:4px" @click="list.refresh()">重试</button></template>
        <template v-else>{{ narrowHint }}</template>
      </td></tr></tbody></table>
    </template>
  </GroupList>

  <div v-if="kpiReady && items.length" class="rsv-note"><Icon name="info" size="xs" /><span>{{ footerNote }}</span></div>
</template>

<template v-else>
  <div v-if="!d && listLoading" class="grp rsv-skel"><div v-for="i in 5" :key="i" class="skel" :style="{ width: (92 - i * 11) + '%', margin: '14px 0' }"></div></div>
  <div v-else-if="!d" class="grp empty-state rsv-empty">
    <div class="ei"><Icon name="alert" size="l" /></div>
    <h3>该地址已不在 Reserved IP 列表</h3>
    <div>它可能已被释放，或所在账号暂时无法加载。<template v-if="detailAccountError">账号错误：{{ detailAccountError }}</template></div>
    <div class="rsv-emptyacts">
      <button type="button" class="btn" :disabled="listLoading" @click="reloadDetail"><span v-if="listLoading" class="spin-ring"></span><Icon v-else name="refresh" size="s" />刷新列表</button>
      <button type="button" class="btn p" @click="closeDetail('reservedips')">返回列表</button>
    </div>
  </div>

  <template v-else>
    <Teleport to="#page-head-actions">
      <button type="button" class="btn d rsv-relbtn" :disabled="!canWriteD" :title="releaseBtnTitle" @click="openRelease"><Icon name="trash" size="s" />释放</button>
      <button v-if="canRebindD" type="button" class="btn p rsv-assignbtn" :disabled="!canAssignD" :title="assignTitle || (entityOf(d) ? '改绑到同区域的其他 Linode' : '分配到同区域的 Linode')" @click="openAssign(d)"><Icon name="link" size="xs" />{{ entityOf(d) ? '改绑到 Linode' : '分配到 Linode' }}</button>
    </Teleport>

    <div class="panel rsv-hero">
      <div class="rsv-hero-top">
        <div class="rsv-hero-main">
          <div class="rsv-hero-addrline">
            <b class="rsv-addr-lg">{{ d.address }}</b>
            <button type="button" class="rsv-copybtn lg" :aria-label="'复制地址 ' + d.address" title="复制地址" @click="copyText(d.address)"><Icon name="copy" size="s" /></button>
            <Pill :tone="bindPill.tone">{{ bindPill.text }}</Pill>
            <span class="chip b rsv-typechip"><Icon name="globe" size="xs" />公网 IPv4</span>
          </div>
          <div class="rsv-hero-meta">
            <span>Reserved IP</span><i></i><span>{{ d.accountName }}</span><i></i><span>{{ fmtRegion(d.region) }}</span><i></i><span>保留地址独立于资源生命周期</span>
          </div>
        </div>
        <div v-if="d.tags && d.tags.length" class="rsv-hero-tags"><span v-for="t in d.tags" :key="t" class="chip b">{{ t }}</span></div>
      </div>
    </div>

    <div class="rsv-dgrid">
      <div class="rsv-dcol">
        <div class="panel rsv-card">
          <div class="rsv-card-hd">
            <div class="rsv-card-hdmain">
              <div class="rsv-card-title"><Icon name="link" size="s" />当前绑定</div>
              <div class="rsv-card-desc">{{ bindDesc }}</div>
            </div>
            <Pill :tone="bindPill.tone">{{ entityOf(d) ? '已绑定' : '待分配' }}</Pill>
          </div>
          <div class="rsv-topo">
            <div class="rsv-topo-addr"><b class="mono">{{ d.address }}</b><small>RESERVED IPv4</small></div>
            <div class="rsv-topo-arrow"><i></i><Icon name="arrowr" size="s" /></div>
            <div class="rsv-topo-target" :class="{ unbound: !entityOf(d) }">
              <template v-if="entityOf(d)">
                <span class="rsv-eico" :class="entityOf(d).type"><Icon :name="kindOf(entityOf(d)).icon" size="s" /></span>
                <span class="rsv-ecopy"><b>{{ entityName(d) }}</b><small>{{ entitySub(entityOf(d), { region: true, ip: d }) }}</small></span>
              </template>
              <template v-else>
                <span class="rsv-eico ghost"><Icon name="link" size="s" /></span>
                <span class="rsv-ecopy"><b>未绑定</b><small>尚未分配给任何资源</small></span>
              </template>
            </div>
            <div class="rsv-topo-actions">
              <template v-if="entityOf(d) && entityOf(d).type === 'linode'">
                <button type="button" class="btn sm" @click="gotoEntity(d)"><Icon name="external" size="xs" />查看主机</button>
                <button type="button" class="btn sm p" :disabled="!canAssignD" :title="assignTitle || '改绑到同区域的其他 Linode'" @click="openAssign(d)"><Icon name="link" size="xs" />改绑</button>
              </template>
              <template v-else-if="entityOf(d) && entityOf(d).type === 'nodebalancer'">
                <button type="button" class="btn sm" @click="gotoEntity(d)"><Icon name="external" size="xs" />查看负载均衡</button>
              </template>
              <template v-else-if="!entityOf(d)">
                <button type="button" class="btn sm p" :disabled="!canAssignD" :title="assignTitle || '分配到同区域的 Linode'" @click="openAssign(d)"><Icon name="plus" size="xs" />分配到 Linode</button>
              </template>
            </div>
          </div>
          <div class="rsv-secnote"><Icon name="info" size="xs" /><span>{{ bindNote }}</span></div>
        </div>

        <div class="panel rsv-card">
          <div class="rsv-card-hd">
            <div class="rsv-card-hdmain">
              <div class="rsv-card-title"><Icon name="globe" size="s" />反向 DNS（RDNS）</div>
              <div class="rsv-card-desc">给公网 IPv4 配置 PTR 记录；与标签分开保存，互不影响。</div>
            </div>
            <Pill :tone="rdnsEditable ? 'ok' : 'off'">{{ rdnsEditable ? '可编辑' : '只读' }}</Pill>
          </div>
          <div v-if="rdnsEditable" class="rsv-rdnsrow">
            <div class="input" :class="{ err: !!rdnsError }">
              <input v-model="rdnsDraft" class="mono" placeholder="例如 web.example.org" spellcheck="false" autocomplete="off" aria-label="反向 DNS" :disabled="rdnsSaving" @input="onRdnsInput" @keydown.enter.prevent="saveRdns" />
            </div>
            <button type="button" class="btn p rsv-savebtn" :disabled="!rdnsDirty || rdnsSaving" :title="rdnsDirty ? '保存反向 DNS' : '没有未保存的修改'" @click="saveRdns"><span v-if="rdnsSaving" class="spin-ring"></span><Icon v-else name="check" size="xs" />{{ rdnsSaving ? '保存中…' : '保存 RDNS' }}</button>
          </div>
          <div v-else class="rsv-rdnsro">
            <span class="mono">{{ d.rdns || '—' }}</span>
            <span class="chip rsv-rochip"><Icon name="lock" size="xs" />{{ rdnsReadonlyLabel }}</span>
          </div>
          <div v-if="rdnsError" class="alert r rsv-inline-alert" role="alert"><Icon name="alert" size="s" /><span>{{ rdnsError }}</span></div>
          <div v-else-if="rdnsSaved" class="rsv-okline"><Icon name="check" size="xs" />RDNS 已保存</div>
          <div class="rsv-hint">{{ rdnsHint }}</div>
        </div>

        <div class="panel rsv-card">
          <div class="rsv-card-hd">
            <div class="rsv-card-hdmain">
              <div class="rsv-card-title"><Icon name="tag" size="s" />标签</div>
              <div class="rsv-card-desc">用标签标记用途、环境或负责人；标签不参与路由，只用于检索和列表分组。</div>
            </div>
            <button type="button" class="btn sm rsv-savebtn" :disabled="!tagsEditable || !tagsDirty || tagsSaving" :title="tagsEditable ? (tagsDirty ? '保存标签（整组替换）' : '没有未保存的修改') : WRITE_DENY" @click="saveTags"><span v-if="tagsSaving" class="spin-ring"></span><Icon v-else name="check" size="xs" />{{ tagsSaving ? '保存中…' : '保存标签' }}</button>
          </div>
          <div class="rsv-tagbox" :class="{ err: !!tagsError || !!tagDraftError }">
            <span v-for="(t, i) in tagsDraft" :key="t" class="chip b rsv-tag">{{ t }}<button v-if="tagsEditable" type="button" class="rsv-tagx" :aria-label="'移除标签 ' + t" :disabled="tagsSaving" @click="removeTagDraft(i)"><Icon name="x" size="xs" /></button></span>
            <input v-if="tagsEditable && tagsDraft.length < tagsMax" v-model="tagDraftInput" class="rsv-taginput" placeholder="+ 添加标签" aria-label="添加标签" :disabled="tagsSaving" @keydown.enter.prevent="commitTagDraft" @blur="commitTagDraft" @input="tagDraftError = ''" />
            <span v-if="!tagsDraft.length && !tagsEditable" class="rsv-tagempty">没有标签</span>
          </div>
          <div v-if="tagDraftError || tagsError" class="alert r rsv-inline-alert" role="alert"><Icon name="alert" size="s" /><span>{{ tagDraftError || tagsError }}</span></div>
          <div v-else-if="tagsSaved" class="rsv-okline"><Icon name="check" size="xs" />标签已保存</div>
          <div class="rsv-hint">{{ tagsHint }}</div>
        </div>

        <div class="panel rsv-card">
          <div class="rsv-card-hd">
            <div class="rsv-card-hdmain">
              <div class="rsv-card-title"><Icon name="layers" size="s" />生命周期</div>
              <div class="rsv-card-desc">地址归账号所有，不跟随 Linode 的创建或删除而自动消失。</div>
            </div>
            <span class="chip">{{ lifeStatusText }}</span>
          </div>
          <ol class="rsv-life">
            <li v-for="(s, i) in lifeSteps" :key="s.title" class="rsv-lifestep" :class="s.state">
              <span class="rsv-lifeno"><Icon v-if="s.state === 'done'" name="check" size="xs" /><template v-else>{{ pad2(i + 1) }}</template></span>
              <b>{{ s.title }}</b>
              <p>{{ s.desc }}</p>
            </li>
          </ol>
          <div class="rsv-life-note"><Icon name="info" size="xs" /><span>{{ lifeNote }}</span></div>
        </div>
      </div>

      <aside class="rsv-rail">
        <div class="panel rsv-railbox rsv-attrbox">
          <div class="rsv-railtitle"><Icon name="info" size="xs" />地址属性</div>
          <div class="rsv-attrs">
            <div class="rsv-attr"><span class="k">区域</span><span class="v"><b>{{ regionCity(d.region) }}</b><small class="mono">{{ d.region }}</small></span></div>
            <div class="rsv-attr"><span class="k">网关</span><span class="v mono">{{ d.gateway || '—' }}</span></div>
            <div class="rsv-attr"><span class="k">子网掩码</span><span class="v mono">{{ d.subnet_mask || '—' }}<small v-if="d.prefix != null">/{{ d.prefix }}</small></span></div>
            <div class="rsv-attr"><span class="k">类型</span><span class="v">公网 IPv4<small>{{ d.public === false ? 'private' : 'public' }} · {{ d.reserved ? 'reserved' : 'ephemeral' }}</small></span></div>
            <div class="rsv-attr"><span class="k">所属账号</span><span class="v">{{ d.accountName }}<small>{{ accountEmail(d.accountId) }}</small></span></div>
            <div class="rsv-attr"><span class="k">当前绑定</span><span class="v"><template v-if="entityOf(d)">{{ entityName(d) }}<small>{{ entitySub(entityOf(d)) }}</small></template><template v-else>未绑定<small>等待分配</small></template></span></div>
            <div v-if="d.linode_id != null" class="rsv-attr"><span class="k">Linode ID</span><span class="v mono">{{ d.linode_id }}</span></div>
            <div v-if="d.interface_id != null" class="rsv-attr"><span class="k">接口 ID</span><span class="v mono">{{ d.interface_id }}</span></div>
            <div class="rsv-attr"><span class="k">保留状态</span><span class="v"><Pill tone="ok">Reserved</Pill></span></div>
          </div>
        </div>

        <div class="panel rsv-railbox">
          <div class="rsv-railtitle"><Icon name="dollar" size="xs" />计费</div>
          <div class="rsv-bill"><b>{{ priceHourlyText }}</b><span>/ 小时 · 按地址计费</span></div>
          <div class="rsv-billline"><span>估算月费（730h）</span><b>{{ priceMonthlyText }}</b></div>
          <div class="rsv-billline"><span>已绑定是否影响计费</span><b>否，始终计费</b></div>
          <div class="rsv-billline"><span>释放后</span><b>立即停止计费</b></div>
          <div class="rsv-billnote">按 730 小时估算，最终以 Linode 账单为准。</div>
          <div v-if="options.error || options.pricingError" class="rsv-pricewarn"><Icon name="alert" size="xs" /><span>{{ options.error || options.pricingError }}</span><button type="button" class="btn link" :disabled="options.loading" @click="loadOptions(true)">重试</button></div>
        </div>

        <div class="panel rsv-railbox rsv-dangerbox">
          <div class="rsv-railtitle"><Icon name="alert" size="xs" />释放地址</div>
          <p>{{ releaseBlurb }}</p>
          <button type="button" class="btn d rsv-relwide" :disabled="!canWriteD" :title="releaseBtnTitle" @click="openRelease"><Icon name="trash" size="xs" />释放 Reserved IP</button>
          <div v-if="!canWriteD" class="rsv-hint">该账号没有 Reserved IP 写权限（需要 ips:read_write），无法释放地址。</div>
          <div v-else-if="entityOf(d) && entityOf(d).type === 'natgateway'" class="rsv-hint">释放前需先在 NAT Gateway 自身流程中解除该地址；若 API 拒绝，原因会显示在确认框中。</div>
        </div>
      </aside>
    </div>
  </template>
</template>

<!-- ===== reserve / convert modal ===== -->
<Modal :show="reserve.show" :title="reserveDialogTitle" :sub="reserveDialogSub" icon="globe" :width="1060" @close="closeReserve">
  <div class="rsv-mtabs" role="tablist" aria-label="保留方式">
    <button type="button" role="tab" :aria-selected="reserve.tab === 'new' ? 'true' : 'false'" class="rsv-mtab" :class="{ on: reserve.tab === 'new' }" :disabled="reserve.submitting" @click="switchReserveTab('new')"><Icon name="plus" size="xs" />保留新地址 <span class="rsv-mtabtiny">NEW</span></button>
    <button type="button" role="tab" :aria-selected="reserve.tab === 'convert' ? 'true' : 'false'" class="rsv-mtab" :class="{ on: reserve.tab === 'convert' }" :disabled="reserve.submitting" @click="switchReserveTab('convert')"><Icon name="link" size="xs" />转换现有公网 IPv4 <span class="rsv-mtabtiny">EXISTING</span></button>
  </div>

  <div v-if="reserve.error" class="alert r" role="alert"><Icon name="alert" size="s" /><span>{{ reserve.error }}</span></div>

  <div v-show="reserve.tab === 'new'" class="rsv-rescols">
    <div class="rsv-resmain">
      <div v-if="options.error" class="alert r" role="alert"><Icon name="alert" size="s" /><span>{{ options.error }}</span><span class="sp"></span><button type="button" class="btn link" :disabled="options.loading" @click="loadOptions(true)">重试</button></div>
      <div v-else-if="!options.loaded" class="rsv-optload"><span class="spin-ring"></span>正在读取账号、区域与定价…</div>

      <div class="rsv-ressec">
        <div class="rsv-ressec-hd"><span class="rsv-stepno">01</span><h3>归属账号</h3><span class="rsv-sidehint">地址与账号绑定，不可转移</span></div>
        <div class="rsv-acctgrid" role="radiogroup" aria-label="归属账号">
          <button v-for="a in reserveAccounts" :key="a.id" type="button" class="rsv-acct" :class="{ on: reserve.accountId === a.id, ro: !a.canWrite }" :disabled="reserve.submitting || !a.canWrite" role="radio" :aria-checked="reserve.accountId === a.id ? 'true' : 'false'" @click="pickReserveAccount(a)">
            <span class="rsv-acct-av" :style="{ background: accountColor(a.id) }">{{ initial(a.name) }}</span>
            <span class="rsv-acct-copy"><b>{{ a.name }}</b><small :title="a.email || accountEmail(a.id)">{{ a.email || accountEmail(a.id) }}</small></span>
            <span v-if="!a.canWrite" class="rsv-acct-ro"><Icon name="lock" size="xs" />只读</span>
            <span v-else class="rsv-radio" :class="{ on: reserve.accountId === a.id }"><Icon v-if="reserve.accountId === a.id" name="check" size="xs" /></span>
          </button>
        </div>
        <div class="rsv-hint" :class="{ warn: reserve.tried && !reserve.accountId }">
          <template v-if="reserve.tried && !reserve.accountId">请选择具备 ips:read_write 权限的归属账号。</template>
          <template v-else-if="readonlyAccounts.length">只读账号（{{ readonlyAccounts.map(a => a.name).join('、') }}）没有 <span class="chip rsv-minitag">ips:read_write</span>，不能发起保留；仍可在列表查看该账号的地址。</template>
          <template v-else>只列出 Token 具备 <span class="chip rsv-minitag">ips:read_write</span> 的账号；归属账号创建后不可更改。</template>
        </div>
      </div>

      <div class="rsv-ressec">
        <div class="rsv-ressec-hd"><span class="rsv-stepno">02</span><h3>保留区域</h3><span class="rsv-sidehint">创建后不可更改 · 只能绑定同区域资源</span></div>
        <RegionPicker v-if="optionRegions.length" :model-value="reserve.region" :regions="optionRegions" badge="可保留" hint="区域创建后不可更改，只能绑定同区域资源；地址从所选地域的公网池分配。" @update:model-value="pickReserveRegion" />
        <div v-else-if="!options.error && options.loading" class="rsv-optload"><span class="spin-ring"></span>正在读取可用区域…</div>
        <div v-else-if="!options.error" class="rsv-hint warn">当前没有可保留的地域，请稍后重试。</div>
        <div v-if="reserve.tried && !reserve.region && optionRegions.length" class="rsv-errline"><Icon name="alert" size="xs" />请选择保留区域。</div>
      </div>

      <div class="rsv-ressec">
        <div class="rsv-ressec-hd"><span class="rsv-stepno">03</span><h3>标签</h3><span class="rsv-sidehint">可选 · 仅用于检索与分组</span></div>
        <div class="rsv-tagbox" :class="{ err: !!reserve.tagError }">
          <span v-for="(t, i) in reserve.tags" :key="t" class="chip b rsv-tag">{{ t }}<button type="button" class="rsv-tagx" :aria-label="'移除标签 ' + t" :disabled="reserve.submitting" @click="removeReserveTag(i)"><Icon name="x" size="xs" /></button></span>
          <input v-if="reserve.tags.length < tagsMax" v-model="reserve.tagInput" class="rsv-taginput" placeholder="+ 添加标签" aria-label="添加标签" :disabled="reserve.submitting" @keydown.enter.prevent="commitReserveTag" @blur="commitReserveTag" @input="reserve.tagError = ''" />
        </div>
        <div v-if="reserve.tagError" class="rsv-errline"><Icon name="alert" size="xs" />{{ reserve.tagError }}</div>
        <div v-else class="rsv-hint">Reserved IP 没有名称 / 描述字段；用标签整理地址，便于在列表中检索与分组。按 Enter 或逗号添加，最多 {{ tagsMax }} 个；仅支持字母、数字、_ . : -。</div>
        <div v-if="tagSuggestions.length" class="rsv-tagsuggest"><span>已有标签</span><button v-for="t in tagSuggestions" :key="t" type="button" class="rsv-suggest" :disabled="reserve.submitting || reserve.tags.includes(t)" @click="addReserveTag(t)">{{ t }}</button></div>
      </div>
    </div>

    <aside class="rsv-resside">
      <div class="rsv-sidetitle"><Icon name="info" size="xs" />保留后</div>
      <div class="rsv-preview"><div class="rsv-preview-addr">203.0.113.x</div><small>公网 IPv4 · 成功响应返回具体地址</small></div>
      <div class="rsv-facts">
        <div class="rsv-fact"><span>归属账号</span><b>{{ reserveAccountName || '—' }}</b></div>
        <div class="rsv-fact"><span>区域</span><b>{{ reserveRegionLabel || '未选择' }}</b></div>
        <div class="rsv-fact"><span>初始绑定</span><b>未绑定</b></div>
        <div class="rsv-fact"><span>计费方式</span><b class="mono">{{ reserveHourly != null ? fmtRate(reserveHourly) + ' / 小时' : '—' }}</b></div>
      </div>
      <div class="rsv-price">
        <div class="rsv-pricemain"><b>{{ reserveMonthly != null ? '≈ $' + reserveMonthly.toFixed(2) : '—' }}</b><span>/ 个 / 月（估算）</span></div>
        <small v-if="reserveMonthly != null">按 {{ fmtRate(reserveHourly) }}/小时 × 730h 估算；未绑定同样计费，释放后立即停止。</small>
        <small v-else>定价暂不可用，最终以 Linode 账单为准。</small>
      </div>
      <div v-if="options.pricingError" class="rsv-alertline orange"><Icon name="alert" size="xs" /><span>定价读取失败：{{ options.pricingError }} <button type="button" class="btn link" :disabled="options.loading" @click="loadOptions(true)">重试</button></span></div>
      <div class="rsv-alertline"><Icon name="alert" size="xs" /><span><b>区域创建后不可更改。</b>删除绑定资源不会释放地址；只有「释放」会停止保留（已绑定时转为临时 IP）。</span></div>
      <div class="rsv-alertline green"><Icon name="check" size="xs" /><span>保留成功后可在列表与详情立即分配；无需等待资源创建或重启。</span></div>
    </aside>
  </div>

  <div v-show="reserve.tab === 'convert'" class="rsv-rescols">
    <div class="rsv-resmain">
      <div v-if="reserve.conv.error" class="alert r" role="alert"><Icon name="alert" size="s" /><span>{{ reserve.conv.error }}</span><span class="sp"></span><button type="button" class="btn link" :disabled="reserve.conv.loading" @click="ensureConvertible(true)">重试</button></div>
      <div v-if="reserve.conv.loading && !reserve.conv.loaded" class="rsv-convload">
        <div v-for="i in 3" :key="i" class="skel" :style="{ height: '56px', borderRadius: '12px', width: '100%' }"></div>
      </div>
      <template v-else-if="reserve.conv.loaded">
        <div v-if="convAccountErrors.length" class="alert o" role="alert"><Icon name="alert" size="s" /><span>部分账号的可转换 IP 加载失败：{{ convAccountErrors.map(a => a.name + '（' + a.error + '）').join('；') }}</span></div>
        <div class="rsv-convfilter">
          <span class="rsv-filterlabel">账号</span>
          <div class="rsv-chips" role="tablist" aria-label="按账号筛选可转换 IP">
            <button type="button" class="rsv-chipbtn" :class="{ on: !reserve.conv.accountId }" @click="setConvAccount('')">全部账号<span>{{ convWritableItems.length }}</span></button>
            <button v-for="a in convAccountsShown" :key="a.id" type="button" class="rsv-chipbtn" :class="{ on: reserve.conv.accountId === a.id }" @click="setConvAccount(a.id)">{{ a.name }}<span>{{ convWritableItems.filter(it => it.accountId === a.id).length }}</span></button>
          </div>
        </div>
        <div v-if="!convWritableItems.length" class="rsv-convempty">
          <Icon name="globe" size="l" />
          <b>没有可转换的公网 IPv4</b>
          <span>只显示 type=ipv4、public=true 且 reserved=false 的地址；已保留的地址不会出现在这里。当前没有具备 ips:read_write 权限且持有可转换地址的账号。</span>
        </div>
        <div v-else-if="!convVisible.length" class="rsv-convempty">
          <Icon name="search" size="l" />
          <b>该账号下没有可转换的公网 IPv4</b>
          <span>只显示公网 IPv4 中尚未保留的地址。<template v-if="convReadonlyCount">另有 {{ convReadonlyCount }} 个只读账号的地址不可转换（缺少 ips:read_write）。</template></span>
          <button type="button" class="btn sm" @click="setConvAccount('')">查看全部账号</button>
        </div>
        <div v-else class="rsv-convlist" role="radiogroup" aria-label="选择要转换的公网 IPv4">
          <button v-for="ip in convVisible" :key="ip.address" type="button" class="rsv-convcard" :class="{ on: reserve.conv.selected === ip.address }" role="radio" :aria-checked="reserve.conv.selected === ip.address ? 'true' : 'false'" :disabled="reserve.submitting" @click="pickConvert(ip)">
            <span class="rsv-radio" :class="{ on: reserve.conv.selected === ip.address }"><Icon v-if="reserve.conv.selected === ip.address" name="check" size="xs" /></span>
            <span class="rsv-convmain">
              <span class="rsv-convtop"><b class="mono">{{ ip.address }}</b><span class="rsv-convregion">{{ regionCity(ip.region) }}<small>{{ ip.region }}</small></span><span class="rsv-convtag">ephemeral</span></span>
              <span class="rsv-convmeta">
                <span class="rsv-convent"><Icon :name="kindOf(entityOf(ip)).icon" size="xs" />{{ entityOf(ip) ? entityName(ip) + ' · ' + entitySub(entityOf(ip)) : '未绑定' }}</span>
                <span class="rsv-convrdns">RDNS：{{ ip.rdns || '—' }}</span>
              </span>
            </span>
          </button>
        </div>
        <div class="rsv-hint">转换接口只接受 reserved 状态：地址、区域、绑定关系与 RDNS 均保持不变；转换成功后可在详情添加标签。已有 Reserved IP 不会出现在此列表；只读账号的地址不可转换。</div>
      </template>
    </div>

    <aside class="rsv-resside">
      <div class="rsv-sidetitle"><Icon name="info" size="xs" />转换后</div>
      <div class="rsv-preview"><div class="rsv-preview-addr" :class="{ small: !convertSelected }">{{ convertSelected ? convertSelected.address : '选择左侧地址' }}</div><small>公网 IPv4 · 地址保持不变</small></div>
      <div class="rsv-facts">
        <div class="rsv-fact"><span>归属账号</span><b>{{ convertSelected ? (convertSelected.accountName || accountNameOf(convertSelected.accountId)) : '—' }}</b></div>
        <div class="rsv-fact"><span>区域</span><b>{{ convertSelected ? fmtRegion(convertSelected.region) : '—' }}</b></div>
        <div class="rsv-fact"><span>当前绑定</span><b>{{ convertSelected ? convertBindingText : '—' }}</b></div>
        <div class="rsv-fact"><span>当前 RDNS</span><b class="mono">{{ convertSelected && convertSelected.rdns ? convertSelected.rdns : '—' }}</b></div>
      </div>
      <div class="rsv-price">
        <div class="rsv-pricemain"><b>{{ convMonthly != null ? '≈ $' + convMonthly.toFixed(2) : '—' }}</b><span>/ 个 / 月（估算）</span></div>
        <small v-if="convMonthly != null">按 {{ fmtRate(convHourly) }}/小时 × 730h 估算；转换后立即开始计费。</small>
        <small v-else>定价暂不可用，最终以 Linode 账单为准。</small>
      </div>
      <div class="rsv-alertline"><Icon name="alert" size="xs" /><span>转换后<b>立即开始按小时计费</b>；地址仍附加在原资源上，不会重启资源；绑定关系不变。</span></div>
      <div class="rsv-alertline blue"><Icon name="info" size="xs" /><span>转换没有标签字段；成功后可在详情中为地址添加标签。只支持公网 IPv4；私有 IP 不会出现在可选列表。</span></div>
      <div class="rsv-alertline green"><Icon name="check" size="xs" /><span>转换成功后地址会进入 Reserved IP 列表，可继续分配 / 改绑到同区域 Linode。</span></div>
    </aside>
  </div>

  <template #footer-left>
    <span v-if="reserve.tab === 'new'" class="rsv-ftnote">保留成功后立即开始计费；未绑定时仍会保留在你的账号中。<b>Reserved IP 只能保留公网 IPv4。</b></span>
    <span v-else class="rsv-ftnote">转换后地址、区域与绑定关系保持不变，并立即开始计费。<b>只支持公网 IPv4。</b></span>
  </template>
  <template #footer>
    <button type="button" class="btn" :disabled="reserve.submitting" @click="closeReserve">取消</button>
    <button v-if="reserve.tab === 'new'" type="button" class="btn p" :disabled="reserve.submitting || !optionRegions.length || !reserveAccounts.some(a => a.canWrite)" @click="submitReserve"><span v-if="reserve.submitting" class="spin-ring"></span><Icon v-else name="globe" size="s" />{{ reserve.submitting ? '保留中…' : '保留 IPv4 地址' }}</button>
    <button v-else type="button" class="btn p" :disabled="reserve.submitting || reserve.conv.loading || !convertSelected" @click="submitConvert"><span v-if="reserve.submitting" class="spin-ring"></span><Icon v-else name="link" size="s" />{{ reserve.submitting ? '转换中…' : '转换为 Reserved IP' }}</button>
  </template>
</Modal>

<!-- ===== assign / rebind modal ===== -->
<Modal :show="assign.show" :title="assignModeTitle" :sub="assignSubtitle" icon="link" :width="940" @close="closeAssign">
  <div v-if="assign.ip" class="rsv-assignstrip">
    <span class="rsv-stripico"><Icon name="globe" size="s" /></span>
    <span class="rsv-assignstrip-copy">
      <b class="mono">{{ assign.ip.address }}<span v-for="t in assign.ip.tags || []" :key="t" class="chip b rsv-minitag">{{ t }}</span></b>
      <small>Reserved IPv4 · {{ fmtRegion(assign.ip.region) }} · {{ assign.ip.accountName || accountNameOf(assign.ip.accountId) }}</small>
    </span>
    <Pill :tone="assign.mode === 'rebind' ? 'ok' : 'off'">{{ assign.mode === 'rebind' ? '当前绑定 · ' + assign.oldLabel : '当前未绑定' }}</Pill>
  </div>
  <div v-if="assign.mode === 'rebind'" class="alert o" role="alert"><Icon name="alert" size="s" /><span>当前绑定 <b>{{ assign.oldLabel }}</b>；提交后它将立即失去该地址。</span></div>
  <div v-if="assign.error" class="alert r" role="alert"><Icon name="alert" size="s" /><span>{{ assign.error }}</span></div>

  <div class="rsv-assigncols">
    <div class="rsv-assignleft">
      <div class="rsv-chooseline">
        <label class="rsv-searchbox"><Icon name="search" size="s" /><input v-model="assign.search" type="search" placeholder="搜索 Linode 名称或 ID" aria-label="搜索 Linode 名称或 ID" :disabled="assign.submitting" autocomplete="off" /></label>
        <span class="rsv-resultcount">{{ assign.ip ? assign.ip.region : '' }} · {{ assignInstState === 'ready' ? assignTargets.length : '…' }} 台可分配</span>
      </div>

      <template v-if="assignInstState === 'loading'">
        <div v-for="i in 3" :key="i" class="rsv-lcard-skel"><div class="skel" style="width:100%;height:54px;border-radius:12px"></div></div>
      </template>
      <div v-else-if="assignInstState === 'error'" class="rsv-assignempty">
        <div class="ei r"><Icon name="alert" size="l" /></div>
        <b>云主机列表加载失败</b>
        <span>{{ assignInstError || '无法加载当前账号的 Linode 列表，请重试。' }}</span>
        <button type="button" class="btn sm" :disabled="store.res.instances.loading" @click="retryAssignInstances"><span v-if="store.res.instances.loading" class="spin-ring"></span><Icon v-else name="refresh" size="xs" />重试</button>
      </div>
      <div v-else-if="!assignTargets.length" class="rsv-assignempty">
        <div class="ei"><Icon name="server" size="l" /></div>
        <b>{{ assign.ip ? fmtRegion(assign.ip.region) : '' }} 暂无可分配的 Linode</b>
        <span>目标 Linode 必须与地址同区域（{{ assign.ip ? assign.ip.region : '' }}）；当前绑定的 Linode 不会出现在列表中。可先在云主机中创建一台同区域 Linode。</span>
        <button type="button" class="btn sm" @click="goInstances"><Icon name="external" size="xs" />前往云主机</button>
      </div>
      <div v-else-if="!assignFiltered.length" class="rsv-assignempty">
        <div class="ei"><Icon name="search" size="l" /></div>
        <b>没有匹配的 Linode</b>
        <span>没有名称或 ID 匹配「{{ assign.search }}」的同区域 Linode。</span>
        <button type="button" class="btn sm" @click="assign.search = ''"><Icon name="x" size="xs" />清除搜索</button>
      </div>
      <div v-else class="rsv-linodelist" role="radiogroup" aria-label="选择目标 Linode">
        <button v-for="i in assignFiltered" :key="i.id" type="button" class="rsv-lcard" :class="{ on: String(assign.selectedId) === String(i.id) }" role="radio" :aria-checked="String(assign.selectedId) === String(i.id) ? 'true' : 'false'" :disabled="assign.submitting" @click="pickAssignTarget(i)">
          <span class="rsv-radio" :class="{ on: String(assign.selectedId) === String(i.id) }"><Icon v-if="String(assign.selectedId) === String(i.id)" name="check" size="xs" /></span>
          <span class="rsv-eico"><Icon name="server" size="s" /></span>
          <span class="rsv-lcopy"><b>{{ i.label }}</b><small>Linode #{{ i.id }} · {{ instSpec(i) }} · {{ instStatus(i)[1] }}</small></span>
          <span class="rsv-lright"><small>当前公网 IPv4</small><span class="mono" :class="{ none: !instPublicList(i).length }">{{ instPublicText(i) }}</span></span>
        </button>
      </div>

      <div class="rsv-alertline blue"><Icon name="info" size="xs" /><span><b>NodeBalancer / NAT Gateway 不可在此分配。</b>NodeBalancer 只在创建时选择 Reserved IP；NAT Gateway 在其自身地址流程中附加。本分配操作只接受 Linode。</span></div>
      <div class="rsv-hint">只显示当前账号、同一区域且可访问的 Linode；跨区域的 Linode 不会出现在列表中。</div>
    </div>

    <aside class="rsv-assignside">
      <div class="rsv-sidetitle"><Icon name="info" size="xs" />{{ assign.mode === 'rebind' ? '改绑后' : '分配后' }}</div>
      <div class="rsv-changebox">
        <div class="rsv-change"><span>地址</span><b class="mono">{{ assign.ip ? assign.ip.address : '' }}</b></div>
        <div class="rsv-change"><span>当前绑定</span><b :class="{ old: !!assign.oldLabel }">{{ assign.oldLabel || '未绑定' }}</b></div>
        <div class="rsv-changearrow"><Icon name="chev" size="xs" /></div>
        <div class="rsv-change"><span>新绑定</span><b>{{ selectedTarget ? selectedTarget.label : '请选择 Linode' }}</b></div>
        <div class="rsv-change"><span>Linode 公网 IPv4</span><b>{{ assign.mode === 'rebind' ? '旧 -1 · 新 +1' : (selectedTarget ? '增加 1 个' : '—') }}</b></div>
        <div class="rsv-change"><span>区域</span><b>{{ assign.ip ? assign.ip.region : '' }}（不变）</b></div>
        <div class="rsv-change"><span>保留状态</span><b>保持 Reserved</b></div>
      </div>
      <div class="rsv-alertline green"><Icon name="check" size="xs" /><span>{{ selectedTarget ? '同区域校验通过；地址仍保留在账号下，后续可再次改绑到其他 Linode。' : '仅可选择与地址同区域的 Linode；地址仍保留在账号下。' }}</span></div>
      <div class="rsv-alertline orange"><Icon name="info" size="xs" /><span>{{ assign.mode === 'rebind' ? '改绑后即可在详情中更新 RDNS；旧 Linode 会立即失去该地址。' : '分配后即可在详情中设置该地址的 RDNS。' }}</span></div>
      <div v-if="assign.mode === 'rebind'" class="rsv-hint">旧 Linode 必须至少保留 1 个公网 IPv4；若它因此失去最后一个公网地址，API 会拒绝并说明原因。可先在旧 Linode 上保留另一个公网 IPv4 再改绑。</div>
      <div v-else class="rsv-hint">目标 Linode 当前可以没有公网 IPv4，分配后会获得第一个；操作完成后所有涉及的 Linode 均需保有至少 1 个公网 IPv4。</div>
      <div v-if="selectedTarget" class="rsv-hint">提交前可先查看 {{ selectedTarget.label }} 的现有公网 IP，避免 DNS 记录指向错误的主机。</div>
    </aside>
  </div>

  <template #footer-left>
    <span class="rsv-ftnote">{{ assign.mode === 'rebind' ? '改绑立即生效，不会重启 Linode。' : '分配立即生效，不会重启 Linode。' }} 目标 Linode 必须位于 {{ assign.ip ? assign.ip.region : '' }}；操作完成后所有涉及的 Linode 均需保有至少 1 个公网 IPv4。</span>
  </template>
  <template #footer>
    <button type="button" class="btn" :disabled="assign.submitting" @click="closeAssign">取消</button>
    <button type="button" class="btn p" :disabled="assign.submitting || assignInstState !== 'ready' || !selectedTarget" @click="submitAssign"><span v-if="assign.submitting" class="spin-ring"></span><Icon v-else name="link" size="s" />{{ assignCtaLabel }}</button>
  </template>
</Modal>

<!-- ===== release confirmation ===== -->
<DangerDialog :show="release.show" :title="releaseDialogTitle" :subject="releaseSubject" :items="releaseItems" :confirm-name="release.target ? release.target.address : ''" :busy="release.busy" :note="releaseNote" ok-text="释放 Reserved IP" @close="closeRelease" @confirm="confirmRelease" />`,

  setup(props) {
    // ============================================================ list
    const statusFilter = ref('all');
    const regionFilter = ref('all');
    const list = useResourceList({
      name: 'reservedips',
      search: ip => [
        ip.address, ...asArray(ip.tags), ip.accountName, ip.region, regionName(ip.region),
        entityName(ip), kindOf(entityOf(ip)).label, ip.rdns, ip.gateway, ip.subnet_mask, ip.linode_id,
      ],
      filter: ip => {
        const e = entityOf(ip);
        const statusOk = statusFilter.value === 'all' || (statusFilter.value === 'bound' ? !!e : !e);
        const regionOk = regionFilter.value === 'all' || ip.region === regionFilter.value;
        return statusOk && regionOk;
      },
      active: () => props.active,
    });
    const modes = [{ value: 'account', label: '按账号' }, { value: 'region', label: '按地域' }];
    const items = computed(() => store.res.reservedips.items);
    const listLoading = computed(() => store.res.reservedips.loading);
    const kpiReady = computed(() => store.res.reservedips.loaded);
    const listMounted = ref(false);
    const listLoadFailed = computed(() => listMounted.value && !kpiReady.value && !listLoading.value && !!store.accounts.length);
    const kpiPendingText = computed(() => (listLoadFailed.value ? '加载失败' : '正在读取…'));

    // ============================================================ options + permissions
    const options = reactive({ loading: false, loaded: false, error: '', accounts: [], regions: [], pricing: null, pricingError: '' });
    async function loadOptions(force = false) {
      if (options.loading) return;
      if (options.loaded && !force) return;
      options.loading = true;
      options.error = '';
      try {
        const r = await api('/reserved-ips/options');
        options.accounts = asArray(r.accounts);
        options.regions = asArray(r.regions);
        options.pricing = r.pricing || null;
        options.pricingError = r.pricingError || '';
        options.loaded = true;
      } catch (e) {
        options.error = errText(e, 'Reserved IP 选项加载失败');
      } finally {
        options.loading = false;
      }
    }
    onMounted(() => {
      listMounted.value = true;
      if (!store.res.reservedips.loaded && !store.res.reservedips.loading) loadResource('reservedips', { quiet: true });
      if (!options.loaded && !options.loading) loadOptions();
    });

    function scopeLinodesRW(accountId) {
      const scopes = store.accounts.find(a => a.id === accountId)?.scopes;
      return !scopes || scopes.linodes === 'read_write';
    }
    const optionAccounts = computed(() => {
      if (options.loaded && options.accounts.length) {
        return options.accounts.map(a => {
          const s = store.accounts.find(x => x.id === a.id);
          return { ...a, name: a.name || s?.name || a.id, email: s?.email || '', canWrite: !!a.canWrite, canAssign: !!a.canAssign };
        });
      }
      return store.accounts.map(a => ({
        id: a.id, name: a.name, email: a.email || '',
        canWrite: canWrite(a.id, 'reservedips'),
        canAssign: canWrite(a.id, 'reservedips') && scopeLinodesRW(a.id),
      }));
    });
    const canWriteAny = computed(() => optionAccounts.value.some(a => a.canWrite));
    const listWriteTitle = computed(() => (canWriteAny.value ? '' : LIST_WRITE_DENY));
    const accountEmail = id => store.accounts.find(a => a.id === id)?.email || '';
    const accountNameOf = id => store.accounts.find(a => a.id === id)?.name || id || '';
    const fmtRegion = r => {
      if (!r) return '';
      const c = regionCity(r);
      return c && c !== r ? c + '（' + r + '）' : r;
    };
    function canWriteIp(ip) { return !!ip && canWrite(ip.accountId, 'reservedips'); }
    function canAssignAccount(accountId) {
      const hit = options.accounts.find(a => a.id === accountId);
      if (hit) return !!hit.canAssign;
      return canWrite(accountId, 'reservedips') && scopeLinodesRW(accountId);
    }
    const canAssignIp = ip => !!ip && canAssignAccount(ip.accountId);
    function assignDenyFor(ip) {
      if (!ip) return WRITE_DENY;
      if (!canWriteIp(ip)) return WRITE_DENY;
      if (!canAssignAccount(ip.accountId)) return ASSIGN_DENY;
      return '';
    }

    // ============================================================ binding helpers
    function findInstance(accountId, id) {
      return (store.res.instances.items || []).find(i => i.accountId === accountId && String(i.id) === String(id));
    }
    function entityOf(ip) {
      if (!ip) return null;
      const e = ip.assigned_entity;
      if (e && e.type) return e;
      if (ip.linode_id != null) {
        const inst = findInstance(ip.accountId, ip.linode_id);
        return { type: 'linode', id: ip.linode_id, label: inst?.label || ('Linode #' + ip.linode_id) };
      }
      return null;
    }
    const kindOf = e => ENTITY_KIND[e?.type] || { icon: 'link', label: e?.type || '资源' };
    function entityName(ip, e = entityOf(ip)) {
      if (!e) return '';
      if (e.label) return e.label;
      if (e.type === 'linode') return findInstance(ip.accountId, e.id)?.label || ('Linode #' + e.id);
      return kindOf(e).label + ' #' + e.id;
    }
    function entitySub(e, opts = {}) {
      if (!e) return '';
      const parts = [kindOf(e).label, '#' + e.id];
      if (opts.region && opts.ip?.region) parts.push(opts.ip.region);
      return parts.join(' · ');
    }
    function entityTone(ip) {
      const e = entityOf(ip);
      if (!e) return 'off';
      return e.type === 'linode' ? 'ok' : e.type === 'nodebalancer' ? 'info' : 'warn';
    }

    // ============================================================ pricing
    function priceOf(region) {
      const p = options.pricing;
      if (!p) return { hourly: null, monthly: null };
      const rp = asArray(p.regionPrices).find(x => x.id === region);
      let hourly = null, monthly = null;
      if (rp) {
        if (rp.hourly != null && Number.isFinite(Number(rp.hourly))) hourly = Number(rp.hourly);
        if (rp.monthly != null && Number.isFinite(Number(rp.monthly))) monthly = Number(rp.monthly);
      }
      if (hourly == null && p.hourly != null && Number.isFinite(Number(p.hourly))) hourly = Number(p.hourly);
      if (monthly == null && p.monthly != null && Number.isFinite(Number(p.monthly))) monthly = Number(p.monthly);
      if (monthly == null && hourly != null) monthly = hourly * HOURS_PER_MONTH;
      if (hourly == null && monthly != null) hourly = monthly / HOURS_PER_MONTH;
      return { hourly, monthly };
    }
    const totalMonthly = computed(() => {
      if (!options.pricing) return null;
      let sum = 0;
      for (const ip of items.value) {
        const m = priceOf(ip.region).monthly;
        if (m == null) return null;
        sum += m;
      }
      return sum;
    });
    const baseHourly = computed(() => (options.pricing?.hourly != null ? Number(options.pricing.hourly) : null));

    // ============================================================ list stats
    const stats = computed(() => {
      const out = { count: 0, accounts: 0, regions: 0, bound: 0, unbound: 0, unboundRo: 0, linode: 0, nodebalancer: 0, natgateway: 0 };
      const accSet = new Set();
      const regSet = new Set();
      for (const ip of items.value) {
        out.count++;
        if (ip.accountId != null) accSet.add(ip.accountId);
        if (ip.region) regSet.add(ip.region);
        const e = entityOf(ip);
        if (e) {
          out.bound++;
          if (out[e.type] != null) out[e.type]++;
        } else {
          out.unbound++;
          if (!canWriteIp(ip)) out.unboundRo++;
        }
      }
      out.accounts = accSet.size;
      out.regions = regSet.size;
      return out;
    });
    const accountParts = computed(() => {
      const m = new Map();
      for (const ip of items.value) m.set(ip.accountId, (m.get(ip.accountId) || 0) + 1);
      return [...m].map(([id, v]) => ({ label: accountNameOf(id), value: v, color: accountColor(id) }));
    });
    const boundParts = computed(() => {
      const s = stats.value;
      const out = [];
      if (s.linode) out.push({ label: 'Linode', value: s.linode, color: '#263d32' });
      if (s.nodebalancer) out.push({ label: 'NodeBalancer', value: s.nodebalancer, color: '#6c95af' });
      if (s.natgateway) out.push({ label: 'NAT Gateway', value: s.natgateway, color: '#d9884f' });
      return out;
    });
    const unboundParts = computed(() => {
      const s = stats.value;
      if (!s.unbound) return [];
      return [
        { label: '可写账号', value: s.unbound - s.unboundRo, color: '#d9884f' },
        { label: '只读账号', value: s.unboundRo, color: '#cbd9d0' },
      ];
    });
    const feeParts = computed(() => {
      if (totalMonthly.value == null) return [];
      const m = new Map();
      for (const ip of items.value) {
        const v = priceOf(ip.region).monthly;
        if (v != null) m.set(ip.accountId, (m.get(ip.accountId) || 0) + v);
      }
      return [...m].map(([id, v]) => ({ label: accountNameOf(id), value: v, text: '$' + v.toFixed(2), color: accountColor(id) }));
    });
    const boundSmall = computed(() => {
      const s = stats.value;
      if (!s.bound) return '没有已绑定的地址';
      const parts = [];
      if (s.linode) parts.push(s.linode + ' 个 Linode');
      if (s.nodebalancer) parts.push(s.nodebalancer + ' 个 NodeBalancer');
      if (s.natgateway) parts.push(s.natgateway + ' 个 NAT Gateway');
      return parts.join(' · ');
    });
    const unboundSmall = computed(() => {
      const s = stats.value;
      if (!s.count) return '暂无待分配地址';
      if (!s.unbound) return '所有地址都已绑定';
      return '未绑定也计费' + (s.unboundRo ? ' · 其中 ' + s.unboundRo + ' 个来自只读账号' : '');
    });
    const rates = computed(() => [...new Set(items.value.map(ip => priceOf(ip.region).hourly).filter(v => v != null))]);
    const feeSmall = computed(() => {
      if (listLoadFailed.value) return '加载失败';
      if (!kpiReady.value) return '正在读取…';
      if (!items.value.length) return '估算 · 暂无地址';
      if (totalMonthly.value == null) return options.loaded ? '估算 · 定价暂不可用' : '估算 · 正在读取定价';
      if (rates.value.length === 1) return '估算 · ' + items.value.length + ' × ' + fmtRate(rates.value[0]) + '/小时 × 730h';
      return '估算 · 按区域单价 × 730h';
    });
    const footerNote = computed(() => {
      const n = items.value.length;
      const accs = stats.value.accounts;
      const en = window.LumI18n?.isEnglish;
      let rateText;
      if (rates.value.length === 1) rateText = fmtRate(rates.value[0]) + (en ? '/hour' : '/小时');
      else if (baseHourly.value != null) rateText = fmtRate(baseHourly.value) + (en ? '/hour and up' : '/小时起');
      else rateText = en ? 'regional rate' : '区域单价';
      if (totalMonthly.value == null) return '共 ' + n + ' 个地址 · 由 ' + accs + ' 个账号聚合 · 当前定价暂不可用，最终以 Linode 账单为准';
      return '共 ' + n + ' 个地址 · 由 ' + accs + ' 个账号聚合 · 月费为按 ' + rateText + ' × 730h 的估算，最终以 Linode 账单为准';
    });

    // ============================================================ status / region filters
    const statusFilters = computed(() => [
      { value: 'all', label: '全部', count: stats.value.count },
      { value: 'bound', label: '已绑定', count: stats.value.bound },
      { value: 'unbound', label: '待分配', count: stats.value.unbound },
    ]);
    const regionChoices = computed(() => [...new Set(items.value.map(ip => ip.region).filter(Boolean))]
      .sort((a, b) => regionName(a).localeCompare(regionName(b), 'zh-CN')));
    watch(regionChoices, list => {
      if (regionFilter.value !== 'all' && !list.includes(regionFilter.value)) regionFilter.value = 'all';
    });
    const narrowed = computed(() => statusFilter.value !== 'all' || regionFilter.value !== 'all' || !!list.keyword.value.trim());
    const viewGroups = computed(() => {
      const gs = list.groups.value;
      return narrowed.value ? gs.filter(g => g.items.length || g.error) : gs;
    });
    const viewList = { ...list, groups: viewGroups };
    const accountErrors = computed(() => store.res.reservedips.accounts.filter(a => a.error));
    const showEmptyAll = computed(() => kpiReady.value && !listLoading.value && !items.value.length && !narrowed.value && !accountErrors.value.length);
    const showNoMatch = computed(() => kpiReady.value && !listLoading.value && items.value.length > 0 && list.filtered.value.length === 0);
    const narrowHint = computed(() => (narrowed.value ? '该账号下没有符合当前筛选的 Reserved IP' : '该账号下还没有 Reserved IP'));
    function clearFilters() {
      statusFilter.value = 'all';
      regionFilter.value = 'all';
      store.search.reservedips = '';
    }
    function gCanWrite(accountId) { return canWrite(accountId, 'reservedips'); }
    function groupBound(list) { return list.reduce((n, ip) => n + (entityOf(ip) ? 1 : 0), 0); }
    function groupAccounts(list) { return new Set(list.map(ip => ip.accountId)).size; }
    function groupFeeText(list) {
      if (!list.length) return '—';
      let sum = 0;
      for (const ip of list) {
        const m = priceOf(ip.region).monthly;
        if (m == null) return '—';
        sum += m;
      }
      return '$' + sum.toFixed(2) + '/月';
    }

    function openIpDetail(ip) {
      if (!ip) return;
      openDetail('reservedips', {
        accountId: ip.accountId,
        id: ip.id != null ? ip.id : ip.address,
        label: ip.label || ip.address,
      });
    }

    // ============================================================ store helpers
    function normalizeIp(accountId, address, raw, fallback = null) {
      const base = fallback || findItem('reservedips', accountId, address) || {};
      const merged = { ...base, ...(raw || {}) };
      merged.address = merged.address || address;
      merged.accountId = merged.accountId || accountId;
      merged.id = merged.address;
      merged.label = merged.address;
      merged.tags = Array.isArray(merged.tags) ? merged.tags.slice() : asArray(base.tags).slice();
      if (raw && raw.assigned_entity === undefined) merged.assigned_entity = base.assigned_entity ?? null;
      return merged;
    }
    function upsertIp(accountId, address, raw, fallback = null) {
      const next = normalizeIp(accountId, address, raw, fallback);
      if (findItem('reservedips', accountId, address)) patchItem('reservedips', accountId, address, next);
      else store.res.reservedips.items.unshift(next);
      return findItem('reservedips', accountId, address) || next;
    }
    function isCurrentDetail(accountId, address) {
      const s = store.details.reservedips;
      return !!s && s.accountId === accountId && String(s.id) === String(address);
    }

    // ============================================================ reserve / convert modal
    const tagsMax = FW_TAGS_MAX;
    const reserve = reactive({
      show: false, tab: 'new', submitting: false, error: '', tried: false,
      accountId: '', region: '', tags: [], tagInput: '', tagError: '',
      conv: { loading: false, loaded: false, error: '', accounts: [], items: [], accountId: '', selected: '' },
    });
    const reserveAccounts = computed(() => optionAccounts.value);
    const writableReserveAccounts = computed(() => reserveAccounts.value.filter(a => a.canWrite));
    const readonlyAccounts = computed(() => reserveAccounts.value.filter(a => !a.canWrite));
    watch(reserveAccounts, list => {
      if (reserve.show && !list.some(a => a.id === reserve.accountId && a.canWrite)) {
        reserve.accountId = list.find(a => a.canWrite)?.id || '';
      }
    }, { immediate: true });
    watch(writableReserveAccounts, list => {
      if (!reserve.accountId && list.length) reserve.accountId = list[0].id;
    });
    const optionRegions = computed(() => options.regions);
    watch(optionRegions, list => {
      if (reserve.show && reserve.tab === 'new' && (!reserve.region || !list.some(r => r.id === reserve.region))) {
        reserve.region = list[0]?.id || '';
      }
    });
    const reserveAccountName = computed(() => reserveAccounts.value.find(a => a.id === reserve.accountId)?.name || '');
    const reserveRegionLabel = computed(() => (reserve.region ? fmtRegion(reserve.region) : ''));
    const reservePrice = computed(() => priceOf(reserve.region || ''));
    const reserveHourly = computed(() => reservePrice.value.hourly);
    const reserveMonthly = computed(() => reservePrice.value.monthly);
    const reserveDialogTitle = computed(() => (reserve.tab === 'new' ? '保留一个公网 IPv4' : '转换现有公网 IPv4'));
    const reserveDialogSub = computed(() => (reserve.tab === 'new'
      ? '地址会立即保留在你的账号下；保留后即可分配给同区域的 Linode，未绑定时也会按小时计费。'
      : '把已分配的临时公网 IPv4 转为 Reserved IP；地址、区域与绑定关系保持不变。'));
    const tagSuggestions = computed(() => {
      const m = new Map();
      for (const ip of items.value) for (const t of asArray(ip.tags)) m.set(t, (m.get(t) || 0) + 1);
      return [...m].filter(([t]) => !reserve.tags.includes(t))
        .sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]), 'zh-CN'))
        .slice(0, 8).map(([t]) => t);
    });

    function resetReserve(tab) {
      reserve.tab = tab;
      reserve.submitting = false; reserve.error = ''; reserve.tried = false;
      reserve.accountId = writableReserveAccounts.value[0]?.id || '';
      reserve.region = optionRegions.value[0]?.id || '';
      reserve.tags = []; reserve.tagInput = ''; reserve.tagError = '';
      reserve.conv.loading = false; reserve.conv.loaded = false; reserve.conv.error = '';
      reserve.conv.accounts = []; reserve.conv.items = []; reserve.conv.accountId = ''; reserve.conv.selected = '';
    }
    function openReserve(tab) {
      if (!canWriteAny.value) {
        toast.push({ type: 'warn', title: '无法发起操作', desc: LIST_WRITE_DENY });
        return;
      }
      resetReserve(tab === 'convert' ? 'convert' : 'new');
      reserve.show = true;
      if (!options.loaded && !options.loading) loadOptions();
      if (reserve.tab === 'convert') ensureConvertible();
    }
    function closeReserve() {
      if (reserve.submitting) return;
      reserve.show = false;
      reserve.error = '';
      reserve.tagError = '';
    }
    function switchReserveTab(tab) {
      if (reserve.submitting || reserve.tab === tab) return;
      reserve.tab = tab;
      reserve.error = '';
      if (tab === 'convert') ensureConvertible();
      else if (!reserve.region) reserve.region = optionRegions.value[0]?.id || '';
    }
    function pickReserveAccount(a) {
      if (reserve.submitting || !a || !a.canWrite) return;
      reserve.accountId = a.id;
      reserve.error = '';
    }
    function pickReserveRegion(id) {
      if (reserve.submitting) return;
      reserve.region = id;
      reserve.error = '';
    }
    function commitReserveTag() {
      if (reserve.submitting) return true;
      const parts = reserve.tagInput.split(/[,，]/).map(s => s.trim()).filter(Boolean);
      if (!parts.length) { reserve.tagInput = ''; reserve.tagError = ''; return true; }
      const n = normalizeTags([...reserve.tags, ...parts]);
      if (n.errors.length) { reserve.tagError = n.errors[0]; return false; }
      reserve.tags = n.tags;
      reserve.tagInput = '';
      reserve.tagError = '';
      return true;
    }
    function removeReserveTag(i) {
      if (reserve.submitting) return;
      reserve.tags.splice(i, 1);
      reserve.tagError = '';
    }
    function addReserveTag(t) {
      if (reserve.submitting || reserve.tags.includes(t)) return;
      const n = normalizeTags([...reserve.tags, t]);
      if (n.errors.length) { reserve.tagError = n.errors[0]; return; }
      reserve.tags = n.tags;
      reserve.tagError = '';
    }
    async function submitReserve() {
      if (reserve.submitting) return;
      reserve.tried = true;
      reserve.error = '';
      if (!commitReserveTag()) return;
      const account = reserveAccounts.value.find(a => a.id === reserve.accountId);
      if (!account || !account.canWrite) {
        reserve.error = '请选择具备 ips:read_write 权限的归属账号。';
        return;
      }
      if (!reserve.region || !optionRegions.value.some(r => r.id === reserve.region)) {
        reserve.error = '请选择保留区域。';
        return;
      }
      reserve.submitting = true;
      const payload = { accountId: reserve.accountId, region: reserve.region, tags: reserve.tags.slice() };
      let result;
      try {
        result = await api('/reserved-ips', { method: 'POST', body: payload });
      } catch (e) {
        reserve.error = errText(e, '保留 Reserved IP 失败') + (e && e.status ? '' : ' 若请求可能已超时，请先关闭并刷新列表确认是否已生成新地址，避免重复保留。');
        reserve.submitting = false;
        return;
      }
      reserve.submitting = false;
      const created = result?.reservedIp || null;
      const accountId = created?.accountId || payload.accountId;
      const address = created?.address || '';
      reserve.show = false;
      toast.push({ type: 'success', title: 'Reserved IP 已保留', desc: (address || '新地址') + ' · ' + fmtRegion(payload.region) + ' · 未绑定' });
      await loadResource('reservedips', { force: true, quiet: true });
      let live = address ? findItem('reservedips', accountId, address) : null;
      if (!live && address && created) live = upsertIp(accountId, address, created);
      if (live) openDetail('reservedips', live);
    }

    // ----- convert existing public IPv4 -----
    async function ensureConvertible(force = false) {
      if (reserve.conv.loading) return;
      if (reserve.conv.loaded && !force) return;
      reserve.conv.loading = true;
      reserve.conv.error = '';
      try {
        const r = await api('/reserved-ips/convertible');
        reserve.conv.accounts = asArray(r.accounts);
        reserve.conv.items = asArray(r.items);
        reserve.conv.loaded = true;
        if (reserve.conv.selected && !reserve.conv.items.some(i => i.address === reserve.conv.selected)) reserve.conv.selected = '';
      } catch (e) {
        reserve.conv.loaded = false;
        reserve.conv.error = errText(e, '可转换 IP 加载失败');
      } finally {
        reserve.conv.loading = false;
      }
    }
    const convAllAccounts = computed(() => {
      const m = new Map();
      for (const a of reserve.conv.accounts) {
        const s = store.accounts.find(x => x.id === a.id);
        m.set(a.id, { id: a.id, name: a.name || s?.name || a.id, error: a.error || '', canWrite: canWrite(a.id, 'reservedips') });
      }
      for (const it of reserve.conv.items) {
        if (m.has(it.accountId)) continue;
        m.set(it.accountId, { id: it.accountId, name: it.accountName || accountNameOf(it.accountId), error: '', canWrite: canWrite(it.accountId, 'reservedips') });
      }
      return [...m.values()];
    });
    const convAccountErrors = computed(() => convAllAccounts.value.filter(a => a.error));
    const convWritableItems = computed(() => reserve.conv.items.filter(it => canWrite(it.accountId, 'reservedips')));
    const convAccountsShown = computed(() => convAllAccounts.value.filter(a => a.canWrite || a.error));
    const convReadonlyCount = computed(() => reserve.conv.items.length - convWritableItems.value.length);
    const convVisible = computed(() => convWritableItems.value.filter(it => !reserve.conv.accountId || it.accountId === reserve.conv.accountId));
    watch(convVisible, list => {
      if (reserve.conv.selected && !list.some(i => i.address === reserve.conv.selected)) reserve.conv.selected = '';
    });
    watch(convAccountsShown, list => {
      if (reserve.conv.accountId && !list.some(a => a.id === reserve.conv.accountId)) reserve.conv.accountId = '';
    });
    const convertSelected = computed(() => convVisible.value.find(i => i.address === reserve.conv.selected) || null);
    const convertBindingText = computed(() => {
      const ip = convertSelected.value;
      if (!ip) return '';
      const e = entityOf(ip);
      return e ? entityName(ip) + ' · ' + entitySub(e) : '未绑定';
    });
    const convPrice = computed(() => priceOf(convertSelected.value?.region || ''));
    const convHourly = computed(() => convPrice.value.hourly);
    const convMonthly = computed(() => convPrice.value.monthly);
    function setConvAccount(id) {
      if (reserve.submitting) return;
      reserve.conv.accountId = id || '';
      reserve.error = '';
    }
    function pickConvert(ip) {
      if (reserve.submitting || !ip) return;
      reserve.conv.selected = ip.address;
      reserve.error = '';
    }
    async function submitConvert() {
      if (reserve.submitting) return;
      reserve.error = '';
      const ip = convertSelected.value;
      if (!ip) { reserve.error = '请选择要转换的公网 IPv4 地址。'; return; }
      if (!canWrite(ip.accountId, 'reservedips')) { reserve.error = WRITE_DENY; return; }
      reserve.submitting = true;
      let result;
      try {
        result = await api('/reserved-ips/convert', { method: 'POST', body: { accountId: ip.accountId, address: ip.address } });
      } catch (e) {
        reserve.error = errText(e, '转换 Reserved IP 失败');
        reserve.submitting = false;
        return;
      }
      reserve.submitting = false;
      const created = result?.reservedIp || null;
      const accountId = created?.accountId || ip.accountId;
      const address = created?.address || ip.address;
      reserve.show = false;
      toast.push({ type: 'success', title: '已转换为 Reserved IP', desc: address + ' · ' + fmtRegion(ip.region) + ' · 绑定关系保持不变' });
      await loadResource('reservedips', { force: true, quiet: true });
      let live = findItem('reservedips', accountId, address);
      if (!live && created) live = upsertIp(accountId, address, created);
      if (live) openDetail('reservedips', live);
    }

    // ============================================================ detail
    const sel = computed(() => store.details.reservedips);
    const d = computed(() => (sel.value ? findItem('reservedips', sel.value.accountId, sel.value.id) || null : null));
    const detailAccountError = computed(() => {
      const s = sel.value;
      if (!s) return '';
      return store.res.reservedips.accounts.find(a => a.id === s.accountId)?.error || '';
    });
    const canWriteD = computed(() => !!d.value && canWrite(d.value.accountId, 'reservedips'));
    const canAssignD = computed(() => !!d.value && canWriteD.value && canAssignAccount(d.value.accountId));
    const assignTitle = computed(() => {
      if (!d.value) return '';
      if (!canWriteD.value) return WRITE_DENY;
      if (!canAssignAccount(d.value.accountId)) return ASSIGN_DENY;
      return '';
    });
    const canRebindD = computed(() => {
      const e = entityOf(d.value);
      return !e || e.type === 'linode';
    });
    const bindPill = computed(() => {
      const e = entityOf(d.value);
      if (!e) return { tone: 'off', text: '待分配' };
      return { tone: e.type === 'linode' ? 'ok' : e.type === 'nodebalancer' ? 'info' : 'warn', text: '已绑定 · ' + kindOf(e).label };
    });
    const bindDesc = computed(() => {
      const ip = d.value;
      if (!ip) return '';
      const e = entityOf(ip);
      if (!e) return '该地址尚未绑定任何资源；可分配到同区域的 Linode，未绑定期间仍按小时计费。';
      if (e.type === 'linode') return '该地址现在是 ' + entityName(ip, e) + ' 的固定公网入口，可以在同区域内改绑到其他 Linode。';
      if (e.type === 'nodebalancer') return '该地址绑定在 NodeBalancer ' + entityName(ip, e) + ' 上；NodeBalancer 的 Reserved IP 只能在创建时选择，本页不支持改绑。';
      return '该地址绑定在 NAT Gateway ' + entityName(ip, e) + ' 上；请在 NAT Gateway 自身流程中管理地址。';
    });
    const bindNote = computed(() => {
      const ip = d.value;
      if (!ip) return '';
      const e = entityOf(ip);
      let text;
      if (!e) text = '该地址当前未绑定任何资源；分配到 Linode 后即可设置 RDNS，未绑定期间仍按小时计费。';
      else if (e.type === 'linode') text = '改绑会立即生效：' + entityName(ip, e) + ' 将失去 ' + ip.address + '，新 Linode 必须位于 ' + ip.region + '；请先对齐 DNS、防火墙白名单与健康检查。';
      else if (e.type === 'nodebalancer') text = 'NodeBalancer 需在创建时选择 Reserved IP；本页只支持 Linode 的分配与改绑，不支持改绑或编辑 RDNS。';
      else text = 'NAT Gateway 在其自身地址流程中附加 / 移除地址；本页只支持 Linode 的分配与改绑，释放前请先在该 NAT Gateway 中解除地址。';
      if (canWriteD.value && !canAssignD.value && (!e || e.type === 'linode')) text += ' 当前账号缺少 linodes:read_write 写权限，分配 / 改绑按钮已禁用。';
      if (!canWriteD.value) text += ' 当前账号仅有 Reserved IP 只读权限，写操作已禁用。';
      return text;
    });
    const releaseBtnTitle = computed(() => {
      if (!d.value) return '';
      if (!canWriteD.value) return WRITE_DENY;
      if (entityOf(d.value)?.type === 'natgateway') return '释放前需先在 NAT Gateway 自身流程中解除地址';
      return '释放 ' + d.value.address;
    });
    const releaseBlurb = computed(() => {
      const ip = d.value;
      if (!ip) return '';
      const e = entityOf(ip);
      if (!e) return '释放后立即停止计费并取消保留。当前地址未绑定资源，释放后会立即回到公共池、无法找回。';
      if (e.type === 'nodebalancer') return '释放后立即停止计费并取消保留。已绑定 NodeBalancer 时地址会转为临时 IP，仍保留在负载均衡上；之后删除该 NodeBalancer 时会被回收。';
      if (e.type === 'natgateway') return '释放后立即停止计费并取消保留。NAT Gateway 绑定地址需先在其自身流程中解除；若 API 拒绝，原因会原样显示。';
      return '释放后立即停止计费并取消保留。已绑定 Linode 时地址会转为临时 IP，仍保留在主机上；之后删除该主机时会被回收。';
    });

    const lifeStatusText = computed(() => {
      const e = entityOf(d.value);
      return e ? '当前：已绑定 · ' + kindOf(e).label : '当前：待分配';
    });
    const lifeSteps = computed(() => {
      const e = entityOf(d.value);
      let step2;
      if (!e) step2 = '尚未绑定；可分配到同区域 Linode，未绑定仍计费。';
      else if (e.type === 'linode') step2 = '绑定到同区域 Linode；旧主机立即失去该地址。';
      else if (e.type === 'nodebalancer') step2 = '绑定在 NodeBalancer 上（创建时选择）；本页不支持改绑。';
      else step2 = '绑定在 NAT Gateway 上；在其自身流程中附加 / 移除地址。';
      return [
        { title: '保留地址', desc: '从地域公网池保留 IPv4；未绑定也按小时计费。', state: 'done' },
        { title: '分配 / 改绑', desc: step2, state: 'current' },
        { title: '资源变化', desc: '删除 Linode 不会释放地址；会回到未绑定并继续保留。', state: '' },
        { title: '释放', desc: '停止计费并取消保留；已绑定时转为临时 IP，未绑定时立即回池。', state: '' },
      ];
    });
    const lifeNote = computed(() => {
      const e = entityOf(d.value);
      const common = 'NodeBalancer 需在创建时选择 Reserved IP；NAT Gateway 在其自身地址流程中附加地址；本页只支持 Linode 的分配与改绑。';
      if (!e) return common + '当前地址未绑定，可分配到同区域 Linode。';
      if (e.type === 'linode') return common + '当前地址绑定到 Linode，因此可改绑。';
      if (e.type === 'nodebalancer') return common + '当前地址绑定到 NodeBalancer，因此不可在本页改绑或编辑 RDNS。';
      return common + '当前地址绑定到 NAT Gateway；释放前需先在 NAT Gateway 自身流程中解除地址。';
    });

    function gotoEntity(ip) {
      const e = entityOf(ip);
      if (!e) return;
      if (e.type === 'linode') store.goto('instances', entityName(ip, e));
      else if (e.type === 'nodebalancer') store.goto('nodebalancers', entityName(ip, e));
    }
    function reloadDetail() {
      loadResource('reservedips', { force: true, quiet: true });
    }
    watch(() => store.detailReload, () => {
      if (store.details.reservedips) loadResource('reservedips', { force: true, quiet: true });
    });
    // ----- RDNS -----
    const rdnsDraft = ref('');
    const rdnsError = ref('');
    const rdnsSaved = ref(false);
    const rdnsSaving = ref(false);
    const baseline = reactive({ rdns: '', tags: [] });
    const rdnsDirty = computed(() => rdnsDraft.value.trim() !== (baseline.rdns || ''));
    const rdnsEditable = computed(() => !!d.value && canWriteD.value && entityOf(d.value)?.type === 'linode');
    const rdnsReadonlyLabel = computed(() => {
      if (!d.value) return '只读';
      if (!canWriteD.value) return '只读';
      if (!entityOf(d.value)) return '未绑定';
      return '不可编辑';
    });
    const rdnsLockReason = computed(() => {
      const ip = d.value;
      if (!ip) return '';
      if (!canWriteD.value) return '该账号没有 Reserved IP 写权限（需要 ips:read_write），RDNS 不可编辑。';
      const e = entityOf(ip);
      if (!e) return '当前地址未绑定 Linode，不能设置 RDNS；请先分配到同区域 Linode。';
      if (e.type === 'nodebalancer') return '当前绑定 NodeBalancer，RDNS 仅 Linode 绑定地址可编辑。';
      return '当前绑定 NAT Gateway，RDNS 仅 Linode 绑定地址可编辑。';
    });
    const rdnsHint = computed(() => (rdnsEditable.value
      ? '保存后立即更新反向解析；清空并保存会恢复 Linode 默认 RDNS（' + DEFAULT_RDNS + '）。未绑定、NodeBalancer 或 NAT Gateway 绑定地址不可编辑 RDNS。'
      : rdnsLockReason.value));
    function onRdnsInput() { rdnsError.value = ''; rdnsSaved.value = false; }
    async function saveRdns() {
      if (rdnsSaving.value || !rdnsEditable.value || !d.value) return;
      if (!rdnsDirty.value) return;
      const accountId = d.value.accountId;
      const address = d.value.address;
      const sent = rdnsDraft.value.trim();
      rdnsSaving.value = true;
      rdnsError.value = '';
      rdnsSaved.value = false;
      let result;
      try {
        result = await api('/reserved-ips/' + encodeURIComponent(accountId) + '/' + encodeURIComponent(address) + '/rdns', { method: 'PUT', body: { rdns: sent ? sent : null } });
      } catch (e) {
        rdnsError.value = errText(e, '保存 RDNS 失败');
        rdnsSaving.value = false;
        return;
      }
      const fresh = result?.reservedIp || {};
      const nextRdns = fresh.rdns !== undefined ? (fresh.rdns == null ? '' : String(fresh.rdns)) : sent;
      upsertIp(accountId, address, { ...fresh, rdns: nextRdns }, d.value);
      await loadResource('reservedips', { force: true, quiet: true });
      const current = d.value;
      if (current && current.accountId === accountId && current.address === address) {
        baseline.rdns = current.rdns || '';
        rdnsDraft.value = baseline.rdns;
        rdnsSaved.value = true;
      }
      rdnsSaving.value = false;
      toast.push({ type: 'success', title: 'RDNS 已保存', desc: address + ' · ' + (baseline.rdns || DEFAULT_RDNS) });
    }

    // ----- tags -----
    const tagsDraft = ref([]);
    const tagDraftInput = ref('');
    const tagDraftError = ref('');
    const tagsError = ref('');
    const tagsSaved = ref(false);
    const tagsSaving = ref(false);
    const tagsEditable = computed(() => !!d.value && canWriteD.value);
    const tagsDirty = computed(() => JSON.stringify(tagsDraft.value) !== JSON.stringify(baseline.tags));
    const tagsHint = computed(() => (tagsEditable.value
      ? '保存时整组替换当前标签；不会影响绑定对象、区域或 RDNS。按 Enter 或逗号添加，最多 ' + tagsMax + ' 个；仅支持字母、数字、_ . : -。'
      : '该账号没有 Reserved IP 写权限（需要 ips:read_write），标签不可编辑。仍可在列表与详情查看当前标签。'));
    function commitTagDraft() {
      if (tagsSaving.value) return true;
      const parts = tagDraftInput.value.split(/[,，]/).map(s => s.trim()).filter(Boolean);
      if (!parts.length) { tagDraftInput.value = ''; tagDraftError.value = ''; return true; }
      const n = normalizeTags([...tagsDraft.value, ...parts]);
      if (n.errors.length) { tagDraftError.value = n.errors[0]; return false; }
      tagsDraft.value = n.tags;
      tagDraftInput.value = '';
      tagDraftError.value = '';
      tagsSaved.value = false;
      return true;
    }
    function resetTagDraft() {
      const cur = Array.isArray(d.value?.tags) ? [...d.value.tags] : [];
      baseline.tags = cur;
      tagsDraft.value = [...cur];
      tagDraftInput.value = '';
      tagDraftError.value = '';
      tagsError.value = '';
      tagsSaved.value = false;
    }
    function removeTagDraft(i) {
      if (tagsSaving.value) return;
      tagsDraft.value.splice(i, 1);
      tagsSaved.value = false;
      tagsError.value = '';
    }
    async function saveTags() {
      if (tagsSaving.value || !tagsEditable.value || !d.value) return;
      if (tagDraftInput.value.trim() && !commitTagDraft()) return;
      if (!tagsDirty.value) return;
      const accountId = d.value.accountId;
      const address = d.value.address;
      const tags = tagsDraft.value.slice();
      tagsSaving.value = true;
      tagsError.value = '';
      tagDraftError.value = '';
      tagsSaved.value = false;
      let result;
      try {
        result = await api('/reserved-ips/' + encodeURIComponent(accountId) + '/' + encodeURIComponent(address) + '/tags', { method: 'PUT', body: { tags } });
      } catch (e) {
        tagsError.value = errText(e, '保存标签失败');
        tagsSaving.value = false;
        return;
      }
      const fresh = result?.reservedIp || {};
      const nextTags = Array.isArray(fresh.tags) ? fresh.tags.slice() : tags;
      upsertIp(accountId, address, { ...fresh, tags: nextTags }, d.value);
      await loadResource('reservedips', { force: true, quiet: true });
      const current = d.value;
      if (current && current.accountId === accountId && current.address === address) {
        baseline.tags = Array.isArray(current.tags) ? [...current.tags] : nextTags;
        tagsDraft.value = [...baseline.tags];
        tagsSaved.value = true;
      }
      tagsSaving.value = false;
      toast.push({ type: 'success', title: '标签已保存', desc: address + ' · 共 ' + tagsDraft.value.length + ' 个标签' });
    }

    // keep drafts in sync with the live item without discarding unsaved edits
    const draftKey = computed(() => (d.value ? d.value.accountId + ':' + d.value.address : ''));
    watch(draftKey, () => {
      const cur = d.value;
      baseline.rdns = cur?.rdns || '';
      rdnsDraft.value = baseline.rdns;
      rdnsError.value = ''; rdnsSaved.value = false; rdnsSaving.value = false;
      baseline.tags = Array.isArray(cur?.tags) ? [...cur.tags] : [];
      tagsDraft.value = [...baseline.tags];
      tagDraftInput.value = ''; tagDraftError.value = ''; tagsError.value = ''; tagsSaved.value = false; tagsSaving.value = false;
    }, { immediate: true });
    watch(() => (d.value?.rdns == null ? '' : String(d.value.rdns)), cur => {
      if (rdnsDraft.value === baseline.rdns) rdnsDraft.value = cur;
      baseline.rdns = cur;
    });
    watch(() => (Array.isArray(d.value?.tags) ? d.value.tags : []).join('\u0001'), () => {
      const cur = Array.isArray(d.value?.tags) ? [...d.value.tags] : [];
      if (JSON.stringify(tagsDraft.value) === JSON.stringify(baseline.tags)) tagsDraft.value = [...cur];
      baseline.tags = cur;
    });

    const priceHourlyText = computed(() => {
      const p = priceOf(d.value?.region || '');
      return p.hourly != null ? fmtRate(p.hourly) : '—';
    });
    const priceMonthlyText = computed(() => {
      const p = priceOf(d.value?.region || '');
      return p.monthly != null ? '≈ $' + p.monthly.toFixed(2) : '—';
    });

    // ============================================================ release
    const release = reactive({ show: false, busy: false, error: '', target: null });
    const releaseDialogTitle = computed(() => (release.target ? '释放 ' + release.target.address + '？' : '释放 Reserved IP'));
    const releaseSubject = computed(() => {
      const t = release.target;
      if (!t) return null;
      const e = entityOf(t);
      return {
        icon: 'globe',
        title: t.address,
        sub: e ? '当前绑定 · ' + entityName(t, e) + '（' + kindOf(e).label + ' #' + e.id + '）' : '当前未绑定 · 释放后立即回池',
        pill: { tone: entityTone(t), text: 'Reserved IP' },
      };
    });
    const releaseItems = computed(() => {
      const t = release.target;
      if (!t) return [];
      const e = entityOf(t);
      const label = e ? entityName(t, e) : '';
      const items = [];
      if (e?.type === 'natgateway') {
        items.push({ tone: 'r', icon: 'alert', html: '当前地址绑定在 NAT Gateway 上：请先在 NAT Gateway 自身地址流程中解除该地址，再释放保留；否则 API 会拒绝并返回原因。释放成功前地址仍保持 Reserved 并计费。' });
      }
      items.push({ tone: 'r', icon: 'alert', html: '<b>立即停止计费</b>，但地址不再由账号保留；释放后无法找回原来的保留地址。' });
      if (!e) {
        items.push({ tone: 'r', icon: 'alert', html: '当前地址<b>未绑定任何资源</b>：释放后会立即回到公共池、无法找回；重新保留会得到一个新地址。' });
        items.push({ tone: 'b', icon: 'info', html: '不会影响其他 Reserved IP、Linode / NodeBalancer 或 DNS 记录；<b>只释放当前这一个地址</b>。' });
        items.push({ tone: 'o', icon: 'link', html: '如果只是想换一个地址，请改用「保留新地址」；释放后当前地址无法恢复。' });
      } else if (e.type === 'linode') {
        items.push({ tone: 'r', icon: 'alert', html: '当前绑定 Linode <b>' + esc(label) + '</b>：地址不会从主机上移除，而是转为 <b>临时（ephemeral）IP</b>；之后删除该 Linode 时，地址会被回收，不再保留在账号中。' });
        items.push({ tone: 'b', icon: 'info', html: '不会删除 Linode，也不会影响其他 Reserved IP 或 DNS 记录；<b>只释放当前这一个地址</b>。' });
        items.push({ tone: 'o', icon: 'link', html: '如果只是想换一台主机，请改用「改绑到 Linode」——保留地址所有权，同时切换入口。' });
      } else if (e.type === 'nodebalancer') {
        items.push({ tone: 'r', icon: 'alert', html: '当前绑定 NodeBalancer <b>' + esc(label) + '</b>：地址不会从负载均衡上移除，而是转为 <b>临时（ephemeral）IP</b>；之后删除该 NodeBalancer 时，地址会被回收，不再保留在账号中。' });
        items.push({ tone: 'b', icon: 'info', html: '不会删除 NodeBalancer，也不会影响其他 Reserved IP 或 DNS 记录；<b>只释放当前这一个地址</b>。' });
        items.push({ tone: 'o', icon: 'link', html: 'NodeBalancer 的 Reserved IP 只能在创建时选择；若只想更换负载均衡，请在目标 NodeBalancer 创建时选择新的 Reserved IP。' });
      } else {
        items.push({ tone: 'b', icon: 'info', html: '不会删除 NAT Gateway，也不会影响其他 Reserved IP 或 DNS 记录；<b>只释放当前这一个地址</b>。' });
      }
      if (release.error) items.unshift({ tone: 'r', icon: 'alert', html: '<b>释放失败：</b>' + esc(release.error) });
      return items;
    });
    const releaseNote = computed(() => (release.error
      ? '释放失败：请查看上方原因，修正后重试；弹窗保持打开。'
      : '不可撤销。释放请求成功后，该地址会从 Reserved IP 列表消失。'));
    function openRelease() {
      if (!d.value) return;
      if (!canWriteD.value) {
        toast.push({ type: 'warn', title: '无法释放', desc: WRITE_DENY });
        return;
      }
      release.target = snapshotIp(d.value);
      release.error = '';
      release.busy = false;
      release.show = true;
    }
    function closeRelease() {
      if (release.busy) return;
      release.show = false;
      release.error = '';
      release.target = null;
    }
    async function confirmRelease() {
      if (release.busy) return;
      const t = release.target;
      if (!t) return;
      const accountId = t.accountId;
      const address = t.address;
      const e = entityOf(t);
      release.busy = true;
      release.error = '';
      try {
        await api('/reserved-ips/' + encodeURIComponent(accountId) + '/' + encodeURIComponent(address), { method: 'DELETE' });
      } catch (err) {
        if (err && err.status === 404) {
          release.busy = false;
          release.show = false;
          release.target = null;
          removeItem('reservedips', accountId, address);
          if (isCurrentDetail(accountId, address)) closeDetail('reservedips');
          toast.push({ type: 'info', title: '地址已不存在', desc: '该地址可能已在其他窗口释放；已为你刷新列表。' });
          await loadResource('reservedips', { force: true, quiet: true });
          return;
        }
        release.busy = false;
        release.error = errText(err, '释放 Reserved IP 失败');
        toast.push({ type: 'error', title: '释放失败', desc: release.error });
        return;
      }
      release.busy = false;
      release.show = false;
      release.target = null;
      removeItem('reservedips', accountId, address);
      if (isCurrentDetail(accountId, address)) closeDetail('reservedips');
      if (e && (e.type === 'linode' || e.type === 'nodebalancer')) {
        const label = entityName(t, e);
        toast.push({
          type: 'success', title: '已转为临时 IP',
          desc: address + ' 仍附加在 ' + label + '（' + kindOf(e).label + '），不再保留在账号中；删除该资源时会被回收。',
        });
      } else {
        toast.push({ type: 'success', title: '已释放回公共池', desc: address + ' 已释放并停止计费；原地址无法找回。' });
      }
      await loadResource('reservedips', { force: true, quiet: true });
    }

    // ============================================================ assign / rebind
    const assign = reactive({
      show: false, ip: null, mode: 'assign', oldLabel: '', oldLinodeId: null,
      selectedId: null, search: '', submitting: false, error: '', instTried: false,
    });
    const assignTargets = computed(() => {
      const ip = assign.ip;
      if (!ip) return [];
      return (store.res.instances.items || []).filter(i => i.accountId === ip.accountId && i.region === ip.region && String(i.id) !== String(assign.oldLinodeId == null ? '' : assign.oldLinodeId));
    });
    const assignFiltered = computed(() => {
      const q = assign.search.trim().toLowerCase();
      if (!q) return assignTargets.value;
      return assignTargets.value.filter(i => String(i.label || '').toLowerCase().includes(q) || String(i.id) === q || String(i.id).includes(q));
    });
    const selectedTarget = computed(() => assignTargets.value.find(i => String(i.id) === String(assign.selectedId)) || null);
    const assignInstState = computed(() => {
      if (!assign.show) return 'idle';
      const r = store.res.instances;
      if (r.accounts?.some(a => a.id === assign.ip?.accountId && a.error)) return 'error';
      if (r.loading) return 'loading';
      if (!r.loaded) return assign.instTried ? 'error' : 'loading';
      return 'ready';
    });
    const assignInstError = computed(() => {
      const r = store.res.instances;
      const acct = r.accounts?.find(a => a.id === assign.ip?.accountId);
      if (acct?.error) return acct.error;
      if (!r.loaded && assign.instTried) return '云主机列表暂时无法加载，请重试。';
      return '';
    });
    const assignModeTitle = computed(() => (assign.mode === 'rebind' ? '改绑到 Linode' : '分配到 Linode'));
    const assignSubtitle = computed(() => {
      const region = assign.ip?.region || '';
      if (assign.mode === 'rebind') return '选择 ' + fmtRegion(region) + ' 内的目标 Linode。提交后地址立即绑定到该主机的一个公网接口，旧 Linode 会立即失去该地址。';
      return '选择 ' + fmtRegion(region) + ' 内的目标 Linode。提交后地址立即绑定到该主机的一个公网接口，原有绑定关系随之更新。';
    });
    const assignCtaLabel = computed(() => {
      if (assign.submitting) return assign.mode === 'rebind' ? '改绑中…' : '分配中…';
      return assign.mode === 'rebind' ? '改绑并切换' : '分配地址';
    });
    function ensureInstances(force = false) {
      const r = store.res.instances;
      if (force) {
        assign.instTried = false;
        loadResource('instances', { force: true, quiet: true }).then(() => { assign.instTried = true; });
        return;
      }
      if (r.loaded && !r.loading) { assign.instTried = true; return; }
      if (r.loading) { loadResource('instances', { quiet: true }).then(() => { assign.instTried = true; }); return; }
      assign.instTried = false;
      loadResource('instances', { quiet: true }).then(() => { assign.instTried = true; });
    }
    function openAssign(ip) {
      if (!ip) return;
      const e = entityOf(ip);
      if (e && e.type !== 'linode') {
        toast.push({ type: 'warn', title: '无法在此改绑', desc: e.type === 'nodebalancer' ? 'NodeBalancer 的 Reserved IP 只能在创建时选择。' : 'NAT Gateway 的地址需在其自身地址流程中管理。' });
        return;
      }
      if (!canWrite(ip.accountId, 'reservedips')) {
        toast.push({ type: 'warn', title: '无法分配', desc: WRITE_DENY });
        return;
      }
      if (!canAssignAccount(ip.accountId)) {
        toast.push({ type: 'warn', title: '无法分配', desc: ASSIGN_DENY });
        return;
      }
      assign.ip = snapshotIp(ip);
      assign.mode = e?.type === 'linode' ? 'rebind' : 'assign';
      assign.oldLinodeId = e?.type === 'linode' ? e.id : null;
      assign.oldLabel = e?.type === 'linode' ? entityName(ip, e) : '';
      assign.selectedId = null;
      assign.search = '';
      assign.submitting = false;
      assign.error = '';
      assign.instTried = false;
      assign.show = true;
      ensureInstances();
    }
    function closeAssign() {
      if (assign.submitting) return;
      assign.show = false;
      assign.error = '';
      assign.ip = null;
      assign.search = '';
      assign.selectedId = null;
      assign.instTried = false;
    }
    function pickAssignTarget(i) {
      if (assign.submitting || !i) return;
      assign.selectedId = i.id;
      assign.error = '';
    }
    function retryAssignInstances() { ensureInstances(true); }
    function goInstances() {
      closeAssign();
      store.goto('instances', '');
    }
    function instStatus(i) {
      return INSTANCE_STATUS[i?.status] || ['off', i?.status || '未知'];
    }
    function instSpec(i) {
      const s = i?.specs || {};
      const bits = [];
      if (s.vcpus != null) bits.push(s.vcpus + ' vCPU');
      if (s.memory != null) bits.push(mb(s.memory));
      return bits.length ? bits.join(' · ') : '规格未知';
    }
    function instPublicList(i) {
      return (i?.ipv4 || []).filter(ip => !isPrivateIp(ip));
    }
    function instPublicText(i) {
      const ips = instPublicList(i);
      return ips.length ? ips.join('、') : '无公网 IPv4';
    }
    watch(assignTargets, list => {
      if (!assign.show) return;
      // Allocation is an explicit choice: never silently move a fresh dialog
      // from "nothing selected" to the first Linode when the list arrives.
      if (assign.selectedId != null && !list.some(i => String(i.id) === String(assign.selectedId))) assign.selectedId = null;
    });
    async function submitAssign() {
      if (assign.submitting) return;
      const ip = assign.ip;
      const target = selectedTarget.value;
      assign.error = '';
      if (!ip || !target) { assign.error = '请选择要分配到的同区域 Linode。'; return; }
      if (!canAssignAccount(ip.accountId)) { assign.error = assignDenyFor(ip); return; }
      const mode = assign.mode;
      const oldLabel = assign.oldLabel;
      assign.submitting = true;
      let result;
      try {
        result = await api('/reserved-ips/' + encodeURIComponent(ip.accountId) + '/' + encodeURIComponent(ip.address) + '/assign', { method: 'POST', body: { linodeId: Number(target.id) || target.id } });
      } catch (e) {
        assign.error = errText(e, mode === 'rebind' ? '改绑 Reserved IP 失败' : '分配 Reserved IP 失败');
        assign.submitting = false;
        return;
      }
      const fresh = result?.reservedIp || null;
      if (fresh) upsertIp(ip.accountId, ip.address, fresh, ip);
      else patchItem('reservedips', ip.accountId, ip.address, { linode_id: target.id, assigned_entity: { type: 'linode', id: target.id, label: target.label } });
      assign.submitting = false;
      assign.show = false;
      assign.ip = null;
      assign.search = '';
      assign.selectedId = null;
      const atDetail = isCurrentDetail(ip.accountId, ip.address);
      const live = findItem('reservedips', ip.accountId, ip.address);
      toast.push({
        type: 'success',
        title: mode === 'rebind' ? '已改绑到 ' + target.label : '已分配到 ' + target.label,
        desc: mode === 'rebind' ? ip.address + ' 已从 ' + oldLabel + ' 切换到 ' + target.label : ip.address + ' · 保留状态与计费不变',
        ...(!atDetail && live ? { action: { label: '查看详情', fn: () => openDetail('reservedips', live) } } : {}),
      });
      await Promise.all([
        loadResource('reservedips', { force: true, quiet: true }),
        loadResource('instances', { quiet: true }),
      ]);
    }

    // Reset overlays when leaving the detail page; refetch once if the selected
    // address is not in the list yet (e.g. after a deep refresh or an external release).
    watch(sel, v => {
      if (v && !findItem('reservedips', v.accountId, v.id) && !store.res.reservedips.loading) {
        loadResource('reservedips', { force: true, quiet: true });
      }
      if (!v) {
        release.show = false; release.target = null; release.error = ''; release.busy = false;
        assign.show = false; assign.ip = null;
      }
    }, { immediate: true });

    return {
      store, active: props.active, pad2, list, viewList, modes, items, listLoading, kpiReady, listLoadFailed, kpiPendingText,
      statusFilter, regionFilter, statusFilters, regionChoices, narrowed, showEmptyAll, showNoMatch, narrowHint, clearFilters,
      stats, accountParts, boundParts, unboundParts, feeParts, totalMonthly, feeSmall, boundSmall, unboundSmall, footerNote,
      GRADS, accountColor, accountEmail, accountNameOf, regionName, regionCity, fmtRegion, initial, canWrite, canWriteAny, listWriteTitle, WRITE_DENY, ASSIGN_DENY,
      canWriteIp, canAssignIp, canAssignAccount, assignDenyFor, gCanWrite, groupBound, groupAccounts, groupFeeText,
      entityOf, kindOf, entityName, entitySub, entityTone, findInstance,
      options, loadOptions, optionAccounts, canWriteD, canAssignD, assignTitle, canRebindD, bindPill, bindDesc, bindNote,
      releaseBtnTitle, releaseBlurb, lifeStatusText, lifeSteps, lifeNote,
      openIpDetail, openDetail, closeDetail, reloadDetail, copyText, hl, esc, fmtDate, rowKey, gotoEntity,
      // reserve
      reserve, reserveAccounts, writableReserveAccounts, readonlyAccounts, optionRegions, reserveAccountName, reserveRegionLabel,
      reserveHourly, reserveMonthly, reserveDialogTitle, reserveDialogSub, tagSuggestions, tagsMax, fmtRate, fmtMoney,
      openReserve, closeReserve, switchReserveTab, pickReserveAccount, pickReserveRegion, commitReserveTag, removeReserveTag, addReserveTag, submitReserve,
      ensureConvertible, convAccountErrors, convWritableItems, convAccountsShown, convReadonlyCount, convVisible, convertSelected,
      convertBindingText, convHourly, convMonthly, setConvAccount, pickConvert, submitConvert,
      // detail drafts
      rdnsDraft, rdnsError, rdnsSaved, rdnsSaving, rdnsDirty, rdnsEditable, rdnsReadonlyLabel, rdnsHint, onRdnsInput, saveRdns,
      tagsDraft, tagDraftInput, tagDraftError, tagsError, tagsSaved, tagsSaving, tagsEditable, tagsDirty, tagsHint,
      commitTagDraft, removeTagDraft, saveTags, priceHourlyText, priceMonthlyText, d,
      // release
      release, releaseDialogTitle, releaseSubject, releaseItems, releaseNote, openRelease, closeRelease, confirmRelease,
      // assign
      assign, assignTargets, assignFiltered, selectedTarget, assignInstState, assignInstError, assignModeTitle, assignSubtitle,
      assignCtaLabel, openAssign, closeAssign, pickAssignTarget, retryAssignInstances, goInstances,
      instStatus, instSpec, instPublicList, instPublicText, submitAssign,
    };
  },
};
