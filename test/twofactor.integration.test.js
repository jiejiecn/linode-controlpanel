import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { totpCode } from '../server/totp.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'linode-lumen-2fa-test-'));
const children = [];

function start(file, env, ready) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [file], { cwd: root, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    children.push(child);
    let out = '', err = '';
    const timer = setTimeout(() => reject(new Error(`timeout starting ${file}: ${out} ${err}`)), 8000);
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => { out += chunk; if (out.includes(ready)) { clearTimeout(timer); resolve(child); } });
    child.stderr.on('data', chunk => { err += chunk; });
    child.on('exit', code => { if (!out.includes(ready)) { clearTimeout(timer); reject(new Error(`${file} exited ${code}: ${out} ${err}`)); } });
  });
}
function stop(child) {
  return new Promise(resolve => {
    if (!child || child.exitCode !== null || child.signalCode !== null) return resolve();
    const done = () => { clearTimeout(timer); resolve(); };
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} resolve(); }, 3000);
    child.once('exit', done);
    child.kill();
  });
}
const cookiesOf = res => typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [res.headers.get('set-cookie')].filter(Boolean);
const cookieOf = (res, name) => {
  for (const raw of cookiesOf(res)) { const first = raw.split(';')[0]; if (first.startsWith(name + '=')) return first; }
  return '';
};

test('2FA: opt-in config, first-login enrollment, TOTP / recovery login, and toggle-off/on behaviour', async t => {
  const dataFile = path.join(dir, 'tokens.json');
  const authFile = path.join(dir, 'auth.json');
  const configOn = path.join(dir, 'config-on.json');
  const configOff = path.join(dir, 'config-off.json');
  fs.writeFileSync(dataFile, '[]');
  fs.writeFileSync(configOn, JSON.stringify({ security: { require2fa: true } }));
  fs.writeFileSync(configOff, JSON.stringify({ security: { require2fa: false } }));
  t.after(async () => {
    for (const c of children) await stop(c);
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 }); } catch {}
  });

  const envFor = (port, config) => ({
    PORT: String(port), HOST: '127.0.0.1', DATA_FILE: dataFile, AUTH_FILE: authFile, PANEL_CONFIG_FILE: config,
  });
  const baseA = 'http://127.0.0.1:18251';
  let serverA = await start('server/index.js', envFor(18251, configOn), 'Linode Panel:');
  const post = async (base, pathname, body, cookie) => {
    const res = await fetch(base + pathname, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body || {}),
    });
    return { status: res.status, json: await res.json().catch(() => ({})), res };
  };
  const getState = async (base, cookie) => {
    const res = await fetch(base + '/api/auth/state', { headers: cookie ? { cookie } : {} });
    return { status: res.status, json: await res.json() };
  };

  // login page assets are public
  assert.equal((await fetch(baseA + '/login.html')).status, 200);
  assert.equal((await fetch(baseA + '/login-2fa.css')).status, 200);
  assert.equal((await fetch(baseA + '/vendor/qrcode.js')).status, 200);
  const loginHtml = await (await fetch(baseA + '/login.html')).text();
  assert.match(loginHtml, /id="totpForm"/);
  assert.match(loginHtml, /id="enrollScan"/);
  assert.match(loginHtml, /id="enrollRecovery"/);

  const initial = await getState(baseA);
  assert.equal(initial.json.configured, false);
  assert.equal(initial.json.twoFactorRequired, true);
  assert.equal(initial.json.authenticated, false);

  // initial setup with 2FA on must NOT issue a session yet; it issues a pending enrollment challenge.
  const setup = await post(baseA, '/api/auth/setup', { username: 'admin', password: 'PanelLock#2026', remember: true });
  assert.equal(setup.status, 200);
  assert.equal(setup.json.next, 'enroll');
  const pendingEnroll = cookieOf(setup.res, 'lp_2fa');
  assert.ok(pendingEnroll, 'pending enrollment cookie');
  assert.equal(cookieOf(setup.res, 'lp_session'), '');
  assert.equal((await fetch(baseA + '/api/accounts', { headers: { cookie: pendingEnroll } })).status, 401);
  // A pending-2FA token must not be accepted when replayed under the session cookie name.
  const pendingValue = pendingEnroll.slice(pendingEnroll.indexOf('=') + 1);
  const forgedSession = 'lp_session=' + pendingValue;
  assert.equal((await getState(baseA, forgedSession)).json.authenticated, false);
  assert.equal((await fetch(baseA + '/api/accounts', { headers: { cookie: forgedSession } })).status, 401);
  const statePending = await getState(baseA, pendingEnroll);
  assert.equal(statePending.json.authenticated, false);
  assert.equal(statePending.json.pending, 'enroll');

  const enrollStart = await post(baseA, '/api/auth/enroll-start', {}, pendingEnroll);
  assert.equal(enrollStart.status, 200);
  assert.ok(enrollStart.json.secret && enrollStart.json.otpauthUri.startsWith('otpauth://totp/'));
  assert.equal(enrollStart.json.account, 'admin');
  const secret = enrollStart.json.secret;

  const actual1 = totpCode(secret, { now: Date.now() });
  const wrong = actual1 === '000000' ? '000001' : '000000';
  const badVerify = await post(baseA, '/api/auth/enroll-verify', { code: wrong }, pendingEnroll);
  assert.equal(badVerify.status, 401);
  assert.match(badVerify.json.error, /不正确/);

  const verify = await post(baseA, '/api/auth/enroll-verify', { code: totpCode(secret, { now: Date.now() }) }, pendingEnroll);
  assert.equal(verify.status, 200);
  assert.equal(verify.json.recoveryCodes.length, 10);
  const session1 = cookieOf(verify.res, 'lp_session');
  assert.ok(session1, 'session cookie after successful enrollment');
  const recoveryCodes = verify.json.recoveryCodes;
  const authed1 = await getState(baseA, session1);
  assert.equal(authed1.json.authenticated, true);
  assert.equal(authed1.json.twoFactorRequired, true);
  assert.equal(authed1.json.twoFactorEnrolled, true);
  assert.equal(authed1.json.recoveryRemaining, 10);

  // Second login: password -> pending TOTP -> dynamic code -> session.
  const loginTotp = await post(baseA, '/api/auth/login', { username: 'admin', password: 'PanelLock#2026', remember: false });
  assert.equal(loginTotp.status, 200);
  assert.equal(loginTotp.json.next, 'totp');
  const pendingTotp = cookieOf(loginTotp.res, 'lp_2fa');
  assert.ok(pendingTotp);
  assert.equal(cookieOf(loginTotp.res, 'lp_session'), '');
  assert.equal((await getState(baseA, pendingTotp)).json.pending, 'totp');
  assert.equal((await fetch(baseA + '/api/accounts', { headers: { cookie: pendingTotp } })).status, 401);

  // The enrollment code cannot be replayed as a login code.
  const replay = await post(baseA, '/api/auth/totp', { code: actual1 }, pendingTotp);
  assert.equal(replay.status, 401);
  const nextCode = totpCode(secret, { now: Date.now() + 30000 });
  const totpLogin = await post(baseA, '/api/auth/totp', { code: nextCode }, pendingTotp);
  assert.equal(totpLogin.status, 200);
  const session2 = cookieOf(totpLogin.res, 'lp_session');
  assert.ok(session2);
  assert.equal((await getState(baseA, session2)).json.authenticated, true);

  // Recovery-code login consumes the code exactly once.
  const loginRec = await post(baseA, '/api/auth/login', { username: 'admin', password: 'PanelLock#2026' });
  assert.equal(loginRec.json.next, 'totp');
  const pendingRec = cookieOf(loginRec.res, 'lp_2fa');
  const recLogin = await post(baseA, '/api/auth/recovery', { code: recoveryCodes[0] }, pendingRec);
  assert.equal(recLogin.status, 200);
  assert.equal(recLogin.json.recoveryRemaining, 9);
  const session3 = cookieOf(recLogin.res, 'lp_session');
  assert.ok(session3);
  assert.equal((await getState(baseA, session3)).json.recoveryRemaining, 9);

  const loginReuse = await post(baseA, '/api/auth/login', { username: 'admin', password: 'PanelLock#2026' });
  const pendingReuse = cookieOf(loginReuse.res, 'lp_2fa');
  const reused = await post(baseA, '/api/auth/recovery', { code: recoveryCodes[0] }, pendingReuse);
  assert.equal(reused.status, 401);

  // Turning 2FA off via the config file: password alone signs in (new server process, same auth store).
  await stop(serverA); serverA = null;
  const baseB = 'http://127.0.0.1:18252';
  let serverB = await start('server/index.js', envFor(18252, configOff), 'Linode Panel:');
  const stateOff = await getState(baseB);
  assert.equal(stateOff.json.twoFactorRequired, false);
  assert.equal(stateOff.json.twoFactorEnrolled, true); // binding data is retained while off
  const offLogin = await post(baseB, '/api/auth/login', { username: 'admin', password: 'PanelLock#2026', remember: true });
  assert.equal(offLogin.status, 200);
  assert.equal(offLogin.json.next, undefined);
  const offSession = cookieOf(offLogin.res, 'lp_session');
  assert.ok(offSession);
  assert.equal(cookieOf(offLogin.res, 'lp_2fa'), '');
  assert.equal((await getState(baseB, offSession)).json.authenticated, true);

  // Turning it back on bumps the session version: the password-only session above is no longer accepted,
  // and the retained TOTP binding is required again (no new enrollment needed).
  await stop(serverB); serverB = null;
  const baseC = 'http://127.0.0.1:18253';
  await start('server/index.js', envFor(18253, configOn), 'Linode Panel:');
  assert.equal((await getState(baseC, offSession)).json.authenticated, false);
  const backOn = await post(baseC, '/api/auth/login', { username: 'admin', password: 'PanelLock#2026' });
  assert.equal(backOn.status, 200);
  assert.equal(backOn.json.next, 'totp');
  assert.ok(cookieOf(backOn.res, 'lp_2fa'));
});
