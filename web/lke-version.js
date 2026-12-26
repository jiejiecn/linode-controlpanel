// LKE 版本与 Dashboard 地址的纯函数（无 Vue / DOM 依赖，便于 node:test 单测）。
//
// 控制平面 API 只返回 major.minor（例如 1.37），节点池版本从节点镜像中提取，
// 可能带 patch（例如 1.37.1）。判断“待回收”只比较 major.minor：只有节点池
// 次版本低于控制平面才算旧版本；patch 差异、mixed、空值和无法解析的值都不提示。

export function parseK8sVersion(raw) {
  const s = String(raw ?? '').trim().replace(/^v/i, '');
  const m = /^(\d+)\.(\d+)(?:\.(\d+))?(?:[-+].*)?$/.exec(s);
  if (!m) return null;
  return { major: Number(m[1]), minor: Number(m[2]), patch: m[3] === undefined ? null : Number(m[3]) };
}

export function k8sMinor(raw) {
  const v = parseK8sVersion(raw);
  return v ? `${v.major}.${v.minor}` : '';
}

// 只比较 major.minor；任一侧无法解析时返回 0（按“无法判断”处理，避免误报待回收）。
export function compareK8sMinor(a, b) {
  const va = parseK8sVersion(a), vb = parseK8sVersion(b);
  if (!va || !vb) return 0;
  return Math.sign((va.major - vb.major) || (va.minor - vb.minor));
}

export function isPoolVersionOutdated(poolVersion, controlVersion) {
  if (String(poolVersion ?? '').trim().toLowerCase() === 'mixed') return false;
  return compareK8sMinor(poolVersion, controlVersion) < 0;
}

// 节点池版本展示：mixed 保留原文，其余带 v 前缀（缺省回退控制平面版本）。
export function formatPoolVersion(poolVersion, fallbackVersion) {
  const raw = String(poolVersion ?? '').trim();
  if (raw.toLowerCase() === 'mixed') return 'mixed';
  return 'v' + (raw || String(fallbackVersion ?? '').trim() || '—');
}

// Dashboard API 只允许打开绝对 http(s) 地址；空值、相对地址、javascript: 等一律拒绝。
export function normalizeDashboardUrl(raw) {
  if (typeof raw !== 'string') return '';
  const s = raw.trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:' ? s : '';
  } catch { return ''; }
}
