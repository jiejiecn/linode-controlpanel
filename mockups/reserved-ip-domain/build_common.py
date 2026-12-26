#!/usr/bin/env python3
"""Shared helpers, icons, mock data and page shell for the Reserved IP / Domain design study."""
from __future__ import annotations

from pathlib import Path

HERE = Path(__file__).resolve().parent
ASSETS = HERE / "assets"


def svg(body: str, w: float = 1.9) -> str:
    return (
        f'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="{w}" '
        f'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{body}</svg>'
    )


RAW = {
    "globe": svg('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18"/>'),
    "globecheck": svg('<circle cx="12" cy="12" r="9"/><path d="M8 12l2.6 2.5L16.2 9"/>'),
    "copy": svg('<rect x="8" y="8" width="11" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h2"/>'),
    "plus": svg('<path d="M12 5v14M5 12h14"/>', 2),
    "minus": svg('<path d="M5 12h14"/>', 2),
    "chev": svg('<path d="M6 9l6 6 6-6"/>', 2),
    "chevright": svg('<path d="M9 6l6 6-6 6"/>', 2),
    "chevleft": svg('<path d="M15 6l-6 6 6 6"/>', 2),
    "arrowright": svg('<path d="M5 12h14M13 6l6 6-6 6"/>', 2),
    "arrowdown": svg('<path d="M12 5v14M6 13l6 6 6-6"/>', 2),
    "arrowup": svg('<path d="M12 19V5M6 11l6-6 6 6"/>', 2),
    "external": svg('<path d="M14 5h5v5M19 5l-8 8M10 6H6a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1v-4"/>', 1.9),
    "refresh": svg('<path d="M20 11a8 8 0 0 0-14.7-3.2L4 9M4 5v4h4M4 13a8 8 0 0 0 14.7 3.2L20 15M20 19v-4h-4"/>', 1.9),
    "server": svg('<rect x="3" y="4" width="18" height="7" rx="1.6"/><rect x="3" y="13" width="18" height="7" rx="1.6"/><circle cx="7" cy="7.5" r=".9" fill="currentColor" stroke="none"/><circle cx="7" cy="16.5" r=".9" fill="currentColor" stroke="none"/>'),
    "lb": svg('<circle cx="12" cy="5" r="2.5"/><circle cx="5" cy="19" r="2.5"/><circle cx="12" cy="19" r="2.5"/><circle cx="19" cy="19" r="2.5"/><path d="M12 7.5v9M12 10l-6 6.5M12 10l6 6.5"/>'),
    "network": svg('<circle cx="12" cy="5" r="2.2"/><circle cx="5" cy="19" r="2.2"/><circle cx="19" cy="19" r="2.2"/><path d="M12 7.2v4.3M12 11.5L6 17M12 11.5l6 5.5"/>'),
    "shield": svg('<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z"/><path d="M8.5 12l2.5 2.5 4.5-4.5"/>'),
    "lock": svg('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'),
    "unlock": svg('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.6-1.8"/>'),
    "tag": svg('<path d="M3.5 12.3V4.5h7.8l9.2 9.2-7.8 7.8-9.2-9.2z"/><circle cx="7.7" cy="8.7" r="1.2" fill="currentColor" stroke="none"/>'),
    "info": svg('<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>'),
    "alert": svg('<path d="M12 3l10 18H2L12 3z"/><path d="M12 10v5M12 18v.5"/>'),
    "check": svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>', 2.2),
    "x": svg('<path d="M6 6l12 12M18 6L6 18"/>', 2),
    "search": svg('<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>', 1.8),
    "edit": svg('<path d="M4 20h4L19 9l-4-4L4 16v4z"/>', 1.9),
    "trash": svg('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>', 1.9),
    "clock": svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', 1.9),
    "book": svg('<path d="M4 5.5c2.5-.8 5.2-.8 8 .5 2.8-1.3 5.5-1.3 8-.5v13c-2.5-.8-5.2-.8-8 .5-2.8-1.3-5.5-1.3-8-.5v-13z"/><path d="M12 6v13"/>', 1.8),
    "code": svg('<path d="M8.5 7L3 12l5.5 5M15.5 7L21 12l-5.5 5M13.5 5l-3 14"/>', 1.9),
    "download": svg('<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>', 1.9),
    "dots": svg('<circle cx="5" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.2" fill="currentColor" stroke="none"/>'),
    "link": svg('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>', 1.9),
    "spark": svg('<path d="M12 3l1.4 5.6L19 10l-5.6 1.4L12 17l-1.4-5.6L5 10l5.6-1.4L12 3z"/><path d="M19 16l.6 2.4L22 19l-2.4.6L19 22l-.6-2.4L16 19l2.4-.6L19 16z"/>', 1.7),
    "route": svg('<circle cx="5" cy="6" r="2.2"/><circle cx="19" cy="18" r="2.2"/><path d="M7.2 6H13a2.8 2.8 0 0 1 0 5.6h-2a2.8 2.8 0 0 0 0 5.6h5.8"/>', 1.9),
    "wallet": svg('<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M16 14.5h.02"/>', 1.9),
    "terminal": svg('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9l3 3-3 3M12.5 15H17"/>', 1.9),
    "file": svg('<path d="M5 3.5h9l5 5V20.5H5z"/><path d="M14 3.5v5h5M8.5 12h7M8.5 15.5h5"/>', 1.9),
    "leaf": svg('<path d="M20 4C10 4 4 9 4 16c0 2 1 4 1 4 4-7 8-9 15-11-5 3-9 6-12 11 7 2 14-3 14-12 0-2-2-4-2-4z"/>', 1.7),
    "pin": svg('<path d="M12 21s7-6 7-12a7 7 0 1 0-14 0c0 6 7 12 7 12z"/><circle cx="12" cy="9" r="2.5"/>', 1.9),
    "flag": svg('<path d="M5 21V4M5 4c4-2 8 2 14 0v10c-6 2-10-2-14 0"/>', 1.9),
}


def ico(name: str, cls: str = "s") -> str:
    return f'<span class="ico {cls}">{RAW[name]}</span>'


def topbar(placeholder: str) -> str:
    raw = (ASSETS / "topbar.html").read_text(encoding="utf-8")
    raw = raw.replace("搜索防火墙、端口、IP、设备", placeholder)
    return raw


def link_css() -> str:
    files = ["styles.css", "fonts.css", "lumen.css", "boot.css", "credentials.css", "placementgroups.css", "lke-console.css", "region-picker.css"]
    return "\n".join(f'  <link rel="stylesheet" href="assets/{f}">' for f in files) + '\n  <link rel="stylesheet" href="nx.css">'


def page(title: str, placeholder: str, body: str, overlay: str = "") -> str:
    return f"""<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>{title} · Linode Console · LUMEN</title>
  <meta name="theme-color" content="#eef3f0">
{link_css()}
</head>
<body class="nx-page">
{topbar(placeholder)}
{body}
{overlay}
</body>
</html>
"""


def crumb(parts: list[tuple[str, bool]], cn: str = "网络") -> str:
    """parts: [(label, bold?)] rendered after the optional Chinese section."""
    out = ['<div class="nx-crumb"><i></i><span>LINODE</span><span class="slash">/</span>']
    if cn:
        out.append(f'<span class="cn">{cn}</span><span class="slash">/</span>')
    for label, bold in parts:
        cls = "" if bold else ""
        out.append(f'<span class="{cls}">{label}</span>')
        if not bold:
            out.append('<span class="slash">/</span>')
    out.append("</div>")
    return "".join(out)


def tag(text: str, cls: str = "") -> str:
    return f'<span class="nx-tag {cls}">{text}</span>'


def tags(labels: list[str], add: bool = False, cls: str = "") -> str:
    bits = [f'<span class="nx-tag {cls}">{t}</span>' for t in labels]
    if add:
        bits.append(f'<span class="nx-tag add">{ico("plus", "xs")} 添加标签</span>')
    return '<span class="nx-tagset">' + "".join(bits) + "</span>"


# ---------------------------------------------------------------- mock data
ACCOUNTS = [
    {"key": "prod", "name": "生产账号", "mail": "prod-admin@example.com", "initial": "生", "avatar": ""},
    {"key": "test", "name": "测试账号", "mail": "dev-ops@example.com", "initial": "测", "avatar": "light"},
    {"key": "global", "name": "海外业务", "mail": "global-admin@example.com", "initial": "海", "avatar": "blue"},
]
ACCOUNT_BY_KEY = {a["key"]: a for a in ACCOUNTS}
IPS_SCOPE = {"prod": "ips:read_write", "test": "ips:read_write", "global": "ips:read_only"}
DOMAIN_SCOPE = {"prod": "domains:read_write", "test": "domains:read_write", "global": "domains:read_only"}

RESERVED = [
    {"address": "203.0.113.40", "tags": ["web", "frontend"], "region": "Singapore 2", "rid": "sg-sin-2", "account": "prod",
     "entity": {"type": "linode", "name": "web-prod-01", "id": 48219371}, "gw": "203.0.113.1", "mask": "255.255.255.0", "prefix": 24,
     "rdns": "web.example.org"},
    {"address": "203.0.113.41", "tags": ["ha", "lb"], "region": "Singapore 2", "rid": "sg-sin-2", "account": "prod",
     "entity": {"type": "nodebalancer", "name": "lb-web-prod", "id": 48221008}, "gw": "203.0.113.1", "mask": "255.255.255.0", "prefix": 24,
     "rdns": ""},
    {"address": "203.0.113.42", "tags": ["spare", "cutover"], "region": "Singapore 2", "rid": "sg-sin-2", "account": "prod",
     "entity": None, "gw": "203.0.113.1", "mask": "255.255.255.0", "prefix": 24, "rdns": ""},
    {"address": "192.0.2.80", "tags": ["staging"], "region": "Frankfurt", "rid": "eu-central", "account": "test",
     "entity": {"type": "linode", "name": "staging-api", "id": 48219410}, "gw": "192.0.2.1", "mask": "255.255.255.0", "prefix": 24,
     "rdns": "api.staging.example.org"},
    {"address": "192.0.2.81", "tags": ["staging", "db"], "region": "Frankfurt", "rid": "eu-central", "account": "test",
     "entity": None, "gw": "192.0.2.1", "mask": "255.255.255.0", "prefix": 24, "rdns": ""},
    {"address": "198.51.100.32", "tags": ["edge", "prod"], "region": "Osaka", "rid": "jp-osa", "account": "global",
     "entity": {"type": "nodebalancer", "name": "edge-lb-01", "id": 48221102}, "gw": "198.51.100.1", "mask": "255.255.255.0", "prefix": 24,
     "rdns": ""},
    {"address": "198.51.100.33", "tags": ["dr"], "region": "Osaka", "rid": "jp-osa", "account": "global",
     "entity": None, "gw": "198.51.100.1", "mask": "255.255.255.0", "prefix": 24, "rdns": ""},
]

DOMAINS = [
    {"account": "prod", "name": "lumen.example", "type": "master", "status": "active", "ttl": 3600, "records": 14,
     "soa": "hostmaster@lumen.example", "id": 482001, "tags": ["prod", "web"], "desc": "Production web platform zone"},
    {"account": "prod", "name": "lumen-cdn.example", "type": "master", "status": "active", "ttl": 300, "records": 6,
     "soa": "hostmaster@lumen.example", "id": 482002, "tags": ["cdn", "edge"], "desc": "Static assets and CDN"},
    {"account": "test", "name": "staging.example", "type": "master", "status": "active", "ttl": 300, "records": 9,
     "soa": "dns@staging.example", "id": 482101, "tags": ["staging"], "desc": "Staging environment"},
    {"account": "test", "name": "legacy-staging.example", "type": "master", "status": "disabled", "ttl": 3600, "records": 4,
     "soa": "dns@staging.example", "id": 482102, "tags": ["staging", "legacy"], "desc": "Legacy staging zone"},
    {"account": "global", "name": "edge.example", "type": "master", "status": "active", "ttl": 300, "records": 11,
     "soa": "dns@edge.example", "id": 482201, "tags": ["edge", "global"], "desc": "Global edge zone"},
    {"account": "global", "name": "secondary.example", "type": "slave", "status": "active", "ttl": 3600, "records": 4,
     "soa": None, "master_ips": ["198.51.103.10"], "id": 482202, "tags": ["secondary", "dr"], "desc": "Read-only replica"},
]

# The records used by the lumen.example detail and record editor screens.
RECORDS = [
    {"host": "@", "fqdn": "lumen.example", "type": "A", "target": "203.0.113.40", "priority": None, "ttl": 3600, "updated": "12-26 22:06", "reserved": True},
    {"host": "www", "fqdn": "www.lumen.example", "type": "A", "target": "203.0.113.40", "priority": None, "ttl": 300, "updated": "12-26 22:06", "reserved": True},
    {"host": "api", "fqdn": "api.lumen.example", "type": "A", "target": "203.0.113.41", "priority": None, "ttl": 3600, "updated": "12-25 19:40", "reserved": True},
    {"host": "www", "fqdn": "www.lumen.example", "type": "AAAA", "target": "2001:db8:3c4d:15::40", "priority": None, "ttl": 3600, "updated": "12-25 18:12", "reserved": False},
    {"host": "blog", "fqdn": "blog.lumen.example", "type": "CNAME", "target": "lumen.example", "priority": None, "ttl": 3600, "updated": "12-24 11:20", "reserved": False},
    {"host": "docs", "fqdn": "docs.lumen.example", "type": "CNAME", "target": "docs-lumen.example.net", "priority": None, "ttl": 3600, "updated": "12-24 10:42", "reserved": False},
    {"host": "@", "fqdn": "lumen.example", "type": "MX", "target": "mail.lumen.example", "priority": 10, "ttl": 3600, "updated": "12-23 09:05", "reserved": False},
    {"host": "@", "fqdn": "lumen.example", "type": "MX", "target": "mail2.lumen.example", "priority": 20, "ttl": 3600, "updated": "12-23 09:05", "reserved": False},
    {"host": "_sip._tcp", "fqdn": "_sip._tcp.lumen.example", "type": "SRV", "target": "sip.lumen.example", "priority": 10, "weight": 5, "port": 5060, "ttl": 300, "updated": "12-22 16:32", "reserved": False},
    {"host": "_https._tcp", "fqdn": "_https._tcp.lumen.example", "type": "SRV", "target": "web-prod-01.lumen.example", "priority": 10, "weight": 10, "port": 443, "ttl": 300, "updated": "12-22 16:30", "reserved": False},
    {"host": "@", "fqdn": "lumen.example", "type": "TXT", "target": "v=spf1 include:spf.example.net -all", "priority": None, "ttl": 3600, "updated": "12-20 13:18", "reserved": False},
    {"host": "_dmarc", "fqdn": "_dmarc.lumen.example", "type": "TXT", "target": "v=DMARC1; p=quarantine; rua=mailto:dmarc@lumen.example", "priority": None, "ttl": 3600, "updated": "12-20 13:18", "reserved": False},
    {"host": "@", "fqdn": "lumen.example", "type": "CAA", "target": "letsencrypt.org", "caa_tag": "issue", "priority": None, "ttl": 3600, "updated": "12-19 10:02", "reserved": False},
    {"host": "@", "fqdn": "lumen.example", "type": "CAA", "target": "mailto:security@lumen.example", "caa_tag": "iodef", "priority": None, "ttl": 3600, "updated": "12-19 10:02", "reserved": False},
]

NS_HOSTS = ["ns1.linode.com", "ns2.linode.com", "ns3.linode.com", "ns4.linode.com", "ns5.linode.com"]


def account_cards(selected: str = "prod", scope: dict[str, str] | None = None, readonly_keys: set[str] | None = None) -> str:
    """Three-select account cards for the create workbenches."""
    scope = scope or IPS_SCOPE
    readonly_keys = readonly_keys if readonly_keys is not None else {"global"}
    out = []
    for a in ACCOUNTS:
        on = a["key"] == selected
        ro = a["key"] in readonly_keys
        cls = "nx-acct" + (" on" if on else "") + (" ro" if ro else "")
        lock = '<span class="lockmark">' + ico("lock", "xs") + " 只读</span>" if ro else ""
        out.append(
            f'<div class="{cls}">'
            f'<span class="nx-acct-avatar">{a["initial"]}</span>'
            f'<span class="nx-acct-copy"><b>{a["name"]}{lock}</b><small>{a["mail"]}</small></span>'
            f'<span class="nx-radio {"on" if on and not ro else ""}">{ico("check", "xs")}</span>'
            f'</div>'
        )
    return '<div class="nx-acctrow">' + "".join(out) + "</div>"


def ns_list() -> str:
    return '<div class="nx-ns-list">' + "".join(f"<span>{n}</span>" for n in NS_HOSTS) + "</div>"
