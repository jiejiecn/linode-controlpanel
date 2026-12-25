/* LUMEN · Access Control & 2FA mockups — shared topbar / icon helpers (design only, no production code) */
(function () {
  const s = (d, w = 1.8) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const EXTRA = {
    users: s('<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>', 1.9),
    user: s('<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>', 1.9),
    phone: s('<rect x="6" y="2.5" width="12" height="19" rx="2.5"/><path d="M10.5 19h3"/>', 1.9),
    qr: s('<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v.01M14 20v.01M20 20v.01M17.5 17.5v2.5M20 17.5h.01"/>', 1.9),
    mail: s('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3.5 7l8.5 6 8.5-6"/>', 1.8),
    filter: s('<path d="M3 5h18l-7 8v6l-4-2v-4z"/>', 1.8),
    rotate: s('<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/>', 1.9),
    arrowdown: s('<path d="M12 4v15M6 13l6 6 6-6"/>', 1.9),
    more: s('<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>', 1.8),
  };

  const allIcons = () => Object.assign({}, window.LKEIcons || {}, EXTRA);
  const ic = (name, size = 's') => {
    const map = allIcons();
    return `<span class="ico ${size}" aria-hidden="true">${map[name] || ''}</span>`;
  };
  const hydrate = (root = document) => {
    const map = allIcons();
    root.querySelectorAll('[data-ic]').forEach(el => {
      if (el.dataset.hydrated) return;
      el.innerHTML = map[el.dataset.ic] || '';
      el.dataset.hydrated = '1';
    });
  };

  function topbar(opts) {
    const o = opts || {};
    let html = window.LumenMenu.topbar('after', { active: o.active || 'instances' });
    if (o.role === 'owner') {
      const on = o.active === 'users';
      const link = `<button class="lum-nav-link${on ? ' on' : ''}">成员<span class="lum-nav-count">5</span>${on ? '<i class="lum-nav-active"></i>' : ''}</button>`;
      html = html.replace('</nav>', link + '</nav>');
    } else {
      // Ordinary users never see the "add account" entry: Linode accounts stay admin-managed.
      html = html.replace(/<button class="btn lum-addbtn"[^>]*>.*?<\/button>/, '');
      // Counts are scoped to the accounts this member can see (5 instances over 2 accounts in this mock).
      html = html.replace('<span class="lum-nav-count">24</span>', '<span class="lum-nav-count">5</span>')
                 .replace('<span class="lum-nav-count">3</span>', '<span class="lum-nav-count">2</span>')
                 .replace('<span class="lum-nav-count">6</span>', '<span class="lum-nav-count">3</span>');
    }
    if (o.initial) html = html.replace('<button class="lum-user-btn">A</button>', `<button class="lum-user-btn">${o.initial}</button>`);
    return html;
  }

  function init(opts) {
    const bar = document.getElementById('topbar');
    if (bar) bar.outerHTML = topbar(opts || {});
    hydrate();
  }

  window.AuthUI = { ic, hydrate, topbar, init, EXTRA };
})();
