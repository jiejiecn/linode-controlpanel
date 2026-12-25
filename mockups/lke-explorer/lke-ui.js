/* LUMEN · LKE Explorer mockups — shared topbar, context sidebar and icons */
(function () {
  const NAV = [
    { label: '集群', en: 'CLUSTER', items: [
      ['overview', '概览', 'gauge'], ['nodes', 'Nodes', 'server', 7], ['namespaces', 'Namespaces', 'layers', 4], ['events', 'Events', 'activity'],
    ] },
    { label: '工作负载', en: 'WORKLOADS', items: [
      ['deployments', 'Deployments', 'grid', 6], ['statefulsets', 'StatefulSets', 'layers', 2], ['daemonsets', 'DaemonSets', 'server', 2],
      ['pods', 'Pods', 'k8s', 14], ['jobs', 'Jobs', 'check', 2], ['cronjobs', 'CronJobs', 'calendar', 2],
    ] },
    { label: '服务发现', en: 'SERVICE DISCOVERY', items: [
      ['services', 'Services', 'network', 6], ['ingresses', 'Ingresses', 'globe', 2],
    ] },
    { label: '存储', en: 'STORAGE', items: [
      ['pvc', 'PersistentVolumeClaims', 'disk', 3], ['pv', 'PersistentVolumes', 'disk', 3], ['storageclasses', 'StorageClasses', 'layers', 1],
    ] },
    { label: '配置', en: 'CONFIG', items: [
      ['configmaps', 'ConfigMaps', 'file', 5], ['secrets', 'Secrets', 'lock', 4],
    ] },
  ];
  function hydrateIcons(root) {
    (root || document).querySelectorAll('[data-ic]').forEach(el => {
      const name = el.getAttribute('data-ic');
      if (window.LKEIcons && window.LKEIcons[name]) el.innerHTML = window.LKEIcons[name];
    });
  }
  function sidebar(active) {
    return NAV.map(g => `<div class="side-group"><div class="side-glabel"><span>${g.label}</span>${g.en}</div>${g.items.map(it => {
      const [key, label, icon, count] = it;
      return `<a class="snav${active === key ? ' on' : ''}" href="#" onclick="return false"><span class="ico" data-ic="${icon}"></span><span>${label}</span>${count != null ? `<span class="cnt">${count}</span>` : ''}</a>`;
    }).join('')}</div>`).join('') + '<div class="side-foot"><b>连接由服务端托管</b><br>kubeconfig 仅用于服务端访问 Kubernetes API，不下发到浏览器；操作受集群 RBAC 约束。</div>';
  }
  function context(ns) {
    return `<button class="exp-back" title="返回 Kubernetes 集群列表"><span class="ico" data-ic="back"></span></button>
      <span class="exp-cluster-mark"><span class="ico" data-ic="k8s"></span></span>
      <div class="exp-ctx-title">
        <div class="exp-ctx-eyebrow">KUBERNETES CLUSTER <span>/</span> #312451</div>
        <div class="exp-ctx-name-row"><b>prod-k8s</b><span class="pill ok"><i></i>运行中</span><span class="pill blue">v1.37</span></div>
      </div>
      <span class="exp-vr"></span>
      <div class="exp-ctx-meta"><span>LKE 标准 · 东京 <span class="mono">ap-northeast</span></span><small>控制平面高可用 · ACL 已启用</small></div>
      <div class="ctx-right">
        <button class="ns-select"><span class="nslabel">命名空间</span><b>${ns || '全部命名空间'}</b><span class="ico" data-ic="chev"></span></button>
        <span class="api-conn"><i></i>Kubernetes API 已连接</span>
        <button class="btn"><span class="ico s" data-ic="refresh"></span>刷新</button>
        <button class="btn icon" title="打开 Kubernetes Dashboard"><span class="ico s" data-ic="terminal"></span></button>
      </div>`;
  }
  function init() {
    hydrateIcons();
    const topbar = document.getElementById('topbar');
    if (topbar && window.LumenMenu) {
      topbar.innerHTML = LumenMenu.topbar('after', { active: 'lke' });
      const input = topbar.querySelector('.lum-search input');
      if (input) input.setAttribute('placeholder', '搜索集群、版本、节点池');
    }
    const sb = document.getElementById('sidebar');
    if (sb) sb.innerHTML = sidebar(document.body.getAttribute('data-nav') || 'overview');
    const cb = document.getElementById('ctxbar');
    if (cb) { cb.innerHTML = context(document.body.getAttribute('data-ns') || ''); }
    hydrateIcons();
  }
  window.LkeUI = { init, hydrateIcons, sidebar, context };
})();
