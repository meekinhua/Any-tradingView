'use strict';
/* แหล่งราคาของรุ่นเว็บ: ดึงตรงจากต้นทางสาธารณะเข้า browser ไม่ผ่านเซิร์ฟเวอร์ของเรา
   เพิ่มแหล่งใหม่: สร้าง class ที่ extends Source เขียน symbols(), bars(), quote() แล้วเติมใน SOURCES ท้ายไฟล์
   (ต้นทางต้องยอมให้หน้าเว็บเรียกตรง คือส่ง header access-control-allow-origin) */
const FRAME = { M1: 60, M2: 120, M3: 180, M5: 300, M10: 600, M15: 900, M30: 1800, H1: 3600, H2: 7200, H4: 14400, H6: 21600, H8: 28800, H12: 43200, D1: 86400, W1: 604800, MN1: 2592000 };
class SourceError extends Error {}

class Source {
  name = ''; label = ''; desc = ''; money = 'USDT'; late = ''; #cache = new Map();
  async symbols() { throw new SourceError('ยังไม่ได้เขียน symbols()'); }
  async bars(symbol, tf, count, before) { throw new SourceError('ยังไม่ได้เขียน bars()'); }
  async quote(symbol) { throw new SourceError('ยังไม่ได้เขียน quote()'); }
  latest(symbol, tf) { return this.cached(`live|${symbol}|${tf}`, 2000, () => this.bars(symbol, tf, 2)); }
  size() { return 1; } // 1 lot = กี่หน่วย
  profit(symbol, side, volume, start, end) { return (end - start) * (side === 'buy' ? 1 : -1) * volume * this.size(symbol); }
  async spec(symbol) { const t = 10 ** -(await this.digits(symbol)), p = await this.quote(symbol).then(q => q.price, () => 1000); return { min: .001, max: 100000, step: .001, start: Math.min(1000, Math.max(.001, +(10 ** Math.floor(Math.log10((this.money === 'THB' ? 30000 : 1000) / p))).toFixed(3))), tickSize: t, tickValue: t * this.size(symbol), currency: this.money }; }
  async digits(symbol) { const s = (await this.symbols()).find(x => x.name === symbol); if (!s) throw new SourceError(`ไม่พบ symbol ${symbol}`); return s.digits; }
  // จำผลไว้ ms มิลลิวินาที; คำขอที่ค้างอยู่ใช้ร่วมกัน
  cached(key, ms, fn) {
    const old = this.#cache.get(key); if (old && Date.now() - old.at < ms) return old.job;
    const job = Promise.resolve().then(fn); this.#cache.set(key, { at: Date.now(), job }); job.catch(() => { if (this.#cache.get(key)?.job === job) this.#cache.delete(key); });
    if (this.#cache.size > 500) this.#cache.delete(this.#cache.keys().next().value); return job;
  }
  async json(url, params) {
    let r; try { r = await fetch(url + (params ? '?' + new URLSearchParams(params) : ''), { signal: AbortSignal.timeout(12000), credentials: 'omit', referrerPolicy: 'no-referrer' }); }
    catch { throw new SourceError(`ต่อ ${this.label} ไม่ได้ ตรวจอินเทอร์เน็ต หรือเลือกแหล่งราคาอื่น`); }
    if (!r.ok) throw new SourceError(r.status === 429 || r.status === 418 ? `${this.label}: ขอข้อมูลถี่เกินไป รอสักครู่` : r.status === 451 || r.status === 403 ? `${this.label} ไม่ให้บริการในประเทศนี้ เลือกแหล่งราคาอื่น` : `${this.label} ตอบกลับผิดปกติ (HTTP ${r.status})`, { cause: r.status });
    try { return await r.json(); } catch { throw new SourceError(`${this.label} ตอบช้าหรือข้อมูลขาดหาย รอสักครู่`); }
  }
  // รวมแท่งเล็กเป็น tf ที่ต้นทางไม่มีให้ (สัปดาห์เริ่มวันจันทร์ เดือนเริ่มวันที่ 1)
  static start(t, tf) {
    if (tf === 'MN1') { const d = new Date(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1); }
    const step = FRAME[tf] * 1000, shift = tf === 'W1' ? 4 * 864e5 : 0; return Math.floor((t - shift) / step) * step + shift;
  }
  static join(bars, tf) {
    const out = [];
    for (const b of bars) { const t = Source.start(b.timestamp, tf), o = out.at(-1);
      if (o?.timestamp === t) { o.high = Math.max(o.high, b.high); o.low = Math.min(o.low, b.low); o.close = b.close; o.volume += b.volume; } else out.push({ ...b, timestamp: t }); }
    return out;
  }
  // ขอ tf ที่ไม่มีจาก tf ที่เล็กกว่า
  async build(symbol, tf, from, count, before) {
    const k = Math.ceil(FRAME[tf] / FRAME[from]), out = Source.join(await this.bars(symbol, from, Math.min(5000, (count + 1) * k), before), tf);
    return out.length > count ? out.slice(-count) : count > 2 ? out.slice(1) : out; // แท่งแรกอาจไม่ครบ
  }
}

/* ท่อราคาสด: บอกว่าอยากได้ stream ไหน ต่อใหม่ให้เองเมื่อหลุด */
class Pipe {
  constructor(url, take, fresh) { this.url = url; this.take = take; this.fresh = fresh; // fresh = ล้างราคาเก่าเมื่อหลุดแล้วต่อใหม่
    this.set = new Set(); this.seen = 0; this.id = 0; }
  want(...names) { const add = names.filter(n => !this.set.has(n)); if (!add.length) return; add.forEach(n => this.set.add(n)); if (!this.ws) this.open(); else if (this.ws.readyState === 1) this.tell('SUBSCRIBE', add); }
  drop(name) { if (this.set.delete(name) && this.ws?.readyState === 1) this.tell('UNSUBSCRIBE', [name]); }
  tell(method, params) { this.ws.send(JSON.stringify({ method, params, id: ++this.id })); }
  open() {
    const ws = this.ws = new RealSocket(this.url);
    ws.onopen = () => this.tell('SUBSCRIBE', [...this.set]);
    ws.onmessage = e => { const m = JSON.parse(e.data); if (m.data) { this.seen = Date.now(); this.take(m.data); } };
    ws.onclose = () => { this.ws = null; this.fresh?.(); if (!this.shut) setTimeout(() => !this.shut && !this.ws && this.set.size && this.open(), 3000); };
  }
  get alive() { return Date.now() - this.seen < 15000; }
  close() { this.shut = true; this.ws?.close(); }
}

class Binance extends Source {
  rest = 'https://data-api.binance.vision/api/v3/'; page = 1000; books = 'wss://data-stream.binance.vision/stream'; klines = this.books;
  name = 'binance'; label = 'คริปโต ย้อนหลังยาว (Binance)'; desc = 'BTC, ETH และอื่นๆ ย้อนหลังหลายปี';
  static TF = { M1: '1m', M3: '3m', M5: '5m', M15: '15m', M30: '30m', H1: '1h', H2: '2h', H4: '4h', H6: '6h', H8: '8h', H12: '12h', D1: '1d', W1: '1w', MN1: '1M' };
  static COINS = { BTC: 'Bitcoin', ETH: 'Ethereum', PAXG: 'เหรียญที่อิงราคาทองคำ 1 ออนซ์', BNB: 'BNB', SOL: 'Solana', XRP: 'XRP', DOGE: 'Dogecoin', ADA: 'Cardano', TRX: 'TRON', AVAX: 'Avalanche', LINK: 'Chainlink', DOT: 'Polkadot', LTC: 'Litecoin', BCH: 'Bitcoin Cash', SUI: 'Sui', NEAR: 'NEAR', UNI: 'Uniswap', ATOM: 'Cosmos', XLM: 'Stellar', SHIB: 'Shiba Inu' };
  #q = new Map(); #k = new Map(); #kl = '';
  constructor() {
    super();
    queueMicrotask(() => { // รอให้ class ลูกตั้ง url ก่อน
      this.book = new Pipe(this.books, d => this.#q.set(d.s, { bid: +d.b, ask: +d.a }), () => this.#q.clear());
      this.line = new Pipe(this.klines, d => { if (d.k) this.#k.set(`${d.k.s}|${d.k.i}`, { timestamp: d.k.t, open: +d.k.o, high: +d.k.h, low: +d.k.l, close: +d.k.c, volume: +d.k.v }); }, () => this.#k.clear());
    });
  }
  close() { this.book?.close(); this.line?.close(); }
  static places(step) { return (String(step).replace(/0+$/, '').split('.')[1] ?? '').length; }
  symbols() { return this.cached('symbols', 36e5, async () => {
    const names = Object.keys(Binance.COINS).map(c => c + 'USDT'), rows = new Map((await this.json(this.rest + 'exchangeInfo', { symbols: JSON.stringify(names) })).symbols.map(s => [s.symbol, s]));
    return names.filter(n => rows.has(n)).map((n, i) => ({ name: n, description: Binance.COINS[n.slice(0, -4)], group: 'Crypto', digits: Binance.places(rows.get(n).filters.find(f => f.filterType === 'PRICE_FILTER').tickSize), visible: i < 10 }));
  }); }
  async bars(symbol, tf, count, before) {
    if (!Binance.TF[tf]) return this.build(symbol, tf, tf === 'M2' ? 'M1' : 'M5', count, before);
    let out = [], end = before;
    while (count > 0) {
      const rows = await this.json(this.rest + 'klines', { symbol, interval: Binance.TF[tf], limit: Math.min(this.page, count), ...(end ? { endTime: end - 1 } : {}) });
      out = rows.map(r => ({ timestamp: r[0], open: +r[1], high: +r[2], low: +r[3], close: +r[4], volume: +r[5] })).concat(out); count -= rows.length;
      if (rows.length < this.page) break; end = rows[0][0];
    }
    return out;
  }
  async latest(symbol, tf) {
    const i = Binance.TF[tf]; if (!i) return super.latest(symbol, tf);
    const stream = `${symbol.toLowerCase()}@kline_${i}`; if (stream !== this.#kl) { const old = this.#kl; this.#kl = stream; this.#k.clear(); this.line.want(stream); if (old) this.line.drop(old); }
    const live = this.line.alive ? this.#k.get(`${symbol}|${i}`) : null;
    const base = await this.cached(`live|${symbol}|${i}|${live?.timestamp ?? ''}`, live ? 20000 : 2000, () => this.bars(symbol, tf, 2)), z = base.at(-1);
    return !live || !z || live.timestamp < z.timestamp ? base : [...base.filter(b => b.timestamp < live.timestamp), live].slice(-2);
  }
  async quote(symbol) {
    this.book.want(`${symbol.toLowerCase()}@bookTicker`);
    const q = (this.book.alive && this.#q.get(symbol)) || await this.cached('q|' + symbol, 3000, () => this.json(this.rest + 'ticker/bookTicker', { symbol }).then(r => ({ bid: +r.bidPrice, ask: +r.askPrice })));
    const days = await this.cached('d|' + symbol, 6e4, () => this.bars(symbol, 'D1', 2));
    return { symbol, ...q, price: q.bid, prev: days.length === 2 ? days[0].close : null };
  }
}

class Futures extends Binance {
  rest = 'https://fapi.binance.com/fapi/v1/'; page = 1500; books = 'wss://fstream.binance.com/public/stream'; klines = 'wss://fstream.binance.com/market/stream';
  name = 'futures'; label = 'ทอง หุ้นสหรัฐ คริปโต (Binance Futures)'; desc = 'ราคาจริง ไม่ต้องสมัคร ทองต่างจากราคา Spot เล็กน้อย';
  static TOP = { XAUUSDT: 'ทองคำ', XAGUSDT: 'เงิน (Silver)', CLUSDT: 'น้ำมัน WTI', EURUSDUSDC: 'ยูโร/ดอลลาร์', USDJPYUSDC: 'ดอลลาร์/เยน', BTCUSDT: 'Bitcoin', ETHUSDT: 'Ethereum', QQQUSDT: 'กองทุน Nasdaq 100', SPYUSDT: 'กองทุน S&P 500', TSLAUSDT: 'Tesla', NVDAUSDT: 'Nvidia', AAPLUSDT: 'Apple' };
  static MORE = { BZUSDT: 'น้ำมัน Brent', NATGASUSDT: 'ก๊าซธรรมชาติ', COPPERUSDT: 'ทองแดง', XPTUSDT: 'แพลทินัม', XPDUSDT: 'แพลเลเดียม', GBPUSDUSDC: 'ปอนด์/ดอลลาร์' };
  static KIND = { COIN: 'คริปโต', COMMODITY: 'สินค้าโภคภัณฑ์', FX: 'ค่าเงิน', INDEX: 'ดัชนีคริปโต', EQUITY: 'หุ้น/กองทุนสหรัฐ', HK_EQUITY: 'หุ้นฮ่องกง', KR_EQUITY: 'หุ้นเกาหลี', TW_EQUITY: 'หุ้นไต้หวัน', CN_EQUITY: 'หุ้นจีน' };
  symbols() { return this.cached('symbols', 36e5, async () => {
    const top = Object.keys(Futures.TOP), at = n => { const i = top.indexOf(n); return i < 0 ? 999 : i; };
    return (await this.json(this.rest + 'exchangeInfo')).symbols.filter(s => s.status === 'TRADING' && /PERPETUAL$/.test(s.contractType)).map(s => ({ name: s.symbol, description: Futures.TOP[s.symbol] ?? Futures.MORE[s.symbol] ?? `${Futures.KIND[s.underlyingType] ?? 'อื่นๆ'} ${s.baseAsset}`, group: Futures.KIND[s.underlyingType] ?? 'อื่นๆ',
      digits: Binance.places(s.filters.find(f => f.filterType === 'PRICE_FILTER').tickSize), visible: s.symbol in Futures.TOP })).sort((a, b) => at(a.name) - at(b.name));
  }); }
}

class Bitkub extends Source {
  name = 'bitkub'; label = 'คริปโตเป็นเงินบาท (Bitkub)'; desc = 'BTC, ETH, KUB ราคาบาท'; money = 'THB';
  static COINS = { BTC: ['Bitcoin', 2], ETH: ['Ethereum', 2], KUB: ['Bitkub Coin', 2], XRP: ['XRP', 2], SOL: ['Solana', 2], BNB: ['BNB', 2], DOGE: ['Dogecoin', 4], ADA: ['Cardano', 3], USDT: ['ดอลลาร์ (Tether)', 2] };
  static TF = { M1: '1', M5: '5', M15: '15', H1: '60', H4: '240', D1: '1D' };
  static FROM = { M2: 'M1', M3: 'M1', M10: 'M5', M30: 'M15', H2: 'H1', H6: 'H1', H8: 'H4', H12: 'H4', W1: 'D1', MN1: 'D1' };
  async symbols() { return Object.entries(Bitkub.COINS).map(([c, [d, n]]) => ({ name: `${c}_THB`, description: d, group: 'Crypto', digits: n, visible: true })); }
  async bars(symbol, tf, count, before) {
    if (!Bitkub.TF[tf]) return this.build(symbol, tf, Bitkub.FROM[tf], count, before);
    const to = Math.floor((before ? before - 1 : Date.now()) / 1000), step = FRAME[tf], out = new Map();
    const d = await this.json('https://api.bitkub.com/tradingview/history', { symbol, resolution: Bitkub.TF[tf], from: to - Math.ceil(count * 1.05 + 3) * step, to });
    if (d.s === 'no_data') return []; if (d.s !== 'ok') throw new SourceError(`Bitkub ไม่มีข้อมูล ${symbol}`);
    d.t.forEach((t, i) => { const at = Source.start(t * 1000, tf); if (!before || at < before) out.set(at, { timestamp: at, open: d.o[i], high: d.h[i], low: d.l[i], close: d.c[i], volume: d.v[i] }); }); // ตัวแรกของต้นทางบางทีเวลาไม่ตรงหัวแท่ง
    return [...out.values()].slice(-count);
  }
  latest(symbol, tf) { return this.cached(`live|${symbol}|${tf}`, 3000, () => this.bars(symbol, tf, 2)); }
  async quote(symbol) {
    const [m, d] = await Promise.all([this.cached('q|' + symbol, 5000, () => this.bars(symbol, 'M1', 10)), this.cached('d|' + symbol, 6e4, () => this.bars(symbol, 'D1', 2))]), p = (m.at(-1) ?? d.at(-1))?.close;
    if (!p) throw new SourceError(`ไม่มีราคา ${symbol}`); return { symbol, bid: p, ask: p, price: p, prev: d.length === 2 ? d[0].close : null };
  }
}

/* ไฟล์ CSV ของผู้ใช้: อ่านใน browser เก็บใน browser ไม่ถูกส่งไปไหน */
class CsvFiles extends Source {
  name = 'csv'; label = 'ไฟล์ CSV ในเครื่อง'; desc = 'เลือกไฟล์ราคาของตัวเอง ไฟล์ไม่ถูกอัปโหลดไปไหน'; file = true; money = ''; late = 'ราคาจากไฟล์';
  static db(mode, fn) { return new Promise((ok, no) => { const r = indexedDB.open('any-tradingview', 1); r.onupgradeneeded = () => r.result.createObjectStore('csv'); r.onerror = () => no(new SourceError('browser นี้เก็บไฟล์ไม่ได้')); r.onsuccess = () => { const t = r.result.transaction('csv', mode), q = fn(t.objectStore('csv')); t.oncomplete = () => { r.result.close(); ok(q.result); }; t.onerror = () => no(new SourceError('เก็บไฟล์ไม่ได้ พื้นที่ browser อาจเต็ม')); }; }); }
  static parse(text, name) {
    const lines = text.replace(/^\ufeff/, '').split(/\r?\n/).filter(l => l.trim()), cut = /\t/.test(lines[0]) ? '\t' : /;/.test(lines[0]) ? ';' : ',', head = lines[0].split(cut).map(h => h.replace(/[<>"]/g, '').trim().toLowerCase());
    const col = (...n) => head.findIndex(h => n.includes(h)), T = col('time', 'date', 'datetime', 'timestamp', 'open time'), T2 = head[T] === 'date' ? col('time') : -1, [O, H, L, C] = [col('open', 'o'), col('high', 'h'), col('low', 'l'), col('close', 'c')], V = col('volume', 'vol', 'tickvol', 'tick_volume');
    if ([T, O, H, L, C].some(i => i < 0)) throw new SourceError(`${name}: บรรทัดแรกต้องมีหัวตาราง time,open,high,low,close`);
    const when = s => { const d = s.match(/^((?:19|20)\d\d)(0[1-9]|1[0-2])([0-3]\d)(?:[ T](\d\d?):(\d\d)(?::(\d\d))?)?$/); if (d) return Date.UTC(d[1], d[2] - 1, d[3], d[4] ?? 0, d[5] ?? 0, d[6] ?? 0); if (/^\d+(\.\d+)?$/.test(s)) return +s < 1e11 ? +s * 1000 : +s; const m = s.match(/^(\d{4})[-./](\d\d?)[-./](\d\d?)(?:[ T](\d\d?):(\d\d)(?::(\d\d))?)?/); return m ? Date.UTC(m[1], m[2] - 1, m[3], m[4] ?? 0, m[5] ?? 0, m[6] ?? 0) : NaN; };
    const rows = new Map(); let bad = 0;
    for (const l of lines.slice(1)) { const c = l.split(cut).map(x => x.replace(/"/g, '').trim()), t = when(T2 >= 0 ? `${c[T]} ${c[T2]}` : c[T]), b = { timestamp: t, open: +c[O], high: +c[H], low: +c[L], close: +c[C], volume: V < 0 ? 0 : +c[V] || 0 }; if (Object.values(b).every(Number.isFinite)) rows.set(t, b); else bad++; }
    const bars = [...rows.values()].sort((a, b) => a.timestamp - b.timestamp); if (bars.length < 3) throw new SourceError(`${name}: อ่านได้แค่ ${bars.length} แท่ง (อ่านไม่ออก ${bad} บรรทัด) เวลาควรเป็นแบบ 2026-01-31 14:05`);
    const gaps = bars.slice(1).map((b, i) => (b.timestamp - bars[i].timestamp) / 1000).sort((a, b) => a - b), mid = gaps[gaps.length >> 1], tf = Object.keys(FRAME).reduce((a, k) => Math.abs(FRAME[k] - mid) < Math.abs(FRAME[a] - mid) ? k : a);
    return { tf, bars };
  }
  async add(files) {
    const done = []; for (const f of files) { const d = CsvFiles.parse(await f.text(), f.name), name = f.name.replace(/\.[^.]*$/, '').replace(/[_ -]?(M\d+|H\d+|D1|W1|MN1|\d+[mh])$/i, '').replace(/[^\p{L}\p{N}._-]/gu, '_').slice(0, 40) || 'CSV'; await CsvFiles.db('readwrite', s => s.put({ ...d, name }, `${name}|${d.tf}`)); done.push({ name, tf: d.tf }); }
    this.kept = null; return done;
  }
  clear() { this.kept = null; return CsvFiles.db('readwrite', s => s.clear()); }
  all() { return this.kept ??= CsvFiles.db('readonly', s => s.getAll()); }
  async symbols() {
    const by = Map.groupBy(await this.all(), f => f.name); if (!by.size) throw new SourceError('ยังไม่ได้เลือกไฟล์');
    return [...by].map(([name, f]) => ({ name, description: 'CSV ' + f.map(x => x.tf).join(', '), group: 'CSV', visible: true, digits: Math.max(...f[0].bars.slice(-200).map(b => Math.min(8, (String(b.close).split('.')[1] ?? '').length))) }));
  }
  async bars(symbol, tf, count, before) {
    const f = (await this.all()).filter(x => x.name === symbol && FRAME[x.tf] <= FRAME[tf]).sort((a, b) => FRAME[b.tf] - FRAME[a.tf])[0]; if (!f) return [];
    const rows = f.tf === tf ? f.bars : await this.cached(`${symbol}|${f.tf}|${tf}`, 1e9, () => Source.join(f.bars, tf)); return rows.filter(b => !before || b.timestamp < before).slice(-count);
  }
  async quote(symbol) { const f = (await this.all()).filter(x => x.name === symbol).sort((a, b) => FRAME[a.tf] - FRAME[b.tf])[0], p = f?.bars.at(-1).close; if (!p) throw new SourceError(`ไม่พบ ${symbol}`); return { symbol, bid: p, ask: p, price: p, prev: null }; }
}

/* ราคาปลอม เป็นฟังก์ชันของเวลา ถามกี่ครั้งก็ได้ค่าเดิม */
class Demo extends Source {
  name = 'demo'; label = 'ราคาจำลอง'; desc = 'ราคาปลอม ไว้ลองกดเล่น'; money = 'USD';
  static SPEC = { XAUUSD: [2650, 2, .05, 'Gold vs US Dollar', 'Metals', 100], XAGUSD: [31, 3, .07, 'Silver vs US Dollar', 'Metals', 5000], EURUSD: [1.08, 5, .02, 'Euro vs US Dollar', 'Forex', 1e5], GBPUSD: [1.27, 5, .025, 'British Pound vs US Dollar', 'Forex', 1e5], US500: [5900, 1, .04, 'S&P 500 Index', 'Indices', 1], BTCUSD: [95000, 1, .12, 'Bitcoin vs US Dollar', 'Crypto', 1] };
  #waves = {};
  static rnd(text) { let h = 2166136261; for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return () => { h = Math.imul(h ^ h >>> 15, h | 1); h ^= h + Math.imul(h ^ h >>> 7, h | 61); return ((h ^ h >>> 14) >>> 0) / 4294967296; }; }
  price(s, t) { const [base, d, vol] = Demo.SPEC[s] ?? (() => { throw new SourceError(`ไม่พบ symbol ${s}`); })(), w = this.#waves[s] ??= (() => { const r = Demo.rnd(s); return Array.from({ length: 28 }, (_, i) => [180 * 1.55 ** i * (.8 + .4 * r()), 6.28 * r(), 1.55 ** (i * .5)]); })(); let x = 0, top = 0; for (const [p, ph, a] of w) { x += a * Math.sin(6.28318 * t / p + ph); top += a; } return +(base * Math.exp(x / top * vol * 4)).toFixed(d); }
  size(s) { return Demo.SPEC[s]?.[5] ?? 1; }
  async symbols() { return Object.entries(Demo.SPEC).map(([name, v]) => ({ name, description: v[3], group: v[4], digits: v[1], visible: true })); }
  bar(s, at, step, now) { const end = Math.min(at + step, now), p = Array.from({ length: 13 }, (_, i) => this.price(s, at + (end - at) * i / 12)); return { timestamp: at * 1000, open: p[0], high: Math.max(...p), low: Math.min(...p), close: p[12], volume: Math.floor((.4 + 1.2 * Demo.rnd(s + at)()) * Math.max(end - at, 1)) + 1 }; }
  async bars(s, tf, count, before) { const step = FRAME[tf], now = Date.now() / 1000; let last = Math.floor(now / step) * step; if (before) last = Math.min(last, Math.floor((before / 1000 - 1) / step) * step); return Array.from({ length: count }, (_, i) => last - step * (count - 1 - i)).filter(t => t > 946684800).map(t => this.bar(s, t, step, now)); }
  latest(s, tf) { return this.bars(s, tf, 2); }
  async quote(symbol) { const now = Date.now() / 1000, p = this.price(symbol, now), d = Demo.SPEC[symbol][1]; return { symbol, bid: p, ask: +(p + 2 * 10 ** -d).toFixed(d), price: p, prev: this.price(symbol, Math.floor(now / 86400) * 86400) }; }
  async spec(s) { return { ...await super.spec(s), min: .01, max: 200, step: .01, start: .01 }; }
}
const SOURCES = [Futures, Binance, Bitkub, CsvFiles, Demo];
