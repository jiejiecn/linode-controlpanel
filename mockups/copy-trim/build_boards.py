#!/usr/bin/env python3
"""Generate four before/after sheets and the overview board for COPY TRIM."""
from __future__ import annotations
from html import escape
from pathlib import Path

HERE = Path(__file__).resolve().parent
MARK = ('<span class="mark"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="5.4" width="14" height="3.4" rx="1.7" fill="#fff"/>'
        '<rect x="5" y="10.3" width="10.4" height="3.4" rx="1.7" fill="#fff" opacity=".64"/><rect x="5" y="15.2" width="6.5" height="3.4" rx="1.7" fill="#ff7444"/></svg></span>')
ARROW = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>'
CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>'

PAGES = [
    dict(
        no='01', slug='instances', cn='云主机', en='INSTANCES', removed=27, items=1, before_chars='2,566', after_chars='2,539',
        headline='标题已经说清楚，<span class="soft">副标题可以退场。</span>', english='Say it once.',
        lede='保留全部 4 张指标卡、3 组账号表、每一列数据与每一个操作；只去掉页标题下重复说明页面用途的说明句「管理 3 个账号下的云主机实例；查看规格、IP、流量与监控」。',
        before_desc='当前 LUMEN · 标题下有一行页面用途说明', after_desc='COPY TRIM · 同一页面、同一数据，只删去该行',
        notes=[('副标题只是重复标题。', '「云主机」与顶栏选中态已经说明模块；规格、IP、流量与监控也都能在下方看到，无需在标题下再列一遍功能目录。'),
               ('数据与控件原样保留。', '4 张指标卡、3 组账号表、全部列和操作图标都在原位。此次改动没有重排页面，也没有隐藏任何数据。'),
               ('这是全站模式。', 'web/app.js 的 SUBS 中有 18 条同类副标题；都可从默认页头退场，需要新手指引时放进首次使用提示。')],
        card_note='<strong>只删标题下的自述。</strong>四张 KPI、三组表、全部列与操作保持原样；一个页头模板的改动可以覆盖全站。',
    ),
    dict(
        no='02', slug='firewalls', cn='防火墙', en='FIREWALLS', removed=16, items=1, before_chars='796', after_chars='780',
        headline='少一行自述，<span class="soft">直接看规则。</span>', english='',
        lede='只删除页标题下的「统一管理云端防火墙规则与设备绑定」。指标卡、风险提示、规则数、关联设备与整张防火墙列表都不变。',
        before_desc='当前 LUMEN · 页标题下的职责说明', after_desc='COPY TRIM · 同页、同数据，只删去该行',
        notes=[('标题与内容已经自明。', '「防火墙」标题、KPI 与规则列表已经足够表达页面职责，无需再写一句“统一管理”。'),
               ('告警与数据不能动。', '「需要关注 2」与「全部放行 / SSH 对公网」等风险标签必须保留；它们影响判断，不是说明文字。'),
               ('可以统一处理。', '这类页标题副标题集中在 SUBS 映射；一次修改即可清理全站，不需要逐页定制。')],
        card_note='<strong>标题下不再写职责说明书。</strong>风险卡、规则表、关联设备全部保留；页头减一行。',
    ),
    dict(
        no='03', slug='loadbalancer-create', cn='创建负载均衡', en='NODEBALANCER CREATE', removed=703, items=18, before_chars='2,589', after_chars='1,886',
        headline='删掉说明书，<span class="soft">留下表单。</span>', english='Explain less, decide faster.',
        lede='同一张创建表单，撤掉字段旁的教程、默认值说明、重复限制，以及「创建后自动完成」流程卡、凭据隐私保证、费用旁免责小字、按钮下与页脚说明。证书卡片、上传入口、校验结果、价格与创建按钮全部保留。',
        before_desc='当前 LUMEN · 教程 + 流程 / 隐私 / 免责 / 页脚旁白', after_desc='COPY TRIM · 同一表单，只留约束、状态与动作',
        notes=[('不可编辑的默认值不用解释。', '「TLS 推荐加密套件 / cipher_suite = recommended」不是可选项，整行删去；右侧重复的 recommended 标签也删。'),
               ('同一限制只留一次。', 'HTTP 不自动跳转 HTTPS 在 4 处重复，只在「同时创建 HTTP 80 转发监听」旁留一句短说明；SNI 与证书作用域说明从默认视图退出。'),
               ('流程旁白与保证退场。', '「创建后自动完成」的四步流程、私钥如何保存、费用旁的两行小字、按钮下说明全部删除；校验、价格、证书与 CTA 保持原位。')],
        card_note='<strong>教程、默认值、流程旁白与免责说明退场。</strong>已选证书、校验、价格和 CTA 都在原位，表单没有被重排。',
    ),
    dict(
        no='04', slug='kubernetes-create', cn='创建 Kubernetes 集群', en='LKE CREATE', removed=336, items=13, before_chars='1,209', after_chars='873',
        headline='解释字段的句子，<span class="soft">字段自己会说。</span>', english='Labels do the talking.',
        lede='只收掉标题 / 字段标签下重复的说明、选择器脚注与自讲自话的注释；名称格式、标签格式、版本降级限制与 kubeconfig 安全提醒保留。',
        before_desc='当前 LUMEN · 标题 / 字段 / 选择器 / 右侧栏都有解释句', after_desc='COPY TRIM · 字段与约束留下，解释句退场',
        notes=[('标签下的第二遍命名。', '删掉「显示名称，可稍后修改」「决定 Token、地域与配额」「可用版本由 API 提供」「可选，用于组织与搜索」；它们只是复述字段。'),
               ('约束要短，不要消失。', '地域说明缩为「创建后不可更改」；版本说明缩为「仅可逐次升级，不支持降级」；kubeconfig 安全提醒保留为一句。'),
               ('解释界面自身的文字退场。', '删掉「国家 / 州标注在区域名称旁」、地域选择器脚注、空费用估算说明与重复的异步创建提示；输入校验与右侧费用数字原样保留。')],
        card_note='<strong>字段标签不再配旁白。</strong>输入格式、版本约束与安全提醒保留；每个字段更快被找到。',
    ),
]


def compare_html(p: dict) -> str:
    notes = '\n'.join(f'<div class="note"><span class="n">0{i+1}</span><p><strong>{a}</strong> {b}</p></div>' for i, (a, b) in enumerate(p['notes']))
    english = f'<em>{escape(p["english"])}</em>' if p['english'] else ''
    title = f'{p["cn"]} · COPY TRIM — 修改前后对照'
    return f'''<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<title>{title}</title>
<link rel="stylesheet" href="board.css">
</head>
<body>
<div class="compare-page">
  <div class="topline">
    <div class="study">{MARK}<span>LINODE CONSOLE</span><span class="sl">/</span><span>COPY TRIM</span><span class="sl">/</span><span class="cn">修改前后对照</span><span class="badge">BEFORE / AFTER · PAGE {p["no"]}</span></div>
    <span class="meta">2026.12.28 · SAME DATA · SAME VIEWPORT 1600 × 1000</span>
  </div>

  <header class="compare-head">
    <div class="head-left">
      <div class="kicker"><span class="bar"></span><span>{p["no"]} / {p["en"]} · {p["cn"]}</span><span class="light">/ 只动辅助文案</span></div>
      <h1>{p["headline"]}{english}</h1>
      <p class="lede">{p["lede"]}</p>
    </div>
    <div class="head-right">
      <div class="bigstat"><span class="minus">−</span><b>{p["removed"]}</b><i>字</i><small>删除 / 缩短的文案<em>{p["items"]} ITEMS · VISIBLE COPY</em></small></div>
    </div>
  </header>

  <section class="shots">
    <div class="shot before">
      <div class="shot-label"><span class="kind before">BEFORE</span><span class="title">当前 LUMEN</span><span class="desc">{p["before_desc"]}</span></div>
      <div class="shot-frame"><img src="{p["no"]}-{p["slug"]}-before.png" alt="{p["cn"]} · 当前 LUMEN"></div>
    </div>
    <div class="flow"><span>{ARROW}</span></div>
    <div class="shot after">
      <div class="shot-label"><span class="kind after"><i class="spark"></i>AFTER</span><span class="title">COPY TRIM · 提案</span><span class="desc">{p["after_desc"]}</span></div>
      <div class="shot-frame after"><img src="{p["no"]}-{p["slug"]}-after.png" alt="{p["cn"]} · COPY TRIM"></div>
    </div>
  </section>

  <footer class="notes">
    {notes}
    <div class="measure">
      <b>{p["before_chars"]} <i>→</i> {p["after_chars"]}</b>
      <div class="measure-line"><span class="pct">−{p["removed"]} 字</span> · {p["items"]} 条说明文案</div>
      <div class="measure-src">BODY.INNERTEXT · 1600 × 1000 · 含顶栏</div>
    </div>
  </footer>
</div>
</body>
</html>
'''


def design_html() -> str:
    principles = [
        ('01', '它改变选择吗', 'DOES IT CHANGE A CHOICE?', '若不改变点击、输入或风险判断，就不占默认视图。'),
        ('02', '标签已经说了', 'LABELS SAY IT', '字段名下的小字若只复述字段，删掉；只留格式、不可撤销等真约束。'),
        ('03', '同一限制只说一次', 'SAY IT ONCE', 'SNI、重定向、异步时长等重复出现时，在动作最近处留一句短句。'),
        ('04', '三项不动', 'DATA · CONTROL · CONSEQUENCE', '指标、表格、字段、校验与危险后果不是文案噪音；流程旁白、保证和免责声明可以退场。'),
    ]
    cards = []
    for p in PAGES:
        cards.append(f'''
      <article class="page-card">
        <div class="pc-head">
          <div class="pc-title"><span class="no">{p["no"]}</span><h2>{p["cn"]}</h2><span class="en">{p["en"]}</span></div>
          <div class="pc-stat"><em>删 / 缩</em><b>{p["items"]} 条 · −{p["removed"]} 字</b></div>
        </div>
        <div class="pc-media">
          <div class="mini">
            <div class="mini-tag">BEFORE · 当前 LUMEN</div>
            <div class="mini-img"><img src="{p["no"]}-{p["slug"]}-before.png" alt="{p["cn"]} 修改前"></div>
          </div>
          <div class="mini-arrow">{ARROW}</div>
          <div class="mini">
            <div class="mini-tag after"><i></i>AFTER · COPY TRIM</div>
            <div class="mini-img after"><img src="{p["no"]}-{p["slug"]}-after.png" alt="{p["cn"]} 只删辅助文案"></div>
          </div>
        </div>
        <div class="pc-note"><span class="tick">{CHECK}</span><p>{p["card_note"]}</p></div>
      </article>''')
    principles_html = '\n'.join(f'<div class="principle"><span class="pn">{n}</span><div><h3>{t}<span>{en}</span></h3><p>{d}</p></div></div>' for n, t, en, d in principles)
    return f'''<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<title>COPY TRIM · 四屏设计总览</title>
<link rel="stylesheet" href="board.css">
</head>
<body>
<div class="design-page">
  <div class="topline design-top">
    <div class="study">{MARK}<span>LINODE CONSOLE</span><span class="sl">/</span><span>COPY TRIM</span><span class="sl">/</span><span class="cn">四屏设计总览</span><span class="badge">COPY AUDIT · 4 CORE PAGES</span></div>
    <span class="meta">2026.12.28 · 2400 × 1780 · SAME DATA, SAME VIEWPORT</span>
  </div>

  <header class="design-head">
    <div>
      <div class="kicker"><span class="bar"></span><span>LESS EXPLAINING / 只删解释，不动数据</span><span class="light">· 像图中红线标注的同类文字</span></div>
      <h1>少一点解释，<span class="soft">多一点留白。</span></h1>
      <p class="lede">这次只处理同一类内容：页标题下的自述、字段与步骤旁的教程、默认值说明、重复限制，以及流程旁白、隐私保证、费用免责、按钮下补充句和页脚。数据、指标、表格、字段、校验、价格与操作保持不变。4 个页面共删 / 缩短 33 条、1,082 个可见字符。</p>
    </div>
    <div class="design-seal">
      <div class="big"><span class="minus">−</span><b>1082</b><i>字</i></div>
      <div class="divider"></div>
      <div class="copy">四屏删除 / 缩短的可见字符<small>7,160 → 6,078 CHARS · 33 ITEMS<br>WHITESPACE STRIPPED · 含顶栏</small></div>
    </div>
  </header>

  <section class="principles">
    {principles_html}
  </section>

  <section class="screen-grid">
    {''.join(cards)}
  </section>

  <footer class="design-foot">
    <div class="copy">
      <div class="kicker"><span class="bar"></span><span>KEEP THE LIGHT / 留住 LUMEN 的光</span></div>
      <h2>删的是旁白，<span>不是页面能力。</span></h2>
      <p>保留：所有卡片、KPI、表格列、字段、校验与操作。改变：页头不再写职责说明，字段旁不再复述标签，平台默认、流程旁白、隐私保证、计费免责和重复页脚退出默认视图，真正影响选择的约束只保留最短一句。四屏仍用同一份 mock 数据、同一 1600 × 1000 画幅。</p>
    </div>
    <div class="palette">
      <div class="swatch"><i style="background:#eef3ef"></i><b>雾面底</b><small>#EEF3EF · MIST</small></div>
      <div class="swatch"><i style="background:#14291f"></i><b>深墨绿</b><small>#14291F · INK</small></div>
      <div class="swatch"><i style="background:#ff5c29"></i><b>信号橙</b><small>#FF5C29 · SIGNAL</small></div>
      <div class="swatch"><i style="background:#6c95af"></i><b>钢蓝</b><small>#6C95AF · STEEL</small></div>
    </div>
  </footer>
  <div class="foot-meta"><span>COPY TRIM · DESIGN PROPOSAL / 仅效果图，未改动生产界面</span><span>STATIC MOCKUP · OFFLINE · 2026.12.28</span></div>
</div>
</body>
</html>
'''


def main() -> None:
    for p in PAGES:
        f = HERE / f'compare-{p["no"]}-{p["slug"]}.html'
        f.write_text(compare_html(p), encoding='utf-8')
        print('wrote', f.name)
    f = HERE / '00-design-board.html'
    f.write_text(design_html(), encoding='utf-8')
    print('wrote', f.name)


if __name__ == '__main__':
    main()
