"""จุดเข้า/ออกที่ผู้ใช้จิ้มบนกราฟ (ไม่ใช่ออเดอร์ ไม่ถูกส่งไปไหน) เก็บเป็นไฟล์ให้สคริปต์วิเคราะห์อ่านได้"""
import json
import os
import threading
import time
from pathlib import Path


class Marks:
    LIMIT = 5000

    def __init__(self, path=None):
        self.path, self.lock, self.d = Path(path) if path else None, threading.Lock(), {}
        if self.path and self.path.exists():
            try:
                self.d = {m["id"]: m for m in json.loads(self.path.read_text("utf-8"))}
            except (ValueError, KeyError, TypeError):  # ไฟล์เสีย: เก็บของเดิมไว้ ไม่เขียนทับ
                self.path.replace(self.path.with_name(f"{self.path.stem}.broken-{int(time.time())}.json"))

    def all(self):
        with self.lock:
            return list(self.d.values())

    def put(self, m):
        with self.lock:
            old = self.d.get(m["id"])
            if not old and len(self.d) >= self.LIMIT:
                raise ValueError("เก็บจุดเต็มแล้ว ลบของเก่าก่อน")
            # made = เวลาจริงที่จิ้ม ตั้งครั้งเดียว ใช้แยกจุดที่จิ้มสดกับที่จิ้มย้อนหลัง
            m = {**m, "made": old["made"] if old else int(time.time() * 1000)}
            self._save({**self.d, m["id"]: m})
            return m

    def drop(self, mark_id):
        with self.lock:
            self._save({k: v for k, v in self.d.items() if k != mark_id})

    def _save(self, d):  # เขียนไฟล์สำเร็จก่อนจึงเปลี่ยนของในหน่วยความจำ
        if self.path:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            tmp = self.path.with_suffix(".tmp")
            tmp.write_text(json.dumps(list(d.values()), ensure_ascii=False, indent=1), "utf-8")
            for i in range(5):  # Windows: โปรแกรมสแกนไวรัสอาจจับไฟล์ไว้ชั่วครู่
                try:
                    os.replace(tmp, self.path)
                    break
                except PermissionError:
                    if i == 4:
                        raise
                    time.sleep(.05)
        self.d = d
