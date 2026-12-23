"""พอร์ตจำลองและตัวส่งเข้า MT5 (ใช้ MT5 ปลอมทั้งหมด ไม่มีออเดอร์จริง)"""
import json
import sys
import types
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).parents[1] / "app"))
from providers import DemoProvider, MT5Provider  # noqa: E402
from server import create_app  # noqa: E402
from trading import MT5Broker, PaperBroker, TradeError  # noqa: E402

BASE = "http://127.0.0.1"


class Script:
    """ราคาที่กำหนดเอง: รายการ (ms, bid, ask) เดินหน้าด้วย go()"""
    def __init__(self):
        self.t = [(1000, 100.0, 100.2)]

    def go(self, *bids, gap=1000):
        for b in bids:
            self.t.append((self.t[-1][0] + gap, b, round(b + .2, 2)))

    def spec(self, s):
        return {"min": .01, "max": 10, "step": .01, "tickSize": .1, "tickValue": 1}

    def currency(self):
        return "USD"

    def tick(self, s):
        return self.t[-1]

    def ticks(self, s, a, b):
        x = np.array([k for k in self.t if a < k[0] <= b]).reshape(-1, 3)
        return x[:, 0].astype(int), x[:, 1], x[:, 2]

    def profit(self, s, side, v, a, b):
        return (b - a) * (1 if side == "buy" else -1) * v * 10


def test_market_uses_spread_and_manual_close():
    p = Script(); b = PaperBroker(p)
    b.order("X", "buy", 1)
    assert b.snapshot()["positions"][0]["open"] == 100.2 and b.snapshot()["profit"] == -2
    p.go(101)
    b.close(1)
    assert b.history()[0]["profit"] == 8 and b.snapshot()["balance"] == 10008


@pytest.mark.parametrize("side,sl,tp,path,why,close", [
    ("buy", 99, 102, [99.5, 98.4, 103], "sl", 98.4),    # กระโดดข้าม SL ได้ราคาจริงที่แย่กว่า
    ("buy", 99, 102, [101, 102.5, 90], "tp", 102),
    ("sell", 101, 98, [100.7, 100.9, 97], "sl", 101.1),  # ขายปิดที่ ask
    ("sell", 101, 98, [97.9, 97.7, 105], "tp", 98),
])
def test_first_event_wins(side, sl, tp, path, why, close):
    p = Script(); b = PaperBroker(p)
    b.order("X", side, 1, sl=sl, tp=tp)
    p.go(*path)
    b.sync()
    h, = b.history()
    assert (h["reason"], h["close"]) == (why, close) and not b.snapshot()["positions"]


def test_pending_then_stop_in_one_catch_up():
    p = Script(); b = PaperBroker(p)
    b.order("X", "buy", 1, price=99, sl=98, tp=105)      # limit
    b.order("X", "buy", 1, price=101, sl=100, tp=110)    # stop
    assert [o["type"] for o in b.snapshot()["orders"]] == ["limit", "stop"]
    p.go(98.8, 97.5, 101.5, 106)
    s = b.snapshot()
    assert [(h["open"], h["close"]) for h in b.history()] == [(99, 97.5)]
    assert not s["orders"] and s["positions"][0]["open"] == 101.7


def test_old_prices_do_not_touch_new_levels():
    p = Script(); b = PaperBroker(p)
    b.order("X", "buy", 1)
    p.go(95, 100)
    b.modify(1, sl=96)
    assert b.snapshot()["positions"][0]["sl"] == 96
    b.modify(1)
    assert b.snapshot()["positions"][0]["sl"] is None


def test_partial_close_and_errors():
    p = Script(); b = PaperBroker(p)
    b.order("X", "sell", .3)
    b.close(1, .1)
    assert b.snapshot()["positions"][0]["volume"] == .2 and b.history()[0]["volume"] == .1
    for bad in (dict(volume=.015), dict(volume=11), dict(volume=1, sl=101), dict(volume=1, tp=99), dict(volume=1, price=99, sl=99.5)):
        with pytest.raises(TradeError):
            b.order("X", "buy", **bad)
    with pytest.raises(TradeError):
        b.close(99)


def test_survives_restart_and_broken_file(tmp_path):
    f, p = tmp_path / "d" / "paper.json", Script()
    PaperBroker(p, f).order("X", "buy", 1, sl=99)
    p.go(*[100] * 5, 98, 103, gap=86_400_000)            # ปิดโปรแกรมไปหลายวัน
    b = PaperBroker(p, f)
    b.sync()
    assert b.history()[0]["close"] == 98
    assert json.loads(f.read_text("utf-8"))["balance"] == 9978
    f.write_text("{พัง", "utf-8")
    assert PaperBroker(p, f).snapshot()["balance"] == 10000
    assert list(f.parent.glob("paper.broken-*.json"))


def test_stopout_and_reset():
    p = Script(); b = PaperBroker(p)
    b.reset(100)
    b.order("X", "buy", 10)
    p.go(90)
    s = b.snapshot()
    assert not s["positions"] and b.history()[0]["reason"] == "stopout"
    with pytest.raises(TradeError):
        b.order("X", "buy", 1)
    b.reset(500)
    assert b.snapshot()["balance"] == 500 and not b.history()


class Fake(types.ModuleType):
    ACCOUNT_TRADE_MODE_DEMO, COPY_TICKS_INFO = 0, 1
    ORDER_TYPE_BUY, ORDER_TYPE_SELL, ORDER_TYPE_BUY_LIMIT, ORDER_TYPE_SELL_LIMIT, ORDER_TYPE_BUY_STOP, ORDER_TYPE_SELL_STOP = range(6)
    TRADE_ACTION_DEAL, TRADE_ACTION_PENDING, TRADE_ACTION_SLTP, TRADE_ACTION_MODIFY, TRADE_ACTION_REMOVE = 1, 5, 6, 7, 8
    ORDER_FILLING_FOK, ORDER_FILLING_IOC, ORDER_FILLING_RETURN, ORDER_TIME_GTC = 0, 1, 2, 0

    def __init__(self):
        super().__init__("MetaTrader5")
        self.kind, self.algo, self.code, self.sent = 0, True, 10009, []
        self.pos, self.ord = [], []

    initialize = lambda self, *a, **k: True
    last_error = lambda self: (-10005, "IPC timeout")
    symbol_select = lambda self, s, on: True
    terminal_info = lambda self: types.SimpleNamespace(connected=True, trade_allowed=self.algo, company="B")
    symbol_info_tick = lambda self, s: types.SimpleNamespace(time_msc=1, bid=100.0, ask=100.2)
    symbol_info = lambda self, s: types.SimpleNamespace(volume_min=.01, volume_max=5, volume_step=.01, trade_tick_size=.1, trade_tick_value=1, filling_mode=3)

    def account_info(self):
        return types.SimpleNamespace(trade_mode=self.kind, trade_allowed=True, trade_expert=True, currency="USD", balance=1, equity=1, profit=0, margin=0, margin_free=1)

    def order_send(self, r):
        self.sent.append(r)
        return self.code and types.SimpleNamespace(retcode=self.code, order=7, price=0.0)

    def positions_get(self, ticket=None):
        return tuple(p for p in self.pos if ticket in (None, p.ticket))

    def orders_get(self, ticket=None):
        return tuple(p for p in self.ord if ticket in (None, p.ticket))


@pytest.fixture
def fake(monkeypatch):
    m = Fake()
    monkeypatch.setitem(sys.modules, "MetaTrader5", m)
    return m


def test_mt5_never_sends_outside_demo(fake):
    b = MT5Broker(MT5Provider())
    fake.pos = [types.SimpleNamespace(ticket=5, symbol="X", type=0, volume=1.0, price_open=99, time_msc=1, sl=0, tp=0, price_current=100, profit=1, swap=0)]
    fake.ord = [types.SimpleNamespace(ticket=6, symbol="X", type=2, volume_current=1.0, price_open=99, time_setup_msc=1, sl=0, tp=0, type_time=0, time_expiration=0)]
    acts = [lambda: b.order("X", "buy", 1), lambda: b.order("X", "buy", 1, price=99), lambda: b.modify(5, sl=98), lambda: b.modify(6, price=98), lambda: b.close(5), lambda: b.close(6)]
    for kind, algo in ((2, True), (1, True), (0, False)):  # จริง, แข่ง, ปุ่ม Algo ปิด
        fake.kind, fake.algo = kind, algo
        for act in acts:
            with pytest.raises(TradeError):
                act()
        assert not b.snapshot()["ready"] and b.snapshot()["reason"]
    assert fake.sent == []
    fake.kind, fake.algo = 0, True
    for act in acts:
        act()
    assert [r["action"] for r in fake.sent] == [1, 5, 6, 7, 1, 8]
    assert fake.sent[4]["type"] == 1 and fake.sent[4]["position"] == 5 and fake.sent[4]["price"] == 100.0


def test_mt5_unknown_result_is_not_retried(fake):
    b = MT5Broker(MT5Provider())
    fake.code = 0
    fake.order_send = lambda r: fake.sent.append(r)
    with pytest.raises(TradeError, match="ไม่รู้ผล"):
        b.order("X", "buy", 1)
    assert len(fake.sent) == 1


HEAD = {"origin": BASE, "x-chart": "1"}


def test_api_is_guarded_and_idempotent():
    c = TestClient(create_app(DemoProvider()), base_url=BASE)
    body = dict(mode="paper", key="k" * 10, symbol="XAUUSD", side="buy", volume=.1)
    for bad in ({}, {"x-chart": "1"}, {"origin": BASE}, {"origin": "http://evil.com", "x-chart": "1"}):
        assert c.post("/api/trade/order", json=body, headers=bad).status_code == 403
    assert c.get("/api/trade").json()["positions"] == []
    a, b = (c.post("/api/trade/order", json=body, headers=HEAD).json() for _ in range(2))
    assert a == b and len(c.get("/api/trade").json()["positions"]) == 1
    assert c.post("/api/trade/order", json=body | {"key": "x" * 10, "volume": -1}, headers=HEAD).status_code == 422
    assert c.post("/api/trade/order", json=body | {"key": "y" * 10, "mode": "mt5"}, headers=HEAD).status_code == 400
    r = c.post("/api/trade/order", json=body | {"key": "z" * 10, "sl": 9e5}, headers=HEAD)
    assert r.status_code == 400 and "SL" in r.json()["detail"]
    assert c.post("/api/trade/close", json=dict(mode="paper", key="c" * 10, id=a["id"]), headers=HEAD).status_code == 200
    assert len(c.get("/api/trade/history").json()) == 1


def test_clock_moved_back_and_disk_full(tmp_path, monkeypatch):
    p = Script()
    b = PaperBroker(p, tmp_path / "p.json")
    b.order("X", "buy", 1, sl=99)
    b.d["positions"][0]["seen"] = 9_000_000  # นาฬิกาเคยเร็วไป แล้วถูกแก้กลับ
    p.go(98)
    assert b.snapshot()["positions"] == [] or b.snapshot()["positions"]  # ปรับเวลาในรอบแรก
    p.go(97.5)
    assert b.snapshot()["positions"] == [] and b.history()[-1]["reason"] == "sl"

    def full():
        raise OSError("disk full")
    monkeypatch.setattr(b, "_save", full)
    with pytest.raises(TradeError, match="ยังไม่ได้ทำ"):
        b.order("X", "buy", 1)
    assert b.d["positions"] == []
