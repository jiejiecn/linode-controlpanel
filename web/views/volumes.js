import { ref, reactive, computed } from 'vue';
import {
  api, store, fmtDate, rowKey, hl, esc, pollUntil, popconfirm, toast, ops, elapsed, copyText,
  useResourceList, patchItem, removeItem, regionName, typeName, linodeLabel, canWrite, READONLY_TIP, bindDrawer, accountColor,
} from '../common.js';
import { Icon, Pill, Kpi, GRADS, GroupList, Drawer, Modal, DangerDialog, Stepper } from '../ui.js';
import { STATUS as INST_STATUS } from './instances.js';

const STATUS = {
  active: ['ok', '正常'], creating: ['info', '创建中'], resizing: ['warn', '扩容中'],
  key_rotating: ['warn', '密钥轮换中'], contact_support: ['err', '异常（联系客服）'],
};
const INST_STABLE = ['running', 'offline', 'stopped'];

export default {
  props: ['active'],
  components: { Icon, Pill, Kpi, GroupList, Drawer, Modal, DangerDialog, Stepper },
  template: `
<div class="kpis">
  <Kpi icon="disk" label="卷总数" :value="items.length" :grad="GRADS.blue" :parts="byAccount" />
  <Kpi icon="link" label="已挂载" :value="attached.length" :small="items.length ? Math.round(attached.length / items.length * 100) + '%' : ''" :grad="GRADS.green"
    :parts="[{ label: '已挂载', value: attached.length, color: '#1c946b' }, { label: '未挂载', value: items.length - attached.length, color: '#e1eae5' }]" />
  <Kpi icon="expand" label="总容量" :value="totalGB + ' GB'" :grad="GRADS.violet"
    :parts="[{ label: '已挂载', value: attachedGB, text: attachedGB + ' GB', color: '#6c95af' }, { label: '未挂载', value: totalGB - attachedGB, text: (totalGB - attachedGB) + ' GB', color: '#e1eae5' }]" />
  <Kpi icon="refresh" label="进行中的任务" :value="inProgress.length" :small="inProgress.map(v => STATUS[v.status]?.[1] || '处理中').filter((x, i, a) => a.indexOf(x) === i).join(' · ')" small-tone="o" :grad="GRADS.amber" />
</div>

<GroupList :list="list" :modes="modes" unit="个" resource="volumes">
  <template #group-sub="{ group }">
    <span v-if="list.groupMode.value === 'account'" class="e">{{ accountEmail(group.key) }}</span>
    <span v-else-if="list.groupMode.value === 'attach' && group.key === '__none__'" class="e">可挂载到同账号、同地域的主机</span>
    <span v-else-if="list.groupMode.value === 'attach'" class="e">{{ regionName(group.items[0].region) }}</span>
  </template>
  <template #default="{ group }">
    <table v-if="group.items.length"><thead><tr><th>名称</th><th>状态</th><th>大小</th><th>{{ list.groupMode.value === 'region' ? '账号' : '地域' }}</th>
      <th v-if="list.groupMode.value !== 'attach'">挂载主机</th><th>设备路径</th><th>操作</th></tr></thead>
    <tbody><tr v-for="row in group.items" :key="rowKey(row)" class="click" :class="{ sel: selKey === rowKey(row), busy: transitioning(row) }" @click="openDetail(row)">
      <td class="nm" v-html="hl(row.label, list.keyword.value)"></td>
      <td><Pill :tone="st(row)[0]" :spin="transitioning(row)">{{ ops[rowKey(row)]?.label || st(row)[1] }}</Pill>
        <span v-if="ops[rowKey(row)]?.note" class="elapsed">{{ ops[rowKey(row)].note }}</span>
        <span v-if="ops[rowKey(row)]" class="elapsed">{{ elapsed(ops[rowKey(row)].start) }}</span></td>
      <td><span class="mono" style="font-weight:600;color:var(--text)">{{ row.size }} GB</span></td>
      <td :class="{ dim: list.groupMode.value === 'region' }">{{ list.groupMode.value === 'region' ? row.accountName : regionName(row.region) }}</td>
      <td v-if="list.groupMode.value !== 'attach'"><span v-if="row.linode_id" v-html="hl(hostName(row), list.keyword.value)"></span><span v-else class="mute">未挂载</span></td>
      <td><span class="mono" style="font-size:var(--fs-label)" :title="row.filesystem_path">…/{{ (row.filesystem_path || '').split('/').pop() }}</span> <span class="copy" title="复制设备路径" @click.stop="copyText(row.filesystem_path)"><Icon name="copy" size="xs" /></span></td>
      <td @click.stop><div style="display:flex;gap:6px">
        <button v-if="row.linode_id" class="btn sm" :disabled="busy(row)" :title="canWrite(row.accountId, 'volumes') ? '' : READONLY_TIP" @click="detach(row, $event)"><Icon name="unlink" size="s" />卸载</button>
        <button v-else class="btn sm ghost-b" :disabled="busy(row)" :title="canWrite(row.accountId, 'volumes') ? '' : READONLY_TIP" @click="openAttach(row)"><Icon name="link" size="s" />挂载</button>
        <button class="btn sm" :disabled="busy(row)" @click="openResize(row)"><Icon name="expand" size="s" />扩容</button>
        <span class="tip" :data-tip="row.linode_id ? '已挂载的卷需要先卸载才能删除' : null">
          <button class="btn sm icon r" :disabled="busy(row) || !!row.linode_id" @click="askDelete(row)"><Icon name="trash" size="s" /></button></span>
      </div></td></tr></tbody></table>
    <table v-else><tbody><tr><td class="empty">{{ group.error ? '该账号的块存储暂时无法显示' : '没有块存储' }}</td></tr></tbody></table>
  </template>
</GroupList>

<Drawer :show="showDetail" @close="showDetail = false">
  <template v-if="d">
    <div class="dtop">
      <div class="tr"><Pill :tone="st(d)[0]" :spin="transitioning(d)">{{ ops[rowKey(d)]?.label || st(d)[1] }}</Pill><button class="x" @click="showDetail = false"><Icon name="x" size="s" /></button></div>
      <h2>{{ d.label }}</h2><div class="m">{{ d.accountName }} · {{ regionName(d.region) }}</div>
      <div class="specs">
        <div><div class="l">容量</div><div class="v">{{ d.size }} GB</div></div>
        <div><div class="l">挂载主机</div><div class="v" style="font-size:var(--fs-body)">{{ d.linode_id ? hostName(d) : '未挂载' }}</div></div>
        <div><div class="l">加密</div><div class="v">{{ d.encryption === 'enabled' ? '已启用' : '未启用' }}</div></div>
        <div><div class="l">硬件</div><div class="v">{{ (d.hardware_type || '-').toUpperCase() }}</div></div>
      </div>
    </div>
    <div class="scroll"><div class="dbody">
      <div class="kv">
        <span class="k">设备路径</span><span class="mono">{{ d.filesystem_path }} <span class="copy" @click="copyText(d.filesystem_path)"><Icon name="copy" size="xs" /></span></span>
        <span class="k">Tags</span><span><span v-for="t in d.tags" :key="t" class="chip b" style="margin-right:4px">{{ t }}</span><span v-if="!d.tags?.length" class="dim">-</span></span>
        <span class="k">ID</span><span class="mono">{{ d.id }}</span>
        <span class="k">创建时间</span><span>{{ fmtDate(d.created) }}</span>
        <span class="k">更新时间</span><span>{{ fmtDate(d.updated) }}</span>
      </div>
      <h4>挂载命令参考 <span class="copy" title="复制命令" @click="copyText(mountCmd(d))"><Icon name="copy" size="xs" /></span></h4>
      <div class="pre"><span class="c"># 首次使用需要格式化（会清空卷上的数据）</span>
mkfs.ext4 {{ d.filesystem_path }}
mkdir -p /mnt/{{ d.label }}
mount {{ d.filesystem_path }} /mnt/{{ d.label }}
<span class="c"># 开机自动挂载</span>
echo "{{ d.filesystem_path }} /mnt/{{ d.label }} ext4 defaults,noatime,nofail 0 2" >> /etc/fstab</div>
      <div class="dacts" style="grid-template-columns:repeat(3,1fr)">
        <button v-if="d.linode_id" class="btn" :disabled="busy(d)" @click="detach(d, $event)"><Icon name="unlink" size="s" />卸载</button>
        <button v-else class="btn g" :disabled="busy(d)" @click="openAttach(d)"><Icon name="link" size="s" />挂载</button>
        <button class="btn" :disabled="busy(d)" @click="openResize(d)"><Icon name="expand" size="s" />扩容</button>
        <span class="tip" :data-tip="d.linode_id ? '已挂载的卷需要先卸载才能删除' : null" style="display:grid"><button class="btn r" :disabled="busy(d) || !!d.linode_id" @click="askDelete(d)"><Icon name="trash" size="s" />删除</button></span>
      </div>
    </div></div>
  </template>
</Drawer>

<Modal :show="attachDlg.show" title="挂载块存储" icon="link" :width="560" :sub="'选择要挂载 ' + (attachDlg.row?.label || '') + ' 的主机'" @close="attachDlg.show = false">
  <template v-if="attachDlg.row">
    <div class="subject"><span class="ico si" v-html="diskIcon"></span>
      <div><b>{{ attachDlg.row.label }}</b><div class="dim" style="font-size:var(--fs-body)">{{ attachDlg.row.size }} GB · {{ regionName(attachDlg.row.region) }} · {{ attachDlg.row.accountName }}</div></div>
      <span class="sp"></span><Pill tone="off">未挂载</Pill></div>
    <div class="field"><label>目标主机 <span class="dim" style="font-weight:400">· {{ attachDlg.row.accountName }} / {{ regionName(attachDlg.row.region) }}</span></label>
      <div v-if="!candidates.length" class="note o"><Icon name="alert" size="s" />这个地域下没有同账号的主机，卷只能挂载到同账号、同地域的主机。</div>
      <div class="radio-cards">
        <div v-for="h in candidates" :key="h.id" class="rc" :class="{ on: attachDlg.linodeId === h.id, dis: !hostSelectable(h) }" @click="hostSelectable(h) && (attachDlg.linodeId = h.id)">
          <span class="r"></span>
          <div style="min-width:0"><b style="font-weight:600">{{ h.label }}</b><div class="dim" style="font-size:var(--fs-body)">{{ hostSelectable(h) ? typeName(h.type) + ' · ' + (h.ipv4?.[0] || '') + ' · ' + volCount(h) : '主机状态正在变化，请稍后再试' }}</div></div>
          <span class="sp"></span><Pill :tone="(INST_STATUS[h.status] || ['off'])[0]" :spin="!hostSelectable(h)">{{ (INST_STATUS[h.status] || [0, h.status])[1] }}</Pill>
        </div>
      </div></div>
    <div class="note o" style="margin-bottom:10px"><Icon name="info" size="s" /><span>挂载完成后，还需要在主机内执行 <b class="mono" style="color:#97502c">mount</b>。首次使用请先格式化（会清空数据）。设备路径：<span class="mono" style="color:#97502c;font-size:var(--fs-label)">{{ attachDlg.row.filesystem_path }}</span></span></div>
  </template>
  <template #footer-left><span class="dim" style="font-size:var(--fs-body);display:inline-flex;gap:5px;align-items:center"><Icon name="refresh" size="xs" />提交后自动查询进度，直到挂载完成</span></template>
  <template #footer><button class="btn" @click="attachDlg.show = false">取消</button>
    <button class="btn p" :disabled="!attachDlg.linodeId" @click="doAttach"><Icon name="link" size="s" />{{ attachDlg.linodeId ? '挂载到 ' + linodeLabel(attachDlg.row.accountId, attachDlg.linodeId) : '挂载' }}</button></template>
</Modal>

<Modal :show="resizeDlg.show" title="扩容块存储" icon="expand" :width="500" :sub="resizeDlg.row ? resizeDlg.row.label + ' · 当前 ' + resizeDlg.row.size + ' GB' : ''" @close="resizeDlg.show = false">
  <template v-if="resizeDlg.row">
    <div class="field"><label>新容量（GB）</label>
      <div style="display:flex;gap:8px;align-items:center"><div style="width:180px"><Stepper v-model="resizeDlg.size" :min="resizeDlg.row.size + 1" :max="16384" :step="10" /></div>
        <button v-for="p in presets" :key="p.label" class="btn sm" @click="resizeDlg.size = Math.min(16384, p.fn(resizeDlg.row.size))">{{ p.label }}</button></div>
      <div class="hint">从 <b>{{ resizeDlg.row.size }} GB</b> 扩容到 <b style="color:var(--b1)">{{ resizeDlg.size }} GB</b>（+{{ resizeDlg.size - resizeDlg.row.size }} GB），费用按新容量计算</div></div>
    <div class="note o" style="margin-bottom:10px"><Icon name="alert" size="s" /><span>卷<b>只能扩大不能缩小</b>。扩容完成后，需要在主机内扩展文件系统，例如 <span class="mono" style="color:#97502c">resize2fs {{ resizeDlg.row.filesystem_path }}</span>{{ resizeDlg.row.linode_id ? '；部分情况下需要重启主机才能识别新容量' : '' }}。</span></div>
  </template>
  <template #footer><button class="btn" @click="resizeDlg.show = false">取消</button>
    <button class="btn p" :disabled="!resizeDlg.row || resizeDlg.size <= resizeDlg.row.size" @click="doResize"><Icon name="expand" size="s" />扩容到 {{ resizeDlg.size }} GB</button></template>
</Modal>

<DangerDialog :show="del.show" :title="'删除块存储 ' + (del.row?.label || '')" :subject="del.subject" :items="del.items" :confirm-name="del.row?.label" :busy="del.busy"
  @close="del.show = false" @confirm="doDelete" />`,
  setup(props) {
    const list = useResourceList({
      name: 'volumes',
      search: v => [v.label, v.linode_label, linodeLabel(v.accountId, v.linode_id), v.filesystem_path, v.region, regionName(v.region), ...(v.tags || []), v.accountName],
      active: () => props.active,
    });
    const modes = [{ value: 'account', label: '按账号' }, { value: 'region', label: '按地域' }, { value: 'attach', label: '按挂载状态' }];
    const items = computed(() => store.res.volumes.items);
    const attached = computed(() => items.value.filter(v => v.linode_id));
    const totalGB = computed(() => items.value.reduce((s, v) => s + (v.size || 0), 0));
    const attachedGB = computed(() => attached.value.reduce((s, v) => s + (v.size || 0), 0));
    const inProgress = computed(() => items.value.filter(v => v.status !== 'active' || ops[rowKey(v)]));
    const byAccount = computed(() => store.accounts.map(a => ({ label: a.name, value: items.value.filter(v => v.accountId === a.id).length, color: accountColor(a.id) })));
    const accountEmail = id => store.accounts.find(a => a.id === id)?.email || '';
    const hostName = v => linodeLabel(v.accountId, v.linode_id) || v.linode_label || `#${v.linode_id}`;
    const st = v => STATUS[v.status] || ['off', v.status];
    const transitioning = v => !!ops[rowKey(v)] || v.status !== 'active';
    const busy = v => transitioning(v) || !canWrite(v.accountId, 'volumes');
    const base = v => `/accounts/${v.accountId}/volumes/${v.id}`;
    const mountCmd = v => `mkdir -p /mnt/${v.label}\nmount ${v.filesystem_path} /mnt/${v.label}`;

    // ----- detail -----
    const showDetail = ref(false), selKey = ref(null);
    bindDrawer(showDetail);
    const d = computed(() => items.value.find(x => rowKey(x) === selKey.value) || null);
    const openDetail = row => { selKey.value = rowKey(row); showDetail.value = true; };

    // run an action, then poll the volume until done(v)
    async function run(row, opLabel, verb, fn, done, note) {
      if (!canWrite(row.accountId, 'volumes')) return toast.push({ type: 'warn', title: '无法操作', desc: READONLY_TIP });
      const k = rowKey(row), acc = row.accountId, id = row.id, label = row.label;
      ops[k] = { start: Date.now(), label: opLabel, note };
      const t = toast.push({ type: 'progress', title: `${label} 正在${verb}`, desc: '请求已提交，每 5 秒查询一次进度' });
      try {
        await fn();
        const ok = await pollUntil(() => api(base({ accountId: acc, id })), done, v => patchItem('volumes', acc, id, v));
        const secs = Math.round((Date.now() - ops[k].start) / 1000);
        if (ok) toast.update(t, { type: 'success', title: `${label} ${verb}完成`, desc: `用时 ${secs} 秒` });
        else toast.update(t, { type: 'warn', title: `${label} 仍在${verb}中`, desc: '超过 3 分钟未完成，请稍后刷新查看' });
      } catch (e) {
        toast.update(t, { type: 'error', title: `${label} ${verb}失败`, desc: e.message });
      } finally { delete ops[k]; }
    }

    // ----- attach -----
    const attachDlg = reactive({ show: false, row: null, linodeId: null });
    const candidates = computed(() => !attachDlg.row ? [] : store.res.instances.items.filter(i => i.accountId === attachDlg.row.accountId && i.region === attachDlg.row.region));
    const hostSelectable = h => INST_STABLE.includes(h.status);
    const volCount = h => { const n = items.value.filter(v => v.accountId === h.accountId && v.linode_id === h.id).length; return n ? `已挂载 ${n} 个卷` : '未挂载卷'; };
    function openAttach(row) {
      if (!canWrite(row.accountId, 'volumes')) return toast.push({ type: 'warn', title: '无法挂载', desc: READONLY_TIP });
      Object.assign(attachDlg, { show: true, row, linodeId: null });
    }
    function doAttach() {
      const { row, linodeId } = attachDlg;
      attachDlg.show = false;
      const host = linodeLabel(row.accountId, linodeId);
      run(row, '挂载中', '挂载', () => api(`${base(row)}/attach`, { method: 'POST', body: { linode_id: linodeId } }),
        v => v.linode_id === linodeId && v.status === 'active', `→ ${host}`);
    }
    async function detach(row, ev) {
      if (!await popconfirm(ev, { title: `卸载 ${row.label}？`, desc: `将从主机「${hostName(row)}」卸载。请先在主机内执行 umount，否则可能导致数据损坏。`, okText: '卸载', danger: true })) return;
      run(row, '卸载中', '卸载', () => api(`${base(row)}/detach`, { method: 'POST' }), v => !v.linode_id);
    }

    // ----- resize -----
    const resizeDlg = reactive({ show: false, row: null, size: 0 });
    const presets = [{ label: '+10', fn: s => s + 10 }, { label: '+50', fn: s => s + 50 }, { label: '+100', fn: s => s + 100 }, { label: '×2', fn: s => s * 2 }];
    function openResize(row) {
      if (!canWrite(row.accountId, 'volumes')) return toast.push({ type: 'warn', title: '无法扩容', desc: READONLY_TIP });
      Object.assign(resizeDlg, { show: true, row, size: row.size + 10 });
    }
    function doResize() {
      const { row, size } = resizeDlg;
      resizeDlg.show = false;
      run(row, '扩容中', '扩容', () => api(`${base(row)}/resize`, { method: 'POST', body: { size } }),
        v => v.size >= size && v.status === 'active', `${row.size} → ${size} GB`);
    }

    // ----- delete -----
    const del = reactive({ show: false, row: null, subject: null, items: [], busy: false });
    function askDelete(row) {
      if (!canWrite(row.accountId, 'volumes')) return toast.push({ type: 'warn', title: '无法删除', desc: READONLY_TIP });
      Object.assign(del, {
        show: true, row, busy: false,
        subject: { icon: 'disk', title: row.label, sub: `${row.size} GB · ${regionName(row.region)} · ${row.accountName}`, pill: { tone: 'off', text: '未挂载' } },
        items: [
          { tone: 'r', icon: 'x', html: `永久删除 <b>${row.size} GB</b> 卷及其中所有数据` },
          { tone: 'r', icon: 'alert', html: '块存储没有回收站，<b>删除后无法恢复</b>，请确认数据已备份' },
        ],
      });
    }
    async function doDelete() {
      const row = del.row; del.busy = true;
      try {
        await api(base(row), { method: 'DELETE' });
        toast.push({ type: 'success', title: `${row.label} 已删除`, desc: `${row.size} GB · ${regionName(row.region)}` });
        if (selKey.value === rowKey(row)) showDetail.value = false;
        removeItem('volumes', row.accountId, row.id);
        del.show = false;
      } catch (e) { toast.push({ type: 'error', title: '删除失败', desc: e.message }); }
      finally { del.busy = false; }
    }

    const diskIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6"/><path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/></svg>';
    return { list, modes, store, items, attached, totalGB, attachedGB, inProgress, byAccount, accountEmail, GRADS, STATUS, INST_STATUS, ops,
      hostName, st, transitioning, busy, mountCmd, showDetail, selKey, d, openDetail,
      attachDlg, candidates, hostSelectable, volCount, openAttach, doAttach, detach,
      resizeDlg, presets, openResize, doResize, del, askDelete, doDelete, diskIcon,
      hl, rowKey, elapsed, fmtDate, regionName, typeName, linodeLabel, canWrite, READONLY_TIP, copyText };
  },
};
