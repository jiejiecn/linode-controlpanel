/* LUMEN / concise — shared static icon set + topbar renderer for the design mockups only */
(function () {
  const p = (d, w = 1.8) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ICONS = {
    gauge: p('<path d="M12 14l4-4"/><path d="M3.5 18a9 9 0 1 1 17 0"/>', 1.9),
    server: p('<rect x="3" y="4" width="18" height="7" rx="1.5"/><rect x="3" y="13" width="18" height="7" rx="1.5"/><circle cx="7" cy="7.5" r=".8" fill="currentColor"/><circle cx="7" cy="16.5" r=".8" fill="currentColor"/>'),
    k8s: p('<path d="M12 2.5l8.2 4v9L12 21.5l-8.2-6v-9z"/><circle cx="12" cy="12" r="2.6"/><path d="M12 5.5v3.9M12 14.6v3.9M6.4 8.6l3.4 2M14.2 13.4l3.4 2M17.6 8.6l-3.4 2M9.8 13.4l-3.4 2"/>', 1.7),
    layers: p('<path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/>', 1.9),
    key: p('<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3"/>', 1.8),
    dollar: p('<path d="M12 3v18M16.5 7.5c0-1.7-2-3-4.5-3s-4.5 1.3-4.5 3 2 2.6 4.5 3 4.5 1.3 4.5 3-2 3-4.5 3-4.5-1.3-4.5-3"/>', 1.8),
    activity: p('<path d="M3 12h4l3-8 4 16 3-8h4"/>', 1.9),
    chev: p('<path d="M6 9l6 6 6-6"/>', 2),
    chevLeft: p('<path d="M15 6l-6 6 6 6"/>', 2),
    arrowRight: p('<path d="M5 12h14M13 6l6 6-6 6"/>', 1.9),
    arrowUpRight: p('<path d="M7 17L17 7M9 7h8v8"/>', 1.9),
    search: p('<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>', 1.9),
    plus: p('<path d="M12 5v14M5 12h14"/>', 2),
    bolt: p('<path d="M13 2.5L5 13.3h6.2L10.8 21.5 19 10.7h-6.2z"/>', 1.9),
    message: p('<path d="M4 5.5h16v10.8H9.2L4 20V5.5z"/><path d="M8.2 9.3h7.6M8.2 12.4h4.8"/>', 1.8),
    refresh: p('<path d="M20 6v5h-5"/><path d="M19.3 11A7.5 7.5 0 1 0 20 15"/>', 1.9),
    download: p('<path d="M12 3v12M7.5 10.5L12 15l4.5-4.5M4 20h16"/>', 1.9),
    power: p('<path d="M12 3v9"/><path d="M6.3 6.8a8 8 0 1 0 11.4 0"/>', 1.9),
    powerOff: p('<path d="M12 3v8"/><path d="M6.3 6.8a8 8 0 1 0 11.4 0"/>', 1.9),
    more: p('<circle cx="5" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.2" fill="currentColor" stroke="none"/>', 1.9),
    trash: p('<path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13M10 11v5M14 11v5"/>', 1.8),
    copy: p('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>', 1.8),
    monitor: p('<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>', 1.8),
    info: p('<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.5v.01"/>', 1.8),
    alert: p('<path d="M12 3.5L2.8 19.5h18.4L12 3.5z"/><path d="M12 9v5M12 16.5v.01"/>', 1.8),
    brush: p('<path d="M14 4l6 6-7.5 7.5-6-6L14 4z"/><path d="M6.5 11.5L3 15c1.8-.3 3 .5 3 3l4.5-3.5"/>', 1.8),
    calendar: p('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4M17 3v4M3 10h18"/>', 1.8),
    sort: p('<path d="M8 5v14M5 8l3-3 3 3M16 19V5M13 16l3 3 3-3"/>', 1.8),
    eye: p('<path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z"/><circle cx="12" cy="12" r="2.5"/>', 1.8),
    link: p('<path d="M10 13.5a4.5 4.5 0 0 0 6.4.2l2.3-2.3a4.5 4.5 0 0 0-6.4-6.4L11 6.4"/><path d="M14 10.5a4.5 4.5 0 0 0-6.4-.2L5.3 12.6a4.5 4.5 0 0 0 6.4 6.4L13 17.6"/>', 1.8),
    arrowDown: p('<path d="M12 4v16M6 14l6 6 6-6"/>', 1.9),
    check: p('<path d="M5 12.5l4.5 4.5L19 7.5"/>', 2.2),
  };

  function hydrate(root) {
    (root || document).querySelectorAll('[data-icon]').forEach(el => {
      if (!el.classList.contains('ico')) el.classList.add('ico');
      const name = el.getAttribute('data-icon');
      if (ICONS[name]) el.innerHTML = ICONS[name];
    });
  }

  function topbar(opts) {
    opts = opts || {};
    const active = opts.active || 'overview';
    const search = opts.search || '';
    const icon = (name, cls) => `<span class="ico ${cls || 's'}">${ICONS[name] || ''}</span>`;
    const link = (key, label, count, cls) => `<button class="lum-nav-link ${cls || ''} ${active === key ? 'on' : ''}">${label}${count != null ? `<span class="lum-nav-count">${count}</span>` : ''}${active === key ? '<i class="lum-nav-active"></i>' : ''}</button>`;
    const group = (key, label) => `<div class="lum-nav-drop"><button class="lum-nav-link lum-nav-group ${active === key ? 'on' : ''}">${label}${icon('chev', 'xs')}</button></div>`;
    const splitOn = active === 'instances' || active === 'compute';
    return `
      <div class="lum-brand">
        <span class="lum-logo"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="5.4" width="14" height="3.4" rx="1.7" fill="#fff"/><rect x="5" y="10.3" width="10.4" height="3.4" rx="1.7" fill="#fff" opacity=".64"/><rect x="5" y="15.2" width="6.5" height="3.4" rx="1.7" fill="#ff7444"/></svg></span>
        <span class="lum-brand-word">Linode</span><span class="lum-brand-badge">CONSOLE</span>
      </div>
      <nav class="lum-nav" aria-label="主导航">
        ${link('overview', '概览')}
        <div class="lum-nav-split ${splitOn ? 'on' : ''}">
          <button class="lum-nav-main">云主机<span class="lum-nav-count">24</span>${splitOn ? '<i class="lum-nav-active"></i>' : ''}</button>
          <button class="lum-nav-caret" aria-label="展开云主机二级菜单">${icon('chev', 'xs')}</button>
        </div>
        ${link('lke', 'Kubernetes', 3)}
        ${group('network', '网络')}
        ${link('volumes', '块存储', 6)}
        ${link('credentials', '凭据', 0)}
        ${group('cost', '费用')}
        ${group('logs', '日志')}
      </nav>
      <span class="sp"></span>
      <div class="lum-top-actions">
        ${search ? `<label class="lum-search">${icon('search', 's')}<input placeholder="${search}" readonly aria-label="${search}" /><kbd>Ctrl K</kbd></label>` : ''}
        <button class="lum-ticketbtn">${icon('message', 's')}工单<span class="lum-ticket-badge">2</span></button>
        <button class="lum-bootbtn">${icon('bolt', 's')}快速开机</button>
        <button class="lum-addbtn">${icon('plus', 's')}添加账号</button>
        <button class="lum-user-btn" aria-label="管理员 admin">A</button>
      </div>`;
  }

  window.Concise = { ICONS, icon: (name, cls) => `<span class="ico ${cls || 's'}">${ICONS[name] || ''}</span>`, hydrate, topbar };
})();
