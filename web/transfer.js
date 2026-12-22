// Pure helpers for the "流量使用" page (no Vue; unit-tested)

// Billing cycle = the calendar month in UTC
export function cycleOf(now = new Date()) {
  const y = now.getUTCFullYear(), m = now.getUTCMonth();
  const start = Date.UTC(y, m, 1), end = Date.UTC(y, m + 1, 1);
  const hours = (end - start) / 3600_000, elapsed = Math.max(0, (now.getTime() - start) / 3600_000);
  const left = Math.max(0, hours - elapsed);
  return {
    month: `${y}-${String(m + 1).padStart(2, '0')}`, hours, elapsed, frac: Math.min(1, elapsed / hours),
    daysLeft: Math.floor(left / 24), hoursLeft: Math.floor(left % 24),
  };
}
// Linear projection is too noisy in the first days of the month
export const MIN_PROJ_HOURS = 72;

// Add projection, cost and status to a pool { used, quota, billable, price } (GB)
export function poolView(p, cyc) {
  const proj = cyc.elapsed >= MIN_PROJ_HOURS && cyc.frac > 0 ? Math.round(p.used / cyc.frac) : null;
  const projOver = proj == null ? null : Math.max(0, proj - p.quota, p.billable);
  const status = p.billable > 0 ? 'over' : projOver > 0 ? 'warn' : 'ok';
  return {
    ...p, proj, projOver, cost: round2(p.billable * p.price),
    projCost: projOver == null ? null : round2(projOver * p.price), status,
    pct: p.quota ? p.used / p.quota * 100 : (p.used ? 100 : 0),
  };
}
export const round2 = v => Math.round(v * 100) / 100;
// overall status of an account from its pools
export const accountStatus = pools => (pools.some(p => p.status === 'over') ? 'over' : pools.some(p => p.status === 'warn') ? 'warn' : 'ok');
export const STATUS = { over: ['err', '已超额'], warn: ['warn', '预计超额'], ok: ['ok', '正常'] };

export const KINDS = [
  { key: 'inst', label: '云主机', icon: 'server', color: '#5a7f93', unit: '台' },
  { key: 'obj', label: '对象存储', icon: 'image', color: '#3e9382', unit: '个存储桶' },
  { key: 'nb', label: '负载均衡', icon: 'lb', color: '#d9884f', unit: '个' },
];
// Where a pool's usage comes from, by resource kind. Usage the resources do not explain
// (deleted resources, rounding to whole GB) becomes "其他" when it is noticeable.
export function composition(p) {
  const rows = KINDS.map(k => ({ ...k, count: p.groups?.[k.key]?.count || 0, used: p.groups?.[k.key]?.used || 0 }))
    .filter(r => r.count > 0 || r.used > 0);
  const known = rows.reduce((s, r) => s + r.used, 0);
  const rest = p.used - known;
  if (rest >= 1 && rest > p.used * 0.02) rows.push({ key: 'other', label: '其他', icon: 'layers', color: '#9eb2a7', count: 0, unit: '', used: rest, note: '已删除的资源等' });
  const total = Math.max(p.used, rows.reduce((s, r) => s + r.used, 0));
  return rows.map(r => ({ ...r, share: total ? r.used / total * 100 : 0 }));
}

// GB -> "590 GB" / "12.34 TB" (Linode quotas use 1 TB = 1000 GB)
export function fmtGB(v) {
  if (v == null || Number.isNaN(v)) return '—';
  if (Math.abs(v) >= 1000) return Number((v / 1000).toFixed(Math.abs(v) >= 100000 ? 0 : 2)).toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' TB';
  if (v > 0 && v < 1) return '< 1 GB';
  return Math.round(v).toLocaleString('en-US') + ' GB';
}
export const priceText = p => `$${Number(p).toString()}/GB`;

// Sum the history of several accounts into stacked series
// hist: { months, items: [{ accountId, pools: { id: number[] }, overage: number[] }] }
export function historySeries(hist, ids, by = 'account') {
  const items = (hist?.items || []).filter(x => ids.includes(x.accountId) && !x.error);
  const n = hist?.months?.length || 0;
  const zero = () => Array.from({ length: n }, () => 0);
  const overage = zero();
  for (const x of items) (x.overage || []).forEach((v, i) => { overage[i] = round2(overage[i] + v); });
  let series;
  if (by === 'account') {
    series = items.map(x => {
      const vals = zero();
      for (const arr of Object.values(x.pools || {})) arr.forEach((v, i) => { vals[i] += v; });
      return { id: x.accountId, values: vals };
    });
  } else {
    const pools = {};
    for (const x of items) for (const [id, arr] of Object.entries(x.pools || {})) {
      const t = (pools[id] ||= zero());
      arr.forEach((v, i) => { t[i] += v; });
    }
    series = Object.entries(pools).sort(([a], [b]) => (a === 'global' ? -1 : b === 'global' ? 1 : a < b ? -1 : 1)).map(([id, values]) => ({ id, values }));
  }
  return { series, overage };
}
