'use strict';
/* รุ่นเว็บ: ทำหน้าที่แทน server.py ทั้งหมดใน browser หน้ากราฟเรียก /api/... และ /ws เหมือนเดิมทุกอย่าง
   ค่าที่ตั้ง พอร์ตจำลอง และจุดที่จิ้ม เก็บใน browser เครื่องนี้ */
const RealSocket = window.WebSocket, realFetch = window.fetch.bind(window);
const WEB = (() => {
  const KEY = 'any-tradingview-web:', read = (k, d) => { try { return JSON.parse(localStorage.getItem(KEY + k)) ?? d; } catch { return d; } }, write = (k, v) => localStorage.setItem(KEY + k, JSON.stringify(v));
  class Deny extends Error {} // คำสั่งถูกปฏิเสธ ข้อความใช้แสดงได้เลย
  const all = SOURCES.map(C => new C()), forced = new URLSearchParams(location.search).get('source'), find = n => all.find(s => s.name === n);
  let src = find(forced) ?? find(read('source')) ?? all[0];

  /* ---------- พอร์ตจำลอง: กติกาเดียวกับ PaperBroker ใน app/trading.py ---------- */
  const fit = (v, step) => step ? +(Math.round(v / step) * step).toFixed(10) : v, START = 10000;
  const lots = (spec, v) => { const n = fit(v, spec.step); if (!(n >= spec.min && n <= spec.max) || Math.abs(n - v) > spec.step * 1e-6) throw new Deny(`lot ต้องอยู่ระหว่าง ${spec.min} ถึง ${spec.max} และเพิ่มทีละ ${spec.step}`); return n; };
  const levels = (side, bid, ask, sl, tp) => {
    if (side === 'buy') { if (sl && sl >= bid) throw new Deny('ไม้ซื้อ: SL ต้องต่ำกว่าราคา'); if (tp && tp <= bid) throw new Deny('ไม้ซื้อ: TP ต้องสูงกว่าราคา'); }
    else { if (sl && sl <= ask) throw new Deny('ไม้ขาย: SL ต้องสูงกว่าราคา'); if (tp && tp >= ask) throw new Deny('ไม้ขาย: TP ต้องต่ำกว่าราคา'); }
  };
  const pending = (side, price, bid, ask) => { const now = side === 'buy' ? ask : bid; if (price === now) throw new Deny('ราคารอเข้าเท่ากับราคาปัจจุบัน ใช้ Market แทน'); return price < now === (side === 'buy') ? 'limit' : 'stop'; };
  const book = () => ({ start: START, balance: START, next: 1, positions: [], orders: [], history: [], ...read('paper-' + src.name, {}) }), keep = d => write('paper-' + src.name, d);
  const tick = async s => { const q = await src.quote(s); return [Date.now(), q.bid, q.ask]; }, worth = (x, bid, ask) => src.profit(x.symbol, x.side, x.volume, x.open, x.side === 'buy' ? bid : ask);
  function shut(d, x, price, t, reason, volume = x.volume) {
    const profit = +src.profit(x.symbol, x.side, volume, x.open, price).toFixed(2), { id, symbol, side, open, openTime, sl, tp } = x; d.balance = +(d.balance + profit).toFixed(2);
    d.history.push({ id, symbol, side, open, openTime, sl, tp, volume, close: price, closeTime: t, profit, reason }); if (volume < x.volume) x.volume = +(x.volume - volume).toFixed(8); else d.positions.splice(d.positions.indexOf(x), 1);
  }
  const hit = (x, bid, ask) => { // เกิดอะไรกับไม้นี้ที่ราคานี้
    const buy = x.side === 'buy'; if ('price' in x) { const p = buy ? ask : bid; return (buy === (x.type === 'limit') ? p <= x.price : p >= x.price) ? 'fill' : ''; }
    const p = buy ? bid : ask; return x.sl && (buy ? p <= x.sl : p >= x.sl) ? 'sl' : x.tp && (buy ? p >= x.tp : p <= x.tp) ? 'tp' : '';
  };
  function run(d, symbol, path) { // path = [[เวลา, bid, ask, เวลาเปิดของแท่งที่มา]] ไล่ตามเวลา; แท่งที่เริ่มก่อนเปิดหรือแก้ไม้ (born) ไม่นับ เพราะ high/low อาจเกิดก่อน
    let changed = false;
    for (const [t, bid, ask, from = t] of path) for (let again = true; again;) { again = false;
      for (const x of [...d.positions, ...d.orders]) { if (x.symbol !== symbol || t <= x.seen || from < (x.born ?? x.openTime ?? x.time)) continue; const why = hit(x, bid, ask); if (!why) continue;
        changed = again = true; if (why === 'fill') { d.orders.splice(d.orders.indexOf(x), 1); const { id, side, volume, sl, tp } = x; d.positions.push({ id, symbol, side, volume, sl, tp, open: x.type === 'limit' ? x.price : side === 'buy' ? ask : bid, openTime: t, born: from, seen: t }); }
        else shut(d, x, why === 'sl' ? (x.side === 'buy' ? bid : ask) : x.tp, t, why); break; } }
    const end = path.at(-1)?.[0]; if (end) for (const x of [...d.positions, ...d.orders]) if (x.symbol === symbol) x.seen = Math.max(x.seen, end); return changed;
  }
  // ราคาตั้งแต่ since: ช่วงสั้นใช้ราคาล่าสุด ช่วงที่ปิดหน้าเว็บไปประมาณจากแท่ง 1 นาที
  async function path(symbol, since) {
    const now = await tick(symbol), gap = now[2] - now[1], out = [];
    if (now[0] - since > 5000) { // แท็บที่ซ่อนอยู่ browser ปลุกนาทีละครั้ง จึงต้องดูจากแท่งด้วย
      const tf = ['M1', 'M5', 'M15', 'H1'].find(k => (now[0] - since) / (FRAME[k] * 1000) < 4990) ?? 'D1', step = FRAME[tf] * 1000;
      for (const b of await src.bars(symbol, tf, Math.min(5000, Math.ceil((now[0] - since) / step) + 2))) if (b.timestamp + step > since) (b.close >= b.open ? [b.open, b.low, b.high, b.close] : [b.open, b.high, b.low, b.close]).forEach((p, i) => out.push([Math.min(Math.max(b.timestamp + i * step / 4, since + 1 + i), now[0] - 1), p, p + gap, b.timestamp]));
    }
    return [...out, now];
  }
  let job = null; const sync = () => job ??= doSync().finally(() => { job = null; });
  async function doSync() { // ดึงราคาให้ครบก่อน แล้วอ่าน-แก้-เขียนรวดเดียว เปิดหลายแท็บจึงไม่ปิดไม้ซ้ำ
    const s0 = src, seen = {}, now = book(); for (const x of [...now.positions, ...now.orders]) seen[x.symbol] = Math.min(seen[x.symbol] ?? Infinity, x.seen);
    const got = {}; await Promise.all(Object.entries(seen).map(async ([s, t]) => { try { got[s] = await path(s, t); } catch { /* symbol เดียวเสียไม่ให้ทั้งพอร์ตหยุด */ } })); if (s0 !== src || !Object.keys(got).length) return got;
    const d = book(); let changed = false; for (const s in got) changed = run(d, s, got[s]) || changed;
    if (d.positions.length && d.positions.every(x => got[x.symbol]) && d.balance + d.positions.reduce((a, x) => a + worth(x, ...got[x.symbol].at(-1).slice(1)), 0) <= 0) { for (const x of [...d.positions]) { const [t, b, a] = got[x.symbol].at(-1); shut(d, x, x.side === 'buy' ? b : a, t, 'stopout'); } changed = true; }
    if (changed || Object.keys(got).some(s => got[s].length > 1) || Date.now() - (sync.at ?? 0) > 10000) { sync.at = Date.now(); keep(d); } return got;
  }
  setInterval(() => sync().catch(() => {}), 700);
  const bare = ({ seen, born, ...x }) => x, pick = (d, id) => { const x = [...d.positions, ...d.orders].find(q => q.id === id); if (!x) throw new Deny('ไม้นี้ปิดหรือถูกยกเลิกไปแล้ว'); return x; }, near = async (x, ...v) => { const { tickSize } = await src.spec(x); return v.map(q => q ? fit(q, tickSize) : null); };
  const paper = {
    async snapshot() {
      const got = await sync() ?? {}, d = book(); let total = 0; const positions = []; for (const x of d.positions) { let price = null, profit = null; try { const [, b, a] = got[x.symbol]?.at(-1) ?? await tick(x.symbol); price = x.side === 'buy' ? b : a; profit = +worth(x, b, a).toFixed(2); total += profit; } catch { /* ยังไม่มีราคา */ } positions.push({ ...bare(x), price, profit }); }
      return { mode: 'paper', ready: true, reason: '', currency: src.money, balance: d.balance, equity: +(d.balance + total).toFixed(2), profit: +total.toFixed(2), start: d.start, positions, orders: d.orders.map(bare) };
    },
    async history() { await sync(); return book().history; },
    async order({ symbol, side, volume, ...o }) {
      const spec = await src.spec(symbol), [t, bid, ask] = await tick(symbol), v = lots(spec, volume), [price, sl, tp] = await near(symbol, o.price, o.sl, o.tp), d = book(); if (d.balance <= 0) throw new Deny('เงินในพอร์ตจำลองหมดแล้ว กดเริ่มพอร์ตใหม่');
      levels(side, price ?? bid, price ?? ask, sl, tp); const x = { id: d.next++, symbol, side, volume: v, sl, tp, seen: t, born: t };
      if (price) d.orders.push({ ...x, price, type: pending(side, price, bid, ask), time: t }); else d.positions.push({ ...x, open: side === 'buy' ? ask : bid, openTime: t }); keep(d); return { id: x.id, price: price ?? (side === 'buy' ? ask : bid) };
    },
    async modify({ id, ...o }) {
      await sync(); const symbol = pick(book(), id).symbol, [, bid, ask] = await tick(symbol), [price, sl, tp] = await near(symbol, o.price, o.sl, o.tp), d = book(), x = pick(d, id);
      if ('price' in x) { const p = price ?? x.price; levels(x.side, p, p, sl, tp); Object.assign(x, { price: p, type: pending(x.side, p, bid, ask) }); } else levels(x.side, bid, ask, sl, tp); Object.assign(x, { sl, tp, born: Date.now() }); keep(d); return {};
    },
    async close({ id, volume }) {
      await sync(); const symbol = pick(book(), id).symbol, spec = await src.spec(symbol), [t, bid, ask] = await tick(symbol), d = book(), x = pick(d, id);
      if ('price' in x) d.orders.splice(d.orders.indexOf(x), 1); else shut(d, x, x.side === 'buy' ? bid : ask, t, 'manual', volume ? Math.min(lots(spec, volume), x.volume) : x.volume); keep(d); return {};
    },
    async reset({ balance }) { if (!(balance >= 1 && balance <= 1e9)) throw new Deny('ยอดเงินไม่ถูกต้อง'); keep({ start: balance, balance, next: book().next, positions: [], orders: [], history: [] }); return {}; },
  };
  const sent = new Map(), once = (name, b) => { if (b.mode !== 'paper') throw new Deny('รุ่นเว็บมีเฉพาะพอร์ตจำลอง'); if (!sent.has(b.key)) sent.set(b.key, paper[name](b)); return sent.get(b.key); };

  /* ---------- ที่หน้ากราฟเรียก ---------- */
  let fresh = null; { const was = read('version', null); if (was !== APP.version) { try { write('version', APP.version); } catch { /* browser ปิดที่เก็บข้อมูล: ยังดูกราฟได้ */ } if (was) fresh = { from: was, to: APP.version, notes: APP.notes }; } }
  // เปิดครั้งแรกในประเทศที่ฟิวเจอร์สใช้ไม่ได้: ใช้ตลาด Spot แทนและบอกผู้ใช้ (เน็ตหลุดเฉยๆ ไม่สลับ ไม่งั้นพอร์ตและหน้าจอที่ตั้งไว้หายไปจากสายตา)
  let trouble = '';
  async function names() {
    try { return await src.symbols(); } catch (e) {
      const used = read('source', null) || read('paper-futures', null) || /"from":"futures"/.test(localStorage.getItem('any-tradingview') ?? '');
      if (src !== all[0] || forced || used || ![403, 451].includes(e.cause)) throw e;
      src = all[1]; trouble = 'Binance Futures ใช้ในประเทศนี้ไม่ได้ จึงแสดงตลาด Spot แทน มีคริปโตและ PAXG ที่อิงราคาทอง'; return src.symbols();
    }
  }
  const GET = {
    status: async () => { await names().catch(() => {}); return { provider: src.name, connected: true, label: src.label, late: src.late }; },
    symbols: names,
    bars: q => { if (!FRAME[q.tf]) throw new Deny('timeframe ไม่ถูกต้อง'); return src.bars(q.symbol, q.tf, Math.min(5000, Math.max(1, +q.count || 1500)), +q.before || undefined); },
    spec: q => src.spec(q.symbol), trade: () => paper.snapshot(), 'trade/history': () => paper.history(), marks: async () => read('marks', []), pine: async () => read('pine', []),
    setup: async () => ({ app: 'any-tradingview', web: true, version: APP.version, repo: APP.repo, link: APP.exness_link, source: src.name, using: src.name, autoUpdate: true, saved: true, mt5Path: null, mt5: { supported: false, installed: [], running: false }, errors: [], updated: [fresh, fresh = null][0],
      sources: all.map(s => ({ name: s.name, label: s.label, desc: s.desc, file: !!s.file, custom: false })) }),
  };
  const POST = {
    'trade/order': b => once('order', b), 'trade/modify': b => once('modify', b), 'trade/close': b => once('close', b), 'trade/reset': b => once('reset', b), options: async () => ({}),
    marks: async m => { const list = read('marks', []), i = list.findIndex(x => x.id === m.id), row = { ...m, made: list[i]?.made ?? Date.now() }; if (i < 0) list.push(row); else list[i] = row; write('marks', list); return row; },
    pine: async ({ name, code }) => { if (!name?.trim() || !code?.trim()) throw new Deny('ยังไม่มีโค้ด'); write('pine', [...read('pine', []).filter(x => x.name !== name), { name, code, from: '' }]); return {}; },
    'pine/delete': async ({ name }) => { write('pine', read('pine', []).filter(x => x.name !== name)); return {}; },
    'marks/delete': async ({ id }) => { write('marks', read('marks', []).filter(x => x.id !== id)); return {}; },
    source: async ({ name }) => { const next = find(name); if (!next) throw new Deny('ไม่มีแหล่งราคานี้'); await next.symbols(); write('source', name); if (forced) history.replaceState(null, '', location.pathname); src = next; return { provider: name, connected: true }; },
  };
  async function answer(url, opt) {
    const u = new URL(url, location.href), name = u.pathname.replace(/^.*?\/api\//, ''), post = opt?.method === 'POST';
    try { const fn = (post ? POST : GET)[name]; if (!fn) throw new Deny('ไม่มีคำสั่งนี้'); return new Response(JSON.stringify(await fn(post ? JSON.parse(opt.body) : Object.fromEntries(u.searchParams)) ?? {}), { headers: { 'content-type': 'application/json' } }); }
    catch (e) { if (!(e instanceof Deny || e instanceof SourceError)) console.error(e); return new Response(JSON.stringify({ detail: e.name === 'QuotaExceededError' ? 'พื้นที่เก็บของ browser เต็ม' : e.message }), { status: e instanceof Deny ? 400 : 503, headers: { 'content-type': 'application/json' } }); }
  }
  window.PINE_FILES = read('pine', []); // รุ่นลงเครื่องได้จาก custom/list.js
  window.fetch = (url, opt) => typeof url === 'string' && url.startsWith('/api/') ? answer(url, opt) : realFetch(url, opt);

  // แทน /ws: ส่งแท่งล่าสุดและราคาของ watchlist เมื่อมีอะไรเปลี่ยน
  class LocalSocket {
    constructor() { this.readyState = 0; this.busy = new Set(); this.got = new Map(); setTimeout(() => { this.readyState = 1; this.onopen?.(); this.loop(); }); }
    send(text) { this.sub = JSON.parse(text); }
    close() { if (this.readyState === 3) return; this.readyState = 3; setTimeout(() => this.onclose?.()); }
    async loop() {
      while (this.readyState === 1) {
        const s = this.sub; if (s?.symbol) { let bars = [], error = null; const list = s.watch.slice(0, 60);
          for (const x of list) if (!this.busy.has(x)) { this.busy.add(x); src.quote(x).then(q => this.got.set(x, q), () => this.got.delete(x)).finally(() => this.busy.delete(x)); } // ราคาในรายการช้าตัวเดียว ไม่ให้แท่งบนกราฟรอ
          try { bars = await src.latest(s.symbol, s.tf); } catch (e) { error = e.message; }
          const data = JSON.stringify({ symbol: s.symbol, tf: s.tf, bars, quotes: list.map(x => this.got.get(x)).filter(Boolean), offset: 0, late: src.late, trouble, error }); if (data !== this.last && this.readyState === 1) { this.last = data; this.onmessage?.({ data }); } }
        await new Promise(r => setTimeout(r, 300));
      }
    }
  }
  window.WebSocket = LocalSocket;
  return { addFiles: files => find('csv').add(files), clearFiles: () => find('csv').clear(), get source() { return src; } };
})();
if ('serviceWorker' in navigator && location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname) && !new URLSearchParams(location.search).has('nosw')) {
  // รุ่นใหม่โหลดเบื้องหลังเสร็จแล้วขึ้นแถบให้ผู้ใช้กดเอง กดแล้วได้รุ่นใหม่ในครั้งเดียว
  const sw = navigator.serviceWorker; let had = !!sw?.controller;
  sw?.addEventListener('controllerchange', async () => {
    if (!had) return void (had = true); // เปิดครั้งแรก
    const v = await realFetch('about.js').then(r => r.text()).then(t => t.match(/"version": "([^"]+)"/)?.[1]).catch(() => null);
    SETUP.offer(v && v !== APP.version ? v : 'new', () => location.reload());
  });
  sw?.register('sw.js').then(reg => {
    const look = () => { if (!document.hidden) reg.update().catch(() => {}); };
    document.addEventListener('visibilitychange', look); setInterval(look, 30 * 6e4);
  }).catch(() => {});
}
