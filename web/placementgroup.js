// Shared browser-side helpers for placement groups. No Vue imports: unit-testable.

// [short, long explanation]
export const PG_TYPE = {
  'anti_affinity:local': ['反亲和', '成员分散到不同宿主机，单台宿主机故障只影响一台主机'],
  'affinity:local': ['亲和', '成员集中到同一宿主机，主机之间延迟最低'],
};
export const PG_POLICY = {
  strict: ['严格', 'b', '不满足规则的主机不能加入群组'],
  flexible: ['宽松', '', '允许暂时不满足规则，之后自动迁移以恢复合规'],
};
export const PG_CREATE_TYPE = 'anti_affinity:local';
export const PG_LABEL_MAX = 255;

export const pgTypeShort = t => PG_TYPE[t]?.[0] || t || '-';
export const pgPolicyOf = p => PG_POLICY[p] || [p || '-', '', ''];

/** Mirrors the server-side Linode label rules for immediate form feedback. */
export function pgLabelProblem(value) {
  const s = String(value == null ? '' : value).trim();
  if (!s) return '请填写置放群组名称';
  if (s.length > PG_LABEL_MAX) return `名称不能超过 ${PG_LABEL_MAX} 个字符`;
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/.test(s)) return '名称必须以字母或数字开头和结尾，仅可包含字母、数字、-、_、.';
  return null;
}

/** Resolve a policy's max member count from GET /regions limits, falling back to docs defaults. */
export function pgLimitFor(region, policy) {
  const limits = region?.limits || {};
  const n = Number(policy === 'strict' ? limits.strict : limits.flexible);
  if (Number.isInteger(n) && n > 0) return n;
  return policy === 'strict' ? 5 : 250;
}

/** Pick a sensible default region: prefer one with an instance not yet in any group. */
export function pgInitialRegion(regions = [], instances = []) {
  const preferred = regions.find(r => instances.some(i => i.region === r.id && !i.placementGroup));
  return (preferred || regions[0])?.id || '';
}
