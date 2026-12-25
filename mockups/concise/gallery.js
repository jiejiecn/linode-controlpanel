/* LUMEN CONCISE — interactive before/after gallery (no build, no dependencies) */
(function () {
  const PAGES = [
    {
      no: '01', slug: 'overview', title: '概览', en: 'OVERVIEW', stat: '60.6', before: '1,079', after: '425',
      summary: '先看结论，再看明细。把 4 张指标卡、整块工单面板和 3 张资源卡，收成「一条留意、三个数字、三行账号」。',
      notes: [
        ['01', '异常先出现', '流量超额与 2 条待处理工单集中在一条轻提示里，不再单占一块工单面板。'],
        ['02', '摘要只留三个数', '待付账单、本月流量、云主机状态放在同一条玻璃带；账号级账单与流量在下一行对齐扫读。'],
        ['03', '资源不再全部摊开', '每行只露云主机、vCPU、内存；完整的 9 项资源收进「全部资源」展开。'],
      ],
    },
    {
      no: '02', slug: 'instances', title: '云主机', en: 'COMPUTE', stat: '67.5', before: '2,238', after: '728',
      summary: '把 24 行，变成 11 行 + 一个收纳层。Kubernetes 托管节点单独成组、默认收起，顶部四张统计卡收成一行状态。',
      notes: [
        ['01', '标题就是摘要', '「24 台 · 20 运行中 · 1 台转换中」替代四张 KPI 卡和三条彩色图例。'],
        ['02', '把托管节点收起来', '默认只列 11 台独立实例；13 台 Kubernetes 节点单独成组，一键展开后仍可开关机。'],
        ['03', '每行只留扫视必需项', '保留名称、状态、规格、地域、IPv4、账号；镜像、创建时间、重启与销毁退到详情 / 更多。'],
      ],
    },
    {
      no: '03', slug: 'kubernetes', title: 'Kubernetes 集群', en: 'CLUSTER', stat: '34.0', before: '914', after: '603',
      summary: '拓扑只回答「在哪里」。把节点 IP、重复的 Ready 文案与三组环形图收进点按和悬停，保留控制平面、节点池与计算总量。',
      notes: [
        ['01', '状态只报变化', '版本、高可用与「1 个节点启动中」并在标题行；就绪节点只留绿点，不再逐行重复 Ready。'],
        ['02', '节点行先给名字', '完整节点名保留，公网 / 私网 IP 与完整状态收进悬停和节点详情；compute 的 2–5 自动伸缩改成小标。'],
        ['03', '资源占比用更少的墨水', '节点、vCPU、内存换成三条同色系堆叠条，保留总量与每池数值，删去三组环图与百分比说明。'],
      ],
    },
    {
      no: '04', slug: 'billing', title: '历史账单', en: 'BILLING', stat: '36.2', before: '951', after: '607',
      summary: '一个重点，一条趋势，一张明细。四张指标卡合并为一条摘要带，账号筛选同时充当图表图例，只给关键柱子标数。',
      notes: [
        ['01', '先给总数，再给上下文', '12 个月合计作为主角，月均、最近一期环比与本期未出账降为同一条摘要带里的副指标。'],
        ['02', '筛选与图例合二为一', '账号标签带同色小点；每根柱子仍可悬停查看账号拆分与合计，常驻只标 12 月与本期。'],
        ['03', '明细表不重复解释', '保留账号 × 12 个月 × 合计与热度着色，去掉「— / $0 / 越深越高」三行脚注，改为悬停文案。'],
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
    document.getElementById('after-img').alt = p.title + ' · LUMEN 简版';
    document.getElementById('page-kicker').innerHTML = '<span class="bar"></span>' + p.no + ' / ' + p.en + ' · 修改前后对照';
    document.getElementById('page-summary').textContent = p.summary;
    document.getElementById('page-stat').textContent = '−' + p.stat + '%';
    document.getElementById('link-compare').href = 'compare-' + p.no + '-' + p.slug + '.png';
    document.getElementById('link-source').href = p.no + '-' + p.slug + '-after.html';
    document.getElementById('insights').innerHTML = p.notes.map(([no, h, t]) => (
      '<article class="insight"><div class="ino">' + no + '</div><h3>' + h + '</h3><p>' + t + '</p></article>'
    )).join('') + '<div class="insight-measure"><b>' + p.before + '<i>→</i>' + p.after + '</b><div class="pct">−' + p.stat + '%<span>可见字符量</span></div><small>BODY.INNERTEXT · 不含空白 · 含顶栏</small></div>';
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
