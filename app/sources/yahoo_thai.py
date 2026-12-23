"""หุ้นไทยและดัชนี SET จาก Yahoo Finance ไม่ต้องสมัคร แต่ราคาช้า 15-30 นาที

ทางนี้ Yahoo ไม่ได้ประกาศเป็นบริการให้โปรแกรมอื่นใช้ วันหนึ่งอาจเปลี่ยนหรือปิดได้
"""
import time
from datetime import datetime, timedelta, timezone

from providers import TIMEFRAMES, ProviderError
from sources._thai import INDEX, Thai

HOST = "https://query1.finance.yahoo.com/"
# TF ที่ขอจาก Yahoo: (ชื่อฝั่งเขา, ย้อนหลังได้ไกลสุดเท่าที่เขาให้)
FRAMES = {"M1": ("1m", "7d"), "M5": ("5m", "60d"), "M15": ("15m", "60d"), "M30": ("30m", "60d"), "H1": ("60m", "730d"), "D1": ("1d", None)}
BUILD = {"M2": "M1", "M3": "M1", "M10": "M5", "H2": "H1", "H4": "H1", "H6": "H1", "H8": "H1", "H12": "H1", "W1": "D1", "MN1": "D1"}


def code(symbol):
    return ("^" if symbol in INDEX else "") + symbol + ".BK"


class YahooThai(Thai):
    name, label = "yahoo_thai", "หุ้นไทย ดัชนี SET (ราคาช้า)"
    desc = "จาก Yahoo ไม่ต้องสมัคร ราคาช้า 15-30 นาที ไม่มี TFEX"
    late = "ราคาช้า 15-30 นาที"
    every = 20

    def _chart(self, symbol, frame, params):
        d = self.get_json(f"{HOST}v8/finance/chart/{code(symbol).replace('^', '%5E')}", {"interval": FRAMES[frame][0], **params}, timeout=20)
        try:
            r = d["chart"]["result"][0]
            q = r["indicators"]["quote"][0]
            rows = zip(r.get("timestamp") or [], *(q.get(k) or [] for k in ("open", "high", "low", "close", "volume")))
        except (KeyError, IndexError, TypeError) as e:
            raise ProviderError("Yahoo ตอบมาในรูปแบบที่ไม่รู้จัก อาจเปลี่ยนวิธีส่งข้อมูล") from e
        # ช่วงที่ไม่มีการซื้อขาย Yahoo ส่งแท่งว่างมา ข้ามไป  บางวันราคาปิดอยู่นอก high/low ขยายให้ครอบ
        bars = [{"timestamp": (t + self.offset * 3600) * 1000, "open": round(o, 2), "high": round(max(o, h, c), 2), "low": round(min(o, low, c), 2), "close": round(c, 2), "volume": v or 0}
                for t, o, h, low, c, v in rows if None not in (o, h, low, c)]
        return self.resample(bars, frame)  # แท่งล่าสุดมากับเวลาซื้อขายจริง ปัดเข้าเวลาเริ่มแท่ง

    def _old(self, symbol, frame):
        span = FRAMES[frame][1]
        return self._chart(symbol, frame, {"range": span} if span else {"period1": 0, "period2": int(time.time())})

    def _all(self, symbol, tf):
        """ประวัติโหลดชั่วโมงละครั้ง ต่อท้ายด้วยแท่งของวันนี้"""
        if tf in BUILD:
            return self.resample(self._rows(symbol, BUILD[tf]), tf)
        if tf == "D1" and symbol in INDEX:  # แท่งวันของดัชนี Yahoo ให้มาแท่งเดียว สร้างจากแท่งชั่วโมง
            return self.resample(self._rows(symbol, "H1"), tf)
        today = datetime.now(timezone(timedelta(hours=7))).date()
        old = self.careful(("old", symbol, tf, today), 3600, lambda: self._old(symbol, tf))
        new = self._chart(symbol, tf, {"range": "5d" if tf == "D1" else "1d"})
        return [b for b in old if not new or b["timestamp"] < new[0]["timestamp"]] + new

    def _rows(self, symbol, tf):
        return self.careful(("rows", symbol, tf), 15, lambda: self._all(symbol, tf))

    def bars(self, symbol, tf, count, before_ms=None):
        self._digits(symbol)
        if tf not in TIMEFRAMES:
            raise ProviderError(f"ไม่มี TF {tf}")
        rows = self._rows(symbol, tf)
        return [b for b in rows if before_ms is None or b["timestamp"] < before_ms][-count:]

    def ask(self, names):
        out, back = {}, {code(n): n for n in names}
        for i in range(0, len(names), 20):
            d = self.get_json(HOST + "v7/finance/spark", {"symbols": ",".join(list(back)[i:i + 20]), "range": "1d", "interval": "1d"})
            for r in (d.get("spark") or {}).get("result") or []:
                m = ((r.get("response") or [{}])[0] or {}).get("meta") or {}
                if m.get("regularMarketPrice") and r.get("symbol") in back:
                    out[back[r["symbol"]]] = (round(m["regularMarketPrice"], 2), m.get("chartPreviousClose"))
        return out
