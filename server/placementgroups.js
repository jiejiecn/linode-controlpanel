// Placement group writes for LUMEN.
//
// Linode API constraints (as of the current v4 docs):
//   * POST   /placement/groups              creates label, region, type, policy
//   * PUT    /placement/groups/{id}         changes label only
//   * POST   /placement/groups/{id}/assign  adds Linodes
//   * POST   /placement/groups/{id}/unassign removes Linodes
//   * only anti_affinity:local is creatable; policy/region/type cannot be edited
//   * a Linode can belong to only one placement group
//
// Creation with initial members and edits are multi-request operations. The service
// keeps the requests in a deliberate order and reports each step's real outcome, so
// the UI never turns a partial failure into a fake full success.
import { fetchAll, linodeFetch, LinodeError, scopeAllows } from './linode.js';
import { REGION_CATALOG } from './boot.js';

export const PG_CREATE_TYPE = 'anti_affinity:local';
export const PG_CREATE_TYPES = [PG_CREATE_TYPE];
export const PG_POLICIES = ['strict', 'flexible'];
export const PG_DEFAULT_LIMITS = { strict: 5, flexible: 250 };
export const PG_LABEL_MAX = 255;
const PG_LABEL_RE = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/;

/** Validate a placement group label against Linode's documented constraints. */
export function validatePlacementLabel(value) {
  const s = String(value == null ? '' : value).trim();
  if (!s) return '请填写置放群组名称';
  if (s.length > PG_LABEL_MAX) return `名称不能超过 ${PG_LABEL_MAX} 个字符`;
  if (!PG_LABEL_RE.test(s)) return '名称必须以字母或数字开头和结尾，仅可包含字母、数字、-、_、.';
  return null;
}

/** Normalise a list of Linode IDs, retaining their input order and removing duplicates. */
export function normalizeIdList(raw) {
  const ids = [];
  const invalid = [];
  if (!Array.isArray(raw)) return { ids, invalid };
  for (const item of raw) {
    const n = Number(item);
    if (!Number.isInteger(n) || n <= 0) { invalid.push(item); continue; }
    if (!ids.includes(n)) ids.push(n);
  }
  return { ids, invalid };
}

/** Maximum members for a policy, respecting a region's optional placement_group_limits. */
export function policyLimit(policy, regionLimits = {}) {
  const strict = Number(regionLimits?.maximum_linodes_per_pg);
  const flexible = Number(regionLimits?.maximum_linodes_per_flexible_pg);
  if (policy === 'strict') return Number.isInteger(strict) && strict > 0 ? strict : PG_DEFAULT_LIMITS.strict;
  if (policy === 'flexible') return Number.isInteger(flexible) && flexible > 0 ? flexible : PG_DEFAULT_LIMITS.flexible;
  return 0;
}

function hasPlacementCapability(caps) {
  return (caps || []).some(c => /^placement groups?$/i.test(String(c || '')));
}

/** Supported regions from getMeta(), with policy limits resolved from the region payload. */
export function placementRegions(meta = {}) {
  const rawRegions = meta.regions || {};
  const caps = meta.regionCaps || {};
  const rawLimits = meta.placementGroupLimits || {};
  return Object.keys(rawRegions)
    .filter(id => hasPlacementCapability(caps[id]) || rawLimits[id] != null)
    .map(id => ({
      id,
      label: REGION_CATALOG[id]?.label || rawRegions[id] || id,
      rawLabel: rawRegions[id] || id,
      limits: {
        strict: policyLimit('strict', rawLimits[id]),
        flexible: policyLimit('flexible', rawLimits[id]),
      },
      preferred: REGION_CATALOG[id]?.preferred ?? 99,
    }))
    .sort((a, b) => a.preferred - b.preferred || a.id.localeCompare(b.id));
}

function slimInstance(i, group) {
  return {
    id: i.id,
    label: i.label || `#${i.id}`,
    region: i.region || '',
    type: i.type || '',
    status: i.status || '',
    ipv4: (i.ipv4 || []).map(x => String(x).split('/')[0]),
    tags: Array.isArray(i.tags) ? i.tags : [],
    placementGroup: group ? { id: group.id, label: group.label } : null,
  };
}

function annotateGroup(group, account) {
  return {
    ...group,
    members: Array.isArray(group?.members) ? group.members : [],
    accountId: account.id,
    accountName: account.name,
  };
}

function membershipMap(groups = []) {
  const map = new Map();
  for (const group of groups) {
    for (const m of group.members || []) map.set(String(m.linode_id), group);
  }
  return map;
}

function failFromApi(e, prefix) {
  return new LinodeError(e?.status && e.status >= 400 && e.status < 500 ? e.status : 502, `${prefix}：${e?.message || e}`);
}

/**
 * @param {{ loadAccounts: () => any[], getMeta: () => Promise<any> }} deps
 */
export function createPlacementGroupService({ loadAccounts, getMeta }) {
  function accountFor(accountId) {
    const account = loadAccounts().find(a => a.id === accountId);
    if (!account) throw new LinodeError(404, '账号不存在');
    return account;
  }

  function requireWrite(account) {
    if (!scopeAllows(account.scopes, 'linodes', 'read_write')) {
      throw new LinodeError(403, '该账号的 Token 没有云主机（Linodes）的读写权限，无法创建或编辑置放群组');
    }
  }

  async function readResources(account) {
    const [instancesRes, groupsRes] = await Promise.allSettled([
      fetchAll(account.token, '/linode/instances'),
      fetchAll(account.token, '/placement/groups'),
    ]);
    const errors = [];
    let instances = [], groups = [];
    if (instancesRes.status === 'fulfilled') instances = instancesRes.value;
    else {
      const e = instancesRes.reason;
      errors.push({ resource: 'instances', message: (e?.status === 401 || e?.status === 403) ? '无法读取该账号的云主机列表，请检查 Token 权限' : `读取云主机失败：${e?.message || e}` });
    }
    if (groupsRes.status === 'fulfilled') groups = groupsRes.value;
    else {
      const e = groupsRes.reason;
      errors.push({ resource: 'placementGroups', message: (e?.status === 401 || e?.status === 403) ? '无法读取该账号的置放群组，请检查 Token 权限' : `读取置放群组失败：${e?.message || e}` });
    }
    return { instances, groups, errors };
  }

  async function freshGroup(account, id) {
    try { return await linodeFetch(account.token, `/placement/groups/${encodeURIComponent(id)}`); }
    catch { return null; }
  }

  /** Options for create / edit workbenches. Includes every instance with its current group. */
  async function options(accountId, groupId = '') {
    const account = accountFor(String(accountId || ''));
    const meta = await getMeta();
    const regions = placementRegions(meta);
    const { instances, groups, errors } = await readResources(account);
    let target = null;
    if (groupId) {
      const groupErr = errors.find(e => e.resource === 'placementGroups');
      if (groupErr) throw new LinodeError(502, groupErr.message);
      target = groups.find(g => String(g.id) === String(groupId)) || null;
      if (!target) throw new LinodeError(404, '置放群组不存在或已被删除');
    }
    const membership = membershipMap(groups);
    return {
      account: { id: account.id, name: account.name, email: account.email || '' },
      regions,
      instances: instances.map(i => slimInstance(i, membership.get(String(i.id)) || null)),
      can: { write: scopeAllows(account.scopes, 'linodes', 'read_write') },
      errors,
      group: target ? annotateGroup(target, account) : null,
    };
  }

  /** Create a group and, when initial members were chosen, assign them in a second call. */
  async function create(body = {}) {
    const account = accountFor(String(body.accountId || ''));
    requireWrite(account);
    const label = String(body.label == null ? '' : body.label).trim();
    const regionId = String(body.region || '');
    const policy = String(body.policy ?? body.placement_group_policy ?? '');
    const requestedType = body.type ?? body.placementGroupType ?? body.placement_group_type ?? PG_CREATE_TYPE;
    const formErrors = [];
    const labelErr = validatePlacementLabel(label);
    if (labelErr) formErrors.push(labelErr);
    if (!PG_POLICIES.includes(policy)) formErrors.push('请选择有效的成员加入策略（strict 或 flexible）');
    if (!PG_CREATE_TYPES.includes(requestedType)) formErrors.push('当前仅支持反亲和类型（anti_affinity:local）');
    const memberIds = normalizeIdList(body.memberIds ?? body.linodes ?? []);
    if (memberIds.invalid.length) formErrors.push('成员主机 ID 无效');

    const meta = await getMeta();
    const regions = placementRegions(meta);
    const region = regions.find(r => r.id === regionId);
    if (!region) formErrors.push(regionId ? '所选地域不支持置放群组或不存在' : '请选择地域');
    const limit = policyLimit(policy, region ? {
      maximum_linodes_per_pg: region.limits.strict,
      maximum_linodes_per_flexible_pg: region.limits.flexible,
    } : {});
    if (region && PG_POLICIES.includes(policy) && memberIds.ids.length > limit) formErrors.push(`${policy === 'strict' ? '严格' : '宽松'}策略每组最多 ${limit} 台成员，当前选择了 ${memberIds.ids.length} 台`);
    if (formErrors.length) throw new LinodeError(400, formErrors.join('；'));

    const ctx = await readResources(account);
    if (ctx.errors.length) throw new LinodeError(502, ctx.errors.map(e => e.message).join('；'));
    const validation = [];
    if (ctx.groups.some(g => String(g.label || '').toLowerCase() === label.toLowerCase())) validation.push(`名称「${label}」在该账号下已存在，请换一个名称`);
    const membership = membershipMap(ctx.groups);
    for (const id of memberIds.ids) {
      const inst = ctx.instances.find(i => Number(i.id) === id);
      if (!inst) { validation.push(`主机不存在（ID ${id}）`); continue; }
      if (inst.region !== regionId) validation.push(`主机「${inst.label}」不在所选地域`);
      const existing = membership.get(String(id));
      if (existing) validation.push(`主机「${inst.label}」已属于置放群组「${existing.label}」，每台主机只能加入一个群组`);
    }
    if (validation.length) throw new LinodeError(400, validation.join('；'));

    const createBody = { label, region: regionId, placement_group_type: PG_CREATE_TYPE, placement_group_policy: policy };
    let group;
    try { group = await linodeFetch(account.token, '/placement/groups', { method: 'POST', body: createBody }); }
    catch (e) { throw failFromApi(e, '创建置放群组失败'); }
    if (!group?.id) throw new LinodeError(502, 'Linode 未返回新建的置放群组 ID');

    const steps = [{ key: 'create', label: '创建群组', ok: true, message: null }];
    let latest = group;
    if (memberIds.ids.length) {
      try {
        latest = await linodeFetch(account.token, `/placement/groups/${encodeURIComponent(group.id)}/assign`, { method: 'POST', body: { linodes: memberIds.ids } });
        steps.push({ key: 'assign', label: '加入初始成员', ok: true, message: null, count: memberIds.ids.length });
        return { ok: true, partial: false, groupCreated: true, group: annotateGroup(latest, account), steps, errors: [] };
      } catch (e) {
        const msg = e?.message || String(e);
        steps.push({ key: 'assign', label: '加入初始成员', ok: false, message: msg, count: memberIds.ids.length });
        latest = (await freshGroup(account, group.id)) || latest;
        // The API may have applied some part of the batch before returning an error;
        // always return what actually exists now.
        return {
          ok: false, partial: true, groupCreated: true, group: annotateGroup(latest, account), steps,
          errors: [`置放群组已创建，但初始成员未全部加入：${msg}`],
        };
      }
    }
    return { ok: true, partial: false, groupCreated: true, group: annotateGroup(latest, account), steps, errors: [] };
  }

  /** Change label and/or membership. Only label plus assign/unassign are supported by Linode. */
  async function update(accountId, groupId, body = {}) {
    const account = accountFor(String(accountId || ''));
    requireWrite(account);
    const ctx = await readResources(account);
    if (ctx.errors.length) throw new LinodeError(502, ctx.errors.map(e => e.message).join('；'));
    const current = ctx.groups.find(g => String(g.id) === String(groupId));
    if (!current) throw new LinodeError(404, '置放群组不存在或已被删除');

    const locked = [];
    if (body.region !== undefined && String(body.region) !== current.region) locked.push('地域');
    if (body.policy !== undefined && String(body.policy) !== current.placement_group_policy) locked.push('策略');
    if (body.placement_group_policy !== undefined && String(body.placement_group_policy) !== current.placement_group_policy) locked.push('策略');
    const incomingType = body.placementGroupType ?? body.type ?? body.placement_group_type;
    if (incomingType !== undefined && String(incomingType) !== current.placement_group_type) locked.push('类型');
    if (locked.length) throw new LinodeError(400, `以下字段创建后不可更改：${[...new Set(locked)].join('、')}`);

    const label = body.label === undefined ? current.label : String(body.label == null ? '' : body.label).trim();
    const validation = [];
    const labelErr = validatePlacementLabel(label);
    if (labelErr) validation.push(labelErr);
    if (label.toLowerCase() !== String(current.label).toLowerCase()
      && ctx.groups.some(g => String(g.id) !== String(current.id) && String(g.label || '').toLowerCase() === label.toLowerCase())) {
      validation.push(`名称「${label}」在该账号下已存在，请换一个名称`);
    }

    const removes = normalizeIdList(body.removeMemberIds ?? []);
    const adds = normalizeIdList(body.addMemberIds ?? []);
    if (removes.invalid.length || adds.invalid.length) validation.push('成员主机 ID 无效');
    const currentMemberIds = new Set((current.members || []).map(m => Number(m.linode_id)));
    for (const id of removes.ids) {
      if (!currentMemberIds.has(id)) validation.push(`待移出的主机 #${id} 不在当前群组中，请刷新后重试`);
    }
    const membership = membershipMap(ctx.groups);
    for (const id of adds.ids) {
      const inst = ctx.instances.find(i => Number(i.id) === id);
      if (!inst) { validation.push(`主机不存在（ID ${id}）`); continue; }
      if (inst.region !== current.region) validation.push(`主机「${inst.label}」不在群组所在地域`);
      if (currentMemberIds.has(id)) validation.push(`主机「${inst.label}」已在当前群组中`);
      else {
        const existing = membership.get(String(id));
        if (existing) validation.push(`主机「${inst.label}」已属于置放群组「${existing.label}」，每台主机只能加入一个群组`);
      }
    }
    const meta = await getMeta();
    const region = placementRegions(meta).find(r => r.id === current.region);
    const limit = policyLimit(current.placement_group_policy, region ? {
      maximum_linodes_per_pg: region.limits.strict,
      maximum_linodes_per_flexible_pg: region.limits.flexible,
    } : {});
    const finalCount = currentMemberIds.size - removes.ids.length + adds.ids.length;
    if (finalCount > limit) validation.push(`${current.placement_group_policy === 'strict' ? '严格' : '宽松'}策略每组最多 ${limit} 台成员，保存后为 ${finalCount} 台`);
    if (validation.length) throw new LinodeError(400, validation.join('；'));

    const steps = [];
    let latest = current;
    let success = 0;
    async function step(key, stepLabel, fn) {
      try {
        const updated = await fn();
        if (updated?.id) latest = updated;
        steps.push({ key, label: stepLabel, ok: true, message: null });
        success++;
        return true;
      } catch (e) {
        steps.push({ key, label: stepLabel, ok: false, message: e?.message || String(e) });
        return false;
      }
    }
    const base = `/placement/groups/${encodeURIComponent(current.id)}`;

    if (label !== current.label) {
      const ok = await step('label', '更新名称', () => linodeFetch(account.token, base, { method: 'PUT', body: { label } }));
      if (!ok) {
        latest = (await freshGroup(account, current.id)) || latest;
        return { ok: false, partial: false, group: annotateGroup(latest, account), steps, errors: steps.filter(s => !s.ok).map(s => s.message) };
      }
    }
    if (removes.ids.length) {
      const ok = await step('unassign', '移出成员', () => linodeFetch(account.token, `${base}/unassign`, { method: 'POST', body: { linodes: removes.ids } }));
      if (!ok) {
        latest = (await freshGroup(account, current.id)) || latest;
        return { ok: false, partial: success > 0, group: annotateGroup(latest, account), steps, errors: steps.filter(s => !s.ok).map(s => s.message) };
      }
    }
    if (adds.ids.length) {
      const ok = await step('assign', '加入成员', () => linodeFetch(account.token, `${base}/assign`, { method: 'POST', body: { linodes: adds.ids } }));
      if (!ok) {
        latest = (await freshGroup(account, current.id)) || latest;
        return { ok: false, partial: success > 0, group: annotateGroup(latest, account), steps, errors: steps.filter(s => !s.ok).map(s => s.message) };
      }
    }
    return { ok: true, partial: false, group: annotateGroup(latest, account), steps, errors: [] };
  }

  return { options, create, update };
}
