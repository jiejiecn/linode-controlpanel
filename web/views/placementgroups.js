import { computed, reactive } from 'vue';
import { store, rowKey, hl, useResourceList, accountColor, findItem, openDetail, closeDetail, regionName, typeName, isPrivateIp, canWrite, loadResource, toast } from '../common.js';
import { Icon, Pill, Kpi, GRADS, GroupList } from '../ui.js';
import { STATUS } from './instances.js';
import { PG_TYPE, PG_POLICY, pgTypeShort as typeShort, pgPolicyOf as policyOf } from '../placementgroup.js';
import PlacementGroupEditor from './placementgroup-editor.js';

export default {
  props: ['active'],
  components: { Icon, Pill, Kpi, GroupList, PlacementGroupEditor },
  template: `
<template v-if="!store.details.placementgroups">
  <div class="nb-createbar pg-createbar"><button class="btn p" :disabled="!canCreate" :title="canCreate ? '' : '没有具备云主机（Linodes）读写权限的账号，暂时无法创建置放群组'" @click="openCreate"><Icon name="plus" size="xs" />创建置放群组</button></div>
  <div class="kpis">
    <Kpi icon="grid" label="置放群组" :value="items.length" :small="regions ? regions + ' 个地域' : ''" small-tone="d" :grad="GRADS.blue" :parts="byAccount" />
    <Kpi icon="check" label="合规" :value="items.length - nonCompliant.length" :grad="GRADS.green"
      :parts="[{ label: '合规', value: items.length - nonCompliant.length, color: '#1c946b' }, { label: '不合规', value: nonCompliant.length, color: '#d5533a' }]" />
    <Kpi icon="alert" label="不合规" :value="nonCompliant.length" :small="badMembers ? badMembers + ' 台主机未满足规则' : '全部合规'" :small-tone="badMembers ? 'r' : 'd'" :grad="nonCompliant.length ? GRADS.red : GRADS.gray" />
    <Kpi icon="server" label="成员主机" :value="members + ' 台'" :small="instCount ? '占全部主机 ' + Math.round(members / instCount * 100) + '%' : ''" small-tone="d" :grad="GRADS.violet"
      :parts="[{ label: '反亲和', value: memberOf('anti_affinity:local'), color: '#6c95af' }, { label: '亲和', value: memberOf('affinity:local'), color: '#c48d74' }]" />
  </div>

  <GroupList :list="list" :modes="modes" unit="个" resource="placementgroups">
    <template #group-sub="{ group }"><span v-if="list.groupMode.value === 'account'" class="e">{{ accountEmail(group.key) }}</span></template>
    <template #default="{ group }">
      <table v-if="group.items.length" class="fixed"><colgroup><col style="width:220px"><col style="width:110px"><col style="width:200px"><col style="width:90px"><col style="width:170px"><col style="width:80px"><col><col style="width:82px"></colgroup>
      <thead><tr><th>置放群组</th><th>合规状态</th><th>类型</th><th>策略</th><th>{{ list.groupMode.value === 'region' ? '账号' : '地域' }}</th><th>成员</th><th>成员主机</th><th></th></tr></thead>
      <tbody><tr v-for="p in group.items" :key="rowKey(p)" class="click" @click="openDetail('placementgroups', p)">
        <td><div style="display:flex;align-items:center;gap:10px;min-width:0"><span class="ico rico violet" v-html="icons.grid"></span>
          <div style="min-width:0"><b class="ell" v-html="hl(p.label, list.keyword.value)"></b><div class="mono mute" style="font-size:var(--fs-label)">#{{ p.id }}</div></div></div></td>
        <td><Pill :tone="p.is_compliant ? 'ok' : 'err'">{{ p.is_compliant ? '合规' : '不合规' }}</Pill></td>
        <td :title="PG_TYPE[p.placement_group_type]?.[1] || ''">{{ typeShort(p.placement_group_type) }}<span class="mute" style="font-size:var(--fs-label)">（{{ p.placement_group_type === 'affinity:local' ? '集中到同一宿主机' : p.placement_group_type === 'anti_affinity:local' ? '分散到不同宿主机' : p.placement_group_type }}）</span></td>
        <td><span class="chip" :class="policyOf(p.placement_group_policy)[1]" :title="policyOf(p.placement_group_policy)[2]">{{ policyOf(p.placement_group_policy)[0] }}</span></td>
        <td :class="{ dim: list.groupMode.value === 'region' }">{{ list.groupMode.value === 'region' ? p.accountName : regionName(p.region) }}</td>
        <td><span class="mono num">{{ (p.members || []).length }}</span> <span class="dim">台</span></td>
        <td class="ell"><span v-for="m in p.members || []" :key="m.linode_id" class="chip" :class="{ r: !m.is_compliant }" style="margin-right:4px"><Icon name="server" size="xs" /><span v-html="hl(memberLabel(p, m), list.keyword.value)"></span><template v-if="!m.is_compliant"> · 不合规</template></span>
          <span v-if="!(p.members || []).length" class="mute">暂无成员</span></td>
        <td><span class="pgx-rowend"><span class="ops"><button type="button" :title="editTitle(p)" :aria-label="'编辑置放群组 ' + p.label" :disabled="!canEditGroup(p)" @click.stop="openEdit(p)"><Icon name="edit" size="xs" /></button></span><span class="dim chev-r"><Icon name="chev" size="s" /></span></span></td></tr></tbody></table>
      <table v-else><tbody><tr><td class="empty">{{ group.error ? '该账号的置放群组暂时无法显示' : '没有置放群组' }}</td></tr></tbody></table>
    </template>
  </GroupList>
</template>

<!-- ===== placement group detail ===== -->
<template v-else>
  <div v-if="!d && store.res.placementgroups.loading" class="grp" style="padding:16px"><div v-for="i in 5" :key="i" class="skel" style="margin:14px 0" :style="{ width: (95 - i * 12) + '%' }"></div></div>
  <div v-else-if="!d" class="grp empty-state" style="padding:50px 20px"><div class="ei" style="width:52px;height:52px"><Icon name="alert" size="l" /></div><h3>置放群组已不存在</h3><div>它可能已被删除，或者该账号暂时无法加载</div>
    <div style="margin-top:14px"><button class="btn" @click="closeDetail('placementgroups')">返回列表</button></div></div>
  <template v-else>
    <div class="panel khead">
      <span class="ico hi violet" v-html="icons.grid"></span>
      <div style="min-width:0"><div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><b style="font-size:var(--fs-title)">{{ d.label }}</b>
        <Pill :tone="d.is_compliant ? 'ok' : 'err'">{{ d.is_compliant ? '合规' : '不合规' }}</Pill><span class="chip">{{ regionName(d.region) }}</span><span class="chip">{{ policyOf(d.placement_group_policy)[0] }}策略</span></div>
        <div class="dim" style="font-size:var(--fs-body);margin-top:2px">{{ d.accountName }} · #{{ d.id }} · {{ typeShort(d.placement_group_type) }}（{{ PG_TYPE[d.placement_group_type]?.[1] || d.placement_group_type }}）</div></div>
      <button type="button" class="btn p pgx-detail-edit" :disabled="!writable" :title="writable ? '' : editTitle(d)" @click="openEdit(d)"><Icon name="edit" size="s" />编辑置放群组</button>
    </div>
    <div v-if="!d.is_compliant" class="alert r"><Icon name="alert" size="s" /><span>
      <template v-if="badList.length"><b>{{ badList.map(m => memberLabel(d, m)).join('、') }}</b> 当前不满足{{ typeShort(d.placement_group_type) }}规则。</template><template v-else>该群组当前不满足{{ typeShort(d.placement_group_type) }}规则。</template>
      {{ d.placement_group_policy === 'flexible' ? '宽松策略允许暂时不合规，Linode 会在条件允许时自动迁移主机以恢复合规，迁移期间主机可能会短暂重启。' : '严格策略下，Linode 会尽快迁移以恢复合规。' }}</span></div>

    <div class="kgrid">
      <div>
        <div class="panel"><div class="ph"><Icon name="info" size="s" />属性</div>
          <div class="pcards">
            <div class="pc"><div class="l"><Icon name="grid" />类型</div><div class="v">{{ typeShort(d.placement_group_type) }}</div><div class="d"><span class="mono">{{ d.placement_group_type }}</span> · {{ PG_TYPE[d.placement_group_type]?.[1] || '' }}</div></div>
            <div class="pc"><div class="l"><Icon name="shield" />策略</div><div class="v">{{ policyOf(d.placement_group_policy)[0] }} <span class="mono" style="font-size:var(--fs-body);font-weight:500;color:var(--dim)">{{ d.placement_group_policy }}</span></div><div class="d">{{ policyOf(d.placement_group_policy)[2] }}</div></div>
            <div class="pc" :class="{ bad: !d.is_compliant }"><div class="l"><Icon :name="d.is_compliant ? 'check' : 'alert'" />合规状态</div><div class="v">{{ d.is_compliant ? '合规' : '不合规' }}</div>
              <div class="d">{{ (d.members || []).length ? badList.length + ' / ' + d.members.length + ' 台成员不合规' : '暂无成员' }}</div></div>
            <div class="pc"><div class="l"><Icon name="globe" />地域</div><div class="v">{{ regionName(d.region).split(' ')[0] }}</div><div class="d mono">{{ d.region }}</div></div>
            <div class="pc"><div class="l"><Icon name="server" />成员</div><div class="v">{{ (d.members || []).length }} 台</div><div class="d">只能包含同一地域的主机</div></div>
            <div class="pc"><div class="l"><Icon name="refresh" />迁移</div><div class="v">{{ migrating.length ? migrating.length + ' 台排队中' : '无' }}</div>
              <div class="d">{{ migrating.length ? migrating.map(x => x.label).join('、') : '没有进行中的迁移' }}</div></div>
          </div></div>

        <div class="panel"><div class="ph"><Icon name="server" size="s" />关联主机<span class="sub">{{ (d.members || []).length }} 台 · 点击主机名跳到云主机列表</span></div>
          <table v-if="(d.members || []).length"><thead><tr><th>主机</th><th>状态</th><th>地域</th><th>类型</th><th>公网 IP</th><th>私网 IP</th><th>是否合规</th><th>迁移</th></tr></thead>
            <tbody><tr v-for="m in d.members" :key="m.linode_id">
              <td><div style="display:flex;align-items:center;gap:10px"><span class="ico rico blue" style="width:26px;height:26px;padding:5px"><Icon name="server" /></span>
                <a v-if="inst(m.linode_id)" class="hostl" @click="store.goto('instances', inst(m.linode_id).label)">{{ inst(m.linode_id).label }}</a>
                <span v-else><span class="mono">#{{ m.linode_id }}</span> <span class="mute" style="font-size:var(--fs-label)">（主机不在列表中）</span></span></div></td>
              <td><Pill v-if="inst(m.linode_id)" :tone="st(inst(m.linode_id))[0]">{{ st(inst(m.linode_id))[1] }}</Pill><span v-else class="mute">-</span></td>
              <td>{{ inst(m.linode_id) ? regionName(inst(m.linode_id).region) : '-' }}</td>
              <td>{{ inst(m.linode_id) ? typeName(inst(m.linode_id).type) : '-' }}</td>
              <td class="mono">{{ ip(m.linode_id, false) }}</td><td class="mono">{{ ip(m.linode_id, true) }}</td>
              <td><Pill :tone="m.is_compliant ? 'ok' : 'err'">{{ m.is_compliant ? '合规' : '不合规' }}</Pill></td>
              <td><span v-if="migrating.some(x => x.id === m.linode_id)" class="chip o"><Icon name="refresh" size="xs" />{{ migrating.find(x => x.id === m.linode_id).dir }}</span><span v-else class="mute">-</span></td>
            </tr></tbody></table>
          <div v-else class="dim" style="padding:22px;text-align:center;font-size:var(--fs-body)">这个置放群组还没有成员</div></div>
      </div>

      <div class="panel"><div class="ph"><Icon name="info" size="s" />详细信息</div><div class="pb"><div class="kv">
        <span class="k">ID</span><span class="mono">{{ d.id }}</span>
        <span class="k">名称</span><span>{{ d.label }}</span>
        <span class="k">账号</span><span>{{ d.accountName }}</span>
        <span class="k">地域</span><span>{{ regionName(d.region) }}</span>
        <span class="k">类型</span><span class="mono">{{ d.placement_group_type }}</span>
        <span class="k">策略</span><span class="mono">{{ d.placement_group_policy }}</span>
        <span class="k">合规</span><span><Pill :tone="d.is_compliant ? 'ok' : 'err'">{{ d.is_compliant ? '是' : '否' }}</Pill></span>
        <span class="k">成员数</span><span>{{ (d.members || []).length }}</span></div>
        <div class="note b" style="margin-top:14px"><Icon name="info" size="s" /><span>在「编辑置放群组」中可修改名称并调整成员。账号、地域、类型与策略创建后不可更改。</span></div></div></div>
    </div>
  </template>
</template>
<PlacementGroupEditor v-if="editor.open" :mode="editor.mode" :group="editor.group" @close="editor.open = false" @saved="onEditorSaved" />`,
  setup(props) {
    const memberLabel = (p, m) => findItem('instances', p.accountId, m.linode_id)?.label || `#${m.linode_id}`;
    const list = useResourceList({
      name: 'placementgroups',
      search: p => [p.label, p.id, p.accountName, p.region, regionName(p.region), p.placement_group_type, typeShort(p.placement_group_type), policyOf(p.placement_group_policy)[0], ...(p.members || []).map(m => memberLabel(p, m))],
      groupCtx: { statusOf: p => (p.is_compliant ? 'ok' : 'bad'), statusLabel: k => (k === 'ok' ? '合规' : '不合规'), statusOrder: ['bad', 'ok'] },
      active: () => props.active,
    });
    const modes = [{ value: 'account', label: '按账号' }, { value: 'region', label: '按地域' }, { value: 'status', label: '按合规状态' }];
    const items = computed(() => store.res.placementgroups.items);
    const nonCompliant = computed(() => items.value.filter(p => !p.is_compliant));
    const badMembers = computed(() => items.value.reduce((s, p) => s + (p.members || []).filter(m => !m.is_compliant).length, 0));
    const members = computed(() => items.value.reduce((s, p) => s + (p.members || []).length, 0));
    const memberOf = t => items.value.filter(p => p.placement_group_type === t).reduce((s, p) => s + (p.members || []).length, 0);
    const regions = computed(() => new Set(items.value.map(p => p.region)).size);
    const instCount = computed(() => store.res.instances.items.length);
    const byAccount = computed(() => store.accounts.map(a => ({ label: a.name, value: items.value.filter(p => p.accountId === a.id).length, color: accountColor(a.id) })));
    const accountEmail = id => store.accounts.find(a => a.id === id)?.email || '';

    const d = computed(() => { const sel = store.details.placementgroups; return sel ? findItem('placementgroups', sel.accountId, sel.id) || null : null; });
    const editor = reactive({ open: false, mode: 'create', group: null });
    const canCreate = computed(() => store.accounts.some(a => canWrite(a.id, 'instances')));
    const writable = computed(() => !!d.value && canWrite(d.value.accountId, 'instances'));
    const canEditGroup = p => !!p && canWrite(p.accountId, 'instances');
    const editTitle = p => canEditGroup(p) ? '编辑置放群组' : '该账号的 Token 只有云主机只读权限';
    function openCreate() {
      if (!canCreate.value) return;
      editor.mode = 'create'; editor.group = null; editor.open = true;
    }
    function openEdit(p) {
      if (!canEditGroup(p)) return;
      editor.mode = 'edit';
      editor.group = { accountId: p.accountId, id: p.id, label: p.label, region: p.region, placement_group_policy: p.placement_group_policy };
      editor.open = true;
    }
    async function onEditorSaved(payload) {
      const mode = payload?.mode;
      const result = payload?.result || {};
      editor.open = false;
      const g = result.group;
      await loadResource('placementgroups', { quiet: true });
      if (mode === 'edit' && g) {
        const sel = store.details.placementgroups;
        if (sel && String(sel.accountId) === String(g.accountId) && String(sel.id) === String(g.id)) sel.label = g.label;
      }
      const liveGroup = g ? (findItem('placementgroups', g.accountId, g.id) || g) : null;
      const openGroup = () => { if (liveGroup) openDetail('placementgroups', liveGroup); };
      const failed = (result.steps || []).filter(s => s.ok === false);
      if (mode === 'create') {
        if (result.ok && !result.partial) {
          const n = (result.group?.members || []).length;
          toast.push({ type: 'success', title: '置放群组已创建', desc: `${result.group?.label || '已创建'}${n ? `，${n} 台主机已加入` : '，暂未添加成员'}`, ...(liveGroup ? { action: { label: '查看群组', fn: openGroup } } : {}) });
        } else {
          const msg = failed.map(s => `${s.label}失败：${s.message}`).join('；') || result.errors?.join('；') || '初始成员未全部加入';
          toast.push({ type: 'warn', title: '置放群组已创建，但成员未全部加入', desc: msg, ttl: 12000, ...(liveGroup ? { action: { label: '查看群组', fn: openGroup } } : {}) });
        }
      } else if (mode === 'edit') {
        if (result.ok) {
          toast.push({ type: 'success', title: '置放群组已更新', desc: result.group?.label || '变更已保存' });
        } else {
          const msg = failed.map(s => `${s.label}失败：${s.message}`).join('；') || result.errors?.join('；') || '部分操作未完成';
          const alreadyDetail = !!store.details.placementgroups;
          toast.push({ type: 'warn', title: '已保存部分变更，其余操作未完成', desc: msg, ttl: 12000, ...(!alreadyDetail && liveGroup ? { action: { label: '查看群组', fn: openGroup } } : {}) });
        }
      }
    }
    const badList = computed(() => (d.value?.members || []).filter(m => !m.is_compliant));
    // migrations: { inbound: [{ linode_id }], outbound: [...] } when present
    const migrating = computed(() => {
      const mg = d.value?.migrations;
      if (!mg) return [];
      const rows = [...(mg.inbound || []).map(x => ({ id: x.linode_id, dir: '迁入中' })), ...(mg.outbound || []).map(x => ({ id: x.linode_id, dir: '迁出中' }))];
      return rows.map(r => ({ ...r, label: findItem('instances', d.value.accountId, r.id)?.label || `#${r.id}` }));
    });
    const inst = id => d.value && findItem('instances', d.value.accountId, id);
    const st = i => STATUS[i.status] || ['off', i.status];
    const ip = (id, priv) => { const i = inst(id); return (i?.ipv4 || []).find(x => isPrivateIp(x) === priv) || '-'; };

    const icons = { grid: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/></svg>' };
    return { list, modes, store, items, nonCompliant, badMembers, members, memberOf, regions, instCount, byAccount, accountEmail, GRADS, PG_TYPE, icons,
      d, badList, migrating, inst, st, ip, memberLabel, typeShort, policyOf, openDetail, closeDetail, hl, rowKey, regionName, typeName,
      editor, canCreate, writable, canEditGroup, editTitle, openCreate, openEdit, onEditorSaved };
  },
};
