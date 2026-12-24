import { ref, computed, watch } from 'vue';
import { api, store, fmtDate, rowKey, hl, toast, useResourceList, regionName, accountColor, findItem, openDetail, closeDetail, isPrivateIp } from '../common.js';
import { Icon, Pill, Kpi, GRADS, GroupList } from '../ui.js';
import { vpcSummary } from '../vpc.js';
import { STATUS } from './instances.js';

export const SUBNET_COLORS = ['#4c7a94', '#6c95af', '#d9884f', '#1c946b', '#c48d74', '#263d32', '#5a7f93', '#3e9382'];
const EMPTY = '#cbd9d0';

export default {
  props: ['active'],
  components: { Icon, Pill, Kpi, GroupList },
  template: `
<template v-if="!store.details.vpcs">
  <div class="kpis">
    <Kpi icon="network" label="VPC" :value="items.length" :small="regions ? regions + ' 个地域' : ''" small-tone="d" :grad="GRADS.cyan" :parts="byAccount" />
    <Kpi icon="layers" label="子网" :value="tot.subnets" :small="tot.empty ? tot.empty + ' 个子网未接入主机' : ''" small-tone="o" :grad="GRADS.violet"
      :parts="[{ label: '有主机', value: tot.subnets - tot.empty, color: '#6c95af' }, { label: '空子网', value: tot.empty, color: '#e1eae5' }]" />
    <Kpi icon="server" label="接入主机" :value="tot.hosts + ' 台'" :small="instCount ? '占全部主机 ' + Math.round(tot.hosts / instCount * 100) + '%' : ''" small-tone="d" :grad="GRADS.green"
      :parts="[{ label: '已接入 VPC', value: tot.hosts, color: '#1c946b' }, { label: '未接入', value: Math.max(0, instCount - tot.hosts), color: '#e1eae5' }]" />
    <Kpi icon="globe" label="允许网段" :value="rangeParts.reduce((s, p) => s + p.value, 0)" small="IPv4 地址范围" small-tone="d" :grad="GRADS.amber" :parts="rangeParts" />
  </div>

  <GroupList :list="list" :modes="modes" unit="个" resource="vpcs">
    <template #group-sub="{ group }"><span v-if="list.groupMode.value === 'account'" class="e">{{ accountEmail(group.key) }}</span></template>
    <template #default="{ group }">
      <table v-if="group.items.length" class="fixed"><colgroup><col style="width:220px"><col style="width:170px"><col style="width:220px"><col style="width:90px"><col><col style="width:210px"><col style="width:110px"><col style="width:40px"></colgroup>
      <thead><tr><th>VPC</th><th>{{ list.groupMode.value === 'region' ? '账号' : '地域' }}</th><th>子网</th><th>接入主机</th><th>子网网段</th><th>允许网段</th><th>创建时间</th><th></th></tr></thead>
      <tbody><tr v-for="v in group.items" :key="rowKey(v)" class="click" @click="openDetail('vpcs', v)">
        <td><div style="display:flex;align-items:center;gap:10px;min-width:0"><span class="ico rico cyan" v-html="icons.network"></span>
          <div style="min-width:0"><b class="ell" v-html="hl(v.label, list.keyword.value)"></b><div class="mute ell" style="font-size:12.1px">{{ v.description || '#' + v.id }}</div></div></div></td>
        <td :class="{ dim: list.groupMode.value === 'region' }">{{ list.groupMode.value === 'region' ? v.accountName : regionName(v.region) }}</td>
        <td><div style="display:flex;align-items:center;gap:8px"><div class="sbar" :title="'灰色表示子网中还没有主机'"><i v-for="(s, i) in sum(v).subnets" :key="s.id" :style="{ background: s.hostCount ? SUBNET_COLORS[i % SUBNET_COLORS.length] : EMPTY }"></i></div>
          <span class="dim" style="font-size:13.2px">{{ sum(v).subnetCount }} 个子网</span></div></td>
        <td><span class="mono num">{{ sum(v).hostCount }}</span> <span class="dim">台</span></td>
        <td class="ell"><span v-for="s in sum(v).subnets" :key="s.id" class="chip" style="margin-right:4px">{{ s.label }} <span class="mono" style="font-size:12.1px" v-html="hl(s.ipv4, list.keyword.value)"></span></span><span v-if="!sum(v).subnetCount" class="mute">没有子网</span></td>
        <td class="ell"><span v-for="r in sum(v).ranges" :key="r" class="chip b" style="margin-right:4px">{{ r }}</span></td>
        <td class="dim">{{ fmtDate(v.created).split(' ')[0] }}</td>
        <td><span class="dim chev-r"><Icon name="chev" size="s" /></span></td></tr></tbody></table>
      <table v-else><tbody><tr><td class="empty">{{ group.error ? '该账号的 VPC 暂时无法显示' : '没有 VPC' }}</td></tr></tbody></table>
    </template>
  </GroupList>
</template>

<!-- ===== VPC detail: subnet topology ===== -->
<template v-else>
  <div v-if="!d && loading" class="grp" style="padding:16px"><div v-for="i in 5" :key="i" class="skel" style="margin:14px 0" :style="{ width: (95 - i * 12) + '%' }"></div></div>
  <div v-else-if="!d" class="grp empty-state" style="padding:50px 20px"><div class="ei" style="width:52px;height:52px"><Icon name="alert" size="l" /></div><h3>VPC 加载失败</h3><div>{{ error }}</div>
    <div style="margin-top:14px"><button class="btn" @click="closeDetail('vpcs')">返回列表</button></div></div>
  <template v-else>
    <div class="panel khead">
      <span class="ico hi cyan" v-html="icons.network"></span>
      <div style="min-width:0"><div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><b style="font-size:20.9px">{{ d.label }}</b><span class="chip">{{ regionName(d.region) }}</span>
        <span v-for="r in s.ranges" :key="r" class="chip b">{{ r }}</span></div>
        <div class="dim" style="font-size:13.8px;margin-top:2px">{{ d.accountName }} · #{{ d.id }}<template v-if="d.description"> · {{ d.description }}</template> · 创建于 {{ fmtDate(d.created).split(' ')[0] }}</div></div>
      <span class="sp"></span>
      <div class="hstat"><div v-for="x in headStats" :key="x.l"><div class="l"><Icon :name="x.i" size="xs" />{{ x.l }}</div><b>{{ x.n }}</b> <span class="dim" style="font-size:13.2px">{{ x.u }}</span></div></div>
    </div>
    <div v-if="d.ipsError" class="alert o"><Icon name="alert" size="s" /><span>IP 地址信息加载失败（{{ d.ipsError }}），仍显示主机数量。</span></div>

    <div class="kgrid">
      <div class="panel">
        <div class="ph"><Icon name="lb" size="s" />子网拓扑<span class="sub">VPC → 子网 → 主机</span><span class="sp"></span>
          <span v-if="loading" class="spin-ring" style="color:var(--b1)"></span>
          <span class="dim" style="font-size:13.2px;font-weight:400">{{ s.subnetCount }} 个子网 · {{ s.hostCount }} 台主机</span></div>
        <div class="topo">
          <div class="cp vroot"><span class="ci"><Icon name="network" /></span>
            <div style="min-width:0;flex:1"><b>{{ d.label }}</b><div class="mono" style="font-size:12.1px;color:var(--dim)">{{ regionName(d.region) }} · 允许 {{ s.ranges.join('、') || '-' }}</div></div>
            <span class="chip g">{{ s.hostCount }} 台主机</span></div>
          <svg v-if="s.subnetCount" class="wires" viewBox="0 0 100 52" preserveAspectRatio="none">
            <path v-for="(x, i) in wireXs" :key="i" :d="'M50,0 C50,26 ' + x + ',26 ' + x + ',52'" fill="none" :stroke="colorOf(s.subnets[i], i)" stroke-width="2" stroke-dasharray="5 4" vector-effect="non-scaling-stroke" opacity=".75" />
          </svg>
          <div v-if="!s.subnetCount" class="dim" style="text-align:center;padding:30px">这个 VPC 还没有子网</div>
          <div class="tcols" :style="{ gridTemplateColumns: 'repeat(' + cols + ', minmax(0, 1fr))' }">
            <div v-for="(sn, i) in s.subnets" :key="sn.id" class="tcol" :style="{ '--pc': colorOf(sn, i) }">
              <div class="th"><i class="sw"></i><b>{{ sn.label }}</b><span class="chip mono" style="font-size:12.1px">{{ sn.ipv4 }}</span><span class="sp"></span>
                <span v-if="sn.gateway" class="dim nowrap" style="font-size:12.1px">网关 {{ sn.gateway }}</span></div>
              <div class="nodes">
                <div v-for="h in sn.hosts" :key="h.id" class="tnode"><span class="ni"><Icon name="server" /></span>
                  <div class="nb"><a v-if="inst(h.id)" class="hostl" :title="'在云主机列表中查看 ' + inst(h.id).label" @click="store.goto('instances', inst(h.id).label)">{{ inst(h.id).label }}</a><b v-else>#{{ h.id }}</b>
                    <div class="mono" style="font-size:12.1px;color:var(--dim);line-height:1.5">VPC {{ h.ip || '-' }}<template v-if="h.nat"><br>NAT {{ h.nat }}</template><template v-else-if="publicIp(h.id)"><br>公网 {{ publicIp(h.id) }}</template></div></div>
                  <Pill v-if="inst(h.id)" :tone="st(inst(h.id))[0]" :spin="!['running', 'offline', 'stopped'].includes(inst(h.id).status)">{{ st(inst(h.id))[1] }}</Pill>
                  <span v-else class="chip" :title="'实例列表中找不到该主机（可能无权限或已删除）'">未知</span>
                </div>
                <div v-for="n in sn.nodebalancers" :key="'nb' + n.id" class="tnode"><span class="ni" style="--pc:#d9884f"><Icon name="lb" /></span>
                  <div class="nb"><b>{{ nbLabel(n.id) }}</b><div class="mono" style="font-size:12.1px;color:var(--dim)">负载均衡{{ n.ipv4_range ? ' · ' + n.ipv4_range : '' }}</div></div></div>
                <div v-for="db in sn.databases" :key="'db' + db.id" class="tnode"><span class="ni" style="--pc:#4a6a80"><Icon name="disk" /></span>
                  <div class="nb"><b>数据库 #{{ db.id }}</b></div></div>
                <div v-if="!sn.hosts.length && !sn.nodebalancers.length && !sn.databases.length" class="tnode ghost"><Icon name="server" size="s" />&nbsp;子网中还没有主机</div>
              </div>
              <div class="tsum"><span><b>{{ sn.hostCount }}</b> 台主机</span><template v-if="sn.nodebalancers.length">·<span><b>{{ sn.nodebalancers.length }}</b> 个负载均衡</span></template>
                <span class="sp"></span><span v-if="sn.size" class="mute">共 {{ sn.size }} 个地址</span></div>
            </div>
          </div>
        </div>
      </div>

      <div class="panel">
        <div class="ph"><Icon name="gauge" size="s" />主机分布<span class="sub">各子网主机数</span></div>
        <div class="pb">
          <div v-for="(sn, i) in s.subnets" :key="sn.id" class="share" :style="{ '--pc': colorOf(sn, i) }"><span class="nm" :title="sn.label">{{ sn.label }}</span>
            <div class="pbar"><i :style="{ width: (s.hostCount ? sn.hostCount / s.hostCount * 100 : 0) + '%' }"></i></div><b class="mono" style="width:44px;text-align:right">{{ sn.hostCount }} 台</b></div>
          <div v-if="!s.subnetCount" class="dim" style="font-size:13.2px">没有子网</div>
          <div class="kv" style="border-top:1px solid var(--bd);padding-top:12px;margin-top:12px">
            <span class="k">ID</span><span class="mono">{{ d.id }}</span>
            <span class="k">账号</span><span>{{ d.accountName }}</span>
            <span class="k">地域</span><span>{{ regionName(d.region) }}</span>
            <span class="k">描述</span><span>{{ d.description || '-' }}</span>
            <span class="k">允许网段</span><span><span v-for="r in s.ranges" :key="r" class="chip b" style="margin:0 4px 2px 0">{{ r }}</span><span v-if="!s.ranges.length" class="dim">-</span></span>
            <span class="k">数据库</span><span>{{ s.databases || '-' }}</span>
            <span class="k">创建时间</span><span>{{ fmtDate(d.created) }}</span>
            <span class="k">更新时间</span><span>{{ fmtDate(d.updated) }}</span>
          </div>
        </div>
      </div>
    </div>
  </template>
</template>`,
  setup(props) {
    const list = useResourceList({
      name: 'vpcs',
      search: v => [v.label, v.id, v.description, v.region, regionName(v.region), v.accountName, ...(v.subnets || []).flatMap(s => [s.label, s.ipv4]), ...(v.ipv4 || []).map(r => r.range)],
      active: () => props.active,
    });
    const modes = [{ value: 'account', label: '按账号' }, { value: 'region', label: '按地域' }];
    const items = computed(() => store.res.vpcs.items);
    const cache = new WeakMap();
    const sum = v => { let r = cache.get(v); if (!r) { r = vpcSummary(v); cache.set(v, r); } return r; };
    const tot = computed(() => items.value.reduce((t, v) => { const x = sum(v); t.subnets += x.subnetCount; t.empty += x.emptySubnets; t.hosts += x.hostCount; return t; }, { subnets: 0, empty: 0, hosts: 0 }));
    const regions = computed(() => new Set(items.value.map(v => v.region)).size);
    const instCount = computed(() => store.res.instances.items.length);
    const byAccount = computed(() => store.accounts.map(a => ({ label: a.name, value: items.value.filter(v => v.accountId === a.id).length, color: accountColor(a.id) })));
    const RANGE_COLORS = ['#d9884f', '#ff6434', '#e5aa71', '#cf5b2a', '#eed09a'];
    const rangeParts = computed(() => {
      const m = new Map();
      for (const v of items.value) for (const r of sum(v).ranges) m.set(r, (m.get(r) || 0) + 1);
      return [...m].map(([label, value], i) => ({ label, value, color: RANGE_COLORS[i % RANGE_COLORS.length] }));
    });
    const accountEmail = id => store.accounts.find(a => a.id === id)?.email || '';

    // ----- detail -----
    const fetched = ref(null), loading = ref(false), error = ref('');
    const selKey = computed(() => store.details.vpcs ? `${store.details.vpcs.accountId}:${store.details.vpcs.id}` : null);
    const d = computed(() => fetched.value && rowKey(fetched.value) === selKey.value ? fetched.value : null);
    const s = computed(() => d.value ? vpcSummary(d.value, d.value.ips || []) : null);
    const cols = computed(() => Math.max(1, Math.min(s.value?.subnetCount || 1, 3)));
    const wireXs = computed(() => Array.from({ length: Math.min(s.value?.subnetCount || 0, cols.value) }, (_, i) => ((i + 0.5) / cols.value * 100).toFixed(2)));
    const colorOf = (sn, i) => (sn.hostCount || sn.nodebalancers.length || sn.databases.length ? SUBNET_COLORS[i % SUBNET_COLORS.length] : '#9eb2a7');
    const headStats = computed(() => [
      { i: 'layers', l: '子网', n: s.value.subnetCount, u: '个' }, { i: 'server', l: '接入主机', n: s.value.hostCount, u: '台' },
      { i: 'globe', l: 'VPC IP', n: (d.value.ips || []).length, u: '个' }, { i: 'lb', l: '负载均衡', n: s.value.nodebalancers, u: '个' },
    ]);
    const inst = id => d.value && findItem('instances', d.value.accountId, id);
    const nbLabel = id => (d.value && findItem('nodebalancers', d.value.accountId, id)?.label) || `#${id}`;
    const publicIp = id => (inst(id)?.ipv4 || []).find(ip => !isPrivateIp(ip));
    const st = i => STATUS[i.status] || ['off', i.status];

    async function load() {
      const sel = store.details.vpcs;
      if (!sel) return;
      loading.value = true;
      try {
        const r = await api(`/accounts/${sel.accountId}/vpcs/${sel.id}`);
        if (store.details.vpcs === sel) { fetched.value = r; error.value = ''; }
      } catch (e) { if (store.details.vpcs === sel) { error.value = e.message; toast.push({ type: 'error', title: 'VPC 加载失败', desc: e.message }); } }
      finally { loading.value = false; }
    }
    watch(() => store.details.vpcs, v => { if (v) load(); }, { immediate: true });
    watch(() => store.detailReload, () => { if (store.details.vpcs) load(); });

    const icons = { network: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="2.5" width="6" height="5" rx="1"/><rect x="2.5" y="16.5" width="6" height="5" rx="1"/><rect x="15.5" y="16.5" width="6" height="5" rx="1"/><path d="M12 7.5v4.5M5.5 16.5V12h13v4.5"/></svg>' };
    return { list, modes, store, items, sum, tot, regions, instCount, byAccount, rangeParts, accountEmail, GRADS, SUBNET_COLORS, EMPTY, icons,
      d, s, loading, error, cols, wireXs, colorOf, headStats, inst, nbLabel, publicIp, st,
      openDetail, closeDetail, hl, rowKey, fmtDate, regionName };
  },
};
