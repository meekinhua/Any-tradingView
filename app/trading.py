"""ออเดอร์และพอร์ต: PaperBroker (จำลองในเครื่อง ไม่ส่งออกไปไหน) และ MT5Broker (ส่งเข้า MT5 เฉพาะบัญชีเดโม)

ทั้งสองตัวมีคำสั่งเหมือนกัน: snapshot, history, order, modify, close
MT5Broker ตรวจบัญชีทุกครั้งก่อนส่ง บัญชีเงินจริงส่งไม่ได้
"""
import copy
import json
import os
import sys
import threading
import time
from contextlib import contextmanager
from pathlib import Path

import numpy as np

from providers import ProviderError

DAY, HOUR = 86_400_000, 3_600_000


class TradeError(Exception):
    """คำสั่งถูกปฏิเสธ ข้อความใช้แสดงให้ผู้ใช้เห็นได้เลย"""


def fit(value, step):
    return round(round(value / step) * step, 10) if step else value


def check_volume(spec, volume):
    lots = fit(volume, spec["step"])
    if not spec["min"] <= lots <= spec["max"] or abs(lots - volume) > spec["step"] * 1e-6:
        raise TradeError(f"lot ต้องอยู่ระหว่าง {spec['min']:g} ถึง {spec['max']:g} และเพิ่มทีละ {spec['step']:g}")
    return lots


def check_levels(side, bid, ask, sl, tp):
    """SL/TP ต้องอยู่คนละฝั่งของราคาที่จะใช้ปิด (ซื้อปิดที่ bid, ขายปิดที่ ask)"""
    if side == "buy":
        if sl and sl >= bid:
            raise TradeError("ไม้ซื้อ: SL ต้องต่ำกว่าราคา")
        if tp and tp <= bid:
            raise TradeError("ไม้ซื้อ: TP ต้องสูงกว่าราคา")
    else:
        if sl and sl <= ask:
            raise TradeError("ไม้ขาย: SL ต้องสูงกว่าราคา")
        if tp and tp >= ask:
            raise TradeError("ไม้ขาย: TP ต้องต่ำกว่าราคา")


def pending_type(side, price, bid, ask):
    now = ask if side == "buy" else bid
    if price == now:
        raise TradeError("ราคารอเข้าเท่ากับราคาปัจจุบัน ใช้ Market แทน")
    return "limit" if (price < now) == (side == "buy") else "stop"


class PaperBroker:
    """พอร์ตจำลองที่ใช้ราคาจริงทุก tick ปิดโปรแกรมไปแล้วเปิดใหม่ก็ย้อนเช็ค SL/TP จาก tick ที่ผ่านไปให้
    ไม่คิดมาร์จิน สวอป และคอมมิชชัน (สเปรดคิดจริง เพราะเข้าที่ ask ออกที่ bid)"""
    START = 10_000.0

    def __init__(self, provider, path=None):
        self.p, self.path, self.lock = provider, Path(path) if path else None, threading.RLock()
        self.unsaved = False
        self.d = {"start": self.START, "balance": self.START, "next": 1, "positions": [], "orders": [], "history": []}
        if self.path and self.path.exists():
            try:
                d = json.loads(self.path.read_text("utf-8"))
                self.d = {k: type(v)(d[k]) for k, v in self.d.items()}
            except (ValueError, KeyError, TypeError):  # ไฟล์เสีย: เก็บของเดิมไว้ ไม่เขียนทับ
                self.path.replace(self.path.with_name(f"{self.path.stem}.broken-{int(time.time())}.json"))

    def _save(self):
        if not self.path:
            return
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.d, ensure_ascii=False), "utf-8")
        for i in range(5):  # Windows: โปรแกรมสแกนไวรัสอาจจับไฟล์ไว้ชั่วครู่
            try:
                return os.replace(tmp, self.path)
            except PermissionError:
                if i == 4:
                    raise
                time.sleep(.05)

    @contextmanager
    def _change(self):
        """คำสั่งของผู้ใช้: เก็บลงไฟล์ไม่ได้ = ถือว่าไม่ได้ทำ จะได้ไม่มีไม้ที่ผู้ใช้คิดว่าเปิดไม่สำเร็จ"""
        before = copy.deepcopy(self.d)
        try:
            yield
            self._save()
        except OSError as e:
            self.d = before
            raise TradeError("บันทึกพอร์ตจำลองไม่ได้ คำสั่งนี้ยังไม่ได้ทำ ดูว่าดิสก์เต็มหรือโปรแกรมสแกนไวรัสกันโฟลเดอร์ data ไว้หรือไม่") from e
        except BaseException:
            self.d = before
            raise

    def _new_id(self):
        self.d["next"] += 1
        return self.d["next"] - 1

    def _close(self, x, price, t, reason, volume=None):
        volume = volume or x["volume"]
        profit = round(self.p.profit(x["symbol"], x["side"], volume, x["open"], price), 2)
        self.d["balance"] = round(self.d["balance"] + profit, 2)
        self.d["history"].append({**{k: x[k] for k in ("id", "symbol", "side", "open", "openTime", "sl", "tp")},
                                  "volume": volume, "close": price, "closeTime": t, "profit": profit, "reason": reason})
        if volume < x["volume"]:
            x["volume"] = round(x["volume"] - volume, 8)
        else:
            self.d["positions"].remove(x)

    @staticmethod
    def _hits(x, bid, ask):
        """tick ไหนทำให้เกิดเหตุการณ์: [(เงื่อนไขรายtick, เหตุผล)]"""
        buy = x["side"] == "buy"
        if "price" in x:  # คำสั่งรอเข้า
            px = ask if buy else bid
            return [(px <= x["price"] if buy == (x["type"] == "limit") else px >= x["price"], "fill")]
        px, out = bid if buy else ask, []
        if x["sl"]:
            out.append((px <= x["sl"] if buy else px >= x["sl"], "sl"))
        if x["tp"]:
            out.append((px >= x["tp"] if buy else px <= x["tp"], "tp"))
        return out

    def _run(self, symbol, t, bid, ask):
        """ไล่ tick ตามเวลา ทำเหตุการณ์ที่เกิดก่อนทีละอัน"""
        changed = False
        while True:
            best = None
            for x in [*self.d["positions"], *self.d["orders"]]:
                if x["symbol"] != symbol:
                    continue
                for mask, why in self._hits(x, bid, ask):
                    mask = mask & (t > x["seen"])
                    i = int(np.argmax(mask))
                    if mask[i] and (best is None or i < best[0]):
                        best = (i, x, why)
            if not best:
                break
            i, x, why = best
            changed, at = True, int(t[i])
            buy = x["side"] == "buy"
            if why == "fill":
                self.d["orders"].remove(x)
                price = x["price"] if x["type"] == "limit" else float(ask[i] if buy else bid[i])
                self.d["positions"].append({k: x[k] for k in ("id", "symbol", "side", "volume", "sl", "tp")}
                                           | {"open": price, "openTime": at, "seen": at})
            else:  # SL ได้ราคาจริงของ tick นั้น (อาจแย่กว่าเส้น), TP ได้ราคาที่ตั้ง
                self._close(x, float(bid[i] if buy else ask[i]) if why == "sl" else x["tp"], at, why)
        for x in [*self.d["positions"], *self.d["orders"]]:
            if x["symbol"] == symbol:
                x["seen"] = max(x["seen"], int(t[-1]))
        return changed

    def _sync(self, symbol):
        """ตามราคาให้ถึง tick ล่าสุด"""
        mine = [x for x in [*self.d["positions"], *self.d["orders"]] if x["symbol"] == symbol]
        if not mine:
            return False
        now, changed = self.p.tick(symbol)[0], False
        for x in mine:
            x["seen"] = min(x["seen"], now)  # นาฬิกาเครื่องเคยเร็วไปแล้วถูกแก้ ไม่งั้น SL/TP ไม่ทำงานจนกว่าเวลาจะไล่ทัน
        since = min(x["seen"] for x in mine)
        while since < now:
            end = min((since + DAY) // HOUR * HOUR, now)  # ตัดที่ต้นชั่วโมง แท่งจะได้ไม่คร่อมสองช่วง
            t, bid, ask = self.p.ticks(symbol, since, end)
            if len(t):
                changed |= self._run(symbol, t, bid, ask)
            since = end
        return changed

    def _equity(self):
        total = 0.0
        for x in self.d["positions"]:
            _, bid, ask = self.p.tick(x["symbol"])
            total += self.p.profit(x["symbol"], x["side"], x["volume"], x["open"], bid if x["side"] == "buy" else ask)
        return self.d["balance"] + total

    def sync(self):
        with self.lock:
            changed = False
            for s in {x["symbol"] for x in [*self.d["positions"], *self.d["orders"]]}:
                try:
                    changed |= self._sync(s)
                except ProviderError:
                    pass  # symbol เดียวเสียไม่ให้ทั้งพอร์ตหยุด
            try:
                if self.d["positions"] and self._equity() <= 0:  # เงินหมด: ปิดทุกไม้
                    for x in [*self.d["positions"]]:
                        t, bid, ask = self.p.tick(x["symbol"])
                        self._close(x, bid if x["side"] == "buy" else ask, t, "stopout")
                    changed = True
            except ProviderError:
                pass
            if changed or self.unsaved:
                try:
                    self._save()
                    self.unsaved = False
                except OSError as e:  # ผลในหน่วยความจำยังถูก รอบหน้าลองเก็บใหม่
                    if not self.unsaved:
                        print(f"[paper] บันทึกไม่ได้: {e}", file=sys.stderr)
                    self.unsaved = True

    def snapshot(self):
        with self.lock:
            self.sync()
            rows, total = [], 0.0
            for x in self.d["positions"]:
                try:
                    _, bid, ask = self.p.tick(x["symbol"])
                    price = bid if x["side"] == "buy" else ask
                    profit = round(self.p.profit(x["symbol"], x["side"], x["volume"], x["open"], price), 2)
                    total += profit
                except ProviderError:
                    price = profit = None
                rows.append({k: v for k, v in x.items() if k != "seen"} | {"price": price, "profit": profit})
            return {"mode": "paper", "ready": True, "reason": "", "currency": self.p.currency(),
                    "balance": self.d["balance"], "equity": round(self.d["balance"] + total, 2), "profit": round(total, 2),
                    "start": self.d["start"], "positions": rows,
                    "orders": [{k: v for k, v in x.items() if k != "seen"} for x in self.d["orders"]]}

    def history(self):
        with self.lock:
            self.sync()
            return self.d["history"]

    def order(self, symbol, side, volume, price=None, sl=None, tp=None):
        with self.lock:
            spec, (t, bid, ask) = self.p.spec(symbol), self.p.tick(symbol)
            volume = check_volume(spec, volume)
            price, sl, tp = (v and fit(v, spec["tickSize"]) for v in (price, sl, tp))
            if self.d["positions"] and self._equity() <= 0 or self.d["balance"] <= 0:
                raise TradeError("เงินในพอร์ตจำลองหมดแล้ว กดเริ่มพอร์ตใหม่")
            check_levels(side, price or bid, price or ask, sl, tp)
            kind = price and pending_type(side, price, bid, ask)
            with self._change():
                x = {"id": self._new_id(), "symbol": symbol, "side": side, "volume": volume, "sl": sl, "tp": tp, "seen": t}
                if price:
                    self.d["orders"].append(x | {"price": price, "type": kind, "time": t})
                else:
                    price = ask if side == "buy" else bid
                    self.d["positions"].append(x | {"open": price, "openTime": t})
            return {"id": x["id"], "price": price}

    def _find(self, id):
        x = next((x for x in [*self.d["positions"], *self.d["orders"]] if x["id"] == id), None)
        if not x:
            raise TradeError("ไม้นี้ปิดหรือถูกยกเลิกไปแล้ว")
        return x

    def modify(self, id, sl=None, tp=None, price=None):
        with self.lock:
            self.sync()  # ราคาที่ผ่านไปแล้วใช้ค่าเดิมตัดสินก่อน
            x = self._find(id)
            step, (_, bid, ask) = self.p.spec(x["symbol"])["tickSize"], self.p.tick(x["symbol"])
            price, sl, tp = (v and fit(v, step) for v in (price, sl, tp))
            with self._change():
                if "price" in x:
                    price = price or x["price"]
                    check_levels(x["side"], price, price, sl, tp)
                    x.update(price=price, type=pending_type(x["side"], price, bid, ask))
                else:
                    check_levels(x["side"], bid, ask, sl, tp)
                x.update(sl=sl, tp=tp)

    def close(self, id, volume=None):
        with self.lock:
            self.sync()
            x = self._find(id)
            with self._change():
                if "price" in x:
                    self.d["orders"].remove(x)
                else:
                    t, bid, ask = self.p.tick(x["symbol"])
                    if volume:
                        volume = min(check_volume(self.p.spec(x["symbol"]), volume), x["volume"])
                    self._close(x, bid if x["side"] == "buy" else ask, t, "manual", volume)

    def reset(self, balance):
        with self.lock:
            with self._change():
                self.d.update(start=balance, balance=balance, positions=[], orders=[], history=[])


class MT5Broker:
    """ส่งคำสั่งเข้า MT5 ที่เปิดอยู่ ตรวจว่าเป็นบัญชีเดโมทุกครั้งก่อนส่ง และไม่ส่งซ้ำเองเมื่อไม่รู้ผล"""
    MAGIC = 690022
    WHY = {
        10004: "ราคาขยับ ลองกดใหม่", 10006: "โบรกเกอร์ปฏิเสธคำสั่ง", 10013: "คำสั่งไม่ถูกต้อง", 10014: "lot ไม่ถูกต้อง",
        10015: "ราคาไม่ถูกต้อง", 10016: "SL/TP ไม่ถูกต้องหรือใกล้ราคาเกินไป", 10017: "บัญชีนี้ถูกปิดการเทรด",
        10018: "ตลาดปิดอยู่", 10019: "เงินไม่พอเปิดไม้นี้", 10020: "ราคาขยับ ลองกดใหม่", 10021: "ยังไม่มีราคา ลองใหม่อีกครั้ง",
        10024: "ส่งคำสั่งถี่เกินไป", 10026: "เซิร์ฟเวอร์ของโบรกเกอร์ปิดการเทรดผ่านโปรแกรม",
        10027: "เปิดปุ่ม Algo Trading ใน MT5 ก่อน", 10029: "ไม้นี้อยู่ใกล้ราคาเกินไป แก้หรือปิดไม่ได้ตอนนี้",
        10030: "โบรกเกอร์ไม่รับวิธีจับคู่ออเดอร์นี้", 10031: "MT5 หลุดจากเซิร์ฟเวอร์", 10036: "ไม้นี้ปิดไปแล้ว",
    }

    def __init__(self, provider):
        self.p, self.mt5, self.lock = provider, provider.mt5, provider.lock

    def _state(self):
        """(บัญชี, ส่งได้ไหม, เหตุผลที่ส่งไม่ได้)"""
        self.p._connect()
        a, t = self.mt5.account_info(), self.mt5.terminal_info()
        if a is None or t is None:
            raise self.p._error("อ่านบัญชี MT5 ไม่ได้")
        why = ("" if a.trade_mode == self.mt5.ACCOUNT_TRADE_MODE_DEMO else "บัญชีที่ล็อกอินอยู่ไม่ใช่เดโม จึงล็อกการส่งออเดอร์ไว้") \
            or ("" if t.connected else "MT5 ยังไม่ต่อเซิร์ฟเวอร์") \
            or ("" if a.trade_allowed and a.trade_expert else "บัญชีนี้ไม่อนุญาตให้ส่งออเดอร์จากโปรแกรม") \
            or ("" if t.trade_allowed else "เปิดปุ่ม Algo Trading ใน MT5 ก่อน จึงจะส่งออเดอร์ได้")
        return a, not why, why

    def _send(self, req):
        with self.lock:
            _, ok, why = self._state()  # ตรวจติดกับการส่งภายใต้ lock เดียวกัน กันสลับบัญชีระหว่างทาง
            if not ok:
                raise TradeError(why)
            r = self.mt5.order_send(req)
            if r is None:
                code, msg = self.mt5.last_error()
                if code == -2:  # ค่าที่ส่งผิดรูปแบบ = ยังไม่ออกจากเครื่อง
                    raise TradeError(f"คำสั่งไม่ถูกต้อง: {msg}")
                raise TradeError(f"ไม่รู้ผลของคำสั่ง ({msg}) ดูใน MT5 ก่อนกดซ้ำ")
            if r.retcode == 10012:
                raise TradeError("คำสั่งหมดเวลา ไม่รู้ผล ดูใน MT5 ก่อนกดซ้ำ")
            if r.retcode not in (10008, 10009, 10010, 10025):  # 10025 = ค่าเดิมอยู่แล้ว
                raise TradeError(f"{self.WHY.get(r.retcode, 'ส่งไม่สำเร็จ')} (MT5 {r.retcode})")
            return r

    def snapshot(self):
        with self.lock:
            a, ok, why = self._state()
            side = lambda t: "buy" if t % 2 == 0 else "sell"  # noqa: E731  เลขคู่ = ฝั่งซื้อ ทั้งไม้และคำสั่งรอ
            pos = [{"id": p.ticket, "symbol": p.symbol, "side": side(p.type), "volume": p.volume, "open": p.price_open,
                    "openTime": p.time_msc, "sl": p.sl or None, "tp": p.tp or None, "price": p.price_current,
                    "profit": round(p.profit + p.swap, 2)} for p in self.mt5.positions_get() or ()]
            orders = [{"id": o.ticket, "symbol": o.symbol, "side": side(o.type), "volume": o.volume_current, "price": o.price_open,
                       "type": "limit" if o.type in (2, 3) else "stop", "time": o.time_setup_msc, "sl": o.sl or None, "tp": o.tp or None}
                      for o in self.mt5.orders_get() or () if 2 <= o.type <= 7]
            return {"mode": "mt5", "ready": ok, "reason": why, "currency": a.currency, "balance": a.balance, "equity": a.equity,
                    "profit": round(a.profit, 2), "margin": a.margin, "free": a.margin_free, "positions": pos, "orders": orders}

    def history(self, days=365):
        with self.lock:
            self._state()
            now = int(time.time())
            deals = self.mt5.history_deals_get(now - days * 86400, now + 2 * 86400) or ()
            groups = {}
            for d in deals:
                if d.type in (0, 1) and d.position_id:
                    groups.setdefault(d.position_id, []).append(d)
            out = []
            for pid, ds in groups.items():
                if not any(d.entry for d in ds):
                    continue  # ยังไม่ปิด
                if ds[0].entry:
                    ds = [d for d in self.mt5.history_deals_get(position=pid) or ds if d.type in (0, 1)]  # เปิดก่อนช่วงที่ขอ
                ins, outs = [d for d in ds if d.entry == 0], [d for d in ds if d.entry]
                vol = lambda xs: sum(d.volume for d in xs)  # noqa: E731
                avg = lambda xs: sum(d.price * d.volume for d in xs) / vol(xs)  # noqa: E731
                last = outs[-1]
                out.append({"id": pid, "symbol": last.symbol, "side": "sell" if last.type == 0 else "buy", "volume": round(vol(outs), 8),
                            "open": avg(ins) if ins else None, "openTime": ins[0].time_msc if ins else None, "close": avg(outs), "closeTime": last.time_msc,
                            "profit": round(sum(d.profit + d.swap + d.commission + d.fee for d in ds), 2),
                            "reason": {4: "sl", 5: "tp", 6: "stopout"}.get(last.reason, "manual")})
            return sorted(out, key=lambda x: x["closeTime"])

    def _fill(self, symbol):
        mode = self.mt5.symbol_info(symbol).filling_mode
        return self.mt5.ORDER_FILLING_FOK if mode & 1 else self.mt5.ORDER_FILLING_IOC if mode & 2 else self.mt5.ORDER_FILLING_RETURN

    def request(self, symbol, side, volume, price=None, sl=None, tp=None):
        """คำสั่งที่จะส่ง (แยกไว้ให้ตรวจด้วย order_check ได้โดยไม่ต้องส่ง)"""
        m, spec, (_, bid, ask) = self.mt5, self.p.spec(symbol), self.p.tick(symbol)
        volume = check_volume(spec, volume)
        price, sl, tp = (v and fit(v, spec["tickSize"]) for v in (price, sl, tp))
        check_levels(side, price or bid, price or ask, sl, tp)
        req = {"symbol": symbol, "volume": volume, "sl": sl or 0.0, "tp": tp or 0.0, "magic": self.MAGIC, "comment": "web chart",
               "type_time": m.ORDER_TIME_GTC, "type_filling": self._fill(symbol)}
        if price:
            kind = getattr(m, f"ORDER_TYPE_{side}_{pending_type(side, price, bid, ask)}".upper())
            return req | {"action": m.TRADE_ACTION_PENDING, "type": kind, "price": price, "type_filling": m.ORDER_FILLING_RETURN}
        return req | {"action": m.TRADE_ACTION_DEAL, "type": m.ORDER_TYPE_BUY if side == "buy" else m.ORDER_TYPE_SELL,
                      "price": ask if side == "buy" else bid, "deviation": 100}

    def order(self, symbol, side, volume, price=None, sl=None, tp=None):
        with self.lock:
            r = self._send(self.request(symbol, side, volume, price, sl, tp))
            return {"id": r.order, "price": r.price or price}

    def _find(self, id):
        p, o = self.mt5.positions_get(ticket=id), self.mt5.orders_get(ticket=id)
        if not p and not o:
            raise TradeError("ไม้นี้ปิดหรือถูกยกเลิกไปแล้ว")
        return (p[0], None) if p else (None, o[0])

    def modify(self, id, sl=None, tp=None, price=None):
        with self.lock:
            self.p._connect()
            pos, o = self._find(id)
            x, side = pos or o, "buy" if (pos or o).type % 2 == 0 else "sell"
            step, (_, bid, ask) = self.p.spec(x.symbol)["tickSize"], self.p.tick(x.symbol)
            price, sl, tp = (v and fit(v, step) for v in (price, sl, tp))
            req = {"symbol": x.symbol, "sl": sl or 0.0, "tp": tp or 0.0}
            if pos:
                check_levels(side, bid, ask, sl, tp)
                self._send(req | {"action": self.mt5.TRADE_ACTION_SLTP, "position": id})
            else:
                price = price or o.price_open
                check_levels(side, price, price, sl, tp)
                if pending_type(side, price, bid, ask) != ("limit" if o.type in (2, 3) else "stop"):
                    raise TradeError("ลากข้ามราคาปัจจุบันไม่ได้ ยกเลิกแล้วตั้งใหม่แทน")
                self._send(req | {"action": self.mt5.TRADE_ACTION_MODIFY, "order": id, "price": price,
                                  "type_time": o.type_time, "expiration": o.time_expiration})

    def close(self, id, volume=None):
        with self.lock:
            self.p._connect()
            pos, _ = self._find(id)
            if not pos:
                self._send({"action": self.mt5.TRADE_ACTION_REMOVE, "order": id})
                return
            _, bid, ask = self.p.tick(pos.symbol)
            volume = min(check_volume(self.p.spec(pos.symbol), volume), pos.volume) if volume else pos.volume
            self._send({"action": self.mt5.TRADE_ACTION_DEAL, "position": id, "symbol": pos.symbol, "volume": volume,
                        "type": self.mt5.ORDER_TYPE_SELL if pos.type == 0 else self.mt5.ORDER_TYPE_BUY, "price": bid if pos.type == 0 else ask,
                        "deviation": 100, "magic": self.MAGIC, "comment": "web chart", "type_filling": self._fill(pos.symbol)})
