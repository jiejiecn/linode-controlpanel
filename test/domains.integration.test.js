import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'linode-domains-test-'));
const MOCK_PORT = 19341, PORT = 18341;
const base = `http://127.0.0.1:${PORT}`, mockBase = `http://127.0.0.1:${MOCK_PORT}`;
const children = [];

function start(file, env, ready) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [file], { cwd: root, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    children.push(child);
    let out = '', err = '';
    const timer = setTimeout(() => reject(new Error(`timeout starting ${file}: ${out} ${err}`)), 10000);
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => { out += chunk; if (out.includes(ready)) { clearTimeout(timer); resolve(child); } });
    child.stderr.on('data', chunk => { err += chunk; });
    child.on('exit', code => { if (!out.includes(ready)) { clearTimeout(timer); reject(new Error(`${file} exited ${code}: ${out} ${err}`)); } });
  });
}

test('Domains: aggregate, detail/NS split, records CRUD, @ normalization, TTL, settings, clone/import, zone file, delete and scopes', async t => {
  const tokens = [
    { id: 'acct-a', name: '生产账号', email: 'a@example.com', username: 'a', token: 'rd-admin-token', scopes: null },
    { id: 'acct-b-domro', name: '预发域名只读', email: 'b@example.com', username: 'b', token: 'dev-rd-rodom', scopes: null },
    { id: 'acct-c-ipsro', name: '海外业务', email: 'c@example.com', username: 'c', token: 'global-rd-roips', scopes: null },
  ];
  const dataFile = path.join(dir, 'tokens.json'); fs.writeFileSync(dataFile, JSON.stringify(tokens));
  await start('test/mock-api.js', { MOCK_PORT: String(MOCK_PORT) }, `mock linode api on ${MOCK_PORT}`);
  await start('server/index.js', {
    PORT: String(PORT), HOST: '127.0.0.1', LINODE_API_URL: mockBase, DATA_FILE: dataFile,
    AUTH_FILE: path.join(dir, 'auth.json'), PANEL_USER: 'domadmin', PANEL_PASSWORD: 'DomPass#2026',
  }, 'Linode Panel:');
  t.after(() => { for (const c of children) c.kill(); try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });

  const login = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'domadmin', password: 'DomPass#2026' }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const api = async (p, { method = 'GET', body } = {}) => {
    const res = await fetch(base + '/api' + p, { method, headers: { cookie, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    let json = null; try { json = await res.json(); } catch {}
    return { status: res.status, json };
  };

  // List aggregates all accounts and enriches the business record count (NS excluded).
  const list0 = await api('/domains');
  assert.equal(list0.status, 200, JSON.stringify(list0.json));
  assert.equal(list0.json.accounts.length, 3);
  assert.ok(list0.json.accounts.every(a => !a.error));
  assert.equal(list0.json.items.length, 6);
  const lumen = list0.json.items.find(x => x.accountId === 'acct-a' && x.domain === 'lumen.example');
  assert.ok(lumen);
  assert.equal(lumen.type, 'master');
  assert.equal(lumen.status, 'active');
  assert.equal(lumen.recordCount, 14);
  assert.deepEqual(lumen.tags, ['prod', 'web']);
  assert.equal(list0.json.items.find(x => x.domain === 'staging.example').recordCount, 9);
  assert.equal(list0.json.items.find(x => x.domain === 'secondary.example').type, 'slave');

  // Detail: business records and NS are split; counts agree with the list.
  const detail = await api('/domains/acct-a/482001');
  assert.equal(detail.status, 200, JSON.stringify(detail.json));
  assert.equal(detail.json.domain, 'lumen.example');
  assert.equal(detail.json.records.length, 14);
  assert.equal(detail.json.recordCount, 14);
  assert.equal(detail.json.nsRecords.length, 5);
  assert.equal(detail.json.nsCount, 5);
  assert.ok(detail.json.records.every(r => r.type !== 'NS'));
  assert.ok(detail.json.nsRecords.every(r => r.type === 'NS'));
  const rootA = detail.json.records.find(r => r.type === 'A' && r.name === '');
  assert.equal(rootA.target, '203.0.113.40');
  assert.equal(rootA.ttl_sec, 3600);
  assert.ok(detail.json.records.some(r => r.type === 'SRV' && r.service === 'sip' && r.protocol === 'tcp'));

  const slave = await api('/domains/acct-c-ipsro/482202');
  assert.equal(slave.status, 200, JSON.stringify(slave.json));
  assert.equal(slave.json.type, 'slave');
  assert.deepEqual(slave.json.master_ips, ['198.51.103.10']);
  assert.equal(slave.json.records.length, 4);

  const zone0 = await api('/domains/acct-a/482001/zone-file');
  assert.equal(zone0.status, 200, JSON.stringify(zone0.json));
  assert.ok(Array.isArray(zone0.json.zone_file));
  assert.ok(zone0.json.zone_file.some(line => line.includes('lumen.example')));

  // Validation failures are local and clear.
  const badMaster = await api('/domains', { method: 'POST', body: { accountId: 'acct-a', domain: 'bad.example', type: 'master' } });
  assert.equal(badMaster.status, 400, JSON.stringify(badMaster.json));
  assert.match(badMaster.json.error, /SOA 邮箱/);
  const badSlave = await api('/domains', { method: 'POST', body: { accountId: 'acct-a', domain: 'bad-slave.example', type: 'slave' } });
  assert.equal(badSlave.status, 400);
  assert.match(badSlave.json.error, /主服务器 IP/);
  const badTtl = await api('/domains', { method: 'POST', body: { accountId: 'acct-a', domain: 'bad-ttl.example', type: 'master', soa_email: 'a@b.co', ttl_sec: 999 } });
  assert.equal(badTtl.status, 400);
  assert.match(badTtl.json.error, /TTL/);
  const badDomain = await api('/domains', { method: 'POST', body: { accountId: 'acct-a', domain: 'https://bad.example/path', type: 'master', soa_email: 'a@b.co' } });
  assert.equal(badDomain.status, 400);

  // Create a master domain; new domains start with no business records (the NS set is separate).
  const created = await api('/domains', { method: 'POST', body: {
    accountId: 'acct-a', domain: 'ui-test.example', type: 'master', soa_email: 'hostmaster@ui-test.example',
    ttl_sec: 86400, refresh_sec: 14400, retry_sec: 14400, expire_sec: 1209600, description: 'Integration zone', tags: ['qa'],
  } });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  const domainId = created.json.domain.id;
  assert.ok(domainId > 482300);
  assert.equal(created.json.domain.domain, 'ui-test.example');
  assert.equal(created.json.domain.accountId, 'acct-a');
  assert.equal(created.json.domain.recordCount, 0);
  const createdDetail = await api(`/domains/acct-a/${domainId}`);
  assert.equal(createdDetail.status, 200);
  assert.equal(createdDetail.json.records.length, 0);
  assert.equal(createdDetail.json.nsRecords.length, 5);

  // Duplicate domain keeps the API reason.
  const duplicate = await api('/domains', { method: 'POST', body: { accountId: 'acct-a', domain: 'ui-test.example', type: 'master', soa_email: 'hostmaster@ui-test.example' } });
  assert.equal(duplicate.status, 400, JSON.stringify(duplicate.json));
  assert.match(duplicate.json.error, /already exists/i);

  // Slave domain.
  const slaveCreated = await api('/domains', { method: 'POST', body: { accountId: 'acct-a', domain: 'ui-slave.example', type: 'slave', master_ips: ['198.51.100.53'], ttl_sec: 3600 } });
  assert.equal(slaveCreated.status, 201, JSON.stringify(slaveCreated.json));
  assert.equal(slaveCreated.json.domain.type, 'slave');
  assert.deepEqual(slaveCreated.json.domain.master_ips, ['198.51.100.53']);

  // Add an A record for the apex: UI '@' is normalized to the empty string before it reaches Linode.
  const addA = await api(`/domains/acct-a/${domainId}/records`, { method: 'POST', body: { type: 'A', name: '@', target: '203.0.113.40', ttl_sec: 0 } });
  assert.equal(addA.status, 201, JSON.stringify(addA.json));
  assert.equal(addA.json.record.name, '');
  assert.equal(addA.json.record.type, 'A');
  assert.equal(addA.json.record.ttl_sec, 0);
  const addAId = addA.json.record.id;

  const addA2 = await api(`/domains/acct-a/${domainId}/records`, { method: 'POST', body: { type: 'A', name: 'www', target: '203.0.113.40', ttl_sec: 300 } });
  assert.equal(addA2.status, 201, JSON.stringify(addA2.json));
  assert.equal(addA2.json.record.ttl_sec, 300);
  const addCname = await api(`/domains/acct-a/${domainId}/records`, { method: 'POST', body: { type: 'CNAME', name: 'blog', target: 'ui-test.example', ttl_sec: 3600 } });
  assert.equal(addCname.status, 201, JSON.stringify(addCname.json));
  const addMx = await api(`/domains/acct-a/${domainId}/records`, { method: 'POST', body: { type: 'MX', name: '@', target: 'mail.ui-test.example', priority: 10, ttl_sec: 3600 } });
  assert.equal(addMx.status, 201, JSON.stringify(addMx.json));
  assert.equal(addMx.json.record.priority, 10);
  const addSrv = await api(`/domains/acct-a/${domainId}/records`, { method: 'POST', body: { type: 'SRV', service: '_sip', protocol: '_tcp', target: 'sip.ui-test.example', priority: 10, weight: 5, port: 5060, ttl_sec: 300 } });
  assert.equal(addSrv.status, 201, JSON.stringify(addSrv.json));
  assert.equal(addSrv.json.record.service, 'sip');
  assert.equal(addSrv.json.record.protocol, 'tcp');
  assert.equal(addSrv.json.record.name, '');
  const addCaa = await api(`/domains/acct-a/${domainId}/records`, { method: 'POST', body: { type: 'CAA', name: '@', target: 'letsencrypt.org', tag: 'issue', ttl_sec: 3600 } });
  assert.equal(addCaa.status, 201, JSON.stringify(addCaa.json));
  assert.equal(addCaa.json.record.tag, 'issue');
  const addTxt = await api(`/domains/acct-a/${domainId}/records`, { method: 'POST', body: { type: 'TXT', name: '@', target: 'v=spf1 -all', ttl_sec: 3600 } });
  assert.equal(addTxt.status, 201, JSON.stringify(addTxt.json));
  const addAaaa = await api(`/domains/acct-a/${domainId}/records`, { method: 'POST', body: { type: 'AAAA', name: 'www', target: '2001:db8:3c4d:15::40', ttl_sec: 3600 } });
  assert.equal(addAaaa.status, 201, JSON.stringify(addAaaa.json));
  const addPtr = await api(`/domains/acct-a/${domainId}/records`, { method: 'POST', body: { type: 'PTR', name: '', target: 'ptr.ui-test.example', ttl_sec: 3600 } });
  assert.equal(addPtr.status, 201, JSON.stringify(addPtr.json));
  const addNs = await api(`/domains/acct-a/${domainId}/records`, { method: 'POST', body: { type: 'NS', name: 'sub', target: 'ns1.provider.example', ttl_sec: 3600 } });
  assert.equal(addNs.status, 201, JSON.stringify(addNs.json));

  // Invalid records: CNAME needs a host, A needs IPv4, mismatch of type and target.
  const badCname = await api(`/domains/acct-a/${domainId}/records`, { method: 'POST', body: { type: 'CNAME', name: '@', target: 'target.example', ttl_sec: 3600 } });
  assert.equal(badCname.status, 400, JSON.stringify(badCname.json));
  assert.match(badCname.json.error, /CNAME/);
  const badA = await api(`/domains/acct-a/${domainId}/records`, { method: 'POST', body: { type: 'A', name: 'x', target: 'not-an-ip', ttl_sec: 3600 } });
  assert.equal(badA.status, 400);
  assert.match(badA.json.error, /IPv4/);

  let full = await api(`/domains/acct-a/${domainId}`);
  assert.equal(full.json.recordCount, 9, '9 business records added on top of 0; NS stays separate');
  assert.equal(full.json.nsRecords.length, 6, '5 system NS + the explicit sub NS record');
  assert.ok(full.json.records.every(r => r.type !== 'NS'));

  // Update an A record: type is not sent by the service; @ becomes ''; TTL can be changed to Default (0).
  const updated = await api(`/domains/acct-a/${domainId}/records/${addAId}`, { method: 'PUT', body: { name: '@', target: '203.0.113.41', ttl_sec: 300 } });
  assert.equal(updated.status, 200, JSON.stringify(updated.json));
  assert.equal(updated.json.record.type, 'A');
  assert.equal(updated.json.record.name, '');
  assert.equal(updated.json.record.target, '203.0.113.41');
  assert.equal(updated.json.record.ttl_sec, 300);
  const updatedDefault = await api(`/domains/acct-a/${domainId}/records/${addAId}`, { method: 'PUT', body: { name: '@', target: '203.0.113.41', ttl_sec: 0 } });
  assert.equal(updatedDefault.status, 200, JSON.stringify(updatedDefault.json));
  assert.equal(updatedDefault.json.record.ttl_sec, 0, 'Default is represented by 0');
  const typeChange = await api(`/domains/acct-a/${domainId}/records/${addAId}`, { method: 'PUT', body: { type: 'AAAA', name: '@', target: '203.0.113.41', ttl_sec: 300 } });
  assert.equal(typeChange.status, 400, JSON.stringify(typeChange.json));
  assert.match(typeChange.json.error, /不可修改/);

  // Delete a record and a non-existent record.
  const delRecord = await api(`/domains/acct-a/${domainId}/records/${addAaaaId(addAaaa)}`, { method: 'DELETE' });
  assert.equal(delRecord.status, 200, JSON.stringify(delRecord.json));
  const delMissing = await api(`/domains/acct-a/${domainId}/records/99999999`, { method: 'DELETE' });
  assert.equal(delMissing.status, 404);

  // Settings update: change default TTL and other SOA fields; status toggle; immutable identity rejects.
  const settings = await api(`/domains/acct-a/${domainId}`, { method: 'PUT', body: {
    soa_email: 'ops@ui-test.example', ttl_sec: 300, refresh_sec: 7200, retry_sec: 3600, expire_sec: 604800,
    description: 'Updated zone', tags: ['qa', 'updated'], axfr_ips: ['203.0.113.10'], status: 'disabled',
  } });
  assert.equal(settings.status, 200, JSON.stringify(settings.json));
  assert.equal(settings.json.domain.ttl_sec, 300);
  assert.equal(settings.json.domain.status, 'disabled');
  assert.deepEqual(settings.json.domain.axfr_ips, ['203.0.113.10']);
  const settingsRead = await api(`/domains/acct-a/${domainId}`);
  assert.equal(settingsRead.json.ttl_sec, 300);
  assert.equal(settingsRead.json.records.find(r => r.id === addAId).ttl_sec, 0, 'changing the domain default does not rewrite explicit or Default record TTLs');
  assert.equal(settingsRead.json.records.find(r => r.id === addA2.json.record.id).ttl_sec, 300);
  const immutableSettings = await api(`/domains/acct-a/${domainId}`, { method: 'PUT', body: { domain: 'new-ui-test.example' } });
  assert.equal(immutableSettings.status, 400);
  assert.match(immutableSettings.json.error, /不可更改/);
  const emptySettings = await api(`/domains/acct-a/${domainId}`, { method: 'PUT', body: {} });
  assert.equal(emptySettings.status, 400);
  const badSettings = await api(`/domains/acct-a/${domainId}`, { method: 'PUT', body: { ttl_sec: 777 } });
  assert.equal(badSettings.status, 400);

  // Zone file reflects the updated records and returns the API's string array.
  const zone = await api(`/domains/acct-a/${domainId}/zone-file`);
  assert.equal(zone.status, 200, JSON.stringify(zone.json));
  assert.ok(zone.json.zone_file.some(line => line.includes('ui-test.example')));
  assert.ok(zone.json.zone_file.some(line => /IN\s+MX/.test(line)));
  assert.ok(zone.json.zone_file.some(line => /IN\s+SRV/.test(line)));

  // Clone copies domain metadata and records under a new root domain.
  const beforeClone = await api(`/domains/acct-a/${domainId}`);
  const cloned = await api(`/domains/acct-a/${domainId}/clone`, { method: 'POST', body: { domain: 'clone-ui-test.example' } });
  assert.equal(cloned.status, 201, JSON.stringify(cloned.json));
  const cloneId = cloned.json.domain.id;
  assert.notEqual(cloneId, domainId);
  const cloneDetail = await api(`/domains/acct-a/${cloneId}`);
  assert.equal(cloneDetail.status, 200);
  assert.equal(cloneDetail.json.domain, 'clone-ui-test.example');
  assert.equal(cloneDetail.json.records.length, beforeClone.json.records.length);
  const cloneDup = await api(`/domains/acct-a/${domainId}/clone`, { method: 'POST', body: { domain: 'clone-ui-test.example' } });
  assert.equal(cloneDup.status, 400);

  // AXFR import creates a domain with records; validation and duplicate errors are kept.
  const imported = await api('/domains/import', { method: 'POST', body: { accountId: 'acct-a', domain: 'imported-ui.example', remote_nameserver: 'ns1.provider.example' } });
  assert.equal(imported.status, 201, JSON.stringify(imported.json));
  const importedDetail = await api(`/domains/acct-a/${imported.json.domain.id}`);
  assert.equal(importedDetail.status, 200);
  assert.ok(importedDetail.json.records.length >= 1);
  assert.equal(importedDetail.json.nsRecords.length, 5);
  const importDup = await api('/domains/import', { method: 'POST', body: { accountId: 'acct-a', domain: 'imported-ui.example', remote_nameserver: 'ns1.provider.example' } });
  assert.equal(importDup.status, 400);
  const importBad = await api('/domains/import', { method: 'POST', body: { accountId: 'acct-a', domain: 'bad-import.example', remote_nameserver: '' } });
  assert.equal(importBad.status, 400);

  // Deleting a domain removes it and its records; missing domain is 404.
  const delClone = await api(`/domains/acct-a/${cloneId}`, { method: 'DELETE' });
  assert.equal(delClone.status, 200, JSON.stringify(delClone.json));
  const gone = await api(`/domains/acct-a/${cloneId}`);
  assert.equal(gone.status, 404);
  const afterDelete = await api('/domains');
  assert.ok(!afterDelete.json.items.some(x => x.id === cloneId));

  // Read-only domain account: all writes are blocked by the project scope guard before the API.
  const roCreate = await api('/domains', { method: 'POST', body: { accountId: 'acct-b-domro', domain: 'deny.example', type: 'master', soa_email: 'a@b.co' } });
  assert.equal(roCreate.status, 403, JSON.stringify(roCreate.json));
  assert.match(roCreate.json.error, /读写/);
  const roUpdate = await api('/domains/acct-b-domro/482101', { method: 'PUT', body: { description: 'denied' } });
  assert.equal(roUpdate.status, 403);
  const roRecord = await api('/domains/acct-b-domro/482101/records', { method: 'POST', body: { type: 'A', name: 'x', target: '203.0.113.40' } });
  assert.equal(roRecord.status, 403);
  const roDelete = await api('/domains/acct-b-domro/482101', { method: 'DELETE' });
  assert.equal(roDelete.status, 403);
  const roImport = await api('/domains/import', { method: 'POST', body: { accountId: 'acct-b-domro', domain: 'deny-import.example', remote_nameserver: 'ns1.example.net' } });
  assert.equal(roImport.status, 403);
  const stillThere = await api('/domains/acct-b-domro/482101');
  assert.equal(stillThere.status, 200);
  assert.equal(stillThere.json.domain, 'staging.example');

  // Cross-account IDOR via the panel account path is rejected by the upstream token scope.
  const cross = await api('/domains/acct-a/482101');
  assert.equal(cross.status, 404);

  // Deleting a seeded account's domain works too (isolated mock dataset).
  const delImported = await api(`/domains/acct-a/${imported.json.domain.id}`, { method: 'DELETE' });
  assert.equal(delImported.status, 200);
  assert.ok(!(await api('/domains')).json.items.some(x => x.domain === 'imported-ui.example'));
});

function addAaaaId(res) { return res.json.record.id; }
