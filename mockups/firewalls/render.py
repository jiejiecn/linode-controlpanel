#!/usr/bin/env python3
"""Render firewall create/edit mockups to PNG with the local Chrome."""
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
    ("02-create-firewall", 1600, 1000),
    ("03-rule-editor", 1600, 1000),
    ("04-edit-firewall", 1600, 1000),
    ("05-risk-confirmation", 1600, 1000),
    ("01-list-entry", 1600, 1000),
    ("06-detail-entry", 1600, 1000),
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
    with tempfile.TemporaryDirectory(prefix="lumen-fw-render-") as profile:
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
        started = time.time()
        proc = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=150)
        if proc.returncode != 0 or not png.exists():
            raise SystemExit(f"render failed for {name} (exit {proc.returncode})\n{proc.stderr.decode('utf-8', 'replace')[-1800:]}")
    with Image.open(png) as im:
        if im.size != (width, height):
            raise SystemExit(f"{name}.png has {im.size}, expected {(width, height)}")
    print(f"rendered {name}.png  {width}x{height}  {png.stat().st_size:,} bytes  ({time.time()-started:.1f}s)")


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
