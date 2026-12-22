// Generic grouping.
// mode: 'account' | 'region' | 'type' | 'attach'
// ctx: { meta, accounts, typeOf(item), typeLabel(key), linodeLabel(accountId, linodeId) }
export function groupItems(items, mode, ctx = {}) {
  const { meta = {}, accounts = [] } = ctx;
  const typeOf = ctx.typeOf || (i => i.type);
  const typeLabel = ctx.typeLabel || (k => meta.types?.[k] || k);

  let keyOf, labelOf;
  if (mode === 'region') {
    keyOf = i => i.region;
    labelOf = k => (ctx.regionLabel ? ctx.regionLabel(k) : meta.regions?.[k] || k);
  } else if (mode === 'type') {
    keyOf = typeOf;
    labelOf = typeLabel;
  } else if (mode === 'status') {
    // generic secondary grouping: ctx.statusOf(item) -> key, ctx.statusLabel(key) -> label, ctx.statusOrder: keys in display order
    keyOf = ctx.statusOf || (i => i.status);
    labelOf = k => (ctx.statusLabel ? ctx.statusLabel(k) : k);
  } else if (mode === 'attach') {
    keyOf = i => (i.linode_id ? `${i.accountId}:${i.linode_id}` : '__none__');
    labelOf = (k, i) => {
      if (k === '__none__') return '未挂载';
      const name = ctx.linodeLabel?.(i.accountId, i.linode_id) || i.linode_label || `#${i.linode_id}`;
      const acc = accounts.length > 1 && i.accountName ? `（${i.accountName}）` : '';
      return `已挂载到 ${name}${acc}`;
    };
  } else {
    keyOf = i => i.accountId;
    labelOf = (k, i) => i?.accountName || accounts.find(a => a.id === k)?.name || k;
  }

  const map = new Map();
  if (mode === 'account' || !mode) {
    for (const a of accounts) map.set(a.id, { key: a.id, label: a.name, error: a.error, items: [] });
  }
  for (const i of items) {
    const k = keyOf(i) ?? '__unknown__';
    if (!map.has(k)) map.set(k, { key: k, label: String(labelOf(k, i) ?? '未知'), items: [] });
    map.get(k).items.push(i);
  }
  const groups = [...map.values()];
  if (mode === 'status' && ctx.statusOrder) {
    const rank = k => { const i = ctx.statusOrder.indexOf(k); return i < 0 ? 999 : i; };
    groups.sort((a, b) => rank(a.key) - rank(b.key) || a.label.localeCompare(b.label, 'zh-CN'));
  } else if (mode === 'attach') {
    groups.sort((a, b) => (a.key === '__none__') - (b.key === '__none__') || a.label.localeCompare(b.label, 'zh-CN'));
  } else if (mode !== 'account' && mode) {
    groups.sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'));
  }
  return groups;
}

// Backward-compatible wrapper for instances
export function groupInstances(instances, mode, meta = {}, accounts = []) {
  return groupItems(instances, mode, { meta, accounts });
}

// Account errors only belong in the account view; surface them as a summary otherwise
export function accountErrors(accounts = []) {
  return accounts.filter(a => a.error);
}
