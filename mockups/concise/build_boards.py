#!/usr/bin/env python3
"""Generate the four before/after compare sheets and the overview design board."""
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
        no='01', slug='overview', cn='概览', en='OVERVIEW', stat='60.6', before_chars='1,079', after_chars='425',
        headline='先看结论，<span class="soft">再看明细。</span>', english='Fewer walls, clearer signals.',
        lede='保留雾面玻璃、深墨绿与那一抹橙；把 4 张指标卡、整块工单面板和 3 张塞满 9 项数字的账号卡，收成「一条留意、三个数字、三行账号」。异常先出现，其余在需要时展开。',
        before_desc='当前 LUMEN · 4 张指标卡 + 工单面板 + 3 张资源卡', after_desc='LUMEN CONCISE · 一条留意 + 3 个摘要数字 + 3 行账号',
        notes=[('异常先出现。', '流量超额与 2 条待处理工单集中在一条轻提示里，不再单占一块工单面板。'),
               ('摘要只留三个数。', '待付账单、本月流量、云主机状态放在同一条玻璃带；账号级账单与流量在下一行对齐扫读。'),
               ('资源不再全部摊开。', '每行只露云主机、vCPU、内存；完整的 9 项资源收进「全部资源」展开。')],
        card_title='先看结论，再看明细。', card_stat='60.6', card_note='<strong>一条留意 + 3 个数字 + 3 行账号。</strong>把整块工单面板和三张资源墙，收进更少的容器与更清楚的层级。',
    ),
    dict(
        no='02', slug='instances', cn='云主机', en='COMPUTE', stat='67.5', before_chars='2,238', after_chars='728',
        headline='把 24 行，<span class="soft">变成 11 行 + 一个收纳层。</span>', english='Less noise, same control.',
        lede='Kubernetes 托管节点单独成组、默认收起；顶部四张统计卡收成标题后的一行状态。镜像、创建时间与危险操作退回详情 / 更多菜单，每一行都能更快扫完。',
        before_desc='当前 LUMEN · 4 张统计卡 + 3 组账号表 + 每行 7 列与 3 个图标', after_desc='LUMEN CONCISE · 一行状态 + 11 台独立实例 + 每行 2 个图标',
        notes=[('标题就是摘要。', '「24 台 · 20 运行中 · 1 台转换中」替代四张 KPI 卡和三条彩色图例。'),
               ('把托管节点收起来。', '默认只列 11 台独立实例；13 台 Kubernetes 节点单独成组，一键展开后仍可开关机。'),
               ('每行只留扫视必需项。', '保留名称、状态、规格、地域、IPv4、账号；镜像、创建时间、重启与销毁退到详情 / 更多。')],
        card_title='24 行 → 11 行 + 一个收纳层。', card_stat='67.5', card_note='<strong>K8s 节点单独成组、默认收起。</strong>顶部四张卡收成一行状态；镜像、创建时间与危险操作退到按需层。',
    ),
    dict(
        no='03', slug='kubernetes', cn='Kubernetes 集群', en='CLUSTER', stat='34.0', before_chars='914', after_chars='603',
        headline='拓扑只回答<span class="soft">「在哪里」。</span>', english='A map, not a manual.',
        lede='把节点 IP、重复的 Ready 文案与三组环形图收进点按和悬停。一张图保留控制平面、节点池与计算总量；侧栏用三条堆叠条替代三组环图与九条图例。',
        before_desc='当前 LUMEN · 顶部信息卡 + 双重 IP 的拓扑 + 3 组环图', after_desc='LUMEN CONCISE · 单行状态 + 轻量拓扑 + 3 条堆叠条',
        notes=[('状态只报变化。', '版本、高可用与「1 个节点启动中」并在标题行；就绪节点只留绿点，不再逐行重复 Ready。'),
               ('节点行先给名字。', '完整节点名保留，公网 / 私网 IP 与完整状态收进悬停和节点详情；compute 的 2–5 自动伸缩改成小标。'),
               ('资源占比用更少的墨水。', '节点、vCPU、内存换成三条同色系堆叠条，保留总量与每池数值，删去三组环图与百分比说明。')],
        card_title='拓扑只回答「在哪里」。', card_stat='34.0', card_note='<strong>状态点与色条取代重复文案。</strong>节点 IP、满屏 Ready 与三组环图往后退，控制平面、节点池和计算总量站到前面。',
    ),
    dict(
        no='04', slug='billing', cn='历史账单', en='BILLING', stat='36.2', before_chars='951', after_chars='607',
        headline='一个重点，一条趋势，<span class="soft">一张明细。</span>', english='',
        lede='四个指标卡合并为一条摘要带；账号筛选同时充当图表图例，只给关键柱子标数；表尾三行说明撤掉，颜色深浅与悬停继续承载细节。',
        before_desc='当前 LUMEN · 4 张指标卡 + 每根柱顶都标数 + 表格三行脚注', after_desc='LUMEN CONCISE · 摘要带 + 筛选即图例 + 悬停出明细',
        notes=[('先给总数，再给上下文。', '12 个月合计作为主角，月均、最近一期环比与本期未出账降为同一条摘要带里的副指标。'),
               ('筛选与图例合二为一。', '账号标签带同色小点；每根柱子仍可悬停查看账号拆分与合计，常驻只标 12 月与本期。'),
               ('明细表不重复解释。', '保留账号 × 12 个月 × 合计与热度着色，去掉「— / $0 / 越深越高」三行脚注，改为悬停文案。')],
        card_title='一个重点，一条趋势，一张明细。', card_stat='36.2', card_note='<strong>四张指标卡并成一条摘要带。</strong>账号筛选兼作图例；图上只标关键数字，表尾三行说明消失，细节交给悬停。',
    ),
]


def compare_html(p: dict) -> str:
    notes = '\n'.join(f'<div class="note"><span class="n">0{i+1}</span><p><strong>{a}</strong> {b}</p></div>' for i, (a, b) in enumerate(p['notes']))
    english = f'<em>{escape(p["english"])}</em>' if p['english'] else ''
    title = f'{p["cn"]} · LUMEN Concise — 修改前后对照'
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
    <div class="study">{MARK}<span>LINODE CONSOLE</span><span class="sl">/</span><span>LUMEN CONCISE</span><span class="sl">/</span><span class="cn">修改前后对照</span><span class="badge">BEFORE / AFTER · PAGE {p["no"]}</span></div>
    <span class="meta">DEC 2026 · SAME DATA · SAME VIEWPORT 1600 × 1000</span>
  </div>

  <header class="compare-head">
    <div class="head-left">
      <div class="kicker"><span class="bar"></span><span>{p["no"]} / {p["en"]} · {p["cn"]}</span><span class="light">/ 现状到简版</span></div>
      <h1>{p["headline"]}{english}</h1>
      <p class="lede">{p["lede"]}</p>
    </div>
    <div class="head-right">
      <div class="bigstat"><span class="minus">−</span><b>{p["stat"]}</b><i>%</i><small>可见文字量<em>VISIBLE COPY</em></small></div>
    </div>
  </header>

  <section class="shots">
    <div class="shot before">
      <div class="shot-label"><span class="kind before">BEFORE</span><span class="title">当前 LUMEN</span><span class="desc">{p["before_desc"]}</span></div>
      <div class="shot-frame"><img src="{p["no"]}-{p["slug"]}-before.png" alt="{p["cn"]} · 当前 LUMEN"></div>
    </div>
    <div class="flow"><span>{ARROW}</span></div>
    <div class="shot after">
      <div class="shot-label"><span class="kind after"><i class="spark"></i>AFTER</span><span class="title">LUMEN CONCISE · 提案</span><span class="desc">{p["after_desc"]}</span></div>
      <div class="shot-frame after"><img src="{p["no"]}-{p["slug"]}-after.png" alt="{p["cn"]} · LUMEN Concise"></div>
    </div>
  </section>

  <footer class="notes">
    {notes}
    <div class="measure">
      <b>{p["before_chars"]} <i>→</i> {p["after_chars"]}</b>
      <div class="measure-line"><span class="pct">−{p["stat"]}%</span> 可见字符量 · 不含空白</div>
      <div class="measure-src">BODY.INNERTEXT · 1600 × 1000 · 含顶栏</div>
    </div>
  </footer>
</div>
</body>
</html>
'''


def design_html() -> str:
    principles = [
        ('01', '少一层容器', 'ONE LESS SURFACE', '一张卡能说完的事，不再拆成四张 KPI 卡和一块面板。'),
        ('02', '少一句解释', 'SAY IT ONCE', '说明、图例与脚注只在真的需要时出现；默认界面只留结论。'),
        ('03', '晚一步展示', 'PROGRESSIVE DETAIL', 'IP、完整资源、网格数字与危险动作，放进悬停、点按和展开。'),
        ('04', '保留同一束光', 'SAME LUMEN DNA', '雾面玻璃、深墨绿、信号橙、药丸导航与 Instrument / Geist。'),
    ]
    cards = []
    for p in PAGES:
        cards.append(f'''
      <article class="page-card">
        <div class="pc-head">
          <div class="pc-title"><span class="no">{p["no"]}</span><h2>{p["cn"]}</h2><span class="en">{p["en"]}</span></div>
          <div class="pc-stat"><em>可见文字</em><b>−{p["stat"]}%</b></div>
        </div>
        <div class="pc-media">
          <div class="mini">
            <div class="mini-tag">BEFORE · 当前 LUMEN</div>
            <div class="mini-img"><img src="{p["no"]}-{p["slug"]}-before.png" alt="{p["cn"]} 修改前"></div>
          </div>
          <div class="mini-arrow">{ARROW}</div>
          <div class="mini">
            <div class="mini-tag after"><i></i>AFTER · LUMEN CONCISE</div>
            <div class="mini-img after"><img src="{p["no"]}-{p["slug"]}-after.png" alt="{p["cn"]} 简版设计"></div>
          </div>
        </div>
        <div class="pc-note"><span class="tick">{CHECK}</span><p>{p["card_note"]}</p></div>
      </article>''')
    principles_html = '\n'.join(f'<div class="principle"><span class="pn">{n}</span><div><h3>{t}<span>{en}</span></h3><p>{d}</p></div></div>' for n, t, en, d in principles)
    return f'''<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<title>LUMEN CONCISE · 四屏设计总览</title>
<link rel="stylesheet" href="board.css">
</head>
<body>
<div class="design-page">
  <div class="topline design-top">
    <div class="study">{MARK}<span>LINODE CONSOLE</span><span class="sl">/</span><span>LUMEN CONCISE</span><span class="sl">/</span><span class="cn">四屏设计总览</span><span class="badge">DESIGN STUDY · 4 CORE PAGES</span></div>
    <span class="meta">DEC 2026 · 2400 × 1760 · SAME DATA, SAME VIEWPORT</span>
  </div>

  <header class="design-head">
    <div>
      <div class="kicker"><span class="bar"></span><span>QUIET BY DESIGN / 简版 LUMEN</span><span class="light">· 不是说少一点，而是只先给重点</span></div>
      <h1>少一点信息，<span class="soft">多一点重点。</span></h1>
      <p class="lede">不换风格，只换信息层级：继续用 LUMEN 的雾面玻璃、深墨绿、信号橙与药丸导航；减少常驻卡片和解释文字，把细节放到悬停、点按与二级视图里。四屏合计少 54.4% 的可见文字量，页面反而更有呼吸。</p>
    </div>
    <div class="design-seal">
      <div class="big"><span class="minus">−</span><b>54.4</b><i>%</i></div>
      <div class="divider"></div>
      <div class="copy">四屏合计可见文字量<small>5,182 → 2,363 CHARS<br>WHITESPACE STRIPPED · 含顶栏</small></div>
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
      <h2>变的是信息层级，<span>不是 LUMEN 的气质。</span></h2>
      <p>保留：雾面玻璃、深墨绿、信号橙、药丸导航、等宽数据。改变：四张卡片变一条摘要带，整屏表格变可收纳的两组，重复的图例和脚注改为悬停。四张页面仍用同一份演示数据、同一视口对照，方便逐屏评审。</p>
    </div>
    <div class="palette">
      <div class="swatch"><i style="background:#eef3ef"></i><b>雾面底</b><small>#EEF3EF · MIST</small></div>
      <div class="swatch"><i style="background:#14291f"></i><b>深墨绿</b><small>#14291F · INK</small></div>
      <div class="swatch"><i style="background:#ff5c29"></i><b>信号橙</b><small>#FF5C29 · SIGNAL</small></div>
      <div class="swatch"><i style="background:#6c95af"></i><b>钢蓝</b><small>#6C95AF · STEEL</small></div>
    </div>
  </footer>
  <div class="foot-meta"><span>LUMEN CONCISE · DESIGN PROPOSAL / 仅效果图，未改动生产界面</span><span>STATIC MOCKUP · OFFLINE · 2026.12</span></div>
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
