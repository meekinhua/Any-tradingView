"""รุ่นเว็บ: พอร์ตจำลองใน browser ต้องคิดเหมือนรุ่นติดตั้งทุกขั้น และไฟล์ที่สร้างต้องครบ"""
import json
import random
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest

ROOT = Path(__file__).parents[1]
sys.path.insert(0, str(ROOT / "app"))
from trading import PaperBroker, TradeError  # noqa: E402


class Fake:
    def __init__(self):
        self.now = (0, 100.0, 100.2)

    def tick(self, s):
        return self.now

    def ticks(self, s, a, b):
        t, bid, ask = self.now
        return np.array([t]), np.array([bid]), np.array([ask])

    def spec(self, s):
        return {"min": .01, "max": 50, "step": .01, "tickSize": .1}

    def profit(self, s, side, v, a, b):
        return (b - a) * (1 if side == "buy" else -1) * v * 10

    def currency(self):
        return "USD"


def script(seed):
    r, p, t, steps = random.Random(seed), 1000, 1_000_000, []
    for i in range(250):
        p, t = max(200, p + r.randint(-14, 14)), t + 1000
        bid = p / 10
        s = {"t": t, "bid": bid, "ask": round(bid + .2, 1)}
        near = lambda: round(bid + r.randint(-60, 60) / 10, 1)  # noqa: E731
        maybe = lambda: near() if r.random() < .6 else None  # noqa: E731
        k = r.random()
        if k < .3:
            s |= {"op": "order", "body": {"symbol": "A", "side": r.choice(["buy", "sell"]), "volume": r.choice([.01, .5, 1, 2.55, .005, 60]), "price": near() if r.random() < .5 else None, "sl": maybe(), "tp": maybe()}}
        elif k < .45:
            s |= {"op": "modify", "body": {"id": r.randint(1, max(1, i // 4)), "price": maybe(), "sl": maybe(), "tp": maybe()}}
        elif k < .55:
            s |= {"op": "close", "body": {"id": r.randint(1, max(1, i // 4)), "volume": r.choice([None, .5, 1])}}
        steps.append(s)
    return steps


@pytest.mark.skipif(not shutil.which("node"), reason="ไม่มี node")
@pytest.mark.parametrize("seed", range(6))
def test_paper_same_as_python(seed):
    steps, p = script(seed), Fake()
    b, out = PaperBroker(p), []
    for s in steps:
        p.now = (s["t"], s["bid"], s["ask"])
        b.sync()
        err = None
        if s.get("op"):
            try:
                getattr(b, s["op"])(**s["body"])
            except TradeError as e:
                err = str(e)
        x = b.snapshot()
        out.append([err, x["balance"], x["equity"], [[q[k] for k in ("id", "side", "volume", "open", "sl", "tp")] for q in x["positions"]], [[q[k] for k in ("id", "type", "price")] for q in x["orders"]]])
    r = subprocess.run(["node", str(ROOT / "tests/web_paper.js")], input=json.dumps({"steps": steps}), capture_output=True, text=True, encoding="utf-8", timeout=60)
    assert r.returncode == 0, r.stderr
    web = json.loads(r.stdout)
    for i, (mine, theirs) in enumerate(zip(out, web["out"])):
        assert mine[0] == theirs[0] and mine[3:] == theirs[3:] and mine[1:3] == pytest.approx(theirs[1:3], abs=.011 * (i + 1) ** .5), (i, steps[i], mine, theirs)
    assert [[h[k] for k in ("id", "close", "closeTime", "reason", "volume")] for h in b.history()] == [[*h[:3], *h[4:]] for h in web["history"]]
    assert len(web["history"]) > 10


def test_build(tmp_path):
    subprocess.run([sys.executable, str(ROOT / "tools/build_web.py"), str(tmp_path / "web")], check=True, capture_output=True)
    html, sw = (tmp_path / "web/index.html").read_text("utf-8"), (tmp_path / "web/sw.js").read_text("utf-8")
    assert "/custom/" not in html and "__" not in sw and html.index("backend.js") < html.index("app.js")
    for f in json.loads(sw.split("FILES = ")[1].split(";")[0]):
        assert f == "./" or (tmp_path / "web" / f).is_file()


@pytest.mark.skipif(not shutil.which("node"), reason="ไม่มี node")
def test_stop_is_seen_while_the_tab_was_asleep():
    """แท็บที่ซ่อนอยู่ตื่นนาทีละครั้ง: ราคาที่แตะ SL แล้วเด้งกลับต้องนับ แต่ของก่อนเข้าไม้ห้ามนับ"""
    m, bar = 60_000, lambda t, low: {"timestamp": t, "open": 100, "high": 101, "low": low, "close": 100, "volume": 1}  # noqa: E731
    buy = {"t": 100 * m + 30_000, "bid": 100, "ask": 100.2, "op": "order", "body": {"symbol": "A", "side": "buy", "volume": 1, "price": None, "sl": 98, "tp": None}}
    before = {"t": 101 * m, "bid": 100, "ask": 100.2, "bars": {"M1": [bar(100 * m, 90)]}}
    inside = {"t": 102 * m + 5000, "bid": 100, "ask": 100.2, "bars": {"M1": [bar(100 * m, 90), bar(101 * m, 97), bar(102 * m, 99)]}}
    long = {"t": 100 * m + 6 * 86_400_000, "bid": 100, "ask": 100.2, "bars": {"M5": [bar(200 * m, 97)]}}

    def reasons(*steps):
        r = subprocess.run(["node", str(ROOT / "tests/web_paper.js")], input=json.dumps({"steps": steps}), capture_output=True, text=True, encoding="utf-8", timeout=60)
        assert r.returncode == 0, r.stderr
        return [h[4] for h in json.loads(r.stdout)["history"]]
    assert reasons(buy, before) == []
    assert reasons(buy, before, inside) == ["sl"]
    assert reasons(buy, long) == ["sl"]
