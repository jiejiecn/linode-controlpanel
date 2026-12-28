/* COPY TRIM — interactive before/after gallery (no build, no dependencies) */
(function () {
  const PAGES = [
    {
      no: '01', slug: 'instances', title: '云主机', en: 'INSTANCES', removed: '27', items: '1', before: '2,566', after: '2,539',
      summary: '标题已经说清楚，副标题可以退场。只删页标题下的职责自述，四张 KPI、三组表与全部操作保持原样。',
      notes: [
        ['01', '删掉重复标题的那句', '「云主机」标题和顶栏选中态已经说明模块；规格、IP、流量与监控也都在下方，无需先读一句功能目录。'],
        ['02', '数据与控件原样保留', '4 张指标卡、3 组账号表、全部列和操作图标都在原位；这次没有重排页面，也没有隐藏数据。'],
        ['03', '一条模板覆盖全站', 'web/app.js 的 SUBS 中有 18 条同类副标题；都可从默认页头退场，首次使用引导可以放在帮助层。'],
      ],
    },
    {
      no: '02', slug: 'firewalls', title: '防火墙', en: 'FIREWALLS', removed: '16', items: '1', before: '796', after: '780',
      summary: '少一行自述，直接看规则。只删页标题下的职责说明，KPI、风险提示与整张防火墙列表保持不变。',
      notes: [
        ['01', '标题与内容已经自明', '「防火墙」标题、KPI 与规则表已经表达了页面职责，不需要再写一句“统一管理”。'],
        ['02', '告警与数据不能动', '「需要关注 2」与「全部放行 / SSH 对公网」等风险标签影响判断，必须保留。'],
        ['03', '可以统一处理', '这类副标题都来自同一份页头模板；清理后所有页面一起变轻，无需逐页改布局。'],
      ],
    },
    {
      no: '03', slug: 'loadbalancer-create', title: '创建负载均衡', en: 'NODEBALANCER CREATE', removed: '703', items: '18', before: '2,589', after: '1,886',
      summary: '删掉说明书，留下表单。撤掉教程、默认值说明、重复限制、自动完成流程卡、凭据隐私保证、费用旁免责与页脚说明，证书、校验与 CTA 保持原位。',
      notes: [
        ['01', '默认值不用配解释', '「TLS 推荐加密套件 / cipher_suite = recommended」不是可选项，整行删去；右侧重复的 recommended 标签也删。'],
        ['02', '同一限制只说一次', 'HTTP 不自动跳转 HTTPS 在 4 处重复，只在「同时创建 HTTP 80 转发监听」旁留一句短说明；SNI 与证书作用域说明从默认视图退出。'],
        ['03', '流程旁白与保证退场', '「创建后自动完成」四步流程、私钥如何保存、费用旁的小字和按钮下说明全部删除；校验、价格、证书与 CTA 保持原位。'],
      ],
    },
    {
      no: '04', slug: 'kubernetes-create', title: '创建 Kubernetes 集群', en: 'LKE CREATE', removed: '336', items: '13', before: '1,209', after: '873',
      summary: '解释字段的句子，字段自己会说。标题与字段名下的复述、选择器脚注和右侧的泛泛说明退场；格式与约束留下。',
      notes: [
        ['01', '标签下的第二遍命名', '删掉「显示名称，可稍后修改」「决定 Token、地域与配额」「可用版本由 API 提供」「可选，用于组织与搜索」等复述。'],
        ['02', '约束要短，不要消失', '地域说明缩为「创建后不可更改」；版本说明缩为「仅可逐次升级，不支持降级」；kubeconfig 安全提醒保留为一句。'],
        ['03', '界面不用解释自己', '删掉「国家 / 州标注在区域名称旁」、地域选择器脚注、空费用估算说明与重复的异步创建提示；输入校验与价格保留。'],
      ],
    },
  ];

  const stage = document.getElementById('stage');
  const slider = document.getElementById('slider');
  let current = 0;
  let split = 50;
  let dragging = false;

  function setSplit(v) {
    split = Math.max(0, Math.min(100, v));
    stage.style.setProperty('--split', split + '%');
    slider.value = String(Math.round(split));
  }

  function render(i) {
    current = i;
    const p = PAGES[i];
    document.querySelectorAll('.page-tab').forEach((b, n) => {
      b.classList.toggle('on', n === i);
      b.setAttribute('aria-selected', n === i ? 'true' : 'false');
      b.tabIndex = n === i ? 0 : -1;
    });
    document.getElementById('before-img').src = p.no + '-' + p.slug + '-before.png';
    document.getElementById('before-img').alt = p.title + ' · 修改前';
    document.getElementById('after-img').src = p.no + '-' + p.slug + '-after.png';
    document.getElementById('after-img').alt = p.title + ' · 只删辅助文案';
    document.getElementById('page-kicker').innerHTML = '<span class="bar"></span>' + p.no + ' / ' + p.en + ' · 修改前后对照';
    document.getElementById('page-summary').textContent = p.summary;
    document.getElementById('page-stat').textContent = '−' + p.removed + ' 字';
    document.getElementById('link-compare').href = 'compare-' + p.no + '-' + p.slug + '.png';
    document.getElementById('link-source').href = p.no + '-' + p.slug + '-after.png';
    document.getElementById('insights').innerHTML = p.notes.map(([no, h, t]) => (
      '<article class="insight"><div class="ino">' + no + '</div><h3>' + h + '</h3><p>' + t + '</p></article>'
    )).join('') + '<div class="insight-measure"><b>' + p.before + '<i>→</i>' + p.after + '</b><div class="pct">−' + p.removed + ' 字<span>删除 / 缩短的文案 · ' + p.items + ' 条</span></div><small>BODY.INNERTEXT · 不含空白 · 含顶栏</small></div>';
    setSplit(50);
  }

  document.querySelectorAll('.page-tab').forEach((b, n) => {
    b.addEventListener('click', () => render(n));
    b.addEventListener('keydown', e => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      e.preventDefault();
      const next = (current + (e.key === 'ArrowRight' ? 1 : PAGES.length - 1)) % PAGES.length;
      render(next);
      document.querySelectorAll('.page-tab')[next].focus();
    });
  });

  slider.addEventListener('input', () => setSplit(Number(slider.value)));

  function pointTo(clientX) {
    const r = stage.getBoundingClientRect();
    setSplit((clientX - r.left) / r.width * 100);
  }
  stage.addEventListener('pointerdown', e => {
    dragging = true;
    stage.setPointerCapture(e.pointerId);
    pointTo(e.clientX);
  });
  stage.addEventListener('pointermove', e => { if (dragging) pointTo(e.clientX); });
  stage.addEventListener('pointerup', () => { dragging = false; });
  stage.addEventListener('pointercancel', () => { dragging = false; });

  render(0);
})();
