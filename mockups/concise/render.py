#!/usr/bin/env python3
"""Render the concise LUMEN mockups to PNG with local Chrome/Edge.

Usage: python render.py [name ...]
Requires Pillow for dimension checks. The four after pages are 1600 × 1000.
"""
from __future__ import annotations
import argparse, shutil, subprocess, tempfile, time
from pathlib import Path
from PIL import Image

HERE = Path(__file__).resolve().parent
SCREENS = [
    ("01-overview-after", 1600, 1000),
    ("02-instances-after", 1600, 1000),
    ("03-kubernetes-after", 1600, 1000),
    ("04-billing-after", 1600, 1000),
    ("00-design-board", 2400, 1780),
    ("compare-01-overview", 2480, 1080),
    ("compare-02-instances", 2480, 1080),
    ("compare-03-kubernetes", 2480, 1080),
    ("compare-04-billing", 2480, 1080),
]

def chrome_exe() -> str:
    for p in [r"C:\Program Files\Google\Chrome\Application\chrome.exe", r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"]:
        if Path(p).exists():
            return p
    for name in ("chrome", "google-chrome", "msedge"):
        found = shutil.which(name)
        if found:
            return found
    raise SystemExit("Chrome / Edge not found")

def render(name: str, w: int, h: int, chrome: str) -> None:
    html, png = HERE / f"{name}.html", HERE / f"{name}.png"
    if not html.exists():
        raise SystemExit(f"missing {html}")
    with tempfile.TemporaryDirectory(prefix="lumen-concise-render-") as profile:
        args = [chrome, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--disable-extensions",
                "--disable-background-networking", "--force-device-scale-factor=1", f"--window-size={w},{h}",
                "--virtual-time-budget=1800", f"--user-data-dir={profile}", f"--screenshot={png}", html.as_uri()]
        t = time.time()
        proc = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=90)
        if proc.returncode != 0 or not png.exists():
            raise SystemExit(f"render failed for {name}: {proc.stderr.decode('utf-8','replace')[-1400:]}")
    with Image.open(png) as im:
        if im.size != (w, h):
            raise SystemExit(f"{name}.png is {im.size}, expected {(w,h)}")
    print(f"rendered {name}.png  {w}x{h}  {png.stat().st_size:,} bytes  ({time.time()-t:.1f}s)")

def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("names", nargs="*")
    ns = ap.parse_args()
    chrome = chrome_exe()
    for name, w, h in SCREENS:
        if not ns.names or name in ns.names:
            render(name, w, h, chrome)

if __name__ == "__main__":
    main()
