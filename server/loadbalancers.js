// Create NodeBalancers with an HTTPS listener backed by a platform credential.
//
// Linode's NodeBalancer terminates TLS at the config level (`ssl_cert` + `ssl_key`).
// It supports one certificate per HTTPS listener and has no "redirect HTTP to HTTPS"
// option, so this service creates HTTPS 443 plus an optional plain HTTP 80 forwarder;
// any HTTP→HTTPS redirect belongs in the backend application.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { linodeFetch, fetchAll, LinodeError, scopeAllows, normalizeInstanceIps, findFreeSlash30 } from './linode.js';
import { validateLabel, REGION_CATALOG } from './boot.js';

const iso = ms => new Date(ms).toISOString();
const PRIVATE_V4 = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;
const intIn = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;

function readJson(file, fallback) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); }
  catch (e) { if (e.code === 'ENOENT') return typeof fallback === 'function' ? fallback() : fallback; throw e; }
  return JSON.parse(raw);
}
function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

/**
 * @param {object} opts
 * @param {() => any[]} opts.loadAccounts
 * @param {() => Promise<any>} opts.getMeta
 * @param {() => any} opts.getCredentialService
 * @param {string} opts.dataDir
 */
export function createLoadBalancerService({ loadAccounts, getMeta, getCredentialService, dataDir }) {
  const recordsFile = process.env.LB_RECORDS_FILE ? path.resolve(process.env.LB_RECORDS_FILE) : path.join(dataDir, 'lb-records.json');
  const inflight = new Map();

  const loadState = () => {
    const d = readJson(recordsFile, () => ({ version: 1, records: [], requests: {} }));
    if (!Array.isArray(d.records)) d.records = [];
    if (!d.requests || typeof d.requests !== 'object') d.requests = {};
    return d;
  };
  const saveState = d => writeJson(recordsFile, d);
  const creds = () => { const c = getCredentialService?.(); if (!c) throw new LinodeError(500, '凭据服务未初始化'); return c; };
  const regionLabel = id => REGION_CATALOG[id]?.label || null;
  const typeLabel = t => t === 'premium' ? '高级' : '普通';

  // Legacy fallback: only for older API/mock fixtures that still expose private
  // addresses in inst.ipv4. Current API puts them in /instances/{id}/ips.
  function legacyIpv4(inst) {
    const list = (inst?.ipv4 || []).map(x => String(x).split('/')[0]);
    return {
      publicIPv4: list.find(ip => !PRIVATE_V4.test(ip)) || null,
      legacyPrivateIPv4: list.find(ip => PRIVATE_V4.test(ip)) || null,
    };
  }
  function privateIpv4(inst, info = null) {
    return info?.vpcIPv4 || info?.legacyPrivateIPv4 || legacyIpv4(inst).legacyPrivateIPv4 || null;
  }
  function publicIpv4(inst, info = null) {
    return info?.publicIPv4 || legacyIpv4(inst).publicIPv4 || null;
  }
  async function mapLimit(items, limit, fn) {
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
      while (next < items.length) { const item = items[next++]; await fn(item); }
    }));
  }
  async function networkInfoMap(account, list) {
    const map = new Map();
    await mapLimit(list, 8, async inst => {
      try {
        map.set(String(inst.id), normalizeInstanceIps(await linodeFetch(account.token, `/linode/instances/${inst.id}/ips`)));
      } catch {
        // Keep the old-list fallback; if the token cannot read /ips, public
        // address discovery still works and private nodes are rejected clearly.
        map.set(String(inst.id), { publicIPv4: legacyIpv4(inst).publicIPv4, legacyPrivateIPv4: legacyIpv4(inst).legacyPrivateIPv4, vpcIPv4: null, vpcId: null, subnetId: null });
      }
    });
    return map;
  }
  async function resolveVpcPlan(account, nodes) {
    const vpcNodes = nodes.filter(n => n.info?.vpcId != null);
    if (!vpcNodes.length) return null;
    if (vpcNodes.length !== nodes.length) throw new LinodeError(400, 'VPC 后端节点与旧私网节点不能混用，请选择同一 VPC 子网内的主机');
    const vpcIds = new Set(vpcNodes.map(n => String(n.info.vpcId)));
    const subnetIds = new Set(vpcNodes.map(n => String(n.info.subnetId)));
    if (vpcIds.size > 1 || subnetIds.size > 1) throw new LinodeError(400, '所有后端节点必须位于同一个 VPC 子网（一个 NodeBalancer 只能配置一个 VPC 后端网络）');
    const vpcId = Number([...vpcIds][0]);
    const subnetId = Number([...subnetIds][0]);
    const [vpc, vpcIps] = await Promise.all([
      linodeFetch(account.token, `/vpcs/${vpcId}`),
      fetchAll(account.token, `/vpcs/${vpcId}/ips`).catch(() => []),
    ]);
    const subnet = (vpc.subnets || []).find(s => String(s.id) === String(subnetId));
    if (!subnet) throw new LinodeError(400, '所选后端主机所在的 VPC 子网不存在或不属于当前账号');
    const usedRanges = [
      ...(subnet.nodebalancers || []).map(n => n.ipv4_range).filter(Boolean),
      ...vpcIps.map(x => x.address_range).filter(Boolean),
    ];
    const usedAddresses = [
      ...vpcIps.map(x => x.address).filter(Boolean),
      ...nodes.map(n => n.privateIPv4).filter(Boolean),
      // The gateway is typically the first host in the subnet; reserve it even
      // if a slim /ips response didn't include an explicit gateway row.
      ...(subnet.gateway ? [subnet.gateway] : []),
    ];
    const ipv4Range = findFreeSlash30(subnet.ipv4, usedRanges, usedAddresses);
    if (!ipv4Range) throw new LinodeError(400, `VPC 子网 ${subnet.ipv4} 中没有空闲的 /30 地址段可供此 NodeBalancer 使用`);
    return { vpcId, subnetId, subnetCidr: subnet.ipv4, ipv4Range };
  }

  async function accountInstances(account) {
    try {
      const list = await fetchAll(account.token, '/linode/instances');
      return { list, error: null };
    } catch (e) {
      if (e.status === 401 || e.status === 403) return { list: [], error: '该账号的 Token 没有云主机读取权限，无法读取后端节点' };
      return { list: [], error: e.message || '读取云主机失败' };
    }
  }

  async function regionsWithCapability(meta) {
    // Region capabilities are returned by GET /regions (cached in getMeta.regionCaps).
    const caps = meta.regionCaps || {};
    const ids = Object.keys(meta.regions || {}).filter(id => (caps[id] || []).includes('NodeBalancers'));
    return ids.map(id => ({ id, label: meta.regions[id] || regionLabel(id) || id,
      short: REGION_CATALOG[id]?.short || String(id).split(/[-_]/).pop().slice(0, 3).toLowerCase(), preferred: REGION_CATALOG[id]?.preferred || 99 }));
  }

  async function options(accountId) {
    const account = loadAccounts().find(a => a.id === accountId);
    if (!account) throw new LinodeError(404, '账号不存在');
    const [meta, instResult] = await Promise.all([getMeta(), accountInstances(account)]);
    const regions = await regionsWithCapability(meta);
    const netMap = await networkInfoMap(account, instResult.list);
    const instances = instResult.list.map(i => {
      const info = netMap.get(String(i.id));
      const privateIPv4 = privateIpv4(i, info);
      return { id: i.id, label: i.label, region: i.region, status: i.status || '', privateIPv4,
        publicIPv4: publicIpv4(i, info), vpcId: info?.vpcId ?? null, subnetId: info?.subnetId ?? null };
    });
    return {
      account: { id: account.id, name: account.name, email: account.email || '' },
      regions, instances, errors: instResult.error ? [{ resource: 'instances', message: instResult.error }] : [],
      can: { nodebalancersWrite: scopeAllows(account.scopes, 'nodebalancers', 'read_write') },
      types: [
        { id: 'common', label: '普通', hint: 'NodeBalancer', priceMonthly: 10 },
        { id: 'premium', label: '高级', hint: 'Premium NodeBalancer', priceMonthly: null },
      ],
      httpListenerSupported: true, sniSupported: false,
    };
  }

  function normalizeForm(body = {}) {
    const errors = [];
    const label = String(body.label == null ? '' : body.label).trim();
    const labelErr = validateLabel(label);
    if (labelErr) errors.push(labelErr);
    const region = String(body.region || '');
    const type = ['common', 'premium'].includes(body.type) ? body.type : 'common';
    if (body.type !== undefined && !['common', 'premium'].includes(body.type)) errors.push('负载均衡类型无效');
    const backendPort = body.backendPort === undefined ? 8443 : Number(body.backendPort);
    if (!intIn(backendPort, 1, 65535)) errors.push('HTTPS 后端端口必须是 1–65535 的整数');
    const httpEnabled = body.httpEnabled !== false;
    const httpPort = body.httpPort === undefined ? 80 : Number(body.httpPort);
    const httpBackendPort = body.httpBackendPort === undefined ? 80 : Number(body.httpBackendPort);
    if (!intIn(httpPort, 1, 65535) || httpPort === 443) errors.push('HTTP 监听端口必须是 1–65535 且不能占用 443');
    if (!intIn(httpBackendPort, 1, 65535)) errors.push('HTTP 后端端口必须是 1–65535 的整数');
    const healthPath = String(body.healthPath == null ? '/healthz' : body.healthPath).trim() || '/healthz';
    if (!healthPath.startsWith('/') || healthPath.length > 120 || /[\s\u0000-\u001f]/.test(healthPath)) errors.push('健康检查路径必须以 / 开头且不能包含空白字符');
    const certificateId = String(body.certificateId || '');
    if (!certificateId) errors.push('请选择 HTTPS 证书');
    const nodeIds = [];
    for (const n of Array.isArray(body.nodes) ? body.nodes : []) {
      const id = String(n && typeof n === 'object' ? (n.instanceId ?? n.id) : n);
      if (id && !nodeIds.includes(id)) nodeIds.push(id);
    }
    if (!nodeIds.length) errors.push('请至少选择一个后端节点');
    if (nodeIds.length > 12) errors.push('最多选择 12 个后端节点');
    return { label, region, type, backendPort, httpEnabled, httpPort, httpBackendPort, healthPath, certificateId, nodeIds, errors };
  }

  async function inspect(body = {}) {
    const form = normalizeForm(body);
    const errors = [...form.errors];
    const accounts = loadAccounts();
    const account = accounts.find(a => a.id === body.accountId);
    let instList = [];
    let netMap = new Map();
    let vpcPlan = null;
    if (!account) errors.push('请选择有效的账号');
    const meta = await getMeta();
    const regions = await regionsWithCapability(meta);
    const region = regions.find(r => r.id === form.region);
    if (!region) errors.push('所选区域不可用或不支持 NodeBalancers');
    if (account) {
      if (!scopeAllows(account.scopes, 'nodebalancers', 'read_write')) errors.push('该账号的 Token 没有负载均衡（NodeBalancers）的读写权限');
      // Verify the label is not already used in this account. A read failure should not silently pass.
      try {
        const nbs = await fetchAll(account.token, '/nodebalancers');
        if (nbs.some(n => String(n.label || '').toLowerCase() === form.label.toLowerCase())) errors.push(`名称「${form.label}」在该账号下已存在，请换一个名称`);
      } catch (e) {
        if (e.status === 401 || e.status === 403) errors.push('无法读取该账号的负载均衡列表，请检查 Token 权限');
      }
      const instResult = await accountInstances(account);
      if (instResult.error) errors.push(instResult.error);
      else {
        instList = instResult.list;
        netMap = await networkInfoMap(account, instList);
        const selected = [];
        for (const id of form.nodeIds) {
          const inst = instResult.list.find(i => String(i.id) === id);
          if (!inst) { errors.push(`后端主机不存在（ID ${id}）`); continue; }
          if (inst.region !== form.region) { errors.push(`后端主机「${inst.label}」不在所选区域`); continue; }
          const info = netMap.get(String(inst.id));
          const privateIPv4 = privateIpv4(inst, info);
          if (!privateIPv4) { errors.push(`后端主机「${inst.label}」没有可用的 VPC/私网 IPv4 地址，不能作为节点`); continue; }
          selected.push({ inst, info, privateIPv4 });
        }
        if (selected.length === form.nodeIds.length && selected.length) {
          try { vpcPlan = await resolveVpcPlan(account, selected); }
          catch (e) { errors.push(e.message || String(e)); }
        }
      }
    }
    let certRes = { ok: false, errors: ['请选择 HTTPS 证书'], certificate: null, chainPem: null, privateKeyPem: null };
    if (account && form.certificateId) certRes = creds().resolveCertificateForDeployment(account.id, form.certificateId);
    if (!certRes.ok) errors.push(...(certRes.errors || []));
    const ok = errors.length === 0;
    const resolved = {
      account: account ? { id: account.id, name: account.name, email: account.email || '' } : null,
      label: form.label, region: region ? { id: region.id, label: region.label, short: region.short } : null,
      type: form.type, typeLabel: typeLabel(form.type), backendPort: form.backendPort,
      httpEnabled: form.httpEnabled, httpPort: form.httpPort, httpBackendPort: form.httpBackendPort,
      healthPath: form.healthPath, certificateId: form.certificateId,
      certificate: certRes.certificate ? { id: certRes.certificate.id, name: certRes.certificate.name, primaryDomain: certRes.certificate.primaryDomain,
        sans: certRes.certificate.sans, issuer: certRes.certificate.issuer, notAfter: certRes.certificate.notAfter, daysLeft: certRes.certificate.daysLeft,
        version: certRes.certificate.version, fingerprint: certRes.certificate.fingerprint, state: certRes.certificate.state,
        usage: certRes.certificate.usage } : null,
      vpc: vpcPlan,
      nodes: form.nodeIds.map(id => {
        const inst = instList.find(i => String(i.id) === id);
        if (!inst) return { instanceId: id, label: null, region: null, privateIPv4: null, vpcId: null, subnetId: null };
        const info = netMap.get(String(inst.id));
        return { instanceId: String(inst.id), label: inst.label, region: inst.region, privateIPv4: privateIpv4(inst, info),
          vpcId: info?.vpcId ?? null, subnetId: info?.subnetId ?? null };
      }),
      estimatedMonthly: form.type === 'common' ? 10 : null,
    };
    const nameOk = !form.errors.some(e => /名称|3–64|连续|格式/.test(e)) && !errors.some(e => /已存在|无冲突/.test(e));
    const checks = [
      { id: 'name', label: '名称可用', detail: nameOk ? `${form.label || '—'} 无冲突` : '请检查名称', state: nameOk ? 'ok' : 'fail' },
      { id: 'nodes', label: '后端节点', detail: form.nodeIds.length ? `${form.nodeIds.length} 个节点 · 私网可达${resolved.vpc ? ' · VPC ' + resolved.vpc.ipv4Range : ''}` : '请选择节点', state: form.nodeIds.length && !errors.some(e => /后端主机|私网|后端节点|VPC|子网/.test(e)) ? 'ok' : 'fail' },
      { id: 'certificate', label: '证书覆盖', detail: certRes.ok ? `${certRes.certificate.name} · 剩余 ${certRes.certificate.daysLeft} 天` : '证书不可用', state: certRes.ok ? 'ok' : 'fail' },
    ];
    return { ok, errors, checks, resolved, preview: { nodes: resolved.nodes, certificate: resolved.certificate } };
  }

  function configBodies(resolved, certMaterial) {
    const nodes = resolved.nodes.filter(n => n && n.privateIPv4);
    const nodeBody = (n, port) => ({
      label: String(n.label || 'node').slice(0, 32), address: `${n.privateIPv4}:${port}`, weight: 100, mode: 'accept',
      ...(resolved.vpc?.subnetId ? { subnet_id: Number(resolved.vpc.subnetId) } : {}),
    });
    const configs = [{
      protocol: 'https', port: 443, algorithm: 'roundrobin', stickiness: 'none',
      check: 'http', check_path: resolved.healthPath, check_interval: 5, check_timeout: 3, check_attempts: 3,
      cipher_suite: 'recommended', ssl_cert: certMaterial.chainPem, ssl_key: certMaterial.privateKeyPem,
      _nodes: nodes.map(n => nodeBody(n, resolved.backendPort)),
    }];
    if (resolved.httpEnabled) {
      configs.push({
        protocol: 'http', port: resolved.httpPort, algorithm: 'roundrobin', stickiness: 'none',
        check: 'connection', _nodes: nodes.map(n => nodeBody(n, resolved.httpBackendPort)),
      });
    }
    return configs;
  }

  async function create(body = {}) {
    const idem = String(body.idempotencyKey || '').trim();
    if (idem) {
      const existing = loadState();
      const rid = existing.requests[idem];
      const rec = rid ? existing.records.find(r => r.id === rid) : null;
      if (rec) return recordResult(rec);
      if (inflight.has(idem)) return inflight.get(idem);
    }
    const run = (async () => {
      const pre = await inspect(body);
      if (!pre.ok) throw new LinodeError(400, pre.errors.join('；'));
      const r = pre.resolved;
      const a = loadAccounts().find(x => x.id === body.accountId);
      if (!a) throw new LinodeError(404, '账号不存在');
      const certRes = creds().resolveCertificateForDeployment(a.id, r.certificateId);
      if (!certRes.ok) throw new LinodeError(400, certRes.errors.join('；'));
      let nb = null;
      const created = [];
      try {
        const configs = configBodies(r, certRes);
        // Current Linode API (v4.215.0): a config requires its nodes at creation,
        // and VPC backends are routed through a top-level `vpcs` subnet/range
        // reservation.  Creating the NB + both listeners in one request avoids
        // leaving an orphan NB when the old two-step sequence is rejected.
        const payload = {
          label: r.label, region: r.region.id, type: r.type,
          configs: configs.map(cfg => { const { _nodes, ...body } = cfg; return { ...body, nodes: _nodes }; }),
        };
        if (r.vpc) payload.vpcs = [{ subnet_id: Number(r.vpc.subnetId), ipv4_range: r.vpc.ipv4Range }];
        nb = await linodeFetch(a.token, '/nodebalancers', { method: 'POST', body: payload });
        if (!nb?.id) throw new LinodeError(502, 'Linode 未返回新建的负载均衡 ID');
        let liveConfigs = [];
        try { liveConfigs = await fetchAll(a.token, `/nodebalancers/${nb.id}/configs`); } catch {}
        const responseConfigs = Array.isArray(nb.configs) ? nb.configs : [];
        for (const cfg of configs) {
          const live = liveConfigs.find(x => Number(x.port) === Number(cfg.port) && x.protocol === cfg.protocol)
            || responseConfigs.find(x => Number(x.port) === Number(cfg.port) && x.protocol === cfg.protocol);
          created.push({ id: live?.id ?? null, port: cfg.port, protocol: cfg.protocol, nodeCount: cfg._nodes.length });
        }
        if (!created.some(x => x.port === 443 && x.protocol === 'https')) throw new LinodeError(502, 'NodeBalancer 已创建但未找到 HTTPS 443 配置');
        if (r.httpEnabled && !created.some(x => x.port === r.httpPort && x.protocol === 'http')) throw new LinodeError(502, 'NodeBalancer 已创建但未找到 HTTP 配置');
      } catch (e) {
        let rolledBack = false;
        if (nb?.id) { try { await linodeFetch(a.token, `/nodebalancers/${nb.id}`, { method: 'DELETE' }); rolledBack = true; } catch {} }
        const extra = nb?.id && !rolledBack ? `（已创建但清理失败的负载均衡 ID：${nb.id}，请在 Linode 控制台确认）` : '';
        const msg = e instanceof LinodeError ? e.message : `创建失败：${e.message || e}`;
        throw new LinodeError(e.status && e.status < 500 ? e.status : 502, `创建负载均衡失败：${msg}${extra}`);
      }
      const ts = iso(Date.now());
      const rec = {
        id: `lb_${crypto.randomUUID()}`, nodebalancerId: nb.id, accountId: a.id, accountName: a.name,
        label: r.label, region: r.region.id, type: r.type, certificateId: certRes.certificate.id,
        certificateName: certRes.certificate.name, certificateVersion: certRes.certificate.version,
        createdAt: ts, createdBy: 'admin', listeners: created,
        vpc: r.vpc || null,
        nodes: r.nodes.map(n => ({ instanceId: n.instanceId, label: n.label, privateIPv4: n.privateIPv4, vpcId: n.vpcId ?? null, subnetId: n.subnetId ?? null })),
        backendPort: r.backendPort, httpEnabled: r.httpEnabled, httpPort: r.httpPort, healthPath: r.healthPath,
      };
      const state = loadState(); state.records.unshift(rec); if (idem) state.requests[idem] = rec.id; saveState(state);
      return { ok: true, id: nb.id, nodebalancer: nb, record: rec };
    })();
    if (idem) inflight.set(idem, run);
    try { return await run; } finally { if (idem) inflight.delete(idem); }
  }

  function recordResult(rec) {
    return { ok: true, id: rec.nodebalancerId, nodebalancer: { id: rec.nodebalancerId, label: rec.label, region: rec.region, type: rec.type }, record: rec };
  }

  function certificateUsage(certificateId, currentVersion) {
    const accounts = loadAccounts();
    const byId = Object.fromEntries(accounts.map(a => [a.id, a.name]));
    const refs = loadState().records.filter(r => r.certificateId === certificateId).map(r => ({
      accountId: r.accountId, accountName: byId[r.accountId] || r.accountName || r.accountId,
      nodebalancerId: r.nodebalancerId, label: r.label, region: r.region, regionLabel: regionLabel(r.region),
      port: 443, protocol: 'https', role: '主证书', certificateVersion: r.certificateVersion,
      versionMatch: currentVersion == null ? true : Number(r.certificateVersion) === Number(currentVersion), createdAt: r.createdAt,
    }));
    return { refs, total: refs.length };
  }

  // Reconcile real HTTPS listeners that are not in the platform's creation records,
  // such as a NodeBalancer created by the LKE CCM or directly in Linode.  Matching is
  // against the SHA-1 `ssl_fingerprint` exposed on each NodeBalancer config.
  async function externalCertificateRefs(fingerprints = []) {
    const norm = value => String(value || '').replace(/[^0-9a-f]/gi, '').toUpperCase();
    const wanted = new Set((fingerprints || []).map(norm).filter(Boolean));
    if (!wanted.size) return [];
    const out = [];
    for (const account of loadAccounts()) {
      if (!scopeAllows(account.scopes, 'nodebalancers', 'read_only')) continue;
      let nbs;
      // Live reconciliation must not inherit a cached list from before an external
      // (CCM or API) change; otherwise a newly attached listener is invisible.
      try { nbs = await fetchAll(account.token, '/nodebalancers', { cache: false }); } catch { continue; }
      await mapLimit(nbs, 4, async nb => {
        try {
          const configs = await fetchAll(account.token, `/nodebalancers/${nb.id}/configs`, { cache: false });
          for (const cfg of configs) {
            if (cfg.protocol !== 'https') continue;
            const fp = norm(cfg.ssl_fingerprint);
            if (!fp || !wanted.has(fp)) continue;
            out.push({
              accountId: account.id, accountName: account.name,
              nodebalancerId: nb.id, label: nb.label, region: nb.region, regionLabel: regionLabel(nb.region),
              port: cfg.port, protocol: 'https', role: '外部/CCM HTTPS 监听', external: true,
              sslFingerprint: fp, certificateVersion: null, versionMatch: null, createdAt: nb.created || null,
            });
          }
        } catch {}
      });
    }
    return out;
  }

  // Apply the current library version of a certificate to an existing LB created here.
  // Replacement in the library never silently changes a running listener; this is the
  // explicit "confirm switch" path from the certificate detail drawer.
  async function applyCertificate(accountId, nodebalancerId, certificateId) {
    const account = loadAccounts().find(a => a.id === accountId);
    if (!account) throw new LinodeError(404, '账号不存在');
    if (!scopeAllows(account.scopes, 'nodebalancers', 'read_write')) throw new LinodeError(403, '该账号的 Token 没有负载均衡读写权限');
    const rec = recordFor(accountId, nodebalancerId);
    if (!rec) throw new LinodeError(404, '本平台没有这个负载均衡的创建记录，无法确认它的 HTTPS 监听归属');
    if (rec.certificateId !== certificateId) throw new LinodeError(400, '所选证书不是这个负载均衡当前使用的证书');
    const certRes = creds().resolveCertificateForDeployment(accountId, certificateId);
    if (!certRes.ok) throw new LinodeError(400, certRes.errors.join('；'));
    const configs = await fetchAll(account.token, `/nodebalancers/${nodebalancerId}/configs`);
    const https = configs.find(c => c.protocol === 'https');
    if (!https) throw new LinodeError(400, '没有找到这个负载均衡的 HTTPS 监听');
    const body = {
      protocol: 'https', port: https.port, algorithm: https.algorithm || 'roundrobin', stickiness: https.stickiness || 'none',
      check: https.check || 'http', check_path: https.check_path || rec.healthPath || '/healthz',
      check_interval: https.check_interval ?? 5, check_timeout: https.check_timeout ?? 3, check_attempts: https.check_attempts ?? 3,
      cipher_suite: https.cipher_suite || 'recommended', ssl_cert: certRes.chainPem, ssl_key: certRes.privateKeyPem,
    };
    await linodeFetch(account.token, `/nodebalancers/${nodebalancerId}/configs/${https.id}`, { method: 'PUT', body });
    const state = loadState(); const live = state.records.find(r => r.id === rec.id);
    if (live) { live.certificateVersion = certRes.certificate.version; live.certificateName = certRes.certificate.name; live.certificateAppliedAt = iso(Date.now()); saveState(state); }
    return { ok: true, nodebalancerId: rec.nodebalancerId, certificate: { id: certRes.certificate.id, name: certRes.certificate.name, version: certRes.certificate.version }, record: live || rec };
  }

  function removeRecord(accountId, nodebalancerId) {
    const state = loadState();
    const before = state.records.length;
    state.records = state.records.filter(r => !(String(r.accountId) === String(accountId) && String(r.nodebalancerId) === String(nodebalancerId)));
    if (state.records.length !== before) {
      const live = new Set(state.records.map(r => r.id));
      for (const [k, v] of Object.entries(state.requests)) if (!live.has(v)) delete state.requests[k];
      saveState(state); return true;
    }
    return false;
  }
  function recordFor(accountId, nodebalancerId) {
    return loadState().records.find(r => String(r.accountId) === String(accountId) && String(r.nodebalancerId) === String(nodebalancerId)) || null;
  }

  return { options, preflight: inspect, create, certificateUsage, externalCertificateRefs, applyCertificate, removeRecord, recordFor, files: { recordsFile } };
}
