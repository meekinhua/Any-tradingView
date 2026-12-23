"""ตัวเปิดโปรแกรม: เช็ครุ่นใหม่ -> ลง library ที่ขาด -> เปิดกราฟ  (start-windows.bat / start-mac.command เรียกไฟล์นี้)

อัปเดตสลับเฉพาะโฟลเดอร์ app/ เท่านั้น custom/ และ data/ ของผู้ใช้ไม่ถูกแตะ
รุ่นใหม่ต้องผ่าน server.py --selftest บนเครื่องนี้ก่อนจึงสลับ ไม่ผ่านหรือไม่มีเน็ต = ใช้รุ่นเดิม
ใช้ได้ด้วย library มาตรฐานของ Python ล้วน เพราะรันก่อนลงอย่างอื่น
"""
import hashlib
import io
import json
import os
import shutil
import ssl
import subprocess
import sys
import time
import urllib.request
import webbrowser
import zipfile
from pathlib import Path, PurePosixPath

APP = Path(__file__).resolve().parent
ROOT = APP.parent
DATA = Path(os.environ.get("ATV_DATA") or ROOT / "data")
CONFIG = json.loads((APP / "config.json").read_text("utf-8"))
MAX_ZIP = 50_000_000


def say(text):
    print(text, flush=True)


def tls():
    try:
        import certifi
        return ssl.create_default_context(cafile=certifi.where())
    except ImportError:
        return ssl.create_default_context()


def fetch(url, timeout, limit=MAX_ZIP):
    if not url.startswith("https://") and not os.environ.get("ATV_RELEASE_API"):  # ตัวแปรนี้ใช้ตอนทดสอบเท่านั้น
        raise ValueError("ต้องเป็น https")
    req = urllib.request.Request(url, headers={"User-Agent": "any-tradingview", "Accept": "application/vnd.github+json, */*"})
    with urllib.request.urlopen(req, timeout=timeout, context=tls() if url.startswith("https") else None) as r:
        body = r.read(limit + 1)
    if len(body) > limit:
        raise ValueError("ไฟล์ใหญ่ผิดปกติ")
    return body


def version(text):
    return tuple(int(x) for x in text.strip().lstrip("v").split("."))


def settings():
    try:
        return json.loads((DATA / "settings.json").read_text("utf-8"))
    except (OSError, ValueError):
        return {}


# ---------- library ----------
def wanted(app, root=ROOT, python=sys.version_info[:2]):
    """ลายนิ้วมือของรายการ library ที่ต้องมี (ของโปรแกรม + ของผู้ใช้)"""
    files = [f for f in (app / "requirements.txt", root / "custom" / "requirements.txt") if f.exists()]
    return files, hashlib.sha256(b"\0".join(f.read_bytes().replace(b"\r\n", b"\n") for f in files) + b"\0%d.%d" % tuple(python)).hexdigest()


def install(app):
    files, mark = wanted(app)
    stamp = Path(sys.prefix) / ".any-tradingview-libs"
    if stamp.exists() and stamp.read_text() == mark:
        return True
    say("กำลังเตรียมส่วนประกอบ ครั้งแรกอาจใช้เวลา 1-3 นาที ...")
    args = [a for f in files for a in ("-r", str(f))]
    if subprocess.run([sys.executable, "-m", "pip", "install", "-q", "--disable-pip-version-check", *args]).returncode:
        return False
    stamp.write_text(mark)
    return True


# ---------- อัปเดต ----------
def unpack(body, to):
    shutil.rmtree(to, ignore_errors=True)
    with zipfile.ZipFile(io.BytesIO(body)) as z:
        if sum(i.file_size for i in z.infolist()) > MAX_ZIP * 4:
            raise ValueError("ไฟล์ใหญ่ผิดปกติ")
        for i in z.infolist():
            p = PurePosixPath(i.filename)
            if i.is_dir():
                continue
            if p.is_absolute() or ".." in p.parts or "\\" in i.filename or ":" in i.filename or p.parts[0] != "app":
                raise ValueError(f"ชื่อไฟล์แปลก: {i.filename}")
            out = to.joinpath(*p.parts[1:])
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_bytes(z.read(i))


def move(a, b):
    """Windows: โปรแกรมสแกนไวรัสอาจจับโฟลเดอร์ไว้ชั่วครู่"""
    for i in range(10):
        try:
            return os.replace(a, b)
        except PermissionError:
            if i == 9:
                raise
            time.sleep(.3)


def update():
    """คืน True เมื่อสลับเป็นรุ่นใหม่แล้ว"""
    if (ROOT / ".git").exists() or settings().get("auto_update") is False:
        return False
    now = (APP / "VERSION").read_text("utf-8").strip()
    new, old = ROOT / "app.new", ROOT / "app.old"
    try:
        api = os.environ.get("ATV_RELEASE_API") or f"https://api.github.com/repos/{CONFIG['repo']}/releases/latest"
        rel = json.loads(fetch(api, 5, 2_000_000))
        if version(rel["tag_name"]) <= version(now):
            return False
        asset = next(a for a in rel["assets"] if a["name"] == "app.zip")
        say(f"มีรุ่นใหม่ {rel['tag_name']} กำลังอัปเดต ...")
        body = fetch(asset["browser_download_url"], 60)
        if asset.get("digest") != "sha256:" + hashlib.sha256(body).hexdigest():
            raise ValueError("ไฟล์ที่โหลดมาไม่ตรงกับต้นฉบับ")
        unpack(body, new)
        if not install(new):
            raise ValueError("ลงส่วนประกอบของรุ่นใหม่ไม่ได้")
        test = subprocess.run([sys.executable, "-X", "utf8", str(new / "server.py"), "--selftest"], capture_output=True, timeout=120)
        if test.returncode:
            raise ValueError("รุ่นใหม่เปิดบนเครื่องนี้ไม่ได้")
        shutil.rmtree(old, ignore_errors=True)
        move(APP, old)
        try:
            move(new, APP)
        except OSError:
            move(old, APP)
            raise
    except Exception as e:  # noqa: BLE001  อัปเดตไม่ได้ต้องไม่ทำให้เปิดโปรแกรมไม่ได้
        shutil.rmtree(new, ignore_errors=True)
        if not isinstance(e, OSError):
            say(f"ยังไม่อัปเดต ({e}) ใช้รุ่นเดิมไปก่อน")
        return False
    try:
        DATA.mkdir(parents=True, exist_ok=True)
        (DATA / "updated.json").write_text(json.dumps({"from": now, "to": rel["tag_name"].lstrip("v"), "notes": (rel.get("body") or "")[:1500]}, ensure_ascii=False), "utf-8")
    except OSError:
        pass
    return True


# ---------- ไอคอนบน Desktop ----------
def shortcut():
    if sys.platform == "win32":
        # ส่ง path ผ่าน environment ชื่อโฟลเดอร์ภาษาไทยหรือมีเครื่องหมายแปลกจึงไม่มีผล
        script = ("$d=if($env:ATV_DESKTOP){$env:ATV_DESKTOP}else{[Environment]::GetFolderPath('Desktop')};"
                  "$s=(New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $d 'Any TradingView.lnk'));"
                  "$s.TargetPath=Join-Path $env:ATV_ROOT 'start-windows.bat';$s.WorkingDirectory=$env:ATV_ROOT;"
                  "$s.IconLocation=(Join-Path $env:ATV_ROOT 'app\\icon.ico');$s.WindowStyle=7;$s.Save()")
        done = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", script], env={**os.environ, "ATV_ROOT": str(ROOT)}).returncode == 0
    else:
        import shlex
        link = Path(os.environ.get("ATV_DESKTOP") or Path.home() / "Desktop") / "Any TradingView.command"
        try:
            link.write_text(f"#!/bin/bash\nexec {shlex.quote(str(ROOT / 'start-mac.command'))}\n", "utf-8")
            link.chmod(0o755)
            done = True
        except OSError:
            done = False
    if not done:  # ไม่มีไอคอนก็ยังใช้ได้
        say(f"สร้างไอคอนบน Desktop ไม่ได้ เปิดจากโฟลเดอร์นี้แทน: {ROOT}")
    return 0


# ---------- เปิดโปรแกรม ----------
def ours(port):
    """พอร์ตนี้มีอะไรอยู่: 'app' = โปรแกรมเราเปิดค้างไว้แล้ว, 'other' = โปรแกรมอื่น, '' = ว่าง"""
    import socket
    with socket.socket() as s:
        s.settimeout(1)
        if s.connect_ex(("127.0.0.1", port)):
            return ""
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/setup", timeout=10) as r:
            return "app" if json.load(r).get("app") == "any-tradingview" else "other"
    except (OSError, ValueError, AttributeError):
        return "other"


def main():
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8", errors="replace")
    args = sys.argv[1:]
    if "--shortcut" in args:
        return shortcut() if install(APP) else 1
    if "--updated" in args:
        args.remove("--updated")
    elif not {"--no-update", "--selftest", "--check"} & set(args) and update():
        say("อัปเดตเสร็จแล้ว")
        return subprocess.run([sys.executable, "-X", "utf8", str(APP / "boot.py"), "--updated", *args]).returncode
    args = [a for a in args if a != "--no-update"]
    if not install(APP):
        say("\nลงส่วนประกอบไม่สำเร็จ ตรวจอินเทอร์เน็ตแล้วเปิดใหม่อีกครั้ง")
        return 1
    if not {"--port", "--selftest", "--check"} & set(args):
        for port in range(CONFIG["port"], CONFIG["port"] + 10):
            state = ours(port)
            if state == "app":
                say("โปรแกรมเปิดอยู่แล้ว กำลังพาไปที่หน้ากราฟ")
                if "--no-browser" not in args:
                    webbrowser.open(f"http://127.0.0.1:{port}")
                return 0
            if not state:
                args += ["--port", str(port)]
                break
    if "--selftest" not in args:
        say("\n  Any TradingView " + (APP / "VERSION").read_text("utf-8").strip())
        say("  หน้ากราฟจะเปิดใน browser เอง")
        say("  เปิดหน้าต่างนี้ค้างไว้ระหว่างใช้  ปิดหน้าต่างนี้ = ปิดโปรแกรม\n")
    try:
        return subprocess.run([sys.executable, "-X", "utf8", str(APP / "server.py"), *args]).returncode
    except KeyboardInterrupt:
        return 0


if __name__ == "__main__":
    sys.exit(main())
