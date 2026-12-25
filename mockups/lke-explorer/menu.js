/* LUMEN · Navigation refresh — shared static mock renderer (no production code) */
(function () {
  const s = (d, w = 1.8) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const ICONS = {
    server: s('<rect x="3" y="4" width="18" height="7" rx="1.5"/><rect x="3" y="13" width="18" height="7" rx="1.5"/><circle cx="7" cy="7.5" r=".8" fill="currentColor"/><circle cx="7" cy="16.5" r=".8" fill="currentColor"/>'),
    lb: s('<circle cx="12" cy="5" r="2.5"/><circle cx="5" cy="19" r="2.5"/><circle cx="12" cy="19" r="2.5"/><circle cx="19" cy="19" r="2.5"/><path d="M12 7.5v9M12 10l-6 6.5M12 10l6 6.5"/>'),
    disk: s('<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6"/><path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>'),
    key: s('<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3"/>'),
    search: s('<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>'),
    globe: s('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18"/>'),
    plus: s('<path d="M12 5v14M5 12h14"/>', 2),
    check: s('<path d="M5 12.5l4.5 4.5L19 7.5"/>', 2.2),
    x: s('<path d="M6 6l12 12M18 6L6 18"/>', 2),
    chev: s('<path d="M6 9l6 6 6-6"/>', 2),
    shield: s('<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7l8-4z"/><path d="M8.5 12l2.5 2.5 4.5-4.5"/>', 1.9),
    activity: s('<path d="M3 12h4l3-8 4 16 3-8h4"/>', 1.9),
    gauge: s('<path d="M12 14l4-4"/><path d="M3.5 18a9 9 0 1 1 17 0"/>', 1.9),
    layers: s('<path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/>', 1.9),
    wifi: s('<path d="M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M12 19.5v.01"/>', 2),
    k8s: s('<path d="M12 2.5l8.2 4v9L12 21.5l-8.2-6v-9z"/><circle cx="12" cy="12" r="2.6"/><path d="M12 5.5v3.9M12 14.6v3.9M6.4 8.6l3.4 2M14.2 13.4l3.4 2M17.6 8.6l-3.4 2M9.8 13.4l-3.4 2"/>', 1.7),
    image: s('<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.8"/><path d="M21 15l-5-5-9 10"/>'),
    back: s('<path d="M15 6l-6 6 6 6"/>', 2),
    network: s('<rect x="9" y="2.5" width="6" height="5" rx="1"/><rect x="2.5" y="16.5" width="6" height="5" rx="1"/><rect x="15.5" y="16.5" width="6" height="5" rx="1"/><path d="M12 7.5v4.5M5.5 16.5V12h13v4.5"/>'),
    wrench: s('<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z"/>'),
    grid: s('<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>'),
    dollar: s('<path d="M12 3v18M16.5 7.5c0-1.7-2-3-4.5-3s-4.5 1.3-4.5 3 2 2.6 4.5 3 4.5 1.3 4.5 3-2 3-4.5 3-4.5-1.3-4.5-3"/>'),
    message: s('<path d="M4 5.5h16v10.8H9.2L4 20V5.5z"/><path d="M8.2 9.3h7.6M8.2 12.4h4.8"/>', 1.8),
    bolt: s('<path d="M13 2.5L5 13.3h6.2L10.8 21.5 19 10.7h-6.2z"/>', 1.9),
    arrowr: s('<path d="M5 12h14M13 6l6 6-6 6"/>', 2),
  };

  const DATA = {
    overview: { label: '概览', icon: 'gauge', noCount: true },
    instances: { label: '云主机', icon: 'server', count: 24 },
    boot: { label: '开机模板', icon: 'bolt', noCount: true },
    nodebalancers: { label: '负载均衡', icon: 'lb', count: 4 },
    volumes: { label: '块存储', icon: 'disk', count: 6 },
    lke: { label: 'Kubernetes', icon: 'k8s', count: 3 },
    images: { label: '镜像', icon: 'image', count: 6 },
    credentials: { label: '凭据', icon: 'key', count: 2 },
    vpcs: { label: 'VPC', icon: 'network', noCount: true },
    firewalls: { label: '防火墙', icon: 'shield', noCount: true },
    placementgroups: { label: '置放群组', icon: 'grid', noCount: true },
    events: { label: '操作日志', icon: 'activity', noCount: true },
    maintenance: { label: '维护日志', icon: 'wrench', noCount: true },
    tickets: { label: '支持工单', icon: 'message', noCount: true, badge: 3 },
    billing: { label: '历史账单', icon: 'dollar', noCount: true },
    transfer: { label: '流量使用', icon: 'wifi', noCount: true },
  };
  const SUBS = {
    overview: '跨账号云资源总览、待付费用与支持工单状态',
    instances: '管理 3 个账号下的云主机实例；查看规格、IP、流量与监控',
    boot: '用可复用的开机配方快速创建主机；一次确认，自动完成创建、凭据、网络与开机',
    nodebalancers: '管理公网入口、监听端口与后端节点健康状态',
    volumes: '管理块存储卷、挂载关系与容量',
    lke: '管理 LKE 集群、节点池与版本',
    images: '管理私有镜像、地域副本与公共镜像',
    credentials: '集中管理 SSH 公钥与 HTTPS 证书，创建主机和负载均衡时直接引用',
    vpcs: '跨地域虚拟私有网络与子网',
    firewalls: '统一管理云端防火墙规则与设备绑定',
    placementgroups: '通过亲和 / 反亲和策略控制实例的宿主机分布',
    events: '回看跨账号的每一次电源、网络与存储操作',
    maintenance: '查看平台维护计划与主机影响范围',
    tickets: '查看、回复并创建 Linode 支持工单',
    billing: '按月查看各账号的账单金额、费用构成与环比变化',
    transfer: '追踪各账号流量池使用、趋势与月底预测',
  };

  const BEFORE = {
    primary: ['overview', 'instances', 'boot', 'nodebalancers', 'volumes', 'lke', 'images', 'credentials'],
    groups: [
      { key: 'network', label: '网络', en: 'NETWORK', items: ['vpcs', 'firewalls', 'placementgroups'] },
      { key: 'ops', label: '运维', en: 'OPERATIONS', items: ['events', 'maintenance'] },
      { key: 'support', label: '支持', en: 'CUSTOMER SUPPORT', items: ['tickets'] },
      { key: 'cost', label: '费用', en: 'COST', items: ['billing', 'transfer'] },
    ],
  };
  const AFTER_GROUPS = {
    compute: { key: 'compute', label: '云主机', en: 'COMPUTE', items: ['boot', 'images', 'placementgroups'] },
    network: { key: 'network', label: '网络', en: 'NETWORK', items: ['nodebalancers', 'vpcs', 'firewalls'] },
    cost: { key: 'cost', label: '费用', en: 'COST', items: ['billing', 'transfer'] },
    logs: { key: 'logs', label: '日志', en: 'LOGS', items: ['events', 'maintenance'] },
  };
  const AFTER_ORDER = [
    { type: 'link', key: 'overview' },
    { type: 'split', key: 'compute', base: 'instances' },
    { type: 'link', key: 'lke' },
    { type: 'drop', key: 'network' },
    { type: 'link', key: 'volumes' },
    { type: 'link', key: 'credentials' },
    { type: 'drop', key: 'cost' },
    { type: 'drop', key: 'logs' },
  ];

  const icon = (name, size = 's') => `<span class="ico ${size}">${ICONS[name] || ''}</span>`;
  const brand = `<div class="lum-brand"><span class="lum-logo"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="5.4" width="14" height="3.4" rx="1.7" fill="#fff"/><rect x="5" y="10.3" width="10.4" height="3.4" rx="1.7" fill="#fff" opacity=".64"/><rect x="5" y="15.2" width="6.5" height="3.4" rx="1.7" fill="#ff7444"/></svg></span><span class="lum-brand-word">Linode</span><span class="lum-brand-badge">CONSOLE</span></div>`;
  const countHtml = key => { const t = DATA[key]; return t.count != null ? `<span class="lum-nav-count">${t.count}</span>` : ''; };

  function plainLink(key, active) {
    const t = DATA[key];
    return `<button class="lum-nav-link${active === key ? ' on' : ''}">${t.label}${countHtml(key)}${active === key ? '<i class="lum-nav-active"></i>' : ''}</button>`;
  }
  function groupNav(group, active, open) {
    const on = group.items.includes(active);
    return `<div class="lum-nav-drop"><button class="lum-nav-link lum-nav-group${on ? ' on' : ''}">${group.label}${icon('chev', 'xs')}</button>${open === group.key ? dropdown(group.key, active) : ''}</div>`;
  }
  function dropdown(groupKey, active) {
    const group = AFTER_GROUPS[groupKey] || BEFORE.groups.find(x => x.key === groupKey);
    const label = groupKey === 'support' ? '支持' : group.label;
    const en = group.en;
    const items = group.items.map(key => {
      const t = DATA[key];
      const right = t.badge != null ? `<span class="lum-drop-badge">${t.badge} 待处理</span>` : (t.count != null ? `<span class="lum-drop-count">${t.count}</span>` : '');
      return `<button class="lum-drop-item${active === key ? ' on' : ''}"><span class="lum-drop-icon">${icon(t.icon, 's')}</span><span class="lum-drop-copy"><b>${t.label}</b><small>${SUBS[key]}</small></span>${right}</button>`;
    }).join('');
    return `<div class="lum-dropdown"><div class="lum-drop-label">${label} <span>/ ${en}</span></div>${items}</div>`;
  }
  function searchBox() {
    return `<label class="lum-search">${icon('search', 's')}<input placeholder="搜索名称、IP、Tag" readonly /><kbd>Ctrl K</kbd></label>`;
  }
  function quickBoot() { return `<button class="btn lum-bootbtn">${icon('bolt', 's')}快速开机</button>`; }
  function addAccount() { return `<button class="btn lum-addbtn">${icon('plus', 's')}添加账号</button>`; }
  function ticketButton(active) {
    return `<button class="lum-ticketbtn${active === 'tickets' ? ' on' : ''}">${icon('message', 's')}工单<span class="lum-ticket-badge">3</span></button>`;
  }
  function user() { return `<button class="lum-user-btn">A</button>`; }

  function topbar(mode, opts) {
    opts = opts || {};
    const active = opts.active || 'instances';
    const open = opts.open || null;
    let nav = '';
    if (mode === 'before') {
      nav += BEFORE.primary.map(k => plainLink(k, active)).join('');
      nav += '<span class="lum-nav-sep"></span>';
      nav += BEFORE.groups.map(g => groupNav(g, active, open)).join('');
    } else {
      for (const node of AFTER_ORDER) {
        if (node.type === 'link') { nav += plainLink(node.key, active); continue; }
        if (node.type === 'drop') { nav += groupNav(AFTER_GROUPS[node.key], active, open); continue; }
        // Split menu: text target = instances, caret = other compute pages.
        const group = AFTER_GROUPS.compute;
        const on = active === node.base || group.items.includes(active);
        nav += `<div class="lum-nav-split${on ? ' on' : ''}${open === 'compute' ? ' open' : ''}"><button class="lum-nav-main">云主机${countHtml('instances')}${active === 'instances' ? '<i class="lum-nav-active"></i>' : ''}</button><button class="lum-nav-caret" aria-label="更多计算入口">${icon('chev', 'xs')}</button>${open === 'compute' ? dropdown('compute', active) : ''}</div>`;
      }
    }
    return `<header class="lum-topbar">${brand}<nav class="lum-nav">${nav}</nav><span class="sp"></span><div class="lum-top-actions">${searchBox()}${mode === 'after' ? ticketButton(active) : ''}${quickBoot()}${addAccount()}${user()}</div></header>`;
  }

  function submenuCard(groupKey) {
    return `<article class="nav-card">${dropdown(groupKey, '')}</article>`;
  }

  window.LumenMenu = { topbar, dropdown, submenuCard, icon, DATA, SUBS, BEFORE, AFTER_GROUPS, BEFORE_COUNT: BEFORE.primary.length + BEFORE.groups.length };
})();
