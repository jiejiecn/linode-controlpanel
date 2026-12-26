#!/usr/bin/env python3
"""Reserved IP screens: list, reserve, detail, assign, release confirmation."""
from __future__ import annotations

from build_common import (
    ACCOUNTS, ACCOUNT_BY_KEY, IPS_SCOPE, RESERVED, NS_HOSTS,
    ico, crumb, tag, tags, account_cards, ns_list,
)

PRICE = 0.0068
MONTHLY = round(PRICE * 730, 2)
TOTAL_MONTHLY = round(PRICE * 730 * len(RESERVED), 2)


def entity_bits(r: dict) -> str:
    e = r.get("entity")
    if not e:
        return f'<span class="nx-unbound">{ico("route", "s")} 未绑定</span>'
    if e["type"] == "linode":
        return (
            f'<span class="nx-entity"><span class="nx-entityico">{ico("server")}</span>'
            f'<span class="nx-entitycopy"><b>{e["name"]}</b><small>Linode · #{e["id"]}</small></span></span>'
        )
    if e["type"] == "nodebalancer":
        return (
            f'<span class="nx-entity"><span class="nx-entityico lb">{ico("lb")}</span>'
            f'<span class="nx-entitycopy"><b>{e["name"]}</b><small>NodeBalancer · #{e["id"]}</small></span></span>'
        )
    return f'<span class="nx-unbound">{ico("route", "s")} {e["name"]}</span>'


def row_actions(r: dict) -> str:
    ro = IPS_SCOPE[r["account"]] != "ips:read_write"
    if ro:
        return (
            f'<div class="nx-rowactions"><span class="nx-mini ro">{ico("lock")} 只读</span>'
            f'<span class="nx-chevbox">{ico("chevright")}</span></div>'
        )
    e = r.get("entity")
    if not e:
        main = f'<span class="nx-mini primary">{ico("plus")} 分配</span>'
    elif e["type"] == "linode":
        main = f'<span class="nx-mini">{ico("route")} 改绑</span>'
    else:
        main = ""
    return f'<div class="nx-rowactions">{main}<span class="nx-chevbox">{ico("chevright")}</span></div>'


def reserved_row(r: dict) -> str:
    tags_html = "".join(f'<span class="nx-tag">{t}</span>' for t in r["tags"])
    rdns = (
        f'<span class="nx-rdns">{r["rdns"]}<small>自定义 PTR</small></span>'
        if r["rdns"] else f'<span class="nx-rdns none">—</span>'
    )
    return (
        f'<div class="nx-resgrid nx-row">'
        f'<div class="nx-addrwrap"><div class="nx-addrline"><span class="nx-addr">{r["address"]}</span>'
        f'<span class="nx-copy">{ico("copy", "xs")}</span></div><div class="nx-addrsub">{tags_html}</div></div>'
        f'<div class="nx-region"><b>{r["region"]}</b><small>{r["rid"]}</small></div>'
        f'<div>{entity_bits(r)}</div>'
        f'<div class="nx-gw"><b>{r["gw"]}</b><small>{r["mask"]} · /{r["prefix"]}</small></div>'
        f'<div>{rdns}</div>'
        f'{row_actions(r)}'
        f'</div>'
    )


def reserved_groups() -> str:
    out = []
    for a in ACCOUNTS:
        rows = [r for r in RESERVED if r["account"] == a["key"]]
        if not rows:
            continue
        ro = IPS_SCOPE[a["key"]] != "ips:read_write"
        if ro:
            scope_pill = f'<span class="nx-pill lock">{ico("lock", "xs")} 只读</span>'
            gr = f'{ico("lock", "xs")} 写操作已禁用'
            group_cls = "nx-group ro"
        else:
            scope_pill = '<span class="nx-pill ok">可写</span>'
            gr = f'预计 <b>${round(len(rows) * PRICE * 730, 2):.2f}/月</b>'
            group_cls = "nx-group"
        assigned = sum(1 for r in rows if r["entity"])
        out.append(
            f'<div class="{group_cls}">'
            f'<div class="nx-group-hd"><span class="nx-avatar {a["avatar"]}">{a["initial"]}</span>'
            f'<span class="nx-group-name">{a["name"]}</span><span class="nx-group-mail">{a["mail"]}</span>{scope_pill}'
            f'<span class="nx-group-count">{len(rows)} 个地址 · {assigned} 个已绑定</span>'
            f'<span class="nx-group-right">{gr}</span></div>'
            f'<div class="nx-resgrid nx-reshead"><span>RESERVED IP / 标签</span><span>区域</span><span>绑定对象</span>'
            f'<span>网关 / 掩码</span><span>RDNS</span><span style="text-align:right">操作</span></div>'
            + "".join(reserved_row(r) for r in rows) + '</div>'
        )
    return "".join(out)


def reserved_stats() -> str:
    return f'''<div class="nx-stats">
  <div class="nx-stat">
    <div class="nx-stat-top"><span class="nx-stat-ic">{ico("globe")}</span>Reserved IP</div>
    <div class="nx-stat-val">7 <small>个</small></div>
    <div class="nx-stat-sub"><b>3 个账号</b> · 3 个地域 · 全部为公网 IPv4</div>
    <div class="nx-bar"><i style="width:76%"></i></div>
  </div>
  <div class="nx-stat">
    <div class="nx-stat-top"><span class="nx-stat-ic">{ico("route")}</span>已绑定</div>
    <div class="nx-stat-val">4 <small>个</small></div>
    <div class="nx-stat-sub"><b>2 个 Linode</b> · 2 个 NodeBalancer</div>
    <div class="nx-bar"><i style="width:57%"></i></div>
  </div>
  <div class="nx-stat">
    <div class="nx-stat-top"><span class="nx-stat-ic">{ico("plus")}</span>待分配</div>
    <div class="nx-stat-val">3 <small>个</small></div>
    <div class="nx-stat-sub">未绑定也计费 · 其中 1 个来自只读账号</div>
    <div class="nx-bar"><i class="orange" style="width:43%"></i></div>
  </div>
  <div class="nx-stat money">
    <div class="nx-stat-top"><span class="nx-stat-ic">{ico("wallet")}</span>预计月费</div>
    <div class="nx-stat-val">≈ ${TOTAL_MONTHLY:.2f}</div>
    <div class="nx-stat-sub">7 × <b>$0.0068/小时</b> × 730h 估算</div>
    <div class="nx-bar"><i class="blue" style="width:100%"></i></div>
  </div>
</div>'''


def reserved_list_content() -> str:
    return f'''<main class="nx-main"><div class="nx-inner">
  <div class="nx-head">
    <div class="nx-headcopy">
      {crumb([("Reserved IP", True)])}
      <h1>Reserved IP</h1>
      <p class="nx-headsub">独立的公网 IPv4 入口，与资源生命周期解耦 <span class="sep"></span> 可跨 Linode / NodeBalancer 保留与分配 <span class="sep"></span> 未绑定同样计费</p>
    </div>
    <div class="nx-headright">
      <div class="nx-sync"><i></i> 已同步 · 22:18:04</div>
      <div class="nx-headactions">
        <button class="nx-icbtn" title="刷新">{ico("refresh")}</button>
        <button class="btn">{ico("route")} 转换现有 IP</button>
        <button class="btn p">{ico("plus")} 保留 IPv4 地址</button>
      </div>
    </div>
  </div>
  {reserved_stats()}
  <div class="nx-toolbar">
    <div class="nx-toolbar-left">
      <div class="nx-tabs">
        <span class="nx-tab on">全部 <span class="cnt">7</span></span>
        <span class="nx-tab">已绑定 <span class="cnt">4</span></span>
        <span class="nx-tab">待分配 <span class="cnt">3</span></span>
      </div>
      <span class="nx-helper">一个地址只能绑定同区域的资源</span>
    </div>
    <div class="nx-toolbar-right">
      <span class="nx-autoref"><span class="nx-switch"><i></i></span> 每 30 秒自动刷新</span>
      <span class="nx-select">{ico("pin")} 全部地域 {ico("chev")}</span>
    </div>
  </div>
  {reserved_groups()}
  <div class="nx-listnote">{ico("info")} 共 <b>7</b> 个地址 · 由 <b>3</b> 个账号聚合 · 月费为按 <b>$0.0068/小时 × 730h</b> 的估算，最终以 Linode 账单为准</div>
</div></main>'''


# ---------------------------------------------------------------- reserve modal
def region_card(name: str, rid: str, cc: str, on: bool = False) -> str:
    return (
        f'<div class="nx-regioncard {"on" if on else ""}"><span class="flag">{cc}</span>'
        f'<span><b>{name}</b><small>{rid}</small></span><span class="ric">{ico("check", "xs")}</span></div>'
    )


def reserve_modal() -> str:
    regions = [
        ("Singapore 2", "sg-sin-2", "SG", True), ("Osaka", "jp-osa", "JP", False), ("Sydney", "ap-southeast", "AU", False),
        ("Frankfurt", "eu-central", "DE", False), ("Newark", "us-east", "US", False), ("Fremont", "us-west", "US", False),
    ]
    return f'''<div class="nx-backdrop">
  <div class="nx-modal nx-reserve">
    <div class="nx-modal-hd">
      <span class="nx-modal-ic">{ico("globe")}</span>
      <div class="nx-modal-hcopy">
        <div class="nx-modal-eyebrow"><i></i> RESERVED IP / NEW RESERVATION</div>
        <h2>保留一个公网 IPv4</h2>
        <p>地址会立即保留在你的账号下；保留后即可分配给同区域的 Linode，未绑定时也会按小时计费。</p>
      </div>
      <span class="nx-modal-close">{ico("x")}</span>
    </div>
    <div class="nx-modal-body">
      <div class="nx-modaltabs">
        <span class="nx-modaltab on">{ico("plus")} 保留新地址 <span class="tiny">NEW</span></span>
        <span class="nx-modaltab">{ico("route")} 转换现有公网 IPv4 <span class="tiny">EXISTING</span></span>
      </div>
      <div class="nx-rescols">
        <div class="nx-resmain">
          <div class="nx-ressec">
            <div class="nx-ressec-hd"><span class="nx-stepno">01</span><h3>归属账号</h3><span class="sidehint">地址与账号绑定，不可转移</span></div>
            {account_cards("prod", IPS_SCOPE, {"global"})}
            <div class="nx-hint">只读账号（<b>海外业务</b>）没有 <span class="nx-tag neutral">ips:read_write</span>，不能发起保留；仍可在列表查看该账号的地址。</div>
          </div>
          <div class="nx-ressec">
            <div class="nx-ressec-hd"><span class="nx-stepno">02</span><h3>保留区域</h3><span class="sidehint">创建后不可更改 · 只能绑定同区域资源</span></div>
            <div class="nx-region-grid">
              {"".join(region_card(*r) for r in regions)}
            </div>
            <div class="nx-hint">地址从所选地域的公网池分配；与现有资源是否同区域不会影响价格。需要覆盖多个地域时，请分别保留。</div>
          </div>
          <div class="nx-ressec">
            <div class="nx-ressec-hd"><span class="nx-stepno">03</span><h3>标签</h3><span class="sidehint">可选 · 仅用于检索与分组</span></div>
            <div class="nx-tagbox">{tag("edge")}{tag("web")}{tag("cutover")}<span class="nx-tag add">{ico("plus", "xs")} 添加标签</span></div>
            <div class="nx-hint">Reserved IP 没有名称 / 描述字段；用标签整理地址，便于在列表中检索与分组。</div>
          </div>
        </div>
        <aside class="nx-resside">
          <div class="nx-res-sidetitle">{ico("spark")} 保留后</div>
          <div class="nx-res-preview"><div class="addrph">203.0.113.x<small>公网 IPv4 · 成功响应返回具体地址</small></div></div>
          <div style="margin-top:7px">
            <div class="nx-res-fact"><span>归属账号</span><b>生产账号</b></div>
            <div class="nx-res-fact"><span>区域</span><b>Singapore 2 <small style="color:#8da194;font-family:var(--nx-mono);font-size:8.6px">sg-sin-2</small></b></div>
            <div class="nx-res-fact"><span>初始绑定</span><b>未绑定</b></div>
            <div class="nx-res-fact"><span>计费方式</span><b class="mono">$0.0068 / 小时</b></div>
          </div>
          <div class="nx-price">
            <div class="prmain"><b>≈ ${MONTHLY:.2f}</b><span>/ 个 / 月（估算）</span></div>
            <small>按 $0.0068/小时 × 730h 估算；未绑定同样计费，释放后立即停止。</small>
          </div>
          <div class="nx-alertline">{ico("alert")}<span><b>区域创建后不可更改。</b>删除绑定资源不会释放地址；只有「释放」会停止保留（已绑定时转为临时 IP）。</span></div>
          <div class="nx-alertline green">{ico("check")}<span>保留成功后可在列表与详情立即分配；无需等待资源创建或重启。</span></div>
        </aside>
      </div>
    </div>
    <div class="nx-modal-ft">
      <div class="ftnote">保留成功后立即开始计费；未绑定时仍会保留在你的账号中。<b>Reserved IP 只能保留公网 IPv4。</b></div>
      <button class="btn">取消</button>
      <button class="btn p">{ico("globe")} 保留 IPv4 地址</button>
    </div>
  </div>
</div>'''


# ---------------------------------------------------------------- detail page
def reserved_detail_content() -> str:
    return f'''<main class="nx-main"><div class="nx-inner">
  <div class="nx-head">
    <div class="nx-headcopy">
      {crumb([("Reserved IP", False), ("203.0.113.40", True)])}
      <h1><span class="mono-title">203.0.113.40</span><span class="nx-copy" style="width:24px;height:24px">{ico("copy", "s")}</span><span class="nx-pill ok"><i></i>已绑定 · Linode</span><span class="nx-pill outline">公网 IPv4</span></h1>
      <p class="nx-headsub">Reserved IP <span class="sep"></span> 生产账号 <span class="sep"></span> Singapore 2 (sg-sin-2) <span class="sep"></span> 保留地址独立于资源生命周期</p>
    </div>
    <div class="nx-headright">
      <div class="nx-sync"><i></i> 已同步 · 22:18:04</div>
      <div class="nx-headactions">
        <button class="nx-icbtn" title="刷新">{ico("refresh")}</button>
        <button class="btn d">{ico("trash")} 释放</button>
        <button class="btn p">{ico("route")} 改绑到 Linode</button>
      </div>
    </div>
  </div>
  <div class="nx-detailgrid">
    <div class="nx-detailleft">
      <div class="nx-card nx-card-pad">
        <div class="nx-card-hd">
          <div><h2 class="nx-card-title">{ico("route")} 当前绑定</h2><p class="nx-card-desc">该地址现在是 web-prod-01 的固定公网入口，可以在同区域内改绑到其他 Linode。</p></div>
          <span class="nx-pill ok"><i></i>已绑定</span>
        </div>
        <div class="nx-topology">
          <div class="nx-topo-addr"><b>203.0.113.40</b><small>RESERVED IPv4</small></div>
          <div class="nx-topo-arrow"><i></i>{ico("arrowright")}</div>
          <div class="nx-topo-target"><span class="nx-entityico">{ico("server")}</span><span class="nx-entitycopy"><b>web-prod-01</b><small>Linode · #48219371 · sg-sin-2</small></span></div>
          <div class="nx-topo-actions"><button class="btn">{ico("external")} 查看主机</button><button class="btn p">{ico("route")} 改绑</button></div>
        </div>
        <div class="nx-sectionnote">{ico("info")} <span><b>改绑会立即生效：</b>web-prod-01 将失去 203.0.113.40，新 Linode 必须位于 sg-sin-2；请先对齐 DNS、防火墙白名单与健康检查。</span></div>
      </div>

      <div class="nx-card nx-card-pad">
        <div class="nx-card-hd">
          <div><h2 class="nx-card-title">{ico("globecheck")} 反向 DNS (RDNS)</h2><p class="nx-card-desc">给公网 IPv4 配置 PTR 记录；与标签分开保存，互不影响。</p></div>
          <span class="nx-pill ok"><i></i>可编辑</span>
        </div>
        <div class="nx-rdnsbox">
          <div class="nx-input focus"><input value="web.example.org"><span class="caret"></span></div>
          <button class="btn p">保存 RDNS</button>
        </div>
        <div class="nx-hint">保存后立即更新反向解析；清空并保存会恢复 Linode 默认 RDNS（<span class="nx-rdns none" style="display:inline;font-size:9.6px">ip.linodeusercontent.com</span>）。未绑定、NodeBalancer 或 NAT Gateway 绑定地址不可编辑 RDNS。</div>
      </div>

      <div class="nx-card nx-card-pad">
        <div class="nx-card-hd">
          <div><h2 class="nx-card-title">{ico("tag")} 标签</h2><p class="nx-card-desc">用标签标记用途、环境或负责人；标签不参与路由，只用于检索和列表分组。</p></div>
          <button class="btn sm">{ico("check")} 保存标签</button>
        </div>
        <div class="nx-tagbox" style="margin-top:8px">
          <span class="nx-tag">web <i>×</i></span><span class="nx-tag">frontend <i>×</i></span><span class="nx-tag add">{ico("plus", "xs")} 添加标签</span>
        </div>
        <div class="nx-hint">保存时整组替换当前标签；不会影响绑定对象、区域或 RDNS。</div>
      </div>

      <div class="nx-card nx-card-pad">
        <div class="nx-card-hd">
          <div><h2 class="nx-card-title">{ico("route")} 生命周期</h2><p class="nx-card-desc">地址归账号所有，不跟随 Linode 的创建或删除而自动消失。</p></div>
          <span class="nx-pill outline"><i></i>当前：已绑定</span>
        </div>
        <div class="nx-life">
          <div class="nx-lifestep done"><span class="stepno">{ico("check", "xs")}</span><b>保留地址</b><p>从地域公网池保留 IPv4；未绑定也按小时计费。</p></div>
          <div class="nx-lifestep current"><span class="stepno">02</span><b>分配 / 改绑</b><p>绑定到同区域 Linode；旧主机立即失去该地址。</p></div>
          <div class="nx-lifestep"><span class="stepno">03</span><b>资源变化</b><p>删除 Linode 不会释放地址；会回到未绑定并继续保留。</p></div>
          <div class="nx-lifestep"><span class="stepno">04</span><b>释放</b><p>停止计费并取消保留；已绑定时转为临时 IP，未绑定时立即回池。</p></div>
        </div>
        <div class="nx-life-note">{ico("info")} <span>NodeBalancer 需在创建时选择 Reserved IP；NAT Gateway 在其自身地址流程中附加地址；本页只支持 Linode 的分配与改绑。当前地址绑定到 Linode，因此可改绑。</span></div>
      </div>
    </div>

    <aside class="nx-detailrail">
      <div class="nx-card nx-railbox">
        <div class="nx-railtitle">{ico("pin")} 地址属性</div>
        <div class="nx-kv">
          <div class="nx-kvrow"><span class="k">区域</span><span class="v">Singapore 2 <small>sg-sin-2</small></span></div>
          <div class="nx-kvrow"><span class="k">网关</span><span class="v mono">203.0.113.1</span></div>
          <div class="nx-kvrow"><span class="k">子网掩码</span><span class="v mono">255.255.255.0 <small>/24</small></span></div>
          <div class="nx-kvrow"><span class="k">类型</span><span class="v">公网 IPv4 <small>public · reserved</small></span></div>
          <div class="nx-kvrow"><span class="k">所属账号</span><span class="v">生产账号 <small>prod-admin@example.com</small></span></div>
          <div class="nx-kvrow"><span class="k">当前绑定</span><span class="v">web-prod-01 <small>Linode · #48219371</small></span></div>
          <div class="nx-kvrow"><span class="k">保留状态</span><span class="v"><span class="nx-pill ok" style="height:19px;font-size:8.6px"><i></i>Reserved</span></span></div>
        </div>
      </div>

      <div class="nx-card nx-railbox">
        <div class="nx-railtitle">{ico("wallet")} 计费</div>
        <div class="nx-bill"><b>$0.0068</b><span>/ 小时 · 按地址计费</span></div>
        <div class="nx-billline"><span>估算月费（730h）</span><b>≈ ${MONTHLY:.2f}</b></div>
        <div class="nx-billline"><span>已绑定是否影响计费</span><b>否，始终计费</b></div>
        <div class="nx-billline"><span>释放后</span><b>立即停止计费</b></div>
      </div>

      <div class="nx-card nx-railbox danger">
        <div class="nx-railtitle">{ico("alert")} 释放地址</div>
        <p>释放后立即停止计费并取消保留。已绑定 Linode 时地址会转为临时 IP，仍保留在主机上；之后删除该主机时会被回收。</p>
        <button class="btn d" style="width:100%;justify-content:center">{ico("trash")} 释放 Reserved IP</button>
      </div>
    </aside>
  </div>
</div></main>'''


# ---------------------------------------------------------------- assign modal
def linode_card(name: str, id_: int, spec: str, ip: str, on: bool = False, tagtext: str = "运行中") -> str:
    return f'''<div class="nx-linodecard {"on" if on else ""}">
  <span class="nx-radio {"on" if on else ""}">{ico("check", "xs")}</span>
  <span class="lico">{ico("server")}</span>
  <span class="licopy"><b>{name}</b><small>Linode #{id_} · {spec} · {tagtext}</small></span>
  <span class="liright"><small>当前公网 IPv4</small><span class="tag">{ip}</span></span>
</div>'''


def assign_modal() -> str:
    cards = "".join([
        linode_card("web-prod-02", 48219372, "2 vCPU · 4 GB", "203.0.113.20", True),
        linode_card("worker-prod-01", 48219375, "4 vCPU · 8 GB", "203.0.113.21"),
        linode_card("batch-prod-01", 48219376, "2 vCPU · 4 GB", "203.0.113.22"),
    ])
    return f'''<div class="nx-backdrop">
  <div class="nx-modal nx-assign">
    <div class="nx-modal-hd">
      <span class="nx-modal-ic orange">{ico("route")}</span>
      <div class="nx-modal-hcopy">
        <div class="nx-modal-eyebrow"><i></i> RESERVED IP / ASSIGN</div>
        <h2>分配到 Linode</h2>
        <p>选择 sg-sin-2 内的目标 Linode。提交后地址立即绑定到该主机的一个公网接口，原有绑定关系随之更新。</p>
      </div>
      <span class="nx-modal-close">{ico("x")}</span>
    </div>
    <div class="nx-modal-body">
      <div class="nx-assign-strip">
        <span class="nx-entityico">{ico("globe")}</span>
        <span class="stripcopy"><b>203.0.113.42 <span class="nx-tag" style="height:18px;font-size:8.6px">spare</span> <span class="nx-tag" style="height:18px;font-size:8.6px">cutover</span></b><small>Reserved IPv4 · Singapore 2 (sg-sin-2) · 生产账号</small></span>
        <span class="nx-pill outline"><i></i>当前未绑定</span>
      </div>
      <div class="nx-assign-cols">
        <div>
          <div class="nx-chooseline">
            <div class="nx-search">{ico("search")}<input placeholder="搜索 Linode 名称或 ID"></div>
            <span class="resultcount">sg-sin-2 · 3 台可分配</span>
          </div>
          <div class="nx-linode-list">{cards}</div>
          <div class="nx-alertline blue">{ico("info")}<span><b>NodeBalancer / NAT Gateway 不可在此分配。</b>NodeBalancer 只在创建时选择 Reserved IP；NAT Gateway 在其自身地址流程中附加。本分配操作只接受 Linode。</span></div>
          <div class="nx-hint" style="margin-top:8px">只显示当前账号、同一区域且可访问的 Linode；跨区域的 Linode 不会出现在列表中。</div>
        </div>
        <aside class="nx-assign-side">
          <div class="nx-res-sidetitle">{ico("spark")} 分配后</div>
          <div class="nx-changebox">
            <div class="cbrow"><span>地址</span><b class="mono">203.0.113.42</b></div>
            <div class="cbrow"><span>当前绑定</span><b class="old">未绑定</b></div>
            <div class="arrowdown">{ico("arrowdown")}</div>
            <div class="cbrow"><span>新绑定</span><b>web-prod-02</b></div>
            <div class="cbrow"><span>Linode 公网 IPv4</span><b>增加 1 个</b></div>
            <div class="cbrow"><span>区域</span><b>sg-sin-2（不变）</b></div>
            <div class="cbrow"><span>保留状态</span><b>保持 Reserved</b></div>
          </div>
          <div class="nx-alertline green">{ico("check")}<span>同区域校验通过；地址仍保留在账号下，后续可再次改绑到其他 Linode。</span></div>
          <div class="nx-assign-note nx-alertline orange">{ico("info")}<span>分配后即可在详情中设置该地址的 RDNS。改绑时，旧 Linode 会立即失去该地址。</span></div>
          <div class="nx-hint" style="margin-top:9px">提交前可先查看 web-prod-02 的现有公网 IP，避免 DNS 记录指向错误的主机。</div>
        </aside>
      </div>
    </div>
    <div class="nx-modal-ft">
      <div class="ftnote">当前生产账号可写；分配立即生效，不会重启 Linode。<br>目标 Linode 必须位于 sg-sin-2；操作完成后所有涉及的 Linode 均需保有至少 1 个公网 IPv4。</div>
      <button class="btn">取消</button>
      <button class="btn p">{ico("route")} 分配地址</button>
    </div>
  </div>
</div>'''


# ---------------------------------------------------------------- release modal
def release_modal() -> str:
    return f'''<div class="nx-backdrop">
  <div class="nx-modal nx-danger">
    <div class="nx-modal-hd">
      <span class="nx-modal-ic red">{ico("alert")}</span>
      <div class="nx-modal-hcopy">
        <div class="nx-modal-eyebrow"><i></i> DESTRUCTIVE ACTION / UNRESERVE</div>
        <h2>释放 203.0.113.40？</h2>
        <p>释放会取消保留并立即停止计费。已绑定时地址转为临时 IP；取消保留后不可撤销。</p>
      </div>
      <span class="nx-modal-close">{ico("x")}</span>
    </div>
    <div class="nx-danger-body">
      <div class="nx-danger-ip">{ico("globe")} 203.0.113.40 <small>当前绑定 · web-prod-01</small></div>
      <ul class="nx-danger-list">
        <li>{ico("alert")}<span><b>立即停止计费</b>，但地址不再由账号保留；释放后无法找回原来的保留地址。</span></li>
        <li>{ico("alert")}<span>当前绑定 Linode <b>web-prod-01</b>：地址不会从主机上移除，而是转为 <b>临时（ephemeral）IP</b>；之后删除该 Linode 时，地址会被回收，不再保留在账号中。</span></li>
        <li>{ico("alert")}<span>不会删除 Linode，也不会影响其他 Reserved IP 或 DNS 记录；<b>只释放当前这一个地址</b>。</span></li>
      </ul>
      <div class="nx-danger-note">如果只是想换一台主机，请改用「改绑到 Linode」——保留地址所有权，同时切换入口。</div>
      <div class="nx-confirmfield">
        <label class="nx-label">输入要释放的地址以确认 <b>203.0.113.40</b></label>
        <div class="nx-input"><input placeholder="203.0.113.40"></div>
        <div class="nx-hint">需完整匹配地址（含点号）；匹配后释放按钮才会启用。</div>
      </div>
    </div>
    <div class="nx-modal-ft">
      <div class="ftnote"><b>不可撤销。</b>释放请求成功后，该地址会从 Reserved IP 列表消失。</div>
      <button class="btn">取消</button>
      <button class="btn d solid" disabled>{ico("trash")} 释放 Reserved IP</button>
    </div>
  </div>
</div>'''


def html_list() -> str:
    return reserved_list_content()


def html_detail() -> str:
    return reserved_detail_content()


def html_reserve() -> tuple[str, str]:
    return reserved_list_content(), reserve_modal()


def html_assign() -> tuple[str, str]:
    return reserved_list_content(), assign_modal()


def html_release() -> tuple[str, str]:
    return reserved_detail_content(), release_modal()
