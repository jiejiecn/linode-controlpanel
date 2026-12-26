import { computed, reactive } from 'vue';
import { store, fmtDate, rowKey, hl, useResourceList, accountColor, findItem, openDetail, closeDetail, isPrivateIp, canWrite, loadResource, toast } from '../common.js';
import { Icon, Pill, Kpi, GRADS, GroupList } from '../ui.js';
import { fwSummary, FW_STATUS, deviceKind, isAnyAddr, DEVICE_KIND } from '../firewall.js';
import { STATUS } from './instances.js';
import FirewallEditor from './firewall-editor.js';

const BIND_LABEL = { __none__: '未绑定设备', __mixed__: '多种设备' };
const pol = p => (p === 'DROP' ? ['DROP', '拒绝', 'x'] : ['ACCEPT', '允许', 'check']);

export default {
  props: ['active'],
  components: { Icon, Pill, Kpi, GroupList, FirewallEditor },
  template: `
<template v-if="!store.details.firewalls">
  <Teleport to="#page-head-actions">
    <button type="button" class="btn p fw-createbtn" :disabled="!canCreate" :title="canCreate ? '' : '没有具备防火墙（Firewalls）读写权限的账号，暂时无法新建防火墙'" @click="openCreate"><Icon name="plus" size="xs" />新建防火墙</button>
  </Teleport>
  <div class="kpis">
    <Kpi icon="shield" label="防火墙" :value="items.length" :small="disabled ? disabled + ' 个已停用' : ''" small-tone="o" :grad="GRADS.blue"
      :parts="[{ label: '已启用', value: items.length - disabled, color: '#1c946b' }, { label: '已停用', value: disabled, color: '#9eb2a7' }]" />
    <Kpi icon="link" label="关联设备" :value="tot.devices" :small="tot.unbound ? tot.unbound + ' 个防火墙未绑定' : ''" small-tone="o" :grad="GRADS.green" :parts="deviceParts" />
    <Kpi icon="layers" label="规则总数" :value="tot.in + tot.out" :small="'入站 ' + tot.in + ' · 出站 ' + tot.out" small-tone="d" :grad="GRADS.violet"
      :parts="[{ label: '入站', value: tot.in, color: '#6c95af' }, { label: '出站', value: tot.out, color: '#c48d74' }]" />
    <Kpi icon="alert" label="需要关注" :value="risky.length" :small="risky.length ? '对公网开放全部端口 / 远程登录端口' : '没有发现明显风险'" :small-tone="risky.length ? 'r' : 'd'" :grad="risky.length ? GRADS.red : GRADS.gray" :parts="riskParts" />
  </div>

  <GroupList :list="list" :modes="modes" unit="个" resource="firewalls">
    <template #group-sub="{ group }"><span v-if="list.groupMode.value === 'account'" class="e">{{ accountEmail(group.key) }}</span></template>
    <template #default="{ group }">
      <table v-if="group.items.length" class="fixed"><colgroup><col style="width:220px"><col style="width:100px"><col style="width:200px"><col style="width:200px"><col><col style="width:140px"><col style="width:74px"></colgroup>
      <thead><tr><th>防火墙</th><th>状态</th><th>规则</th><th>默认策略</th><th>关联设备</th><th>最近修改</th><th></th></tr></thead>
      <tbody><tr v-for="f in group.items" :key="rowKey(f)" class="click" @click="openDetail('firewalls', f)">
        <td><div style="display:flex;align-items:center;gap:10px;min-width:0"><span class="ico rico" :class="f.status === 'enabled' ? 'blue' : 'gray'" v-html="icons.shield"></span>
          <div style="min-width:0"><b class="ell" v-html="hl(f.label, list.keyword.value)"></b>
            <div class="ell" style="font-size:var(--fs-label);margin-top:1px"><span v-for="t in f.tags" :key="t" class="chip b" style="font-size:var(--fs-label);margin-right:3px">{{ t }}</span><span v-if="!f.tags?.length" class="mono mute">#{{ f.id }}</span></div></div></div></td>
        <td><Pill :tone="(FW_STATUS[f.status] || ['off'])[0]">{{ (FW_STATUS[f.status] || [0, f.status])[1] }}</Pill></td>
        <td><span class="mono num">{{ sum(f).inbound.length }}</span> <span class="dim">入</span> · <span class="mono num">{{ sum(f).outbound.length }}</span> <span class="dim">出</span>
          <span v-for="r in sum(f).risks" :key="r.key" class="chip" :class="r.tone" style="margin-left:6px">{{ r.label }}</span></td>
        <td><span class="dim" style="font-size:var(--fs-body)">入站</span> <span class="act" :class="pol(sum(f).inPolicy)[0]">{{ pol(sum(f).inPolicy)[1] }}</span>
          <span class="dim" style="font-size:var(--fs-body);margin-left:6px">出站</span> <span class="act" :class="pol(sum(f).outPolicy)[0]">{{ pol(sum(f).outPolicy)[1] }}</span></td>
        <td class="ell"><template v-if="sum(f).devices.length"><span v-for="dv in sum(f).devices.slice(0, 4)" :key="dv.type + dv.id" class="chip" style="margin-right:4px" :style="{ color: deviceKind(dv.type)[2], background: deviceKind(dv.type)[3] }"><Icon :name="deviceKind(dv.type)[0]" size="xs" /><span v-html="hl(devLabel(dv), list.keyword.value)"></span></span>
          <span v-if="sum(f).devices.length > 4" class="dim" style="font-size:var(--fs-body)">+{{ sum(f).devices.length - 4 }}</span></template><span v-else class="mute">未绑定任何设备</span></td>
        <td class="dim">{{ fmtDate(f.updated).slice(0, -3) }}</td>
        <td><div class="fw-rowend"><button type="button" class="btn icon fw-rowedit" :disabled="!canEditFirewall(f)" :title="editTitle(f)" :aria-label="'编辑防火墙 ' + f.label" @click.stop="openEdit(f)"><Icon name="edit" size="xs" /></button><span class="dim chev-r"><Icon name="chev" size="s" /></span></div></td></tr></tbody></table>
      <table v-else><tbody><tr><td class="empty">{{ group.error ? '该账号的防火墙暂时无法显示' : '没有防火墙' }}</td></tr></tbody></table>
    </template>
  </GroupList>
</template>

<!-- ===== firewall detail ===== -->
<template v-else>
  <div v-if="!d && store.res.firewalls.loading" class="grp" style="padding:16px"><div v-for="i in 5" :key="i" class="skel" style="margin:14px 0" :style="{ width: (95 - i * 12) + '%' }"></div></div>
  <div v-else-if="!d" class="grp empty-state" style="padding:50px 20px"><div class="ei" style="width:52px;height:52px"><Icon name="alert" size="l" /></div><h3>防火墙已不存在</h3><div>它可能已被删除，或者该账号暂时无法加载</div>
    <div style="margin-top:14px"><button class="btn" @click="closeDetail('firewalls')">返回列表</button></div></div>
  <template v-else>
    <Teleport to="#page-head-actions">
      <button type="button" class="btn p fw-editbtn" :disabled="!canEditFirewall(d)" :title="editTitle(d)" @click="openEdit(d)"><Icon name="edit" size="xs" />编辑防火墙</button>
    </Teleport>
    <div class="panel khead">
      <span class="ico hi" :class="{ gray: d.status !== 'enabled' }" v-html="icons.shield"></span>
      <div style="min-width:0"><div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><b style="font-size:var(--fs-title)">{{ d.label }}</b>
        <Pill :tone="(FW_STATUS[d.status] || ['off'])[0]">{{ (FW_STATUS[d.status] || [0, d.status])[1] }}</Pill>
        <span v-if="s.version != null" class="chip">规则版本 v{{ s.version }}</span><span v-if="s.fingerprint" class="chip mono" style="font-size:var(--fs-label)">指纹 {{ s.fingerprint }}</span>
        <span v-for="t in d.tags" :key="t" class="chip b">{{ t }}</span>
        <span v-for="r in s.risks" :key="r.key" class="chip" :class="r.tone"><Icon name="alert" size="xs" />{{ r.label }}</span></div>
        <div class="dim" style="font-size:var(--fs-body);margin-top:2px">{{ d.accountName }} · #{{ d.id }} · 最近修改 {{ fmtDate(d.updated) }}</div></div>
      <span class="sp"></span>
      <div class="hstat"><div v-for="x in [['入站规则', s.inbound.length, '条'], ['出站规则', s.outbound.length, '条'], ['关联设备', s.devices.length, '个']]" :key="x[0]"><div class="l">{{ x[0] }}</div><b>{{ x[1] }}</b> <span class="dim" style="font-size:var(--fs-body)">{{ x[2] }}</span></div></div>
    </div>
    <div v-if="d.status !== 'enabled'" class="alert o"><Icon name="alert" size="s" /><span>该防火墙已停用，下面的规则当前<b>不会生效</b>，关联设备的流量不受限制。</span></div>

    <div class="kgrid">
      <div>
        <div v-for="dir in ['inbound', 'outbound']" :key="dir" class="panel">
          <div class="ph"><span :style="{ display: 'inline-flex', transform: dir === 'outbound' ? 'rotate(180deg)' : '' }"><Icon name="arrowr" size="s" /></span>{{ dir === 'inbound' ? '入站规则' : '出站规则' }}
            <span class="sub">{{ dir === 'inbound' ? '外部 → 设备，自上而下匹配' : '设备 → 外部，自上而下匹配' }}</span><span class="sp"></span>
            <span class="policy">默认策略 <span class="act" :class="pol(dir === 'inbound' ? s.inPolicy : s.outPolicy)[0]"><Icon :name="pol(dir === 'inbound' ? s.inPolicy : s.outPolicy)[2]" size="xs" />{{ pol(dir === 'inbound' ? s.inPolicy : s.outPolicy)[1] }}</span></span></div>
          <table v-if="s[dir].length" class="rtab fixed"><colgroup><col style="width:40px"><col style="width:84px"><col style="width:120px"><col><col style="width:90px"><col style="width:150px"><col style="width:180px"></colgroup>
            <thead><tr><th>#</th><th>协议</th><th>端口</th><th>{{ dir === 'inbound' ? '来源' : '目标' }}</th><th>动作</th><th>规则名称</th><th>说明</th></tr></thead>
            <tbody><tr v-for="(r, i) in s[dir]" :key="i">
              <td class="mute mono">{{ i + 1 }}</td>
              <td><span class="proto" :class="r.protocol">{{ r.protocol === 'ALL' ? '全部' : r.protocol }}</span></td>
              <td class="mono" style="color:var(--text);font-weight:600;white-space:normal">{{ r.ports || (r.protocol === 'ICMP' ? '-' : '全部') }}</td>
              <td><div class="addr"><template v-for="a in addrs(r)" :key="a"><span v-if="isAnyAddr(a)" class="chip o">{{ a === '::/0' ? '所有 IPv6' : '所有 IPv4' }}</span><span v-else class="chip mono" style="font-size:var(--fs-label)">{{ a }}</span></template>
                <span v-if="!addrs(r).length" class="mute">-</span></div></td>
              <td><span class="act" :class="r.action"><Icon :name="r.action === 'ACCEPT' ? 'check' : 'x'" size="xs" />{{ r.action === 'ACCEPT' ? '允许' : '拒绝' }}</span></td>
              <td class="ell"><b style="font-weight:600">{{ r.label || '-' }}</b></td>
              <td class="dim ell" :title="r.description || ''">{{ r.description || '-' }}</td>
            </tr></tbody></table>
          <div v-else class="dim" style="padding:18px;text-align:center;font-size:var(--fs-body)">没有{{ dir === 'inbound' ? '入站' : '出站' }}规则，所有流量按默认策略（{{ pol(dir === 'inbound' ? s.inPolicy : s.outPolicy)[1] }}）处理</div>
        </div>
      </div>

      <div>
        <div class="panel"><div class="ph"><Icon name="link" size="s" />关联设备<span class="sub">{{ s.devices.length }} 个</span></div>
          <div class="pb" style="padding-top:4px;padding-bottom:6px">
            <div v-for="dv in s.devices" :key="dv.type + dv.id" class="dev"><span class="di" :style="{ background: deviceKind(dv.type)[3], color: deviceKind(dv.type)[2] }"><Icon :name="deviceKind(dv.type)[0]" /></span>
              <div style="flex:1;min-width:0"><a v-if="linkTab(dv)" class="hostl" @click="store.goto(linkTab(dv), devTarget(dv))">{{ devLabel(dv) }}</a><b v-else style="font-weight:600">{{ devLabel(dv) }}</b>
                <div class="dim ell" style="font-size:var(--fs-body)">{{ deviceKind(dv.type)[1] }}<template v-if="devIp(dv)"> · {{ devIp(dv) }}</template></div></div>
              <Pill v-if="devStatus(dv)" :tone="devStatus(dv)[0]">{{ devStatus(dv)[1] }}</Pill></div>
            <div v-if="!s.devices.length" class="dim" style="font-size:var(--fs-body);padding:12px 0">没有绑定任何设备，规则不会作用到任何资源</div>
          </div></div>
        <div class="panel"><div class="ph"><Icon name="info" size="s" />属性</div><div class="pb"><div class="kv">
          <span class="k">ID</span><span class="mono">{{ d.id }}</span>
          <span class="k">账号</span><span>{{ d.accountName }}</span>
          <span class="k">状态</span><span><Pill :tone="(FW_STATUS[d.status] || ['off'])[0]">{{ (FW_STATUS[d.status] || [0, d.status])[1] }}</Pill></span>
          <span class="k">规则版本</span><span>{{ s.version != null ? 'v' + s.version : '-' }}<span v-if="s.fingerprint" class="mono"> · {{ s.fingerprint }}</span></span>
          <span class="k">生效规则</span><span>{{ d.rules?.effective_rule_count ?? s.ruleCount }} 条</span>
          <span class="k">创建时间</span><span>{{ fmtDate(d.created) }}</span>
          <span class="k">最近修改</span><span>{{ fmtDate(d.updated) }}</span>
        </div></div></div>
      </div>
    </div>
  </template>
</template>
<FirewallEditor v-if="editor.open" :mode="editor.mode" :firewall="editor.firewall" @close="editor.open = false" @saved="onEditorSaved" />`,
  setup(props) {
    const cache = new WeakMap();
    const sum = f => { let r = cache.get(f); if (!r) { r = fwSummary(f); cache.set(f, r); } return r; };
    const devLabel = dv => (dv.type === 'linode_interface' && dv.parent?.label ? `${dv.parent.label} · 接口 #${dv.id}` : dv.label);
    const list = useResourceList({
      name: 'firewalls',
      search: f => [f.label, f.id, f.accountName, ...(f.tags || []), ...sum(f).devices.map(devLabel),
        ...[...sum(f).inbound, ...sum(f).outbound].flatMap(r => [r.label, r.ports, r.protocol, ...(r.addresses?.ipv4 || []), ...(r.addresses?.ipv6 || [])])],
      groupCtx: {
        statusOf: f => f.status, statusLabel: k => (FW_STATUS[k] || [0, k])[1], statusOrder: ['enabled', 'disabled'],
        typeOf: f => sum(f).bindKey, typeLabel: k => BIND_LABEL[k] || deviceKind(k)[1],
      },
      active: () => props.active,
    });
    const modes = [{ value: 'account', label: '按账号' }, { value: 'status', label: '按状态' }, { value: 'type', label: '按绑定对象' }];
    const items = computed(() => store.res.firewalls.items);
    const disabled = computed(() => items.value.filter(f => f.status !== 'enabled').length);
    const tot = computed(() => items.value.reduce((t, f) => { const s = sum(f); t.in += s.inbound.length; t.out += s.outbound.length; t.devices += s.devices.length; if (!s.devices.length) t.unbound++; return t; }, { in: 0, out: 0, devices: 0, unbound: 0 }));
    const deviceParts = computed(() => {
      const m = {};
      for (const f of items.value) for (const dv of sum(f).devices) m[dv.type] = (m[dv.type] || 0) + 1;
      const COL = { linode: '#263d32', nodebalancer: '#d9884f', linode_interface: '#5d8ca8', database: '#6c95af' };
      return Object.entries(m).map(([k, v]) => ({ label: deviceKind(k)[1], value: v, color: COL[k] || '#9eb2a7' }));
    });
    const risky = computed(() => items.value.filter(f => sum(f).risks.length));
    const riskParts = computed(() => {
      const c = { open: 0, ssh: 0, rdp: 0 };
      for (const f of risky.value) for (const r of sum(f).risks) c[r.key]++;
      return [{ label: '全部放行', value: c.open, color: '#d5533a' }, { label: 'SSH 对公网', value: c.ssh, color: '#ff6434' }, ...(c.rdp ? [{ label: 'RDP 对公网', value: c.rdp, color: '#f38e62' }] : [])];
    });
    const accountEmail = id => store.accounts.find(a => a.id === id)?.email || '';

    // ----- detail (the list item already carries rules and devices) -----
    const d = computed(() => { const sel = store.details.firewalls; return sel ? findItem('firewalls', sel.accountId, sel.id) || null : null; });
    const s = computed(() => d.value ? sum(d.value) : null);
    const addrs = r => [...(r.addresses?.ipv4 || []), ...(r.addresses?.ipv6 || [])];
    const linkedLinode = dv => dv.type === 'linode' ? dv.id : dv.type === 'linode_interface' && dv.parent?.type === 'linode' ? dv.parent.id : null;
    const linkTab = dv => (linkedLinode(dv) ? 'instances' : dv.type === 'nodebalancer' ? 'nodebalancers' : null);
    const devTarget = dv => (linkedLinode(dv) ? (findItem('instances', d.value.accountId, linkedLinode(dv))?.label || dv.parent?.label || dv.label) : dv.label);
    const devInst = dv => linkedLinode(dv) && findItem('instances', d.value.accountId, linkedLinode(dv));
    const devIp = dv => {
      const i = devInst(dv);
      if (i) return (i.ipv4 || []).find(ip => !isPrivateIp(ip)) || i.ipv4?.[0];
      if (dv.type === 'nodebalancer') return findItem('nodebalancers', d.value.accountId, dv.id)?.ipv4;
      return null;
    };
    const devStatus = dv => { const i = devInst(dv); return i ? (STATUS[i.status] || ['off', i.status]) : null; };

    // ----- create / edit workbench -----
    const editor = reactive({ open: false, mode: 'create', firewall: null });
    const canCreate = computed(() => store.accounts.some(a => canWrite(a.id, 'firewalls')));
    const canEditFirewall = f => !!f && canWrite(f.accountId, 'firewalls');
    const editTitle = f => canEditFirewall(f) ? '编辑防火墙' : '该账号的 Token 只有防火墙只读权限';
    function openCreate() {
      if (!canCreate.value) return;
      editor.mode = 'create'; editor.firewall = null; editor.open = true;
    }
    function openEdit(f) {
      if (!f || !canEditFirewall(f)) return;
      editor.mode = 'edit'; editor.firewall = { accountId: f.accountId, id: f.id, label: f.label }; editor.open = true;
    }
    async function onEditorSaved(payload) {
      const mode = payload?.mode;
      const result = payload?.result || {};
      // A partial edit stays in the workbench: the editor keeps the unsaved rule draft
      // and retries only the failed endpoint. Refresh the background list for the parts
      // that were actually saved, without closing the editor.
      if (mode === 'edit' && !result.ok) { await loadResource('firewalls', { quiet: true }); return; }
      editor.open = false;
      await loadResource('firewalls', { quiet: true });
      const fw = result.firewall;
      const live = fw ? findItem('firewalls', fw.accountId, fw.id) : null;
      if (mode === 'create') {
        toast.push({
          type: 'success', title: '防火墙已创建',
          desc: `${fw?.label || '已创建'} · 规则版本 v${fw?.rules?.version ?? 1}`,
          ...(live ? { action: { label: '查看防火墙', fn: () => openDetail('firewalls', live) } } : {}),
        });
        if (live) openDetail('firewalls', live);
      } else {
        const sel = store.details.firewalls;
        const atDetail = !!sel && !!fw && String(sel.accountId) === String(fw.accountId) && String(sel.id) === String(fw.id);
        toast.push({
          type: 'success', title: '防火墙已更新',
          desc: `${fw?.label || '变更已保存'} · 规则版本 v${fw?.rules?.version ?? '—'}`,
          ...(!atDetail && live ? { action: { label: '查看防火墙', fn: () => openDetail('firewalls', live) } } : {}),
        });
      }
    }

    const icons = { shield: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z"/><path d="M8.5 12l2.5 2.5 4.5-4.5"/></svg>' };
    return { list, modes, store, items, sum, disabled, tot, deviceParts, risky, riskParts, accountEmail, GRADS, FW_STATUS, DEVICE_KIND, icons,
      d, s, addrs, linkTab, devTarget, devIp, devStatus, devLabel, deviceKind, isAnyAddr, pol,
      openDetail, closeDetail, hl, rowKey, fmtDate,
      editor, canCreate, canEditFirewall, editTitle, openCreate, openEdit, onEditorSaved };
  },
};
