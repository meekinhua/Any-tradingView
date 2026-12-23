"""ข้อมูลล็อกอินของแหล่งราคา เก็บในเครื่องนี้เท่านั้น ไม่ส่งไปไหนนอกจากแหล่งราคานั้นเอง

Windows: เข้ารหัสด้วย DPAPI เปิดได้เฉพาะบัญชี Windows นี้บนเครื่องนี้  Mac/Linux: ไฟล์ที่เจ้าของเครื่องอ่านได้คนเดียว (ไม่ได้เข้ารหัส)
"""
import base64
import json
import os
import sys


def _dpapi(data, lock):
    import ctypes
    from ctypes import wintypes

    class Blob(ctypes.Structure):
        _fields_ = [("size", wintypes.DWORD), ("data", ctypes.POINTER(ctypes.c_char))]
    buf = ctypes.create_string_buffer(data, len(data))
    src, out = Blob(len(data), ctypes.cast(buf, ctypes.POINTER(ctypes.c_char))), Blob()
    fn = getattr(ctypes.WinDLL("crypt32", use_last_error=True), "CryptProtectData" if lock else "CryptUnprotectData")
    if not fn(ctypes.byref(src), None, None, None, None, 1, ctypes.byref(out)):  # 1 = ห้ามเด้งหน้าต่าง
        raise OSError(f"DPAPI {ctypes.get_last_error()}")
    try:
        return ctypes.string_at(out.data, out.size)
    finally:
        free = ctypes.WinDLL("kernel32").LocalFree
        free.argtypes = [ctypes.c_void_p]
        free(ctypes.cast(out.data, ctypes.c_void_p))


class Vault:
    def __init__(self, folder):
        self.path = folder / "logins.dat" if folder else None
        self.memory = {}  # โหมดที่ไม่เก็บลงไฟล์

    def all(self):
        if not self.path:
            return dict(self.memory)
        try:
            raw = self.path.read_bytes()
            return json.loads(_dpapi(base64.b64decode(raw), False) if sys.platform == "win32" else raw)
        except (OSError, ValueError):
            return {}  # ไม่มี หรือย้ายมาจากเครื่องอื่น: ให้กรอกใหม่

    def get(self, name):
        return self.all().get(name, {})

    def put(self, name, values):
        """values ว่าง = ลบ"""
        rows = {k: v for k, v in self.all().items() if k != name} | ({name: values} if values else {})
        if not self.path:
            self.memory = rows
            return
        self.path.parent.mkdir(parents=True, exist_ok=True)
        raw = json.dumps(rows, ensure_ascii=False).encode()
        tmp = self.path.with_suffix(".tmp")
        with open(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "wb") as f:
            f.write(base64.b64encode(_dpapi(raw, True)) if sys.platform == "win32" else raw)
        os.replace(tmp, self.path)
