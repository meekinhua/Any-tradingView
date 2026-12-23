"""หุ้นไทยและ TFEX ราคา real-time จาก Settrade Open API ใช้กุญแจที่ผู้ใช้สร้างเองในหน้า Streaming

ไฟล์นี้อ่านราคาอย่างเดียว ไม่มีโค้ดส่งคำสั่งซื้อขาย
กุญแจ 1 ชุดใช้ได้ทีละโปรแกรม: คนที่ล็อกอินทีหลังจะเตะคนก่อนหน้าหลุด จึงไม่ล็อกอินซ้ำเองมั่วๆ เดี๋ยวไปเตะบอตของผู้ใช้
"""
import base64
import binascii
import calendar
import hashlib
import json
import re
import secrets
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

from providers import TIMEFRAMES, Offline, ProviderError
from sources import _tls
from sources._thai import STOCKS, Thai

TH = timezone(timedelta(hours=7))
FRAMES = {"M1": "1m", "M3": "3m", "M5": "5m", "M10": "10m", "M15": "15m", "M30": "30m", "H1": "60m", "D1": "1d", "W1": "1w", "MN1": "1M"}
BUILD = {"M2": "M1", "H2": "H1", "H4": "H1", "H6": "H1", "H8": "H1", "H12": "H1"}
MONTH = "FGHJKMNQUVXZ"
QUARTER = (3, 6, 9, 12)
# TFEX: ชื่อ, 1 สัญญา = กี่บาทต่อราคา 1 หน่วย, ช่วงราคาเล็กสุด, ทศนิยม, เดือนหมดอายุที่ใช้, เอากี่เดือน
TFEX = {"S50": ("SET50 Futures", 200, .1, 1, QUARTER, 4), "GO": ("Gold Online Futures", 300, .1, 1, QUARTER, 2), "GF10": ("ทองคำ 10 บาท Futures", 10, 10, 0, (2, 4, 6, 8, 10, 12), 3),
        "SVF": ("Silver Online Futures", 3000, .01, 2, QUARTER, 2), "USD": ("ดอลลาร์/บาท Futures", 1000, .01, 2, QUARTER, 2)}
SERIES = re.compile(rf"^([A-Z0-9&-]+?)([{MONTH}])(\d\d)$")

# ---------- ลายเซ็นตอนล็อกอิน: ECDSA P-256 + SHA-256 (เลขสุ่มจากระบบ ใช้ครั้งเดียว) ----------
P = 0xFFFFFFFF00000001000000000000000000000000FFFFFFFFFFFFFFFFFFFFFFFF
N = 0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551
G = (0x6B17D1F2E12C4247F8BCE6E563A440F277037D812DEB33A0F4A13945D898C296, 0x4FE342E2FE1A7F9B8EE7EB4A7C0F9E162BCE33576B315ECECBB6406837BF51F5)


def add(a, b):
    if a is None or b is None:
        return a or b
    if a[0] == b[0]:
        if (a[1] + b[1]) % P == 0:
            return None
        k = (3 * a[0] * a[0] - 3) * pow(2 * a[1], -1, P)
    else:
        k = (b[1] - a[1]) * pow(b[0] - a[0], -1, P)
    x = (k * k - a[0] - b[0]) % P
    return x, (k * (a[0] - x) - a[1]) % P


def times(k, point):
    out = None
    while k:
        if k & 1:
            out = add(out, point)
        point, k = add(point, point), k >> 1
    return out


def sign(key, text, nonce=None):
    e = int.from_bytes(hashlib.sha256(text.encode()).digest(), "big")
    while True:
        k = nonce or secrets.randbelow(N - 1) + 1
        r = times(k, G)[0] % N
        s = pow(k, -1, N) * (e + r * key) % N
        if r and s:
            break
    part = b"".join(b"\x02" + bytes([len(b)]) + b for b in (v.to_bytes(v.bit_length() // 8 + 1, "big") for v in (r, s)))
    return (b"\x30" + bytes([len(part)]) + part).hex()


def contracts(base, today=None):
    """สัญญาที่ยังไม่หมดอายุ ใกล้สุดก่อน เช่น S50H27"""
    d = today or datetime.now(TH).date()
    _, _, _, _, months, count = TFEX[base]
    all_ = [(y, m) for y in (d.year, d.year + 1, d.year + 2) for m in months if (y, m) >= (d.year, d.month)]
    return [f"{base}{MONTH[m - 1]}{y % 100:02d}" for y, m in all_[:count]]


class Settrade(Thai):
    name, label = "settrade", "หุ้นไทย TFEX ราคาจริง (Settrade)"
    desc = "ทดลอง: ยังไม่มีใครยืนยันกับระบบจริง · ต้องมีบัญชีโบรกเกอร์ไทยที่รองรับ แล้วสร้างกุญแจเองในหน้า Streaming ใช้ดูราคาอย่างเดียว ไม่ส่งคำสั่งซื้อขาย · กุญแจ 1 ชุดใช้ได้ทีละโปรแกรม ถ้ามีบอตใช้กุญแจนี้อยู่ บอตจะหลุด"
    steps = [("เช็กว่าโบรกเกอร์ของคุณรองรับ", "ต้องมีบัญชีหุ้นหรือ TFEX กับโบรกเกอร์ในรายชื่อก่อน บางรายให้ราคาเฉพาะ TFEX", "ดูรายชื่อโบรกเกอร์", "https://developer.settrade.com/open-api/document/broker-list"),
             ("ล็อกอิน Streaming แล้วสร้างกุญแจ", "เข้าเมนู More > API Key Management แล้วกด Generate จด App Secret ไว้ทันที เพราะโชว์ครั้งเดียว", "เปิด Streaming", "https://streaming.settrade.com"),
             ("เอากุญแจมาใส่ที่นี่", "ใส่กุญแจที่เพิ่งสร้าง ไม่ใช่ชื่อผู้ใช้หรือรหัสผ่าน Streaming", "", "")]
    fields = [{"key": "app_id", "label": "App ID"}, {"key": "secret", "label": "App Secret", "secret": True}, {"key": "app_code", "label": "App Code", "hint": "ตามที่หน้าสร้างกุญแจบอก"},
              {"key": "broker", "label": "Broker ID", "hint": "เลข 3 ตัวของโบรกเกอร์ เช่น 023"}, {"key": "more", "label": "ชื่อที่อยากเพิ่ม คั่นด้วย ,", "optional": True}]
    hosts = {"prod": ("https://open-api.settrade.com", "https://marketapi.settrade.com"), "test": ("https://open-api-test.settrade.com", "https://marketapi-test.settrade.com")}
    every, page = 1.5, 1000

    def __init__(self):
        super().__init__()
        self.token, self.again, self.ends, self.since, self.lost = "", "", 0.0, 0.0, ""
        self.door, self.pool = threading.RLock(), ThreadPoolExecutor(8)

    def close(self):
        self.pool.shutdown(wait=False, cancel_futures=True)

    # ---------- ล็อกอิน ----------
    def connect(self):
        v = {k: str(self.login.get(k) or "").strip() for k in ("app_id", "secret", "app_code", "broker")}
        try:
            self.key = int.from_bytes(base64.b64decode(v["secret"], validate=True), "big")
        except (binascii.Error, ValueError):
            self.key = 0
        if not 0 < self.key < N:
            raise ProviderError("App Secret ไม่ถูกต้อง คัดลอกมาใหม่ให้ครบทุกตัว รวมเครื่องหมาย = ท้ายสุด")
        if not all(re.fullmatch(r"[\w.-]+", v[k], re.ASCII) for k in ("app_code", "broker")):
            raise ProviderError("App Code หรือ Broker ID มีตัวอักษรที่ใช้ไม่ได้ ตรวจแล้วใส่ใหม่")
        test = v["broker"].upper() == "SANDBOX"  # ระบบทดลองของ Settrade ราคาในนั้นเป็นของปลอม
        self.late = "ระบบทดลองของ Settrade ราคาไม่ใช่ของจริง" if test else ""
        self.api, self.market = self.hosts["test" if test else "prod"]
        self.app, self.broker, self.code = v["app_id"], "098" if test else v["broker"], v["app_code"]
        self._login()
        errors = []
        for s in (contracts("S50")[0], "PTT"):  # บางโบรกเกอร์ให้เฉพาะ TFEX
            try:
                self._ask(s)
                return
            except ProviderError as e:
                errors.append(str(e))
        raise ProviderError(f"ล็อกอินผ่านแล้ว แต่ขอราคาไม่ได้: {errors[0]}")

    def _send(self, url, body=None):
        head = {"User-Agent": "Any-TradingView", "Content-Type": "application/json", **({"Authorization": f"Bearer {self.token}"} if body is None else {})}
        req = urllib.request.Request(url, None if body is None else json.dumps(body).encode(), head)
        try:
            with urllib.request.urlopen(req, timeout=10, context=_tls() if url.startswith("https") else None) as r:
                return 200, json.load(r)
        except urllib.error.HTTPError as e:
            try:
                d = json.load(e)
            except ValueError:
                d = {}
            return e.code, d if isinstance(d, dict) else {}
        except (OSError, ValueError) as e:
            raise Offline("ต่อ Settrade ไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองใหม่") from e

    @staticmethod
    def _why(status, d):
        return f"{str(d.get('message') or 'ไม่บอกเหตุผล')[:200]} ({d.get('code') or f'HTTP {status}'})"

    def _keep(self, d):
        try:
            self.token, self.again, self.ends = d["access_token"], d.get("refresh_token") or "", time.time() + float(d["expires_in"])
        except (KeyError, TypeError, ValueError) as e:
            raise ProviderError("Settrade ตอบการล็อกอินมาในรูปแบบที่ไม่รู้จัก") from e

    def _login(self):
        ts = str(int(time.time() * 1000))
        status, d = self._send(f"{self.api}/api/oam/v1/{self.broker}/broker-apps/{self.code}/login",
                               {"apiKey": self.app, "params": "", "signature": sign(self.key, f"{self.app}..{ts}"), "timestamp": ts})
        if status == 429 or status >= 500:
            raise Offline(f"Settrade ขัดข้องชั่วคราว: {self._why(status, d)}")
        if status != 200:
            raise ProviderError(f"ล็อกอิน Settrade ไม่ผ่าน: {self._why(status, d)}")
        self._keep(d)
        self.since = time.time()

    def _renew(self, used):
        """token ใกล้หมดอายุหรือใช้ไม่ได้แล้ว: ต่ออายุก่อน ล็อกอินใหม่เองเฉพาะเมื่อระบบเขารีเซ็ต (ทุกวันตี 3-4)"""
        with self.door:
            if self.lost:
                raise ProviderError(self.lost)
            if used != self.token:
                return  # อีก thread ทำไปแล้ว
            if self.ends - time.time() < 100 and self.again:
                status, d = self._send(f"{self.api}/api/oam/v1/{self.broker}/broker-apps/{self.code}/refresh-token", {"apiKey": self.app, "refreshToken": self.again})
                if status == 200:
                    return self._keep(d)
                if status == 429 or status >= 500:  # ระบบเขาขัดข้องชั่วคราว รอบหน้าลองใหม่
                    raise ProviderError(f"Settrade: {self._why(status, d)}")
            now = datetime.now(TH)
            if (3, 0) <= (now.hour, now.minute) < (4, 5):
                raise ProviderError("Settrade รีเซ็ตระบบช่วงตี 3-4 จะต่อให้เองหลังจากนั้น")
            reset = now.replace(hour=4, minute=0, second=0, microsecond=0)
            if now < reset:
                reset -= timedelta(days=1)
            if self.since < reset.timestamp():
                try:
                    return self._login()
                except Offline:
                    raise  # ระบบเขาเพิ่งกลับมา รอบหน้าลองใหม่
                except ProviderError as e:
                    self.lost = str(e)
                    raise
            self.lost = "Settrade ตัดการเชื่อมต่อ มักเกิดจากมีโปรแกรมอื่นล็อกอินด้วยกุญแจเดียวกัน จะใช้ต่อที่นี่ให้กดปุ่ม แหล่งราคา เลือก Settrade แล้วล็อกอินใหม่"
            raise ProviderError(self.lost)

    def _get(self, path, params=None):
        if self.lost:
            raise ProviderError(self.lost)
        for turn in (0, 1):
            used = self.token
            if self.ends - time.time() < 100:
                self._renew(used)
                used = self.token
            status, d = self._send(self.market + path + ("?" + urllib.parse.urlencode(params) if params else ""))
            if status == 200:
                return d
            if status != 401 or turn:
                break
            self._renew(used)
        raise ProviderError(f"Settrade: {self._why(status, d)}")

    # ---------- ราคา ----------
    def _symbols(self):
        week = (datetime.now(TH) + timedelta(days=7)).date()
        front, rows = contracts("S50", week)[0], []
        for base, (text, _, _, digits, _, _) in TFEX.items():
            for s in contracts(base):
                y, m = 2000 + int(s[-2:]), MONTH.index(s[-3]) + 1
                rows.append({"name": s, "description": f"{text} หมดอายุปลายเดือน {m}/{y}", "group": "TFEX", "digits": digits, "visible": s in (front, contracts("GF10", week)[0], contracts("GO", week)[0])})
        rows.sort(key=lambda r: r["name"] != front)
        rows += super()._symbols()
        have = {r["name"] for r in rows}
        extra = dict.fromkeys(x for x in re.split(r"[\s,]+", str(self.login.get("more") or "").upper()) if re.fullmatch(r"[A-Z0-9&-]{1,20}", x) and x not in have)
        return rows + [{"name": x, "description": "เพิ่มเอง", "group": "เพิ่มเอง", "digits": 2, "visible": True} for x in extra]

    def _series(self, symbol):
        m = SERIES.match(symbol)
        return m[1] if m and symbol not in STOCKS and int(m[3]) < 60 else None  # AMZN80 เป็น DR ไม่ใช่ฟิวเจอร์ส

    def size(self, symbol):
        base = self._series(symbol)
        return TFEX[base][1] if base in TFEX else 1000 if base else 1  # ฟิวเจอร์สหุ้นรายตัว = 1,000 หุ้น

    def spec(self, symbol):
        base = self._series(symbol)
        if not base:
            return super().spec(symbol)
        tick = TFEX[base][2] if base in TFEX else .01
        return {"min": 1, "max": 100_000, "step": 1, "start": 1, "tickSize": tick, "tickValue": tick * self.size(symbol), "currency": self.money}

    def _ask(self, symbol):
        d = self._get(f"/api/marketdata/v3/{self.broker}/quote/{urllib.parse.quote(symbol, safe='')}")
        last, change = d.get("last"), d.get("change")
        return (float(last), round(float(last) - float(change), 4) if change is not None else None) if last else None

    def ask(self, names):
        out, errors = {}, []

        def one(s):
            try:
                q = self._ask(s)
                if not q:  # ตลาดยังไม่เปิด: ใช้ราคาปิดล่าสุด
                    days = self.cached(("days", s), 300, lambda: self._candles(s, "D1", 2, None))
                    q = (days[-1]["close"], days[-2]["close"] if len(days) > 1 else None) if days else None
                if q:
                    out[s] = q
            except ProviderError as e:
                errors.append(e)
        try:
            list(self.pool.map(one, names))
        except RuntimeError as e:  # เพิ่งสลับไปแหล่งอื่น
            raise ProviderError("ปิดการเชื่อมต่อ Settrade แล้ว") from e
        if errors and not out:
            raise errors[0]
        return out

    def _candles(self, symbol, tf, count, before):
        out, end = [], before
        while len(out) < count:
            p = {"symbol": symbol, "interval": FRAMES[tf], "limit": min(self.page, count - len(out) + 1)}
            if end:
                p["end"] = datetime.fromtimestamp(end / 1000, timezone.utc).strftime("%Y-%m-%dT%H:%M")  # เวลาแท่งของเราเป็นเวลาไทยอยู่แล้ว
            d = self._get(f"/api/techchart/v3/{self.broker}/candlesticks", p)
            d = (d[0] if d else {}) if isinstance(d, list) else d
            try:
                rows = [{"timestamp": (int(t) + self.offset * 3600) * 1000, "open": o, "high": h, "low": low, "close": c, "volume": v or 0}
                        for t, o, h, low, c, v in zip(*(d.get(k) or [] for k in ("time", "open", "high", "low", "close", "volume"))) if None not in (o, h, low, c)]
            except (TypeError, ValueError, AttributeError) as e:
                raise ProviderError("Settrade ส่งแท่งราคามาในรูปแบบที่ไม่รู้จัก") from e
            rows = [b for b in self.resample(rows, tf) if end is None or b["timestamp"] < end] if tf in ("D1", "W1", "MN1") else [b for b in rows if end is None or b["timestamp"] < end]
            if not rows:
                break
            out, end = rows + out, rows[0]["timestamp"]
        return out[-count:]

    def bars(self, symbol, tf, count, before_ms=None):
        self._digits(symbol)
        if tf in BUILD:
            small = BUILD[tf]
            k = TIMEFRAMES[tf] // TIMEFRAMES[small]
            rows = self.resample(self.bars(symbol, small, min(5000, (count + 1) * k), before_ms), tf)
            return rows[-count:] if len(rows) > count else rows[1:] if count > 2 else rows
        if tf not in FRAMES:
            raise ProviderError(f"ไม่มี TF {tf}")
        if count <= 2 and before_ms is None:
            return self.careful(("live", symbol, tf), 1, lambda: self._candles(symbol, tf, 2, None))[-count:]
        return self._candles(symbol, tf, count, before_ms)
