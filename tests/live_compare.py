"""เทียบข้อมูลจากหน้าเว็บ (REST + /ws) กับ MT5 จริง: python tests/live_compare.py [symbol ...]
ต้องเปิด server ไว้ก่อน และ MT5 ต้องล็อกอินอยู่ (อ่านอย่างเดียว ไม่มีการส่งออเดอร์)"""
import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor

import httpx
import MetaTrader5 as mt5

URL = os.environ.get("URL", "http://127.0.0.1:8790")
PATH = os.environ.get("MT5_PATH")
TFS = ["M1", "M5", "M15", "M30", "H1", "H4", "D1", "W1", "MN1"]
SYMS = sys.argv[1:] or ["XAUUSDm", "BTCUSDm", "EURUSDm"]
sys.stdout.reconfigure(encoding="utf-8")
assert mt5.initialize(PATH) if PATH else mt5.initialize(), mt5.last_error()


def web(symbol, tf):
    """โหลด 3 หน้าแบบที่ browser ทำตอนเลื่อนย้อนหลัง"""
    out, before = [], None
    with httpx.Client(base_url=URL, timeout=60) as c:
        for _ in range(3):
            r = c.get("/api/bars", params=dict(symbol=symbol, tf=tf, count=1500, **({"before": before} if before else {})))
            r.raise_for_status()
            page = r.json()
            if not page:
                break
            out, before = page + out, page[0]["timestamp"]
    return out


jobs = [(s, t) for s in SYMS for t in TFS]
with ThreadPoolExecutor(8) as ex:
    pages = list(ex.map(lambda j: web(*j), jobs))

bad = 0
for (s, tf), w in zip(jobs, pages):
    m = mt5.copy_rates_from_pos(s, getattr(mt5, f"TIMEFRAME_{tf}"), 0, len(w) + 5)
    ref = {int(r["time"]) * 1000: tuple(float(r[k]) for k in ("open", "high", "low", "close")) for r in m}
    ts = [b["timestamp"] for b in w]
    closed = w[:-1]  # แท่งสุดท้ายยังขยับอยู่
    diff = [b for b in closed if ref.get(b["timestamp"]) != (b["open"], b["high"], b["low"], b["close"])]
    span = [t for t in ref if ts[0] <= t <= ts[-1]]
    lost = set(span) - set(ts)
    ok = not diff and not lost and ts == sorted(set(ts))
    bad += not ok
    print(f"[{'ok' if ok else '!!'}] {s:9} {tf:3} {len(w):5} แท่ง | OHLC ต่าง {len(diff)} | หาย {len(lost)} | ซ้ำ {len(ts) - len(set(ts))}")

t = mt5.symbol_info_tick("BTCUSDm") or mt5.symbol_info_tick(SYMS[0])
print(f"เวลาเซิร์ฟเวอร์ - UTC = {(t.time - time.time()) / 3600:+.2f} ชม.")
sys.exit(bool(bad))
