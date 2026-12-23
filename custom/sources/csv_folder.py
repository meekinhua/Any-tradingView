"""ตัวอย่างแหล่งราคาที่ต่อเอง: อ่านไฟล์ CSV ในโฟลเดอร์ custom/csv

ตั้งชื่อไฟล์ว่า ชื่อ_TF.csv เช่น GOLD_M5.csv, SET50_D1.csv  หัวตาราง: time,open,high,low,close,volume
time เป็น 2026-01-31 14:05 หรือเลข epoch (วินาที) ก็ได้  มีแค่ TF เล็ก โปรแกรมรวมเป็น TF ใหญ่ให้
"""
import csv
from datetime import datetime, timezone
from pathlib import Path

from sources import TIMEFRAMES, ProviderError, Source

FOLDER = Path(__file__).resolve().parent.parent / "csv"


class CsvFolder(Source):
    name, label, desc = "csv", "ไฟล์ CSV ของฉัน", "วางไฟล์ใน custom/csv แล้วกด"

    def files(self):
        out = {}
        for f in sorted(FOLDER.glob("*.csv")):
            symbol, _, tf = f.stem.rpartition("_")
            if symbol and tf.upper() in TIMEFRAMES:
                out.setdefault(symbol, {})[tf.upper()] = f
        if not out:
            raise ProviderError("ยังไม่มีไฟล์ใน custom/csv (ตั้งชื่อแบบ GOLD_M5.csv)")
        return out

    def symbols(self):
        rows = []
        for s, tfs in self.files().items():
            text = [f"{b['close']:.10f}".rstrip("0").partition(".")[2] for b in self.read(next(iter(tfs.values())))[-200:]]
            rows.append({"name": s, "description": "CSV " + ", ".join(tfs), "group": "CSV", "digits": max(map(len, text), default=2), "visible": True})
        return rows

    def read(self, path):
        return self.cached((path, path.stat().st_mtime_ns), 1e9, lambda: self.parse(path))

    @staticmethod
    def parse(path):
        def when(t):
            try:
                return int(float(t))
            except ValueError:
                d = datetime.fromisoformat(t.strip().replace(".", "-") if t[4:5] == "." else t.strip())
                return int((d if d.tzinfo else d.replace(tzinfo=timezone.utc)).timestamp())
        with open(path, encoding="utf-8-sig", newline="") as f:
            rows = [{k.strip().lower(): v for k, v in r.items() if k} for r in csv.DictReader(f)]
        try:
            bars = [{"timestamp": when(r["time"]) * 1000, **{k: float(r[k]) for k in ("open", "high", "low", "close")}, "volume": float(r.get("volume") or 0)} for r in rows]
        except (KeyError, ValueError) as e:
            raise ProviderError(f"{path.name}: อ่านไม่ได้ ({e}) ต้องมีหัวตาราง time,open,high,low,close") from e
        return sorted(bars, key=lambda b: b["timestamp"])

    def bars(self, symbol, tf, count, before_ms=None):
        tfs = self.files().get(symbol)
        if not tfs:
            raise ProviderError(f"ไม่พบ {symbol}")
        if tf in tfs:
            rows = self.read(tfs[tf])
        else:
            small = [t for t in tfs if TIMEFRAMES[t] < TIMEFRAMES[tf]]
            if not small:
                return []
            use = max(small, key=TIMEFRAMES.get)
            rows = self.cached((tfs[use], tfs[use].stat().st_mtime_ns, tf), 1e9, lambda: self.resample(self.read(tfs[use]), tf))
        return [b for b in rows if before_ms is None or b["timestamp"] < before_ms][-count:]

    def quote(self, symbol):
        rows = self.read(min(self.files()[symbol].items(), key=lambda x: TIMEFRAMES[x[0]])[1])
        p = rows[-1]["close"]
        return {"symbol": symbol, "bid": p, "ask": p, "price": p, "prev": None}
