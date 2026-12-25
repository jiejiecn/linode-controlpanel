#!/usr/bin/env python3
"""Build the static LUMEN placement-group create / edit mockups.

The pages are visual design references only. They contain no scripts, no Tokens,
and do not modify the production application.
"""
from __future__ import annotations

from pathlib import Path

from lxml import etree, html

HERE = Path(__file__).resolve().parent

# Inline icon paths mirror web/icons.js so the mockups use the exact LUMEN icon set.
_S = {
    "server": (1.8, '<rect x="3" y="4" width="18" height="7" rx="1.5"/><rect x="3" y="13" width="18" height="7" rx="1.5"/><circle cx="7" cy="7.5" r=".8" fill="currentColor"/><circle cx="7" cy="16.5" r=".8" fill="currentColor"/>'),
    "refresh": (1.8, '<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/>'),
    "search": (1.8, '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>'),
    "plus": (2, '<path d="M12 5v14M5 12h14"/>'),
    "minus": (2, '<path d="M5 12h14"/>'),
    "check": (2.2, '<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
    "x": (2, '<path d="M6 6l12 12M18 6L6 18"/>'),
    "alert": (1.9, '<path d="M12 3l10 18H2L12 3z"/><path d="M12 10v5M12 18v.5"/>'),
    "info": (1.9, '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>'),
    "shield": (1.9, '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z"/><path d="M8.5 12l2.5 2.5 4.5-4.5"/>'),
    "edit": (1.9, '<path d="M4 20h4L19 9l-4-4L4 16v4z"/>'),
    "chev": (2, '<path d="M6 9l6 6 6-6"/>'),
    "lock": (1.9, '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'),
    "gauge": (1.9, '<path d="M12 14l4-4"/><path d="M3.5 18a9 9 0 1 1 17 0"/>'),
    "layers": (1.9, '<path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/>'),
    "k8s": (1.7, '<path d="M12 2.5l8.2 4v9L12 21.5l-8.2-6v-9z"/><circle cx="12" cy="12" r="2.6"/><path d="M12 5.5v3.9M12 14.6v3.9M6.4 8.6l3.4 2M14.2 13.4l3.4 2M17.6 8.6l-3.4 2M9.8 13.4l-3.4 2"/>'),
    "image": (1.8, '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.8"/><path d="M21 15l-5-5-9 10"/>'),
    "back": (2, '<path d="M15 6l-6 6 6 6"/>'),
    "terminal": (1.9, '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9l3 3-3 3M12 15h5"/>'),
    "external": (1.9, '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>'),
    "network": (1.8, '<rect x="9" y="2.5" width="6" height="5" rx="1"/><rect x="2.5" y="16.5" width="6" height="5" rx="1"/><rect x="15.5" y="16.5" width="6" height="5" rx="1"/><path d="M12 7.5v4.5M5.5 16.5V12h13v4.5"/>'),
    "wrench": (1.8, '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z"/>'),
    "grid": (1.8, '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>'),
    "dollar": (1.8, '<path d="M12 3v18M16.5 7.5c0-1.7-2-3-4.5-3s-4.5 1.3-4.5 3 2 2.6 4.5 3 4.5 1.3 4.5 3-2 3-4.5 3-4.5-1.3-4.5-3"/>'),
    "clock": (1.8, '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
    "calendar": (1.8, '<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>'),
    "arrowr": (2, '<path d="M5 12h14M13 6l6 6-6 6"/>'),
    "arrowl": (2, '<path d="M19 12H5M11 6l-6 6 6 6"/>'),
    "activity": (1.8, '<path d="M3 12h4l3-8 4 16 3-8h4"/>'),
    "message": (1.8, '<path d="M4 5.5h16v10.8H9.2L4 20V5.5z"/><path d="M8.2 9.3h7.6M8.2 12.4h4.8"/>'),
    "bolt": (1.9, '<path d="M13 2.5L5 13.3h6.2L10.8 21.5 19 10.7h-6.2z"/>'),
    "cert": (1.8, '<circle cx="12" cy="9" r="5"/><path d="M8.7 13.1L7 21.2l5-2.8 5 2.8-1.7-8.1"/><path d="M9.8 9l1.5 1.5 3-3"/>'),
    "upload": (1.9, '<path d="M12 16V4M7 9l5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>'),
    "key": (1.8, '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3"/>'),
    "globe": (1.8, '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18"/>'),
    "cpu": (1.8, '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.5" y="9.5" width="5" height="5" rx="1"/><path d="M9 2.5v3M15 2.5v3M9 18.5v3M15 18.5v3M2.5 9h3M2.5 15h3M18.5 9h3M18.5 15h3"/>'),
    "wifi": (2, '<path d="M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M12 19.5v.01"/>'),
    "tag": (1.8, '<path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9-9-9z"/><circle cx="8" cy="8" r="1.5"/>'),
}


def icon(name: str, cls: str = "") -> str:
    width, body = _S[name]
    klass = ("ico " + cls).strip()
    return (
        f'<span class="{klass}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" '
        f'stroke-width="{width}" stroke-linecap="round" stroke-linejoin="round">{body}</svg></span>'
    )


def topbar() -> str:
    return (HERE / "assets" / "topbar.html").read_text(encoding="utf-8").replace("viewbox=", "viewBox=")


def page(title: str, content: str, body_class: str = "pgx-body") -> str:
    return "\n".join([
        "<!DOCTYPE html>",
        '<html lang="zh-CN">',
        "<head>",
        '<meta charset="UTF-8" />',
        '<meta name="viewport" content="width=1600, initial-scale=1" />',
        f"<title>{title}</title>",
        '<link rel="stylesheet" href="assets/styles.css" />',
        '<link rel="stylesheet" href="assets/fonts.css" />',
        '<link rel="stylesheet" href="assets/lumen.css" />',
        '<link rel="stylesheet" href="assets/boot.css" />',
        '<link rel="stylesheet" href="assets/credentials.css" />',
        '<link rel="stylesheet" href="placement-groups.css" />',
        "</head>",
        f'<body class="{body_class}">',
        topbar(),
        content,
        "</body>",
        "</html>",
    ])


def build_list() -> str:
    """Turn the real, rendered LUMEN placement-groups screenshot DOM into a static mock.

    Only two UI changes are injected: the list-level create button and row-level edit icons.
    All other list chrome comes from the live, demo-account page captured in
    assets/list-capture.dom.html.
    """
    source = (HERE / "assets" / "list-capture.dom.html").read_text(encoding="utf-8")
    doc = html.document_fromstring(source)
    for bad in doc.xpath("//script|//noscript|//link[@rel='modulepreload']"):
        bad.drop_tree()

    body = doc.xpath("//div[contains(@class,'body')]")[0]
    createbar = html.fromstring(
        '<div class="nb-createbar pg-createbar"><button type="button" class="btn p">'
        + icon("plus", "xs")
        + "创建置放群组</button></div>"
    )
    body.insert(0, createbar)

    edit_svg = icon("edit", "xs")
    for tr in doc.xpath("//tbody/tr[contains(@class,'click')]"):
        tds = tr.xpath("./td")
        if not tds:
            continue
        td = tds[-1]
        chev = td.xpath(".//span[contains(@class,'chev-r')]")
        if not chev:
            continue
        chev = chev[0]
        rowend = etree.SubElement(td, "span", {"class": "pgx-rowend"})
        ops = etree.SubElement(rowend, "span", {"class": "ops"})
        btn = etree.SubElement(ops, "button", {"type": "button", "title": "编辑置放群组", "aria-label": "编辑置放群组"})
        btn.append(html.fromstring(edit_svg))
        td.remove(chev)
        rowend.append(chev)
    for col in doc.xpath("//table[contains(@class,'fixed')]/colgroup/col"):
        if col.get("style", "").replace(" ", "").endswith("width:40px"):
            col.set("style", "width:82px")
    app = doc.get_element_by_id("app")
    app_html = html.tostring(app, encoding="unicode", method="html")
    head = "\n".join([
        "<!DOCTYPE html>", '<html lang="zh-CN">', "<head>", '<meta charset="UTF-8" />',
        '<meta name="viewport" content="width=1600, initial-scale=1" />',
        "<title>置放群组 · 列表入口效果图 · LUMEN</title>",
        '<link rel="stylesheet" href="assets/styles.css" />',
        '<link rel="stylesheet" href="assets/fonts.css" />',
        '<link rel="stylesheet" href="assets/lumen.css" />',
        '<link rel="stylesheet" href="assets/boot.css" />',
        '<link rel="stylesheet" href="assets/credentials.css" />',
        '<link rel="stylesheet" href="placement-groups.css" />',
        "</head>", '<body class="pgx-body pgx-list-body">', app_html, "</body>", "</html>",
    ])
    return head.replace("viewbox=", "viewBox=")


def build_detail() -> str:
    """Detail-page entry reference: add one edit button and replace the old read-only note."""
    source = (HERE / "assets" / "detail-capture.dom.html").read_text(encoding="utf-8")
    doc = html.document_fromstring(source)
    for bad in doc.xpath("//script|//noscript|//link[@rel='modulepreload']"):
        bad.drop_tree()
    khead = doc.xpath("//div[contains(@class,'khead')]")[0]
    button = html.fromstring(
        '<button type="button" class="btn p pgx-detail-edit">' + icon("edit", "s") + "编辑置放群组</button>"
    )
    khead.append(button)
    for note in doc.xpath("//div[contains(@class,'note') and contains(@class,'b')]"):
        if "只读展示" in "".join(note.itertext()):
            spans = note.xpath("./span[not(contains(@class,'ico'))]")
            if spans:
                spans[0].text = "在「编辑置放群组」中可修改名称并调整成员。账号、地域、类型与策略创建后不可更改。"
    app = doc.get_element_by_id("app")
    app_html = html.tostring(app, encoding="unicode", method="html")
    head = "\n".join([
        "<!DOCTYPE html>", '<html lang="zh-CN">', "<head>", '<meta charset="UTF-8" />',
        '<meta name="viewport" content="width=1600, initial-scale=1" />',
        "<title>置放群组 · 详情入口效果图 · LUMEN</title>",
        '<link rel="stylesheet" href="assets/styles.css" />',
        '<link rel="stylesheet" href="assets/fonts.css" />',
        '<link rel="stylesheet" href="assets/lumen.css" />',
        '<link rel="stylesheet" href="assets/boot.css" />',
        '<link rel="stylesheet" href="assets/credentials.css" />',
        '<link rel="stylesheet" href="placement-groups.css" />',
        "</head>", '<body class="pgx-body pgx-list-body">', app_html, "</body>", "</html>",
    ])
    return head.replace("viewbox=", "viewBox=")


def sec_head(no: str, title: str, desc: str, extra: str = "") -> str:
    return (
        '<div class="lbsec-head">'
        f'<span class="stepno">{no}</span><h2>{title}</h2><span class="desc">{desc}</span>'
        f'{extra}</div>'
    )


def create_header() -> str:
    return f"""
<div class="pagehead lbhead pgx-head">
  <button type="button" class="lb-back" title="返回置放群组">{icon('back', 's')}</button>
  <div class="htitle">
    <div class="eyebrow"><i></i>COMPUTE<span class="sl">/</span><span class="cn">置放群组</span><span class="sl">/</span><span>CREATE PLACEMENT GROUP</span></div>
    <h1>创建置放群组</h1>
    <p>为同一账号、同一地域的云主机定义宿主机分布规则；创建后仍可调整名称与成员。</p>
  </div>
  <div class="headacts"><span class="ver"><i></i>反亲和 · 严格策略</span></div>
</div>"""


def create_base_section() -> str:
    return f"""
<section class="lbsec pgx-basesec">
  {sec_head('01', '基本信息', '确定归属、地域与分布策略')}
  <div class="basicros pgx-fields">
    <div class="lb-field">
      <label>置放群组名称 <em class="pgx-req">*</em></label>
      <div class="lb-input pgx-focus"><input value="checkout-ha-prod" spellcheck="false" aria-label="置放群组名称" /><span class="pgx-caret"></span></div>
      <div class="pgx-fieldhint">字母或数字开头和结尾，可含 - _ .</div>
    </div>
    <div class="lb-field">
      <label>归属账号 <em class="pgx-req">*</em></label>
      <div class="lb-input selectwrap"><span class="acctdot" style="background:#1c946b"></span><select aria-label="归属账号"><option>生产账号</option></select>{icon('chev', 'xs')}</div>
    </div>
    <div class="lb-field">
      <label>地域 <em class="pgx-req">*</em></label>
      <div class="lb-input selectwrap"><select aria-label="地域"><option>东京 ap-northeast</option></select>{icon('chev', 'xs')}</div>
    </div>
    <div class="lb-field">
      <label>类型</label>
      <div class="lb-input pgx-typefield">{icon('grid')}<b>反亲和</b><span class="pgx-typeuniq">当前唯一可用</span></div>
    </div>
  </div>

  <div class="pgx-pol-labelrow">
    <span class="pgx-pol-label">成员加入策略 <em class="pgx-req">*</em></span>
    <span class="pgx-pol-lock">{icon('lock')}创建后不可更改</span>
  </div>
  <div class="pgx-policies">
    <div class="pgx-policy on">
      <div class="pgx-ptop"><span class="pgx-pcheck">{icon('check')}</span><span class="pgx-pname">严格</span><span class="pgx-pmono">strict</span><span class="pgx-ptag">高可用优先</span></div>
      <div class="pgx-pdesc">加入时必须保持反亲和。无法将主机分配到独立宿主机时，Linode 会拒绝加入。</div>
      <div class="pgx-pfoot"><span class="pgx-pcap">每组上限 5 台</span><span class="pgx-prule"><i></i>不合规即拒绝</span></div>
    </div>
    <div class="pgx-policy alt">
      <div class="pgx-ptop"><span class="pgx-pcheck">{icon('check')}</span><span class="pgx-pname">宽松</span><span class="pgx-pmono">flexible</span><span class="pgx-ptag">容量优先</span></div>
      <div class="pgx-pdesc">即使暂时无法分散也允许加入；群组会标记不合规，由 Linode 在容量允许时迁移恢复。</div>
      <div class="pgx-pfoot"><span class="pgx-pcap orange">每组上限 250 台</span><span class="pgx-prule warn"><i></i>迁移时可能重启</span></div>
    </div>
  </div>
  <div class="pgx-note">{icon('lock')}<span><b>创建后锁定：</b>归属账号、地域、类型与策略不可更改；名称和成员可以继续调整。</span></div>
</section>"""


def cand_check(checked: bool = False, disabled: bool = False) -> str:
    glyph = icon("lock") if disabled else icon("check")
    klass = "pgx-check"
    return f'<span class="{klass}">{glyph}</span>'


def create_cand(name: str, meta: str, checked: bool = False, disabled: bool = False, state: str = "") -> str:
    klass = "pgx-cand" + (" on" if checked else "") + (" dis" if disabled else "")
    if disabled:
        right = f'<span class="chip">{state}</span>'
        ico_cls = "pgx-cico"
    else:
        right = '<span class="pill ok"><i></i>运行中</span>'
        if checked:
            right += '<span class="pgx-wait">待加入</span>'
        ico_cls = "pgx-cico"
    return (
        f'<div class="{klass}">{cand_check(checked, disabled)}'
        f'<span class="{ico_cls}">{icon("server")}</span>'
        f'<div class="pgx-ccopy"><b>{name}</b><small>{meta}</small></div>'
        f'<div class="pgx-cmeta">{right}</div></div>'
    )


def create_members_section() -> str:
    candidates = "".join([
        create_cand("checkout-api-01", "2 vCPU · 4 GB · 172.104.89.21", checked=True),
        create_cand("checkout-api-02", "2 vCPU · 4 GB · 172.104.89.22", checked=True),
        create_cand("checkout-worker-01", "4 vCPU · 8 GB · 172.104.89.31"),
        create_cand("checkout-worker-02", "4 vCPU · 8 GB · 172.104.89.32"),
        create_cand("web-prod-01", "2 vCPU · 4 GB · 172.104.88.21", disabled=True, state="已在 web-anti-affinity"),
        create_cand("db-master", "4 vCPU · 8 GB · 172.104.90.5", disabled=True, state="已在 db-spread"),
    ])
    head_right = f'<span class="pgx-mem-headright">{icon("server")}已选 <b>2</b> / 5 台</span>'
    return f"""
<section class="lbsec pgx-membersec">
  {sec_head('02', '初始成员', '可选；加入时由 Linode 校验分布策略', '<span class="pgx-optional">可选</span>' + head_right)}
  <div class="pgx-memtools">
    <label class="pgx-search">{icon('search')}<input placeholder="搜索主机名 / IP / 标签" aria-label="搜索主机" /></label>
    <div class="pgx-filters"><span class="pgx-filter on">全部 <b>6</b></span><span class="pgx-filter">可加入 <b>4</b></span><span class="pgx-filter">已选 <b>2</b></span></div>
    <span class="pgx-toolhint">仅列出同账号、同地域主机</span>
  </div>
  <div class="pgx-candidates">{candidates}</div>
  <div class="pgx-memfoot">{icon('info')}<span>每台主机只能加入一个置放群组；已属于其他群组的 2 台主机不可重复加入。</span></div>
</section>"""


def create_summary() -> str:
    return f"""
<aside class="lbcheckout pgx-summary">
  <div class="lbc-head"><b>本次创建</b><span class="ready"><i></i>READY TO CREATE</span></div>
  <div class="lbc-ident">
    <span class="lbmark">{icon('grid')}</span>
    <div class="copy"><h2>checkout-ha-prod</h2><p>反亲和 anti_affinity:local · 东京 ap-northeast</p></div>
    <span class="tag orange">新群组</span>
  </div>
  <div class="lbc-acct"><span class="acct"><i class="acctdot" style="background:#1c946b"></i>生产账号</span><span>·</span><span>prod-admin@example.com</span><span class="ok">✓ 权限与字段校验通过</span></div>
  <div class="lbc-spec">
    <div class="sp"><span class="si">{icon('globe')}</span><div><small>归属地域</small><b>东京 <span class="sub">ap-northeast</span></b></div></div>
    <div class="sp"><span class="si">{icon('server')}</span><div><small>初始成员</small><b>2 台 <span class="sub">待加入</span></b></div></div>
  </div>
  <div class="pgx-sumbox">
    <div class="ft">反亲和分布预览 <span>SPREAD ACROSS HOSTS</span></div>
    <div class="pgx-hostline"><span class="pgx-hostno">HOST 01</span><span class="fa">{icon('arrowr')}</span><span class="pgx-hostmem"><i></i>checkout-api-01</span></div>
    <div class="pgx-hostline"><span class="pgx-hostno">HOST 02</span><span class="fa">{icon('arrowr')}</span><span class="pgx-hostmem"><i></i>checkout-api-02</span></div>
    <div class="pgx-hostline empty"><span class="pgx-hostno">HOST 03</span><span class="fa">{icon('arrowr')}</span><span class="pgx-hostmem"><i></i>空余宿主机位</span><span class="tail">另有 2 个空位</span></div>
    <div class="cap">{icon('info')}<span>示意图，实际宿主机由 Linode 分配；严格策略要求成员分属不同宿主机。</span></div>
  </div>
  <div class="lbc-checks">
    <div class="lbcheck"><b>✓ 名称合规</b><small>满足 Linode 标签规则</small></div>
    <div class="lbcheck"><b>✓ 同账号同地域</b><small>2 台成员均来自东京</small></div>
    <div class="lbcheck"><b>✓ 成员可加入</b><small>均未加入其它置放群组</small></div>
  </div>
  <div class="lbc-auto">
    <div class="at">创建后自动完成<span>AUTOMATION</span></div>
    <div class="alist">
      <div class="astep"><i>1</i><div><b>创建群组</b><small>strict · 东京</small></div></div><span class="aa">→</span>
      <div class="astep"><i>2</i><div><b>加入成员</b><small>2 台主机</small></div></div><span class="aa">→</span>
      <div class="astep"><i>3</i><div><b>校验分布</b><small>Linode 执行</small></div></div><span class="aa">→</span>
      <div class="astep final"><i>✓</i><div><b>就绪</b><small>合规可用</small></div></div>
    </div>
  </div>
  <div class="lbc-privacy"><span class="lpic">{icon('shield')}</span><div><b>成员分配由 Linode 校验</b><small>严格策略无法满足反亲和时，本次加入会被拒绝；群组仍会创建，可稍后调整成员。</small></div></div>
  <div class="pgx-ctaarea">
    <div class="pgx-ctameta">{icon('check')}将创建 1 个群组，并尝试加入 2 台主机</div>
    <button type="button" class="lbc-cta">{icon('bolt', 'bolt')}创建并加入 2 台主机{icon('arrowr', 'arrow')}</button>
    <div class="lbc-foot">创建后可继续编辑名称与成员</div>
  </div>
</aside>"""


def build_create() -> str:
    content = f"""
<div class="lbcreate-overlay">
  <div class="boot-view lbcreate pgx pgx-create">
    {create_header()}
    <div class="lbgrid">
      <div class="lbflow">
        {create_base_section()}
        {create_members_section()}
      </div>
      {create_summary()}
    </div>
    <div class="footnote lbcreate-foot pgx-foot">
      <span>置放群组只约束成员的宿主机分布，不更改实例规格与 IP；账号、地域、类型与策略创建后不可更改，成员分配以 Linode 实际校验为准。</span>
      <span class="mono">LUMEN · CREATE PLACEMENT GROUP</span>
    </div>
  </div>
</div>"""
    return page("创建置放群组 · LUMEN 效果图", content)


def edit_header() -> str:
    return f"""
<div class="pagehead lbhead pgx-head">
  <button type="button" class="lb-back" title="返回置放群组详情">{icon('back', 's')}</button>
  <div class="htitle">
    <div class="eyebrow"><i></i>COMPUTE<span class="sl">/</span><span class="cn">置放群组</span><span class="sl">/</span><span>EDIT PLACEMENT GROUP</span></div>
    <h1>编辑置放群组</h1>
    <p>修改名称与成员；归属账号、地域、类型和策略由 Linode 在创建后锁定。</p>
  </div>
  <div class="headacts"><span class="ver gray"><i></i>编辑中 · 3 项待保存</span></div>
</div>"""


def edit_base_section() -> str:
    return f"""
<section class="lbsec pgx-basesec">
  {sec_head('01', '基本信息', '名称可修改；其余字段保持只读')}
  <div class="basicros pgx-fields">
    <div class="lb-field">
      <label>置放群组名称 <em class="pgx-req">*</em><span class="pgx-dirty">已修改</span></label>
      <div class="lb-input pgx-focus"><input value="web-prod-anti-affinity" spellcheck="false" aria-label="置放群组名称" /><span class="pgx-caret"></span></div>
      <div class="pgx-fieldhint">原名称：web-anti-affinity</div>
    </div>
    <div class="lb-field">
      <label>归属账号</label>
      <div class="lb-input pgx-locked"><span class="acctdot" style="background:#1c946b"></span><b>生产账号</b><span class="pgx-lockicon">{icon('lock')}</span></div>
    </div>
    <div class="lb-field">
      <label>地域</label>
      <div class="lb-input pgx-locked"><b>东京 ap-northeast</b><span class="pgx-lockicon">{icon('lock')}</span></div>
    </div>
    <div class="lb-field">
      <label>类型</label>
      <div class="lb-input pgx-locked">{icon('grid', 'pgx-lockglyph')}<b>反亲和</b><span class="pgx-lockicon">{icon('lock')}</span></div>
    </div>
  </div>
  <div class="pgx-policylock">
    <span class="pl-ic">{icon('shield')}</span>
    <div class="pl-copy"><b>严格策略 <span class="mono">strict</span></b><small>加入时必须保持反亲和；无法分配到独立宿主机时，Linode 会拒绝加入。</small></div>
    <span class="pl-lock">{icon('lock')}创建后不可更改</span>
  </div>
  <div class="pgx-note">{icon('info')}<span><b>可调整范围：</b>名称与成员。若需更换归属账号、地域、类型或策略，请新建置放群组并迁移成员。</span></div>
</section>"""


def edit_member_row(name: str, ip: str, removed: bool = False) -> str:
    if removed:
        action = f'<span class="pgx-rmtag undo">保存后移出</span><span class="pgx-rowact undo">{icon("refresh")}撤销</span>'
        klass = "pgx-mrow rm"
    else:
        action = f'<span class="pgx-rowact rm">{icon("x")}移出</span>'
        klass = "pgx-mrow"
    return f"""
<div class="{klass}">
  <span class="pgx-cico">{icon('server')}</span>
  <div class="pgx-ccopy"><b>{name}</b><small>{ip} · 2 vCPU · 4 GB</small></div>
  <span class="pill ok"><i></i>合规</span>
  {action}
</div>"""


def edit_cand(name: str, ip: str, checked: bool = False) -> str:
    klass = "pgx-cand mini" + (" on" if checked else "")
    right = '<span class="pill ok"><i></i>运行中</span>' + ('<span class="pgx-wait">待加入</span>' if checked else "")
    return f"""
<div class="{klass}">
  <span class="pgx-check">{icon('check')}</span>
  <span class="pgx-cico">{icon('server')}</span>
  <div class="pgx-ccopy"><b>{name}</b><small>{ip} · 2 vCPU · 4 GB</small></div>
  <div class="pgx-cmeta">{right}</div>
</div>"""


def edit_members_section() -> str:
    current = edit_member_row("web-prod-01", "192.168.130.11") + edit_member_row("web-prod-02", "192.168.130.12", removed=True)
    candidates = (
        edit_cand("web-prod-03", "192.168.130.31", checked=True)
        + edit_cand("web-prod-04", "192.168.130.32")
        + edit_cand("web-prod-05", "192.168.130.33")
        + edit_cand("web-prod-06", "192.168.130.34")
    )
    head_right = f'<span class="pgx-mem-headright">当前 <b>2</b> 台 <span class="pgx-countarrow">→</span> 保存后 <b>2</b> 台 <span class="pgx-sapecdiv">/</span> 上限 5 台</span>'
    return f"""
<section class="lbsec pgx-membersec">
  {sec_head('02', '成员主机', '增删在保存时提交；加入结果由 Linode 校验', head_right)}
  <div class="pgx-memberstack">
    <div class="pgx-memcol">
      <div class="pgx-colhead"><b>当前成员</b><span class="n">2</span><span class="r">保存后生效</span></div>
      {current}
      <div class="pgx-colfoot">{icon('info')}<span>移出后主机继续运行，不再受本群组的分布约束。</span></div>
    </div>
    <div class="pgx-memcol">
      <div class="pgx-colhead"><b>可加入的主机</b><span class="n">4</span><span class="r">同账号 · 同地域 · 尚未入组</span></div>
      <div class="pgx-candgrid">{candidates}</div>
      <div class="pgx-colfoot">{icon('info')}<span>仅显示尚未加入任何置放群组的可用主机。</span></div>
    </div>
  </div>
  <div class="pgx-policyalert">{icon('shield')}<span><b>严格策略校验：</b>保存时 Linode 会尝试将新增主机放入独立宿主机。若无法保持反亲和，本次加入会被拒绝；名称修改与移出操作不受影响。</span></div>
</section>"""


def edit_summary() -> str:
    return f"""
<aside class="lbcheckout pgx-summary">
  <div class="lbc-head"><b>本次变更</b><span class="ready" style="color:#b86b43"><i style="background:#ff7747;box-shadow:0 0 0 3px rgba(255,119,71,.11)"></i>UNSAVED CHANGES</span></div>
  <div class="lbc-ident">
    <span class="lbmark">{icon('grid')}</span>
    <div class="copy"><h2>web-prod-anti-affinity</h2><p>生产账号 · 东京 ap-northeast · #799628</p></div>
    <span class="tag orange">编辑中</span>
  </div>
  <div class="lbc-acct"><span class="acct"><i class="acctdot" style="background:#1c946b"></i>生产账号</span><span>·</span><span>prod-admin@example.com</span><span class="ok">✓ 当前合规 · 2 台成员</span></div>
  <div class="pgx-changes">
    <div class="ft">即将保存的更改 <span>PENDING CHANGES · 3</span></div>
    <div class="pgx-change"><span class="ci">{icon('edit')}</span><span class="old">web-anti-affinity</span><span class="arrow">→</span><span class="new">web-prod-anti-affinity</span><span class="tail">名称</span></div>
    <div class="pgx-change"><span class="ci rm">{icon('minus')}</span><span class="new">web-prod-02</span><span class="verb">移出群组</span><span class="tail">−1 台</span></div>
    <div class="pgx-change"><span class="ci add">{icon('plus')}</span><span class="new">web-prod-03</span><span class="verb">加入群组</span><span class="tail">+1 台</span></div>
  </div>
  <div class="pgx-sumbox">
    <div class="ft">保存后的成员预览 <span>AFTER SAVE</span></div>
    <div class="pgx-hostline"><span class="pgx-hostno">HOST 01</span><span class="fa">{icon('arrowr')}</span><span class="pgx-hostmem"><i></i>web-prod-01</span></div>
    <div class="pgx-hostline"><span class="pgx-hostno">HOST 02</span><span class="fa">{icon('arrowr')}</span><span class="pgx-hostmem"><i></i>web-prod-03</span></div>
    <div class="pgx-hostline empty"><span class="pgx-hostno">HOST 03</span><span class="fa">{icon('arrowr')}</span><span class="pgx-hostmem"><i></i>空余宿主机位</span><span class="tail">另有 2 个空位</span></div>
    <div class="cap">{icon('info')}<span>示意最终分布；新增成员仍需通过 Linode 的严格反亲和校验。</span></div>
  </div>
  <div class="lbc-checks">
    <div class="lbcheck"><b>✓ 名称合规</b><small>满足 Linode 标签规则</small></div>
    <div class="lbcheck"><b>✓ 成员同地域</b><small>2 台最终成员均在东京</small></div>
    <div class="lbcheck"><b>✓ 配额充足</b><small>2 / 5 台，严格策略上限</small></div>
  </div>
  <div class="lbc-privacy pgx-privacy-info"><span class="lpic">{icon('info')}</span><div><b>每一步都会如实反馈</b><small>若某一步被 Linode 拒绝，名称修改与移出仍可能生效；页面不会显示虚假成功。</small></div></div>
  <div class="pgx-ctaarea">
    <div class="pgx-ctameta">{icon('check')}将保存 1 处名称修改，并调整 2 台成员</div>
    <div class="pgx-actions"><button type="button" class="pgx-cancel">取消</button><button type="button" class="lbc-cta">{icon('check')}保存变更{icon('arrowr', 'arrow')}</button></div>
    <div class="lbc-foot">成员变更会在保存后由 Linode 校验并提交</div>
  </div>
</aside>"""


def build_edit() -> str:
    content = f"""
<div class="lbcreate-overlay">
  <div class="boot-view lbcreate pgx pgx-edit">
    {edit_header()}
    <div class="lbgrid">
      <div class="lbflow">
        {edit_base_section()}
        {edit_members_section()}
      </div>
      {edit_summary()}
    </div>
    <div class="footnote lbcreate-foot pgx-foot">
      <span>保存时仅在名称有变更时更新名称；成员变更分别提交，最终以 Linode 实际响应为准。若平台为恢复合规执行迁移，主机可能短暂重启。</span>
      <span class="mono">LUMEN · EDIT PLACEMENT GROUP</span>
    </div>
  </div>
</div>"""
    return page("编辑置放群组 · LUMEN 效果图", content)


def build_board() -> str:
    content = f"""
<div class="board-wrap">
  <div class="bhead">
    <div>
      <div class="beyebrow"><i></i>LUMEN · DESIGN PROPOSAL <span style="opacity:.45">/</span> PLACEMENT GROUPS</div>
      <h1>置放群组 · 创建与编辑</h1>
      <p>在现有 LUMEN 工作台体系上补齐写入闭环：沿用雾白玻璃、墨绿主操作与单一信号橙。</p>
    </div>
    <div class="meta"><b>4 张界面效果图 · 1600 × 1000</b>v1.0 · 待确认后开工<br />静态设计稿，不改动生产代码</div>
  </div>

  <div class="bgrid">
    <div class="bcard">
      <div class="bshot"><img src="01-list-entry.png" alt="置放群组列表入口效果图" /></div>
      <div class="bcap"><div class="bno">01</div><div><h2>列表入口</h2><p>「创建置放群组」沿用 NodeBalancer 的按钮落点；行尾保留详情箭头，并增加编辑铅笔。</p></div></div>
    </div>
    <div class="bcard">
      <div class="bshot"><img src="02-create-placement-group.png" alt="创建置放群组效果图" /></div>
      <div class="bcap"><div class="bno">02</div><div><h2>创建置放群组</h2><p>基础信息、策略选择、可选初始成员；右侧回显成员分布、校验项与「创建后自动完成」。</p></div></div>
    </div>
    <div class="bcard">
      <div class="bshot"><img src="03-edit-placement-group.png" alt="编辑置放群组效果图" /></div>
      <div class="bcap"><div class="bno">03</div><div><h2>编辑置放群组</h2><p>只开放名称与成员：锁定字段明确带锁；右侧汇总本次变更，并预告严格策略的校验后果。</p></div></div>
    </div>
    <div class="bcard">
      <div class="bshot"><img src="04-detail-entry.png" alt="置放群组详情入口效果图" /></div>
      <div class="bcap"><div class="bno">04</div><div><h2>详情入口</h2><p>详情标题卡右侧增加「编辑置放群组」主按钮；原来的只读提示替换为可调整范围与锁定说明。</p></div></div>
    </div>
  </div>

  <div class="bnotes five">
    <div class="bnote lead">
      <div class="bk"><i></i>GUIDING PRINCIPLE</div>
      <h3>只让真正可改的字段可编辑</h3>
      <p>按 Linode API 的真实能力设计：<b>名称可改、成员可增删；账号、地域、类型、策略创建后锁定。</b>提前讲清边界，比提交后再报错更可靠。</p>
    </div>
    <div class="bnote">
      <div class="bk"><i></i>LOCKED FIELDS</div>
      <h3>用带锁的只读面板</h3>
      <p>不用灰掉的下拉框，而是把锁定项做成带锁图标的信息面板，并写明「如需更换，请新建群组并迁移成员」。</p>
    </div>
    <div class="bnote">
      <div class="bk"><i></i>POLICY IS THE RISK SWITCH</div>
      <h3>策略后果写在选择卡里</h3>
      <p><b>严格 strict：</b>不合规即拒绝加入，每组上限 5 台。<br /><b>宽松 flexible：</b>允许暂时不合规，由平台迁移恢复，上限 250 台，迁移时可能短暂重启。</p>
    </div>
    <div class="bnote">
      <div class="bk"><i></i>ELIGIBLE MEMBERS</div>
      <h3>成员规则前置到候选列表</h3>
      <p>只列同账号、同地域主机；已在其他置放群组的主机置灰并标出所在群组。一台主机只能属于一个置放群组。</p>
    </div>
    <div class="bnote">
      <div class="bk"><i></i>HONEST PARTIAL RESULTS</div>
      <h3>部分失败也不假装成功</h3>
      <p>名称、移出、加入是多次 API 操作：右侧预告执行顺序，页面逐项反馈实际结果；若加入被拒，名称与移出仍可能生效。</p>
    </div>
  </div>

  <div class="bfoot"><span>静态设计稿 · 演示数据 · 仅用于确认界面方向</span><span class="mono">LUMEN · PLACEMENT GROUPS · DESIGN REVIEW 01</span></div>
</div>"""
    return "\n".join([
        "<!DOCTYPE html>", '<html lang="zh-CN">', "<head>", '<meta charset="UTF-8" />',
        '<meta name="viewport" content="width=2800, initial-scale=1" />',
        "<title>置放群组 · 创建与编辑 · LUMEN 效果图总览</title>",
        '<link rel="stylesheet" href="assets/fonts.css" />',
        '<link rel="stylesheet" href="placement-groups.css" />',
        "</head>", '<body class="pgx-board">', content, "</body>", "</html>",
    ])


def main() -> None:
    outputs = {
        "01-list-entry.html": build_list(),
        "04-detail-entry.html": build_detail(),
        "02-create-placement-group.html": build_create(),
        "03-edit-placement-group.html": build_edit(),
        "00-overview-board.html": build_board(),
    }
    for name, content in outputs.items():
        (HERE / name).write_text(content, encoding="utf-8", newline="\n")
        print("wrote", name)


if __name__ == "__main__":
    main()
