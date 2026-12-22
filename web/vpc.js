// VPC model helpers (pure, no Vue)

// Summarize a VPC (list item or detail). ips: optional /vpcs/{id}/ips rows to enrich hosts with addresses.
export function vpcSummary(vpc, ips = []) {
  const subnets = (vpc.subnets || []).map(s => {
    const hosts = (s.linodes || []).map(l => {
      const ip = ips.find(x => x.subnet_id === s.id && x.linode_id === l.id && x.address) || ips.find(x => x.linode_id === l.id && x.subnet_id === s.id) || null;
      return {
        id: l.id, interfaces: l.interfaces || [], active: (l.interfaces || []).some(i => i.active),
        ip: ip?.address || null, nat: ip?.nat_1_1 || null, gateway: ip?.gateway || null,
      };
    });
    return {
      id: s.id, label: s.label, ipv4: s.ipv4 || '', hosts, hostCount: hosts.length,
      nodebalancers: s.nodebalancers || [], databases: s.databases || [],
      gateway: ips.find(x => x.subnet_id === s.id && x.gateway)?.gateway || gatewayOf(s.ipv4),
      size: cidrSize(s.ipv4),
    };
  });
  const hostIds = new Set(subnets.flatMap(s => s.hosts.map(h => h.id)));
  return {
    ranges: (vpc.ipv4 || []).map(r => r.range).filter(Boolean),
    subnets, subnetCount: subnets.length, hostCount: hostIds.size,
    emptySubnets: subnets.filter(s => !s.hostCount).length,
    nodebalancers: subnets.reduce((n, s) => n + s.nodebalancers.length, 0),
    databases: subnets.reduce((n, s) => n + s.databases.length, 0),
  };
}
// First usable address of an IPv4 CIDR (Linode uses it as the subnet gateway)
export function gatewayOf(cidr) {
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)\/(\d+)$/.exec(cidr || '');
  if (!m) return null;
  const n = ((+m[1] << 24) >>> 0) + (+m[2] << 16) + (+m[3] << 8) + +m[4];
  const mask = +m[5] === 0 ? 0 : (~0 << (32 - +m[5])) >>> 0;
  const g = ((n & mask) >>> 0) + 1;
  return [g >>> 24, (g >> 16) & 255, (g >> 8) & 255, g & 255].join('.');
}
// Total addresses in an IPv4 CIDR (e.g. /24 -> 256)
export function cidrSize(cidr) {
  const m = /\/(\d+)$/.exec(cidr || '');
  return m ? 2 ** (32 - Number(m[1])) : null;
}
