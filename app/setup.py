"""สิ่งที่หน้าช่วยตั้งค่าต้องรู้: ค่าที่บันทึกไว้, เครื่องนี้มี MT5 ไหม, รุ่นของโปรแกรม"""
import glob
import json
import os
import subprocess
import sys
from pathlib import Path

APP = Path(__file__).resolve().parent
ROOT = APP.parent
DATA = Path(os.environ.get("ATV_DATA") or ROOT / "data")
CUSTOM = Path(os.environ.get("ATV_CUSTOM") or ROOT / "custom")
CONFIG = json.loads((APP / "config.json").read_text("utf-8"))
VERSION = (APP / "VERSION").read_text("utf-8").strip()
DEFAULTS = {"source": None, "mt5_path": None, "auto_update": True}


def read_settings():
    try:
        saved = json.loads((DATA / "settings.json").read_text("utf-8"))
        return {k: saved.get(k, v) for k, v in DEFAULTS.items()}
    except (OSError, ValueError, AttributeError):
        return dict(DEFAULTS)


def write_settings(**new):
    DATA.mkdir(parents=True, exist_ok=True)
    tmp = DATA / "settings.tmp"
    tmp.write_text(json.dumps({**read_settings(), **new}, ensure_ascii=False, indent=1), "utf-8")
    os.replace(tmp, DATA / "settings.json")


def pop_update_note():
    """ข้อความ "อัปเดตแล้ว" โชว์ครั้งเดียว"""
    f = DATA / "updated.json"
    try:
        note = json.loads(f.read_text("utf-8"))
        f.unlink()
        return note
    except (OSError, ValueError):
        return None


def find_mt5():
    """ดูเฉยๆ ไม่เปิด MT5 ขึ้นมา"""
    if sys.platform != "win32":
        return {"supported": False, "installed": [], "running": False}
    roots = {os.environ.get(k) for k in ("ProgramFiles", "ProgramW6432", "ProgramFiles(x86)")} - {None}
    paths = sorted({p for r in roots for p in glob.glob(os.path.join(glob.escape(r), "*", "terminal64.exe"))}, key=lambda p: ("exness" not in p.lower(), p))
    try:
        out = subprocess.run(["tasklist", "/FI", "IMAGENAME eq terminal64.exe", "/FO", "CSV", "/NH"], capture_output=True, timeout=8,
                             creationflags=subprocess.CREATE_NO_WINDOW).stdout
        running = b"terminal64.exe" in out.lower()
    except (OSError, subprocess.SubprocessError):
        running = False
    return {"supported": True, "installed": [{"path": p, "name": Path(p).parent.name} for p in paths], "running": running}
