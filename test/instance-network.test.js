import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeInstanceIps, findFreeSlash30, parseIpv4Cidr, ipv4ToInt,
} from '../server/linode.js';

test('normalizeInstanceIps accepts the current object response and prefers the active VPC address', () => {
  const info = normalizeInstanceIps({
    ipv4: {
      public: [{ address: '203.0.113.10', type: 'ipv4', public: true }],
      private: [{ address: '192.168.130.11', type: 'ipv4', public: false }],
      vpc: [
        { address: '10.42.0.2', vpc_id: 961245, subnet_id: 1313274, active: true },
        { address: '10.42.0.3', vpc_id: 961245, subnet_id: 1313274, active: false },
      ],
    },
    ipv6: { slaac: { address: '2400:8902::1' } },
  });
  assert.equal(info.publicIPv4, '203.0.113.10');
  assert.equal(info.vpcIPv4, '10.42.0.2');
  assert.equal(info.legacyPrivateIPv4, '192.168.130.11');
  assert.equal(info.vpcId, 961245);
  assert.equal(info.subnetId, 1313274);
  assert.equal(info.ipv6, '2400:8902::1');
});

test('normalizeInstanceIps keeps legacy array responses working', () => {
  const info = normalizeInstanceIps([
    { address: '172.104.88.21', type: 'ipv4', public: true },
    { address: '192.168.130.11', type: 'ipv4', public: false },
  ]);
  assert.equal(info.publicIPv4, '172.104.88.21');
  assert.equal(info.legacyPrivateIPv4, '192.168.130.11');
  assert.equal(info.vpcIPv4, null);
  assert.equal(info.vpcId, null);
});

test('findFreeSlash30 avoids used NodeBalancer ranges, host IPs and network/broadcast blocks', () => {
  assert.equal(ipv4ToInt('10.42.0.2'), 0x0a2a0002);
  const parsed = parseIpv4Cidr('10.42.0.0/24');
  assert.equal(parsed.prefix, 24);
  assert.equal(parsed.base, ipv4ToInt('10.42.0.0'));
  assert.equal(parseIpv4Cidr('10.42.0.0/33'), null);
  assert.equal(parseIpv4Cidr('999.1.1.0/24'), null);

  // Top free /30 is .248/30 when only .240/30 and the host address .2 are taken.
  assert.equal(findFreeSlash30('10.42.0.0/24', ['10.42.0.240/30'], ['10.42.0.2']), '10.42.0.248/30');
  // A narrower used range at .250 blocks .248/30, so the next candidate is .244/30.
  assert.equal(findFreeSlash30('10.42.0.0/24', ['10.42.0.250/32'], []), '10.42.0.244/30');
  // Never allocate a /30 covering the subnet broadcast.
  const r = parseIpv4Cidr(findFreeSlash30('10.42.0.0/24', [], []));
  assert.equal(r.prefix, 30);
  assert.ok(r.end < ipv4ToInt('10.42.0.255'));
  // No spare /30 in a /29 when network/broadcast blocks are excluded.
  assert.equal(findFreeSlash30('10.0.0.0/29', [], []), null);
  assert.equal(findFreeSlash30('10.0.0.0/30', [], []), null);
});
