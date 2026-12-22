// Support ticket normalization and validation shared by the proxy routes and tests.
export const TICKET_STATUSES = ['new', 'open', 'closed'];
export const TICKET_SEVERITIES = ['low', 'moderate', 'major'];

export function normalizeSeverity(value) {
  if (typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value))) {
    return ({ 1: 'major', 2: 'moderate', 3: 'low' })[Number(value)] || 'moderate';
  }
  return TICKET_SEVERITIES.includes(value) ? value : 'moderate';
}
export function severityNumber(value) {
  return ({ major: 1, moderate: 2, low: 3 })[normalizeSeverity(value)];
}
export function slimTicket(t = {}) {
  const e = t.entity && typeof t.entity === 'object' ? t.entity : null;
  return {
    id: t.id,
    summary: t.summary || '',
    status: TICKET_STATUSES.includes(t.status) ? t.status : 'open',
    severity: normalizeSeverity(t.severity),
    description: t.description || '',
    entity: e ? { id: e.id ?? null, type: e.type || null, label: e.label || '', url: e.url || null } : null,
    created: t.created || null,
    updated: t.updated || null,
    closed: t.closed || null,
    opened_by: t.opened_by || null,
    attachments: Array.isArray(t.attachments) ? t.attachments.length : 0,
  };
}
export function slimReply(r = {}) {
  return { id: r.id, description: r.description || '', created: r.created || null, created_by: r.created_by || '' };
}
export function validateTicketInput(body = {}) {
  const summary = String(body.summary || '').trim();
  const description = String(body.description || '').trim();
  if (!summary) return '请填写工单主题';
  if (summary.length > 255) return '工单主题不能超过 255 个字符';
  if (!description) return '请填写问题描述';
  if (description.length > 65000) return '问题描述过长（最多 65000 个字符）';
  if (body.severity !== undefined && !TICKET_SEVERITIES.includes(normalizeSeverity(body.severity))) return '优先级无效';
  return null;
}
export function ticketCreateBody(body = {}) {
  return {
    summary: String(body.summary || '').trim(),
    description: String(body.description || '').trim(),
    // Linode accepts numeric severity when creating a ticket and returns the string label when reading it.
    severity: severityNumber(body.severity || 'moderate'),
  };
}
export function validateReplyInput(body = {}) {
  const description = String(body.description || '').trim();
  if (!description) return '回复内容不能为空';
  if (description.length > 65000) return '回复内容过长（最多 65000 个字符）';
  return null;
}
export function sortTicketsNewestFirst(items = []) {
  return [...items].sort((a, b) => {
    const au = a.updated || a.created || '', bu = b.updated || b.created || '';
    return au < bu ? 1 : au > bu ? -1 : (b.id || 0) - (a.id || 0);
  });
}
export function sortRepliesOldestFirst(items = []) {
  return [...items].sort((a, b) => {
    const ac = a.created || '', bc = b.created || '';
    return ac < bc ? -1 : ac > bc ? 1 : (a.id || 0) - (b.id || 0);
  });
}
