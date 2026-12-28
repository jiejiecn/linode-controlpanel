// Billing history helpers (pure, no Vue) - shared by the billing view and tests.
// Linode issues an invoice on the 1st of each month for the previous month's usage.
// Invoice dates are UTC strings without a zone ("2026-12-01T05:49:58"), so months are read
// straight from the string and never shifted into the browser's time zone.

const pad = n => String(n).padStart(2, '0');
export const invoiceMonth = inv => String(inv?.date || '').slice(0, 7);
export const invoiceDay = inv => String(inv?.date || '').slice(0, 10);
export function addMonths(m, k) {
  const [y, mo] = m.split('-').map(Number);
  const t = y * 12 + (mo - 1) + k;
  return `${Math.floor(t / 12)}-${pad(t % 12 + 1)}`;
}
export const prevMonth = m => addMonths(m, -1);
const EN_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const isEnglish = () => typeof window !== 'undefined' && window.LumI18n?.isEnglish;
export const monthLabel = m => isEnglish() ? EN_MONTHS[Number(m.slice(5)) - 1] : `${Number(m.slice(5))}月`;
export const monthLong = m => isEnglish() ? `${EN_MONTHS[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}` : `${m.slice(0, 4)} 年 ${Number(m.slice(5))} 月`;
const daysIn = m => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo, 0)).getUTCDate(); };

// The `n` invoice months ending with the current (UTC) month, oldest first
export function monthWindow(now = new Date(), n = 12) {
  const cur = `${now.getUTCFullYear()}-${pad(now.getUTCMonth() + 1)}`;
  return Array.from({ length: n }, (_, i) => addMonths(cur, i - n + 1));
}
// Usage period covered by an invoice issued in month m: the whole previous calendar month
export function periodOf(m) {
  const p = prevMonth(m);
  return { month: p, from: `${p}-01`, to: `${p}-${pad(daysIn(p))}` };
}
export const periodText = m => { const p = periodOf(m); return `${p.from.replace(/-/g, '/')} – ${p.to.replace(/-/g, '/')}`; };

// Per-month buckets for a list of invoices: null = no invoice that month, otherwise { total, invoices }
export function bucket(invoices, months) {
  return months.map(m => {
    const list = invoices.filter(i => invoiceMonth(i) === m);
    return list.length ? { total: round2(list.reduce((s, i) => s + (Number(i.total) || 0), 0)), invoices: list } : null;
  });
}
export const round2 = v => Math.round(v * 100) / 100;
// "$1,254.29" / "-$60.00"; digits = 0 for axis and compact cells
export function money(v, digits = 2) {
  const n = Number(v) || 0;
  const s = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `${n < 0 && Math.abs(n) >= (digits ? 0.005 : 0.5) ? '-' : ''}$${s}`;
}
// Relative change in %; null when there is nothing to compare with
export const pctChange = (cur, prev) => (prev ? (cur - prev) / Math.abs(prev) * 100 : null);

// Everything the page shows for a set of accounts over the window.
// invoices: flat list with accountId; months: monthWindow(); accountIds: accounts to include
export function billingSummary(invoices, months, accountIds) {
  const ext = [prevMonth(months[0]), ...months]; // one extra month so the first bar also has a month-over-month change
  const byAccount = {};
  for (const id of accountIds) byAccount[id] = bucket(invoices.filter(i => i.accountId === id), ext);
  const totals = ext.map((_, k) => {
    const cells = accountIds.map(id => byAccount[id][k]).filter(Boolean);
    return cells.length ? round2(cells.reduce((s, c) => s + c.total, 0)) : null;
  });
  const cur = totals.slice(1);
  const withData = cur.map((t, i) => (t == null ? -1 : i)).filter(i => i >= 0);
  const sum = round2(cur.reduce((s, t) => s + (t || 0), 0));
  const last = withData.length ? withData[withData.length - 1] : -1;
  const accTotals = Object.fromEntries(accountIds.map(id => [id, round2(byAccount[id].slice(1).reduce((s, c) => s + (c?.total || 0), 0))]));
  return {
    months,
    byAccount: Object.fromEntries(accountIds.map(id => [id, byAccount[id].slice(1)])),
    totals: cur, // per month, null = no invoice from any included account
    change: cur.map((t, i) => (t == null ? null : pctChange(t, totals[i]))), // vs the previous month
    sum, count: withData.length, invoiceCount: invoices.filter(i => accountIds.includes(i.accountId) && months.includes(invoiceMonth(i))).length,
    avg: withData.length ? round2(sum / withData.length) : 0,
    max: Math.max(0, ...cur.map(t => t || 0)),
    min: withData.length ? Math.min(...withData.map(i => cur[i])) : 0,
    last, // index of the latest month with an invoice, -1 if none
    accTotals,
  };
}

// Axis scale with "nice" steps: 1, 2, 2.5, 5 x 10^n
export function niceScale(max, maxTicks = 5) {
  if (!(max > 0)) return { top: 1, step: 0.25 };
  const raw = max / maxTicks;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map(x => x * mag).find(s => max / s <= maxTicks) || 10 * mag;
  return { top: Math.ceil(max / step - 1e-9) * step, step };
}

// ---------- invoice items ----------
// Invoice items carry no type field; the category comes from the label, e.g.
//   "Dedicated 4GB - api (106214444)", "RTX4000 Ada x2 Medium - gpu (93873895)", "Storage Volume - data (7896913) - 10 GiB",
//   "Backup Service - Linode 4GB - web (59177338)", "LKE Standard Availability - k8s (319987)", "Network Transfer (94109596)",
//   "Object Storage", "Images Storage", "VPC - vpc (141014)", "Promotion Credits"
// Order matters: backups and GPU plans mention plan names too.
export const CATEGORIES = [
  { key: 'credit', label: '优惠抵扣', color: '#1c946b', icon: 'check', test: l => /credit|promotion|coupon|discount/i.test(l) },
  { key: 'backup', label: '备份', color: '#3e9382', icon: 'reboot', test: l => /^backup/i.test(l) },
  { key: 'gpu', label: 'GPU 主机', color: '#c48d74', icon: 'cpu', test: l => /\b(RTX|GPU)/i.test(l) },
  { key: 'lke', label: 'Kubernetes', color: '#5d8ca8', icon: 'k8s', test: l => /^(LKE|Kubernetes)/i.test(l) },
  { key: 'volume', label: '块存储', color: '#6c95af', icon: 'disk', test: l => /^(Storage Volume|Block Storage|Volume)/i.test(l) },
  { key: 'nodebalancer', label: '负载均衡', color: '#d9884f', icon: 'lb', test: l => /^NodeBalancer/i.test(l) },
  { key: 'transfer', label: '流量', color: '#d5533a', icon: 'activity', test: l => /transfer/i.test(l) },
  { key: 'objstorage', label: '对象存储', color: '#6e877a', icon: 'layers', test: l => /^Object Storage/i.test(l) },
  { key: 'images', label: '镜像', color: '#c28a6e', icon: 'image', test: l => /^Images?\b/i.test(l) },
  { key: 'network', label: 'VPC / 网络', color: '#4c7a94', icon: 'network', test: l => /^(VPC|IPv4|IPv6|Additional IP|IP Address|Firewall)/i.test(l) },
  { key: 'compute', label: '云主机', color: '#263d32', icon: 'server', test: l => /^(Linode|Nanode|Dedicated|Premium|High Memory|Shared|G\d+ |Standard)/i.test(l) },
  { key: 'other', label: '其他', color: '#9eb2a7', icon: 'info', test: () => true },
];
export const categoryOf = label => CATEGORIES.find(c => c.test(String(label || '')));
export const itemAmount = it => Number(it.total ?? it.amount) || 0;

// Group items by category; credits stay out of the share bars (they are negative)
export function summarizeItems(items = []) {
  const groups = CATEGORIES.map(c => {
    const list = items.filter(it => categoryOf(it.label).key === c.key).sort((a, b) => itemAmount(b) - itemAmount(a));
    return { key: c.key, label: c.label, color: c.color, icon: c.icon, items: list, total: round2(list.reduce((s, it) => s + itemAmount(it), 0)) };
  }).filter(g => g.items.length);
  const positive = round2(groups.filter(g => g.total > 0).reduce((s, g) => s + g.total, 0));
  return {
    groups: groups.sort((a, b) => (a.key === 'credit') - (b.key === 'credit') || b.total - a.total),
    positive, // sum of the positive categories (base for share %)
    credit: round2(groups.filter(g => g.total < 0).reduce((s, g) => s + g.total, 0)),
    count: items.length,
  };
}
// "189 小时 × $0.054" style usage text for an item
export function usageText(it) {
  const q = it.quantity, u = Number(it.unit_price);
  if (q == null || q === '' || !Number.isFinite(u)) return '';
  const unit = isEnglish() ? 'hours' : '小时';
  return `${Number(q).toLocaleString('en-US')} ${it.type === 'hourly' ? unit : ''} × $${u}`.replace(/\s+×/, ' ×');
}

// ---------- CSV ----------
const cell = v => { const s = String(v ?? ''); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
// BOM so Excel opens Chinese headers correctly
export const toCsv = rows => '\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
