"""หุ้นไทย: Yahoo ใช้คำตอบตัวอย่าง, Settrade ใช้เซิร์ฟเวอร์ปลอมที่ทำตามวิธีสื่อสารใน SDK ทางการ (settrade-v2 2.3.0)"""
import base64
import json
import sys
import threading
import time
from datetime import date, datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import pytest

sys.path.insert(0, str(Path(__file__).parents[1] / "app"))
from providers import ProviderError  # noqa: E402
from sources import builtin  # noqa: E402
from sources import settrade as st  # noqa: E402

UTC = timezone.utc
KEY = 0xC9AFA9D845BA75166B5C215767B1D6934E50C3DB36E89B127B8A622B120F6721


def ms(*a):
    return int(datetime(*a, tzinfo=UTC).timestamp() * 1000)


# ---------- Yahoo ----------
def th(*a):
    return int(datetime(*a, tzinfo=timezone(timedelta(hours=7))).timestamp())


@pytest.fixture
def yahoo(monkeypatch):
    y = builtin()["yahoo_thai"]()
    y.calls, y.down = [], False

    def fake(url, params=None, headers=None, timeout=10):
        y.calls.append(url)
        if y.down:
            raise ProviderError("HTTP 429")
        if "spark" in url:
            return {"spark": {"result": [{"symbol": s, "response": [{"meta": {"regularMarketPrice": 38.400001, "chartPreviousClose": 38.2}}]} for s in params["symbols"].split(",") if s != "AOT.BK"]}}
        if params["interval"] == "60m":
            t = [th(2026, 12, 22, 10), th(2026, 12, 22, 12), th(2026, 12, 22, 16), th(2026, 12, 23, 10), th(2026, 12, 23, 11, 7)]
            q = {"open": [10, None, 11, 12, 13], "high": [12, None, 12, 13, 13], "low": [9, None, 10, 12, 13], "close": [11, None, 12, 13, 13.5], "volume": [5, None, 6, 7, 0]}
        else:
            t, q = [], {}
        return {"chart": {"result": [{"timestamp": t, "indicators": {"quote": [q]}}]}}
    monkeypatch.setattr(y, "get_json", fake)
    return y


def test_yahoo_bars_are_thai_time_without_empty_rows(yahoo):
    rows = yahoo.bars("PTT", "H1", 100)
    assert [r["timestamp"] for r in rows] == [ms(2026, 12, 22, 10), ms(2026, 12, 22, 16), ms(2026, 12, 23, 10), ms(2026, 12, 23, 11)]
    assert rows[-1]["high"] == 13.5  # ราคาปิดอยู่ในแท่งเสมอ
    day = yahoo.bars("SET", "D1", 100)  # ดัชนีไม่มีแท่งวันจากต้นทาง
    assert [(r["timestamp"], r["open"], r["high"], r["low"], r["close"], r["volume"]) for r in day] == [(ms(2026, 12, 22), 10, 12, 9, 12, 11), (ms(2026, 12, 23), 12, 13.5, 12, 13.5, 7)]
    assert yahoo.bars("PTT", "H1", 1, ms(2026, 12, 23, 10))[0]["timestamp"] == ms(2026, 12, 22, 16)


def test_yahoo_asks_all_quotes_at_once_and_rests_after_errors(yahoo):
    q = [yahoo.quote(s) for s in ("SET", "PTT", "KBANK")]
    assert len(yahoo.calls) == 1 and q[1] == {"symbol": "PTT", "bid": 38.4, "ask": 38.4, "price": 38.4, "prev": 38.2}
    with pytest.raises(ProviderError):
        yahoo.quote("AOT")
    assert yahoo.late and "ช้า" in yahoo.label and yahoo.status()["late"] == yahoo.late
    yahoo.down, yahoo._cache = True, {k: v for k, v in yahoo._cache.items() if k == "symbols"}
    n = len(yahoo.calls)
    for _ in range(5):
        with pytest.raises(ProviderError):
            yahoo.quote("PTT")
    assert len(yahoo.calls) == n + 1


# ---------- Settrade ----------
def verify(pub, text, sig):
    raw = bytes.fromhex(sig)
    assert raw[0] == 0x30 and raw[1] == len(raw) - 2 and raw[2] == 2
    n = raw[3]
    r, s = int.from_bytes(raw[4:4 + n], "big"), int.from_bytes(raw[6 + n:], "big")
    e, w = int.from_bytes(st.hashlib.sha256(text.encode()).digest(), "big"), pow(s, -1, st.N)
    return st.add(st.times(e * w % st.N, st.G), st.times(r * w % st.N, pub))[0] % st.N == r


def test_signature_matches_rfc6979_vector():
    sig = st.sign(KEY, "sample", 0xA6E3C57DD01ABE90086538398355DD4C3B17AA873382B0F24D6129493D8AAD60)
    assert sig == ("3046022100efd48b2aacb6a8fd1140dd9cd45e81d69d2c877b56aaf991c34d0ea84eaf3716"
                   "022100f7cb1c942d657c41d436c7a1b6e29f65f3e900dbb9aff4064dc4ab2f843acda8")


@pytest.fixture
def server():
    class S(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def reply(self, code, d):
            b = json.dumps(d).encode()
            self.send_response(code)
            self.send_header("Content-Length", str(len(b)))
            self.end_headers()
            self.wfile.write(b)

        def token(self):
            box.n += 1
            box.token = f"T{box.n}"
            self.reply(200, {"token_type": "Bearer", "access_token": box.token, "refresh_token": "R" + box.token, "expires_in": box.life})

        def do_POST(self):
            d = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            box.log.append(self.path.rsplit("/", 1)[1])
            assert self.path.startswith("/api/oam/v1/023/broker-apps/ALGO/")
            if self.path.endswith("/refresh-token"):
                return self.token() if d["refreshToken"] == "R" + box.token else self.reply(401, {"code": "OAM-02", "message": "expired"})
            if d["apiKey"] != "app1" or not verify(st.times(KEY, st.G), f"app1.{d['params']}.{d['timestamp']}", d["signature"]):
                return self.reply(401, {"code": "OAM-01", "message": "Invalid signature"})
            self.token()

        def do_GET(self):
            u = urlparse(self.path)
            q = {k: v[0] for k, v in parse_qs(u.query).items()}
            if self.headers["Authorization"] != "Bearer " + box.token:
                return self.reply(401, {"code": "API-401", "message": "Unauthorized"})
            if "/quote/" in u.path:
                assert u.path.startswith("/api/marketdata/v3/023/quote/")
                s = u.path.rsplit("/", 1)[1]
                box.asked.append(s)
                if s in box.closed:
                    return self.reply(200, {"symbol": s, "last": None, "change": None})
                return self.reply(200, {"symbol": s, "last": 990.5, "change": -1.5}) if s not in box.missing else self.reply(404, {"code": "MKT-404", "message": "not found"})
            assert u.path == "/api/techchart/v3/023/candlesticks"
            step = {"1m": 60, "60m": 3600, "1d": 86400}[q["interval"]]
            end = int(datetime.fromisoformat(q["end"]).replace(tzinfo=UTC).timestamp()) - 25200 if "end" in q else box.now
            last = (end + 25200) // step * step - 25200
            t = [x for x in range(last - step * (min(int(q["limit"]), 300) - 1), last + 1, step) if x >= box.now - 1000 * step]
            v = [float(x // step % 50 + 900) for x in t]
            self.reply(200, {"time": t, "open": v, "high": [x + 2 for x in v], "low": [x - 2 for x in v], "close": [x + 1 for x in v], "volume": [1] * len(t), "value": [0] * len(t), "lastSequence": 1})

    class Box:
        n, token, life, log, asked, missing, closed, now = 0, "", 3600, [], [], set(), set(), int(time.time())
    box = Box()
    box.log, box.asked, box.missing, box.closed = [], [], set(), set()
    web = ThreadingHTTPServer(("127.0.0.1", 0), S)
    threading.Thread(target=web.serve_forever, daemon=True).start()
    box.url = f"http://127.0.0.1:{web.server_port}"
    yield box
    web.shutdown()


def settrade(box, **change):
    s = builtin()["settrade"]()
    s.hosts = {"prod": (box.url, box.url)}
    s.login = {"app_id": "app1", "secret": base64.b64encode(KEY.to_bytes(32, "big")).decode(), "app_code": "ALGO", "broker": "023", "more": "", **change}
    s.connect()
    return s


def test_settrade_login_and_prices(server):
    s = settrade(server, more="ptth27, NEWCO ../x")
    names = [x["name"] for x in s.symbols()]
    assert names[0].startswith("S50") and {"PTT", "SET", "PTTH27", "NEWCO"} <= set(names) and "../X" not in names
    q = s.quote(names[0])
    assert q["price"] == 990.5 and q["prev"] == 992
    n = len(server.asked)
    for x in s.symbols():
        if x["visible"]:
            s.quote(x["name"])
    assert len(server.asked) == n  # ทั้งกระดานถามไปพร้อมกันแล้ว
    rows = s.bars("PTT", "H1", 700)  # ต้นทางให้ครั้งละ 300
    t = [r["timestamp"] for r in rows]
    assert len(t) == 700 and all(b - a == 3_600_000 for a, b in zip(t, t[1:])) and t[-1] == (server.now + 25200) // 3600 * 3_600_000
    older = s.bars("PTT", "H1", 5000, t[0])
    assert older[-1]["timestamp"] == t[0] - 3_600_000 and len(older) < 400
    day = s.bars("PTT", "D1", 5)
    assert all(r["timestamp"] % 86_400_000 == 0 for r in day)  # เที่ยงคืนไทย
    assert len(s.bars("PTT", "H4", 20)) == 20
    server.closed = {"PTT"}
    s._cache.clear()
    assert s.quote("PTT")["price"] == s.bars("PTT", "D1", 1)[0]["close"]  # ตลาดยังไม่เปิด ใช้ราคาปิดล่าสุด
    server.missing = {"AOT"}
    s._cache.clear()
    assert s.quote("PTT")["price"]  # ตัวเดียวเสียไม่ลากทั้งกระดาน
    with pytest.raises(ProviderError):
        s.quote("AOT")
    s.close()


def test_settrade_bad_keys_are_explained(server):
    for change, text in (({"secret": "ไม่ใช่"}, "App Secret"), ({"broker": "02/3"}, "Broker ID"), ({"app_id": "app2"}, "Invalid signature")):
        with pytest.raises(ProviderError, match=text):
            settrade(server, **change)
    server.missing = {st.contracts("S50")[0], "PTT"}
    with pytest.raises(ProviderError, match="ล็อกอินผ่านแล้ว"):
        settrade(server)


def test_settrade_does_not_fight_with_another_program(server, monkeypatch):
    class Noon(datetime):
        hour_ = 12

        @classmethod
        def now(cls, tz=None):
            return datetime.now(tz).replace(hour=cls.hour_, minute=30)
    monkeypatch.setattr(st, "datetime", Noon)
    s = settrade(server)
    s.since = Noon.now(st.TH).timestamp() - 60
    server.token = "ของบอต"  # บอตล็อกอินด้วยกุญแจเดียวกัน เราหลุด
    server.log.clear()
    for _ in range(3):
        s._cache.clear()
        with pytest.raises(ProviderError, match="กุญแจเดียวกัน"):
            s.quote("PTT")
    assert server.log == []  # ไม่ล็อกอินกลับไปเตะบอต
    s = settrade(server)  # ผู้ใช้กดต่อใหม่เอง
    assert s.quote("PTT")["price"]
    # ระบบเขารีเซ็ตตอนตี 3-4: ระหว่างนั้นรอ หลังจากนั้นล็อกอินให้เอง
    s.since -= 86400
    server.token = "รีเซ็ต"
    server.log.clear()
    Noon.hour_ = 3
    s._cache.clear()
    with pytest.raises(ProviderError, match="ตี 3-4"):
        s.quote("PTT")
    Noon.hour_ = 9
    s._cache.clear()
    s.fails.clear()
    assert s.quote("PTT")["price"] and server.log == ["login"]


def test_settrade_renews_before_expiry(server):
    s = settrade(server)
    s.ends = time.time() + 50
    server.log.clear()
    s._cache.clear()
    assert s.quote("PTT")["price"] and server.log == ["refresh-token"]


def test_tfex_contracts_and_sizes():
    assert st.contracts("S50", date(2026, 12, 23)) == ["S50Z26", "S50H27", "S50M27", "S50U27"]
    assert st.contracts("GF10", date(2026, 11, 2)) == ["GF10Z26", "GF10G27", "GF10J27"]
    s = builtin()["settrade"]()
    assert [s.size(x) for x in ("S50H27", "GF10G27", "GO" + "H27", "PTTH27", "PTT", "AMZN80", "SET50")] == [200, 10, 300, 1000, 1, 1, 1]
    assert s.spec("S50H27")["tickValue"] == 20 and s.spec("PTT")["start"] == 100
    assert s.profit("S50H27", "buy", 1, 990, 991) == 200
    assert not any("order" in n for n in dir(s))  # อ่านราคาอย่างเดียว
