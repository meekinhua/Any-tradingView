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
