"""เว็บกราฟ: python app/server.py [--demo] [--port 8790] [--mt5-path "C:\\...\\terminal64.exe"]"""
import argparse
import asyncio
import json
import os
import sys
import threading
import traceback
import webbrowser
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal
from urllib.parse import quote, urlparse

import uvicorn
from fastapi import Depends, FastAPI, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.middleware.trustedhost import TrustedHostMiddleware

import addons
import boot
import setup
from vault import Vault
from marks import Marks
from providers import TIMEFRAMES, DemoProvider, MT5Provider, Offline, ProviderError
from sources import builtin, load_custom
from trading import MT5Broker, PaperBroker, TradeError

STATIC = Path(__file__).parent / "static"
MAX_WATCH = 60
RESTART = boot.RESTART


class FreshStatic(StaticFiles):
    """ให้ browser เช็คไฟล์ใหม่ทุกครั้ง ไม่งั้นอัปเดตแล้วยังเห็นหน้าเก่า"""
    def file_response(self, *args, **kwargs):
        r = super().file_response(*args, **kwargs)
        r.headers["Cache-Control"] = "no-cache"
        return r


Price = Field(None, gt=0, allow_inf_nan=False)


class Command(BaseModel):
    mode: Literal["paper", "mt5"]
    key: str = Field(min_length=8, max_length=64)  # รหัสของการกดครั้งนั้น กันคำสั่งเดียวถูกส่งสองรอบ


class Order(Command):
    symbol: str
    side: Literal["buy", "sell"]
    volume: float = Field(gt=0, allow_inf_nan=False)
    price: float | None = Price  # ไม่ใส่ = Market
    sl: float | None = Price
    tp: float | None = Price


class Modify(Command):
    id: int
    price: float | None = Price
    sl: float | None = Price
    tp: float | None = Price


class Close(Command):
    id: int
    volume: float | None = Price


class Reset(Command):
    mode: Literal["paper"]
    balance: float = Field(ge=1, le=1e9, allow_inf_nan=False)


class Spot(BaseModel):
    t: int = Field(gt=0, le=10**14)
    p: float = Field(gt=0, allow_inf_nan=False)


class Mark(BaseModel):
    """จุดที่ผู้ใช้จิ้มว่าจะเข้า/ออก (ไม่ใช่ออเดอร์)"""
    id: str = Field(pattern=r"^[A-Za-z0-9_-]{6,40}$")
    symbol: str = Field(min_length=1, max_length=60)
    side: Literal["buy", "sell"]
    tf: str = Field(max_length=4)
    entry: Spot
    seen: int = Field(gt=0, le=10**14)
    exit: Spot | None = None
    exitTf: str | None = Field(None, max_length=4)
    sl: float | None = Price
    replay: bool = False  # จิ้มใน Replay (ไม่เห็นอนาคต)
    at: int | None = Field(None, gt=0, le=10**14)  # เวลาของราคา ณ ตอนตัดสินใจเข้า
    exitAt: int | None = Field(None, gt=0, le=10**14)
    why: str = Field("", max_length=300)
    whyOut: str = Field("", max_length=300)


class MarkId(BaseModel):
    id: str = Field(max_length=40)


class PineScript(BaseModel):
    """สคริปต์ Pine ที่ผู้ใช้วาง เก็บเป็นไฟล์ custom/pine/ชื่อ.pine"""
    name: str = Field(min_length=1, max_length=80)
    code: str = Field("", max_length=600_000)


class Pick(BaseModel):
    name: str = Field(max_length=60)
    mt5_path: str | None = Field(None, max_length=400)
    login: dict[str, str] = Field({}, max_length=20)


class Options(BaseModel):
    auto_update: bool


class Hub:
    """แหล่งราคาที่ใช้อยู่ตอนนี้ + ตัวส่งออเดอร์ของมัน สลับได้โดยไม่ต้องปิดโปรแกรม"""
    def __init__(self, provider, paper=None, data=None, custom=None):
        self.data, self.lock = data, threading.Lock()
        self.custom, self.errors = load_custom(custom / "sources") if custom else ({}, [])
        self.builtin, self.vault = builtin(), Vault(data)
        self.trouble, self.again = "", None  # แหล่งที่เลือกไว้ต่อไม่ได้ตอนเปิดโปรแกรม: เหตุผล, (ชื่อ, path) ที่จะลองใหม่เอง
        self.use(provider, paper)

    def use(self, provider, paper=None):
        if paper is None and self.data:
            paper = self.data / f"paper-{provider.name}.json"
        brokers = {"paper": PaperBroker(provider, paper)}
        if isinstance(provider, MT5Provider):
            brokers["mt5"] = MT5Broker(provider)
        self.provider, self.brokers = provider, brokers

    def make(self, name, mt5_path=None, login=None):
        if name == "mt5":
            return MT5Provider(mt5_path)
        if name == "demo":
            return DemoProvider()
        cls = self.builtin.get(name) or self.custom.get(name)
        if not cls:
            raise ProviderError(f"ไม่มีแหล่งราคาชื่อ {name}")
        saved = self.vault.get(name)
        values = {f["key"]: (login or {}).get(f["key"], "").strip() or saved.get(f["key"], "") for f in cls.fields}
        lack = [f["label"] for f in cls.fields if not values[f["key"]] and not f.get("optional")]
        if lack:
            raise ProviderError(f"{cls.label or name}: ต้องล็อกอินก่อน (ยังไม่ได้ใส่ {', '.join(lack)})")
        new = cls()
        new.login = values
        new.connect()
        return new

    def start(self, name, mt5_path=None):
        """ตอนเปิดโปรแกรม: ใช้แหล่งที่เลือกไว้ ต่อไม่ได้ก็เปิดหน้าเว็บให้แก้ได้"""
        try:
            self.use(self.make(name, mt5_path))
            self.trouble, self.again = "", None
            return True
        except Exception as e:  # noqa: BLE001
            print(e, file=sys.stderr)
            self.trouble = str(e) if isinstance(e, ProviderError) else f"{name}: {type(e).__name__}: {e}"
            self.again = (name, mt5_path) if isinstance(e, Offline) else None  # รหัสผิดหรือโค้ดพัง ลองซ้ำก็ไม่หาย
            return False

    def retry(self):
        with self.lock:
            return bool(self.again) and self.start(*self.again)

    def switch(self, name, mt5_path=None, login=None):
        """ลองต่อให้ได้ก่อน ต่อไม่ได้ = ใช้แหล่งเดิมต่อ"""
        with self.lock:
            old = self.provider
            same = name == "mt5" == old.name and (mt5_path or None) == old.path
            new, parked = old if same else None, False
            try:
                if not same:
                    if name == "mt5" and old.name == "mt5":
                        old.close()  # library ของ MT5 ต่อได้ทีละตัว
                        parked = True
                    new = self.make(name, mt5_path, login)
                st = new.status()
                if not st["connected"]:
                    raise ProviderError("MT5 เปิดอยู่แต่ยังไม่ออนไลน์ ล็อกอินบัญชีใน MT5 ก่อน (เมนู File > Login to Trade Account)")
                if not new.symbols():
                    raise ProviderError("ต่อได้แล้วแต่ยังไม่มีรายชื่อ symbol ลองอีกครั้ง")
            except Exception as e:  # noqa: BLE001  โค้ดใน custom/ พังได้ทุกแบบ
                if new is not None and new is not old:
                    try:
                        new.close()
                    except Exception:  # noqa: BLE001
                        pass
                if parked:
                    old.reopen()
                if isinstance(e, ProviderError):
                    raise
                if isinstance(e, NotImplementedError):
                    raise ProviderError(f"แหล่งราคา {name} ยังเขียนไม่ครบ ต้องมี symbols, bars, quote") from e
                raise ProviderError(f"{type(e).__name__}: {e}") from e
            self.trouble, self.again = "", None
            if not same:
                self.use(new)
                if not parked:
                    old.close()
            cls = self.builtin.get(name) or self.custom.get(name)
            if cls and cls.fields:  # เก็บเมื่อล็อกอินผ่านแล้วเท่านั้น
                self.vault.put(name, {f["key"]: new.login[f["key"]] for f in cls.fields if not f.get("once") and new.login[f["key"]]})
            if self.data:
                setup.write_settings(source=name, **({"mt5_path": mt5_path} if name == "mt5" else {}))
            return st

    def list(self):
        """ไม่ส่งค่าที่กรอกไว้กลับไปหน้าเว็บ บอกแค่ว่ามีแล้วหรือยัง"""
        out = [{"name": "mt5", "label": "MT5 / Exness", "desc": "", "custom": False}] if sys.platform == "win32" else []
        first = ("futures", "binance", "yahoo_thai")  # ตัวที่ใช้ง่ายสุดขึ้นก่อน
        kinds = dict(sorted(self.builtin.items(), key=lambda x: first.index(x[0]) if x[0] in first else 9))
        for own, kinds in ((False, kinds), (True, self.custom)):
            for n, c in kinds.items():
                have = self.vault.get(n) if c.fields else {}
                out.append({"name": n, "label": c.label or n, "desc": c.desc, "custom": own, "signup": c.signup, "steps": [list(x) for x in c.steps],
                            "fields": [{**f, "saved": bool(have.get(f["key"]))} for f in c.fields]})
        demo = {"name": "demo", "label": "ราคาจำลอง", "desc": "ราคาปลอม ไว้ลองกดเล่น", "custom": False}
        at = next((i for i, x in enumerate(out) if x["custom"]), len(out))
        return [*out[:at], demo, *out[at:]]


def same_site(request: Request):
    """คำสั่งเทรดรับจากหน้านี้เท่านั้น: เว็บอื่นใส่ header นี้ข้ามเว็บไม่ได้"""
    if request.headers.get("x-chart") != "1" or urlparse(request.headers.get("origin", "")).netloc != request.headers.get("host"):
        raise HTTPException(403, "คำสั่งนี้ไม่ได้มาจากหน้ากราฟ")


def create_app(provider, interval=0.4, paper=None, marks=None, data=None, custom=None):
    """data = โฟลเดอร์เก็บพอร์ตจำลองและค่าที่ตั้ง (None = ไม่เก็บ), custom = โฟลเดอร์ของที่ผู้ใช้ปั้นเอง"""
    spots = Marks(marks)
    hub = Hub(provider, paper, data, custom)
    sent, sending = {}, threading.Lock()

    @asynccontextmanager
    async def life(_):
        async def watch():  # เช็ค SL/TP ของพอร์ตจำลองแม้ปิด browser
            while True:
                try:
                    await asyncio.to_thread(hub.brokers["paper"].sync)
                except Exception as e:  # noqa: BLE001  รอบเดียวพลาดไม่ให้หยุดเฝ้า
                    print(f"[paper] {e}", file=sys.stderr)
                await asyncio.sleep(.5)

        async def recover():  # เปิดโปรแกรมก่อนเน็ตมา: ต่อแหล่งที่เลือกไว้ให้เอง
            wait = 10
            while hub.again:
                await asyncio.sleep(wait)
                await asyncio.to_thread(hub.retry)
                wait = min(wait * 2, 300)

        async def news():  # เปิดค้างไว้หลายวันก็รู้ว่ามีรุ่นใหม่ ผู้ใช้เป็นคนกดเอง
            await asyncio.sleep(20)
            while True:
                app.state.latest = await asyncio.to_thread(boot.newer)
                await asyncio.sleep(3 * 3600)
        tasks = [asyncio.create_task(x()) for x in ((watch, recover, news) if data and os.environ.get("ATV_BOOT") else (watch, recover))]
        yield
        for t in tasks:
            t.cancel()

    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, lifespan=life)
    app.state.hub, app.state.latest, app.state.restart = hub, "", None
    # รับเฉพาะเครื่องตัวเอง กันเว็บอื่นแอบเรียกผ่าน DNS rebinding
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1"])

    async def call(fn, *args):
        try:
            return await asyncio.to_thread(fn, *args)
        except ProviderError as e:
            raise HTTPException(503, str(e)) from e
        except TradeError as e:
            raise HTTPException(400, str(e)) from e
        except HTTPException:
            raise
        except ValueError:
            raise
        except Exception as e:  # noqa: BLE001  แหล่งราคาที่ต่อเองพังได้ทุกแบบ
            traceback.print_exc()
            raise HTTPException(503, f"แหล่งราคาทำงานผิดพลาด ({type(e).__name__}: {e})") from e

    @app.get("/api/status")
    async def status():
        return await call(hub.provider.status)

    @app.get("/api/symbols")
    async def symbols():
        return await call(hub.provider.symbols)

    @app.get("/api/bars")
    async def bars(symbol: str, tf: str, count: int = Query(1500, ge=1, le=5000),
                   before: int | None = Query(None, gt=0)):
        if tf not in TIMEFRAMES:
            raise HTTPException(400, "timeframe ไม่ถูกต้อง")
        return await call(hub.provider.bars, symbol, tf, count, before)

    def broker(mode):
        if mode not in hub.brokers:
            raise HTTPException(400, "แหล่งราคานี้ไม่มี MT5")
        return hub.brokers[mode]

    async def once(cmd, name):
        """ทำคำสั่งทีละอัน key เดิมได้ผลเดิมโดยไม่ส่งซ้ำ"""
        b, args = broker(cmd.mode), cmd.model_dump(exclude={"mode", "key"})

        def run():
            with sending:
                if cmd.key not in sent:
                    try:
                        sent[cmd.key] = getattr(b, name)(**args) or {}
                    except (TradeError, ProviderError) as e:
                        sent[cmd.key] = e
                    while len(sent) > 500:
                        del sent[next(iter(sent))]
                if isinstance(sent[cmd.key], Exception):
                    raise sent[cmd.key]
                return sent[cmd.key]
        return await call(run)

    @app.get("/api/spec")
    async def spec(symbol: str):
        return await call(hub.provider.spec, symbol)

    @app.get("/api/trade")
    async def trade(mode: str = "paper"):
        return await call(broker(mode).snapshot)

    @app.get("/api/trade/history")
    async def trade_history(mode: str = "paper"):
        return await call(broker(mode).history)

    guard = [Depends(same_site)]

    @app.post("/api/trade/order", dependencies=guard)
    async def order(cmd: Order):
        return await once(cmd, "order")

    @app.post("/api/trade/modify", dependencies=guard)
    async def modify(cmd: Modify):
        return await once(cmd, "modify")

    @app.post("/api/trade/close", dependencies=guard)
    async def close(cmd: Close):
        return await once(cmd, "close")

    @app.post("/api/trade/reset", dependencies=guard)
    async def reset(cmd: Reset):
        return await once(cmd, "reset")

    # ---------- หน้าช่วยตั้งค่า ----------
    @app.get("/api/setup")
    async def setup_info():
        saved = setup.read_settings() if data else setup.DEFAULTS
        return {"app": "any-tradingview", "version": setup.VERSION, "repo": setup.CONFIG["repo"], "link": setup.CONFIG["exness_link"],
                "source": saved["source"], "using": hub.provider.name, "autoUpdate": saved["auto_update"], "saved": bool(data), "sources": hub.list(),
                "mt5Path": saved["mt5_path"], "mt5": await asyncio.to_thread(setup.find_mt5),
                "errors": hub.errors, "trouble": hub.trouble, "updated": setup.pop_update_note() if data else None}

    @app.post("/api/source", dependencies=[Depends(same_site)])
    async def source(p: Pick):
        if p.mt5_path and p.mt5_path not in [m["path"] for m in setup.find_mt5()["installed"]]:
            raise HTTPException(400, "ไม่พบ MT5 ตัวนั้น")
        return await call(hub.switch, p.name, p.mt5_path, p.login)

    @app.post("/api/source/forget", dependencies=[Depends(same_site)])
    async def forget(p: Pick):
        await call(hub.vault.put, p.name, {})
        return {}

    @app.post("/api/options", dependencies=[Depends(same_site)])
    async def options(o: Options):
        if data:
            setup.write_settings(auto_update=o.auto_update)
        return {}

    @app.post("/api/restart", dependencies=[Depends(same_site)])
    async def restart():
        """ผู้ใช้กดอัปเดต: จบด้วยรหัสนี้ boot.py จะอัปเดตแล้วเปิดให้ใหม่ที่พอร์ตเดิม"""
        if not app.state.restart:
            raise HTTPException(400, "ปิดหน้าต่างโปรแกรม แล้วเปิดใหม่จากไอคอน")
        asyncio.get_running_loop().call_later(.3, app.state.restart)
        return {}

    @app.get("/custom/list.js")
    async def custom_list():
        """แทรก <script> ของทุกไฟล์ใน custom/indicators แยกไฟล์กัน ไฟล์เดียวพังตัวอื่นยังขึ้น"""
        files, bad = addons.files(custom)
        ref = [f"{quote(p.relative_to(custom).as_posix())}?{p.stat().st_mtime_ns}" for p in files]
        tags = "".join(f'<link rel="stylesheet" href="custom/{r}">' if ".css?" in r else f'<script src="custom/{r}"></script>' for r in ref)
        seed = f"window.PINE_FILES = {json.dumps(addons.pine(custom))}; customErrors.push(...{json.dumps(bad)});\n"
        return Response(seed + f"document.write({json.dumps(tags)});".replace("</", "<\\/"), media_type="text/javascript", headers={"Cache-Control": "no-store"})

    @app.get("/api/pine")
    async def pine_list():
        return await call(addons.pine, custom)

    @app.post("/api/pine", dependencies=[Depends(same_site)])
    async def pine_put(s: PineScript):
        try:
            await call(addons.pine_put, custom, s.name, s.code)
        except (ValueError, OSError) as e:
            raise HTTPException(400, str(e)) from e
        return {}

    @app.post("/api/pine/delete", dependencies=[Depends(same_site)])
    async def pine_drop(s: PineScript):
        try:
            await call(addons.pine_drop, custom, s.name)
        except (ValueError, OSError) as e:
            raise HTTPException(400, str(e)) from e
        return {}

    @app.get("/api/marks")
    async def mark_list():
        return await call(spots.all)

    @app.post("/api/marks", dependencies=guard)
    async def mark_put(m: Mark):
        if m.tf not in TIMEFRAMES or (m.exit and (m.exitTf not in TIMEFRAMES or m.exit.t < m.entry.t)):
            raise HTTPException(400, "จุดเข้า/ออกไม่ถูกต้อง")
        try:
            return await call(spots.put, m.model_dump())
        except ValueError as e:
            raise HTTPException(400, str(e)) from e

    @app.post("/api/marks/delete", dependencies=guard)
    async def mark_drop(m: MarkId):
        await call(spots.drop, m.id)
        return {}

    @app.websocket("/ws")
    async def ws(sock: WebSocket):
        origin = sock.headers.get("origin")
        if origin and urlparse(origin).netloc != sock.headers.get("host"):
            await sock.close(1008)
            return
        await sock.accept()
        sub = {"symbol": None, "tf": None, "watch": []}

        def snapshot(symbol, tf, watch):
            provider, quotes, bars, error = hub.provider, [], [], None
            try:
                if symbol:
                    bars = provider.bars(symbol, tf, 2)
            except ProviderError as e:
                error = str(e)
            except Exception as e:  # noqa: BLE001  แหล่งราคาที่ต่อเองพังได้ทุกแบบ
                error = f"แหล่งราคาทำงานผิดพลาด ({type(e).__name__}: {e})"
            for s in watch:
                try:
                    quotes.append(provider.quote(s))
                except Exception:  # noqa: BLE001
                    pass  # symbol เดียวเสียไม่ให้ทั้งรายการพัง
            return {"symbol": symbol, "tf": tf, "bars": bars, "quotes": quotes,
                    "offset": provider.offset, "late": getattr(provider, "late", ""), "error": error,
                    "source": provider.name, "trouble": hub.trouble, "latest": app.state.latest}

        async def reader():
            while True:
                try:
                    m = json.loads(await sock.receive_text())
                    if m.get("tf") in TIMEFRAMES and isinstance(m.get("symbol"), str):
                        watch = [s for s in m.get("watch", []) if isinstance(s, str)]
                        sub.update(symbol=m["symbol"], tf=m["tf"], watch=watch[:MAX_WATCH])
                except (ValueError, AttributeError, TypeError):
                    continue

        async def writer():
            last = None
            while True:
                if sub["symbol"]:
                    data = await asyncio.to_thread(snapshot, sub["symbol"], sub["tf"], sub["watch"])
                    if data != last:
                        await sock.send_json(data)
                        last = data
                await asyncio.sleep(interval)

        tasks = [asyncio.create_task(reader()), asyncio.create_task(writer())]
        try:
            done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            for t in done:
                e = t.exception()
                if e and not isinstance(e, (WebSocketDisconnect, RuntimeError)):
                    raise e
        finally:
            for t in tasks:
                t.cancel()

    for d in ("indicators", "plugins") if custom else ():
        app.mount(f"/custom/{d}", FreshStatic(directory=custom / d, check_dir=False))
    app.mount("/", FreshStatic(directory=STATIC, html=True))
    return app


def check(provider):
    """ทดสอบการต่อทีละขั้น ไม่แสดงเลขบัญชีหรือยอดเงิน"""
    try:
        st = provider.status()
        print(f"[ok] ต่อ terminal ได้: {st['label']}")
        print("[ok] terminal ออนไลน์" if st["connected"] else "[!!] terminal ยังไม่ต่อเซิร์ฟเวอร์โบรกเกอร์ ล็อกอินก่อน")
        names = [s["name"] for s in provider.symbols()]
        print(f"[ok] มี {len(names)} symbol")
        gold = [n for n in names if n.upper().startswith(("XAUUSD", "GOLD"))]
        symbol = (gold or names)[0]
        for tf in TIMEFRAMES:
            n = len(provider.bars(symbol, tf, 1500))
            print(f"[{'ok' if n else '!!'}] {symbol} {tf}: {n} แท่ง")
        q = provider.quote(symbol)
        print(f"[ok] {symbol} bid {q['bid']} ask {q['ask']}")
    except (ProviderError, IndexError) as e:
        print(f"[!!] {e or 'ไม่มี symbol'}")
        return 1
    return 0 if st["connected"] else 1


def selftest():
    """ตัวอัปเดตเรียกก่อนสลับรุ่น: โปรแกรมรุ่นนี้เปิดขึ้นบนเครื่องนี้จริงไหม"""
    create_app(DemoProvider(), custom=setup.CUSTOM)
    assert (STATIC / "index.html").stat().st_size > 1000
    DemoProvider().bars("XAUUSD", "H1", 10)
    print("selftest ok", setup.VERSION)


def main():
    for stream in (sys.stdout, sys.stderr):  # console Windows มักไม่ใช่ UTF-8
        stream.reconfigure(encoding="utf-8", errors="replace")
    p = argparse.ArgumentParser()
    p.add_argument("--demo", action="store_true", help="ราคาจำลองแบบทดลอง ไม่เก็บอะไรลงไฟล์")
    p.add_argument("--source", help="แหล่งราคา: mt5, binance, demo หรือชื่อใน custom/sources (ปกติใช้ตัวที่เลือกไว้ในหน้าเว็บ)")
    p.add_argument("--port", type=int, default=setup.CONFIG["port"])
    p.add_argument("--mt5-path", help="ที่อยู่ terminal64.exe ถ้าลง MT5 ไว้หลายตัว")
    p.add_argument("--check", action="store_true", help="ทดสอบการต่อ MT5 แล้วจบ")
    p.add_argument("--selftest", action="store_true", help="ทดสอบว่าโปรแกรมเปิดขึ้น แล้วจบ")
    p.add_argument("--no-browser", action="store_true")
    a = p.parse_args()
    if a.selftest:
        return selftest()
    data = None if a.demo else setup.DATA
    saved = setup.read_settings()
    name = "demo" if a.demo else a.source or ("mt5" if a.check or a.mt5_path else saved["source"]) or "demo"
    try:
        path = a.mt5_path or saved["mt5_path"]
        if a.check:
            sys.exit(check(MT5Provider(path)))
        app = create_app(DemoProvider(), marks=data and data / "marks.json", data=data, custom=setup.CUSTOM)
        if name != "demo":
            app.state.hub.start(name, path)
    except ProviderError as e:
        sys.exit(str(e))
    url = f"http://127.0.0.1:{a.port}"
    print(f"เปิดกราฟที่ {url}")
    if not a.no_browser:
        t = threading.Timer(1.5, webbrowser.open, [url])
        t.daemon = True
        t.start()
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=a.port, log_level="warning", timeout_graceful_shutdown=2))
    wanted = []

    def restart():
        wanted.append(1)
        server.should_exit = True
    if os.environ.get("ATV_BOOT"):
        app.state.restart = restart
    server.run()
    if wanted:
        os._exit(RESTART)  # thread ของแหล่งราคาอาจค้างรอเน็ตอยู่ ไม่ต้องรอ
    if not server.started:
        sys.exit(1)


if __name__ == "__main__":
    main()
