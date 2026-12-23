"""ตัวอย่างแหล่งราคาที่ต่อเอง: อ่านไฟล์ CSV ในโฟลเดอร์ custom/csv

ตั้งชื่อไฟล์ว่า ชื่อ_TF.csv เช่น GOLD_M5.csv, SET50_D1.csv  หัวตาราง: time,open,high,low,close,volume
time เป็น 2026-01-31 14:05 หรือเลข epoch (วินาที) ก็ได้  มีแค่ TF เล็ก โปรแกรมรวมเป็น TF ใหญ่ให้
"""
import csv
import io
from datetime import datetime, timezone
from pathlib import Path

from sources import TIMEFRAMES, ProviderError, Source

FOLDER = Path(__file__).resolve().parent.parent / "csv"


class CsvFolder(Source):
    name, label, desc = "csv", "ไฟล์ CSV ของฉัน", "วางไฟล์ใน custom/csv แล้วกด"
    late = "ราคาจากไฟล์"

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
        rows, bad = [], []
        for s, tfs in self.files().items():
            try:
                last = self.read(next(iter(tfs.values())))[-200:]
            except ProviderError as e:  # ไฟล์เดียวเสียไม่ให้ไฟล์อื่นหาย
                bad.append(str(e))
                continue
            text = [f"{b['close']:.10f}".rstrip("0").partition(".")[2] for b in last]
            if text:
                rows.append({"name": s, "description": "CSV " + ", ".join(tfs), "group": "CSV", "digits": max(map(len, text), default=2), "visible": True})
        if not rows:
            raise ProviderError(bad[0] if bad else "ไฟล์ใน custom/csv ยังไม่มีแท่งราคา")
        return rows

    def read(self, path):
        return self.cached((path, path.stat().st_mtime_ns), 1e9, lambda: self.parse(path))

    @staticmethod
    def parse(path):
        def when(t):
            if len(t.strip()) == 8 and t.strip().isdigit():  # 20260131
                return int(datetime.strptime(t.strip(), "%Y%m%d").replace(tzinfo=timezone.utc).timestamp())
            try:
                return int(float(t))
            except ValueError:
                d = datetime.fromisoformat(t.strip().replace(".", "-") if t[4:5] == "." else t.strip())
                return int((d if d.tzinfo else d.replace(tzinfo=timezone.utc)).timestamp())
        raw = path.read_bytes()
        try:
            text = raw.decode("utf-8-sig")
        except UnicodeDecodeError:  # Excel ภาษาไทยเซฟเป็น cp874
            text = raw.decode("cp874", "replace")
        rows = [{k.strip().lower(): v for k, v in r.items() if k} for r in csv.DictReader(io.StringIO(text, newline=""))]
        rows = [r for r in rows if "time" not in r or all((r.get(k) or "").strip() for k in ("time", "open", "high", "low", "close"))]  # ข้ามแถวที่ช่องราคาว่าง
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
        if not rows:
            raise ProviderError(f"{symbol} ไม่มีแท่งราคา")
        p = rows[-1]["close"]
        return {"symbol": symbol, "bid": p, "ask": p, "price": p, "prev": None}
