#!/usr/bin/env python3
"""Build the static Reserved IP + Domain design study.

Static HTML only: no scripts, no network requests. Data is illustrative mock data
(example.com / example.org / RFC 5737 addresses) and is not read from any account.
"""
from __future__ import annotations

from pathlib import Path

import build_reserved as R
import build_domains as D
import build_board as B
from build_common import page

HERE = Path(__file__).resolve().parent
PH_IP = "搜索 IP、标签、Linode"
PH_DOMAIN = "搜索域名、SOA 邮箱"
PH_RECORDS = "搜索主机记录、目标值"


def write(name: str, html: str) -> None:
    (HERE / f"{name}.html").write_text(html, encoding="utf-8")
    print("built", f"{name}.html", len(html), "chars")


def build_reserved() -> None:
    write("01-reserved-ip-list", page("Reserved IP", PH_IP, R.html_list()))
    body, overlay = R.html_reserve()
    write("02-reserve-ip", page("保留 IPv4 地址", PH_IP, body, overlay))
    write("03-reserved-ip-detail", page("203.0.113.40 · Reserved IP", PH_IP, R.html_detail()))
    body, overlay = R.html_assign()
    write("04-assign-reserved-ip", page("分配 Reserved IP", PH_IP, body, overlay))
    body, overlay = R.html_release()
    write("05-release-reserved-ip", page("释放 Reserved IP", PH_IP, body, overlay))


def build_domains() -> None:
    write("06-domains-list", page("域名", PH_DOMAIN, D.html_domains_list()))
    write("07-create-domain", page("新增域名", PH_DOMAIN, D.html_create()))
    write("08-domain-detail-records", page("lumen.example · 解析记录", PH_RECORDS, D.html_detail_records()))
    body, overlay = D.html_record_modal()
    write("09-record-editor", page("添加解析记录", PH_RECORDS, body, overlay))
    write("10-edit-domain", page("lumen.example · 域名设置", PH_DOMAIN, D.html_detail_settings()))
    write("11-import-domain", page("从 AXFR 导入域名", PH_DOMAIN, D.html_import()))
    write("12-zone-file", page("lumen.example · 区域文件", PH_RECORDS, D.html_detail_zone()))
    body, overlay = D.html_delete_modal()
    write("13-delete-domain", page("删除域名", PH_RECORDS, body, overlay))


def main() -> None:
    build_reserved()
    build_domains()
    B.main()


if __name__ == "__main__":
    main()
