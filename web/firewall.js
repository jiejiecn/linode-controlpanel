// Cloud Firewall model helpers (pure, no Vue)

export const FW_STATUS = { enabled: ['ok', '已启用'], disabled: ['off', '已停用'], deleted: ['err', '已删除'] };
// device kinds: [icon, label, fg, bg]
export const DEVICE_KIND = {
  linode: ['server', '云主机', '#263d32', '#eef4f7'],
  nodebalancer: ['lb', '负载均衡', '#a4562d', '#fbf7ef'],
  linode_interface: ['link', '网络接口', '#4c7a94', '#eef6f9'],
  database: ['disk', '数据库', '#4a6a80', '#f3f5f6'],
};
export const deviceKind = t => DEVICE_KIND[t] || ['link', t || '未知', '#5d7a6b', '#eff3f1'];

const ANY = new Set(['0.0.0.0/0', '::/0']);
// "22" / "80, 443" / "1000-2000" contains port p ? empty = all ports
export function portsInclude(ports, p) {
  const s = String(ports ?? '').trim();
  if (!s) return true;
  return s.split(',').map(x => x.trim()).filter(Boolean).some(x => {
    const [a, b] = x.split('-').map(Number);
    return b ? p >= a && p <= b : p === a;
  });
}
const isPublic = r => [...(r.addresses?.ipv4 || []), ...(r.addresses?.ipv6 || [])].some(a => ANY.has(a));

// Risks worth a badge: everything open to the internet, or SSH / RDP open to the internet
export function fwRisks(fw) {
  const rules = fw.rules || {};
  const inbound = rules.inbound || [];
  const out = [];
  const open = inbound.some(r => r.action === 'ACCEPT' && isPublic(r) && (r.protocol === 'ALL' || (r.protocol !== 'ICMP' && !String(r.ports ?? '').trim())));
  if (open || (rules.inbound_policy === 'ACCEPT' && !inbound.some(r => r.action === 'DROP'))) out.push({ key: 'open', tone: 'r', label: '全部放行' });
  else {
    const remote = inbound.filter(r => r.action === 'ACCEPT' && isPublic(r) && ['TCP', 'ALL'].includes(r.protocol));
    if (remote.some(r => portsInclude(r.ports, 22))) out.push({ key: 'ssh', tone: 'o', label: 'SSH 对公网' });
    if (remote.some(r => portsInclude(r.ports, 3389))) out.push({ key: 'rdp', tone: 'o', label: 'RDP 对公网' });
  }
  return out;
}

export function fwSummary(fw) {
  const rules = fw.rules || {};
  const devices = (fw.entities || []).map(e => ({ id: e.id, type: e.type, label: e.label || `#${e.id}`, parent: e.parent_entity || null }));
  const kinds = [...new Set(devices.map(d => d.type))];
  return {
    inbound: rules.inbound || [], outbound: rules.outbound || [],
    inPolicy: rules.inbound_policy || 'ACCEPT', outPolicy: rules.outbound_policy || 'ACCEPT',
    version: rules.version ?? null, fingerprint: rules.fingerprint || null,
    ruleCount: (rules.inbound || []).length + (rules.outbound || []).length,
    devices, kinds, bindKey: !devices.length ? '__none__' : kinds.length > 1 ? '__mixed__' : kinds[0],
    risks: fwRisks(fw),
  };
}
export const isAnyAddr = a => ANY.has(a);
