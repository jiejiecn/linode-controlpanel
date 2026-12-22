// Login / first-run setup page (plain script, no framework)
(() => {
  const $ = id => document.getElementById(id);
  const q = new URLSearchParams(location.search);
  // only same-site paths are allowed as a redirect target
  const next = (() => { const n = q.get('next') || '/'; return /^\/(?!\/)/.test(n) && !n.startsWith('/login') ? n : '/'; })();
  let mode = 'login', busy = false, lockTimer = null;

  const show = (el, on = true) => el.classList.toggle('hidden', !on);
  function message(text, tone = 'r') {
    const m = $('msg');
    m.className = `alert ${tone} lp-msg${text ? ' show' : ''}`;
    $('msgText').textContent = text || '';
  }
  async function post(path, body) {
    const res = await fetch('/api/auth/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(data.error || `HTTP ${res.status}`); e.retryAfter = data.retryAfter || 0; throw e; }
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

  function setMode(state) {
    mode = state.configured ? 'login' : 'setup';
    show($('loading'), false); show($('form'));
    if (mode === 'setup') {
      $('title').textContent = '初始化管理员账号';
      $('sub').textContent = '首次使用，请设置登录控制台的管理员账号和密码';
      $('btnText').textContent = '创建并登录';
      $('password').autocomplete = 'new-password';
      $('password').placeholder = '设置密码';
      show($('confirmField')); show($('meterWrap')); show($('userHint'));
      show($('codeField'), !!state.needCode);
      $('username').value = $('username').value || 'admin';
    }
    if (q.get('expired')) message('登录已过期，请重新登录', 'o');
    if (q.get('out')) message('已安全退出登录', 'o');
    (state.needCode ? $('code') : mode === 'setup' || $('username').value ? $('password') : $('username')).focus();
  }

  function lockFor(ms) {
    clearInterval(lockTimer);
    const until = Date.now() + ms;
    $('submit').disabled = true;
    const tick = () => {
      const left = Math.ceil((until - Date.now()) / 1000);
      if (left <= 0) { clearInterval(lockTimer); $('submit').disabled = false; $('btnText').textContent = '登录'; message(''); return; }
      $('btnText').textContent = `请等待 ${left >= 60 ? Math.floor(left / 60) + ' 分 ' + (left % 60) + ' 秒' : left + ' 秒'}`;
    };
    tick(); lockTimer = setInterval(tick, 1000);
  }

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
    $('submit').disabled = true;
    const label = $('btnText').textContent;
    $('btnText').innerHTML = '<span class="spin-ring" style="margin-right:8px;vertical-align:-1px"></span>' + (mode === 'setup' ? '正在创建…' : '正在登录…');
    try {
      await post(mode === 'setup' ? 'setup' : 'login', { username, password, remember, code: $('code').value });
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

  fetch('/api/auth/state').then(r => r.json()).then(s => {
    if (s.authenticated) return location.replace(next);
    setMode(s);
  }).catch(() => { show($('loading'), false); show($('form')); message('无法连接到服务器，请稍后刷新重试'); });
})();
