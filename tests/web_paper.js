// รันพอร์ตจำลองของรุ่นเว็บตามบทที่ได้จาก test_web.py (stdin) แล้วพิมพ์ผลทุกขั้น
const fs = require('fs'), vm = require('vm'), path = require('path'), W = path.join(__dirname, '../web');
const { steps } = JSON.parse(fs.readFileSync(0, 'utf8')); let now = 0, q = [100, 100.2]; const store = {};
class Clock extends Date { constructor(...a) { a.length ? super(...a) : super(now); } static now() { return now; } }
const box = vm.createContext({ console, Date: Clock, URL, URLSearchParams, Response, setTimeout, queueMicrotask, AbortSignal, setInterval() {}, addEventListener() {}, navigator: {}, history: {}, WebSocket: class {}, fetch: async () => { throw new Error('ห้ามออกเน็ต'); },
  location: { search: '', protocol: 'http:', hostname: 'x', href: 'http://x/', pathname: '/' }, localStorage: { getItem: k => store[k] ?? null, setItem(k, v) { store[k] = v; } }, APP: { version: '1', notes: '' } });
box.window = box; box.quote = () => q; let bars = null; box.now_bars = () => bars;
vm.runInContext(fs.readFileSync(W + '/sources.js', 'utf8') + `;
class Fake extends Source { name='fake'; label='F'; money='USD'; async symbols(){return [{name:'A',digits:1}]} size(){return 10} async quote(symbol){const [bid,ask]=quote();return {symbol,bid,ask,price:bid,prev:null}} async bars(s,tf){return (now_bars()?.[tf]??[])} async spec(){return {min:.01,max:50,step:.01,tickSize:.1}} }
SOURCES.length=0; SOURCES.push(Fake);`, box);
vm.runInContext(fs.readFileSync(W + '/backend.js', 'utf8'), box);
(async () => {
  const out = []; let key = 0; const api = async (p, b) => (await box.fetch('/api/' + p, b && { method: 'POST', body: JSON.stringify({ mode: 'paper', key: 'k' + key++, ...b }) })).json();
  for (const s of steps) { now = s.t; q = [s.bid, s.ask]; bars = s.bars; await api('trade'); let err = null; if (s.op) err = (await api('trade/' + s.op, s.body)).detail ?? null; const t = await api('trade'); out.push([err, t.balance, t.equity, t.positions.map(x => [x.id, x.side, x.volume, x.open, x.sl, x.tp]), t.orders.map(x => [x.id, x.type, x.price])]); }
  console.log(JSON.stringify({ out, history: (await api('trade/history')).map(x => [x.id, x.close, x.closeTime, x.profit, x.reason, x.volume]) }));
})();
