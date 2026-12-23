"""อัปเดตเอง: ใช้ server ปลอมในเครื่อง ไม่แตะอินเทอร์เน็ต"""
import hashlib
import http.server
import io
import json
import os
import shutil
import subprocess
import sys
import threading
import zipfile
from pathlib import Path

import pytest

ROOT = Path(__file__).parents[1]


def pack(app, change=None, extra=None):
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        for f in app.rglob("*"):
            if f.is_file() and "__pycache__" not in f.parts:
                name = "app/" + f.relative_to(app).as_posix()
                z.writestr(name, (change or {}).get(name, f.read_bytes()))
        for n, b in (extra or {}).items():
            z.writestr(n, b)
    return out.getvalue()


@pytest.fixture
def world(tmp_path):
    home = tmp_path / "home"
    shutil.copytree(ROOT / "app", home / "app", ignore=shutil.ignore_patterns("__pycache__"))
    (home / "custom").mkdir()
    (home / "custom/mine.txt").write_text("ของฉัน", "utf-8")
    (home / "app/leftover.txt").write_text("ไฟล์รุ่นเก่า", "utf-8")
    state = {"zip": b"", "tag": "v9.0.0", "digest": None}

    class H(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            url = f"http://127.0.0.1:{srv.server_port}/app.zip"
            body = state["zip"] if self.path == "/app.zip" else json.dumps({"tag_name": state["tag"], "body": "ของใหม่", "assets": [
                {"name": "app.zip", "browser_download_url": url, "digest": state["digest"] or "sha256:" + hashlib.sha256(state["zip"]).hexdigest()}]}).encode()
            self.send_response(200)
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *a):
            pass
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    code = "import sys;sys.path.insert(0,sys.argv[1]);import boot;boot.install=lambda a:True;print('RESULT',boot.update())"

    def run():
        r = subprocess.run([sys.executable, "-X", "utf8", "-c", code, str(home / "app")], capture_output=True, text=True, encoding="utf-8", cwd=tmp_path,
                           env={**os.environ, "ATV_RELEASE_API": f"http://127.0.0.1:{srv.server_port}/latest"})
        return r.stdout + r.stderr
    yield home, state, run
    srv.shutdown()


def test_updates_app_only(world):
    home, state, run = world
    state["zip"] = pack(ROOT / "app", {"app/VERSION": b"9.0.0"})
    assert "RESULT True" in run()
    assert (home / "app/VERSION").read_text() == "9.0.0" and not (home / "app/leftover.txt").exists()
    assert (home / "custom/mine.txt").read_text("utf-8") == "ของฉัน"
    assert json.loads((home / "data/updated.json").read_text("utf-8"))["to"] == "9.0.0"
    assert "RESULT False" in run()  # รุ่นล่าสุดแล้ว ไม่ทำซ้ำ


@pytest.mark.parametrize("case", ["broken", "digest", "escape", "off", "git", "older"])
def test_keeps_old_version(world, case):
    home, state, run = world
    state["zip"] = pack(ROOT / "app", {"app/VERSION": b"9.0.0"} | ({"app/server.py": b"raise SystemExit(3)"} if case == "broken" else {}),
                        {"../evil.txt": b"x"} if case == "escape" else None)
    if case == "digest":
        state["digest"] = "sha256:" + "0" * 64
    if case == "off":
        (home / "data").mkdir()
        (home / "data/settings.json").write_text('{"auto_update": false}')
    if case == "git":
        (home / ".git").mkdir()
    if case == "older":
        state["tag"] = "v0.0.1"
    assert "RESULT False" in run()
    assert (home / "app/leftover.txt").exists() and not (home / "app.new").exists() and not (home.parent / "evil.txt").exists()


def test_restart_button_installs_the_new_version(world, tmp_path):
    """ทั้งวงจรจริง: เปิดโปรแกรม -> กดอัปเดต -> กลับมาที่พอร์ตเดิมเป็นรุ่นใหม่ แม้ปิดอัปเดตอัตโนมัติไว้"""
    import socket
    import time
    import urllib.request
    home, state, run = world
    boot = home / "app/boot.py"
    boot.write_bytes(boot.read_bytes().replace(b"def install(app):", b"def install(app):\n    return True\n\n\ndef install_(app):"))
    state["zip"] = pack(home / "app", {"app/VERSION": b"9.0.0"})
    (home / "data").mkdir()
    (home / "data/settings.json").write_text('{"auto_update": false}', "utf-8")
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    url = f"http://127.0.0.1:{port}"
    api = [c.cell_contents for c in run.__closure__ if hasattr(c.cell_contents, "server_port")][0].server_port
    posix = {} if sys.platform == "win32" else {"start_new_session": True}
    p = subprocess.Popen([sys.executable, "-X", "utf8", str(boot), "--no-browser", "--port", str(port)], cwd=tmp_path, stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT,
                         env={**os.environ, "ATV_RELEASE_API": f"http://127.0.0.1:{api}/latest"}, **posix)

    def version(want, seconds=60):
        end = time.time() + seconds
        while time.time() < end:
            try:
                got = json.loads(urllib.request.urlopen(url + "/api/setup", timeout=2).read())["version"]
                if got == want:
                    return True
            except OSError:
                pass
            time.sleep(.2)
        return False
    try:
        assert version((ROOT / "app/VERSION").read_text("utf-8").strip())
        urllib.request.urlopen(urllib.request.Request(url + "/api/restart", b"", {"origin": url, "x-chart": "1"}), timeout=5)
        assert version("9.0.0")
    finally:
        if sys.platform == "win32":
            subprocess.run(["taskkill", "/T", "/F", "/PID", str(p.pid)], capture_output=True)
        else:
            os.killpg(p.pid, 15)


BOOT = Path(__file__).parents[1] / "app" / "boot.py"
CHROME = '--profile-directory="Profile 3" --app-id=abcdefghijklmnop'
windows = pytest.mark.skipif(sys.platform != "win32", reason="ไอคอน .lnk มีเฉพาะ Windows")


def lnk(path, target=None, arguments=""):
    """อ่านไอคอน หรือสร้างใหม่ถ้าให้ target -> (ปลายทาง, ค่าที่ส่ง)"""
    make = "$s.TargetPath=$env:T;$s.Arguments=$env:A;$s.Save();" if target else ""
    out = subprocess.run(["powershell", "-NoProfile", "-Command", f"$s=(New-Object -ComObject WScript.Shell).CreateShortcut($env:L);{make}$s.TargetPath;'|'+$s.Arguments"],
                         env={**os.environ, "L": str(path), "T": str(target or ""), "A": arguments}, capture_output=True, text=True, check=True).stdout
    a, b = out.split("|", 1)
    return a.strip(), b.strip()


@windows
def test_shortcut_leaves_the_web_app_icon_alone(tmp_path):
    chrome = tmp_path / "chrome_proxy.exe"
    chrome.write_bytes(b"")
    lnk(tmp_path / "Any TradingView.lnk", chrome, CHROME)
    for _ in range(2):  # ลงซ้ำได้ ไม่งอกไอคอนเพิ่ม
        subprocess.run([sys.executable, "-X", "utf8", BOOT, "--shortcut"], env={**os.environ, "ATV_DESKTOP": str(tmp_path)}, check=True)
    assert lnk(tmp_path / "Any TradingView.lnk") == (str(chrome), CHROME)
    assert lnk(tmp_path / "Any TradingView PC.lnk") == (str(BOOT.parents[1] / "start-windows.bat"), "")
    assert len(list(tmp_path.glob("*.lnk"))) == 2


@windows
def test_broken_icon_opens_and_is_repaired(tmp_path):
    """ไอคอนที่ 1.2.1 ทำเสีย: ค่าของ Chrome ติดอยู่ โปรแกรมต้องเปิดได้และล้างค่านั้นออก"""
    icon = tmp_path / "Any TradingView.lnk"
    lnk(icon, BOOT.parents[1] / "start-windows.bat", CHROME)
    r = subprocess.run([sys.executable, "-X", "utf8", BOOT, "--profile-directory=Profile 3", "--app-id=abcdefghijklmnop", "--no-update", "--selftest"],
                       env={**os.environ, "ATV_DESKTOP": str(tmp_path)}, capture_output=True, text=True, encoding="utf-8")
    assert r.returncode == 0 and "selftest ok" in r.stdout, r.stdout + r.stderr
    assert lnk(icon) == (str(BOOT.parents[1] / "start-windows.bat"), "")
    assert [p.name for p in tmp_path.glob("*.lnk")] == [icon.name]
