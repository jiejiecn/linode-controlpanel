#!/usr/bin/env python3
"""Build the static HTML sources for the LUMEN Credential Center mockups.

All screens are plain HTML + CSS, rendered at 1600 x 1000 by render.py.
The content is demo data only; nothing here touches the production app.
"""
from __future__ import annotations

import base64
import hashlib
from pathlib import Path

HERE = Path(__file__).resolve().parent


# ---------------------------------------------------------------------------
# Icons (24px outline set, same stroke language as LUMEN)
# ---------------------------------------------------------------------------
ICONS = {
    "search": '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
    "bolt": '<path d="M13 2.5L5 13.3h6.2L10.8 21.5 19 10.7h-6.2z"/>',
    "chev": '<path d="M5 9l7 7 7-7"/>',
    "arrow": '<path d="M5 12h14M13 6l6 6-6 6"/>',
    "arrow-left": '<path d="M19 12H5M11 6l-6 6 6 6"/>',
    "plus": '<path d="M12 5v14M5 12h14"/>',
    "check": '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    "x": '<path d="M6 6l12 12M18 6L6 18"/>',
    "lock": '<rect x="5" y="10" width="14" height="10" rx="2.2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/><circle cx="12" cy="15" r="1" fill="currentColor" stroke="none"/>',
    "key": '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3M14.5 8.5l2 2"/>',
    "cert": '<circle cx="12" cy="9" r="5"/><path d="M8.7 13.1L7 21.2l5-2.8 5 2.8-1.7-8.1"/><path d="M9.8 9l1.5 1.5 3-3"/>',
    "shield": '<path d="M12 3l8 3v5.1c0 4.5-3.2 7.8-8 9.9-4.8-2.1-8-5.4-8-9.9V6l8-3z"/>',
    "shield-check": '<path d="M12 3l8 3v5.1c0 4.5-3.2 7.8-8 9.9-4.8-2.1-8-5.4-8-9.9V6l8-3z"/><path d="M8.5 12l2.4 2.4 4.6-4.7"/>',
    "copy": '<rect x="8" y="8" width="12" height="12" rx="2.5"/><path d="M16 8V5.5A2.5 2.5 0 0 0 13.5 3h-8A2.5 2.5 0 0 0 3 5.5v8A2.5 2.5 0 0 0 5.5 16H8"/>',
    "upload": '<path d="M12 16V4M7 9l5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>',
    "file": '<path d="M6 2.8h8l4.2 4.2V21H6z"/><path d="M14 2.8V7h4.2"/>',
    "refresh": '<path d="M20 7v5h-5M4 17v-5h5"/><path d="M6.2 8.1a7 7 0 0 1 11.4-1.2L20 9M4 15l2.4 2.1A7 7 0 0 0 18 16"/>',
    "trash": '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 14h10l1-14M9 7V4h6v3"/>',
    "info": '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.5v.5"/>',
    "clock": '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    "link": '<path d="M10 13a5 5 0 0 0 7.1 0l2-2a5 5 0 0 0-7.1-7.1l-1.1 1.1"/><path d="M14 11a5 5 0 0 0-7.1 0l-2 2A5 5 0 0 0 12 19.1l1.1-1.1"/>',
    "server": '<rect x="4" y="4" width="16" height="7" rx="2"/><rect x="4" y="13" width="16" height="7" rx="2"/><path d="M8 7.5h.01M8 16.5h.01M12 7.5h4M12 16.5h4"/>',
    "globe": '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3.4 3.3 3.4 14.7 0 18M12 3c-3.4 3.3-3.4 14.7 0 18"/>',
    "eye-off": '<path d="M3 3l18 18M10.6 5.1A10.8 10.8 0 0 1 12 5c5.5 0 9 5 10 7-.5 1-1.5 2.5-3 3.9M6.3 6.7C4.5 8.2 3.1 10.2 2 12c1 2 4.5 7 10 7 1.4 0 2.7-.3 3.9-.8"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
    "bell": '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 20h4"/>',
    "alert": '<path d="M12 3.5L22 20H2z"/><path d="M12 9v5M12 17h.01"/>',
    "lb": '<circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="M8.3 10.8l7.3-4.6M8.3 13.2l7.3 4.6"/>',
    "edit": '<path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="M13.5 6.5l4 4"/>',
    "tag": '<path d="M20 13l-7 7-9-9V4h7l9 9z"/><circle cx="7.5" cy="8.5" r="1.2"/>',
    "layers": '<path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/>',
    "grid": '<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/>',
    "sliders": '<path d="M4 6h10M18 6h2M4 12h3M11 12h9M4 18h7M15 18h5"/><circle cx="16" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="13" cy="18" r="2"/>',
}


def ico(name: str, cls: str = "", sw: str = "1.8") -> str:
    extra = f' class="{cls}"' if cls else ""
    return (
        f'<svg{extra} viewBox="0 0 24 24" fill="none" stroke="currentColor" '
        f'stroke-width="{sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{ICONS[name]}</svg>'
    )


def dots_svg() -> str:
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="19" cy="12" r="1.6" fill="currentColor"/></svg>'


LOGO = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="5.4" width="14" height="3.4" rx="1.7" fill="#fff"/><rect x="5" y="10.3" width="10.4" height="3.4" rx="1.7" fill="#fff" opacity=".64"/><rect x="5" y="15.2" width="6.5" height="3.4" rx="1.7" fill="#ff7444"/></svg>'


# ---------------------------------------------------------------------------
# Demo data — dates are anchored to 2026-12-21
# ---------------------------------------------------------------------------
def fp(text: str) -> str:
    return base64.b64encode(hashlib.sha256(text.encode("utf-8")).digest()).decode("ascii").rstrip("=")


ACCOUNTS = {
    "生产账号": "#263d32",
    "测试账号": "#6c95af",
    "海外业务": "#ff6434",
}

SSH_ROWS = [
    dict(name="ops-team", desc="团队共用运维密钥", alg="ED25519", accounts=["生产账号", "测试账号", "海外业务"],
         hosts=11, templates=3, recent="今天 09:42", uploaded="11月28日 上传", state="ok", default=True,
         comment="ops@lumen"),
    dict(name="deploy-bot", desc="CI / CD 发布机", alg="ED25519", accounts=["生产账号"],
         hosts=6, templates=2, recent="昨天 18:10", uploaded="12月09日 上传", state="ok", default=True,
         comment="deploy-bot@ci"),
    dict(name="dev-ops", desc="测试环境运维", alg="ED25519", accounts=["测试账号"],
         hosts=3, templates=1, recent="12月19日 14:26", uploaded="11月30日 上传", state="ok",
         comment="dev-ops@staging"),
    dict(name="global-sre", desc="海外值班工程师", alg="RSA 4096", accounts=["海外业务"],
         hosts=2, templates=1, recent="12月16日 03:18", uploaded="10月21日 上传", state="ok",
         comment="sre@global"),
    dict(name="terraform-ci", desc="自动化预检 / 构建", alg="ED25519", accounts=["生产账号", "测试账号"],
         hosts=0, templates=2, recent="12月12日 11:05", uploaded="12月01日 上传", state="ok",
         comment="terraform@ci"),
    dict(name="data-oncall", desc="数据库值班备用", alg="RSA 4096", accounts=["生产账号"],
         hosts=2, templates=0, recent="12月09日 20:40", uploaded="09月09日 上传", state="ok",
         comment="data-oncall@lumen"),
    dict(name="old-laptop", desc="已停用的备用设备", alg="RSA 2048", accounts=["生产账号"],
         hosts=0, templates=0, recent="8月22日 16:40", uploaded="09月02日 停用", state="off",
         comment="old-laptop@home"),
    dict(name="dba-migration", desc="一次性迁移专用", alg="ED25519", accounts=["生产账号"],
         hosts=0, templates=0, recent="从未使用", uploaded="11月28日 上传", state="ok",
         comment="dba@lumen"),
]

CERT_ROWS = [
    dict(name="lumen-prod-wildcard", primary="*.lumen.example", sans=["*.lumen.example", "lumen.example"],
         accounts=["生产账号", "测试账号", "海外业务"], issuer="Let's Encrypt E6", issuer_short="Let's Encrypt E6",
         alg="ECDSA P-256", expiry="2027-01-31", days=41, state="ok", refs=2, ref_names=["lb-web-prod", "lb-api-internal"]),
    dict(name="api-lumen-dev", primary="api.lumen.dev", sans=["api.lumen.dev"],
         accounts=["测试账号"], issuer="Let's Encrypt R11", issuer_short="Let's Encrypt R11",
         alg="ECDSA P-256", expiry="2027-01-08", days=18, state="soon", refs=1, ref_names=["lb-staging"]),
    dict(name="console-global", primary="console.lumen.global", sans=["console.lumen.global", "www.console.lumen.global"],
         accounts=["海外业务"], issuer="DigiCert G2", issuer_short="DigiCert G2",
         alg="RSA 4096", expiry="2027-06-29", days=190, state="ok", refs=1, ref_names=["lb-global"]),
    dict(name="legacy-payments", primary="pay.lumen.example", sans=["pay.lumen.example"],
         accounts=["生产账号"], issuer="GlobalSign OV", issuer_short="GlobalSign OV",
         alg="RSA 4096", expiry="2026-12-08", days=-13, state="expired", refs=0, ref_names=[]),
    dict(name="cdn-edge-wildcard", primary="*.edge.lumen.example", sans=["*.edge.lumen.example", "edge.lumen.example"],
         accounts=["生产账号", "海外业务"], issuer="Google Trust WE1", issuer_short="Google Trust WE1",
         alg="ECDSA P-256", expiry="2027-02-18", days=59, state="ok", refs=0, ref_names=[]),
    dict(name="internal-gateway", primary="gateway.ops.lumen.internal", sans=["gateway.ops.lumen.internal"],
         accounts=["测试账号"], issuer="Sectigo DV R36", issuer_short="Sectigo DV R36",
         alg="RSA 2048", expiry="2027-04-03", days=103, state="ok", refs=0, ref_names=[]),
]


def acct_dots(accounts: list[str]) -> str:
    return '<span class="acctdots">' + "".join(
        f'<i style="background:{ACCOUNTS[a]}"></i>' for a in accounts
    ) + "</span>"


def acct_label(accounts: list[str]) -> str:
    if len(accounts) == 3:
        return "全部账号"
    if len(accounts) == 2:
        return "、".join(a.replace("账号", "").replace("海外业务", "海外") for a in accounts)
    return accounts[0]


# ---------------------------------------------------------------------------
# Shared chrome
# ---------------------------------------------------------------------------
def topbar(active: str = "credentials") -> str:
    primary = [
        ("overview", "概览", ""),
        ("instances", "云主机", "24"),
        ("boot", "开机模板", ""),
        ("nodebalancers", "负载均衡", "4"),
        ("volumes", "块存储", "6"),
        ("lke", "Kubernetes", "3"),
        ("images", "镜像", "6"),
        ("credentials", "凭据", "14"),
    ]
    links = []
    for key, label, count in primary:
        on = " on" if key == active else ""
        n = f'<span class="n">{count}</span>' if count else ""
        links.append(f'<span class="tb-link{on}">{label}{n}</span>')
    links.append('<span class="tb-sep"></span>')
    for label in ("网络", "运维", "支持", "费用"):
        links.append(f'<span class="tb-link">{label}{ico("chev", "cv")}</span>')
    return (
        '<header class="tb">'
        f'<div class="brand"><span class="logo">{LOGO}</span><span class="word">Linode</span><span class="badge">CONSOLE</span></div>'
        f'<nav class="tbnav">{"".join(links)}</nav>'
        '<span class="sp"></span>'
        '<div class="tb-actions">'
        f'<span class="tb-search">{ico("search")}搜索资源<kbd>Ctrl K</kbd></span>'
        f'<span class="tb-cta">{ico("bolt")}快速开机</span>'
        '<span class="avatar">A</span>'
        '</div></header>'
    )


def head(title: str, subtitle: str, eyebrow: str, actions: str, extra_cls: str = "", back: bool = False) -> str:
    back_html = f'<span class="backbtn">{ico("arrow-left")}</span>' if back else ""
    return (
        f'<div class="pagehead vhead {extra_cls}">{back_html}'
        f'<div class="htitle"><div class="eyebrow"><i></i>{eyebrow}</div><h1>{title}</h1><p>{subtitle}</p></div>'
        f'<div class="headacts">{actions}</div></div>'
    )


def kpi_row() -> str:
    return (
        '<div class="kpis">'
        '<div class="kpi"><div class="t"><span class="ic">' + ico("key") + '</span>SSH 公钥</div>'
        '<div class="v">8<small>把公钥</small><small style="margin-left:auto;color:#6f8d7c">可用 7 · 停用 1</small></div>'
        '<div class="bar"><i style="width:87.5%;background:#263d32"></i><i style="width:12.5%;background:#c9d6cf"></i></div>'
        '<div class="leg"><span><b style="background:#263d32"></b>7 把可用于新建</span><span><b style="background:#c9d6cf"></b>1 把已停用</span></div></div>'
        '<div class="kpi"><div class="t"><span class="ic orange">' + ico("cert") + '</span>HTTPS 证书</div>'
        '<div class="v">6<small>张证书</small><small style="margin-left:auto;color:#6f8d7c">有效 4 · 需关注 2</small></div>'
        '<div class="bar"><i style="width:66.7%;background:#263d32"></i><i style="width:16.7%;background:#ff7a48"></i><i style="width:16.6%;background:#df9a89"></i></div>'
        '<div class="leg"><span><b style="background:#263d32"></b>4 张有效</span><span><b style="background:#ff7a48"></b>1 张即将到期</span><span><b style="background:#df9a89"></b>1 张已过期</span></div></div>'
        '<div class="kpi"><div class="t"><span class="ic blue">' + ico("link") + '</span>资源引用</div>'
        '<div class="v">38<small>处引用</small><small style="margin-left:auto;color:#6f8d7c">覆盖 3 个账号</small></div>'
        '<div class="bar"><i style="width:63.2%;background:#263d32"></i><i style="width:23.7%;background:#6c95af"></i><i style="width:13.1%;background:#ff6434"></i></div>'
        '<div class="leg"><span><b style="background:#263d32"></b>云主机 24</span><span><b style="background:#6c95af"></b>开机模板 9</span><span><b style="background:#ff6434"></b>LB 引用 5</span></div></div>'
        '<div class="kpi"><div class="t"><span class="ic orange">' + ico("alert") + '</span>需要关注</div>'
        '<div class="v">2<small>条提醒</small><small style="margin-left:auto;color:#b55c32">查看 →</small></div>'
        '<div class="bar"><i style="width:50%;background:#ff7a48"></i><i style="width:50%;background:#df9a89"></i></div>'
        '<div class="leg"><span><b style="background:#ff7a48"></b>1 张 18 天后到期</span><span><b style="background:#df9a89"></b>1 张已过期 13 天</span></div></div>'
        '</div>'
    )


def toolbar(active: str) -> str:
    ssh_on = " on" if active == "ssh" else ""
    tls_on = " on" if active == "tls" else ""
    ph = "搜索名称、备注或 SHA-256 指纹" if active == "ssh" else "搜索名称、主域名或签发机构"
    status_count = "2" if active == "ssh" else "3"
    return (
        '<div class="vtoolbar">'
        f'<div class="seg"><span class="{ssh_on.strip()}"><i class="tabdot"></i>SSH 密钥 <b>8</b></span>'
        f'<span class="{tls_on.strip()}"><i class="tabdot"></i>HTTPS 证书 <b>6</b></span></div>'
        '<span class="sp"></span>'
        f'<span class="vsearch">{ico("search")}{ph}</span>'
        f'<span class="vfilter">全部账号 <span class="n">3</span>{ico("chev")}</span>'
        f'<span class="vfilter">全部状态 <span class="n">{status_count}</span>{ico("chev")}</span>'
        '</div>'
    )


def footnote(left: str, right: str) -> str:
    return f'<div class="footnote vfoot"><span>{left}</span><span class="mono">{right}</span></div>'


# ---------------------------------------------------------------------------
# Page 01 / base for modals — SSH public key library
# ---------------------------------------------------------------------------
def ssh_rows() -> str:
    out = []
    for k in SSH_ROWS:
        off = k["state"] == "off"
        fp_full = fp("ssh:" + k["name"])
        fp_short = f'SHA256:{fp_full[:8]}…{fp_full[-4:]}'
        if k["hosts"] and not off:
            usage = f'<b>{k["hosts"]} 台主机</b><small>{k["templates"]} 个模板</small>'
        elif k["templates"] and not off:
            usage = f'<b class="zero">0 台主机</b><small>{k["templates"]} 个模板</small>'
        elif off:
            usage = '<b class="zero">—</b><small>停用后不计引用</small>'
        else:
            usage = '<b class="zero">未使用</b><small>仅保存在凭据库</small>'
        recent_cls = " muted" if k["recent"] == "从未使用" else ""
        if off:
            actions = '<span class="minilink ghost">启用</span>'
            state_pill = '<span class="pill off"><i></i>已停用</span>'
        else:
            actions = f'<span class="ic-btn">{ico("copy")}</span><span class="ic-btn">{dots_svg()}</span>'
            state_pill = '<span class="pill ok"><i></i>可用</span>'
        out.append(
            '<div class="trow ssh-grid">'
            '<span class="cb"></span>'
            f'<div class="keycell"><span class="keymark ssh">{ico("key")}</span>'
            f'<div class="keycopy"><b>{k["name"]}</b><small>{k["desc"]}</small></div></div>'
            f'<div class="fp"><span>{fp_short}</span><span class="copyico">{ico("copy")}</span></div>'
            f'<span class="alg">{k["alg"]}</span>'
            f'<div class="acctline">{acct_dots(k["accounts"])}{acct_label(k["accounts"])}</div>'
            f'<div class="usage">{usage}</div>'
            f'<div class="recent"><b class="{recent_cls.strip()}">{k["recent"]}</b><small>{k["uploaded"]}</small></div>'
            f'<div>{state_pill}</div>'
            f'<div class="rowacts">{actions}</div>'
            '</div>'
        )
    return "".join(out)


def ssh_page_body() -> str:
    actions = (
        f'<span class="secure-pill">{ico("lock")}私钥加密存储 · 不可导出</span>'
        f'<span class="btn primary big">{ico("plus")}上传 SSH 密钥</span>'
    )
    table = (
        '<div class="tablepanel">'
        '<div class="thead ssh-grid"><span></span>'
        '<span>名称 <span class="th-en">NAME</span></span>'
        '<span>SHA-256 指纹 <span class="th-en">FINGERPRINT</span></span>'
        '<span>算法</span><span>适用账号</span><span>使用情况</span><span>最近使用</span><span>状态</span>'
        '<span style="text-align:right">操作</span></div>'
        + ssh_rows() +
        '<div class="tfoot"><span>共 8 把公钥 · 7 把可用于新建 · 1 把已停用<span class="dot"></span>勾选后可批量停用或删除</span>'
        '<span class="mono">FINGERPRINT · SHA-256 / CHECKED 14:20</span></div></div>'
    )
    info = (
        '<div class="info-strip">'
        f'<div class="info-card"><span class="ic">{ico("shield-check")}</span><div><b>删除有守卫，停用不伤存量</b>'
        '<p>仍被主机或模板引用的密钥不能直接删除；停用只影响之后的新建，不会回收已注入的公钥。</p></div></div>'
        f'<div class="info-card"><span class="ic">{ico("layers")}</span><div><b>选择即注入，不需要二次上传</b>'
        '<p>创建主机时选择 1–N 把公钥写入 authorized_keys；刚上传的密钥会即时出现在可选列表。</p></div></div>'
        '</div>'
    )
    return (
        topbar("credentials")
        + '<main class="wrap">'
        + head(
            "凭据中心",
            "集中管理 SSH 公钥与 HTTPS 证书。创建云主机或负载均衡时直接引用，不再重复上传。",
            'SECURITY<span class="sl">/</span><span class="cn">凭据</span><span class="sl">/</span><span>CREDENTIAL CENTER</span>',
            actions,
        )
        + kpi_row()
        + toolbar("ssh")
        + table
        + info
        + footnote(
            "演示数据：密钥名称、指纹与使用量为示意。本轮仅新增静态设计稿，未改动生产界面与创建接口。",
            "LUMEN · CREDENTIAL CENTER / SSH KEYS",
        )
        + '</main>'
    )


# ---------------------------------------------------------------------------
# Page 02 / base for modals and detail — HTTPS certificate library
# ---------------------------------------------------------------------------
def cert_rows() -> str:
    out = []
    for c in CERT_ROWS:
        if c["state"] == "ok":
            pill = '<span class="pill ok"><i></i>有效</span>'
            validity = f'<b class="valid-text">剩余 {c["days"]} 天</b><small>{c["expiry"]} 到期</small>'
        elif c["state"] == "soon":
            pill = '<span class="pill warn"><i></i>即将到期</span>'
            validity = f'<b class="soon-text">剩余 {c["days"]} 天</b><small>{c["expiry"]} 到期</small>'
        else:
            pill = '<span class="pill err"><i></i>已过期</span>'
            validity = f'<b class="err-text">已过期 {abs(c["days"])} 天</b><small>{c["expiry"]} 到期</small>'
        if c["refs"]:
            if c["refs"] > 1:
                usage = f'<b>{c["refs"]} 个 LB</b><small>{c["ref_names"][0]} +1</small>'
            else:
                usage = f'<b>1 个 LB</b><small>{c["ref_names"][0]}</small>'
        else:
            usage = '<b class="zero">未引用</b><small>可在创建时选择</small>' if c["state"] == "ok" else '<b class="zero">未引用</b><small>不参与新建</small>'
        out.append(
            '<div class="trow cert-grid">'
            '<span class="cb"></span>'
            f'<div class="keycell"><span class="keymark tls">{ico("cert")}</span>'
            f'<div class="keycopy"><b class="mono">{c["name"]}</b><small class="mono">{c["primary"]}</small></div></div>'
            f'<div class="acctline">{acct_dots(c["accounts"])}{acct_label(c["accounts"])}</div>'
            f'<div class="usage"><b style="font-weight:500">{c["issuer_short"]}</b><small>{c["alg"]}</small></div>'
            f'<div class="recent">{validity}</div>'
            f'<div class="usage">{usage}</div>'
            f'<div>{pill}</div>'
            f'<div class="rowacts"><span class="minilink ghost">详情 {ico("arrow")}</span></div>'
            '</div>'
        )
    return "".join(out)


def cert_page_body() -> str:
    actions = (
        f'<span class="secure-pill">{ico("lock")}私钥 AES-256-GCM 加密 · 不可导出</span>'
        f'<span class="btn primary big">{ico("plus")}上传 HTTPS 证书</span>'
    )
    table = (
        '<div class="tablepanel">'
        '<div class="noticebar"><span class="bell">' + ico("bell") + '</span>'
        '<span><b>1 张证书将在 30 天内到期</b> · api-lumen-dev 将在 18 天后到期（2027-01-08），当前由 lb-staging 引用。</span>'
        f'<span class="link">查看并替换 {ico("arrow")}</span></div>'
        '<div class="thead cert-grid"><span></span>'
        '<span>证书 / 主域名 <span class="th-en">CERTIFICATE</span></span><span>适用账号</span>'
        '<span>签发机构 / 算法 <span class="th-en">ISSUER</span></span>'
        '<span>有效期 <span class="th-en">VALIDITY</span></span><span>引用</span><span>状态</span>'
        '<span style="text-align:right">操作</span></div>'
        + cert_rows() +
        '<div class="tfoot"><span>共 6 张证书 · 4 张有效 · 1 张即将到期 · 1 张已过期<span class="dot"></span>过期与停用证书不会出现在创建页</span>'
        '<span class="mono">VALIDITY CHECK · TODAY 14:20 / NEXT 20:20</span></div></div>'
    )
    info = (
        '<div class="info-strip">'
        f'<div class="info-card"><span class="ic">{ico("clock")}</span><div><b>有效期自动检查，续期不靠记忆</b>'
        '<p>每 6 小时检查一次；到期前 30 天在列表和创建页提醒，过期后自动退出可选列表，但不会自动删除。</p></div></div>'
        f'<div class="info-card"><span class="ic">{ico("lock")}</span><div><b>私钥只进不出</b>'
        '<p>上传后用 AES-256-GCM 加密保存，仅在部署到负载均衡时由服务端解密；界面不回显，也不提供下载或导出。</p></div></div>'
        '</div>'
    )
    return (
        topbar("credentials")
        + '<main class="wrap">'
        + head(
            "凭据中心",
            "集中管理 SSH 公钥与 HTTPS 证书。创建云主机或负载均衡时直接引用，不再重复上传。",
            'SECURITY<span class="sl">/</span><span class="cn">凭据</span><span class="sl">/</span><span>CREDENTIAL CENTER</span>',
            actions,
        )
        + kpi_row()
        + toolbar("tls")
        + table
        + info
        + footnote(
            "演示数据：证书名称、域名、有效期与引用关系为示意。本轮仅新增静态设计稿，未改动生产界面与创建接口。",
            "LUMEN · CREDENTIAL CENTER / TLS CERTIFICATES",
        )
        + '</main>'
    )


def doc(title: str, body: str) -> str:
    return (
        '<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n<meta charset="UTF-8">\n'
        '<meta name="viewport" content="width=1600, initial-scale=1">\n'
        f'<title>{title}</title>\n<link rel="stylesheet" href="vault.css">\n</head>\n<body>\n{body}\n</body>\n</html>\n'
    )


# ---------------------------------------------------------------------------
# Page 03 — upload SSH public key (modal over the library)
# ---------------------------------------------------------------------------
def ssh_modal() -> str:
    full_fp = fp("ssh:platform-ops")
    fp1, fp2, fp3 = full_fp[:18], full_fp[18:36], full_fp[36:]
    return (
        '<div class="scrim"></div>'
        '<section class="modal ssh-modal" aria-label="上传 SSH 公钥">'
        '<div class="mhead">'
        f'<span class="micon ssh">{ico("key")}</span>'
        '<div><div class="mk"><i></i>SSH PUBLIC KEY<span style="opacity:.45"> / </span>NEW CREDENTIAL</div>'
        '<h2>上传 SSH 公钥</h2><p>选择本机生成的 .pub 文件，或直接粘贴一行 OpenSSH 公钥。</p></div>'
        f'<span class="modal-x">{ico("x")}</span></div>'
        '<div class="sshbody">'
        '<div class="ssh-left">'
        '<div class="source-tabs"><span class="on">上传 .pub 文件</span><span>粘贴公钥</span>'
        '<span class="note">仅接受公钥，不读取私钥文件</span></div>'
        '<div class="dropfile">'
        f'<span class="ficon">{ico("file")}</span>'
        '<div class="fmeta"><b>id_ed25519_platform.pub</b><small>2.4 KB · OpenSSH 公钥 · 内容已读取</small></div>'
        f'<span class="okline">{ico("check")}格式有效</span><span class="change">更换文件</span></div>'
        '<div class="frow">'
        '<div class="field"><label>显示名称 <em>必填</em></label>'
        '<div class="inp">platform-ops<span class="count">12 / 48</span></div>'
        '<div class="helper">仅在平台内显示，不会写入服务器。</div></div>'
        '<div class="field"><label>适用账号 <em>必填</em></label>'
        f'<div class="inp chipsbox">{acct_dots(["生产账号", "测试账号", "海外业务"])}'
        '<span class="acct">全部账号</span><span style="color:#8ca094;font:400 7.8px var(--cn)">3 个</span>'
        f'{ico("chev", "cv")}</div>'
        '<div class="helper">只在这些账号创建主机时可选。</div></div></div>'
        '<div class="field"><label>用途备注 <span>可选 · 最多 120 字</span></label>'
        '<div class="inp">核心平台运维，创建主机时优先选择<span class="count">17 / 120</span></div></div>'
        f'<div class="keyline"><span class="kp-label">PUBLIC KEY</span><span class="kp-val">ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI...ops@lumen</span><span class="kp-copy">复制</span></div>'
        f'<div class="secure-note">{ico("shield-check")}<div><b>只保存公钥，不接受私钥。</b>'
        '<span>请勿上传 id_ed25519 等私钥文件。平台不会索取、保存或回显私钥，上传后仍可复制完整公钥。</span></div></div>'
        '</div>'
        '<aside class="inspector">'
        '<div class="ih"><span class="live"><i></i>公钥解析成功</span><span class="mono">OPENSSH · v1</span></div>'
        '<h3>已识别的公钥</h3>'
        '<div class="algo-big">ED25519<span>256 bit · 可注入</span></div>'
        f'<div class="fpbox"><small>SHA256 FINGERPRINT</small><code>{fp1}<br>{fp2}<br>{fp3}</code></div>'
        '<div class="ilist">'
        '<div><span>注释</span><b class="mono">ops@lumen</b></div>'
        '<div><span>公钥格式</span><b>OpenSSH Public Key</b></div>'
        '<div><span>可用账号</span><b>全部 3 个账号</b></div></div>'
        '<div class="ichecks">'
        f'<span><i>✓</i>公钥格式正确，可被 OpenSSH 读取</span>'
        f'<span><i>✓</i>加密算法受支持，长度充足</span>'
        f'<span><i>✓</i>未发现重复指纹，可直接启用</span></div>'
        '<p class="ifoot"><i></i>保存后即可在创建主机时选择</p>'
        '</aside></div>'
        '<div class="mfoot"><span class="tip">' + ico("lock") + '上传后可随时停用；不会影响已经运行的主机。</span>'
        '<div class="acts"><span class="mbtn cancel">取消</span>'
        f'<span class="mbtn primary">上传并启用 {ico("arrow")}</span></div></div>'
        '</section>'
    )


# ---------------------------------------------------------------------------
# Page 04 — upload HTTPS certificate (modal over the library)
# ---------------------------------------------------------------------------
def tls_modal() -> str:
    full_fp = fp("tls:checkout-prod-2027")
    fp1, fp2 = full_fp[:24], full_fp[24:]
    return (
        '<div class="scrim"></div>'
        '<section class="modal tls-modal" aria-label="上传 HTTPS 证书">'
        '<div class="mhead">'
        f'<span class="micon tls">{ico("cert")}</span>'
        '<div><div class="mk"><i></i>HTTPS CERTIFICATE<span style="opacity:.45"> / </span>NEW CREDENTIAL</div>'
        '<h2>上传 HTTPS 证书</h2><p>上传完整证书链与私钥。平台验证配对关系、签名和有效期后才会入库。</p></div>'
        f'<span class="modal-x">{ico("x")}</span></div>'
        '<div class="stepper">'
        f'<span class="st done"><i>{ico("check", sw="2.5")}</i>上传文件</span><span class="stline"></span>'
        '<span class="st on"><i>02</i>验证与信息</span><span class="stline"></span>'
        '<span class="st"><i>03</i>保存并启用</span></div>'
        '<div class="tlsbody">'
        '<div class="tls-left">'
        '<div class="source-tabs"><span class="on">上传文件</span><span>粘贴 PEM</span>'
        '<span class="note">支持 PEM / CRT / KEY · 单文件 ≤ 256 KB</span></div>'
        '<div class="tfile">'
        f'<span class="ficon">{ico("cert")}</span>'
        '<div class="fmeta"><b>完整证书链 <span class="fn">checkout.lumen.example.fullchain.pem</span></b>'
        '<small>2 张证书 · 4.1 KB · 服务器证书 + 中间证书</small></div>'
        f'<div class="fend"><span class="okline">{ico("check")}已读取</span><span class="change">更换</span></div></div>'
        '<div class="tfile keyfile">'
        f'<span class="ficon">{ico("key")}</span>'
        '<div class="fmeta"><b>私钥文件 <span class="fn">checkout.lumen.example.key</span></b>'
        '<small>ECDSA P-256 · 1.7 KB · 内容已遮罩，不在界面回显</small></div>'
        '<div class="fend"><span class="locked">仅加密保存</span><span class="change">更换</span></div></div>'
        '<div class="field pass"><label>私钥密码 <span>可选 · 仅用于本次验证，不会保存</span></label>'
        f'<div class="inp">{ico("lock", "lockicon")}如私钥已加密，请在此输入密码{ico("eye-off", "cv")}</div></div>'
        '<div class="verify">'
        f'<span class="vcheck">{ico("check", sw="2.4")}</span>'
        '<div><b>验证通过，证书与私钥配对</b><small>签名有效、证书链完整，且证书当前在有效期内。</small></div>'
        '<span class="vbadge">X.509 · CHAIN 2</span></div>'
        '<div class="domainline"><span class="dl">匹配域名</span>'
        '<span class="dtag">checkout.lumen.example</span><span class="dtag">pay.lumen.example</span>'
        '<span style="margin-left:auto;color:#8ca094;font:400 7.5px var(--cn)">SAN · 2 个名称</span></div>'
        '<div class="frow">'
        '<div class="field"><label>显示名称 <em>必填</em></label>'
        '<div class="inp">checkout-prod-2027<span class="count">17 / 48</span></div></div>'
        '<div class="field"><label>适用账号 <em>必填</em></label>'
        f'<div class="inp chipsbox">{acct_dots(["生产账号", "海外业务"])}<span class="acct">生产、海外</span>'
        f'<span style="color:#8ca094;font:400 7.8px var(--cn)">2 个</span>{ico("chev", "cv")}</div></div></div>'
        f'<div class="tls-form-note">{ico("info")}仅保存证书与加密后的私钥；不会自动续期，也不会改动已有负载均衡的配置。</div>'
        '</div>'
        '<aside class="profile">'
        '<div class="ph"><span class="mono">CERTIFICATE PROFILE</span><span class="good"><i></i>验证通过</span></div>'
        '<h3>checkout.lumen.example</h3>'
        '<div class="pissuer">Let\'s Encrypt E6 · ECDSA P-256 · DV</div>'
        '<div class="pdivider"></div>'
        '<div class="pgrid">'
        '<div><small>VALID UNTIL</small><b class="mono">2027-02-16</b></div>'
        '<div><small>DAYS LEFT</small><b class="good">57 天</b></div>'
        '<div><small>CERT CHAIN</small><b>2 张 · 完整</b></div>'
        '<div><small>KEY MATCH</small><b class="good">配对成功</b></div>'
        '<div><small>SERIAL NO.</small><b class="mono">4A:2F:91:0C:…:E7</b></div>'
        '<div><small>KEY USAGE</small><b>数字签名 · 密钥交换</b></div></div>'
        f'<div class="pfp"><small>SHA256 FINGERPRINT</small><code>SHA256: {fp1}<br>{fp2}</code></div>'
        '<div class="pchecks"><span><i>✓</i>覆盖 2 个域名</span><span><i>✓</i>根证书受信任</span>'
        '<span><i>✓</i>链长度 2</span><span><i>✓</i>未使用弱签名</span></div>'
        '<p class="pfoot"><i></i>保存后即可在创建负载均衡的 HTTPS 监听中选择</p>'
        '</aside></div>'
        '<div class="mfoot"><span class="tip">' + ico("lock") + '私钥将以 AES-256-GCM 加密保存；保存后不再回显，不支持下载或导出。</span>'
        '<div class="acts"><span class="mbtn cancel">取消</span>'
        f'<span class="mbtn primary">保存并启用 {ico("arrow")}</span></div></div>'
        '</section>'
    )


# ---------------------------------------------------------------------------
# Page 05 — certificate detail + lifecycle drawer
# ---------------------------------------------------------------------------
def cert_drawer() -> str:
    full_fp = fp("tls:lumen-prod-wildcard")
    fp1, fp2 = full_fp[:24], full_fp[24:]
    return (
        '<div class="drawer-scrim"></div>'
        '<aside class="cdrawer" aria-label="HTTPS 证书详情">'
        '<div class="cd-head">'
        '<div class="deyebrow"><i></i>HTTPS CERTIFICATE<span class="sl">/</span><span class="cn">证书详情</span><span class="sl">/</span>DETAIL</div>'
        '<div class="cdtitle"><span class="keymark tls">' + ico("cert") + '</span>'
        '<div class="copy"><h2>lumen-prod-wildcard</h2><p>*.lumen.example · Let\'s Encrypt E6</p></div>'
        '<span class="pill ok"><i></i>有效</span>'
        f'<span class="cd-close">{ico("x")}</span></div></div>'
        '<div class="cd-body">'
        '<section class="valid-card">'
        '<div class="vctop"><span class="cap">证书有效期<span>VALIDITY WINDOW</span></span>'
        f'<span class="auto">{ico("clock")}自动检查于今天 14:20</span></div>'
        '<div class="vcmain"><div class="days"><b>41</b><span>天后到期</span></div>'
        '<div class="datebox"><small>到期时间 · 2027-01-31 09:12 UTC</small><strong>2026-11-02 → 2027-01-31</strong></div></div>'
        '<div class="vcbar"><i></i></div>'
        '<div class="vclabels"><span>2026-11-02 签发</span><span class="mid">已过 49 天 · 共 90 天</span><span>剩余 41 天</span></div>'
        '</section>'
        '<div class="cd-grid">'
        '<section class="dsec domains"><div class="sk">覆盖域名<span class="en">SUBJECT / SAN</span></div>'
        f'<div class="primary">{ico("globe")}*.lumen.example</div>'
        '<div class="santags"><span class="santag">*.lumen.example</span><span class="santag">lumen.example</span></div>'
        f'<div class="domnote">{ico("info")}通配符仅覆盖一级子域；此证书同时覆盖根域。</div></section>'
        '<section class="dsec"><div class="sk">证书信息<span class="en">X.509</span></div>'
        '<div class="metagrid">'
        '<div><small>ISSUER</small><b>Let\'s Encrypt E6</b></div>'
        '<div><small>ALGORITHM</small><b>ECDSA P-256</b></div>'
        '<div><small>SERIAL</small><b class="mono">5C:91:0A:77:…:F2</b></div>'
        '<div><small>KEY USAGE</small><b>数字签名</b></div></div></section></div>'
        '<div class="vault"><span class="vic">' + ico("lock") + '</span>'
        '<div><b>私钥受保护 · 仅在部署时由服务端解密</b>'
        '<small>AES-256-GCM 加密保存；界面永不回显，不提供下载、复制或导出。</small></div>'
        f'<span class="vtag">{ico("eye-off")}不可导出</span></div>'
        '<section class="refs"><div class="rhead"><b>被引用<span>USED BY · 2</span></b>'
        f'<span class="link">查看引用关系 {ico("arrow")}</span></div><div class="reflist">'
        '<div class="refrow"><span class="ric">' + ico("lb") + '</span>'
        '<div class="rcopy"><b>lb-web-prod</b><small>东京 ap-northeast · HTTPS 443 · 主证书</small></div>'
        '<span class="rtag pill ok"><i></i>运行中</span></div>'
        '<div class="refrow"><span class="ric">' + ico("lb") + '</span>'
        '<div class="rcopy"><b>lb-api-internal</b><small>东京 ap-northeast · HTTPS 443 · SNI 附加证书</small></div>'
        '<span class="rtag pill info"><i></i>运行中</span></div>'
        '</div></section>'
        '<section class="history"><div class="hhead"><b>最近活动<span>ACTIVITY</span></b><span class="link">完整记录 →</span></div>'
        '<div class="hlist">'
        '<div class="hevent latest"><span class="hdot"></span><div><b>自动检查通过</b><small>今天 14:20</small></div><span class="harrow">→</span></div>'
        '<div class="hevent"><span class="hdot"></span><div><b>启用并被 2 个 LB 引用</b><small>11-02 09:16</small></div><span class="harrow">→</span></div>'
        '<div class="hevent"><span class="hdot"></span><div><b>上传 v3</b><small>11-02 09:12</small></div></div>'
        '</div></section>'
        '<section class="switchbox"><div class="shead"><b>替换证书时会发生什么<span>REPLACEMENT</span></b>'
        '<span class="link">查看轮换规范 →</span></div>'
        '<div class="switchsteps">'
        '<div class="swstep"><i>01</i><div><b>验证新文件</b><small>证书链、私钥配对、有效期与域名</small></div></div>'
        '<span class="swarrow">→</span>'
        '<div class="swstep"><i>02</i><div><b>生成新版本 v4</b><small>默认不覆盖旧版本，保留 7 天可回滚</small></div></div>'
        '<span class="swarrow">→</span>'
        '<div class="swstep"><i>03</i><div><b>由你确认切换</b><small>已引用的 LB 不会自动更新监听配置</small></div></div>'
        '</div></section>'
        '<section class="policybox"><div class="phead"><b>到期与提醒策略<span>EXPIRY POLICY</span></b>'
        '<span class="pstate">当前：距提醒窗口还有 11 天</span></div>'
        '<div class="policyrows">'
        '<div class="prow"><span class="pdot"></span><b>提前 30 天</b><small>标记为“即将到期”，在凭据列表与创建页提醒</small><span class="psmallstate">第 30 天触发</span></div>'
        '<div class="prow"><span class="pdot"></span><b>到期之后</b><small>退出可选列表，已引用的负载均衡会被标记为证书风险</small></div>'
        '<div class="prow"><span class="pdot"></span><b>任何阶段</b><small>不自动续期、不自动切换监听，也不会自动删除凭据</small></div>'
        '</div></section>'
        '</div>'
        '<div class="cd-foot"><span class="cannot">' + ico("lock") + '使用中，不能删除</span>'
        '<div class="acts"><span class="mbtn ghost">停用</span>'
        f'<span class="mbtn primary">{ico("refresh")}替换证书</span></div></div>'
        '</aside>'
    )


def cert_detail_body() -> str:
    return cert_page_body() + cert_drawer()


# ---------------------------------------------------------------------------
# Page 07 — create load balancer: HTTPS listener picks a library certificate
# (forward-looking screen: LB creation is not developed yet)
# ---------------------------------------------------------------------------
def lb_page_body() -> str:
    head_actions = (
        '<span class="ver gray"><i></i>设计预览 · LB 创建尚未开发</span>'
        '<span class="ver"><i></i>STEP 03 / 04 · HTTPS 终止</span>'
    )
    basic = (
        '<section class="lbsec">'
        '<div class="lbsec-head"><span class="stepno">01</span><h2>基础信息</h2>'
        '<span class="desc">名称、账号与区域；创建后仍可调整</span></div>'
        '<div class="basicros">'
        '<div class="field"><label>负载均衡名称</label>'
        '<div class="inp">lb-checkout-prod</div></div>'
        '<div class="field"><label>账号</label>'
        f'<div class="inp"><span class="acct"><span class="acctdots"><i style="background:#263d32"></i></span>生产账号</span>{ico("chev", "cv")}</div></div>'
        '<div class="field"><label>区域</label>'
        f'<div class="inp">东京 <span class="sub">ap-northeast</span>{ico("chev", "cv")}</div></div>'
        '<div class="field"><label>类型</label>'
        f'<div class="inp">普通 <span class="sub">NodeBalancer</span>{ico("chev", "cv")}</div></div>'
        '</div></section>'
    )
    rules = (
        '<section class="lbsec">'
        '<div class="lbsec-head"><span class="stepno">02</span><h2>转发规则</h2>'
        '<span class="desc">请求从监听端口进入，再分发到同账号、同地域的后端节点</span>'
        f'<span class="rightlink">{ico("plus")}添加监听规则</span></div>'
        '<div class="rules">'
        '<div class="rule"><span class="listener"><span class="lpill https">HTTPS</span><b>443</b></span>'
        f'<span class="rarrow">{ico("arrow")}</span>'
        '<div class="backend"><span class="node"><i></i>web-prod-01:8443</span><span class="node"><i></i>web-prod-02:8443</span></div>'
        '<div class="rulepolicy"><b>轮询 · 2 个后端节点</b><small>健康检查 GET /healthz · 5s</small></div>'
        f'<span class="rename">{dots_svg()}</span></div>'
        '<div class="rule"><span class="listener"><span class="lpill http">HTTP</span><b>80</b></span>'
        f'<span class="rarrow">{ico("arrow")}</span>'
        '<div class="backend"><span class="redirect"><span class="tag">301</span>永久重定向到 HTTPS :443</span></div>'
        '<div class="rulepolicy"><b>自动跳转</b><small>仅匹配 checkout.lumen.example</small></div>'
        '<span class="rename"></span></div>'
        '</div></section>'
    )
    cert_cards = (
        '<div class="lbcertgrid">'
        '<div class="lbcert on"><div class="lctop"><span class="cmark">' + ico("cert") + '</span>'
        '<div class="lcname"><b>lumen-prod-wildcard</b><small>Let\'s Encrypt E6 · ECDSA P-256</small></div>'
        '<span class="seldot">' + ico("check", sw="2.8") + '</span></div>'
        '<div class="lcdom"><small>PRIMARY DOMAIN / 主域名</small><b>*.lumen.example</b></div>'
        '<div class="lcrows"><div class="lcrow"><span>适用账号</span><b>全部 3 个账号</b></div>'
        '<div class="lcrow"><span>当前引用</span><b>2 个 LB 引用</b></div></div>'
        '<div class="lcbottom"><span class="pill ok"><i></i>有效 · 剩余 41 天</span><span class="ctag">已选</span></div></div>'
        '<div class="lbcert"><div class="lctop"><span class="cmark">' + ico("cert") + '</span>'
        '<div class="lcname"><b>cdn-edge-wildcard</b><small>Google Trust WE1 · ECDSA P-256</small></div></div>'
        '<div class="lcdom"><small>PRIMARY DOMAIN / 主域名</small><b>*.edge.lumen.example</b></div>'
        '<div class="lcrows"><div class="lcrow"><span>适用账号</span><b>生产、海外</b></div>'
        '<div class="lcrow"><span>当前引用</span><b>未被 LB 引用</b></div></div>'
        '<div class="lcbottom"><span class="pill ok"><i></i>有效 · 剩余 59 天</span><span class="ctag">可选</span></div></div>'
        '<div class="lbcert upload"><span class="upico">' + ico("upload") + '</span>'
        '<b>上传新证书</b><small>自动解析域名、签发机构与有效期</small>'
        '<span class="uplink">打开凭据上传 →</span></div>'
        '</div>'
    )
    certsec = (
        '<section class="lbsec certsec">'
        '<div class="lbsec-head"><span class="stepno">03</span><h2>HTTPS 终止</h2>'
        '<span class="desc">从凭据中心选择已通过验证的证书，不在此处粘贴私钥</span>'
        f'<span class="rightlink">管理证书 {ico("arrow")}</span></div>'
        '<div class="sourcebar"><span class="srctab on">使用平台证书 <i>6</i></span><span class="srctab">本次直接上传</span>'
        '<span class="hint">仅显示适用于“生产账号”且未过期的证书</span></div>'
        + cert_cards +
        '<div class="certsummary"><span class="csic">' + ico("shield-check") + '</span>'
        '<div class="cscopy"><b>已选：lumen-prod-wildcard</b>'
        '<small>*.lumen.example + lumen.example · 2 个名称 · 私钥与证书配对已验证</small></div>'
        f'<span class="cslink">查看详情 {ico("arrow")}</span></div>'
        '<div class="tlssetrow">'
        f'<div class="tlsset"><span class="tic">{ico("lock")}</span><div class="tcopy"><b>TLS 版本</b><small>最低版本，防止降级到旧协议</small></div>'
        f'<span class="tval">TLS 1.2+ {ico("chev")}</span></div>'
        f'<div class="tlsset"><span class="tic">{ico("layers")}</span><div class="tcopy"><b>SNI 附加证书</b><small>按客户端主机名选择更多证书</small></div>'
        f'<span class="tval">＋ 添加（可选）</span></div></div>'
        '<div class="certnote"><span class="cnic">' + ico("shield-check") + '</span>'
        '<div><b>仅用于本次创建的 lb-checkout-prod</b><small>不会把证书推送到其他负载均衡；后续替换凭据后，也不会自动切换已运行的监听。</small></div>'
        '<span class="cnlink">轮换流程 →</span></div>'
        f'<div class="certfoot">{ico("info")}以下情况会自动阻止创建：证书已过期、私钥无法解密，或证书不适用于当前账号。</div>'
        '</section>'
    )
    checkout = (
        '<aside class="lbcheckout">'
        '<div class="lbc-head"><b>本次创建</b><span class="ready"><i></i>READY TO CREATE</span></div>'
        '<div class="lbc-ident"><span class="lbmark">' + ico("lb") + '</span>'
        '<div class="copy"><h2>lb-checkout-prod</h2><p>普通 NodeBalancer · 东京 ap-northeast</p></div>'
        '<span class="tag orange">HTTPS 终止</span></div>'
        '<div class="lbc-acct"><span class="acct prod"><i></i>生产账号</span><span>·</span><span>prod-admin@example.com</span>'
        '<span class="ok">✓ 节点与证书已校验</span></div>'
        '<div class="lbc-spec">'
        f'<div class="sp"><span class="si">{ico("server")}</span><div><small>后端节点</small><b>2 个节点 <span class="sub">健康</span></b></div></div>'
        f'<div class="sp"><span class="si">{ico("sliders")}</span><div><small>监听规则</small><b>2 条 <span class="sub">HTTPS · HTTP</span></b></div></div>'
        '</div>'
        '<div class="lbc-flowbox"><div class="ft">流量路径 <span>TRAFFIC FLOW</span></div>'
        f'<div class="lbcflow"><span class="lbpill">{ico("lock")} HTTPS 443</span><span class="fa">{ico("arrow")}</span>'
        '<span class="dest"><b>*.lumen.example</b> · TLS 终止</span><span class="smalltag">主证书</span></div>'
        f'<div class="lbcflow"><span class="lbpill">HTTPS 443</span><span class="fa">{ico("arrow")}</span>'
        '<span class="dest"><b>2 个后端节点</b> :8443 · 轮询</span></div>'
        f'<div class="lbcflow"><span class="lbpill http">HTTP 80</span><span class="fa">{ico("arrow")}</span>'
        '<span class="dest">301 永久重定向</span><span class="smalltag">→ HTTPS</span></div></div>'
        '<div class="lbc-certbox"><div class="cbhead"><span class="cbic">' + ico("cert") + '</span>'
        '<div><b>lumen-prod-wildcard</b><small>Let\'s Encrypt E6 · *.lumen.example</small></div>'
        '<span class="exp">剩余 41 天</span></div>'
        '<div class="cbchecks"><span><i>✓</i>证书有效</span><span><i>✓</i>私钥配对</span><span><i>✓</i>证书链完整</span>'
        '<span style="margin-left:auto;color:#719180">TLS 1.2+</span></div></div>'
        '<div class="lbc-checks">'
        '<div class="lbcheck"><b>✓ 名称可用</b><small>lb-checkout-prod 无冲突</small></div>'
        '<div class="lbcheck"><b>✓ 配额足够</b><small>当前账号还可创建 4 个</small></div>'
        '<div class="lbcheck"><b>✓ 证书覆盖</b><small>有效期满足 30 天阈值</small></div></div>'
        '<div class="lbc-auto"><div class="at">创建后自动完成<span>AUTOMATION</span></div><div class="alist">'
        '<div class="astep"><i>1</i><div><b>分配公网地址</b><small>自动完成</small></div></div><span class="aa">→</span>'
        '<div class="astep"><i>2</i><div><b>配置监听与后端</b><small>2 个节点</small></div></div><span class="aa">→</span>'
        '<div class="astep"><i>3</i><div><b>部署证书与规则</b><small>HTTPS 443</small></div></div><span class="aa">→</span>'
        '<div class="astep final"><i>✓</i><div><b>就绪</b><small>可接管流量</small></div></div>'
        '</div></div>'
        '<div class="lbc-privacy"><span class="lpic">' + ico("shield-check") + '</span>'
        '<div><b>证书只用于本次创建</b><small>私钥在服务端解密，不会出现在浏览器或操作日志中。</small></div></div>'
        '<div class="lbc-costarea"><div class="lbc-cost"><div><small>估算费用 · 普通 NodeBalancer</small><b>$10<span>/ 月</span></b></div>'
        '<div class="side">按小时计费，可随时释放<br>最终以 Linode 实际账单为准</div></div>'
        f'<div class="lbc-cta">{ico("bolt", "bolt")}创建负载均衡{ico("arrow", "arrow")}</div>'
        '<div class="lbc-foot">创建后自动分配公网地址；后端节点需与 LB 同账号同地域。</div></div>'
        '</aside>'
    )
    return (
        topbar("nodebalancers")
        + '<main class="wrap">'
        + head(
            "创建负载均衡",
            "配置监听规则与后端节点；HTTPS 证书直接引用平台凭据中心，不再临时上传。",
            'NETWORK<span class="sl">/</span><span class="cn">负载均衡</span><span class="sl">/</span><span>CREATE NODEBALANCER</span>',
            head_actions,
            extra_cls="lbhead",
            back=True,
        )
        + '<div class="lbgrid"><div class="lbflow">' + basic + rules + certsec + '</div>' + checkout + '</div>'
        + footnote(
            "未来视图：创建负载均衡尚未开始开发；本页为证书复用的前瞻设计，费用、节点与配额均为演示数据。",
            "LUMEN · CREATE NODEBALANCER / DESIGN PREVIEW",
        )
        + '</main>'
    )


# ---------------------------------------------------------------------------
# Page 06 — host quick create: the SSH key picker drawer
# ---------------------------------------------------------------------------
def keyrow(k: dict, on: bool = False, disabled: bool = False, default: bool = False) -> str:
    f = fp("ssh:" + k["name"])
    short = f"{f[:4]}…{f[-4:]}"
    if k["hosts"]:
        meta = f'<b>{k["hosts"]} 台主机</b><small>{k["templates"]} 个模板</small>'
    elif k["templates"]:
        meta = f'<b>0 台主机</b><small>{k["templates"]} 个模板</small>'
    elif k["state"] == "off":
        meta = '<b>已停用</b><small>09月02日</small>'
    else:
        meta = '<b>未使用</b><small>新上传</small>'
    cls = "krow" + (" on" if on else "") + (" disabled" if disabled else "")
    cb = '<span class="cb on">' + ico("check", sw="2.6") + "</span>" if on else '<span class="cb"></span>'
    df = '<span class="def">模板默认</span>' if default else ""
    return (
        f'<div class="{cls}">{cb}<div class="kcopy"><div class="kt"><b>{k["name"]}</b>{df}'
        f'<span class="algmini">{k["alg"]}</span></div>'
        f'<small>SHA256:{short} · {k["desc"]}</small></div><div class="kmeta">{meta}</div></div>'
    )


def build_host_page() -> str:
    source = (HERE.parent / "boot-templates" / "03-quick-create.html").read_text(encoding="utf-8")
    source = source.replace(
        '<link rel="stylesheet" href="boot.css">',
        '<link rel="stylesheet" href="boot.css">\n<link rel="stylesheet" href="vault.css">',
    )
    source = source.replace(
        "<title>LUMEN · 快速创建主机</title>",
        "<title>LUMEN · 快速创建主机 · 选择 SSH 密钥</title>",
    )
    source = source.replace(
        '<span class="tb-link">镜像<span class="n">6</span></span><span class="tb-sep">',
        '<span class="tb-link">镜像<span class="n">6</span></span><span class="tb-link">凭据<span class="n">14</span></span><span class="tb-sep">',
    )
    source = source.replace(
        '<div class="capline"><span class="k">访问</span><span class="v">SSH ops-team + deploy-bot <small>· 禁用 root 密码登录</small></span></div>',
        '<div class="capline"><span class="k">访问</span><span class="v">SSH ops-team + deploy-bot <small>· 禁用 root 密码登录</small></span><span class="editkey">更改</span></div>',
    )

    by_name = {k["name"]: k for k in SSH_ROWS}
    rows = (
        keyrow(by_name["ops-team"], on=True, default=True)
        + keyrow(by_name["deploy-bot"], on=True, default=True)
        + keyrow(by_name["terraform-ci"])
        + keyrow(by_name["data-oncall"])
        + keyrow(by_name["dba-migration"])
        + keyrow(by_name["old-laptop"], disabled=True)
    )
    drawer = (
        '<div class="host-scrim"></div>'
        '<aside class="keydrawer" aria-label="选择 SSH 密钥">'
        '<div class="kd-head">'
        '<div class="deyebrow"><i></i>ACCESS<span class="sl">/</span><span class="cn">访问凭据</span><span class="sl">/</span>SSH KEYS</div>'
        '<div class="kd-title"><div><h2>选择 SSH 密钥</h2><p>将公钥注入本次创建的 5 台主机，可多选。</p></div>'
        f'<span class="kd-close">{ico("x")}</span></div></div>'
        '<div class="kd-body">'
        '<div class="kd-tplnote"><span class="os debian">D</span><span>模板 <b>Web 生产</b> 默认使用 <b>ops-team + deploy-bot</b></span>'
        f'<span class="right">{ico("lock")}不写回模板</span></div>'
        f'<div class="kd-search">{ico("search")}搜索名称、备注或 SHA-256 指纹<kbd>Ctrl K</kbd></div>'
        '<div class="kd-filters"><span class="on">适用于生产账号 <b>6</b></span><span>全部账号 <b>8</b></span>'
        '<span class="right">停用项不可选</span></div>'
        '<div class="kd-list">' + rows + '</div>'
        f'<div class="kd-empty-note">{ico("info")}已按“生产账号”过滤；已停用的 old-laptop 不会用于新建。</div>'
        f'<div class="kd-help">{ico("shield-check")}<div><b>选择会如何生效？</b>'
        '<small>公钥在创建时写入每台主机的 authorized_keys；取消选择不会移除已运行主机上的公钥。</small></div></div>'
        '</div>'
        '<div class="kd-foot">'
        '<div class="kd-selected"><span class="slabel">已选 2 把</span>'
        f'<span class="kd-chip">ops-team {ico("x")}</span><span class="kd-chip">deploy-bot {ico("x")}</span></div>'
        '<div class="kd-actions"><span class="left">' + ico("plus") + '上传新密钥</span>'
        f'<span class="mbtn primary">应用选择 · 2 把 {ico("arrow")}</span></div>'
        f'<div class="kd-hint">{ico("info")}仅本次创建的 5 台主机生效，不会修改“Web 生产”模板；禁用 root 密码登录保持不变。</div>'
        '</div></aside>'
    )
    return source.replace("</body>", drawer + "\n</body>")


# ---------------------------------------------------------------------------
# 00 — suite overview board (3000 x 1320)
# ---------------------------------------------------------------------------
BOARD_CSS = """
:root { --ink:#11251b; --orange:#ff5c29; --sans:"Instrument Sans","Noto Sans SC","Microsoft YaHei",sans-serif; --cn:"Noto Sans SC","Microsoft YaHei",sans-serif; --mono:"Geist Mono",Consolas,monospace; }
* { box-sizing:border-box; }
html, body { margin:0; width:3000px; height:1320px; overflow:hidden; }
body { position:relative; height:1320px; padding:42px 52px 23px; display:flex; flex-direction:column; color:var(--ink); font-family:var(--sans); -webkit-font-smoothing:antialiased;
  background:radial-gradient(1050px 620px at 87% -7%, rgba(156,197,230,.29), transparent 68%), radial-gradient(920px 580px at 0% 105%, rgba(255,172,118,.12), transparent 68%), radial-gradient(860px 520px at 48% 43%, rgba(178,224,202,.16), transparent 74%), linear-gradient(155deg,#f8faf8 0%,#ebf2ee 58%,#f0f5f1 100%); }
.topline { flex:none; height:24px; display:flex; align-items:center; justify-content:space-between; white-space:nowrap; }
.study { display:flex; align-items:center; gap:9px; color:#486155; font:600 11px var(--mono); letter-spacing:1.8px; }
.mark { width:24px; height:24px; border-radius:8px; background:#14271e; display:grid; place-items:center; }
.mark svg { width:15px; height:15px; }
.slash { color:#9db2a6; }
.study .cn { font:500 10.5px var(--cn); letter-spacing:1.1px; }
.tag { padding:3px 8px 2px; border-radius:99px; background:rgba(255,92,41,.11); color:#c2481b; font:600 9.2px var(--cn); letter-spacing:.65px; }
.meta { color:#71877c; font:500 9.8px var(--mono); letter-spacing:1.45px; }
.head { flex:none; display:flex; align-items:flex-end; justify-content:space-between; gap:36px; margin-top:15px; }
.kicker { display:flex; align-items:center; gap:8px; color:#6c8879; font:500 9.4px var(--mono); letter-spacing:1.55px; white-space:nowrap; }
.kicker i { width:5px; height:5px; border-radius:1.5px; background:var(--orange); }
h1 { margin:7px 0 0; color:#11251b; font:600 50px/1.24 var(--cn); letter-spacing:-1px; white-space:nowrap; }
h1 em { color:#b54c23; font:italic 400 52px/1 Georgia,"Times New Roman",serif; letter-spacing:-1.7px; margin-left:8px; }
.lede { margin:8px 0 0; color:#597463; font:400 13.5px/1.6 var(--cn); white-space:nowrap; }
.stats { display:flex; padding-bottom:4px; }
.stat { width:142px; padding-left:21px; border-left:1px solid rgba(17,37,29,.12); white-space:nowrap; }
.stat:first-child { border-left:0; }
.stat b { display:block; color:#163023; font:500 32px/1 var(--sans); letter-spacing:-1px; }
.stat span { display:block; margin-top:6px; color:#789284; font:500 8.2px var(--mono); letter-spacing:1.25px; }
.stat small { display:block; margin-top:3px; color:#829a8d; font:400 9.2px var(--cn); }
.grid { flex:none; display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); column-gap:22px; row-gap:17px; margin-top:17px; }
.cell { min-width:0; }
.cap { display:flex; align-items:center; gap:8px; height:25px; margin-bottom:6px; white-space:nowrap; }
.no { width:25px; height:21px; border-radius:6px; background:#14271e; color:#f7faf8; display:grid; place-items:center; font:500 8px var(--mono); flex:none; }
.cell.detail .no { background:rgba(255,92,41,.13); color:#b8461b; }
.cell.future .no { background:#496959; }
.cap b { color:#1b3929; font:600 12.5px var(--cn); letter-spacing:.1px; }
.cap .en { color:#80988c; font:400 9.5px var(--sans); }
.cap .kind { margin-left:auto; color:#8aa196; font:500 7.4px var(--mono); letter-spacing:.95px; }
.shot { aspect-ratio:1600 / 1000; border-radius:11px; overflow:hidden; background:#fff; box-shadow:0 0 0 1px rgba(17,31,24,.15), 0 22px 36px -26px rgba(17,34,26,.48); }
.shot img { display:block; width:100%; height:100%; object-fit:cover; }
.manifesto { align-self:stretch; padding:21px 24px 17px; display:flex; flex-direction:column; border-radius:16px; background:linear-gradient(155deg,#183326 0%,#10251b 100%); color:#eef7f1; box-shadow:0 25px 44px -30px rgba(15,35,25,.7), inset 0 0 0 1px rgba(255,255,255,.06); position:relative; overflow:hidden; }
.manifesto:before { content:""; position:absolute; width:310px; height:310px; border-radius:50%; right:-160px; bottom:-170px; border:1px solid rgba(255,255,255,.09); box-shadow:0 0 0 46px rgba(255,255,255,.025),0 0 0 92px rgba(255,255,255,.018); }
.manifesto .mk { color:#ff9a72; font:500 8.3px var(--mono); letter-spacing:1.4px; display:flex; align-items:center; gap:7px; }
.manifesto .mk i { width:5px; height:5px; border-radius:1.5px; background:var(--orange); }
.manifesto h2 { margin:8px 0 0; color:#f6fbf7; font:600 24px/1.4 var(--cn); letter-spacing:-.2px; white-space:nowrap; }
.manifesto h2 em { color:#ffb18e; font:italic 400 25px/1 Georgia,serif; }
.principles { display:flex; flex-direction:column; margin-top:12px; position:relative; z-index:1; }
.principle { display:flex; align-items:flex-start; gap:10px; padding:8px 0; border-top:1px solid rgba(236,247,241,.11); }
.principle .pn { flex:none; width:23px; height:23px; border-radius:8px; display:grid; place-items:center; background:rgba(255,255,255,.08); color:#ffad8b; font:500 7.7px var(--mono); margin-top:1px; }
.principle b { display:block; color:#edf7f1; font:600 10.6px var(--cn); }
.principle small { display:block; margin-top:2px; color:#a4bdb0; font:400 8.9px/1.55 var(--cn); white-space:nowrap; }
.manifesto .mf { margin-top:auto; display:flex; align-items:center; gap:7px; color:#8da99a; font:400 8.2px var(--cn); white-space:nowrap; position:relative; z-index:1; }
.manifesto .mf .d { width:4px; height:4px; border-radius:50%; background:#ff8151; flex:none; }
.foot { flex:none; margin-top:auto; padding-top:11px; display:flex; align-items:center; justify-content:space-between; gap:24px; border-top:1px solid rgba(17,37,29,.12); white-space:nowrap; }
.foot span { color:#748b80; font:500 8.8px var(--mono); letter-spacing:1.3px; }
.foot .note { font:400 9.8px var(--cn); letter-spacing:.1px; }
"""


def board_html() -> str:
    cells = [
        ("01", "SSH 密钥 · 管理", "Manage SSH Keys", "MANAGE · 8 PUBLIC KEYS", "01-ssh-keys.png", "", "SSH 密钥库"),
        ("02", "HTTPS 证书 · 管理", "Manage Certificates", "MANAGE · 6 CERTIFICATES", "02-https-certificates.png", "", "HTTPS 证书库"),
        ("03", "上传 SSH 公钥", "Upload Public Key", "UPLOAD · PARSE + VALIDATE", "03-upload-ssh-key.png", "detail", "上传 SSH 公钥"),
        ("04", "上传 HTTPS 证书", "Upload Certificate", "UPLOAD · PAIR + CHAIN VERIFY", "04-upload-certificate.png", "detail", "上传 HTTPS 证书"),
        ("05", "证书详情与轮换", "Certificate Detail & Rotate", "DETAIL · REFS + LIFECYCLE", "05-certificate-detail.png", "detail", "证书详情与轮换"),
        ("06", "创建主机 · 选择 SSH 密钥", "Quick Create · SSH Key Picker", "USE · HOST CREATION", "06-host-create-ssh.png", "", "创建主机时选择 SSH 密钥"),
        ("07", "创建负载均衡 · HTTPS", "Create Load Balancer", "FUTURE · LB CREATION", "07-lb-create-https.png", "future", "创建负载均衡时选择 HTTPS 证书"),
    ]
    cell_html = "".join(
        f'<article class="cell {cls}"><div class="cap"><span class="no">{no}</span><b>{title}</b>'
        f'<span class="en">{en}</span><span class="kind">{kind}</span></div>'
        f'<div class="shot"><img src="{img}" alt="{alt}"></div></article>'
        for no, title, en, kind, img, cls, alt in cells
    )
    manifesto = (
        '<article class="manifesto">'
        '<div class="mk"><i></i>DESIGN PRINCIPLES / 设计原则</div>'
        '<h2>把密钥和证书，收进一个可复用的<em>凭据层。</em></h2>'
        '<div class="principles">'
        '<div class="principle"><span class="pn">01</span><div><b>只存该存的，私钥只进不出。</b>'
        '<small>SSH 只接收公钥；HTTPS 私钥加密入库，保存后不回显、不提供下载或导出。</small></div></div>'
        '<div class="principle"><span class="pn">02</span><div><b>用完即走，不重复上传。</b>'
        '<small>创建主机或负载均衡时就地选择；没有合适的凭据，就在当前步骤直接上传。</small></div></div>'
        '<div class="principle"><span class="pn">03</span><div><b>状态先于操作，验证在入库之前。</b>'
        '<small>解析指纹、验证配对与证书链；到期前 30 天提醒，过期自动退出可选列表。</small></div></div>'
        '<div class="principle"><span class="pn">04</span><div><b>被引用，就不能悄悄删除。</b>'
        '<small>列出使用位置；被引用的凭据仅可停用或替换，删除前必须解除引用。</small></div></div>'
        '</div>'
        '<div class="mf"><span class="d"></span>静态设计稿 · 7 个界面 · 未改动生产代码；创建 LB 尚未开发，为前瞻设计</div>'
        '</article>'
    )
    return f"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<title>LUMEN · 凭据中心（SSH 公钥 + HTTPS 证书）— 效果图总览</title>
<link rel="stylesheet" href="fonts.css">
<style>{BOARD_CSS}</style>
</head>
<body>
  <div class="topline">
    <div class="study">
      <span class="mark">{LOGO}</span>
      <span>LINODE CONSOLE</span><span class="slash">/</span><span>LUMEN DESIGN SYSTEM</span><span class="slash">/</span>
      <span class="cn">凭据中心 · SSH 公钥 + HTTPS 证书</span><span class="tag">DESIGN CONCEPT · 7 SCREENS</span>
    </div>
    <div class="meta">DEC 2026 · 1600 × 1000 / EACH · SAME LUMEN LANGUAGE</div>
  </div>
  <header class="head">
    <div>
      <div class="kicker"><i></i>CREDENTIAL CENTER / SSH PUBLIC KEYS + HTTPS CERTIFICATES</div>
      <h1>上传一次，创建处处可用。<em>Ready when you build.</em></h1>
      <p class="lede">把 SSH 公钥与 HTTPS 证书做成可校验、可复用、可追踪的平台凭据层——创建云主机和负载均衡时，就地选择，不再重复上传。</p>
    </div>
    <div class="stats">
      <div class="stat"><b>07</b><span>SCREENS</span><small>完整管理链路</small></div>
      <div class="stat"><b>02</b><span>TYPES</span><small>SSH 公钥 · TLS 证书</small></div>
      <div class="stat"><b>01</b><span>LIBRARY</span><small>统一凭据中心</small></div>
      <div class="stat"><b>00</b><span>PLAINTEXT</span><small>明文私钥</small></div>
    </div>
  </header>
  <section class="grid">{cell_html}{manifesto}</section>
  <footer class="foot">
    <span>LUMEN / CREDENTIAL CENTER · SSH + TLS · 7 SCREENS</span>
    <span class="note">静态设计稿：未改动已交付的 LUMEN 实际界面；创建负载均衡尚未开发，07 为前瞻设计。全部名称、域名、指纹与有效期均为演示数据。</span>
    <span>LINODE CONSOLE · DEC 2026</span>
  </footer>
</body>
</html>
"""


# ---------------------------------------------------------------------------
# Write all sources
# ---------------------------------------------------------------------------
PAGES = {
    "01-ssh-keys.html": ("LUMEN · 凭据中心 / SSH 密钥", lambda: ssh_page_body()),
    "02-https-certificates.html": ("LUMEN · 凭据中心 / HTTPS 证书", lambda: cert_page_body()),
    "03-upload-ssh-key.html": ("LUMEN · 上传 SSH 公钥", lambda: ssh_page_body() + ssh_modal()),
    "04-upload-certificate.html": ("LUMEN · 上传 HTTPS 证书", lambda: cert_page_body() + tls_modal()),
    "05-certificate-detail.html": ("LUMEN · HTTPS 证书详情", lambda: cert_detail_body()),
    "06-host-create-ssh.html": ("LUMEN · 快速创建主机 · 选择 SSH 密钥", lambda: build_host_page()),
    "07-lb-create-https.html": ("LUMEN · 创建负载均衡 · HTTPS 证书", lambda: lb_page_body()),
}


def main() -> None:
    for filename, (title, builder) in PAGES.items():
        html = builder()
        if filename == "06-host-create-ssh.html":
            out = html
        else:
            out = doc(title, html)
        (HERE / filename).write_text(out, encoding="utf-8")
        print(f"built {filename} ({len(out.encode('utf-8')):,} bytes)")
    (HERE / "00-overview-board.html").write_text(board_html(), encoding="utf-8")
    print("built 00-overview-board.html")


if __name__ == "__main__":
    main()
