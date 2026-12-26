#!/usr/bin/env python3
"""Build the static firewall create/edit mockups.

The final HTML files are standalone and have no scripts or network dependencies.
The list and detail pages are DOM snapshots captured from the running LUMEN mock
environment; only entry buttons and static styles are added. All other pages
are authored here so the design can be reviewed without starting the app.
"""
from __future__ import annotations

import re
from pathlib import Path
from urllib.parse import urlparse

from lxml import etree
from lxml import html as LH

HERE = Path(__file__).resolve().parent
ASSETS = HERE / "assets"

SVG = lambda body, w=1.9: (
    f'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="{w}" '
    f'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{body}</svg>'
)
RAW = {
    "back": SVG('<path d="M15 6l-6 6 6 6"/>', 2),
    "chev": SVG('<path d="M6 9l6 6 6-6"/>', 2),
    "plus": SVG('<path d="M12 5v14M5 12h14"/>', 2),
    "minus": SVG('<path d="M5 12h14"/>', 2),
    "check": SVG('<path d="M5 12.5l4.5 4.5L19 7.5"/>', 2.2),
    "x": SVG('<path d="M6 6l12 12M18 6L6 18"/>', 2),
    "alert": SVG('<path d="M12 3l10 18H2L12 3z"/><path d="M12 10v5M12 18v.5"/>', 1.9),
    "info": SVG('<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>', 1.9),
    "shield": SVG('<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z"/><path d="M8.5 12l2.5 2.5 4.5-4.5"/>', 1.9),
    "edit": SVG('<path d="M4 20h4L19 9l-4-4L4 16v4z"/>', 1.9),
    "trash": SVG('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>', 1.9),
    "lock": SVG('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>', 1.9),
    "arrowr": SVG('<path d="M5 12h14M13 6l6 6-6 6"/>', 2),
    "arrowl": SVG('<path d="M19 12H5M11 6l-6 6 6 6"/>', 2),
    "link": SVG('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>', 1.9),
    "globe": SVG('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18"/>', 1.9),
    "server": SVG('<rect x="3" y="4" width="18" height="7" rx="1.5"/><rect x="3" y="13" width="18" height="7" rx="1.5"/><circle cx="7" cy="7.5" r=".8" fill="currentColor"/><circle cx="7" cy="16.5" r=".8" fill="currentColor"/>', 1.9),
    "lb": SVG('<circle cx="12" cy="5" r="2.5"/><circle cx="5" cy="19" r="2.5"/><circle cx="12" cy="19" r="2.5"/><circle cx="19" cy="19" r="2.5"/><path d="M12 7.5v9M12 10l-6 6.5M12 10l6 6.5"/>', 1.9),
    "layers": SVG('<path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/>', 1.9),
    "key": SVG('<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3"/>', 1.9),
    "filter": SVG('<path d="M4 5h16M7 10.2h10M10 15.4h4M12 19.2v.01"/>', 1.9),
    "grip": '<svg viewBox="0 0 8 16" fill="currentColor" aria-hidden="true"><circle cx="2" cy="3" r="1.1"/><circle cx="6" cy="3" r="1.1"/><circle cx="2" cy="8" r="1.1"/><circle cx="6" cy="8" r="1.1"/><circle cx="2" cy="13" r="1.1"/><circle cx="6" cy="13" r="1.1"/></svg>',
    "clock": SVG('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', 1.9),
    "globe-check": SVG('<circle cx="12" cy="12" r="9"/><path d="M8 12l2.5 2.5L16 9"/>', 1.9),
}


def ico(name: str, size: str = "s") -> str:
    return f'<span class="ico {size}">{RAW[name]}</span>'


def rawsvg(name: str) -> str:
    return RAW[name]


def link_css() -> str:
    files = ["styles.css", "fonts.css", "lumen.css", "boot.css", "credentials.css", "placementgroups.css", "lke-console.css", "region-picker.css"]
    return "\n".join(f'  <link rel="stylesheet" href="assets/{f}">' for f in files) + '\n  <link rel="stylesheet" href="firewall-editor.css">'


def source_tree() -> etree._Element:
    return LH.document_fromstring((ASSETS / "list-source.html").read_text(encoding="utf-8"))


def topbar_html() -> str:
    doc = source_tree()
    nodes = doc.xpath('//header[contains(concat(" ", normalize-space(@class), " "), " lum-topbar ")]')
    return etree.tostring(nodes[0], encoding="unicode", method="html")


TOPBAR = topbar_html()


def custom_page(title: str, main: str, extra: str = "") -> str:
    return f"""<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>{title} · Linode Console · LUMEN</title>
  <meta name="theme-color" content="#eef3f0">
{link_css()}
</head>
<body class="fw-page">
{TOPBAR}
{main}
{extra}
</body>
</html>
"""


# ---------------------------------------------------------------------------
# Shared UI fragments
# ---------------------------------------------------------------------------

def fieldopen(label: str, extra_label: str = "", hint: str = "", hint_class: str = "") -> str:
    return (
        f'<div class="fw-field"><label class="fw-fieldlabel">{label}{extra_label}</label>'
    )


def tags_html(tags: list[tuple[str, str]], add: bool = True) -> str:
    out = []
    for text, cls in tags:
        out.append(f'<span class="fw-tag {cls}">{text}<i>×</i></span>')
    if add:
        out.append(f'<span class="fw-tagadd">{ico("plus", "xs")} 添加标签</span>')
    return "".join(out)


def addr_html(addrs: list[tuple[str, str]], removed: bool = False) -> str:
    return '<div class="fw-addrs">' + "".join(
        f'<span class="fw-addr {cls}">{text}</span>' for text, cls in addrs
    ) + "</div>"


def rule_row(i: int, proto: str, proto_label: str, ports: str, addrs: list[tuple[str, str]], action: str,
             label: str, desc: str, rowclass: str = "", mark: str = "") -> str:
    if ports:
        ports_html = f'<span class="mono">{ports}</span>'
    elif proto == "ICMP":
        ports_html = '<span class="mono">–</span>'
    else:
        ports_html = '<span class="mono">全部</span>'
    proto_cls = proto if proto in ("TCP", "UDP", "ICMP", "ALL", "IPENCAP") else ""
    act_cls = "ACCEPT" if action == "ACCEPT" else "DROP"
    action_text = "允许" if action == "ACCEPT" else "拒绝"
    action_icon = "check" if action == "ACCEPT" else "x"
    actions = (
        f'<span class="fw-rowacts">'
        f'<button type="button" class="fw-iconbtn" aria-label="编辑 {label}">{ico("edit", "xs")}</button>'
        f'<button type="button" class="fw-iconbtn rm" aria-label="删除 {label}">{ico("trash", "xs")}</button>'
        f'</span>'
    )
    label_html = f'<b class="fw-strong">{label}</b>{mark}'
    return (
        f'<tr class="{rowclass}">'
        f'<td><span class="fw-ord"><span class="fw-grip">{RAW["grip"]}</span><span>{i}</span></span></td>'
        f'<td><span class="proto {proto_cls}">{proto_label}</span></td>'
        f'<td class="fw-ports">{ports_html}</td>'
        f'<td>{addr_html(addrs)}</td>'
        f'<td><span class="act {act_cls}">{ico(action_icon, "xs")}{action_text}</span></td>'
        f'<td>{label_html}</td>'
        f'<td class="fw-desc">{desc or "—"}</td>'
        f'<td>{actions}</td></tr>'
    )


COLS = (
    '<colgroup><col style="width:38px"><col style="width:66px"><col style="width:102px"><col>'
    '<col style="width:78px"><col style="width:136px"><col style="width:118px"><col style="width:54px"></colgroup>'
)
ANY4 = ("所有 IPv4", "any")
ANY6 = ("所有 IPv6", "any")
OFFICE = ("203.0.113.10/32", "mono")
VPCWEB = ("10.0.1.0/24", "mono")

CREATE_RULES = [
    rule_row(1, "TCP", "TCP", "443", [ANY4, ANY6], "ACCEPT", "https-public", "公开 HTTPS"),
    rule_row(2, "TCP", "TCP", "80", [ANY4, ANY6], "ACCEPT", "http-redirect", "跳转到 HTTPS"),
    rule_row(3, "TCP", "TCP", "22", [OFFICE], "ACCEPT", "ssh-office", "办公网 SSH"),
    rule_row(4, "ICMP", "ICMP", "–", [ANY4, ANY6], "ACCEPT", "ping", ""),
]
EDIT_RULES = [
    rule_row(1, "TCP", "TCP", "443", [ANY4, ANY6], "ACCEPT", "https", "对外 HTTPS"),
    rule_row(2, "TCP", "TCP", "80", [ANY4, ANY6], "ACCEPT", "http", "跳转到 HTTPS"),
    rule_row(3, "TCP", "TCP", "22", [OFFICE], "ACCEPT", "ssh-office", "办公网 SSH"),
    rule_row(4, "ICMP", "ICMP", "–", [ANY4, ANY6], "ACCEPT", "ping", ""),
    rule_row(5, "TCP", "TCP", "9100", [VPCWEB], "ACCEPT", "metrics-vpc", "Prometheus 抓取",
             rowclass="fw-newrow", mark='<span class="fw-rowmark">新增</span>'),
]
RISK_RULES = EDIT_RULES[:4] + [
    rule_row(5, "TCP", "TCP", "22", [ANY4, ANY6], "ACCEPT", "ssh-anywhere", "临时远程登录",
             rowclass="fw-riskrow", mark='<span class="fw-rowmark risk">新增 · 风险</span>'),
]


def policybar(direction: str = "inbound", changed: str = "", active_policy: str = "DROP") -> str:
    deny_on = "on" if active_policy == "DROP" else ""
    allow_on = "on" if active_policy != "DROP" else ""
    out = direction == "outbound"
    dir_text = "出站默认策略" if out else "入站默认策略"
    deny_cls = f"fw-polopt {deny_on} deny".strip()
    allow_cls = f"fw-polopt {allow_on} allow".strip()
    tail = f'<span class="fw-policytag">{changed}</span>' if changed else (
        '<span class="fw-policytext">未命中的连接将按所选策略处理</span>'
    )
    return f"""
      <div class="fw-policybar">
        <span class="fw-policycopy"><span class="fw-dirico {'out' if out else ''}">{ico('arrowr', 'xs')}</span>{dir_text}</span>
        <span class="fw-polopts">
          <span class="{deny_cls}">{ico('x', 'xs')} 拒绝 DROP</span>
          <span class="{allow_cls}">{ico('check', 'xs')} 允许 ACCEPT</span>
        </span>
        {tail}
      </div>"""


def rules_section(mode: str) -> str:
    """mode = create | edit | risk"""
    if mode == "create":
        tcount = 4
        newmark = ""
        rows = CREATE_RULES
        foot = (
            f'<div class="fw-rulefoot">{ico("info", "xs")}<span>只在 TCP / UDP / SCTP 规则中填写端口；'
            f'<b>ALL</b> 或其他协议不填写端口。入站与出站合计最多 25 条，顺序即优先级。</span></div>'
        )
        addtext = "添加入站规则"
        addmeta = "还可添加 21 条"
    elif mode == "edit":
        tcount = 5
        newmark = '<span class="newmark">+1</span>'
        rows = EDIT_RULES
        foot = (
            f'<div class="fw-rulefoot changed">{ico("info", "xs")}<span>入站规则已修改：保存时用以上 <b>5 条</b>整组替换原规则，'
            f'顺序与上方一致。拖动左侧手柄可调整优先级。</span></div>'
        )
        addtext = "添加入站规则"
        addmeta = "还可添加 20 条"
    else:
        tcount = 5
        newmark = '<span class="newmark">+1 · 风险</span>'
        rows = RISK_RULES
        foot = (
            f'<div class="fw-rulefoot changed">{ico("alert", "xs")}<span>本次新增 <b>1 条</b>入站规则，'
            f'保存前会先确认公网 SSH 暴露风险。</span></div>'
        )
        addtext = "添加入站规则"
        addmeta = "还可添加 20 条"
    return f"""
    <section class="fw-sec fw-rules">
      <div class="fw-sechead">
        <span class="fw-stepno">02</span><h2>规则与默认策略</h2>
        <span class="fw-secdesc">按顺序匹配 · 命中第一条后停止</span>
        <span class="sp"></span>
        <div class="fw-tabs">
          <span class="fw-tab on">{ico('arrowr', 'xs')} 入站 <span class="cnt">{tcount}</span>{newmark}</span>
          <span class="fw-tab"><span class="outarrow">{ico('arrowr', 'xs')}</span> 出站 <span class="cnt">0</span></span>
        </div>
      </div>
      {policybar('inbound')}
      <div class="fw-rtabwrap">
        <table class="fw-rtab">
          {COLS}
          <thead><tr><th>#</th><th>协议</th><th>端口</th><th>来源</th><th>动作</th><th>规则名称</th><th>说明</th><th></th></tr></thead>
          <tbody>
            {''.join(rows)}
          </tbody>
        </table>
        <button type="button" class="fw-addrule">{ico('plus', 'xs')} {addtext}<span class="fw-addmeta">{addmeta}</span></button>
      </div>
      {foot}
    </section>"""


def page_footer(right: str) -> str:
    return f"""
    <div class="fw-pagefoot">
      <span>静态设计稿 · 使用本地 Mock 演示数据；实际写入结果以 Linode API 为准。</span>
      <span class="sp"></span>
      <span class="mono">{right}</span>
    </div>"""


# ---------------------------------------------------------------------------
# 02 — create page
# ---------------------------------------------------------------------------

def account_cards() -> str:
    data = [
        ("生", "生产账号", "prod-admin@example.com", "on", ""),
        ("测", "测试账号", "dev-ops@example.com", "", ""),
        ("海", "海外业务", "global-admin@example.com", "", ""),
    ]
    return "".join(f"""
        <div class="fw-acct {on}">
          <span class="fw-acct-avatar">{av}</span>
          <span class="fw-acct-copy"><b>{name}</b><small>{email}</small></span>
          <span class="fw-acct-radio">{ico('check', 'xs')}</span>
        </div>""" for av, name, email, on, _ in data)


def create_main() -> str:
    return f"""
<main class="main fw-main">
  <header class="hd lum-hd fw-head">
    <button type="button" class="lum-back fw-back" aria-label="返回防火墙列表">{ico('back', 's')}</button>
    <div class="lum-page-title fw-title">
      <div class="eyebrow"><i></i>LINODE<span class="slash">/</span><span class="cn">网络</span><span class="slash">/</span><span>防火墙</span><span class="slash">/</span><span>CREATE FIREWALL</span></div>
      <h1>新建防火墙</h1>
      <p>定义默认策略与入站 / 出站规则；创建后仍可继续编辑。</p>
    </div>
    <span class="sp"></span>
    <div class="fw-headmeta">
      <span class="fw-headpill good"><i></i>可写 · 3 个账号可用</span>
      <span class="fw-headpill mono">firewall:read_write</span>
    </div>
  </header>
  <div class="body fw-body">
    <div class="fw-grid">
      <div class="fw-flow">
        <section class="fw-sec fw-basics">
          <div class="fw-sechead">
            <span class="fw-stepno">01</span><h2>基本信息</h2>
            <span class="fw-secdesc">名称、标签与归属账号</span>
            <span class="sp"></span>
            <span class="fw-sechint">{ico('edit', 'xs')} 名称和标签创建后仍可修改</span>
          </div>
          <div class="fw-fields fw-bfields">
            <div class="fw-field">
              <label class="fw-fieldlabel">防火墙名称 <em class="fw-req">*</em><span class="fw-count">13 / 32</span></label>
              <div class="fw-control focus"><input value="checkout-edge" aria-label="防火墙名称"><span class="fw-caret"></span></div>
              <div class="fw-hint">字母或数字开头结尾；支持 - _ .；全账号唯一。</div>
            </div>
            <div class="fw-field">
              <label class="fw-fieldlabel">标签 <span class="fw-optional">可选</span></label>
              <div class="fw-control fw-tagsbox">{tags_html([('prod', ''), ('web', '')])}</div>
              <div class="fw-hint">用于检索与分组；沿用全局标签规则。</div>
            </div>
          </div>
          <div class="fw-acctlabel">
            <label class="fw-fieldlabel">归属账号 <em class="fw-req">*</em></label>
            <span class="fw-accounthint">决定 Token、设备范围与写入权限；创建后不可更换。</span>
          </div>
          <div class="fw-acctrow">{account_cards()}</div>
        </section>
        {rules_section('create')}
        <div class="fw-afterstrip">
          <div class="fw-afteritem"><span class="fw-afi">{ico('shield', 's')}</span><div><b>创建后立即启用</b><small>规则版本从 v1 开始；停用需进入编辑。</small></div></div>
          <div class="fw-afteritem"><span class="fw-afi">{ico('link', 's')}</span><div><b>绑定设备后才生效</b><small>关联设备不在本表单内修改，创建后单独绑定。</small></div></div>
          <div class="fw-afteritem"><span class="fw-afi">{ico('layers', 's')}</span><div><b>只写入本防火墙</b><small>不改动其它规则组、标签或账号下的资源。</small></div></div>
        </div>
      </div>

      <aside class="fw-side">
        <div class="fw-sidehead"><span class="fw-overline"><i></i>本次创建</span><span class="fw-overline-en">CREATION REVIEW</span><span class="sp"></span><span class="fw-ready"><i></i>就绪</span></div>
        <div class="fw-ident">
          <span class="fw-mark">{ico('shield', 'l')}</span>
          <div class="fw-identcopy"><h2>checkout-edge</h2><p>新建防火墙 · 规则版本 v1</p>
            <div class="fw-identtags"><span class="fw-identtag">prod</span><span class="fw-identtag">web</span></div></div>
        </div>
        <div class="fw-acctline"><span class="fw-acctdot">生</span><b>生产账号</b><small>prod-admin@example.com</small><span class="sp"></span><span class="fw-perm">{ico('check', 'xs')} firewall:read_write</span></div>

        <div class="fw-facts">
          <div class="fw-fact"><span>入站规则</span><b>4 <small style="font-weight:400;color:#8ca096;font-size:9px">条</small></b></div>
          <div class="fw-fact"><span>出站规则</span><b>0 <small style="font-weight:400;color:#8ca096;font-size:9px">条</small></b></div>
          <div class="fw-fact"><span>入站默认策略</span><b><i class="deny">拒绝 DROP</i></b></div>
          <div class="fw-fact"><span>出站默认策略</span><b><i class="allow">允许 ACCEPT</i></b></div>
        </div>

        <div class="fw-sumbox">
          <div class="fw-boxhead"><span>风险检查</span><em>EXPOSURE CHECK</em><span class="sp"></span><span class="sum"><i></i>3 项通过</span></div>
          <div class="fw-check"><span class="fw-checkico">{ico('check', 'xs')}</span><span><b>默认拒绝入站</b><small>4 条规则均需显式匹配后才放行</small></span></div>
          <div class="fw-check"><span class="fw-checkico">{ico('check', 'xs')}</span><span><b>SSH 来源受限</b><small>仅 203.0.113.10/32 可访问 TCP 22</small></span></div>
          <div class="fw-check"><span class="fw-checkico">{ico('check', 'xs')}</span><span><b>无全端口公网放行</b><small>未开放 RDP 3389 或 ALL 无端口规则</small></span></div>
        </div>

        <div class="fw-flowsteps">
          <div class="fw-boxhead"><span>创建后自动完成</span><em>NEXT</em></div>
          <div class="fw-steps"><span class="fw-stepitem on"><b>1</b>创建防火墙</span><span class="fw-steparrow">→</span><span class="fw-stepitem"><b>2</b>立即启用</span><span class="fw-steparrow">→</span><span class="fw-stepitem"><b>3</b>绑定设备后生效</span></div>
          <div class="fw-stepnote">规则会先写入，但在绑定设备前<b>不会拦截任何流量</b>。</div>
        </div>

        <div class="fw-saveorder">{ico('info', 'xs')}<span>写入前会检查公网 SSH / RDP 与全端口放行；创建后可在编辑中停用。</span></div>

        <div class="fw-ctaarea">
          <div class="fw-ctameta">{ico('check', 'xs')} 名称、标签与 4 条入站规则已填写完整</div>
          <div class="fw-ctaactions">
            <button type="button" class="fw-cancel">取消</button>
            <button type="button" class="fw-primary">{ico('plus', 's')} 创建防火墙 <span class="tailarrow">{ico('arrowr', 's')}</span></button>
          </div>
          <div class="fw-ctafoot">创建后立即启用 · <b>规则版本从 v1 开始</b></div>
        </div>
      </aside>
    </div>
    {page_footer('LUMEN · FIREWALLS · CREATE  02')}
  </div>
</main>"""


# ---------------------------------------------------------------------------
# 04 — edit page (and 05 risk background)
# ---------------------------------------------------------------------------

def edit_main(risk: bool = False) -> str:
    name_val = "web-public-prod" if not risk else "web-public"
    name_label = '<span class="fw-dirty">已修改</span>' if not risk else ""
    name_hint = ('<span class="old">原名 web-public</span> · 15 / 32' if not risk else '10 / 32')
    name_count = "15 / 32" if not risk else "10 / 32"
    name_count_inline = f'<span class="fw-count">{name_count}</span>' + name_label
    tags = [('web', '')] + ([('prod', 'add')] if not risk else [])
    tags_hint = ('prod 为本次新增 · 仍可添加' if not risk else '用于检索与分组；沿用全局标签规则。')
    status_hint = '停用后规则保留但不生效，关联设备将不再受保护。'
    rules = rules_section('risk' if risk else 'edit')
    devices = f"""
        <div class="fw-readonlystrip">
          <span class="fw-rslabel">{ico('link', 'xs')} 关联设备（只读）</span>
          <span class="fw-devicetag">{ico('server', 'xs')} web-prod-01</span>
          <span class="fw-devicetag">{ico('server', 'xs')} web-prod-02</span>
          <span class="fw-devicetag">{ico('lb', 'xs')} lb-web-prod</span>
          <span class="fw-rsnote">共 3 个 · 关联设备增删不在本次编辑范围</span>
        </div>"""
    head_meta = (
        '<span class="fw-headpill warn"><i></i>1 项未保存 · 新增公网风险</span><span class="fw-headpill mono">规则 v7 → v8</span>'
        if risk else
        '<span class="fw-headpill unsaved"><i></i>3 项未保存 · 本地校验通过</span><span class="fw-headpill mono">规则 v7 → v8</span>'
    )
    if risk:
        aside = f"""
      <aside class="fw-side risk">
        <div class="fw-sidehead"><span class="fw-overline"><i></i>本次变更</span><span class="fw-overline-en">CHANGE REVIEW</span><span class="sp"></span><span class="fw-ready unsaved"><i></i>1 项未保存</span></div>
        <div class="fw-ident">
          <span class="fw-mark">{ico('shield', 'l')}</span>
          <div class="fw-identcopy"><h2>web-public</h2><p>#173115897 · 当前规则版本 v7</p>
            <div class="fw-identtags"><span class="fw-identtag">web</span></div></div>
        </div>
        <div class="fw-acctline"><span class="fw-acctdot">生</span><b>生产账号</b><small>prod-admin@example.com</small><span class="sp"></span><span class="fw-perm">{ico('check', 'xs')} firewall:read_write</span></div>
        <div class="fw-changes">
          <div class="fw-boxhead"><span>变更清单</span><em>DIFF · 1</em><span class="sp"></span><span class="sum warn"><i></i>需确认</span></div>
          <div class="fw-change"><span class="ci risk">{ico('plus', 'xs')}</span><span class="verb">入站</span><span class="new">+ ssh-anywhere</span><span class="tail">TCP/22 ← 所有地址</span></div>
          <div class="fw-changefoot">{ico('alert', 'xs')} 新增规则排在第 5 位：允许来自所有 IPv4 / IPv6 的 TCP 22。</div>
        </div>
        <div class="fw-facts">
          <div class="fw-fact"><span>规则版本</span><b><span class="oldv">v7</span><span class="arrow">→</span>v8</b></div>
          <div class="fw-fact"><span>入站规则</span><b><span class="oldv">4</span><span class="arrow">→</span>5</b></div>
          <div class="fw-fact"><span>出站规则</span><b>0 <small style="font-weight:400;color:#8ca096;font-size:9px">未变动</small></b></div>
          <div class="fw-fact"><span>关联设备</span><b>3 <small style="font-weight:400;color:#8ca096;font-size:9px">自动生效</small></b></div>
        </div>
        <div class="fw-sumbox">
          <div class="fw-boxhead"><span>风险检查</span><em>EXPOSURE CHECK</em><span class="sp"></span><span class="sum warn"><i></i>新增 1 项</span></div>
          <div class="fw-check warn"><span class="fw-checkico">{ico('alert', 'xs')}</span><span><b>SSH 对公网</b><small>所有 IPv4 / IPv6 都可访问 TCP 22</small></span></div>
          <div class="fw-check warn"><span class="fw-checkico">{ico('alert', 'xs')}</span><span><b>影响 3 个关联设备</b><small>web-public 已启用，保存后会立即生效</small></span></div>
        </div>
        <div class="fw-saveorder">{ico('info', 'xs')}<span>保存前必须确认风险；<b>返回修改不会丢失当前编辑</b>。</span></div>
        <div class="fw-ctaarea">
          <div class="fw-ctameta">{ico('alert', 'xs')} 新增公网 SSH 规则，保存前需要二次确认</div>
          <div class="fw-ctaactions">
            <button type="button" class="fw-cancel">取消</button>
            <button type="button" class="fw-primary">{ico('shield', 's')} 保存变更 <span class="tailarrow">{ico('arrowr', 's')}</span></button>
          </div>
          <div class="fw-ctafoot">本次仅修改入站规则 · <b>保存后预计 v8</b></div>
        </div>
      </aside>"""
    else:
        aside = f"""
      <aside class="fw-side">
        <div class="fw-sidehead"><span class="fw-overline"><i></i>本次变更</span><span class="fw-overline-en">CHANGE REVIEW</span><span class="sp"></span><span class="fw-ready unsaved"><i></i>3 项未保存</span></div>
        <div class="fw-ident">
          <span class="fw-mark">{ico('shield', 'l')}</span>
          <div class="fw-identcopy"><h2>web-public-prod</h2><p><span class="old">原名 web-public</span><span class="slash">/</span>#173115897</p>
            <div class="fw-identtags"><span class="fw-identtag">web</span><span class="fw-identtag new">prod · 新增</span></div></div>
        </div>
        <div class="fw-acctline"><span class="fw-acctdot">生</span><b>生产账号</b><small>prod-admin@example.com</small><span class="sp"></span><span class="fw-perm">{ico('check', 'xs')} firewall:read_write</span></div>
        <div class="fw-changes">
          <div class="fw-boxhead"><span>变更清单</span><em>DIFF · 3</em><span class="sp"></span><span class="sum"><i></i>本地校验通过</span></div>
          <div class="fw-change"><span class="ci">{ico('edit', 'xs')}</span><span class="verb">名称</span><span class="old">web-public</span><span class="arrow">→</span><span class="new">web-public-prod</span></div>
          <div class="fw-change"><span class="ci add">{ico('plus', 'xs')}</span><span class="verb">标签</span><span class="old">web</span><span class="arrow">→</span><span class="new">web, prod</span><span class="tail green">+1</span></div>
          <div class="fw-change"><span class="ci add">{ico('plus', 'xs')}</span><span class="verb">入站</span><span class="new">+ metrics-vpc</span><span class="tail">TCP/9100 ← 10.0.1.0/24</span></div>
          <div class="fw-changefoot">{ico('info', 'xs')} 未改动：状态、默认策略、出站规则、关联设备。</div>
        </div>
        <div class="fw-facts">
          <div class="fw-fact"><span>规则版本</span><b><span class="oldv">v7</span><span class="arrow">→</span>v8</b></div>
          <div class="fw-fact"><span>入站规则</span><b><span class="oldv">4</span><span class="arrow">→</span>5 <small style="font-weight:400;color:#8ca096;font-size:9px">条</small></b></div>
          <div class="fw-fact"><span>出站规则</span><b>0 <small style="font-weight:400;color:#8ca096;font-size:9px">未变动</small></b></div>
          <div class="fw-fact"><span>关联设备</span><b>3 <small style="font-weight:400;color:#8ca096;font-size:9px">自动生效</small></b></div>
        </div>
        <div class="fw-sumbox">
          <div class="fw-boxhead"><span>风险检查</span><em>EXPOSURE CHECK</em><span class="sp"></span><span class="sum"><i></i>未新增风险</span></div>
          <div class="fw-check"><span class="fw-checkico">{ico('check', 'xs')}</span><span><b>未新增公网暴露面</b><small>新规则仅允许 10.0.1.0/24 访问 TCP 9100</small></span></div>
          <div class="fw-check"><span class="fw-checkico">{ico('check', 'xs')}</span><span><b>SSH 仍仅办公网可访问</b><small>现有 ssh-office 规则与来源保持不变</small></span></div>
        </div>
        <div class="fw-saveorder">{ico('info', 'xs')}<span>保存顺序：<b>基本信息 → 入站规则整组替换</b>。若规则写入失败，页面会保留未保存内容并说明已生效部分。</span></div>
        <div class="fw-ctaarea">
          <div class="fw-ctameta">{ico('check', 'xs')} 3 项变更将在保存后生效；写入前不会应用任何变更</div>
          <div class="fw-ctaactions">
            <button type="button" class="fw-cancel">取消</button>
            <button type="button" class="fw-primary">{ico('check', 's')} 保存变更 <span class="tailarrow">{ico('arrowr', 's')}</span></button>
          </div>
          <div class="fw-ctafoot">将更新名称、标签与入站规则 · <b>预计生成 v8</b></div>
        </div>
      </aside>"""
    return f"""
<main class="main fw-main">
  <header class="hd lum-hd fw-head">
    <button type="button" class="lum-back fw-back" aria-label="返回防火墙详情">{ico('back', 's')}</button>
    <div class="lum-page-title fw-title">
      <div class="eyebrow"><i></i>LINODE<span class="slash">/</span><span class="cn">网络</span><span class="slash">/</span><span>防火墙</span><span class="slash">/</span><span>EDIT FIREWALL</span></div>
      <h1>编辑防火墙</h1>
      <p>{'修改 web-public 的规则；保存前会确认新增的公网暴露面。' if risk else '修改 web-public 的名称、标签、启停与规则；右侧汇总实际的未保存变更。'}</p>
    </div>
    <span class="sp"></span>
    <div class="fw-headmeta">{head_meta}</div>
  </header>
  <div class="body fw-body">
    <div class="fw-grid">
      <div class="fw-flow">
        <section class="fw-sec fw-basics">
          <div class="fw-sechead">
            <span class="fw-stepno">01</span><h2>基本信息</h2>
            <span class="fw-secdesc">名称、标签与启停状态</span>
            <span class="sp"></span>
            <span class="fw-sechint">{ico('lock', 'xs')} 所属账号创建后不可更换</span>
          </div>
          <div class="fw-fields fw-editfields">
            <div class="fw-field">
              <label class="fw-fieldlabel">防火墙名称 <em class="fw-req">*</em>{name_count_inline}</label>
              <div class="fw-control focus"><input value="{name_val}" aria-label="防火墙名称"><span class="fw-caret"></span></div>
              <div class="fw-hint">{name_hint}</div>
            </div>
            <div class="fw-field">
              <label class="fw-fieldlabel">归属账号</label>
              <div class="fw-control locked">{ico('lock', 'xs')} 生产账号 <span class="fw-controlsub">不可更换</span></div>
              <div class="fw-hint">prod-admin@example.com</div>
            </div>
            <div class="fw-field">
              <label class="fw-fieldlabel">状态 <span class="fw-optional">可启停</span></label>
              <div class="fw-control fw-statuscontrol"><span class="fw-switch on"><i></i></span><b>已启用</b><span class="fw-controlsub">保存后生效</span></div>
              <div class="fw-hint">停用后规则保留但不生效。</div>
            </div>
            <div class="fw-field">
              <label class="fw-fieldlabel">标签 <span class="fw-optional">可选</span></label>
              <div class="fw-control fw-tagsbox">{tags_html(tags)}</div>
              <div class="fw-hint">{tags_hint}</div>
            </div>
          </div>
        </section>
        {rules}
        {devices}
      </div>
      {aside}
    </div>
    {page_footer('LUMEN · FIREWALLS · RISK CONFIRMATION  05' if risk else 'LUMEN · FIREWALLS · EDIT  04')}
  </div>
</main>"""


# ---------------------------------------------------------------------------
# 03 — rule editor modal (on top of create)
# ---------------------------------------------------------------------------

def rule_modal() -> str:
    seg_protocols = "".join(
        f'<span class="{"on" if p == "TCP" else ""}">{p}</span>'
        for p in ["TCP", "UDP", "ICMP", "ALL", "其他协议"]
    )
    return f"""
<div class="fw-shade">
  <div class="fw-modal fw-rulemodal" role="dialog" aria-modal="true" aria-label="添加入站规则">
    <header class="fw-modal-head">
      <span class="fw-modal-mark">{ico('filter', 'l')}</span>
      <div class="fw-modal-titlewrap">
        <div class="fw-modal-eyebrow"><i></i>INBOUND RULE / ADD RULE</div>
        <h2>添加入站规则</h2>
        <p class="fw-modal-sub">checkout-edge · 入站规则 · 新规则将排在第 5 位</p>
      </div>
      <button type="button" class="fw-close" aria-label="关闭">{ico('x', 's')}</button>
    </header>
    <div class="fw-modal-body">
      <div class="fw-modal-sec">
        <div class="fw-modal-sechead"><span>匹配流量</span><em>MATCH</em><span class="sp"></span><span class="muted">按顺序匹配，命中后停止</span></div>
        <div class="fw-formrow matchrow">
          <div class="fw-field">
            <label class="fw-fieldlabel">协议 <em class="fw-req">*</em></label>
            <div class="fw-segment fw-proto-seg">{seg_protocols}</div>
            <div class="fw-hint">TCP / UDP / SCTP 支持端口；其他协议使用 IANA 编号。</div>
          </div>
          <div class="fw-field">
            <label class="fw-fieldlabel">端口 <span class="fw-optional">TCP 可用</span></label>
            <div class="fw-inputgroup"><div class="fw-control focus"><input value="9100" aria-label="端口"></div><span class="suffix">1–65535</span></div>
            <div class="fw-hint">留空 = 全部端口；如 <span class="fw-port-example">80, 443, 8000-8010</span></div>
          </div>
        </div>
      </div>

      <div class="fw-modal-sec">
        <div class="fw-fieldlabel">来源地址 <em class="fw-req">*</em><span class="fw-count">2 / 255</span></div>
        <div class="fw-addressbox">
          <span class="fw-addr mono">203.0.113.0/24<i>×</i></span>
          <span class="fw-addr mono">198.51.100.10/32<i>×</i></span>
          <span class="fw-addressinput">添加 IP 或 CIDR<span class="fw-caret"></span></span>
        </div>
        <div class="fw-quickaddrs">
          <span>快速加入</span>
          <span class="fw-quickchip">{ico('plus', 'xs')} 所有 IPv4</span>
          <span class="fw-quickchip">{ico('plus', 'xs')} 所有 IPv6</span>
          <span class="note">裸 IP 会自动补全为 /32 或 /128</span>
        </div>
      </div>

      <div class="fw-formrow metarow">
        <div class="fw-field">
          <label class="fw-fieldlabel">动作 <em class="fw-req">*</em></label>
          <div class="fw-segment"><span class="allow on">允许</span><span class="deny">拒绝</span></div>
          <div class="fw-hint">命中后立即停止匹配。</div>
        </div>
        <div class="fw-field">
          <label class="fw-fieldlabel">规则名称 <span class="fw-optional">可选</span></label>
          <div class="fw-control"><input value="metrics-office" aria-label="规则名称"></div>
          <div class="fw-hint">3–32 个字符；留空显示为未命名规则。</div>
        </div>
        <div class="fw-field">
          <label class="fw-fieldlabel">说明 <span class="fw-optional">可选</span><span class="fw-count">7 / 100</span></label>
          <div class="fw-control"><input value="办公网监控抓取" aria-label="说明"></div>
          <div class="fw-hint">仅用于展示，不影响匹配。</div>
        </div>
      </div>

      <div class="fw-rulepreview">
        <span class="fw-previewico">{ico('shield', 's')}</span>
        <div class="fw-previewcopy"><small>规则预览 · 入站</small>
          <p><b>允许</b> 来自 <span class="mono">203.0.113.0/24</span>、<span class="mono">198.51.100.10/32</span> 的 <span class="mono">TCP / 9100</span> 流量</p>
        </div>
        <span class="fw-previewpos">排在第 5 位</span>
      </div>
    </div>
    <footer class="fw-modal-foot">
      <span class="fw-modalfoot-note">{ico('info', 'xs')} 仅加入本次编辑草稿，保存防火墙后才会生效。</span>
      <button type="button" class="fw-cancel">取消</button>
      <button type="button" class="fw-primary witharrow">{ico('plus', 'xs')} 添加入站规则</button>
    </footer>
  </div>
</div>"""


# ---------------------------------------------------------------------------
# 05 — risky-change confirmation modal
# ---------------------------------------------------------------------------

def risk_modal() -> str:
    return f"""
<div class="fw-shade">
  <div class="fw-modal fw-riskmodal" role="dialog" aria-modal="true" aria-label="确认开放公网 SSH">
    <header class="fw-modal-head">
      <span class="fw-modal-mark red">{ico('alert', 'l')}</span>
      <div class="fw-modal-titlewrap">
        <div class="fw-modal-eyebrow"><i></i>SAVE GUARD / RISK CONFIRMATION</div>
        <h2>确认开放公网 SSH？</h2>
        <p class="fw-modal-sub">入站规则 <b>ssh-anywhere</b> 将允许所有互联网地址访问 TCP 22，保存后立即对 3 个关联设备生效。</p>
      </div>
      <button type="button" class="fw-close" aria-label="关闭">{ico('x', 's')}</button>
    </header>
    <div class="fw-modal-body fw-riskbody">
      <div class="fw-riskhero">
        <div class="rhtop"><span class="riskglyph">{ico('alert', 'xs')}</span><span>新增入站规则 · ssh-anywhere</span><span class="pill">SSH 对公网</span><span class="sp"></span><span class="mono" style="font-size:8.8px;color:#a38877">INBOUND · #5</span></div>
        <p class="rhsentence">允许来自 <b>所有 IPv4 与 IPv6 地址</b> 的 TCP 22 流量，进入 <b>web-public</b> 当前关联的 3 个设备。</p>
        <div class="fw-flowpills">
          <span class="fw-rp mono">0.0.0.0/0</span><span class="mono" style="color:#b29d8e">＋</span><span class="fw-rp mono">::/0</span>
          <span class="fw-rflowarrow">→</span>
          <span class="fw-rp mono">TCP / 22</span>
          <span class="fw-rflowarrow">→</span>
          <span class="fw-rp allow">{ico('check', 'xs')} 允许 ACCEPT</span>
        </div>
      </div>
      <ul class="fw-riskpoints">
        <li><span class="bullet"></span><span><b>暴力破解风险上升：</b>任意公网主机都可以尝试 SSH 登录；当前防火墙只允许办公地址 203.0.113.10/32 访问 22 端口。</span></li>
        <li><span class="bullet"></span><span><b>立即影响 3 个关联设备：</b>web-public 处于启用状态，web-prod-01、web-prod-02 与 lb-web-prod 会收到新规则。</span></li>
      </ul>
      <div class="fw-safealt">{ico('shield', 'xs')}<span><b>更安全的做法：</b>返回并把来源限制为办公网 CIDR（例如 203.0.113.0/24），或沿用现有的 ssh-office 规则。</span></div>
    </div>
    <footer class="fw-modal-foot">
      <span class="fw-modalfoot-note">{ico('info', 'xs')} 返回修改不会丢失当前编辑</span>
      <button type="button" class="fw-primary">{ico('arrowl', 'xs')} 返回修改</button>
      <button type="button" class="fw-dangerbtn">{ico('alert', 'xs')} 仍然保存</button>
    </footer>
  </div>
</div>"""


# ---------------------------------------------------------------------------
# 01 / 06 — transforms for the captured list & detail DOM
# ---------------------------------------------------------------------------

def fragment(markup: str):
    return LH.fragment_fromstring(markup)


def rewrite_html() -> None:
    doc = LH.document_fromstring((ASSETS / "list-source.html").read_text(encoding="utf-8"))
    for el in doc.xpath("//script"):
        el.drop_tree()
    for link in doc.xpath("//link[@rel='stylesheet']"):
        link.set("href", "assets/" + Path(urlparse(link.get("href", "")).path).name)
    head = doc.xpath("//head")[0]
    css = etree.SubElement(head, "link")
    css.set("rel", "stylesheet")
    css.set("href", "firewall-editor.css")
    doc.xpath("//body")[0].set("class", "fw-page fw-shell")
    (HERE / "_tmp.html").write_text("<!doctype html>\n" + etree.tostring(doc, encoding="unicode", method="html"), encoding="utf-8")


def build_list_entry() -> None:
    doc = LH.document_fromstring((ASSETS / "list-source.html").read_text(encoding="utf-8"))
    for el in doc.xpath("//script"):
        el.drop_tree()
    for link in doc.xpath("//link[@rel='stylesheet']"):
        link.set("href", "assets/" + Path(urlparse(link.get("href", "")).path).name)
    head = doc.xpath("//head")[0]
    link = etree.SubElement(head, "link")
    link.set("rel", "stylesheet")
    link.set("href", "firewall-editor.css")
    doc.xpath("//body")[0].set("class", "fw-page fw-shell")

    # Header CTA
    refresh = doc.xpath('//header[contains(@class,"lum-hd")]//button[contains(@class,"lum-refresh")]')[0]
    btn = fragment(
        f'<button type="button" class="btn p fw-createbtn"><span class="ico xs">{RAW["plus"]}</span>新建防火墙</button>'
    )
    refresh.addnext(btn)

    # Row inline edit button + two trailing columns' width
    for col in doc.xpath('//colgroup/col[@style="width:40px"]'):
        col.set("style", "width:74px")
    for tr in doc.xpath('//tr[contains(concat(" ", normalize-space(@class), " "), " click ")]'):
        td = tr.xpath("./td")[-1]
        inner = (td.text or "") + "".join(etree.tostring(c, encoding="unicode", method="html") for c in td)
        for c in list(td):
            td.remove(c)
        td.text = None
        wrap = fragment(
            f'<div class="fw-rowend"><button type="button" class="btn icon fw-rowedit" aria-label="编辑防火墙" title="编辑防火墙">'
            f'<span class="ico xs">{RAW["edit"]}</span></button>{inner}</div>'
        )
        td.append(wrap)

    html_text = "<!doctype html>\n" + etree.tostring(doc, encoding="unicode", method="html")
    (HERE / "01-list-entry.html").write_text(html_text, encoding="utf-8")


def build_detail_entry() -> None:
    doc = LH.document_fromstring((ASSETS / "detail-source.html").read_text(encoding="utf-8"))
    for el in doc.xpath("//script"):
        el.drop_tree()
    for link in doc.xpath("//link[@rel='stylesheet']"):
        link.set("href", "assets/" + Path(urlparse(link.get("href", "")).path).name)
    head = doc.xpath("//head")[0]
    link = etree.SubElement(head, "link")
    link.set("rel", "stylesheet")
    link.set("href", "firewall-editor.css")
    doc.xpath("//body")[0].set("class", "fw-page fw-shell")
    refresh = doc.xpath('//header[contains(@class,"lum-hd")]//button[contains(@class,"lum-refresh")]')[0]
    btn = fragment(
        f'<button type="button" class="btn p fw-editbtn"><span class="ico xs">{RAW["edit"]}</span>编辑防火墙</button>'
    )
    refresh.addnext(btn)
    html_text = "<!doctype html>\n" + etree.tostring(doc, encoding="unicode", method="html")
    (HERE / "06-detail-entry.html").write_text(html_text, encoding="utf-8")


# ---------------------------------------------------------------------------
# 00 — overview board
# ---------------------------------------------------------------------------

def build_board() -> None:
    cards = [
        ("01", "01-list-entry.png", "列表入口", "列表标题区加入「新建防火墙」；每行尾部补上编辑铅笔，整行仍可进入详情。"),
        ("02", "02-create-firewall.png", "新建防火墙", "沿用 LUMEN 工作台：基本信息、入站与出站规则、右侧创建摘要。账号、规则集中定义，不在创建时混合设备绑定。"),
        ("03", "03-rule-editor.png", "单条规则编辑器", "协议、端口、来源 CIDR、动作、名称与说明集中在一个居中编辑器；底部实时预览命中后的效果。"),
        ("04", "04-edit-firewall.png", "编辑防火墙", "同一套工作台改为编辑态：名称、标签、启停与规则可改；账号锁定，关联设备只读。右侧只列真实差异。"),
        ("05", "05-risk-confirmation.png", "公网风险二次确认", "改动扩大公网暴露面时，保存前解释影响；默认按钮是「返回修改」，并给出更安全的替代方案。"),
        ("06", "06-detail-entry.png", "详情入口", "详情页标题区加入「编辑防火墙」主按钮；详情继续以只读方式展示规则、关联设备与版本信息。"),
    ]
    grid = "".join(f"""
      <article class="fw-board-card">
        <img class="fw-board-shot" src="{file}" alt="{title}">
        <div class="fw-board-caption"><span class="fw-board-no">{no}</span><div class="fw-board-copy"><h3>{title}</h3><p>{copy}</p></div></div>
      </article>""" for no, file, title, copy in cards)
    principles = [
        ("dark", "GUIDING PRINCIPLE", "先看后果，再做选择", "规则按顺序匹配，编辑器底部始终给出「谁访问什么」的自然语言预览；默认策略永远写明未命中的流量会怎样。"),
        ("", "WHOLE-SET REPLACEMENT", "把整组替换说清楚", "Linode 的规则更新是<b>整组替换</b>；编辑页标明 5 条全部提交与顺序，保存后预计递增版本，删除、重排也属于变更。"),
        ("", "LOCKED, NOT DISABLED", "只读字段用锁说明", "账号与关联设备不在本表单内修改；用带锁的只读面板写明原因，<b>避免做成看似不可用的下拉框</b>。"),
        ("", "RISK DELTA, NOT NOISE", "风险变化才二次确认", "新增公网 SSH / RDP、全端口放行或放宽默认策略时再确认；已存在的风险不重复打扰，更安全的操作是默认项。"),
        ("", "HONEST PARTIAL RESULTS", "部分失败如实反馈", "基本信息与规则是两个写接口；<b>分别反馈每一步</b>，失败时保留未保存内容并只重试失败部分，不伪装成原子保存。"),
    ]
    bottom = "".join(f"""
      <section class="fw-board-p {cls}"><div class="tick"><i></i>{tick}</div><h4>{head}</h4><p>{text}</p></section>"""
                       for cls, tick, head, text in principles)
    html = f"""<!doctype html>
<html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>防火墙 · 新建与编辑 · 设计总览</title>
<link rel="stylesheet" href="assets/fonts.css">
<link rel="stylesheet" href="assets/lumen.css">
<link rel="stylesheet" href="firewall-editor.css">
</head>
<body class="fw-board">
  <div class="fw-board-top">
    <div>
      <div class="fw-board-kicker"><i></i>LUMEN · DESIGN PROPOSAL / CLOUD FIREWALL</div>
      <h1>防火墙<span>·</span>新建与编辑</h1>
      <p class="fw-board-sub">在现有 LUMEN 工作台体系上补齐写入闭环：沿用雾白玻璃、墨绿主操作与单一信号橙。</p>
    </div>
    <div class="fw-board-meta"><b>6 张界面效果图 · 1600 × 1000</b>v1.0 · 等待确认后开工<small>静态设计稿，不修改生产代码</small></div>
  </div>
  <div class="fw-board-grid">{grid}</div>
  <div class="fw-board-bottom">{bottom}</div>
  <div class="fw-board-foot"><span>静态设计稿 · 示例与截图来自 LUMEN 本地 Mock 环境 · 只用于确认界面方向</span><span>LUMEN · FIREWALLS · DESIGN REVIEW 01</span></div>
</body></html>"""
    (HERE / "00-overview-board.html").write_text(html, encoding="utf-8")


def main() -> None:
    (HERE / "02-create-firewall.html").write_text(custom_page("新建防火墙", create_main()), encoding="utf-8")
    (HERE / "03-rule-editor.html").write_text(custom_page("添加入站规则", create_main(), rule_modal()), encoding="utf-8")
    (HERE / "04-edit-firewall.html").write_text(custom_page("编辑防火墙", edit_main(False)), encoding="utf-8")
    (HERE / "05-risk-confirmation.html").write_text(custom_page("确认开放公网 SSH", edit_main(True), risk_modal()), encoding="utf-8")
    build_list_entry()
    build_detail_entry()
    build_board()
    tmp = HERE / "_tmp.html"
    if tmp.exists():
        tmp.unlink()
    print("built firewall mockup html")


if __name__ == "__main__":
    main()
