"""สร้างไฟล์ที่ผู้ใช้โหลด (GitHub Actions เรียกให้เอง):  python tools/build_release.py windows|mac-arm64|mac-x64|app
แต่ละชุดมี Python และ library ครบในตัว ผู้ใช้ไม่ต้องลงอะไรเอง  --python-dir = ใช้ Python ที่เตรียมไว้แล้วแทนการโหลด (ใช้ทดสอบ)"""
import argparse
import hashlib
import io
import platform
import shutil
import subprocess
import sys
import tarfile
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"
BASE = "https://github.com/astral-sh/python-build-standalone/releases/download/20261215/cpython-3.12.16+20261215-{}-install_only_stripped.tar.gz"
PYTHON = {  # ชื่อเครื่อง, sha256 ที่ต้องตรง, ชื่อไฟล์ปลายทาง, แพลตฟอร์มของ wheel (ใช้ตอนสร้างข้ามเครื่อง)
    "windows": ("x86_64-pc-windows-msvc", "51ce1061f62891598a63d3adefd55d4e6381ac82f2d2dbc7fe352511789831da", "AnyTradingView-Windows.zip", ["win_amd64"]),
    "mac-arm64": ("aarch64-apple-darwin", "608715a9847420a9928bdf8d2fb8138b85fdd688880a5f957c25513160597255", "AnyTradingView-Mac-arm64.tar.gz", ["macosx_11_0_arm64", "macosx_14_0_arm64"]),
    "mac-x64": ("x86_64-apple-darwin", "c6383b7e07bfda82bde259e716b1a66b57e794601bc883c4a60a14d5685fa995", "AnyTradingView-Mac-x64.tar.gz", ["macosx_10_9_x86_64", "macosx_10_12_x86_64", "macosx_10_13_x86_64", "macosx_11_0_x86_64", "macosx_14_0_x86_64"]),
}
SKIP = shutil.ignore_patterns("__pycache__", "*.pyc", ".pytest_cache", "app.new", "app.old")
sys.path.insert(0, str(ROOT / "app"))


def native(target):
    here = {"win32": "windows", "darwin": "mac-" + ("arm64" if platform.machine() == "arm64" else "x64")}.get(sys.platform)
    return here == target


def python_for(target, to, ready):
    if ready:
        shutil.copytree(ready, to, ignore=SKIP)
        return
    machine, digest, _, platforms = PYTHON[target]
    body = urllib.request.urlopen(BASE.format(machine).replace("+", "%2B"), timeout=120).read()  # noqa: S310  ที่อยู่คงที่ ตรวจ sha256 ด้วย
    if hashlib.sha256(body).hexdigest() != digest:
        raise SystemExit("Python ที่โหลดมาไม่ตรงกับ sha256 ที่จดไว้")
    with tarfile.open(fileobj=io.BytesIO(body)) as t:
        t.extractall(to.parent, filter="tar")  # มีโฟลเดอร์ python/ อยู่ข้างใน
    req = ["-r", str(ROOT / "app" / "requirements.txt")]
    if native(target):
        exe = to / ("python.exe" if target == "windows" else "bin/python3")
        subprocess.run([str(exe), "-m", "pip", "install", "-q", "--no-compile", "--only-binary=:all:", *req], check=True)
    else:
        lib = to / "lib" / "python3.12" / "site-packages"
        subprocess.run([sys.executable, "-m", "pip", "install", "-q", "--no-compile", "--only-binary=:all:", "--python-version", "3.12", "--implementation", "cp",
                        *[a for p in platforms for a in ("--platform", p)], "--target", str(lib), *req], check=True)


def slim(py):
    for pattern in ("tcl", "Lib/test", "Lib/idlelib", "Lib/tkinter", "Lib/turtledemo", "lib/python3.*/test", "lib/python3.*/idlelib", "lib/python3.*/tkinter", "lib/python3.*/turtledemo",
                    "include", "share", "lib/tcl*", "lib/tk*", "**/__pycache__", "**/numpy/**/tests"):
        for p in list(py.glob(pattern)):
            shutil.rmtree(p, ignore_errors=True)


def build(target, ready=None):
    DIST.mkdir(exist_ok=True)
    if target == "app":
        with zipfile.ZipFile(DIST / "app.zip", "w", zipfile.ZIP_DEFLATED) as z:
            for f in sorted((ROOT / "app").rglob("*")):
                if f.is_file() and "__pycache__" not in f.parts:
                    z.write(f, f.relative_to(ROOT).as_posix())
        return DIST / "app.zip"
    box = DIST / "build" / target / "AnyTradingView"
    shutil.rmtree(box.parent, ignore_errors=True)
    box.mkdir(parents=True)
    python_for(target, box / "python", ready)
    slim(box / "python")
    shutil.copytree(ROOT / "app", box / "app", ignore=SKIP)
    shutil.copytree(ROOT / "custom", box / "custom", ignore=SKIP)
    for f in ("LICENSE", "NOTICE.md", "start-windows.bat" if target == "windows" else "start-mac.command"):
        shutil.copy2(ROOT / f, box / f)
    from boot import wanted  # จดว่าลง library ครบแล้ว เปิดครั้งแรกจะได้ไม่ต้องลงซ้ำ
    (box / "python" / ".any-tradingview-libs").write_text(wanted(box / "app", box, (3, 11) if ready else (3, 12))[1])
    out = DIST / PYTHON[target][2]
    if out.suffix == ".zip":
        with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
            for f in sorted(box.rglob("*")):
                if f.is_file():
                    z.write(f, f.relative_to(box.parent).as_posix())
    else:
        with tarfile.open(out, "w:gz") as t:
            t.add(box, "AnyTradingView")
    return out


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    a = argparse.ArgumentParser()
    a.add_argument("targets", nargs="+", choices=[*PYTHON, "app"])
    a.add_argument("--python-dir")
    a = a.parse_args()
    for t in a.targets:
        f = build(t, a.python_dir)
        print(f"{f.name}: {f.stat().st_size / 1e6:.0f} MB")
