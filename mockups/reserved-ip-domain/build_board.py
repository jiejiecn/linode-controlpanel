#!/usr/bin/env python3
"""Compose the 3000×2040 design overview board after all screen PNGs exist."""
from __future__ import annotations

from pathlib import Path

from build_common import link_css, ico

HERE = Path(__file__).resolve().parent

SCREENS = [
    ("01", "01-reserved-ip-list", "Reserved IP 列表", "3 账号聚合 · 4 项统计 · 只读态 · 保留 / 转换入口", "RESERVED IP / LIST"),
    ("02", "02-reserve-ip", "保留公网 IPv4", "新地址 / 转换现有双路径 · 地域锁定 · 标签与计费", "RESERVED IP / RESERVE"),
    ("03", "03-reserved-ip-detail", "Reserved IP 详情", "绑定拓扑 · RDNS · 标签 · 生命周期 · 释放", "RESERVED IP / DETAIL"),
    ("04", "04-assign-reserved-ip", "分配 / 改绑到 Linode", "同区域筛选 · 即时生效提示 · NodeBalancer 边界", "RESERVED IP / ASSIGN"),
    ("05", "05-release-reserved-ip", "释放确认", "不可撤销 · 绑定影响 · 输入地址守卫", "RESERVED IP / RELEASE"),
    ("06", "06-domains-list", "域名列表", "NS 委托提示 · 主域 / 从域 · 业务记录数 · 只读态", "DOMAINS / LIST"),
    ("07", "07-create-domain", "新增域名", "主域 / 从域 / AXFR 三入口 · SOA 与默认值", "DOMAINS / CREATE"),
    ("08", "08-domain-detail-records", "解析记录", "类型筛选 · 9 种记录 · 系统 NS 单列 · 右侧信息", "DOMAINS / RECORDS"),
    ("09", "09-record-editor", "添加解析记录", "条件字段 · FQDN 预览 · 从 Reserved IP 填入", "DOMAINS / RECORD"),
    ("10", "10-edit-domain", "域名设置", "锁定身份 · TTL / SOA diff · AXFR 白名单", "DOMAINS / SETTINGS"),
    ("11", "11-import-domain", "从 AXFR 导入", "远端 NS · 4 个放行来源 · 失败保留 · 手动替代", "DOMAINS / IMPORT"),
    ("12", "12-zone-file", "区域文件", "只读渲染快照 · 语法着色 · 复制 / 下载 · 延迟说明", "DOMAINS / ZONE FILE"),
    ("13", "13-delete-domain", "删除域名确认", "级联删除 · 不可恢复 · 注册商所有权说明 · 输入守卫", "DOMAINS / DELETE"),
]


def thumb(no: str, name: str, title: str, cap: str, tag: str) -> str:
    return f'''<div class="nx-bthumb">
  <div class="nx-bthumb-frame"><img src="{name}.png" alt="{title}"></div>
  <div class="nx-bthumb-meta"><span class="nx-bthumb-no">{no}</span><span class="nx-bthumb-title">{title}</span><span class="nx-bthumb-tag">{tag}</span></div>
  <div class="nx-bthumb-cap">{cap}</div>
</div>'''


def build_board() -> str:
    cards = []
    for idx, (no, name, title, cap, tag) in enumerate(SCREENS):
        if no == "06":
            cards.append('<div class="nx-browlabel"><b>02 · DOMAINS &amp; DNS MANAGER</b><span class="ln"></span><span class="cnt">8 SCREENS · AUTHORITATIVE DNS + RECORDS</span></div>')
        cards.append(thumb(no, name, title, cap, tag))
    principles = '''<div class="nx-bthumb special">
  <div class="nx-bthumb-frame">
    <div class="bs-k"><i></i> DESIGN PRINCIPLE 01</div>
    <div><h3>地址是资产，<br>不是附属品。</h3><p>Reserved IP 归账号所有，不随 Linode / NodeBalancer 创建或删除而消失。界面把「保留、分配、改绑、释放」拆成独立动作，每一步都能回读。</p></div>
    <div class="bs-rule">保留 → 分配 → 资源变化 → 释放<br><b>删除 Linode 不会释放地址；未绑定也计费。</b></div>
  </div>
  <div class="nx-bthumb-meta"><span class="nx-bthumb-no">P1</span><span class="nx-bthumb-title">Reserved IP 生命周期</span></div>
  <div class="nx-bthumb-cap">绑定对象是可变属性，不是地址的身份；改绑与释放分开确认。</div>
</div>
<div class="nx-bthumb special">
  <div class="nx-bthumb-frame">
    <div class="bs-k"><i></i> DESIGN PRINCIPLE 02</div>
    <div><h3>状态是渲染结果，<br>不是生效承诺。</h3><p>域名 <b>status=active</b> 只代表 Linode DNS Manager 正在渲染。公网是否生效还取决于注册商 NS 委托、TTL 与缓存；界面把两件事分开说。</p></div>
    <div class="bs-rule">status=active ≠ NS 已委托<br><b>区域文件是上一次渲染快照，不是实时配置。</b></div>
  </div>
  <div class="nx-bthumb-meta"><span class="nx-bthumb-no">P2</span><span class="nx-bthumb-title">DNS 状态与公网生效</span></div>
  <div class="nx-bthumb-cap">所有高风险动作（释放 / 删除 / 停用）给出不可逆后果与可替代路径。</div>
</div>'''
    cards.append(principles)

    html = f'''<!doctype html>
<html lang="zh-CN"><head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Reserved IP × Domain · LUMEN 网络设计研究 01</title>
{link_css()}
</head>
<body class="nx-board"><div class="nx-board-inner">
  <div class="nx-board-top">
    <div class="nx-board-left">
      <div class="nx-board-brand"><span class="mark"><span class="ico">{ico("network")}</span></span><span>LINODE CONSOLE · LUMEN</span></div>
      <div class="nx-board-kicker" style="margin-top:23px"><i></i> NETWORKING DESIGN STUDY 01 · 2026-12-26</div>
      <h1>Reserved IP <em>×</em> Domain</h1>
      <p class="nx-board-sub">把公网入口与 DNS 身份，从资源生命周期里解耦。<br>对齐 Linode API · 沿用 LUMEN 的账号聚合、可写 / 只读保护与玻璃质工作台。</p>
      <div class="nx-board-meta">
        <span class="nx-board-chip"><b>13</b> screens</span>
        <span class="nx-board-chip"><b>API v4.229.1</b> reference</span>
        <span class="nx-board-chip"><b>1600 × 1000</b> PNG · board 3000 × 2040</span>
        <span class="nx-board-chip"><b>STATIC HTML</b> 无需服务</span>
      </div>
    </div>
    <div class="nx-board-topright">
      <div class="nx-bcard"><h4>{ico("network")} 导航 · 网络</h4><p>两个模块并列加入「网络」二级菜单，沿用账号聚合、统一搜索与只读保护。</p><div class="nx-barrow"><span>负载均衡</span><span>VPC</span><span>防火墙</span><span class="on">Reserved IP</span><span class="on">域名</span></div></div>
      <div class="nx-bcard"><h4>{ico("route")} 入口 · 两个独立生命周期</h4><p><b>Reserved IP</b> 管理可保留 / 分配的公网 IPv4；<b>Domain</b> 管理 Linode DNS Manager 的权威域名与记录。二者仅通过地址与 A 记录自然引用，<b>不建立隐式绑定</b>。</p></div>
      <div class="nx-bcard"><h4>{ico("shield")} 权限先判，错误就近</h4><p>新增 <b>ips</b> / <b>domains</b> scope；写操作按读写 scope 禁用。分配还需 <b>linodes:read_write</b>；域名写操作另有 IAM 角色要求，403 就地展示、不伪装成功。</p></div>
      <div class="nx-bcard"><h4>{ico("info")} API 语义写成界面事实</h4><p>区域创建后不可改；释放不可逆；<b>RDNS 只在 Linode 绑定时可编辑</b>；NodeBalancer / NAT Gateway 不可在 IP 页改绑；页面逐条说明并阻止误操作。</p></div>
    </div>
  </div>
  <div class="nx-board-grid">
    <div class="nx-browlabel"><b>01 · RESERVED IP</b><span class="ln"></span><span class="cnt">5 SCREENS · ACCOUNT-AGGREGATED PUBLIC IPv4</span></div>
    {''.join(cards)}
  </div>
  <div class="nx-board-foot"><span><b>Reserved IP × Domain</b> · 设计说明与逐屏交互见 <b>README.md</b>；每张 PNG 旁有同名静态 HTML · mock 数据仅使用 example.com / example.org 与 RFC 5737 文档地址。</span><span class="footright"><span>POST /networking/reserved/ips</span><span>PUT /networking/ips/{{address}}</span><span>POST /networking/ips/assign</span><span>/domains · /domains/{{id}}/records</span></span></div>
</div></body></html>'''
    return html


def main() -> None:
    out = HERE / "00-overview-board.html"
    out.write_text(build_board(), encoding="utf-8")
    print("built", out.name, len(build_board()), "chars")


if __name__ == "__main__":
    main()
