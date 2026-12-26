#!/usr/bin/env python3
"""Render the Reserved IP + Domain design study to PNG with local Chrome/Edge."""
from __future__ import annotations

import argparse
import shutil
import subprocess
import tempfile
import time
from pathlib import Path

from PIL import Image

HERE = Path(__file__).resolve().parent

SCREENS = [
    ("01-reserved-ip-list", 1600, 1000),
    ("02-reserve-ip", 1600, 1000),
    ("03-reserved-ip-detail", 1600, 1000),
    ("04-assign-reserved-ip", 1600, 1000),
    ("05-release-reserved-ip", 1600, 1000),
    ("06-domains-list", 1600, 1000),
    ("07-create-domain", 1600, 1000),
    ("08-domain-detail-records", 1600, 1000),
    ("09-record-editor", 1600, 1000),
    ("10-edit-domain", 1600, 1000),
    ("11-import-domain", 1600, 1000),
    ("12-zone-file", 1600, 1000),
    ("13-delete-domain", 1600, 1000),
    ("00-overview-board", 3000, 2040),
]


def chrome_exe() -> str:
    for p in [
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    ]:
        if Path(p).exists():
            return p
    found = shutil.which("google-chrome") or shutil.which("chrome") or shutil.which("msedge")
    if found:
        return found
    raise SystemExit("Chrome / Edge not found")


def render(name: str, width: int, height: int, chrome: str) -> None:
    html = HERE / f"{name}.html"
    png = HERE / f"{name}.png"
    if not html.exists():
        raise SystemExit(f"missing source: {html}")
    with tempfile.TemporaryDirectory(prefix="lumen-rd-render-") as profile:
        args = [
            chrome, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run",
            "--disable-extensions", "--disable-background-networking", "--allow-file-access-from-files",
            "--force-device-scale-factor=1", f"--window-size={width},{height}",
            f"--user-data-dir={profile}", f"--screenshot={png}", html.as_uri(),
        ]
        if name == "00-overview-board":
            args.insert(-2, "--run-all-compositor-stages-before-draw")
        else:
            args.insert(-2, "--virtual-time-budget=2500")
        proc = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=180)
        if proc.returncode != 0 or not png.exists():
            raise SystemExit(f"render failed for {name} (exit {proc.returncode})\n{proc.stderr.decode('utf-8', 'replace')[-1800:]}")
    with Image.open(png) as im:
        if im.size != (width, height):
            raise SystemExit(f"{name}.png has {im.size}, expected {(width, height)}")
    print(f"rendered {name}.png  {width}x{height}  {png.stat().st_size:,} bytes")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("names", nargs="*", help="screen names without extension; default = all")
    ns = ap.parse_args()
    chrome = chrome_exe()
    selected = [s for s in SCREENS if not ns.names or s[0] in ns.names]
    if not selected:
        raise SystemExit("no matching screens")
    for name, width, height in selected:
        render(name, width, height, chrome)


if __name__ == "__main__":
    main()
