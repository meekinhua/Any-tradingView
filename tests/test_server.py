import sys
import time
import types
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

sys.path.insert(0, str(Path(__file__).parents[1] / "app"))
import providers  # noqa: E402
from providers import DemoProvider, MT5Provider, ProviderError  # noqa: E402
from server import check, create_app  # noqa: E402

BASE = "http://127.0.0.1"
NOW = 1_700_006_400


class FakeMT5(types.ModuleType):
    """เลียนแบบ API ของ MetaTrader5 เท่าที่ใช้"""
    TIMEFRAME_M1, TIMEFRAME_M5, TIMEFRAME_M15, TIMEFRAME_M30 = 1, 5, 15, 30
    TIMEFRAME_M2, TIMEFRAME_M3, TIMEFRAME_M10 = 2, 3, 10
    TIMEFRAME_H2, TIMEFRAME_H6, TIMEFRAME_H8, TIMEFRAME_H12 = 16386, 16390, 16392, 16396
    TIMEFRAME_H1, TIMEFRAME_H4, TIMEFRAME_D1, TIMEFRAME_W1, TIMEFRAME_MN1 = 16385, 16388, 16408, 32769, 49153

    def __init__(self):
        super().__init__("MetaTrader5")
        self.up, self.inits, self.tick_time, self.running = True, 0, NOW, True

    def initialize(self, *a, **k):
        self.inits += 1
        return self.up

    def shutdown(self):
        pass

    def last_error(self):
        return (1, "Success") if self.up else (-10004, "No IPC connection")

    def terminal_info(self):
        return types.SimpleNamespace(connected=True, company="Broker") if self.up else None

    def symbols_get(self):
        return (types.SimpleNamespace(name="XAUUSD.m", description="Gold", path="Metals\\XAUUSD.m", digits=2, visible=True),)

    def symbol_select(self, s, on):
        return s == "XAUUSD.m"

    def _row(self, t):
        return dict(time=t, open=1.0, high=3.0, low=.5, close=2.0, tick_volume=7, spread=1, real_volume=0)

    def copy_rates_from_pos(self, s, tf, pos, n):
        return [self._row(NOW - 3600 * i) for i in reversed(range(n))] if self.up else None

    def copy_rates_from(self, s, tf, t, n):
        last = min(t, NOW) // 3600 * 3600
        return [self._row(last - 3600 * i) for i in reversed(range(n))]

    def symbol_info_tick(self, s):
        return types.SimpleNamespace(bid=2.5, ask=2.6, last=0.0, time=self.tick_time)


@pytest.fixture
def fake(monkeypatch):
    m = FakeMT5()
    monkeypatch.setitem(sys.modules, "MetaTrader5", m)
    monkeypatch.setattr(providers, "mt5_running", lambda: m.running)
    return m


def client(p):
    return TestClient(create_app(p, interval=.01), base_url=BASE)


def test_mt5_bars_and_paging(fake):
    c = client(MT5Provider())
    assert c.get("/api/symbols").json()[0]["group"] == "Metals"
    new = c.get("/api/bars", params=dict(symbol="XAUUSD.m", tf="H1", count=5)).json()
    old = c.get("/api/bars", params=dict(symbol="XAUUSD.m", tf="H1", count=5, before=new[0]["timestamp"])).json()
    ts = [b["timestamp"] for b in old + new]
    assert [b - a for a, b in zip(ts, ts[1:])] == [3_600_000] * 9
    assert new[-1]["volume"] == 7


def test_mt5_reconnects(fake):
    c = client(MT5Provider())
    q = dict(symbol="XAUUSD.m", tf="H1", count=5)
    assert c.get("/api/bars", params=q).status_code == 200
    fake.up = False
    assert c.get("/api/bars", params=q).status_code == 503
    fake.up = True
    assert c.get("/api/bars", params=q).status_code == 200
    assert fake.inits == 2


def test_mt5_closed_by_user_is_not_opened_again(fake):
    p = MT5Provider()
    p.bars("XAUUSD.m", "H1", 5)
    fake.up = fake.running = False
    for _ in range(3):
        with pytest.raises(ProviderError):
            p.bars("XAUUSD.m", "H1", 5)
    assert fake.inits == 1  # initialize เปิด MT5 ขึ้นมาเอง ห้ามเรียกตอนผู้ใช้ปิดไปแล้ว


def test_failed_switch_returns_to_the_first_mt5(fake, tmp_path):
    app = create_app(MT5Provider("a"), interval=.01, data=tmp_path)
    hub, first, make = app.state.hub, app.state.hub.provider, app.state.hub.make

    def other(name, path=None, login=None):
        fake.up = False
        return make(name, path, login)
    hub.make = other
    with pytest.raises(ProviderError):
        hub.switch("mt5", "b")
    fake.up = True
    assert hub.provider is first and len(first.bars("XAUUSD.m", "H1", 5)) == 5


def test_bad_input(fake):
    c = client(MT5Provider())
    assert c.get("/api/bars", params=dict(symbol="NOPE", tf="H1")).status_code == 503
    assert c.get("/api/bars", params=dict(symbol="XAUUSD.m", tf="X")).status_code == 400


def test_waits_for_history_sync(fake):
    """MT5 จริงคืนประวัติเก่า + แท่งวันนี้ โดยมีรูตรงกลาง ในครั้งแรกที่ขอ"""
    full, calls = fake.copy_rates_from_pos, []

    def stale_first(s, tf, pos, n):
        calls.append(n)
        rows = full(s, tf, pos, n)
        if len(calls) < 4:
            rows = [dict(r, time=r["time"] - 60 * 86400) for r in rows[:-1]] + rows[-1:]
        return rows
    fake.copy_rates_from_pos = stale_first
    ts = [b["timestamp"] for b in MT5Provider().bars("XAUUSD.m", "H1", 50)]
    assert {b - a for a, b in zip(ts, ts[1:])} == {3_600_000}


def test_real_market_gap_is_accepted_once(fake):
    full = fake.copy_rates_from_pos
    fake.copy_rates_from_pos = lambda s, tf, pos, n: [dict(r, time=r["time"] - 9 * 86400) for r in full(s, tf, pos, n)[:-1]] + full(s, tf, pos, n)[-1:]
    p = MT5Provider()
    p.settle_max = .5
    assert len(p.bars("XAUUSD.m", "H1", 5)) == 5
    t = time.monotonic()
    assert len(p.bars("XAUUSD.m", "H1", 5)) == 5 and time.monotonic() - t < .1


def test_stale_daily_close_is_not_shown(fake):
    """เคยขึ้น BTC -41% เพราะเทียบกับราคาปิดเมื่อสองเดือนก่อน"""
    day = 86400
    fake.copy_rates_from_pos = lambda s, tf, pos, n: [fake._row(NOW - 60 * day), fake._row(NOW)]
    p = MT5Provider()
    assert p.quote("XAUUSD.m")["prev"] is None
    fake.copy_rates_from_pos = lambda s, tf, pos, n: [fake._row(NOW - 3 * day), fake._row(NOW)]
    p.prev_close.clear()
    assert p.quote("XAUUSD.m")["prev"] == 2.0


def test_server_offset_needs_a_moving_price(fake):
    p = MT5Provider()
    now = int(time.time())
    fake.tick_time = now - 3 * 3600  # ตลาดปิดมา 3 ชม. ห้ามเข้าใจว่าเป็น UTC-3
    p.quote("XAUUSD.m"), p.quote("XAUUSD.m")
    assert p.offset is None
    fake.tick_time = now + 2 * 3600
    p.quote("XAUUSD.m")
    assert p.offset == 2


def test_websocket(fake):
    with client(MT5Provider()).websocket_connect("ws://127.0.0.1/ws") as ws:
        ws.send_text("[]")
        ws.send_json(dict(symbol="XAUUSD.m", tf="H1", watch=["XAUUSD.m", "NOPE"]))
        m = ws.receive_json()
    assert len(m["bars"]) == 2 and [q["price"] for q in m["quotes"]] == [2.5]


def test_rejects_other_sites():
    c = client(DemoProvider())
    assert c.get("/api/status", headers={"host": "evil.example"}).status_code == 400
    with pytest.raises(WebSocketDisconnect):
        with c.websocket_connect("ws://127.0.0.1/ws", headers={"origin": "https://evil.example"}):
            pass


def test_static_files_are_revalidated():
    assert client(DemoProvider()).get("/app.js").headers["cache-control"] == "no-cache"


def test_demo_bars_are_contiguous():
    p = DemoProvider()
    new = p.bars("XAUUSD", "M5", 50)
    old = p.bars("XAUUSD", "M5", 50, new[0]["timestamp"])
    ts = [b["timestamp"] for b in old + new]
    assert len(set(b - a for a, b in zip(ts, ts[1:]))) == 1
    assert all(b["low"] <= min(b["open"], b["close"]) <= max(b["open"], b["close"]) <= b["high"] for b in new)


def test_check(fake, capsys):
    assert check(MT5Provider()) == 0
    assert "XAUUSD.m MN1" in capsys.readouterr().out
    fake.up = False
    assert check(MT5Provider()) == 1
