// Login / first-run setup + optional TOTP two-factor flow (plain script, no framework)
(() => {
  const $ = id => document.getElementById(id);
  const q = new URLSearchParams(location.search);
  // only same-site paths are allowed as a redirect target
  const next = (() => { const n = q.get('next') || '/'; return /^\/(?!\/)/.test(n) && !n.startsWith('/login') ? n : '/'; })();
  const VIEW_IDS = ['form', 'totpForm', 'recoveryForm', 'enrollScan', 'enrollVerify', 'enrollRecovery'];
  const show = (el, on = true) => el.classList.toggle('hidden', !on);

  let appState = { configured: false, twoFactorRequired: false, twoFactorEnrolled: false, pending: null };
  let mode = 'login', busy = false, lockTimer = null;
  let flowStarted = false; // a stale initial /api/auth/state response must not override a login already in progress
  let enrollSecret = '';
  let recoveryCodes = [];

  const idleHTML = {
    totpSubmit: $('totpSubmit').innerHTML,
    recoverySubmit: $('recoverySubmit').innerHTML,
    enrollVerifySubmit: $('enrollVerifySubmit').innerHTML,
  };
  const spinner = '<span class="spin-ring" style="margin-right:8px;vertical-align:-1px"></span>';

  function message(text, tone = 'r') {
    const m = $('msg');
    m.className = `alert ${tone} lp-msg${text ? ' show' : ''}`;
    $('msgText').textContent = text || '';
  }
  async function post(path, body) {
    const res = await fetch('/api/auth/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const e = new Error(data.error || `HTTP ${res.status}`);
      e.retryAfter = data.retryAfter || 0;
      e.left = data.left ?? null;
      e.expired = !!data.expired;
      e.enrollExpired = !!data.enrollExpired;
      e.status = res.status;
      throw e;
    }
    return data;
  }

  // ---- password strength (setup only) ----
  function strength(pw) {
    let s = 0;
    if (pw.length >= 8) s++;
    if (pw.length >= 12) s++;
    if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s++;
    if (/\d/.test(pw) && /[^a-zA-Z0-9]/.test(pw)) s++;
    if (!/[a-zA-Z]/.test(pw) || !/\d/.test(pw)) s = Math.min(s, 1);
    return pw ? Math.max(1, s) : 0;
  }
  function updateMeter() {
    if (mode !== 'setup') return;
    const pw = $('password').value, s = strength(pw);
    $('meter').className = 'lp-meter' + (s ? ' s' + s : '');
    const problem = pw.length < 8 ? '至少 8 位' : !/[a-zA-Z]/.test(pw) || !/\d/.test(pw) ? '需要同时包含字母和数字' : '';
    $('meterText').textContent = !pw ? '至少 8 位，同时包含字母和数字' : problem || ['', '强度：弱', '强度：一般', '强度：较强', '强度：强'][s];
    $('meterText').className = 'hint' + (pw && problem ? ' err' : pw ? ' ok' : '');
    updateConfirm();
  }
  function updateConfirm() {
    const c = $('confirm').value, box = $('confirmBox');
    box.classList.toggle('ok', !!c && c === $('password').value);
    box.classList.toggle('err', !!c && c !== $('password').value);
  }

  // ---- six-cell one-time code input ----
  function setupOtp(prefix, rowId, countId) {
    const boxes = Array.from({ length: 6 }, (_, i) => $(`${prefix}${i}`));
    const digits = () => boxes.map(b => b.value).join('');
    function update() {
      boxes.forEach(b => b.classList.toggle('filled', !!b.value));
      const count = $(countId);
      if (count) count.textContent = `${digits().length} / 6`;
    }
    boxes.forEach((b, i) => {
      b.addEventListener('input', () => {
        b.value = b.value.replace(/\D/g, '').slice(0, 1);
        if (b.value && i < boxes.length - 1) boxes[i + 1].focus();
        update();
      });
      b.addEventListener('keydown', e => {
        if (e.key === 'Backspace' && !b.value && i > 0) { e.preventDefault(); boxes[i - 1].value = ''; boxes[i - 1].focus(); update(); }
        else if (e.key === 'ArrowLeft' && i > 0) { e.preventDefault(); boxes[i - 1].focus(); }
        else if (e.key === 'ArrowRight' && i < boxes.length - 1) { e.preventDefault(); boxes[i + 1].focus(); }
      });
      b.addEventListener('paste', e => {
        const text = (e.clipboardData?.getData('text') || '').replace(/\D/g, '').slice(0, 6);
        if (!text) return;
        e.preventDefault();
        boxes.forEach((box, j) => { box.value = text[j] || ''; });
        update();
        boxes[Math.min(text.length, boxes.length - 1)].focus();
      });
      b.addEventListener('focus', () => b.select?.());
    });
    function reset() {
      boxes.forEach(b => { b.value = ''; b.classList.remove('filled'); });
      update();
      boxes[0].focus();
    }
    function setValue(code) {
      boxes.forEach((b, i) => { b.value = code[i] || ''; });
      update();
    }
    return { boxes, digits, update, reset, setValue };
  }
  const otp = setupOtp('otp', 'otpRow', 'otpCount');
  const eotp = setupOtp('eotp', 'eotpRow', 'eotpCount');

  // 30-second TOTP countdown ring
  function tickCountdown() {
    const secs = 30 - (Math.floor(Date.now() / 1000) % 30);
    const pct = Math.round((secs / 30) * 100);
    const ringStyle = `conic-gradient(#1c946b 0 ${pct}%, rgba(17, 37, 29, .1) ${pct}% 100%)`;
    for (const [ring, text] of [['otpRing', 'otpCountdown'], ['eotpRing', 'eotpCountdown']]) {
      const r = $(ring), t = $(text);
      if (r) r.style.background = ringStyle;
      if (t) t.textContent = `${secs}s`;
    }
  }
  tickCountdown();
  setInterval(tickCountdown, 250);

  function setTitle(title, sub, kicker) {
    $('title').textContent = title;
    $('sub').textContent = sub;
    if (kicker) $('kickerText').textContent = kicker;
  }

  function fillUser(username) {
    const name = username || 'admin';
    $('totpUsername').textContent = name;
    $('totpAvatar').textContent = name.slice(0, 1).toUpperCase();
    $('enrollVerifyUser').textContent = 'Linode Console · ' + name;
    $('qrAccount').textContent = name;
  }

  function resetPasswordFormChrome() {
    const setup = mode === 'setup';
    show($('codeField'), setup && !!appState.needCode);
    show($('confirmField'), setup);
    show($('meterWrap'), setup);
    show($('userHint'), setup);
    $('password').autocomplete = setup ? 'new-password' : 'current-password';
    $('password').placeholder = setup ? '设置密码' : '请输入密码';
    if (setup) $('username').value = $('username').value || 'admin';
    show($('form'));
    const label = setup
      ? (appState.twoFactorRequired ? '创建并绑定登录令牌' : '创建并登录')
      : (appState.twoFactorRequired ? '下一步 · 验证登录令牌' : '登录');
    $('btnText').textContent = label;
    $('submit').disabled = false;
  }

  function setMode(state) {
    mode = state;
    busy = false;
    message('');
    clearInterval(lockTimer);
    show($('loading'), false);
    VIEW_IDS.forEach(id => show($(id), false));
    $('card').classList.toggle('wizard', state.startsWith('enroll'));
    if (state === 'login' || state === 'setup') {
      show($('form'));
      if (state === 'login') {
        setTitle('登录', appState.twoFactorRequired ? '输入账号密码，下一步验证登录令牌（2FA）。' : '请输入管理员账号和密码', 'ADMIN ACCESS');
      } else {
        setTitle('初始化管理员账号', appState.twoFactorRequired ? '首次使用，请设置管理员账号和密码；完成后还需绑定登录令牌。' : '首次使用，请设置登录控制台的管理员账号和密码', 'INITIAL SETUP');
      }
      resetPasswordFormChrome();
      (appState.needCode ? $('code') : state === 'setup' || $('username').value ? $('password') : $('username')).focus();
    } else if (state === 'totp') {
      show($('totpForm'));
      setTitle('验证登录令牌', '打开验证器 App，输入为 Linode Console 生成的 6 位动态码。', 'TWO-FACTOR AUTHENTICATION');
      $('totpSubmit').innerHTML = idleHTML.totpSubmit;
      $('totpSubmit').disabled = false;
      otp.boxes.forEach(b => b.classList.remove('filled'));
      otp.update();
      otp.boxes[0].focus();
    } else if (state === 'recovery') {
      show($('recoveryForm'));
      setTitle('使用恢复码', '输入一个尚未使用的一次性恢复码。', 'RECOVERY CODE');
      $('recoverySubmit').innerHTML = idleHTML.recoverySubmit;
      $('recoverySubmit').disabled = false;
      $('recoveryCode').value = '';
      $('recoveryCode').focus();
    } else if (state === 'enrollScan') {
      show($('enrollScan'));
      setTitle('绑定登录令牌', '使用身份验证器 App 扫描二维码，然后输入它显示的 6 位动态码。', 'LOGIN TOKEN · STEP 1 OF 2');
    } else if (state === 'enrollVerify') {
      show($('enrollVerify'));
      setTitle('输入 6 位动态码', '打开验证器 App，找到 Linode Console，输入当前显示的 6 位数字。', 'LOGIN TOKEN · STEP 1 OF 2 · VERIFY');
      $('enrollVerifySubmit').innerHTML = idleHTML.enrollVerifySubmit;
      $('enrollVerifySubmit').disabled = false;
      eotp.reset();
    } else if (state === 'enrollRecovery') {
      show($('enrollRecovery'));
      setTitle('保存恢复码', '如果手机丢失或无法使用验证器，可使用恢复码登录。每个恢复码只能使用一次。', 'RECOVERY CODES · STEP 2 OF 2');
      $('recoverySaved').checked = false;
      $('enrollFinish').disabled = true;
      $('recoveryCount').textContent = `${recoveryCodes.length} / ${recoveryCodes.length} 个恢复码可用`;
    }
  }

  function renderQr(uri) {
    try {
      if (typeof qrcode !== 'function') throw new Error('qr library missing');
      const qr = qrcode(0, 'M');
      qr.addData(uri);
      qr.make();
      $('qrBox').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true, alt: { text: '绑定登录令牌的二维码' } });
    } catch (e) {
      $('qrBox').textContent = '二维码生成失败，请使用下方手动密钥。';
    }
  }

  async function beginEnrollment() {
    try {
      const data = await post('enroll-start', {});
      enrollSecret = data.secret;
      $('manualSecret').textContent = data.secret;
      fillUser(data.account || appState.user || $('username').value.trim());
      renderQr(data.otpauthUri);
      return true;
    } catch (err) {
      if (err.expired) {
        setMode(appState.configured ? 'login' : 'setup');
        message(err.message || '绑定已超时，请重新登录');
      } else message(err.message);
      return false;
    }
  }

  async function startEnrollmentFromLogin(username) {
    appState.needCode = false;
    setMode('enrollScan');
    fillUser(username || appState.user || $('username').value.trim());
    await beginEnrollment();
  }

  function renderRecoveryCodes(codes) {
    recoveryCodes = codes.slice();
    const grid = $('recoveryGrid');
    grid.innerHTML = '';
    for (const code of recoveryCodes) {
      const span = document.createElement('span');
      span.className = 'recovery-code';
      span.textContent = code;
      grid.appendChild(span);
    }
  }

  function restoreAfterError(btn, html) {
    if (!btn) return;
    btn.disabled = false;
    if (html !== undefined) btn.innerHTML = html;
  }

  function lockButton(btn, html, ms) {
    clearInterval(lockTimer);
    const until = Date.now() + ms;
    btn.disabled = true;
    const tick = () => {
      const left = Math.ceil((until - Date.now()) / 1000);
      if (left <= 0) {
        clearInterval(lockTimer); btn.disabled = false; btn.innerHTML = html;
        if (mode === 'login' || mode === 'setup') $('btnText').textContent = (mode === 'setup' ? '创建并登录' : '登录');
        return;
      }
      btn.textContent = `请等待 ${left >= 60 ? Math.floor(left / 60) + ' 分 ' + (left % 60) + ' 秒' : left + ' 秒'}`;
    };
    tick();
    lockTimer = setInterval(tick, 1000);
  }

  function lockFor(ms) {
    clearInterval(lockTimer);
    const until = Date.now() + ms;
    $('submit').disabled = true;
    const setup = mode === 'setup';
    const tick = () => {
      const left = Math.ceil((until - Date.now()) / 1000);
      if (left <= 0) {
        clearInterval(lockTimer); $('submit').disabled = false;
        $('btnText').textContent = setup
          ? (appState.twoFactorRequired ? '创建并绑定登录令牌' : '创建并登录')
          : (appState.twoFactorRequired ? '下一步 · 验证登录令牌' : '登录');
        message('');
        return;
      }
      $('btnText').textContent = `请等待 ${left >= 60 ? Math.floor(left / 60) + ' 分 ' + (left % 60) + ' 秒' : left + ' 秒'}`;
    };
    tick(); lockTimer = setInterval(tick, 1000);
  }

  async function abandonToLogin() {
    try { await post('logout', {}); } catch {}
    setMode(appState.configured ? 'login' : 'setup');
  }

  // ---- password step (login or initial admin setup) ----
  $('form').addEventListener('submit', async e => {
    e.preventDefault();
    if (busy) return;
    const username = $('username').value.trim(), password = $('password').value, remember = $('remember').checked;
    if (!username) { message('请输入用户名'); return $('username').focus(); }
    if (!password) { message('请输入密码'); return $('password').focus(); }
    if (mode === 'setup') {
      if (!/^[a-zA-Z0-9_.@-]{3,32}$/.test(username)) { message('用户名为 3–32 位字母、数字或 _ . @ -'); return $('username').focus(); }
      if (password.length < 8 || !/[a-zA-Z]/.test(password) || !/\d/.test(password)) { message('密码至少 8 位，并同时包含字母和数字'); return $('password').focus(); }
      if (password !== $('confirm').value) { message('两次输入的密码不一致'); return $('confirm').focus(); }
    }
    busy = true; message('');
    flowStarted = true;
    $('submit').disabled = true;
    const wasSetup = mode === 'setup';
    const label = $('btnText').textContent;
    $('btnText').innerHTML = spinner + (wasSetup ? '正在创建…' : '正在登录…');
    try {
      const data = await post(wasSetup ? 'setup' : 'login', { username, password, remember, code: $('code').value });
      appState.configured = true;
      if (data.next === 'totp') {
        appState.pending = 'totp';
        busy = false; $('submit').disabled = false; $('btnText').textContent = label;
        fillUser(data.user || username);
        setMode('totp');
        return;
      }
      if (data.next === 'enroll') {
        appState.pending = 'enroll';
        busy = false; $('submit').disabled = false; $('btnText').textContent = label;
        await startEnrollmentFromLogin(data.user || username);
        return;
      }
      $('btnText').textContent = '登录成功，正在进入…';
      location.replace(next);
    } catch (err) {
      busy = false; $('submit').disabled = false; $('btnText').textContent = label;
      message(err.message);
      if (err.retryAfter) lockFor(err.retryAfter);
      else { $('password').select(); $('password').focus(); }
    }
  });

  $('eye').addEventListener('click', () => {
    const p = $('password'), c = $('confirm'), t = p.type === 'password' ? 'text' : 'password';
    p.type = t; c.type = t; $('eye').title = t === 'text' ? '隐藏密码' : '显示密码';
  });
  $('password').addEventListener('input', updateMeter);
  $('confirm').addEventListener('input', updateConfirm);
  const caps = e => { if (e.getModifierState) show($('capsTip'), e.getModifierState('CapsLock')); };
  ['password', 'confirm'].forEach(id => { $(id).addEventListener('keyup', caps); $(id).addEventListener('keydown', caps); });

  // ---- TOTP step ----
  $('totpForm').addEventListener('submit', async e => {
    e.preventDefault();
    if (busy) return;
    const code = otp.digits();
    if (code.length !== 6) { message('请输入 6 位动态码'); otp.boxes.find(b => !b.value)?.focus(); return; }
    busy = true; message('');
    const btn = $('totpSubmit');
    btn.disabled = true;
    btn.innerHTML = spinner + '正在验证…';
    try {
      await post('totp', { code });
      btn.innerHTML = '验证成功，正在进入…';
      location.replace(next);
    } catch (err) {
      busy = false;
      restoreAfterError(btn, idleHTML.totpSubmit);
      message(err.message);
      if (err.retryAfter) lockButton(btn, idleHTML.totpSubmit, err.retryAfter);
      else if (err.expired) abandonToLogin();
      else { otp.reset(); }
    }
  });
  $('showRecovery').addEventListener('click', () => { setMode('recovery'); });
  $('backToPassword').addEventListener('click', abandonToLogin);
  $('totpSwitch').addEventListener('click', abandonToLogin);

  // ---- recovery-code login step ----
  $('recoveryForm').addEventListener('submit', async e => {
    e.preventDefault();
    if (busy) return;
    const code = $('recoveryCode').value.trim();
    if (!code) { message('请输入恢复码'); $('recoveryCode').focus(); return; }
    busy = true; message('');
    const btn = $('recoverySubmit');
    btn.disabled = true;
    btn.innerHTML = spinner + '正在验证…';
    try {
      await post('recovery', { code });
      btn.innerHTML = '验证成功，正在进入…';
      location.replace(next);
    } catch (err) {
      busy = false;
      restoreAfterError(btn, idleHTML.recoverySubmit);
      message(err.message);
      if (err.retryAfter) lockButton(btn, idleHTML.recoverySubmit, err.retryAfter);
      else if (err.expired) abandonToLogin();
      else { $('recoveryCode').select(); $('recoveryCode').focus(); }
    }
  });
  $('backToTotp').addEventListener('click', () => setMode('totp'));

  // ---- first-login login-token enrollment ----
  $('enrollNext').addEventListener('click', () => { setMode('enrollVerify'); });
  $('enrollRescan').addEventListener('click', async () => { setMode('enrollScan'); await beginEnrollment(); });
  $('enrollLogout').addEventListener('click', async () => { try { await post('logout', {}); } catch {} location.href = '/login.html'; });

  async function copyText(text, okMsg) {
    try {
      await navigator.clipboard.writeText(text);
      message(okMsg, 'o');
      setTimeout(() => { if (!busy) message(''); }, 2200);
    } catch {
      message('浏览器不允许访问剪贴板，请手动选择复制', 'r');
    }
  }
  $('copySecret').addEventListener('click', () => copyText(enrollSecret, '密钥已复制到剪贴板'));

  $('enrollVerify').addEventListener('submit', async e => {
    e.preventDefault();
    if (busy) return;
    const code = eotp.digits();
    if (code.length !== 6) { message('请输入 6 位动态码'); eotp.boxes.find(b => !b.value)?.focus(); return; }
    busy = true; message('');
    const btn = $('enrollVerifySubmit');
    btn.disabled = true;
    btn.innerHTML = spinner + '正在验证…';
    try {
      const data = await post('enroll-verify', { code });
      busy = false;
      renderRecoveryCodes(data.recoveryCodes || []);
      setMode('enrollRecovery');
    } catch (err) {
      busy = false;
      restoreAfterError(btn, idleHTML.enrollVerifySubmit);
      message(err.message);
      if (err.retryAfter) lockButton(btn, idleHTML.enrollVerifySubmit, err.retryAfter);
      else if (err.enrollExpired) {
        setMode('enrollScan');
        await beginEnrollment();
        message('二维码已过期，已为你重新生成，请重新扫码', 'o');
      } else if (err.expired) {
        setMode(appState.configured ? 'login' : 'setup');
        message(err.message || '绑定已超时，请重新登录');
      } else { eotp.reset(); }
    }
  });

  // ---- one-time recovery codes after enrollment ----
  $('recoverySaved').addEventListener('change', () => { $('enrollFinish').disabled = !$('recoverySaved').checked; });
  $('enrollFinish').addEventListener('click', () => { if (!$('recoverySaved').checked) return; location.replace(next); });
  $('copyCodes').addEventListener('click', () => copyText(recoveryCodes.join('\n'), '恢复码已全部复制'));
  $('downloadCodes').addEventListener('click', () => {
    const text = ['Linode Console recovery codes', `Account: ${$('totpUsername').textContent || 'admin'}`, 'Each code can be used once. Store this file offline.', '', ...recoveryCodes, ''].join('\r\n');
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'linode-console-recovery-codes.txt';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });

  // ---- boot ----
  fetch('/api/auth/state').then(r => r.json()).then(s => {
    if (flowStarted) return;
    appState = { ...appState, ...s };
    if (s.authenticated) return location.replace(next);
    fillUser(s.user || 'admin');
    if (s.pending === 'totp') { setMode('totp'); return; }
    if (s.pending === 'enroll') { startEnrollmentFromLogin(s.user || $('username').value.trim()); return; }
    setMode(s.configured ? 'login' : 'setup');
  }).catch(() => { show($('loading'), false); show($('form')); message('无法连接到服务器，请稍后刷新重试'); });
})();
