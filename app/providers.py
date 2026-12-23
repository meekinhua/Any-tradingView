"""แหล่งข้อมูลราคา: MT5 จริง และข้อมูลจำลอง (อ่านอย่างเดียว การส่งออเดอร์อยู่ใน trading.py)

เวลาแท่งเป็น epoch ที่อ้างอิง "เวลาเซิร์ฟเวอร์ของโบรกเกอร์" แบบเดียวกับที่ MT5 แสดง
"""
import math
import random
import threading
import time

import numpy as np

TIMEFRAMES = {
    "M1": 60, "M2": 120, "M3": 180, "M5": 300, "M10": 600, "M15": 900, "M30": 1800,
    "H1": 3600, "H2": 7200, "H4": 14400, "H6": 21600, "H8": 28800, "H12": 43200,
    "D1": 86400, "W1": 604800, "MN1": 2592000,
}


MAX_GAP = 5 * 86400  # ช่องว่างที่ยาวกว่าวันหยุดปกติ = MT5 น่าจะยังดาวน์โหลดประวัติไม่ครบ


class ProviderError(Exception):
    pass


class Offline(ProviderError):
    """พลาดชั่วคราว (เน็ตหลุด ต้นทางขัดข้อง) ลองใหม่เองได้โดยผู้ใช้ไม่ต้องแก้อะไร"""


def mt5_running():
    from setup import find_mt5
    return find_mt5()["running"]


class MT5Provider:
    name = "mt5"
    LOCK = threading.RLock()  # library ของ MT5 มีตัวเดียวทั้งโปรแกรมและไม่รองรับการเรียกพร้อมกัน ทุก provider จึงใช้ lock เดียวกัน
    rest = 15  # ต่อไม่ติด: พักกี่วินาทีก่อนลองใหม่ (ระหว่าง initialize ทั้งโปรแกรมค้าง)

    def __init__(self, path=None):
        try:
            import MetaTrader5 as mt5
        except ImportError as e:
            raise ProviderError(
                "ไม่พบ library MetaTrader5 (ใช้ได้เฉพาะ Windows) - pip install MetaTrader5"
            ) from e
        self.mt5 = mt5
        self.path = path
        self.lock = self.LOCK
        self.connected = self.closed = self.opened = False
        self.failed = None  # (เวลา, ข้อผิดพลาด) ของการต่อครั้งล่าสุด
        self.selected = set()
        self.prev_close = {}
        self.settled = set()  # (symbol, tf) ที่ MT5 โหลดประวัติครบแล้ว
        self.offset = None  # เวลาเซิร์ฟเวอร์ห่างจาก UTC กี่ชั่วโมง (รู้เมื่อเห็นราคาขยับจริง)
        self.last_tick = {}
        self.known_gaps = set()  # ช่องว่างที่รอแล้วไม่หาย = ตลาดปิดจริง
        self.settle_time, self.settle_max = .4, 5

    def _error(self, what):
        code, msg = self.mt5.last_error()
        if code in (-10001, -10002, -10003, -10004, -10005):  # การเชื่อมต่อกับ terminal หลุด
            self.connected = False
        return ProviderError(f"{what}: {msg} ({code})")

    def _connect(self):
        if self.closed:  # คำขอที่ค้างจากก่อนสลับแหล่ง ห้ามไปต่อ MT5 ตัวเดิมกลับมา
            raise ProviderError("สลับแหล่งราคาแล้ว")
        if self.connected:
            return
        if self.failed and time.monotonic() - self.failed[0] < self.rest:
            raise self.failed[1]
        self.selected.clear()
        self.settled.clear()
        self.prev_close.clear()
        # initialize เปิด MT5 ให้เอง: ทำเฉพาะครั้งแรก ผู้ใช้ปิด MT5 ทีหลังแล้วต้องไม่เด้งกลับมา
        if self.opened and not mt5_running():
            self.failed = time.monotonic(), ProviderError("MT5 ปิดอยู่ เปิดโปรแกรม MT5 แล้วรอสักครู่ กราฟจะต่อให้เอง")
            raise self.failed[1]
        wait = 10_000 if self.opened else 40_000
        ok = self.mt5.initialize(self.path, timeout=wait) if self.path else self.mt5.initialize(timeout=wait)
        if not ok:
            self.failed = time.monotonic(), self._error("ต่อ MT5 ไม่ได้ - เปิดโปรแกรม MT5 และล็อกอินบัญชีก่อน")
            raise self.failed[1]
        self.connected = self.opened = True
        self.failed = None

    def close(self):
        with self.lock:
            self.connected, self.closed = False, True
            self.mt5.shutdown()

    def reopen(self):
        """ต่อตัวใหม่ไม่สำเร็จ: กลับมาใช้ตัวนี้"""
        self.closed, self.failed = False, None

    def _select(self, symbol):
        self._connect()
        if symbol not in self.selected:
            if not self.mt5.symbol_select(symbol, True):
                raise self._error(f"ไม่พบ symbol {symbol}")
            self.selected.add(symbol)

    def status(self):
        with self.lock:
            self._connect()
            info = self.mt5.terminal_info()
            if info is None:
                self.connected = False
                raise self._error("MT5 ไม่ตอบสนอง")
            return {"provider": self.name, "connected": bool(info.connected),
                    "label": info.company}

    def symbols(self):
        with self.lock:
            self._connect()
            rows = self.mt5.symbols_get()
            if rows is None:
                raise self._error("อ่านรายชื่อ symbol ไม่ได้")
            return [{"name": s.name, "description": s.description,
                     "group": s.path.replace("\\", "/").rsplit("/", 1)[0],
                     "digits": s.digits, "visible": bool(s.visible)} for s in rows]

    def _convert(self, rows):
        real = any(int(r["real_volume"]) > 0 for r in rows)
        vol = "real_volume" if real else "tick_volume"
        return [{"timestamp": int(r["time"]) * 1000, "open": float(r["open"]),
                 "high": float(r["high"]), "low": float(r["low"]),
                 "close": float(r["close"]), "volume": int(r[vol])} for r in rows]

    def _gaps(self, symbol, tf, rows, end=None):
        """ช่องว่างผิดปกติที่ยังไม่รู้จัก; end = เวลาแท่งที่ชุดนี้ต้องไปต่อให้ติด"""
        limit = max(MAX_GAP, TIMEFRAMES[tf] * 1.5)
        times = [int(r["time"]) for r in rows] + ([end] if end else [])
        return {(symbol, tf, a, b) for a, b in zip(times, times[1:]) if b - a > limit} - self.known_gaps

    def _rates(self, symbol, tf, count, before):
        with self.lock:
            self._select(symbol)
            frame = getattr(self.mt5, f"TIMEFRAME_{tf}")
            if before is None:
                rows = self.mt5.copy_rates_from_pos(symbol, frame, 0, count)
            else:
                rows = self.mt5.copy_rates_from(symbol, frame, before - 1, count)
            error = None if rows is not None else self._error(f"โหลดแท่งราคา {symbol} {tf} ไม่ได้")
            if error and not self.connected:
                raise error
            return rows, error

    def bars(self, symbol, tf, count, before_ms=None):
        """ครั้งแรกที่ขอ MT5 มักคืนประวัติเก่าที่ค้างในเครื่องต่อกับแท่งล่าสุด (มีรูตรงกลาง)
        แล้วเติมให้ครบทีหลัง จึงต้องรอจนข้อมูลนิ่งและไม่มีรูก่อนส่งให้กราฟ"""
        before = before_ms // 1000 if before_ms is not None else None
        key, start, seen = (symbol, tf), time.monotonic(), None
        while True:
            rows, error = self._rates(symbol, tf, count, before)
            now = time.monotonic()
            gaps = self._gaps(symbol, tf, rows, before) if rows is not None else set()
            if not error and not gaps and key in self.settled:
                break
            # แท่งสุดท้ายขยับตลอด จึงดูแค่จำนวนแท่งและเวลาของแท่งก่อนหน้า
            sign = None if error else (len(rows), *(int(r["time"]) for r in rows[-3:]))
            if sign is None or not seen or sign != seen[0]:
                seen = (sign, now)
            if not error and not gaps and now - seen[1] >= self.settle_time:
                break
            if now - start >= self.settle_max:
                if error:
                    raise error
                self.known_gaps |= gaps
                break
            time.sleep(.1)  # ไม่ถือ lock ระหว่างรอ ราคาตัวอื่นจึงยังเดิน
        self.settled.add(key)
        return [b for b in self._convert(rows) if before_ms is None or b["timestamp"] < before_ms]

    def quote(self, symbol):
        with self.lock:
            self._select(symbol)
            t = self.mt5.symbol_info_tick(symbol)
            if t is None:
                raise self._error(f"ไม่มีราคา {symbol}")
            seen, self.last_tick[symbol] = self.last_tick.get(symbol), t.time
            if seen and t.time > seen:  # ราคาเพิ่งขยับ จึงเทียบกับนาฬิกาเครื่องได้ (ตลาดปิดจะเทียบไม่ได้)
                diff = t.time - time.time()
                hours = round(diff / 1800) / 2
                if abs(diff - hours * 3600) < 60:
                    self.offset = hours
            cached = self.prev_close.get(symbol)
            if cached is None or time.monotonic() >= cached[0]:
                d = self.mt5.copy_rates_from_pos(symbol, self.mt5.TIMEFRAME_D1, 0, 2)
                ready = d is not None and len(d) == 2 and not self._gaps(symbol, "D1", d)
                prev = float(d[0]["close"]) if ready else None
                # ครั้งแรกประวัติอาจยังไม่ครบ จึงถามซ้ำเร็วๆ ก่อน
                wait = 60 if ready and cached and cached[1] is not None else 2
                cached = self.prev_close[symbol] = (time.monotonic() + wait, prev)
            price = t.bid or t.last
            return {"symbol": symbol, "bid": t.bid, "ask": t.ask, "price": price,
                    "prev": cached[1]}

    # ---------- ข้อมูลสำหรับออเดอร์ (อ่านอย่างเดียว) ----------
    def spec(self, symbol):
        with self.lock:
            self._select(symbol)
            i = self.mt5.symbol_info(symbol)
            if i is None or not i.trade_tick_size or not i.volume_step:
                raise self._error(f"อ่านข้อมูล {symbol} ไม่ได้")
            return {"min": i.volume_min, "max": i.volume_max, "step": i.volume_step, "tickSize": i.trade_tick_size,
                    "tickValue": i.trade_tick_value, "currency": self.currency()}

    def currency(self):
        with self.lock:
            self._connect()
            a = self.mt5.account_info()
            return a.currency if a else ""

    def tick(self, symbol):
        """(เวลาเซิร์ฟเวอร์ ms, bid, ask) ล่าสุด"""
        with self.lock:
            self._select(symbol)
            t = self.mt5.symbol_info_tick(symbol)
            if t is None or not t.bid or not t.ask:
                raise self._error(f"ยังไม่มีราคา {symbol}")
            return t.time_msc, t.bid, t.ask

    def ticks(self, symbol, since, end):
        """ทุก tick ในช่วง (since, end] เป็น array ของเวลา, bid, ask"""
        with self.lock:
            self._select(symbol)
            r = self.mt5.copy_ticks_range(symbol, since // 1000, end // 1000 + 1, self.mt5.COPY_TICKS_INFO)
            if r is None:
                raise self._error(f"โหลด tick {symbol} ไม่ได้")
        r = r[(r["time_msc"] > since) & (r["time_msc"] <= end) & (r["bid"] > 0) & (r["ask"] > 0)]
        return r["time_msc"], r["bid"], r["ask"]

    def profit(self, symbol, side, volume, start, end):
        with self.lock:
            self._select(symbol)
            kind = self.mt5.ORDER_TYPE_BUY if side == "buy" else self.mt5.ORDER_TYPE_SELL
            v = self.mt5.order_calc_profit(kind, symbol, volume, start, end)
            if v is None:
                raise self._error(f"คำนวณกำไร {symbol} ไม่ได้")
            return v


class DemoProvider:
    """ราคาปลอมไว้ลองหน้าเว็บ เป็นฟังก์ชันของเวลา จึงได้ค่าเดิมทุกครั้งที่ถาม"""
    name = "demo"
    offset = 0
    SPEC = {  # ราคาฐาน, ทศนิยม, ความผันผวน
        "XAUUSD": (2650, 2, 0.05, "Gold vs US Dollar", "Metals"),
        "XAGUSD": (31, 3, 0.07, "Silver vs US Dollar", "Metals"),
        "EURUSD": (1.08, 5, 0.02, "Euro vs US Dollar", "Forex"),
        "GBPUSD": (1.27, 5, 0.025, "British Pound vs US Dollar", "Forex"),
        "USDJPY": (151, 3, 0.03, "US Dollar vs Japanese Yen", "Forex"),
        "USDTHB": (34.2, 3, 0.02, "US Dollar vs Thai Baht", "Forex"),
        "US500": (5900, 1, 0.04, "S&P 500 Index", "Indices"),
        "BTCUSD": (95000, 1, 0.12, "Bitcoin vs US Dollar", "Crypto"),
    }

    def __init__(self):
        self.waves = {}
        for s in self.SPEC:
            r = random.Random(s)
            self.waves[s] = [(180 * 1.55 ** i * r.uniform(.8, 1.2), r.uniform(0, 6.28),
                              1.55 ** (i * .5)) for i in range(28)]

    def _spec(self, symbol):
        if symbol not in self.SPEC:
            raise ProviderError(f"ไม่พบ symbol {symbol}")
        return self.SPEC[symbol]

    def _price(self, symbol, t):
        base, digits, vol, *_ = self._spec(symbol)
        waves = self.waves[symbol]
        top = sum(a for *_, a in waves)
        x = sum(a * math.sin(6.28318 * t / p + ph) for p, ph, a in waves) / top
        return round(base * math.exp(x * vol * 4), digits)

    def close(self):
        pass

    def status(self):
        return {"provider": self.name, "connected": True, "label": "ข้อมูลจำลอง"}

    def symbols(self):
        return [{"name": s, "description": v[3], "group": v[4], "digits": v[1],
                 "visible": True} for s, v in self.SPEC.items()]

    def _bar(self, symbol, start, step, now):
        end = min(start + step, now)
        pts = [self._price(symbol, start + (end - start) * i / 12) for i in range(13)]
        r = random.Random(f"{symbol}{start}")
        volume = int(r.uniform(.4, 1.6) * step * (max(end - start, 1) / step)) + 1
        return {"timestamp": start * 1000, "open": pts[0], "high": max(pts), "low": min(pts),
                "close": pts[-1], "volume": volume}

    def bars(self, symbol, tf, count, before_ms=None):
        step, now = TIMEFRAMES[tf], time.time()
        last = int(now // step) * step
        if before_ms is not None:
            last = min(last, (before_ms // 1000 - 1) // step * step)
        return [self._bar(symbol, last - step * i, step, now)
                for i in range(count - 1, -1, -1) if last - step * i > 946684800]

    def quote(self, symbol):
        now = time.time()
        p, digits = self._price(symbol, now), self._spec(symbol)[1]
        return {"symbol": symbol, "bid": p, "ask": round(p + 2 * 10 ** -digits, digits),
                "price": p, "prev": self._price(symbol, now // 86400 * 86400)}

    # ---------- ข้อมูลสำหรับออเดอร์ ----------
    SIZE = {"XAUUSD": 100, "XAGUSD": 5000, "US500": 1, "BTCUSD": 1}

    def spec(self, symbol):
        size = 10 ** -self._spec(symbol)[1]
        return {"min": .01, "max": 200, "step": .01, "tickSize": size,
                "tickValue": self.profit(symbol, "buy", 1, self._price(symbol, time.time()), self._price(symbol, time.time()) + size), "currency": "USD"}

    def currency(self):
        return "USD"

    def tick(self, symbol):
        now = time.time()
        q = self._price(symbol, now)
        return int(now * 1000), q, round(q + 2 * 10 ** -self._spec(symbol)[1], self._spec(symbol)[1])

    def ticks(self, symbol, since, end):
        t = np.arange(end, since, -max(500, (end - since) // 5000))[::-1]
        bid = np.array([self._price(symbol, x / 1000) for x in t])
        return t, bid, bid + 2 * 10 ** -self._spec(symbol)[1]

    def profit(self, symbol, side, volume, start, end):
        v = (end - start) * (1 if side == "buy" else -1) * volume * self.SIZE.get(symbol, 100_000)
        return v if symbol.endswith("USD") or symbol == "US500" else v / end  # USDJPY, USDTHB: แปลงกลับเป็น USD
