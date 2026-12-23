"""ราคาสาธารณะจาก Binance ไม่ต้องสมัคร ไม่ใช้ API key ใช้ได้ทั้ง Windows และ Mac
futures = ทอง เงิน น้ำมัน หุ้นสหรัฐ คริปโต,  binance = คริปโต Spot ย้อนหลังหลายปี"""
import json
import math
import time

from providers import TIMEFRAMES
from sources import Pipe, ProviderError, Source

FRAMES = {"M1": "1m", "M3": "3m", "M5": "5m", "M15": "15m", "M30": "30m", "H1": "1h", "H2": "2h", "H4": "4h", "H6": "6h",
          "H8": "8h", "H12": "12h", "D1": "1d", "W1": "1w", "MN1": "1M"}
BUILD = {"M2": "M1", "M10": "M5"}  # ไม่มีให้ ต้องรวมเอง
COINS = {"BTC": "Bitcoin", "ETH": "Ethereum", "PAXG": "เหรียญที่อิงราคาทองคำ 1 ออนซ์", "BNB": "BNB", "SOL": "Solana", "XRP": "XRP", "DOGE": "Dogecoin",
         "ADA": "Cardano", "TRX": "TRON", "AVAX": "Avalanche", "LINK": "Chainlink", "DOT": "Polkadot", "LTC": "Litecoin", "BCH": "Bitcoin Cash",
         "SUI": "Sui", "NEAR": "NEAR", "UNI": "Uniswap", "ATOM": "Cosmos", "XLM": "Stellar", "SHIB": "Shiba Inu"}
TOP = {"XAUUSDT": "ทองคำ", "XAGUSDT": "เงิน (Silver)", "CLUSDT": "น้ำมัน WTI", "EURUSDUSDC": "ยูโร/ดอลลาร์", "USDJPYUSDC": "ดอลลาร์/เยน", "BTCUSDT": "Bitcoin",
       "ETHUSDT": "Ethereum", "QQQUSDT": "กองทุน Nasdaq 100", "SPYUSDT": "กองทุน S&P 500", "TSLAUSDT": "Tesla", "NVDAUSDT": "Nvidia", "AAPLUSDT": "Apple"}
MORE = {"BZUSDT": "น้ำมัน Brent", "NATGASUSDT": "ก๊าซธรรมชาติ", "COPPERUSDT": "ทองแดง", "XPTUSDT": "แพลทินัม", "XPDUSDT": "แพลเลเดียม", "GBPUSDUSDC": "ปอนด์/ดอลลาร์"}
KIND = {"COIN": "คริปโต", "COMMODITY": "สินค้าโภคภัณฑ์", "FX": "ค่าเงิน", "INDEX": "ดัชนีคริปโต", "EQUITY": "หุ้น/กองทุนสหรัฐ", "HK_EQUITY": "หุ้นฮ่องกง",
        "KR_EQUITY": "หุ้นเกาหลี", "TW_EQUITY": "หุ้นไต้หวัน", "CN_EQUITY": "หุ้นจีน"}


def places(row):
    step = next(f["tickSize"] for f in row["filters"] if f["filterType"] == "PRICE_FILTER").rstrip("0")
    return len(step.partition(".")[2])


class Binance(Source):
    name, label, desc = "binance", "คริปโต ย้อนหลังยาว (Binance)", "BTC, ETH และอื่นๆ ย้อนหลังหลายปี ไม่ต้องสมัคร"
    money = "USDT"
    rest, stream, page = "https://data-api.binance.vision/api/v3/", "wss://data-stream.binance.vision/stream", 1000

    def __init__(self):
        super().__init__()
        self.book, self.bad = {}, (0, None)
        self.pipe = Pipe(self.stream, lambda s: json.dumps({"method": "SUBSCRIBE", "params": [f"{x.lower()}@bookTicker" for x in s], "id": 1}), self._take, self.book.clear)

    def get_json(self, *args, **kw):
        """พลาดแล้วพัก: เน็ตหลุด 3 วินาที ถูกปฏิเสธ 30 วินาที ไม่งั้นหน้าเว็บถามซ้ำรัวจนโดนบล็อกยาว"""
        until, e = self.bad
        if e and time.monotonic() < until:
            raise e
        try:
            return super().get_json(*args, **kw)
        except ProviderError as err:
            code = getattr(err.__cause__, "code", None)
            if code != 400:  # 400 = ถามผิดเฉพาะตัวนั้น ตัวอื่นไม่เกี่ยว
                self.bad = time.monotonic() + (30 if code in (403, 418, 429, 451) else 3), err
            raise

    def _take(self, m):
        d = m.get("data")
        if d:
            self.book[d["s"]] = (float(d["b"]), float(d["a"]))

    def close(self):
        self.pipe.close()

    def symbols(self):
        return self.cached("symbols", 3600, self._symbols)

    def _symbols(self):
        names = [f"{c}USDT" for c in COINS]
        rows = {s["symbol"]: s for s in self.get_json(self.rest + "exchangeInfo", {"symbols": json.dumps(names, separators=(",", ":"))})["symbols"]}
        return [{"name": n, "description": COINS[n[:-4]], "group": "Crypto", "digits": places(rows[n]), "visible": i < 10} for i, n in enumerate(names) if n in rows]

    def _klines(self, symbol, tf, count, before):
        out, end = [], before
        while count > 0:
            rows = self.get_json(self.rest + "klines", {"symbol": symbol, "interval": FRAMES[tf], "limit": min(self.page, count), **({"endTime": end - 1} if end else {})})
            out = [{"timestamp": r[0], "open": float(r[1]), "high": float(r[2]), "low": float(r[3]), "close": float(r[4]), "volume": round(float(r[5]), 4)} for r in rows] + out
            count -= len(rows)
            if len(rows) < self.page:
                break
            end = rows[0][0]
        return out

    def bars(self, symbol, tf, count, before_ms=None):
        self._digits(symbol)
        if tf in BUILD:
            small = BUILD[tf]
            k = TIMEFRAMES[tf] // TIMEFRAMES[small]
            rows = self.resample(self.bars(symbol, small, min(5000, (count + 1) * k), before_ms), tf)
            return rows[-count:] if len(rows) > count else rows[1:] if count > 2 else rows
        if count <= 2 and before_ms is None:  # หน้าเว็บถามแท่งล่าสุดถี่มาก
            return self.cached(("live", symbol, tf), 1, lambda: self._klines(symbol, tf, 2, None))[-count:]
        return self._klines(symbol, tf, count, before_ms)

    def _ask(self, symbol):
        r = self.get_json(self.rest + "ticker/bookTicker", {"symbol": symbol})
        return float(r["bidPrice"]), float(r["askPrice"])

    def quote(self, symbol):
        self._digits(symbol)
        self.pipe.want(symbol)
        q = (self.pipe.alive and self.book.get(symbol)) or self.cached(("quote", symbol), 3, lambda: self._ask(symbol))
        days = self.cached(("day", symbol), 60, lambda: self._klines(symbol, "D1", 2, None))
        return {"symbol": symbol, "bid": q[0], "ask": q[1], "price": q[0], "prev": days[0]["close"] if len(days) == 2 else None}

    def spec(self, symbol):
        # start = ขนาดเริ่มต้นที่พอเห็นกำไรขาดทุน (มูลค่าราว 100-1,000 USDT)
        start = 10.0 ** math.floor(math.log10(1000 / self.quote(symbol)["price"]))
        return {**super().spec(symbol), "min": .001, "max": 100_000, "step": .001, "start": min(1000, max(.001, round(start, 3)))}


class Futures(Binance):
    name, label = "futures", "ทอง หุ้นสหรัฐ คริปโต (Binance Futures)"
    desc = "ราคาจริง ไม่ต้องสมัคร ทองต่างจากราคา Spot เล็กน้อย"
    rest, stream, page = "https://fapi.binance.com/fapi/v1/", "wss://fstream.binance.com/public/stream", 1500

    def _symbols(self):
        order = list(TOP)
        rows = [s for s in self.get_json(self.rest + "exchangeInfo", timeout=20)["symbols"] if s["status"] == "TRADING" and s["contractType"].endswith("PERPETUAL")]
        out = [{"name": s["symbol"], "description": TOP.get(s["symbol"]) or MORE.get(s["symbol"]) or f"{KIND.get(s['underlyingType'], 'อื่นๆ')} {s['baseAsset']}",
                "group": KIND.get(s["underlyingType"], "อื่นๆ"), "digits": places(s), "visible": s["symbol"] in TOP} for s in rows]
        return sorted(out, key=lambda s: order.index(s["name"]) if s["visible"] else 999)
