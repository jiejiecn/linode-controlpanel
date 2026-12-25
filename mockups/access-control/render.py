#!/usr/bin/env python3
"""Render LUMEN Access Control & 2FA mockups to PNG with the local Chrome."""
from __future__ import annotations
import argparse, shutil, subprocess, tempfile, time
from pathlib import Path
from PIL import Image

HERE = Path(__file__).resolve().parent
SCREENS = [
    ("01-login-password", 1600, 1000),
    ("02-login-token", 1600, 1000),
    ("03-first-login-password", 1600, 1000),
    ("04-first-login-bind-token", 1600, 1000),
    ("05-first-login-verify-token", 1600, 1000),
    ("06-first-login-recovery-codes", 1600, 1000),
    ("07-admin-users", 1600, 1000),
    ("08-admin-create-user", 1600, 1000),
    ("09-admin-user-detail-drawer", 1600, 1000),
    ("10-admin-reset-password", 1600, 1000),
    ("11-admin-reset-2fa", 1600, 1000),
    ("12-member-console", 1600, 1000),
    ("00-overview-board", 3000, 2400),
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
        print(f"skip {name}: no html")
        return
    with tempfile.TemporaryDirectory(prefix="lumen-acl-render-") as profile:
        args = [chrome, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--disable-extensions",
                "--disable-background-networking", "--force-device-scale-factor=1", f"--window-size={w},{h}",
                f"--user-data-dir={profile}", f"--screenshot={png}", html.as_uri()]
        if name == "00-overview-board":
            args.insert(-3, "--run-all-compositor-stages-before-draw")
        else:
            args.insert(-3, "--virtual-time-budget=2500")
        t = time.time()
        proc = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=240)
        if proc.returncode != 0 or not png.exists():
            raise SystemExit(f"render failed for {name}: {proc.stderr.decode('utf-8','replace')[-1200:]}")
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
