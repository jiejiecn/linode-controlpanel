// Pure helpers for the support ticket UI (no Vue imports, covered by tests).
export const TICKET_STATUS = {
  new: { label: '待处理', tone: 'warn', hint: '新提交，等待支持团队响应' },
  open: { label: '处理中', tone: 'info', hint: '支持团队正在处理' },
  closed: { label: '已关闭', tone: 'off', hint: '工单已关闭，仅供查看' },
};
export const TICKET_SEVERITY = {
  low: { label: '低', tone: 'off' },
  moderate: { label: '中', tone: 'info' },
  major: { label: '高', tone: 'bad' },
};
export const TICKET_STATUS_FILTERS = [
  { value: 'all', label: '全部' },
  { value: 'new', label: '待处理' },
  { value: 'open', label: '处理中' },
  { value: 'closed', label: '已关闭' },
];
export const ticketStatus = s => TICKET_STATUS[s] || { label: s || '未知', tone: 'off', hint: '' };
export const ticketSeverity = s => TICKET_SEVERITY[s] || TICKET_SEVERITY.moderate;
export const ticketUpdated = t => t.updated || t.created || '';
export const sortTickets = items => [...items].sort((a, b) => {
  const au = ticketUpdated(a), bu = ticketUpdated(b);
  return au < bu ? 1 : au > bu ? -1 : (b.id || 0) - (a.id || 0);
});
export const ticketStats = (items = []) => ({
  total: items.length,
  new: items.filter(t => t.status === 'new').length,
  open: items.filter(t => t.status === 'open').length,
  closed: items.filter(t => t.status === 'closed').length,
  active: items.filter(t => t.status === 'new' || t.status === 'open').length,
});
export function filterTickets(items, { status = 'all', accountId = null, keyword = '' } = {}) {
  const k = String(keyword || '').trim().toLowerCase();
  return sortTickets(items).filter(t => {
    if (status !== 'all' && t.status !== status) return false;
    if (accountId && t.accountId !== accountId) return false;
    if (!k) return true;
    return [t.id, '#' + t.id, t.summary, t.description, t.accountName, t.entity?.label].some(v => String(v ?? '').toLowerCase().includes(k));
  });
}
export const latestTicket = (items = []) => sortTickets(items)[0] || null;
export function ticketEntityText(t) {
  if (!t?.entity) return '';
  const type = ({ linode: '云主机', lke_cluster: 'Kubernetes', volume: '块存储', nodebalancer: '负载均衡', domain: '域名' })[t.entity.type] || t.entity.type || '资源';
  return t.entity.label ? `${type} · ${t.entity.label}` : type;
}
export const canReplyTicket = t => !!t && t.status !== 'closed';
export function ticketDescriptionPreview(text, max = 120) {
  const one = String(text || '').replace(/\s+/g, ' ').trim();
  return one.length > max ? one.slice(0, max - 1) + '…' : one;
}
