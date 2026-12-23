# ปั้นต่อเอง

ลง[รุ่นติดตั้ง](../README.md#2-ติดตั้งในเครื่อง)ก่อน แล้ววางไฟล์ในโฟลเดอร์ `custom` ไม่ต้องแก้ตัวโปรแกรม ไม่ต้อง build อัปเดตแล้วของคุณยังอยู่

โฟลเดอร์อยู่ที่ไหน: Windows `%LOCALAPPDATA%\AnyTradingView\custom` (วางข้อความนี้ในช่องที่อยู่ของ File Explorer)  Mac `~/AnyTradingView/custom`

## ทางลัด: ให้ AI ปั้นให้

ตัวโปรแกรมนี้ก็ปั้นด้วยวิธีนี้ คุยกับ AI ที่แก้ไฟล์ในเครื่องได้ เช่น Claude Code, Cursor

1. เปิด AI ที่โฟลเดอร์ `AnyTradingView`
2. วางข้อความนี้ แล้วแก้ส่วนในวงเล็บ
3. รีเฟรชหน้ากราฟ ดูผล แล้วบอกสิ่งที่อยากแก้ต่อ แนบภาพหน้าจอได้ยิ่งตรง

**เพิ่มตัวชี้วัด**

```text
อ่าน custom/README.md และ custom/indicators/example-rsi-ma.js
ช่วยเขียนตัวชี้วัดใหม่เป็นไฟล์ใน custom/indicators ห้ามแก้ไฟล์ใน app
ที่อยากได้: (เช่น EMA 3 เส้น 20/50/200 และระบายสีเมื่อเรียงตัวขาขึ้น)
ห้ามใช้ข้อมูลแท่งอนาคต และทดสอบว่าค่าของแท่งที่ปิดแล้วไม่เปลี่ยนเมื่อมีแท่งใหม่
```

**ต่อแหล่งราคาใหม่**

```text
อ่าน app/sources/__init__.py, custom/sources/csv_folder.py และ custom/sources/_example_login.py
ช่วยต่อแหล่งราคา (ชื่อผู้ให้บริการ) เป็นไฟล์ใน custom/sources ห้ามแก้ไฟล์ใน app
เอกสาร API: (ลิงก์)
ถ้าต้องล็อกอิน ให้ใช้ fields เพื่อให้โปรแกรมถามเอง ห้ามเขียนรหัสหรือ API key ลงไฟล์ และใช้เฉพาะคำสั่งอ่านราคา
```

**ทดสอบไอเดียก่อนเชื่อ**

```text
ช่วยทดสอบกติกานี้ย้อนหลัง: (กติกาเข้า ออก และตัดขาดทุน)
หักสเปรดจริง ห้ามใช้ข้อมูลอนาคต แบ่งช่วงข้อมูลที่ใช้หาค่ากับช่วงที่ใช้ตรวจ
และเทียบกับการเข้าแบบสุ่มที่จุดตัดขาดทุนเท่ากัน บอกตรงๆ ถ้าไม่ต่างจากสุ่ม
```

> อย่าวางรหัสผ่านหรือ API key ในช่องแชต AI ให้กรอกในหน้าโปรแกรม

## Pine Script จาก TradingView

ก๊อปโค้ดทั้งหมดจาก Pine Editor แล้วกด **Ctrl+V บนกราฟ** ขึ้นเลย หรือกด **ƒx Indicators → ＋ วาง Pine Script** ใช้ได้ทั้งรุ่นติดตั้งและรุ่นเว็บ

- รับ v4, v5, v6 รวมคำสั่งใหม่ของปี 2026 เช่น ข้อความหลายบรรทัด `"""` และ `once`
- ค่า `input` แก้ได้ที่ ⚙ ข้างชื่อ  แก้โค้ดได้ที่ `{ }`
- `strategy` ได้ลูกศรเข้าออกบนกราฟ และตารางผลที่ ▤
- สคริปต์ที่มีบรรทัด `import` ต้องวางโค้ดของ library ตัวนั้นด้วย โปรแกรมจะบอกว่าขาดตัวไหน
- โค้ดผิดหรือมีคำสั่งที่ยังไม่รองรับ จะบอกเลขบรรทัด
- รุ่นติดตั้งเก็บไฟล์ไว้ที่ `custom/pine`  รุ่นเว็บเก็บใน browser เครื่องนั้น

ใช้เฉพาะโค้ดที่คุณมีสิทธิ์ใช้ สคริปต์รันแยกจากหน้ากราฟ ส่งออเดอร์หรือออกเน็ตเองไม่ได้

**ที่ต่างจาก TradingView**

| เรื่อง | ในโปรแกรมนี้ |
|---|---|
| `alert`, `alertcondition`, ออเดอร์ของ strategy | แจ้งเตือนได้ กด 🔔 เตือน แล้วเลือกสคริปต์ ใช้ `{{close}}` `{{ticker}}` ฯลฯ ในข้อความได้ โปรแกรมต้องเปิดอยู่ |
| ข้อมูลงบการเงิน ปันผล เศรษฐกิจ footprint | ไม่มีข้อมูล ได้ค่า `na` |
| `request.security` ชื่ออื่น | ได้เฉพาะชื่อที่แหล่งราคานี้มี |
| ผลของ `strategy` | คิดจากไม่เกิน 5,000 แท่งที่มี ทุนไม่พอจะไม่เปิดไม้ แต่ไม่จำลอง margin call และ 1 หน่วยคิดเป็นราคา 1 จุดเต็ม ตัวเลขจึงไม่เท่ากับ TradingView เป๊ะ |
| ราคาและ volume | มาจากแหล่งราคาที่คุณเลือก ค่าอาจต่างจากของ TradingView |

## ตัวชี้วัด

สร้าง `custom/indicators/my-ema.js` แล้วรีเฟรชหน้ากราฟ

```js
addIndicator({
  name: 'myEma', label: 'EMA ของฉัน', main: true,        // main: true = วาดทับแท่งเทียน, ไม่ใส่ = ช่องแยก
  params: [{ label: 'จำนวนแท่ง', value: 21 }],
  lines: [{ key: 'ema', title: 'EMA', color: '#ff9800' }],
  calc: (bars, [len], TA) => TA.ema(bars.map(b => b.close), len).map(v => ({ ema: v })),
});
```

- `bars` แต่ละแท่งมี `timestamp, open, high, low, close, volume`
- `TA` มี `sma, ema, rsi, atr, macd, stoch, supertrend, vwap`
- `calc` ต้องคืนจำนวนเท่ากับ `bars` แท่งที่ยังไม่มีค่าใส่ `undefined`
- ช่องแยกใช้ `levels: [70, 30], min: 0, max: 100` ได้
- เขียนผิดตรงไหน หน้า **แหล่งราคา** จะบอกชื่อไฟล์กับบรรทัด

อยากได้ปุ่ม **จุดของผม** (จดว่าจะเข้า/ออกตรงไหน และเข้า/ออกใน Replay): สร้าง `custom/indicators/my-marks.js` ใส่บรรทัดเดียว `addEventListener('load', () => MARK.init());`

ตัวอย่าง: [example-donchian.js](../custom/indicators/example-donchian.js) (ทับกราฟ), [example-rsi-ma.js](../custom/indicators/example-rsi-ma.js) (ช่องแยก)

## ของเสริมหลายไฟล์ (plugins)

ของที่ใหญ่กว่าตัวชี้วัดตัวเดียว เช่น แถบเครื่องมือของคุณเอง ให้ทำเป็นโฟลเดอร์ `custom/plugins/ชื่อ/` โปรแกรมโหลดไฟล์ `.css` และ `.js` ตามลำดับชื่อ กับสคริปต์ใน `pine/` ให้  ปิดไว้ก่อนได้ด้วย `plugin.json` ที่มี `{"off": true}`

```js
const box = document.createElement('span');
ANY.strip(box);                                            // แถบใต้แถบบน
ANY.on('price', () => { box.textContent = state.symbol; }); // ราคาขยับ
ANY.on('leave', () => { box.textContent = '…'; });         // กำลังเปลี่ยนตัวหรือ TF ให้ทิ้งของเก่า
```

เหตุการณ์และจุดต่อทั้งหมดอยู่ต้นไฟล์ [plugins.js](../app/static/plugins.js)  ต่อผ่าน `ANY` แล้วไม่ต้องแก้ไฟล์ใน `app` อัปเดตแล้วของคุณยังทำงาน

## แหล่งราคา

สร้างไฟล์ `.py` ใน `custom/sources` เขียนแค่ 3 ฟังก์ชัน แล้วเปิดโปรแกรมใหม่

```python
from sources import Source


class MyApi(Source):
    name, label, desc = "myapi", "ราคาของฉัน", "มาจาก API ของฉัน"

    def symbols(self):
        return [{"name": "GOLD", "description": "ทองคำ", "group": "โลหะ", "digits": 2, "visible": True}]

    def bars(self, symbol, tf, count, before_ms=None):      # tf = M1 M5 M15 H1 H4 D1 ...  เวลาเป็นมิลลิวินาที UTC เรียงเก่าไปใหม่
        # before_ms มีค่าตอนผู้ใช้เลื่อนไปดูแท่งเก่า ต้องส่งต่อให้ API ไม่งั้นได้แท่งเดิมซ้ำ
        rows = self.get_json("https://api.example.com/candles", {"symbol": symbol, "tf": tf, "limit": count, **({"end": before_ms - 1} if before_ms else {})})
        return [{"timestamp": r["t"], "open": r["o"], "high": r["h"], "low": r["l"], "close": r["c"], "volume": r["v"]} for r in rows]

    def quote(self, symbol):
        p = self.bars(symbol, "M1", 1)[-1]["close"]
        return {"symbol": symbol, "bid": p, "ask": p, "price": p, "prev": None}
```

ราคาไม่ real-time ให้ใส่ `late = "ราคาช้า 15 นาที"` หน้าเว็บจะขึ้นแถบเตือน  เวลาแท่งไม่ใช่ UTC ให้ใส่ `offset` (ไทย = 7)

ของช่วยที่มีให้: `self.get_json` (โหลด JSON), `self.cached(key, วินาที, fn)` (กันถามถี่), `self.resample(bars, tf)` (รวมเป็น TF ใหญ่), `Pipe` (ราคาสดผ่าน websocket ต่อใหม่เองเมื่อหลุด)

### แหล่งที่ต้องล็อกอินหรือใช้ API key

ใส่ `fields` โปรแกรมจะสร้างช่องกรอกให้เอง แล้วเรียก `connect()` ค่าที่กรอกอยู่ใน `self.login`  ตัวอย่างเต็มพร้อม streaming: [_example_login.py](../custom/sources/_example_login.py)

ค่าที่กรอกเก็บในเครื่องผู้ใช้เท่านั้น บน Windows เข้ารหัสด้วยบัญชี Windows  บน Mac **ไม่ได้เข้ารหัส** แต่ให้อ่านได้เฉพาะบัญชีผู้ใช้นั้น ใช้ key แบบอ่านอย่างเดียวเสมอ

### จะต่อจากไหนได้บ้าง

| แหล่ง | ได้อะไร | วิธีต่อ |
|---|---|---|
| MT5 ของโบรกเกอร์ไหนก็ได้ | ทุกอย่างที่โบรกเกอร์นั้นมี | ไม่ต้องเขียนโค้ด ล็อกอินใน MT5 แล้วเลือกตัวนั้นในหน้าต่อ MT5 |
| Binance, Bitkub | ทอง คริปโต หุ้นสหรัฐ คริปโตเงินบาท | Binance มีในตัว, Bitkub มีในรุ่นเว็บ |
| ไฟล์ CSV | ข้อมูลอะไรก็ได้ | วางใน `custom/csv` |
| [ccxt](https://github.com/ccxt/ccxt) | ตลาดคริปโตจำนวนมาก | เพิ่ม `ccxt` ใน `custom/requirements.txt` แล้วเรียก `fetch_ohlcv` |
| Interactive Brokers | หุ้นและฟิวเจอร์สทั่วโลก | ใช้ TWS API ต่อกับโปรแกรม TWS ที่เปิดในเครื่อง |
| Settrade Open API | หุ้นไทย, TFEX ราคา real-time | มีในตัว ใส่กุญแจจากโบรกเกอร์ ไฟล์ต้นแบบของแหล่งที่ต้องล็อกอิน: `app/sources/settrade.py` |
| Yahoo Finance | หุ้นไทย ดัชนี SET ราคาช้า | มีในตัว (`app/sources/yahoo_thai.py`) |

ก่อนต่อที่ไหน อ่านเงื่อนไขการใช้ข้อมูลของเจ้านั้นก่อน โดยเฉพาะเรื่องการเผยแพร่ต่อ

## แก้ตัวโปรแกรมเอง

```bash
git clone https://github.com/meekinhua/Any-tradingView.git
cd Any-tradingView
python -m venv .venv
.venv/Scripts/python app/boot.py        # Mac/Linux: .venv/bin/python app/boot.py
```

โฟลเดอร์ที่มี `.git` จะไม่อัปเดตทับตัวเอง

| ที่ | คืออะไร |
|---|---|
| `app/server.py` | เซิร์ฟเวอร์ในเครื่อง (FastAPI) เปิดเฉพาะ 127.0.0.1 |
| `app/static/` | หน้ากราฟ ไม่มีขั้น build แก้แล้วรีเฟรชได้เลย |
| `app/sources/` | แหล่งราคาที่มากับโปรแกรม วางไฟล์เพิ่ม = มีให้ทุกคน |
| `app/boot.py` | อัปเดตและเปิดโปรแกรม |
| `web/` | ส่วนที่ทำให้รันใน browser ล้วน (`sources.js` = แหล่งราคารุ่นเว็บ) |

เทสและการสร้างรุ่นเว็บ:

```bash
python -m pytest tests
python tools/build_web.py               # ได้ที่ dist/web วางบนเว็บโฮสต์ไหนก็ได้
```

**ออกรุ่นใหม่ (เจ้าของ repo):** แก้เลขใน `app/VERSION` เขียนสิ่งที่เปลี่ยนใน `docs/WHATSNEW.txt` แล้ว push ขึ้น `main`  GitHub รันเทส สร้างไฟล์ติดตั้ง และปล่อยรุ่นให้เอง ผู้ใช้ได้รุ่นใหม่ตอนเปิดครั้งถัดไป

**ทำของตัวเองแจก:** fork แล้วแก้ `repo` กับ `exness_link` ใน `app/config.json` และชื่อ repo ในไฟล์ติดตั้งกับ README
