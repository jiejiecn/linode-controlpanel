import { ref, reactive, computed, watch } from 'vue';
import {
  api, store, fmtDate, toDate, rowKey, hl, esc, toast, copyText, elapsed, popconfirm,
  useResourceList, patchItem, removeItem, regionName, canWrite, bindDrawer, loadResource,
} from '../common.js';
import { Icon, Pill, Kpi, GRADS, GroupList, Drawer, Modal, DangerDialog } from '../ui.js';

const IMG_PRICE_PER_GB = 0.10; // USD per GB-month, charged per region copy
const RO_TIP = '该账号的 Token 只有镜像只读权限';
const ST = { available: ['ok', '可用'], creating: ['info', '创建中'], pending_upload: ['info', '等待上传'] };
const REG_ST = {
  available: ['g', '可用', 'check'], creating: ['o', '创建中'], pending: ['o', '等待中'], 'pending replication': ['o', '等待复制'],
  replicating: ['o', '复制中'], 'pending deletion': ['r', '删除中'], timeout: ['r', '超时', 'alert'],
};
const regSt = s => REG_ST[s] || ['', s];
const TYPE = { manual: '手动', automatic: '自动' };
const VENDOR_COLOR = { Ubuntu: '#e95420', Debian: '#a80030', CentOS: '#932279', Rocky: '#1c946b', AlmaLinux: '#0f4266', Alpine: '#0d597f', Fedora: '#51a2da', Arch: '#1793d1', openSUSE: '#73ba25', Gentoo: '#54487a', Slackware: '#000', Kali: '#367bf0' };
export const mbToGb = mb => +((mb || 0) / 1024).toFixed(1);
const daysLeft = iso => { const d = toDate(iso); return d ? Math.ceil((d - Date.now()) / 86400_000) : null; };

export default {
  props: ['active'],
  components: { Icon, Pill, Kpi, GroupList, Drawer, Modal, DangerDialog },
  template: `
<div class="kpis">
  <Kpi icon="image" label="私有镜像" :value="items.length" :small="accountsWithImages + ' 个账号'" small-tone="d" :grad="GRADS.blue"
    :parts="[{ label: '手动', value: items.filter(i => i.type !== 'automatic').length, color: '#263d32' }, { label: '自动', value: items.filter(i => i.type === 'automatic').length, color: '#d9884f' }]" />
  <Kpi icon="disk" label="占用空间" :value="mbToGb(totalMb) + ' GB'" :small="'≈ $' + (mbToGb(totalMb) * IMG_PRICE_PER_GB).toFixed(2) + '/月'" small-tone="d" :grad="GRADS.violet" />
  <Kpi icon="globe" label="多地域复制" :value="multiRegion" :small="replicating ? replicating + ' 个复制中' : ''" small-tone="o" :grad="GRADS.green" />
  <Kpi icon="alert" label="即将过期" :value="expiring.length" :small="expiring.length ? '最近一个 ' + Math.max(0, daysLeft(expiring[0].expiry)) + ' 天后删除' : '无'" :small-tone="expiring.length ? 'r' : 'd'" :grad="expiring.length ? GRADS.amber : GRADS.gray" />
</div>

<div class="bar" style="margin-bottom:10px">
  <div class="imgtabs"><button :class="{ on: tab === 'private' }" @click="tab = 'private'">私有镜像 {{ items.length }}</button><button :class="{ on: tab === 'public' }" @click="tab = 'public'">公共镜像 {{ pub.loaded ? pub.items.length : '' }}</button></div>
  <span v-if="tab === 'public'" class="dim" style="font-size:var(--fs-body)">Linode 官方系统镜像，所有账号通用</span>
</div>

<GroupList v-if="tab === 'private'" :list="list" :modes="modes" unit="个" resource="images">
  <template #group-sub="{ group }"><span v-if="list.groupMode.value === 'account'" class="e">{{ accountEmail(group.key) }}</span></template>
  <template #default="{ group }">
    <table v-if="group.items.length"><thead><tr><th>镜像</th><th>状态</th><th>类型</th><th>大小</th><th>{{ list.groupMode.value === 'region' ? '账号' : '地域' }}</th><th>特性</th><th v-if="!showDetail">创建时间</th><th></th></tr></thead>
    <tbody><tr v-for="im in group.items" :key="rowKey(im) + (im._region || '')" class="click" :class="{ sel: selKey === rowKey(im), busy: im.status !== 'available' }" @click="openDetail(im)">
      <td><div style="display:flex;align-items:center;gap:10px"><span class="ico iico" v-html="icons.image"></span>
        <div style="min-width:0"><b v-html="hl(im.label, list.keyword.value)"></b><div class="dim" style="font-size:var(--fs-body);max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" :title="im.description">{{ im.description || '—' }}</div></div></div></td>
      <td><Pill :tone="(ST[im.status] || ['off'])[0]" :spin="im.status !== 'available'">{{ (ST[im.status] || [0, im.status])[1] }}</Pill><span v-if="im.status === 'creating'" class="elapsed">{{ elapsed(toDate(im.created)) }}</span></td>
      <td><span class="chip" :class="{ o: im.type === 'automatic' }">{{ TYPE[im.type] || im.type }}</span>
        <span v-if="im.expiry" class="dim" style="font-size:var(--fs-label);margin-left:4px">{{ expiryText(im) }}</span></td>
      <td class="mono" style="font-weight:600;color:var(--text)">{{ mbToGb(im.size) }} GB</td>
      <td v-if="list.groupMode.value === 'region'" class="dim">{{ im.accountName }}</td>
      <td v-else><div class="regs"><span v-for="r in im.regions" :key="r.region" class="chip" :class="regSt(r.status)[0]" :title="r.region + ' · ' + regSt(r.status)[1]">
        <Icon v-if="regSt(r.status)[2]" :name="regSt(r.status)[2]" size="xs" /><span v-else-if="regSt(r.status)[0] === 'o'" class="spin-ring" style="width:8px;height:8px;border-width:1.5px"></span>{{ regionShort(r.region) }}</span></div></td>
      <td><span v-if="(im.capabilities || []).includes('cloud-init')" class="chip b">cloud-init</span><span v-else class="mute">-</span></td>
      <td v-if="!showDetail" class="dim">{{ fmtDate(im.created).split(' ')[0] }}</td>
      <td @click.stop><div class="ops">
        <button title="复制镜像 ID" @click="copyText(im.id)"><Icon name="copy" /></button>
        <button :disabled="!canWrite(im.accountId, 'images')" :title="canWrite(im.accountId, 'images') ? '编辑' : RO_TIP" @click="openEdit(im)"><Icon name="edit" /></button>
        <button class="r" :disabled="!canWrite(im.accountId, 'images') || im.status !== 'available'" :title="canWrite(im.accountId, 'images') ? '删除' : RO_TIP" @click="askDelete(im)"><Icon name="trash" /></button>
      </div></td></tr></tbody></table>
    <table v-else><tbody><tr><td class="empty">{{ group.error ? '该账号的镜像暂时无法显示' : '没有私有镜像' }}</td></tr></tbody></table>
  </template>
</GroupList>

<template v-else>
  <div v-if="pub.loading && !pub.loaded" class="grp" style="padding:16px"><div v-for="i in 5" :key="i" class="skel" style="margin:12px 0" :style="{ width: (95 - i * 12) + '%' }"></div></div>
  <div v-else-if="pub.error" class="alert r"><Icon name="alert" size="s" />公共镜像加载失败：{{ pub.error }}</div>
  <div v-else-if="!vendors.length" class="grp empty-state" style="padding:50px 20px"><div class="ei" style="width:52px;height:52px"><Icon name="search" size="l" /></div><h3>没有匹配的镜像</h3></div>
  <div v-for="v in vendors" :key="v.name" class="grp">
    <div class="gh"><span class="distro" :style="{ background: vendorColor(v.name), width: '24px', height: '24px', fontSize: 'var(--fs-label)', borderRadius: '6px' }">{{ v.name[0] }}</span>{{ v.name }}<span class="n">{{ v.items.length }}</span></div>
    <div class="tw"><table><thead><tr><th>镜像</th><th>镜像 ID</th><th>大小</th><th>生命周期</th><th>特性</th></tr></thead>
      <tbody><tr v-for="im in v.items" :key="im.id">
        <td><b v-html="hl(im.label, keyword)"></b></td>
        <td class="mono"><span v-html="hl(im.id, keyword)"></span> <span class="copy" @click="copyText(im.id)"><Icon name="copy" size="xs" /></span></td>
        <td class="mono">{{ mbToGb(im.size) }} GB</td>
        <td><span v-if="im.deprecated" class="chip r">已弃用</span>
          <span v-else-if="eolDays(im) !== null && eolDays(im) < 0" class="chip r">已停止维护</span>
          <span v-else-if="eolDays(im) !== null && eolDays(im) < 180" class="chip o">{{ eolDays(im) }} 天后停止维护</span>
          <span v-else-if="im.eol" class="dim" style="font-size:var(--fs-body)">维护至 {{ fmtDate(im.eol).split(' ')[0] }}</span><span v-else class="mute">-</span></td>
        <td><span v-for="c in im.capabilities" :key="c" class="chip b" style="margin-right:4px">{{ c }}</span></td>
      </tr></tbody></table></div>
  </div>
</template>

<Drawer :show="showDetail" @close="showDetail = false">
  <template v-if="d">
    <div class="dtop violet">
      <div class="tr"><Pill :tone="(ST[d.status] || ['off'])[0]" :spin="d.status !== 'available'">{{ (ST[d.status] || [0, d.status])[1] }}</Pill><button class="x" @click="showDetail = false"><Icon name="x" size="s" /></button></div>
      <h2>{{ d.label }}</h2><div class="m">{{ d.accountName }} · {{ TYPE[d.type] || d.type }}镜像<template v-if="d.created_by"> · 由 {{ d.created_by }} 创建于 {{ fmtDate(d.created).split(' ')[0] }}</template></div>
      <div class="specs">
        <div><div class="l">大小</div><div class="v">{{ mbToGb(d.size) }} GB</div></div>
        <div><div class="l">地域</div><div class="v">{{ d.regions.length }}</div></div>
        <div><div class="l">cloud-init</div><div class="v">{{ (d.capabilities || []).includes('cloud-init') ? '支持' : '不支持' }}</div></div>
        <div><div class="l">月费用</div><div class="v" title="按每个地域副本的大小计费，$0.10/GB/月">≈\${{ (mbToGb(d.total_size || d.size * d.regions.length) * IMG_PRICE_PER_GB).toFixed(2) }}</div></div>
      </div>
    </div>
    <div class="scroll"><div class="dbody">
      <div class="kv">
        <span class="k">镜像 ID</span><span class="mono">{{ d.id }} <span class="copy" @click="copyText(d.id)"><Icon name="copy" size="xs" /></span></span>
        <span class="k">描述</span><span>{{ d.description || '-' }}</span>
        <span class="k">Tags</span><span><span v-for="t in d.tags" :key="t" class="chip b" style="margin-right:4px">{{ t }}</span><span v-if="!d.tags?.length" class="dim">-</span></span>
        <template v-if="d.expiry"><span class="k">过期时间</span><span style="color:#a4562d">{{ fmtDate(d.expiry) }}（{{ expiryText(d) }}）</span></template>
        <span class="k">更新时间</span><span>{{ fmtDate(d.updated) }}</span>
      </div>
      <h4>地域复制 <span class="dim" style="font-weight:400;font-size:var(--fs-body)">每个地域单独计费</span><span class="sp"></span>
        <button class="btn sm ghost-b" :disabled="!writable || d.status !== 'available'" :title="writable ? '' : RO_TIP" @click="openReplicate(d)"><Icon name="plus" size="s" />复制到新地域</button></h4>
      <div class="card" style="padding:4px 14px">
        <div v-for="r in d.regions" :key="r.region" class="reg-row"><span style="color:var(--b1)"><Icon name="globe" /></span><b style="font-weight:600">{{ regionShort(r.region) }}</b><span class="mono dim">{{ r.region }}</span><span class="sp"></span>
          <Pill :tone="{ g: 'ok', o: 'warn', r: 'err' }[regSt(r.status)[0]] || 'off'" :spin="regSt(r.status)[0] === 'o'">{{ regSt(r.status)[1] }}</Pill>
          <button class="btn sm icon" style="border:0;background:transparent" :disabled="!writable || d.regions.length < 2 || r.status === 'pending deletion'" :title="d.regions.length < 2 ? '至少保留一个地域' : '删除这个地域的副本'" @click="removeRegion(d, r, $event)"><Icon name="x" size="s" /></button></div>
      </div>
      <h4>使用此镜像的主机 <span class="dim" style="font-weight:400;font-size:var(--fs-body)">删除镜像不影响已创建的主机</span></h4>
      <div class="card" style="padding:4px 14px">
        <div v-for="h in usedBy" :key="h.id" class="reg-row"><span style="color:var(--sub)"><Icon name="server" /></span><b style="font-weight:600">{{ h.label }}</b><span class="dim">{{ regionName(h.region) }}</span><span class="sp"></span>
          <a style="font-size:var(--fs-body)" @click="store.goto?.('instances', h.label)">查看</a></div>
        <div v-if="!usedBy.length" class="dim" style="padding:10px 0;font-size:var(--fs-body)">当前没有主机使用这个镜像</div>
      </div>
      <div class="dacts" style="grid-template-columns:1fr 1fr">
        <button class="btn" :disabled="!writable" @click="openEdit(d)"><Icon name="edit" size="s" />编辑名称和描述</button>
        <button class="btn r" :disabled="!writable || d.status !== 'available'" @click="askDelete(d)"><Icon name="trash" size="s" />删除镜像</button>
      </div>
    </div></div>
  </template>
</Drawer>

<Modal :show="edit.show" title="编辑镜像" icon="edit" :width="520" :sub="edit.row?.id" @close="edit.show = false">
  <div class="field"><label>名称 <em>*</em></label><div class="input" :class="{ err: edit.label && !labelOk }"><input v-model="edit.label" /></div>
    <div class="hint" :class="{ err: edit.label && !labelOk }">1–65 个字符，可包含字母、数字、-、_、.</div></div>
  <div class="field"><label>描述</label><textarea class="ta" v-model="edit.description" maxlength="65000" placeholder="镜像里装了什么、用途等"></textarea></div>
  <div class="field"><label>Tags <span class="dim" style="font-weight:400">用逗号分隔</span></label><div class="input"><input v-model="edit.tags" placeholder="web, golden" /></div></div>
  <template #footer><button class="btn" @click="edit.show = false">取消</button>
    <button class="btn p" :disabled="!labelOk || edit.saving" @click="saveEdit"><span v-if="edit.saving" class="spin-ring"></span><Icon v-else name="check" size="s" />保存</button></template>
</Modal>

<Modal :show="rep.show" title="复制到新地域" icon="globe" :width="560" :sub="rep.row ? rep.row.label + ' · ' + mbToGb(rep.row.size) + ' GB' : ''" @close="rep.show = false">
  <template v-if="rep.row">
    <div class="field"><label>选择目标地域</label>
      <div class="chk"><label v-for="r in regionOptions" :key="r.id" :class="{ on: rep.sel.includes(r.id), dis: r.has }">
        <input type="checkbox" :value="r.id" v-model="rep.sel" :disabled="r.has" />{{ r.name }}<span v-if="r.has" class="mute" style="margin-left:auto;font-size:var(--fs-label)">已存在</span></label></div></div>
    <div class="note b" style="margin-bottom:10px"><Icon name="info" size="s" /><span>每个新地域会增加约 <b>{{ mbToGb(rep.row.size) }} GB</b> 的存储（≈ \${{ (mbToGb(rep.row.size) * IMG_PRICE_PER_GB).toFixed(2) }}/月）。复制通常需要几分钟到几十分钟；部分地域可能不支持镜像复制，提交后会提示。</span></div>
  </template>
  <template #footer><span class="dim" style="font-size:var(--fs-body)">已选 {{ rep.sel.length }} 个地域</span><span class="sp"></span><button class="btn" @click="rep.show = false">取消</button>
    <button class="btn p" :disabled="!rep.sel.length || rep.saving" @click="doReplicate"><span v-if="rep.saving" class="spin-ring"></span><Icon v-else name="globe" size="s" />开始复制</button></template>
</Modal>

<DangerDialog :show="del.show" :title="'删除镜像 ' + (del.row?.label || '')" :subject="del.subject" :items="del.items" :confirm-name="del.row?.label" :busy="del.busy"
  @close="del.show = false" @confirm="doDelete" />`,
  setup(props) {
    const tab = ref(localStorage.imagesTab === 'public' ? 'public' : 'private');
    watch(tab, v => { localStorage.imagesTab = v; if (v === 'public') loadPublic(); });
    const list = useResourceList({
      name: 'images',
      search: i => [i.label, i.id, i.description, ...(i.tags || []), ...(i.regions || []).flatMap(r => [r.region, regionName(r.region)]), i.accountName, i.created_by],
      groupCtx: { typeOf: i => i.type, typeLabel: k => (TYPE[k] || k) + '镜像' },
      // in region mode an image appears once per region it's stored in
      expand: (items, mode) => mode === 'region' ? items.flatMap(i => (i.regions?.length ? i.regions : [{ region: '-' }]).map(r => ({ ...i, region: r.region, _region: r.region }))) : items,
      active: () => props.active,
    });
    const modes = [{ value: 'account', label: '按账号' }, { value: 'type', label: '按类型' }, { value: 'region', label: '按地域' }];
    const items = computed(() => store.res.images.items);
    const accountsWithImages = computed(() => new Set(items.value.map(i => i.accountId)).size);
    const totalMb = computed(() => items.value.reduce((s, i) => s + (i.total_size || i.size * (i.regions?.length || 1)), 0));
    const multiRegion = computed(() => items.value.filter(i => (i.regions || []).length > 1).length);
    const replicating = computed(() => items.value.filter(i => (i.regions || []).some(r => regSt(r.status)[0] === 'o')).length);
    const expiring = computed(() => items.value.filter(i => i.expiry).sort((a, b) => (a.expiry < b.expiry ? -1 : 1)));
    const accountEmail = id => store.accounts.find(a => a.id === id)?.email || '';
    const regionShort = r => regionName(r).split(' ')[0];
    const expiryText = i => { const n = daysLeft(i.expiry); return n == null ? '' : n <= 0 ? '即将删除' : `${n} 天后过期`; };

    // ----- public images -----
    const pub = reactive({ items: [], loaded: false, loading: false, error: '' });
    async function loadPublic() {
      if (pub.loaded || pub.loading) return;
      pub.loading = true;
      try { pub.items = await api('/images/public'); pub.loaded = true; pub.error = ''; }
      catch (e) { pub.error = e.message; }
      finally { pub.loading = false; }
    }
    if (tab.value === 'public') loadPublic();
    const keyword = computed(() => store.search.images.trim());
    const vendors = computed(() => {
      const k = keyword.value.toLowerCase();
      const map = new Map();
      for (const im of pub.items) {
        if (k && ![im.label, im.id, im.vendor].some(x => x && x.toLowerCase().includes(k))) continue;
        const v = im.vendor || '其他';
        if (!map.has(v)) map.set(v, { name: v, items: [] });
        map.get(v).items.push(im);
      }
      const out = [...map.values()];
      out.forEach(v => v.items.sort((a, b) => (a.deprecated - b.deprecated) || b.label.localeCompare(a.label, 'en', { numeric: true })));
      return out.sort((a, b) => b.items.length - a.items.length || a.name.localeCompare(b.name));
    });
    const vendorColor = v => VENDOR_COLOR[v] || '#6e877a';
    const eolDays = im => daysLeft(im.eol);

    // ----- detail -----
    const showDetail = ref(false), selKey = ref(null);
    bindDrawer(showDetail);
    const d = computed(() => items.value.find(x => rowKey(x) === selKey.value) || null);
    const writable = computed(() => d.value && canWrite(d.value.accountId, 'images'));
    const usedBy = computed(() => !d.value ? [] : store.res.instances.items.filter(h => h.accountId === d.value.accountId && h.image === d.value.id));
    const openDetail = im => { selKey.value = rowKey(im); showDetail.value = true; };
    const base = im => `/accounts/${im.accountId}/images/${encodeURIComponent(im.id)}`;

    // ----- edit -----
    const edit = reactive({ show: false, row: null, label: '', description: '', tags: '', saving: false });
    const labelOk = computed(() => /^[A-Za-z0-9._-][A-Za-z0-9 ._-]{0,64}$/.test(edit.label.trim()));
    function openEdit(im) { Object.assign(edit, { show: true, row: im, label: im.label, description: im.description || '', tags: (im.tags || []).join(', '), saving: false }); }
    async function saveEdit() {
      const im = edit.row; edit.saving = true;
      try {
        const r = await api(base(im), { method: 'PUT', body: { label: edit.label.trim(), description: edit.description, tags: edit.tags.split(/[,，]/).map(s => s.trim()).filter(Boolean) } });
        patchItem('images', im.accountId, im.id, { label: r.label, description: r.description, tags: r.tags });
        toast.push({ type: 'success', title: '镜像已更新', desc: r.label });
        edit.show = false;
      } catch (e) { toast.push({ type: 'error', title: '保存失败', desc: e.message }); }
      finally { edit.saving = false; }
    }

    // ----- replicate / remove region -----
    const rep = reactive({ show: false, row: null, sel: [], saving: false });
    const regionOptions = computed(() => {
      if (!rep.row) return [];
      const has = new Set(rep.row.regions.map(r => r.region));
      return Object.keys(store.meta.regions).map(id => ({ id, name: regionName(id), has: has.has(id) })).sort((a, b) => a.has - b.has || a.id.localeCompare(b.id));
    });
    function openReplicate(im) { Object.assign(rep, { show: true, row: im, sel: [], saving: false }); }
    async function setRegions(im, regions, okTitle) {
      const r = await api(`${base(im)}/regions`, { method: 'POST', body: { regions } });
      patchItem('images', im.accountId, im.id, { regions: r.regions, total_size: r.total_size });
      toast.push({ type: 'success', title: okTitle, desc: im.label });
      // replication status changes over minutes; refresh a few times
      [8000, 30000, 90000].forEach(ms => setTimeout(() => loadResource('images', { quiet: true }), ms));
    }
    async function doReplicate() {
      const im = rep.row; rep.saving = true;
      try { await setRegions(im, [...im.regions.map(r => r.region), ...rep.sel], `已开始复制到 ${rep.sel.length} 个地域`); rep.show = false; }
      catch (e) { toast.push({ type: 'error', title: '复制失败', desc: e.message }); }
      finally { rep.saving = false; }
    }
    async function removeRegion(im, r, ev) {
      if (!await popconfirm(ev, { title: `删除 ${regionShort(r.region)} 的副本？`, desc: '其他地域的副本不受影响。之后在该地域创建主机将无法使用此镜像。', okText: '删除', danger: true })) return;
      try { await setRegions(im, im.regions.map(x => x.region).filter(x => x !== r.region), `已删除 ${regionShort(r.region)} 的副本`); }
      catch (e) { toast.push({ type: 'error', title: '删除副本失败', desc: e.message }); }
    }

    // ----- delete -----
    const del = reactive({ show: false, row: null, subject: null, items: [], busy: false });
    function askDelete(im) {
      const n = store.res.instances.items.filter(h => h.accountId === im.accountId && h.image === im.id).length;
      Object.assign(del, {
        show: true, row: im, busy: false,
        subject: { icon: 'image', title: im.label, sub: `${im.id} · ${mbToGb(im.size)} GB · ${im.accountName}` },
        items: [
          { tone: 'r', icon: 'x', html: `删除 <b>${im.regions.length} 个</b>地域中的全部副本（${im.regions.map(r => esc(regionShort(r.region))).join('、')}）` },
          { tone: 'b', icon: 'info', html: n ? `已用它创建的 <b>${n} 台</b>主机<b>不受影响</b>，但之后不能再用它创建或重建主机` : '当前没有主机使用这个镜像' },
        ],
      });
    }
    async function doDelete() {
      const im = del.row; del.busy = true;
      try {
        await api(base(im), { method: 'DELETE' });
        toast.push({ type: 'success', title: `镜像 ${im.label} 已删除`, desc: im.id });
        if (selKey.value === rowKey(im)) showDetail.value = false;
        removeItem('images', im.accountId, im.id);
        del.show = false;
      } catch (e) { toast.push({ type: 'error', title: '删除失败', desc: e.message }); }
      finally { del.busy = false; }
    }

    const icons = { image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.8"/><path d="M21 15l-5-5-9 10"/></svg>' };
    return { tab, list, modes, store, items, accountsWithImages, totalMb, multiRegion, replicating, expiring, accountEmail, regionShort, expiryText, daysLeft,
      pub, vendors, vendorColor, eolDays, keyword, showDetail, selKey, d, writable, usedBy, openDetail,
      edit, labelOk, openEdit, saveEdit, rep, regionOptions, openReplicate, doReplicate, removeRegion,
      del, askDelete, doDelete, icons, GRADS, ST, TYPE, regSt, mbToGb, IMG_PRICE_PER_GB, RO_TIP,
      hl, rowKey, fmtDate, toDate, elapsed, regionName, canWrite, copyText };
  },
};
