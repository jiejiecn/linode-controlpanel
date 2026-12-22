// Pure formatting helpers (no Vue) - shared by views and tests

export function fmtBytes(n) {
  const v = Number(n) || 0;
  const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let i = 0, x = v;
  while (x >= 1024 && i < u.length - 1) { x /= 1024; i++; }
  return `${i === 0 ? x : x.toFixed(x >= 100 ? 0 : x >= 10 ? 1 : 2)} ${u[i]}`;
}
// GB value (Linode quotas / account transfer) -> "1,840 GB" / "11.2 TB"
export function fmtGB(gb) {
  const v = Number(gb) || 0;
  return v >= 10000 ? `${(v / 1000).toFixed(1)} TB` : `${v.toLocaleString('en-US')} GB`;
}
export function fmtUSD(n) {
  const v = Number(n) || 0;
  return `${v < 0 ? '-' : ''}$${Math.abs(v).toFixed(2)}`;
}
export function fmtDur(s) {
  if (s == null) return '-';
  const pad = n => String(n).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}h${pad(Math.floor(s % 3600 / 60))}m` : s >= 60 ? `${Math.floor(s / 60)}m${pad(Math.round(s % 60))}s` : `${Math.round(s)}s`;
}
// Network transfer in decimal units (1 GB = 10^9 bytes, as Linode bills and reports quotas)
export function fmtTransfer(bytes) {
  const v = Number(bytes) || 0;
  if (v < 1e9) return `${Math.round(v / 1e6)} MB`;
  if (v < 1e12) return `${+(v / 1e9).toFixed(v < 1e11 ? 2 : 1)} GB`;
  return `${+(v / 1e12).toFixed(2)} TB`;
}
// Instance transfer: Linode returns used in BYTES and quota in GB (decimal GB, as billed)
export function transferUsage(usedBytes, quotaGB) {
  const usedGB = (Number(usedBytes) || 0) / 1e9;
  const q = Number(quotaGB) || 0;
  const rawPct = q ? usedGB / q * 100 : 0;
  return { usedGB, quotaGB: q, rawPct, pct: Math.min(100, rawPct), over: q > 0 && usedGB > q, overGB: q > 0 ? Math.max(0, usedGB - q) : 0 };
}
// Account transfer: everything in GB
export function accountTransfer(t) {
  if (!t) return null;
  const used = Number(t.used) || 0, quota = Number(t.quota) || 0;
  const rawPct = quota ? used / quota * 100 : 0;
  return { used, quota, billable: Number(t.billable) || 0, rawPct, pct: Math.min(100, rawPct) };
}
