#!/usr/bin/env python3
"""Domain screens: list, create, records detail, record editor, settings, import, zone file, delete."""
from __future__ import annotations

import html
import re
from collections import Counter

from build_common import (
    ACCOUNTS, ACCOUNT_BY_KEY, DOMAINS, RECORDS, NS_HOSTS, DOMAIN_SCOPE,
    ico, crumb, tag, tags, account_cards, ns_list,
)

TTL_LABEL = {300: ("5 分钟", "300s"), 3600: ("1 小时", "3600s"), 7200: ("2 小时", "7200s"), 14400: ("4 小时", "14400s"), 86400: ("1 天", "86400s")}


def ttl(sec: int) -> str:
    return f'{TTL_LABEL[sec][0]}<small>{TTL_LABEL[sec][1]}</small>'


def domain_head(title: str, sub: str, actions: str, sync: str = "") -> str:
    sync = sync or '<div class="nx-sync"><i></i> 已同步 · 22:18:04</div>'
    return f'''<div class="nx-head">
  <div class="nx-headcopy">{crumb([("域名", False), (title, True)])}<h1>{title}</h1><p class="nx-headsub">{sub}</p></div>
  <div class="nx-headright">{sync}<div class="nx-headactions">{actions}</div></div>
</div>'''


# ====================================================================== list
def domain_stats() -> str:
    return '''<div class="nx-stats">
  <div class="nx-stat">
    <div class="nx-stat-top"><span class="nx-stat-ic">''' + ico("globe") + '''</span>域名</div>
    <div class="nx-stat-val">6 <small>个</small></div>
    <div class="nx-stat-sub"><b>3 个账号</b> · 主域 5 / 从域 1</div>
    <div class="nx-bar"><i style="width:74%"></i></div>
  </div>
  <div class="nx-stat">
    <div class="nx-stat-top"><span class="nx-stat-ic">''' + ico("globecheck") + '''</span>渲染活跃</div>
    <div class="nx-stat-val">5 <small>个</small></div>
    <div class="nx-stat-sub"><b>1 个已停用</b> · 由 DNS Manager 渲染</div>
    <div class="nx-bar"><i style="width:83%"></i></div>
  </div>
  <div class="nx-stat">
    <div class="nx-stat-top"><span class="nx-stat-ic">''' + ico("route") + '''</span>主域 / 从域</div>
    <div class="nx-stat-val">5 <small>主域</small> <span style="color:#a8b7ad;font-size:16px">/</span> 1 <small>从域</small></div>
    <div class="nx-stat-sub">从域由主服务器只读同步</div>
    <div class="nx-bar"><i style="width:83%"></i></div>
  </div>
  <div class="nx-stat">
    <div class="nx-stat-top"><span class="nx-stat-ic">''' + ico("file") + '''</span>业务记录</div>
    <div class="nx-stat-val">48 <small>条</small></div>
    <div class="nx-stat-sub">不含系统 NS / SOA · 随列表懒加载</div>
    <div class="nx-bar"><i class="blue" style="width:100%"></i></div>
  </div>
</div>'''


def domain_row(d: dict) -> str:
    a = ACCOUNT_BY_KEY[d["account"]]
    ro = DOMAIN_SCOPE[d["account"]] != "domains:read_write"
    type_pill = f'<span class="nx-typepill {d["type"]}">{"主域" if d["type"] == "master" else "从域"}</span>'
    stat = f'<span class="nx-pill {"ok" if d["status"] == "active" else "off"}"><i></i>{"活跃" if d["status"] == "active" else "已停用"}</span>'
    if d["type"] == "slave":
        soa = f'<span class="nx-domsoa">{d["master_ips"][0]}<small>来自主名称服务器 · 只读同步</small></span>'
    else:
        soa = f'<span class="nx-domsoa">{d["soa"]}<small>SOA 邮箱 · 主域权威</small></span>'
    if ro:
        acts = f'<div class="nx-rowactions"><span class="nx-domain-lock">{ico("lock")} 只读</span><span class="nx-chevbox">{ico("chevright")}</span></div>'
    else:
        acts = f'<div class="nx-rowactions"><span class="nx-chevbox">{ico("edit")}</span><span class="nx-chevbox">{ico("chevright")}</span></div>'
    taghtml = "".join(f'<span class="nx-tag neutral">{t}</span>' for t in d["tags"])
    return f'''<div class="nx-domgrid nx-domrow">
  <div class="nx-domname"><b>{d["name"]}</b><div class="nx-addrsub">{taghtml}</div></div>
  <div>{type_pill}</div>
  <div>{stat}</div>
  <div class="nx-domttl">{ttl(d["ttl"])}</div>
  <div class="nx-domrecords">{d["records"]} <small>条</small></div>
  <div>{soa}</div>
  {acts}
</div>'''


def domain_groups() -> str:
    out = []
    for a in ACCOUNTS:
        rows = [d for d in DOMAINS if d["account"] == a["key"]]
        ro = DOMAIN_SCOPE[a["key"]] != "domains:read_write"
        total_rec = sum(d["records"] for d in rows)
        scope_pill = f'<span class="nx-pill lock">{ico("lock", "xs")} 只读</span>' if ro else '<span class="nx-pill ok">可写</span>'
        right = f'{ico("lock", "xs")} 写操作已禁用' if ro else f'<b>{total_rec} 条业务记录</b>'
        out.append(f'''<div class="nx-group{" ro" if ro else ""}">
  <div class="nx-group-hd"><span class="nx-avatar {a["avatar"]}">{a["initial"]}</span><span class="nx-group-name">{a["name"]}</span><span class="nx-group-mail">{a["mail"]}</span>{scope_pill}
    <span class="nx-group-count">{len(rows)} 个域名</span><span class="nx-group-right">{right}</span></div>
  <div class="nx-domgrid nx-domhead"><span>域名 / 标签</span><span>类型</span><span>状态</span><span>默认 TTL</span><span>业务记录</span><span>SOA / 主服务器</span><span style="text-align:right">操作</span></div>
  {"".join(domain_row(d) for d in rows)}
</div>''')
    return "".join(out)


def domains_list_content() -> str:
    nsmini = "".join(f"<span>{n}</span>" for n in NS_HOSTS)
    return f'''<main class="nx-main"><div class="nx-inner">
  <div class="nx-head">
    <div class="nx-headcopy">{crumb([("域名", True)])}
      <h1>域名 <span class="nx-pill outline mono" style="height:22px;font-size:8.6px;letter-spacing:.25px">DNS MANAGER</span></h1>
      <p class="nx-headsub">在 Linode DNS Manager 管理权威域名、解析记录与区域文件 <span class="sep"></span> Linode 不提供注册商服务，NS 委托需在注册商处完成</p>
    </div>
    <div class="nx-headright">
      <div class="nx-sync"><i></i> 已同步 · 22:18:04</div>
      <div class="nx-headactions"><button class="nx-icbtn" title="刷新">{ico("refresh")}</button><button class="btn">{ico("download")} 导入区域</button><button class="btn p">{ico("plus")} 新增域名</button></div>
    </div>
  </div>
  {domain_stats()}
  <div class="nx-callout">{ico("info")}<span><b>NS 委托提示：</b>请先将注册商处的 NS 指向 Linode，解析才会在公网生效。</span><span class="nsmini">{nsmini}</span><span class="clink">NS 指引 →</span></div>
  <div class="nx-toolbar">
    <div class="nx-toolbar-left">
      <div class="nx-tabs"><span class="nx-tab on">全部 <span class="cnt">6</span></span><span class="nx-tab">主域 <span class="cnt">5</span></span><span class="nx-tab">从域 <span class="cnt">1</span></span><span class="nx-tab">已停用 <span class="cnt">1</span></span></div>
      <span class="nx-helper">从域由主服务器同步，记录只读</span>
    </div>
    <div class="nx-toolbar-right">
      <span class="nx-autoref"><span class="nx-switch"><i></i></span> 每 30 秒自动刷新</span>
      <span class="nx-select">{ico("globe")} 全部账号 {ico("chev")}</span>
    </div>
  </div>
  {domain_groups()}
  <div class="nx-listnote">{ico("info")} 共 <b>6</b> 个域名 · 由 <b>3</b> 个账号聚合 · 记录数为业务记录计数（系统 NS / SOA 单列展示）</div>
</div></main>'''


# ====================================================================== detail shell
def detail_tabs(active: str) -> str:
    rec_on = ' on' if active == 'records' else ''
    set_on = ' on' if active == 'settings' else ''
    zone_on = ' on' if active == 'zone' else ''
    return f'''<div class="nx-pagetabs">
  <span class="nx-pagetab{rec_on}">{ico("file")} 解析记录 <span class="cnt">14</span></span>
  <span class="nx-pagetab{set_on}">{ico("edit")} 域名设置</span>
  <span class="nx-pagetab{zone_on}">{ico("code")} 区域文件</span>
</div>'''


def detail_head(active: str) -> str:
    title = '<span class="mono-title" style="font-family:var(--lum-sans);font-weight:600;font-size:32px;letter-spacing:-.9px">lumen.example</span><span class="nx-copy" style="width:24px;height:24px">' + ico("copy", "s") + '</span><span class="nx-pill ok"><i></i>主域 · master</span><span class="nx-pill info"><i></i>活跃 · active</span>'
    sub = '生产账号 <span class="sep"></span> 域名 ID <span class="mono" style="font-size:9.9px">482001</span> <span class="sep"></span> 14 条业务记录 <span class="sep"></span> 默认 TTL 1 小时'
    if active == "settings":
        sync = '<div class="nx-sync" style="color:#9b5b37"><i style="background:#e06a38"></i> 2 项未保存 · 本地校验通过</div>'
        actions = f'<button class="btn">取消</button><button class="btn p">{ico("check")} 保存更改</button>'
    else:
        sync = '<div class="nx-sync"><i></i> 已同步 · 22:18:04</div>'
        actions = f'<button class="nx-icbtn" title="刷新">{ico("refresh")}</button><button class="btn">{ico("copy")} 克隆域名</button><button class="btn p">{ico("plus")} 添加记录</button>'
    return f'''<div class="nx-head">
  <div class="nx-headcopy">{crumb([("域名", False), ("lumen.example", True)])}<h1>{title}</h1><p class="nx-headsub">{sub}</p></div>
  <div class="nx-headright">{sync}<div class="nx-headactions">{actions}</div></div>
</div>'''


# ====================================================================== records tab
def record_target(r: dict) -> str:
    t = r["type"]
    if t == "A":
        mark = f'<span class="reservedmark">{ico("globe", "xs")} Reserved IP</span>' if r.get("reserved") else ""
        return f'<div class="target"><span class="mono">{r["target"]}</span>{mark}</div>'
    if t == "AAAA":
        return f'<div class="target"><span class="mono">{r["target"]}</span></div>'
    if t == "CNAME":
        return f'<div class="target"><span class="mono">{r["target"]}</span></div>'
    if t == "MX":
        return f'<div class="target"><span class="nx-tag green" style="height:18px;padding:0 5px;font-size:8.4px">优先级 {r["priority"]}</span><span class="mono">{r["target"]}</span></div>'
    if t == "TXT":
        return f'<span class="txtvalue">{html.escape(r["target"])}</span>'
    if t == "SRV":
        return f'<div class="target"><span class="mono">{r["target"]}</span></div><span class="value-sub">优先级 {r["priority"]} · 权重 {r["weight"]} · 端口 {r["port"]}</span>'
    if t == "CAA":
        return f'<div class="target"><span class="nx-tag neutral" style="height:18px;padding:0 5px;font-size:8.4px">{r["caa_tag"]}</span><span class="mono">{r["target"]}</span></div>'
    return f'<div class="target"><span class="mono">{r["target"]}</span></div>'


def record_row(r: dict) -> str:
    if r["host"] == "@":
        host = f'<div class="hostname"><span class="at">@</span><small>{r["fqdn"]}</small></div>'
    else:
        host = f'<div class="hostname"><b>{r["host"]}</b><small>{r["fqdn"]}</small></div>'
    return f'''<tr>
  <td>{host}</td>
  <td><span class="nx-typepill sm {r["type"]}">{r["type"]}</span></td>
  <td>{record_target(r)}</td>
  <td><span class="nx-domttl">{ttl(r["ttl"])}</span></td>
  <td><span class="mono" style="font-size:9.2px;color:#6f8a7b">{r["updated"]}</span></td>
  <td><div class="nx-recactions"><span class="nx-recedit">{ico("edit")}</span><span class="nx-recmore">{ico("dots")}</span></div></td>
</tr>'''


def records_tab() -> str:
    counts = Counter(r["type"] for r in RECORDS)
    chips = [f'<span class="nx-typechip on">全部 <span class="cnt">{len(RECORDS)}</span></span>']
    for t in ["A", "AAAA", "CNAME", "MX", "TXT", "SRV", "CAA"]:
        chips.append(f'<span class="nx-typechip">{t} <span class="cnt">{counts[t]}</span></span>')
    rows = "".join(record_row(r) for r in RECORDS[:10])
    return f'''{detail_head("records")}{detail_tabs("records")}
<div class="nx-detailgrid">
  <div class="nx-card nx-card-pad">
    <div class="nx-card-hd">
      <div><h2 class="nx-card-title">{ico("file")} 解析记录</h2><p class="nx-card-desc">共 14 条业务记录；按类型筛选或搜索主机名与目标值。</p></div>
      <span class="nx-helper" style="padding-top:3px">最近更新 · 12-26 22:06</span>
    </div>
    <div class="nx-recfilters">
      <div class="nx-typechips">{"".join(chips)}</div>
      <span class="nx-helper">按类型筛选 · 在顶部搜索主机记录或目标</span>
    </div>
    <div class="nx-dtable"><table>
      <colgroup><col style="width:19%"><col style="width:8%"><col style="width:36%"><col style="width:10%"><col style="width:15%"><col style="width:12%"></colgroup>
      <thead><tr><th>主机记录</th><th>类型</th><th>目标 / 值</th><th>TTL</th><th>更新于</th><th style="text-align:right">操作</th></tr></thead>
      <tbody>{rows}</tbody>
    </table></div>
    <div class="nx-tableft"><span>显示 1–10 / 14 条业务记录 · 另有 5 条系统 NS 在右侧汇总</span><span class="pager"><span class="nx-pagerbtn">{ico("chevleft")}</span><span class="nx-pagerbtn on">1</span><span class="nx-pagerbtn">2</span><span class="nx-pagerbtn">{ico("chevright")}</span></span></div>
  </div>
  <aside class="nx-detailrail">
    <div class="nx-card nx-railbox nx-rail-info">
      <div class="nx-railtitle">{ico("globe")} 域名信息</div>
      <div class="nx-kv">
        <div class="nx-kvrow"><span class="k">域名 ID</span><span class="v mono">482001</span></div>
        <div class="nx-kvrow"><span class="k">归属账号</span><span class="v">生产账号 <small>prod-admin@example.com</small></span></div>
        <div class="nx-kvrow"><span class="k">类型</span><span class="v">主域 <small>master · 权威数据源</small></span></div>
        <div class="nx-kvrow"><span class="k">状态</span><span class="v"><span class="nx-pill ok" style="height:19px;font-size:8.6px"><i></i>活跃 · active</span></span></div>
        <div class="nx-kvrow"><span class="k">默认 TTL</span><span class="v">1 小时 <small>3600s</small></span></div>
        <div class="nx-kvrow"><span class="k">SOA 邮箱</span><span class="v mono">hostmaster@lumen.example</span></div>
        <div class="nx-kvrow"><span class="k">描述</span><span class="v">Production web platform zone</span></div>
        <div class="nx-kvrow"><span class="k">标签</span><span class="v">{tags(["prod", "web"])}</span></div>
      </div>
    </div>
    <div class="nx-nscard">
      <h4>{ico("network")} NS 服务器</h4>
      <p>将注册商处的 NS 指向以下 Linode nameserver，域名才会在公网生效。</p>
      <div class="nx-nsrows">{"".join(f'<div class="nx-nsrow"><i></i>{n}<span>Linode NS</span></div>' for n in NS_HOSTS)}</div>
      <div class="nx-nsnote"><b>status=active</b> 仅表示 Linode DNS Manager 正在渲染，不代表注册商已完成 NS 委托；公网生效还受 TTL 与缓存影响。</div>
      <div style="display:flex;gap:5px;margin-top:8px"><button class="btn sm">{ico("copy")} 复制全部 NS</button><button class="btn sm">NS 指引 {ico("external")}</button></div>
    </div>
    <div class="nx-dangerlink"><span>{ico("trash")} 删除域名</span><span style="color:#9aab9f;font-weight:400;font-size:9px">连同全部记录一起移除</span></div>
  </aside>
</div>'''


# ====================================================================== settings tab
def settings_tab() -> str:
    return f'''{detail_head("settings")}{detail_tabs("settings")}
<div class="nx-workgrid">
  <div class="nx-workleft">
    <div class="nx-worksec">
      <div class="nx-worksechd"><span class="nx-stepno">01</span><h2>基本设置</h2><span class="desc">域名身份、状态与 SOA 联系信息</span><span class="right">域名与类型创建后锁定</span></div>
      <div class="nx-formgrid nx-grid2">
        <div class="nx-field"><label class="nx-label">域名 <span class="nx-optional">只读</span></label><div class="nx-readonlyfield mono">{ico("lock")} lumen.example <span class="locktext">创建后不可更改</span></div></div>
        <div class="nx-field"><label class="nx-label">类型 <span class="nx-optional">只读</span></label><div class="nx-readonlyfield">{ico("lock")} 主域 · master <span class="locktext">创建后不可更改</span></div></div>
        <div class="nx-field"><label class="nx-label">SOA 邮箱 <span class="nx-req">*</span></label><div class="nx-input"><input value="hostmaster@lumen.example"></div><div class="nx-hint">用于 SOA 记录；修改不会自动创建邮箱或转发。</div></div>
        <div class="nx-field"><label class="nx-label">状态 <span class="nx-pill warn" style="height:17px;font-size:8px;margin-left:auto">停用需确认</span></label>
          <div class="nx-statusline"><div class="txt"><b>活跃 · active</b><small>DNS Manager 正在渲染此域名的全部记录</small></div><span class="nx-switch"><i></i></span><span class="nx-pill ok">active</span></div>
        </div>
        <div class="nx-field nx-span2"><label class="nx-label">描述 <span class="nx-optional">可选</span><span class="nx-count">28 / 253</span></label><div class="nx-input"><input value="Production web platform zone"></div></div>
        <div class="nx-field nx-span2"><label class="nx-label">标签 <span class="nx-optional">可选</span></label><div class="nx-tagbox"><span class="nx-tag neutral">prod <i>×</i></span><span class="nx-tag neutral">web <i>×</i></span><span class="nx-tag add">{ico("plus", "xs")} 添加标签</span></div></div>
      </div>
      <div class="nx-advbox">{ico("lock")}<span>域名与类型创建后锁定，避免迁移期错误改写授权区域。需要更换域名时，请使用 <b>克隆域名</b>。</span></div>
    </div>

    <div class="nx-worksec">
      <div class="nx-worksechd"><span class="nx-stepno">02</span><h2>缓存与 SOA 计时</h2><span class="desc">修改后会影响区域文件的下一次渲染</span><span class="right">2 项已修改</span></div>
      <div class="nx-formgrid nx-grid4">
        <div class="nx-field"><label class="nx-label">默认 TTL <span class="nx-tag orange" style="height:17px;font-size:8.2px;padding:0 5px">已修改</span></label><div class="nx-input focus"><input value="5 分钟 (300s)">{ico("chev")}</div><div class="nx-hint">原值 1 小时 (3600s)</div></div>
        <div class="nx-field"><label class="nx-label">Refresh 间隔</label><div class="nx-input"><input value="4 小时 (14400s)">{ico("chev")}</div><div class="nx-hint">从服务器刷新 SOA 的间隔</div></div>
        <div class="nx-field"><label class="nx-label">Retry 间隔 <span class="nx-tag orange" style="height:17px;font-size:8.2px;padding:0 5px">已修改</span></label><div class="nx-input focus"><input value="2 小时 (7200s)">{ico("chev")}</div><div class="nx-hint">原值 4 小时 (14400s)</div></div>
        <div class="nx-field"><label class="nx-label">Expire 过期时间</label><div class="nx-input"><input value="14 天 (1209600s)">{ico("chev")}</div><div class="nx-hint">从服务器判定主域失效的时间</div></div>
      </div>
      <div class="nx-hint">显式设置 TTL 的已有记录不变；<b>TTL 为默认（0）的记录会跟随新的域名默认值</b>，之后新建且使用默认值的记录也跟随。非法值会被 API 向上取整到最近的合法档位。</div>
    </div>

    <div class="nx-worksec">
      <div class="nx-worksechd"><span class="nx-stepno">03</span><h2>区域传送（AXFR）</h2><span class="desc">仅当自有从服务器需要拉取区域文件时配置</span><span class="right">主域可配置</span></div>
      <div class="nx-axfrbox"><span class="nx-tag neutral">未配置白名单</span><span style="color:#8a9f93;font:400 9.5px var(--lum-cn)">默认关闭；空列表最安全</span><span class="add">＋ 添加 IP</span></div>
      <div class="nx-awwarning">{ico("alert")}<span>AXFR 允许列表会授权这些 IP 拉取整个区域文件；除非你在运行自有从服务器，否则请保持为空。</span></div>
    </div>
  </div>

  <aside class="nx-workrail">
    <div class="nx-summary">
      <div class="nx-summary-hd"><span>{ico("spark")} 本次变更</span><span class="nx-pill warn" style="height:19px;font-size:8.5px">2 项未保存</span></div>
      <div class="nx-summary-domain"><b>lumen.example</b><span class="nx-pill outline">主域</span></div>
      <div class="nx-summary-sub"><span class="nx-pill ok" style="height:19px;font-size:8.5px"><i></i>活跃</span><span class="nx-tag neutral">prod</span><span class="nx-tag neutral">web</span></div>
      <div class="nx-summary-lines">
        <div class="nx-summary-line"><span>变更字段</span><b>2 项</b></div>
        <div class="nx-summary-line"><span>账号 / 域名 / 类型</span><b>不变</b></div>
        <div class="nx-summary-line"><span>状态</span><b>活跃 · 不变</b></div>
      </div>
      <div class="nx-diffblock">
        <h5>默认 TTL <span class="nx-tag orange" style="height:16px;font-size:7.8px;padding:0 4px;margin-left:4px">已修改</span></h5>
        <p><span class="oldv">1 小时 (3600s)</span> <span style="color:#98ab9f;margin:0 3px">→</span> <span class="newv">5 分钟 (300s)</span></p>
      </div>
      <div class="nx-diffblock">
        <h5>Retry 间隔 <span class="nx-tag orange" style="height:16px;font-size:7.8px;padding:0 4px;margin-left:4px">已修改</span></h5>
        <p><span class="oldv">4 小时 (14400s)</span> <span style="color:#98ab9f;margin:0 3px">→</span> <span class="newv">2 小时 (7200s)</span></p>
      </div>
      <div class="nx-summary-block"><h4>{ico("info")} 保存后会发生什么</h4><p>只提交修改的字段；成功后参数立即生效。显式 TTL 的已有记录不变；<b>Default（0）记录与之后新建的默认记录改用新的 300s</b>。如需把已显式 3600s 的记录改成 300s，请逐条编辑该记录。</p></div>
      <div class="nx-summary-block"><h4>{ico("check")} 未变更项</h4><p>SOA 邮箱、Refresh、Expire、AXFR、描述、标签、域名与类型。</p></div>
      <div class="nx-summary-ok">{ico("check")} 保存失败时会保留当前草稿，不会切换页面或丢失修改。</div>
    </div>
    <div class="nx-railbox nx-card" style="padding:12px 14px">
      <div class="nx-railtitle" style="margin-bottom:5px">{ico("alert")} 停用域名</div>
      <p style="margin:0;color:#839a8c;font:400 9.3px/1.55 var(--lum-cn)">关闭状态后，Linode DNS 将不再渲染该域名；记录仍保留，可以重新启用。此操作不会更改注册商的 NS。</p>
    </div>
  </aside>
</div>'''


# ====================================================================== zone file tab
def colorize_zone(line: str) -> str:
    s = html.escape(line, quote=False)
    # Protect quoted strings first so type/IP highlighting never edits the HTML we insert.
    quoted: list[str] = []

    def keep_quote(m: re.Match) -> str:
        quoted.append(m.group(0))
        return f"\x00Q{len(quoted) - 1}\x00"

    s = re.sub(r'"(?:[^"\\]|\\.)*"', keep_quote, s)
    s = re.sub(r'\b(SOA|NS|AAAA|A|CNAME|MX|TXT|SRV|CAA)\b', r'<span class="zt">\1</span>', s)
    s = re.sub(r'\b(?:\d{1,3}\.){3}\d{1,3}\b', lambda m: f'<span class="zi">{m.group(0)}</span>', s)
    s = re.sub(r'\b(?:2001:db8:[0-9a-f:]+)\b', lambda m: f'<span class="zi">{m.group(0)}</span>', s)
    for i, q in enumerate(quoted):
        s = s.replace(f"\x00Q{i}\x00", f'<span class="zq">{q}</span>')
    return s


ZONE_LINES = [
    "; lumen.example [domain 482001] — last rendered zone",
    "$TTL 3600",
    "@ IN SOA ns1.linode.com. hostmaster.lumen.example. (",
    "    2026122601 ; serial",
    "    14400      ; refresh",
    "    14400      ; retry",
    "    1209600    ; expire",
    "    3600 )     ; minimum TTL",
    "@ IN NS ns1.linode.com.",
    "@ IN NS ns2.linode.com.",
    "@ IN NS ns3.linode.com.",
    "@ IN NS ns4.linode.com.",
    "@ IN NS ns5.linode.com.",
    "@ IN A 203.0.113.40",
    "www 300 IN A 203.0.113.40",
    "api IN A 203.0.113.41",
    "www IN AAAA 2001:db8:3c4d:15::40",
    "blog IN CNAME lumen.example.",
    "docs IN CNAME docs-lumen.example.net.",
    "@ IN MX 10 mail.lumen.example.",
    "@ IN MX 20 mail2.lumen.example.",
    "@ IN TXT \"v=spf1 include:spf.example.net -all\"",
    "_dmarc IN TXT \"v=DMARC1; p=quarantine; rua=mailto:dmarc@lumen.example\"",
    "_sip._tcp 300 IN SRV 10 5 5060 sip.lumen.example.",
    "_https._tcp 300 IN SRV 10 10 443 web-prod-01.lumen.example.",
    "@ IN CAA 0 issue \"letsencrypt.org\"",
    "@ IN CAA 0 iodef \"mailto:security@lumen.example\"",
]


def zone_tab() -> str:
    lines = []
    for i, line in enumerate(ZONE_LINES, 1):
        cls = "zcomment" if line.startswith(";") else ("zsoa" if " SOA " in line else "")
        lines.append(f'<div class="zline {cls}"><span class="no">{i:02d}</span><span>{colorize_zone(line)}</span></div>')
    code = "".join(lines)
    return f'''{detail_head("zone")}{detail_tabs("zone")}
<div class="nx-zonegrid">
  <div class="nx-card nx-zonedoc">
    <div class="nx-zonetoolbar"><span class="ztitle">{ico("code")} lumen.example.zone <span class="nx-pill outline mono" style="height:19px;font-size:8.2px">READ ONLY</span></span><button class="btn sm">{ico("copy")} 复制全部</button><button class="btn sm">{ico("download")} 下载 .zone</button></div>
    <div class="nx-zonecode">{code}</div>
    <div class="nx-zonefoot"><span class="legend"><i></i> 上一次成功渲染的只读快照 · 排版示意，行数以 API 返回数组为准</span><span>包含 5 条 NS、SOA 与 14 条业务记录</span></div>
  </div>
  <aside class="nx-zside">
    <div class="nx-railbox nx-card">
      <h4>{ico("info")} 关于区域文件</h4>
      <p>这里展示的是 Linode DNS Manager <b>最近一次成功渲染</b>的 zone file。它适合排查解析问题、迁移前比对和留档。</p>
      <p>修改记录或域名设置后，区域文件会在下一次渲染完成时更新，可能存在短暂延迟；请以重新打开后的内容为准。</p>
    </div>
    <div class="nx-railbox nx-card">
      <h4>{ico("route")} 推荐变更流程</h4>
      <div class="nx-step"><span class="n">1</span><span>在「解析记录」中添加 / 修改记录，或在「域名设置」中调整 SOA 参数。</span></div>
      <div class="nx-step"><span class="n">2</span><span>保存后等待 DNS Manager 重新渲染。</span></div>
      <div class="nx-step"><span class="n">3</span><span>回到本页复制区域文件，核对记录顺序、TTL 与目标值。</span></div>
    </div>
    <div class="nx-railbox nx-card">
      <h4>{ico("shield")} 分享前注意</h4>
      <p>区域文件会暴露所有公网记录、SOA 邮箱和部分内部命名。<b>不要分享给不受信任的人</b>；本页不会显示域名 Token 或账户凭据。</p>
    </div>
  </aside>
</div>'''


# ====================================================================== record editor modal
def record_modal() -> str:
    types = [("A", "IPv4", True), ("AAAA", "IPv6", False), ("CNAME", "别名", False), ("MX", "邮件", False), ("TXT", "文本", False), ("NS", "名称服务器", False), ("SRV", "服务", False), ("CAA", "证书", False), ("PTR", "反向", False)]
    typeopt = "".join(f'<span class="nx-typeopt{" on" if on else ""}">{name}<small>{cap}</small></span>' for name, cap, on in types)
    return f'''<div class="nx-backdrop">
  <div class="nx-modal nx-record">
    <div class="nx-modal-hd">
      <span class="nx-modal-ic">{ico("plus")}</span>
      <div class="nx-modal-hcopy"><div class="nx-modal-eyebrow"><i></i> DOMAIN / NEW RECORD</div><h2>添加解析记录</h2><p>写入 <b>lumen.example</b> 的区域文件。保存后立即提交，公网传播时间取决于 TTL 与缓存。</p></div>
      <span class="nx-modal-close">{ico("x")}</span>
    </div>
    <div class="nx-modal-body">
      <div class="nx-typepick">{typeopt}</div>
      <div class="nx-typehint"><b>A · IPv4 地址记录</b> 将主机名解析到一个 IPv4 地址。<span class="cond">本类型字段：主机记录 · IPv4 地址 · TTL</span></div>
      <div class="nx-record-fields">
        <div class="nx-field"><label class="nx-label">主机记录 <span class="nx-optional">可选</span></label><div class="nx-suffixfield"><input value="www"><span class="sfx">.lumen.example</span></div><div class="nx-hint">FQDN 预览：<b>www.lumen.example</b> · 留空表示根域名（列表显示为 @）；CNAME 必须填写主机记录</div></div>
        <div class="nx-field"><label class="nx-label">目标 IPv4 地址 <span class="nx-req">*</span><span class="nx-fieldpick">{ico("globe", "xs")} 从 Reserved IP 填入</span></label><div class="nx-input focus"><input value="203.0.113.40"><span class="nx-tag green" style="height:20px;padding:0 6px;font-size:8.4px">Reserved IP</span></div><div class="nx-hint good">已匹配 Reserved IP <b>203.0.113.40</b>；入口与主机解耦，后续改绑无需改 DNS。</div></div>
        <div class="nx-field"><label class="nx-label">TTL <span class="nx-optional">可跟随域名默认</span></label><div class="nx-input"><input value="跟随域名默认（当前 1 小时）">{ico("chev")}</div><div class="nx-hint">选「跟随域名默认」时该记录随域名默认 TTL 变化；也可选 5 分钟 – 28 天显式覆盖。显式 TTL 不随域名默认变化。</div></div>
        <div class="nx-field"><div class="nx-hint" style="margin-top:27px;padding:7px 9px;border:1px dashed rgba(17,37,29,.12);border-radius:9px;background:rgba(247,250,248,.55)">{ico("info", "xs")} 当前域名已有 <b>14 条业务记录</b>；每个域名最多 12,000 条有效记录。切换类型后，仅显示并提交该类型需要的字段。</div></div>
      </div>
      <div class="nx-record-preview"><span class="pvhost">www.lumen.example</span><span class="pvtype">A</span><span class="pvarrow">→</span><span class="pvtarget">203.0.113.40</span><span class="pvnote">目标匹配 · Reserved IP</span></div>
    </div>
    <div class="nx-modal-ft">
      <div class="ftnote">保存即写入 DNS Manager；<b>不会修改其他记录</b>。切换记录类型时，无关字段将被清空且不会提交。</div>
      <button class="btn">取消</button>
      <button class="btn">保存并再添加</button>
      <button class="btn p">{ico("check")} 添加记录</button>
    </div>
  </div>
</div>'''


# ====================================================================== delete modal
def delete_modal() -> str:
    return f'''<div class="nx-backdrop">
  <div class="nx-modal nx-danger">
    <div class="nx-modal-hd">
      <span class="nx-modal-ic red">{ico("trash")}</span>
      <div class="nx-modal-hcopy"><div class="nx-modal-eyebrow"><i></i> DESTRUCTIVE ACTION / DELETE DOMAIN</div><h2>删除 lumen.example？</h2><p>域名会从 Linode DNS Manager 移除，全部解析记录一并删除，且无法恢复。</p></div>
      <span class="nx-modal-close">{ico("x")}</span>
    </div>
    <div class="nx-danger-body">
      <div class="nx-danger-ip">{ico("globe")} lumen.example <small>主域 · 活跃 · 14 条业务记录</small></div>
      <ul class="nx-danger-list">
        <li>{ico("alert")}<span><b>所有记录会被永久删除</b>：14 条业务记录与自动生成的 NS / SOA 一并移除，DNS 解析随即停止。</span></li>
        <li>{ico("alert")}<span>域名将从 Linode 的 nameserver 移除；<b>注册商处仍归你所有</b>，但需要重新创建并配置 NS 才能继续解析。</span></li>
        <li>{ico("alert")}<span>依赖该域名的网站、API、邮件与证书续期校验可能中断。域名本身<b>不会从注册商自动删除</b>。</span></li>
      </ul>
      <div class="nx-danger-note">建议先切换到「区域文件」复制现有 zone，确认流量已迁移后再删除。此操作不会影响其他域名或云主机。</div>
      <div class="nx-confirmfield"><label class="nx-label">输入完整域名以确认 <b>lumen.example</b></label><div class="nx-input"><input placeholder="lumen.example"></div><div class="nx-hint">需完整匹配域名（含点号）；匹配后删除按钮才会启用。</div></div>
    </div>
    <div class="nx-modal-ft">
      <div class="ftnote"><b>不可撤销。</b>删除请求成功后，该域名会从列表消失。</div>
      <button class="btn">取消</button>
      <button class="btn d solid" disabled>{ico("trash")} 永久删除域名</button>
    </div>
  </div>
</div>'''


# ====================================================================== create page
def create_tabs(active: str) -> str:
    items = [("master", "plus", "新建主域", "MASTER"), ("slave", "route", "创建从域", "SLAVE"), ("import", "download", "从 AXFR 导入", "IMPORT")]
    out = []
    for key, icn, label, tiny in items:
        out.append(f'<span class="nx-createtab{" on" if key == active else ""}">{ico(icn)} {label} <span class="tiny">{tiny}</span></span>')
    return '<div class="nx-create-tabs">' + "".join(out) + "</div>"


def create_domain_content() -> str:
    return f'''<main class="nx-main"><div class="nx-inner">
  <div class="nx-head">
    <div class="nx-headcopy">{crumb([("域名", False), ("新增域名", True)])}<h1>新增域名</h1><p class="nx-headsub">创建一个 Linode DNS Manager 权威域名 <span class="sep"></span> 先在面板创建，再到注册商处把 NS 指向 Linode</p></div>
    <div class="nx-headright"><div class="nx-sync"><i></i> 草稿 · 未提交</div><div class="nx-headactions"><button class="btn">取消</button></div></div>
  </div>
  {create_tabs("master")}
  <div class="nx-workgrid">
    <div class="nx-workleft">
      <div class="nx-worksec">
        <div class="nx-worksechd"><span class="nx-stepno">01</span><h2>归属与域名</h2><span class="desc">填写你拥有并准备委托给 Linode 的根域名</span><span class="right">创建后域名不可更改</span></div>
        <div class="nx-formgrid">
          <div class="nx-field"><label class="nx-label">归属账号 <span class="nx-req">*</span></label>{account_cards("prod", DOMAIN_SCOPE, {"global"})}<div class="nx-hint">只读账号（海外业务）没有 domains:read_write，不能创建或编辑域名，但仍可查看。</div></div>
          <div class="nx-field"><label class="nx-label">根域名 <span class="nx-req">*</span><span class="nx-count">15 / 253</span></label><div class="nx-input focus"><input value="gateway.example"><span class="caret"></span><span class="suffix">AUTHORITATIVE</span></div><div class="nx-hint">只填写根域名（例：<b>example.com</b>）；不要带协议、路径、端口或 www。域名全局唯一，由 Linode API 在提交时校验。</div>
            <div class="nx-domain-preview">{ico("globe", "xs")} 示例记录 <span class="pv">www.gateway.example</span> <span class="arrow">→</span> <span class="nx-tag neutral" style="height:18px;font-size:8.3px">待添加 A 记录</span></div>
          </div>
        </div>
      </div>

      <div class="nx-worksec">
        <div class="nx-worksechd"><span class="nx-stepno">02</span><h2>SOA 与缓存参数</h2><span class="desc">主域必须提供 SOA 邮箱；TTL 与计时使用 API 的合法档位</span><span class="right">可在创建后调整</span></div>
        <div class="nx-formgrid nx-grid3">
          <div class="nx-field nx-span2"><label class="nx-label">SOA 邮箱 <span class="nx-req">*</span></label><div class="nx-input"><input value="hostmaster@gateway.example"></div><div class="nx-hint">Start of Authority 邮箱，用于接收 DNS 相关通知；不会自动创建邮箱。</div></div>
          <div class="nx-field"><label class="nx-label">默认 TTL <span class="nx-req">*</span></label><div class="nx-input"><input value="24 小时 (86400s)">{ico("chev")}</div><div class="nx-hint">0 等价 86400s；未单独指定 TTL 的记录跟随此值</div></div>
          <div class="nx-field"><label class="nx-label">Refresh 间隔</label><div class="nx-input"><input value="4 小时 (14400s)">{ico("chev")}</div></div>
          <div class="nx-field"><label class="nx-label">Retry 间隔</label><div class="nx-input"><input value="4 小时 (14400s)">{ico("chev")}</div></div>
          <div class="nx-field"><label class="nx-label">Expire 过期时间</label><div class="nx-input"><input value="14 天 (1209600s)">{ico("chev")}</div></div>
        </div>
        <div class="nx-formgrid nx-grid2" style="margin-top:10px">
          <div class="nx-field"><label class="nx-label">描述 <span class="nx-optional">可选</span><span class="nx-count">25 / 253</span></label><div class="nx-input"><input value="Gateway public entry zone"></div></div>
          <div class="nx-field"><label class="nx-label">标签 <span class="nx-optional">可选</span></label><div class="nx-tagbox" style="min-height:41px"><span class="nx-tag neutral">gateway <i>×</i></span><span class="nx-tag neutral">web <i>×</i></span><span class="nx-tag add">{ico("plus", "xs")} 添加标签</span></div></div>
        </div>
        <div class="nx-advbox">{ico("shield")}<span><b>高级 · 区域传送（AXFR）</b>：白名单未配置，保持为空最安全。</span><span class="right">配置白名单 {ico("chev")}</span></div>
      </div>

      <div class="nx-worksec" style="padding-bottom:12px">
        <div class="nx-worksechd"><span class="nx-stepno">03</span><h2>上线前检查</h2><span class="desc">创建域名后按顺序完成，解析才会在公网生效</span><span class="right">3 步</span></div>
        <div class="nx-life" style="grid-template-columns: repeat(3, minmax(0, 1fr)); margin-top: 8px">
          <div class="nx-lifestep current"><span class="stepno">01</span><b>创建权威域名</b><p>确认账号、根域名与 SOA 参数；成功后进入域名详情。</p></div>
          <div class="nx-lifestep"><span class="stepno">02</span><b>添加业务记录</b><p>至少添加 A / AAAA / CNAME 等入口记录；NS / SOA 由系统生成。</p></div>
          <div class="nx-lifestep"><span class="stepno">03</span><b>注册商 NS 委托</b><p>将 NS 指向 Linode 的 5 个 nameserver；委托与缓存生效后才可公网解析。</p></div>
        </div>
      </div>
    </div>

    <aside class="nx-workrail">
      <div class="nx-summary">
        <div class="nx-summary-hd"><span>{ico("spark")} 本次创建</span><span class="nx-pill outline">主域 · 权威</span></div>
        <div class="nx-summary-domain"><b>gateway.example</b><span class="nx-pill ok"><i></i>active</span></div>
        <div class="nx-summary-sub"><span class="nx-tag neutral">gateway</span><span class="nx-tag neutral">web</span></div>
        <div class="nx-summary-lines">
          <div class="nx-summary-line"><span>归属账号</span><b>生产账号</b></div>
          <div class="nx-summary-line"><span>类型</span><b>主域 · master</b></div>
          <div class="nx-summary-line"><span>SOA 邮箱</span><b class="mono">hostmaster@gateway.example</b></div>
          <div class="nx-summary-line"><span>默认 TTL</span><b>24 小时 (86400s)</b></div>
          <div class="nx-summary-line"><span>状态</span><b>active · 立即渲染</b></div>
        </div>
        <div class="nx-summary-block"><h4>{ico("network")} Linode nameserver</h4><p>创建后，把注册商的 NS 指向以下 5 个 nameserver：</p>{ns_list()}<p style="margin-top:6px">NS 委托需在注册商处手动完成，Linode 不会自动切换。</p></div>
        <div class="nx-summary-block"><h4>{ico("route")} 创建后下一步</h4><p><b>1</b> 进入域名详情 → <b>2</b> 添加 A / CNAME 等解析记录 → <b>3</b> 在注册商处设置 NS。DNS Manager 创建域名后会生成 SOA / NS 基础记录。</p></div>
        <div class="nx-summary-block"><h4>{ico("lock")} 创建后不可更改</h4><p>归属账号、根域名、域名类型会锁定。SOA 邮箱、TTL、标签与描述仍可在「域名设置」中调整。</p></div>
        <div class="nx-summary-cta"><button class="btn p">{ico("globe")} 创建域名</button></div>
        <div class="nx-summary-foot">创建成功后将进入域名详情；<b>创建失败不会产生半成品域名</b>。</div>
      </div>
    </aside>
  </div>
</div></main>'''


# ====================================================================== import page
def import_domain_content() -> str:
    return f'''<main class="nx-main"><div class="nx-inner">
  <div class="nx-head">
    <div class="nx-headcopy">{crumb([("域名", False), ("从 AXFR 导入", True)])}<h1>从 AXFR 导入域名</h1><p class="nx-headsub">从远端 nameserver 拉取完整区域文件并由 Linode DNS Manager 接管 <span class="sep"></span> 导入后生成一个主域</p></div>
    <div class="nx-headright"><div class="nx-sync"><i></i> 草稿 · 未提交</div><div class="nx-headactions"><button class="btn">取消</button></div></div>
  </div>
  {create_tabs("import")}
  <div class="nx-workgrid">
    <div class="nx-workleft">
      <div class="nx-worksec">
        <div class="nx-worksechd"><span class="nx-stepno">01</span><h2>归属与导入来源</h2><span class="desc">远端 nameserver 必须允许 Linode 发起 AXFR 区域传送</span><span class="right">导入后域名由 Linode 托管</span></div>
        <div class="nx-formgrid">
          <div class="nx-field"><label class="nx-label">归属账号 <span class="nx-req">*</span></label>{account_cards("prod", DOMAIN_SCOPE, {"global"})}<div class="nx-hint">需要 domains:read_write 及 domain_admin 角色；普通 Token scope 满足也可能被角色拒绝。</div></div>
          <div class="nx-formgrid nx-grid2">
            <div class="nx-field"><label class="nx-label">根域名 <span class="nx-req">*</span></label><div class="nx-input focus"><input value="imported.example"><span class="caret"></span><span class="suffix">ROOT ZONE</span></div><div class="nx-hint">必须是远端 nameserver 上存在的完整区域；不要带协议或路径。</div></div>
            <div class="nx-field"><label class="nx-label">远端主名称服务器 <span class="nx-req">*</span></label><div class="nx-input"><input value="ns1.provider.example"></div><div class="nx-hint">示例：<b>ns1.provider.example</b>；Linode 会向它发起 AXFR 查询。</div></div>
          </div>
        </div>
      </div>

      <div class="nx-worksec">
        <div class="nx-worksechd"><span class="nx-stepno">02</span><h2>AXFR 放行要求</h2><span class="desc">请先在远端 nameserver 的安全策略 / ACL 中加入以下来源 IP</span><span class="right">TCP 53 · AXFR</span></div>
        <div class="nx-importsource">{ico("network")}<div class="txt"><b>Linode DNS Manager 的 AXFR 来源地址</b><p>远端服务器需要允许这些 IP 发起 TCP/53 的 AXFR 请求；否则导入会被拒绝，并在表单中显示上游原因。</p></div></div>
        <div class="nx-ipwhitelist">
          <span>{ico("copy", "xs")} 96.126.114.97</span><span>{ico("copy", "xs")} 96.126.114.98</span><span>{ico("copy", "xs")} 2600:3c00::5e</span><span>{ico("copy", "xs")} 2600:3c00::5f</span>
        </div>
        <div class="nx-awwarning">{ico("alert")}<span>AXFR 会把完整区域内容暴露给获准来源。如果无法修改远端 ACL，请改为手动新建主域并逐条添加记录。</span></div>
      </div>

      <div class="nx-worksec">
        <div class="nx-worksechd"><span class="nx-stepno">03</span><h2>导入后会发生什么</h2><span class="desc">操作是同步等待的；大区域可能需要更久</span><span class="right">1 个主域 + 远端记录</span></div>
        <div class="nx-importsource" style="background:#f4faf6;border-color:rgba(28,148,107,.13)">{ico("check")}<div class="txt"><b>导入成功后</b><p>进入域名详情查看导入的记录；SOA / NS 由 Linode 规范化生成，其他记录按远端区域文件复制。域名初始状态为 active。</p></div></div>
        <div class="nx-advbox">{ico("info")}<span><b>若导入失败：</b>保留当前表单和已填字段，不创建域名；错误会就地显示（例如远端拒绝 AXFR、域名已存在、NS 无响应）。</span></div>
      </div>
      <div class="nx-worksec" style="padding:11px 16px 12px">
        <div class="nx-worksechd" style="margin-bottom:8px"><span class="nx-stepno">04</span><h2>无法开启 AXFR？</h2><span class="desc">改用「新建主域」手动录入记录</span><span class="right">替代路径</span></div>
        <div class="nx-advbox" style="margin-top:0">{ico("route")}<span><b>手动新建主域</b>不需要远端放行 AXFR；创建后在「解析记录」中逐条添加 A / AAAA / CNAME / MX / TXT 等记录。适合无法修改远端 ACL 或只需要少量记录的场景。</span></div>
      </div>
    </div>

    <aside class="nx-workrail">
      <div class="nx-summary">
        <div class="nx-summary-hd"><span>{ico("spark")} 本次导入</span><span class="nx-pill outline">AXFR</span></div>
        <div class="nx-summary-domain"><b>imported.example</b><span class="nx-pill ok"><i></i>主域</span></div>
        <div class="nx-summary-sub"><span class="nx-tag neutral">待同步</span><span class="nx-tag neutral">取自远端</span></div>
        <div class="nx-summary-lines">
          <div class="nx-summary-line"><span>归属账号</span><b>生产账号</b></div>
          <div class="nx-summary-line"><span>导入来源</span><b class="mono">ns1.provider.example</b></div>
          <div class="nx-summary-line"><span>传输方式</span><b>AXFR · TCP 53</b></div>
          <div class="nx-summary-line"><span>结果类型</span><b>主域 · master</b></div>
          <div class="nx-summary-line"><span>初始状态</span><b>活跃 · active</b></div>
        </div>
        <div class="nx-summary-block"><h4>{ico("shield")} 开始前确认</h4><p><b>1</b> 远端已放行 Linode 的 4 个 AXFR 来源 IP；<b>2</b> 域名尚未存在于 Linode 平台（全局唯一）；<b>3</b> 你拥有该区域的管理权限。</p></div>
        <div class="nx-summary-block"><h4>{ico("network")} 导入后仍需</h4><p>把注册商 NS 指向 Linode nameserver。导入只接管区域文件，不会更改注册商的 NS 委托。</p></div>
        <div class="nx-summary-block"><h4>{ico("route")} 适合 / 不适合</h4><p><b>适合：</b>已有可导出的区域文件，想快速迁移全部记录。<br><b>不适合：</b>远端禁止 AXFR、或需要保留 Linode 不支持的记录类型；此时请手动新建主域。</p></div>
        <div class="nx-alertline">{ico("alert")}<span><b>导入不会覆盖已有域名。</b>若域名已存在，API 会返回冲突错误，表单保持不动。</span></div>
        <div class="nx-summary-cta"><button class="btn p">{ico("download")} 开始导入</button></div>
        <div class="nx-summary-foot">导入请求会等待远端响应；请勿在提交中重复点击。</div>
      </div>
    </aside>
  </div>
</div></main>'''


# ====================================================================== exports
def html_domains_list() -> str:
    return domains_list_content()


def _wrap(inner: str) -> str:
    return f'<main class="nx-main"><div class="nx-inner">{inner}</div></main>'


def html_detail_records() -> str:
    return _wrap(records_tab())


def html_detail_settings() -> str:
    return _wrap(settings_tab())


def html_detail_zone() -> str:
    return _wrap(zone_tab())


def html_create() -> str:
    return create_domain_content()


def html_import() -> str:
    return import_domain_content()


def html_record_modal() -> tuple[str, str]:
    return records_tab(), record_modal()


def html_delete_modal() -> tuple[str, str]:
    return records_tab(), delete_modal()
