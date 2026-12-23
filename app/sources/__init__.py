"""แหล่งราคาที่ไม่ใช่ MT5: class Source เป็นแม่แบบ ไฟล์ใน custom/sources ก็ใช้ตัวนี้

สิ่งที่ต้องเขียนเองมีแค่ 3 อย่าง: symbols(), bars(), quote()  ที่เหลือมีค่าเริ่มต้นให้
"""
import importlib
import importlib.util
import json
import ssl
import sys
import threading
import time
import traceback
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

from providers import TIMEFRAMES, Offline, ProviderError

__all__ = ["Pipe", "Source", "Offline", "ProviderError", "TIMEFRAMES", "load_custom"]


def _tls():
    try:
        import certifi
        return ssl.create_default_context(cafile=certifi.where())
    except ImportError:
        return ssl.create_default_context()


class Source:
    name = ""        # รหัสภาษาอังกฤษ ห้ามซ้ำ
    label = ""       # ชื่อที่ผู้ใช้เห็น
    desc = ""        # คำอธิบายสั้นๆ
    offset = 0       # เวลาของแท่งห่างจาก UTC กี่ชั่วโมง (0 = UTC)
    money = "USD"
    late = ""        # ราคาไม่ real-time: บอกตรงๆ เช่น "ราคาช้า 15 นาที" หน้าเว็บขึ้นแถบเตือนให้
    # แหล่งที่ต้องล็อกอิน: บอกว่าต้องใช้อะไรบ้าง หน้าเว็บสร้างช่องกรอกให้ ค่าที่กรอกอยู่ใน self.login ก่อนเรียก connect()
    #   [{"key": "app_id", "label": "App ID"}, {"key": "secret", "label": "รหัสลับ", "secret": True}, {"key": "otp", "label": "OTP", "once": True}]
    #   secret = ซ่อนตัวอักษร, once = ถามทุกครั้ง ไม่เก็บ
    fields = []
    signup = ""      # ลิงก์ไปหน้าสมัคร/ขอ API key
    steps = []       # วิธีขอกุญแจทีละขั้น [(หัวข้อ, คำอธิบาย, ข้อความลิงก์, ลิงก์ https)] ลิงก์เว้นว่างได้
    login = {}
    retry = 10       # careful(): ต้นทางตอบผิดพลาด พักกี่วินาทีก่อนถามใหม่

    def __init__(self):
        self._cache, self._locks, self._guard = {}, {}, threading.Lock()
        self.fails, self._nobars = {}, {}

    # ---------- 3 อย่างที่ต้องเขียนเอง ----------
    def symbols(self):
        """[{"name", "description", "group", "digits", "visible"}]  visible=True = ขึ้นใน watchlist ตั้งแต่แรก"""
        raise NotImplementedError

    def bars(self, symbol, tf, count, before_ms=None):
        """แท่งเก่าไปใหม่ ไม่เกิน count แท่ง ถ้ามี before_ms เอาเฉพาะแท่งที่เริ่มก่อนเวลานั้น
        [{"timestamp": เวลาเริ่มแท่ง ms, "open", "high", "low", "close", "volume"}]"""
        raise NotImplementedError

    def quote(self, symbol):
        """{"symbol", "bid", "ask", "price", "prev": ราคาปิดเมื่อวานหรือ None}"""
        raise NotImplementedError

    # ---------- มีให้แล้ว แก้ทับได้ ----------
    def connect(self):
        """เรียกครั้งเดียวก่อนใช้: ล็อกอิน เปิด websocket ฯลฯ พลาดให้ raise ProviderError("ข้อความที่ผู้ใช้เข้าใจ")"""

    def status(self):
        return {"provider": self.name, "connected": True, "label": self.label or self.name, "late": self.late}

    def close(self):
        pass

    def size(self, symbol):
        """1 lot = กี่หน่วย (ทอง 100, ค่าเงิน 100000, หุ้น/คริปโต 1)"""
        return 1

    def _digits(self, symbol):
        row = next((s for s in self.symbols() if s["name"] == symbol), None)
        if row is None:
            raise ProviderError(f"ไม่พบ symbol {symbol}")
        return row["digits"]

    def spec(self, symbol):
        tick = 10 ** -self._digits(symbol)
        return {"min": .01, "max": 1000, "step": .01, "tickSize": tick, "tickValue": tick * self.size(symbol), "currency": self.money}

    def currency(self):
        return self.money

    def _now(self):
        return int((time.time() + self.offset * 3600) * 1000)

    def tick(self, symbol):
        q = self.quote(symbol)
        return self._now(), q["bid"], q["ask"]

    def ticks(self, symbol, since, end):
        """ราคาช่วง (since, end] ให้พอร์ตจำลองเช็ค SL/TP: ช่วงสั้นใช้ราคาล่าสุด ช่วงที่ปิดโปรแกรมไปประมาณจากแท่ง 1 นาที"""
        q = self.quote(symbol)
        rows, gap = [], q["ask"] - q["bid"]
        if end - since > 90_000:
            tf, bars = self._past(symbol, since, end)
            for b in bars:
                if b["timestamp"] < since:
                    continue  # แท่งที่เริ่มก่อนเปิดไม้: high/low อาจเกิดก่อนเข้า ห้ามนับ
                path = [b["open"], b["low"], b["high"], b["close"]] if b["close"] >= b["open"] else [b["open"], b["high"], b["low"], b["close"]]
                rows += [(b["timestamp"] + i * TIMEFRAMES[tf] * 250 + 1, p) for i, p in enumerate(path)]
        rows = [r for r in rows if since < r[0] < end]
        if self._now() - end < 90_000:  # ราคาตอนนี้ใช้ได้กับช่วงล่าสุดเท่านั้น ห้ามเอาไปต่อท้ายวันเก่า
            rows.append((end, q["bid"]))
        t, bid = np.array([r[0] for r in rows], dtype=np.int64), np.array([r[1] for r in rows], dtype=float)
        return t, bid, bid + gap

    def _past(self, symbol, since, end):
        """แท่งละเอียดสุดที่ต้นทางมีให้ในช่วงนี้"""
        error = None
        for tf in ("M1", "M5", "M15", "M30", "H1"):
            try:
                bars = [b for b in self.bars(symbol, tf, min(5000, (end - since) // (TIMEFRAMES[tf] * 1000) + 2), end + 1) if b["timestamp"] + TIMEFRAMES[tf] * 1000 > since]
            except Exception as e:  # noqa: BLE001  แหล่งที่ต่อเองอาจไม่มี TF นี้ และพังได้ทุกแบบ
                error = e
                continue
            if bars:
                self._nobars.pop(symbol, None)
                return tf, bars
        # ไม่มีเลยสักแท่งเพราะพลาด: อาจแค่เน็ตหลุด ลองซ้ำก่อน ถ้านานเกิน 5 นาทีใช้ราคาล่าสุดแทน ไม่งั้น SL/TP หยุดทำงานตลอดไป
        if error and time.monotonic() - self._nobars.setdefault(symbol, time.monotonic()) < 300:
            raise error if isinstance(error, ProviderError) else ProviderError(f"{type(error).__name__}: {error}")
        return "M1", []

    def profit(self, symbol, side, volume, start, end):
        return (end - start) * (1 if side == "buy" else -1) * volume * self.size(symbol)

    # ---------- ตัวช่วย ----------
    def cached(self, key, seconds, fn):
        """จำผลไว้ seconds วินาที กราฟถามราคาวินาทีละหลายครั้ง อย่ายิงไปต้นทางทุกครั้ง"""
        with self._guard:
            lock = self._locks.setdefault(key, threading.Lock())
        with lock:
            old = self._cache.get(key)
            if old and time.monotonic() - old[0] < seconds:
                return old[1]
            value = fn()
            self._cache[key] = (time.monotonic(), value)
            return value

    def careful(self, key, seconds, fn):
        """เหมือน cached แต่ถ้าพลาด จะไม่ถามซ้ำรัวๆ ให้ต้นทางบล็อก"""
        def run():
            t, e = self.fails.get(key, (0, None))
            if e and time.monotonic() - t < self.retry:
                raise e
            try:
                value = fn()
            except ProviderError as err:
                self.fails[key] = (time.monotonic(), err)
                raise
            self.fails.pop(key, None)
            return value
        return self.cached(key, seconds, run)

    def get_json(self, url, params=None, headers=None, timeout=10):
        if params:
            url += "?" + urllib.parse.urlencode(params)
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0", **(headers or {})})
            with urllib.request.urlopen(req, timeout=timeout, context=_tls()) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            who = self.label or self.name
            if e.code in (418, 429):
                raise Offline(f"{who}: ขอข้อมูลถี่เกินไป รอสักครู่แล้วจะต่อให้เอง") from e
            if e.code in (403, 451):
                raise ProviderError(f"{who} ไม่ให้บริการในประเทศนี้ กดปุ่ม แหล่งราคา เลือกแหล่งอื่น") from e
            raise (Offline if e.code >= 500 else ProviderError)(f"{who} ตอบกลับผิดปกติ (HTTP {e.code})") from e
        except (OSError, ValueError) as e:
            raise Offline(f"ต่อ {self.label or self.name} ไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองใหม่") from e

    @staticmethod
    def start(ms, tf):
        """เวลาเริ่มแท่ง tf ที่ครอบเวลานี้ (สัปดาห์เริ่มวันจันทร์ เดือนเริ่มวันที่ 1)"""
        if tf == "MN1":
            d = datetime.fromtimestamp(ms / 1000, timezone.utc)
            return int(datetime(d.year, d.month, 1, tzinfo=timezone.utc).timestamp() * 1000)
        step, shift = TIMEFRAMES[tf] * 1000, 4 * 86_400_000 if tf == "W1" else 0
        return (ms - shift) // step * step + shift

    @classmethod
    def resample(cls, bars, tf):
        """รวมแท่งเล็กเป็นแท่ง tf ที่ต้นทางไม่มีให้"""
        out = []
        for b in bars:
            t = cls.start(b["timestamp"], tf)
            if out and out[-1]["timestamp"] == t:
                o = out[-1]
                o["high"], o["low"], o["close"], o["volume"] = max(o["high"], b["high"]), min(o["low"], b["low"]), b["close"], o["volume"] + b["volume"]
            else:
                out.append({**b, "timestamp": t})
        return out


class Pipe:
    """ท่อราคาสดผ่าน websocket: want() บอกว่าอยากได้อะไร ต่อใหม่ให้เองเมื่อหลุด ข้อความที่ได้ส่งเข้า take()
    hello(รายการ) = ข้อความขอรับข้อมูลของต้นทางนั้น  fresh() = เพิ่งต่อใหม่ ให้ล้างราคาเก่าที่จำไว้  ใช้เป็นต้นแบบของแหล่งแบบ streaming อื่นได้"""
    def __init__(self, url, hello, take, fresh=None):
        self.fresh = fresh or (lambda: None)
        self.url, self.hello, self.take, self.items, self.lock = url, hello, take, set(), threading.Lock()
        self.ws, self.thread, self.seen, self.stop = None, None, 0.0, False

    @property
    def alive(self):
        return time.monotonic() - self.seen < 15

    def want(self, item):
        with self.lock:
            if item in self.items:
                return
            self.items.add(item)
            if not self.thread:
                self.thread = threading.Thread(target=self._run, daemon=True)
                self.thread.start()
            elif self.ws:
                try:
                    self.ws.send(self.hello([item]))
                except Exception:  # noqa: BLE001  หลุดพอดี รอบต่อใหม่ขอให้เอง
                    pass

    def _run(self):
        from websockets.sync.client import connect
        while not self.stop:
            try:
                with connect(self.url, ssl=_tls() if self.url.startswith("wss") else None, open_timeout=10) as ws:
                    with self.lock:
                        self.fresh()
                        self.ws = ws
                        ws.send(self.hello(sorted(self.items)))
                    while not self.stop:
                        self.take(json.loads(ws.recv(timeout=30)))
                        self.seen = time.monotonic()
            except Exception:  # noqa: BLE001  เน็ตหลุด: รอแล้วต่อใหม่ ระหว่างนั้นแหล่งราคาใช้ทาง REST
                pass
            self.ws = None
            time.sleep(3)

    def close(self):
        self.stop = True


def builtin():
    """แหล่งราคาที่มากับโปรแกรม = ทุกไฟล์ในโฟลเดอร์นี้ วางไฟล์เพิ่มแล้วขึ้นเอง"""
    found = {}
    for path in sorted(Path(__file__).parent.glob("*.py")):
        if path.name.startswith("_"):
            continue
        mod = importlib.import_module(f"sources.{path.stem}")
        found |= {c.name: c for c in vars(mod).values() if isinstance(c, type) and issubclass(c, Source) and c is not Source and c.name and c.__module__ == mod.__name__}
    return found


def _shape(c):
    """ตรวจสิ่งที่หน้าเว็บต้องใช้ก่อน เขียนผิดจะได้บอกตอนเปิด ไม่ใช่ทำหน้าเลือกแหล่งราคาพัง"""
    if not all(isinstance(f, dict) and isinstance(f.get("key"), str) and isinstance(f.get("label"), str) for f in c.fields):
        raise ValueError('fields ต้องเป็น [{"key": "...", "label": "..."}]')
    if not all(isinstance(s, (list, tuple)) and 2 <= len(s) <= 4 and all(isinstance(x, str) for x in s) for s in c.steps):
        raise ValueError("steps ต้องเป็น [(หัวข้อ, คำอธิบาย, ข้อความลิงก์, ลิงก์)]")


def load_custom(folder):
    """อ่านทุกไฟล์ .py ใน custom/sources -> ({ชื่อ: class}, [ข้อผิดพลาด]) ไฟล์เดียวพังไม่ให้ทั้งโปรแกรมล้ม"""
    found, errors = {}, []
    for path in sorted(Path(folder).glob("*.py")) if Path(folder).exists() else []:
        if path.name.startswith("_"):
            continue
        try:
            mod_name = f"custom_source_{path.stem}"
            spec = importlib.util.spec_from_file_location(mod_name, path)
            mod = importlib.util.module_from_spec(spec)
            sys.modules[mod_name] = mod
            spec.loader.exec_module(mod)
            for c in vars(mod).values():
                if isinstance(c, type) and issubclass(c, Source) and c is not Source and c.__module__ == mod_name:
                    if not c.name or c.name in found or c.name in ("mt5", "demo", *builtin()):
                        raise ValueError(f"name '{c.name}' ว่างหรือซ้ำ")
                    _shape(c)
                    found[c.name] = c
        except (Exception, SystemExit) as e:  # noqa: BLE001  โค้ดของผู้ใช้พังได้ทุกแบบ
            traceback.print_exc()
            errors.append(f"custom/sources/{path.name}: {type(e).__name__}: {e}")
    return found, errors
