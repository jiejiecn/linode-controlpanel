#!/usr/bin/env python3
"""Render placement-group mockup HTML files to PNG with the local Chrome."""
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
    ("01-list-entry", 1600, 1000),
    ("02-create-placement-group", 1600, 1000),
    ("03-edit-placement-group", 1600, 1000),
    ("04-detail-entry", 1600, 1000),
    ("00-overview-board", 2800, 1140),
]


def chrome_exe() -> str:
    candidates = [
        Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe"),
        Path(r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"),
        Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"),
        Path(r"C:\Program Files\Microsoft\Edge\Application\msedge.exe"),
    ]
    for c in candidates:
        if c.exists():
            return str(c)
    found = shutil.which("google-chrome") or shutil.which("chrome") or shutil.which("msedge")
    if found:
        return found
    raise SystemExit("Chrome / Edge not found")


def render(name: str, width: int, height: int, chrome: str) -> None:
    html = HERE / f"{name}.html"
    png = HERE / f"{name}.png"
    if not html.exists():
        raise SystemExit(f"missing source: {html}")
    url = html.as_uri()
    with tempfile.TemporaryDirectory(prefix="lumen-pg-render-") as profile:
        args = [
            chrome, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run",
            "--disable-extensions", "--disable-background-networking",
            "--force-device-scale-factor=1", f"--window-size={width},{height}",
            "--virtual-time-budget=3000", f"--user-data-dir={profile}",
            f"--screenshot={png}", url,
        ]
        started = time.time()
        proc = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=90)
        if proc.returncode != 0 or not png.exists():
            tail = proc.stderr.decode("utf-8", "replace")[-1800:]
            raise SystemExit(f"render failed for {name} (exit {proc.returncode})\n{tail}")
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
    for name, w, h in selected:
        render(name, w, h, chrome)


if __name__ == "__main__":
    main()
