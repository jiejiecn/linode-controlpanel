/* LUMEN · LKE mockups — shared topbar mount + inline icon hydration */
(function () {
  function hydrateIcons(root) {
    (root || document).querySelectorAll('[data-ic]').forEach(el => {
      const name = el.getAttribute('data-ic');
      if (window.LKEIcons && window.LKEIcons[name]) el.innerHTML = window.LKEIcons[name];
    });
  }
  function init() {
    const topbar = document.getElementById('topbar');
    if (topbar && window.LumenMenu) {
      topbar.innerHTML = LumenMenu.topbar('after', { active: 'lke' });
      const input = topbar.querySelector('.lum-search input');
      if (input) input.setAttribute('placeholder', '搜索集群、版本、节点池');
    }
    hydrateIcons();
  }
  window.LkeUI = { init, hydrateIcons };
})();

