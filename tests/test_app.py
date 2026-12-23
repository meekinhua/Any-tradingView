"""แหล่งราคา หน้าตั้งค่า และไฟล์ที่ผู้ใช้ปั้นเอง"""
import json
import sys
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

ROOT = Path(__file__).parents[1]
sys.path.insert(0, str(ROOT / "app"))
import setup  # noqa: E402
from providers import DemoProvider, Offline, ProviderError  # noqa: E402
from server import create_app  # noqa: E402
from sources import Source, load_custom  # noqa: E402

BASE = "http://127.0.0.1"
OK = {"origin": BASE, "x-chart": "1"}
MINE = '''
from sources import Source
class Mine(Source):
    name, label = "mine", "ของฉัน"
    def symbols(self): return [{"name": "AAA", "description": "", "group": "", "digits": 2, "visible": True}]
    def bars(self, symbol, tf, count, before_ms=None): return [{"timestamp": 60000 * i, "open": 1, "high": 2, "low": 1, "close": 2, "volume": 1} for i in range(count)]
    def quote(self, symbol): return {"symbol": symbol, "bid": 2, "ask": 2.1, "price": 2, "prev": None}
'''


@pytest.fixture
def home(tmp_path, monkeypatch):
    monkeypatch.setattr(setup, "DATA", tmp_path / "data")
    for d in ("sources", "indicators"):
        (tmp_path / "custom" / d).mkdir(parents=True)
    return tmp_path


def client(home):
    return TestClient(create_app(DemoProvider(), interval=.01, data=home / "data", custom=home / "custom"), base_url=BASE)


def test_first_run_then_pick(home):
    (home / "custom/sources/mine.py").write_text(MINE, "utf-8")
    c = client(home)
    info = c.get("/api/setup").json()
    assert info["source"] is None and info["using"] == "demo" and info["link"].startswith("https://one.toexness.com/")
    assert "mine" in [s["name"] for s in info["sources"]]
    assert c.post("/api/source", json={"name": "mine"}).status_code == 403  # เว็บอื่นสั่งสลับไม่ได้
    assert c.post("/api/source", json={"name": "mine"}, headers=OK).status_code == 200
    assert c.get("/api/symbols").json()[0]["name"] == "AAA"
    assert c.get("/api/setup").json()["source"] == "mine"
    assert c.get("/api/trade", params={"mode": "mt5"}).status_code == 400
    r = c.post("/api/trade/order", headers=OK, json={"mode": "paper", "key": "k" * 8, "symbol": "AAA", "side": "buy", "volume": 1})
    assert r.status_code == 200, r.text
    assert (home / "data/paper-mine.json").exists() and len(c.get("/api/trade").json()["positions"]) == 1
    c.post("/api/source", json={"name": "demo"}, headers=OK)
    assert c.get("/api/trade").json()["positions"] == []  # พอร์ตจำลองแยกตามแหล่งราคา


LOGIN = MINE.replace('name, label = "mine", "ของฉัน"', """name, label = "mine", "ของฉัน"
    fields = [{"key": "id", "label": "เลขบัญชี"}, {"key": "pw", "label": "รหัส", "secret": True}, {"key": "otp", "label": "OTP", "once": True}]
    def connect(self):
        if self.login["pw"] != "ถูก": raise __import__("sources").ProviderError("รหัสไม่ถูก")""")


def test_login_source(home):
    (home / "custom/sources/mine.py").write_text(LOGIN, "utf-8")
    c = client(home)
    go = lambda **login: c.post("/api/source", json={"name": "mine", "login": login}, headers=OK)  # noqa: E731
    mine = lambda: next(s for s in c.get("/api/setup").json()["sources"] if s["name"] == "mine")  # noqa: E731
    assert "เลขบัญชี" in go().json()["detail"]
    assert go(id="1234567", pw="ผิด", otp="9").json()["detail"] == "รหัสไม่ถูก"
    assert not any(f["saved"] for f in mine()["fields"])  # ล็อกอินไม่ผ่าน = ไม่เก็บ
    assert go(id="1234567", pw="ถูก", otp="9").status_code == 200
    assert [f["saved"] for f in mine()["fields"]] == [True, True, False]
    assert "ถูก" not in json.dumps(mine(), ensure_ascii=False) and "1234567" not in c.get("/api/setup").text
    if sys.platform == "win32":
        assert b"1234567" not in (home / "data/logins.dat").read_bytes()
    assert "OTP" in go().json()["detail"] and go(otp="8").status_code == 200  # ใช้ค่าที่บันทึกไว้
    again = create_app(DemoProvider(), data=home / "data", custom=home / "custom").state.hub
    again.start("mine")  # เปิดโปรแกรมใหม่: ต้องใส่ OTP อีกครั้ง โปรแกรมยังเปิดได้
    assert again.provider.name == "demo" and "OTP" in again.trouble and not again.again  # รหัสขาด: ลองซ้ำเองไม่ช่วย
    assert c.post("/api/source/forget", json={"name": "mine"}).status_code == 403
    c.post("/api/source/forget", json={"name": "mine"}, headers=OK)
    assert not any(f["saved"] for f in mine()["fields"])


def test_broken_custom_files_do_not_stop_the_app(home):
    (home / "custom/sources/bad.py").write_text("import nothing_here", "utf-8")
    (home / "custom/sources/half.py").write_text("from sources import Source\nclass H(Source):\n    name='half'\n", "utf-8")
    c = client(home)
    info = c.get("/api/setup").json()
    assert "bad.py" in info["errors"][0]
    r = c.post("/api/source", json={"name": "half"}, headers=OK)
    assert r.status_code == 503 and "ยังเขียนไม่ครบ" in r.json()["detail"]
    assert c.get("/api/status").json()["provider"] == "demo" and c.get("/api/setup").json()["source"] is None


def test_unknown_mt5_path_is_refused(home):
    assert client(home).post("/api/source", json={"name": "mt5", "mt5_path": "C:/evil.exe"}, headers=OK).status_code == 400


def test_custom_indicators_are_listed(home):
    (home / "custom/indicators/a b.js").write_text("1", "utf-8")
    (home / "custom/indicators/_off.js").write_text("1", "utf-8")
    c = client(home)
    text = c.get("/custom/list.js").text
    assert "a%20b.js" in text and "_off" not in text and "</script" not in text
    assert c.get("/custom/indicators/a%20b.js").text == "1"
    assert c.get("/custom/indicators/..%2f..%2fdata%2fsettings.json").status_code == 404


def test_update_note_is_shown_once(home):
    (home / "data").mkdir()
    (home / "data/updated.json").write_text(json.dumps({"from": "1", "to": "2", "notes": ""}), "utf-8")
    c = client(home)
    assert c.get("/api/setup").json()["updated"]["to"] == "2" and c.get("/api/setup").json()["updated"] is None


def test_paper_uses_minute_bars_for_the_time_it_was_closed():
    class S(Source):
        def quote(self, s): return {"bid": 10, "ask": 10.5}
        def bars(self, s, tf, n, before=None): return [{"timestamp": 0, "open": 5, "high": 9, "low": 1, "close": 6}]
    s = S()
    s._now = lambda: 600_000
    t, bid, ask = s.ticks("X", -1, 600_000)
    assert list(bid) == [5, 1, 9, 6, 10] and ask[0] == 5.5 and list(t) == sorted(t)


def test_csv_example(tmp_path):
    found, errors = load_custom(ROOT / "custom" / "sources")
    assert not errors
    cls = found["csv"]
    sys.modules[cls.__module__].FOLDER = tmp_path
    with pytest.raises(ProviderError):
        cls().symbols()
    rows = "\n".join(f"2026-01-05 10:{m:02d},{m + 1}.25,{m + 2},{m},{m + 1.5},3" for m in range(0, 60, 5))
    (tmp_path / "MY_GOLD_M5.csv").write_text("time,open,high,low,close,volume\n" + rows, "utf-8")
    s = cls()
    assert s.symbols()[0]["name"] == "MY_GOLD" and len(s.bars("MY_GOLD", "M5", 100)) == 12
    h = s.bars("MY_GOLD", "H1", 100)
    assert len(h) == 1 and (h[0]["open"], h[0]["high"], h[0]["low"], h[0]["volume"]) == (1.25, 57, 0, 36)


def test_cache_calls_once():
    s, n = Source(), []
    for _ in range(5):
        s.cached("a", 60, lambda: n.append(time.time()))
    assert len(n) == 1

def test_paper_catch_up_uses_only_prices_after_entry():
    class S(Source):
        def quote(self, s): return {"bid": 10, "ask": 10.5}
        def bars(self, s, tf, n, before=None): return [{"timestamp": 60_000 * i, "open": 5, "high": 9, "low": 1, "close": 6} for i in range(3)]
    s = S()
    s._now = lambda: 9 * 86_400_000
    t, bid, _ = s.ticks("X", 30_000, 100_000_000)
    assert min(t) > 60_000 and 10 not in bid  # แท่งที่เริ่มก่อนเข้าไม่นับ และไม่เอาราคาตอนนี้ไปใส่ในวันเก่า


def test_source_that_is_offline_at_start_comes_back(home):
    hub = client(home).app.state.hub
    up = []

    def make(name, path=None, login=None):
        if not up:
            raise Offline("เน็ตหลุด")
        return DemoProvider()
    hub.make = make
    assert not hub.start("mine") and hub.trouble == "เน็ตหลุด" and hub.again
    up.append(1)
    assert hub.retry() and not hub.trouble and not hub.again


def test_custom_source_that_crashes_is_reported(home):
    (home / "custom/sources/mine.py").write_text(MINE.replace("return {\"symbol\"", "return [][1]; {\"symbol\""), "utf-8")
    c = client(home)
    assert c.post("/api/source", json={"name": "mine"}, headers=OK).status_code == 200
    r = c.get("/api/spec", params={"symbol": "AAA"})
    assert r.status_code in (200, 503)
    with c.websocket_connect("ws://127.0.0.1/ws") as ws:
        ws.send_json({"symbol": "AAA", "tf": "H1", "watch": ["AAA"]})
        m = ws.receive_json()
        while not m["bars"]:
            m = ws.receive_json()
        assert m["quotes"] == [] and m["source"] == "mine"


def test_csv_folder_skips_bad_files(home):
    import shutil
    shutil.copy(ROOT / "custom/sources/csv_folder.py", home / "custom/sources")
    folder = home / "custom/csv"
    folder.mkdir()
    (folder / "GOLD_D1.csv").write_bytes("time,open,high,low,close,หมายเหตุ\n20260105,1,2,1,2,ดี\n20260106,,,,,วันหยุด\n20260107,2,3,2,3,\n".encode("cp874"))
    (folder / "EMPTY_D1.csv").write_text("time,open,high,low,close\n", "utf-8")
    (folder / "BAD_D1.csv").write_text("a,b\n1,2\n", "utf-8")
    c = client(home)
    r = c.post("/api/source", json={"name": "csv"}, headers=OK)
    assert r.status_code == 200, r.text
    assert [s["name"] for s in c.get("/api/symbols").json()] == ["GOLD"]
    bars = c.get("/api/bars", params={"symbol": "GOLD", "tf": "D1"}).json()
    assert [b["timestamp"] for b in bars] == [1767571200000, 1767744000000]


def test_restart_only_when_the_launcher_can_do_it(home):
    c = client(home)
    assert c.post("/api/restart").status_code == 403
    assert c.post("/api/restart", headers=OK).status_code == 400
