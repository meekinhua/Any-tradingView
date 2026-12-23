"""ตัวอย่างแหล่งราคาที่ต้องล็อกอิน + ราคาสดแบบ streaming   (ชื่อไฟล์ขึ้นต้นด้วย _ = ยังไม่เปิดใช้)

วิธีใช้: copy ไฟล์นี้ ตั้งชื่อใหม่ไม่มี _ นำหน้า แก้ 4 จุดที่เขียนว่า แก้ตรงนี้ แล้วเปิดโปรแกรมใหม่
โปรแกรมสร้างช่องกรอกตาม fields ให้เอง และเก็บค่าไว้ในเครื่องผู้ใช้เท่านั้น  ห้ามเขียนรหัสหรือ API key ลงในไฟล์นี้
"""
import json

from sources import Pipe, ProviderError, Source

REST = "https://api.example.com/v1/"      # แก้ตรงนี้ 1: ที่อยู่ของผู้ให้บริการ
STREAM = "wss://stream.example.com/v1"


class ExampleLogin(Source):
    name, label, desc = "example", "ตัวอย่างแบบล็อกอิน", "ต้องมีบัญชีของผู้ให้บริการนี้"
    signup = ""                            # ลิงก์สมัคร ถ้ามี
    # steps = [("ล็อกอินเว็บโบรก", "เข้าเมนู API แล้วกดสร้างกุญแจ", "เปิดเว็บ", "https://...")]  # วิธีขอกุญแจทีละขั้น ถ้ามี
    money = "USD"
    # แก้ตรงนี้ 2: ช่องที่ต้องกรอก  secret = ปิดตัวอักษร, once = ถามทุกครั้งไม่บันทึก (เช่น OTP), optional = เว้นว่างได้
    fields = [
        {"key": "key", "label": "API key", "hint": "ใช้ key แบบอ่านอย่างเดียว ไม่ต้องเปิดสิทธิ์ส่งคำสั่งหรือถอนเงิน"},
        {"key": "secret", "label": "API secret", "secret": True},
    ]

    def __init__(self):
        super().__init__()
        self.price, self.pipe = {}, None

    def connect(self):
        """เรียกหลังผู้ใช้กรอกเสร็จ ต่อไม่ได้ให้ raise ProviderError("เหตุผลที่คนอ่านเข้าใจ")"""
        # แก้ตรงนี้ 3: ล็อกอินตามเอกสารของผู้ให้บริการ
        r = self.get_json(REST + "login", {"key": self.login["key"]}, headers={"Authorization": "Bearer " + self.login["secret"]})
        if not r.get("ok"):
            raise ProviderError("ล็อกอินไม่ผ่าน ตรวจ API key อีกครั้ง")
        self.pipe = Pipe(STREAM, lambda names: json.dumps({"action": "subscribe", "symbols": names}), self.on_message)

    def on_message(self, m):
        if "symbol" in m:
            self.price[m["symbol"]] = (float(m["bid"]), float(m["ask"]))

    def close(self):
        if self.pipe:
            self.pipe.close()

    # แก้ตรงนี้ 4: แปลงข้อมูลให้อยู่ในรูปนี้ เวลาเป็นมิลลิวินาที UTC เรียงเก่าไปใหม่
    def symbols(self):
        return self.cached("symbols", 3600, lambda: [
            {"name": s["code"], "description": s["name"], "group": "หุ้น", "digits": 2, "visible": True} for s in self.get_json(REST + "symbols")])

    def bars(self, symbol, tf, count, before_ms=None):
        rows = self.get_json(REST + "candles", {"symbol": symbol, "tf": tf, "limit": count, **({"before": before_ms} if before_ms else {})})
        return [{"timestamp": r["t"], "open": r["o"], "high": r["h"], "low": r["l"], "close": r["c"], "volume": r["v"]} for r in rows]

    def quote(self, symbol):
        self.pipe.want(symbol)
        if symbol not in self.price:
            raise ProviderError("กำลังรอราคาแรก")
        bid, ask = self.price[symbol]
        return {"symbol": symbol, "bid": bid, "ask": ask, "price": bid, "prev": None}
