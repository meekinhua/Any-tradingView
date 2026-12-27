// ตรวจตัวคำนวณ Granville 1-2-3: node tests/granville-check.js  (ไม่มองอนาคต, สองฝั่งสมมาตร, ภาพวาดตามแผนผังเกิดสัญญาณ 1 ครั้ง)
const G = require('../app/static/granville.js'), A = require('assert'); let seed = 5;
const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647, T0 = 1.7e9 - 1.7e9 % 14400;
const cut = (B, n) => Object.fromEntries(Object.entries(B).map(([k, a]) => [k, a.slice(0, n)])), key = x => [x.side, x.at, x.entry, x.sl, x.tp].join();
const walk = n => { const B = { t: [], o: [], h: [], l: [], c: [] }; let v = 1e4; for (let i = 0; i < n; i++) { let a = v, b = v; const o = v; for (let k = 0; k < 20; k++) { v += rnd() + rnd() + rnd() - 1.5; a = Math.max(a, v); b = Math.min(b, v); } B.t.push(T0 + i * 300); B.o.push(o); B.h.push(a); B.l.push(b); B.c.push(v); } return B; };
const B = walk(60000), op = { nodiv: true, all: true }, full = G.trades(G.prepare(B), op); A(full.length > 10, 'too few signals');
for (let q = 1; q <= 12; q++) { const n = 4800 * q + q; A.deepEqual(G.trades(G.prepare(cut(B, n)), op).map(key), full.filter(x => x.at < n).map(key), 'future bars change a signal'); }
const neg = a => a.map(x => -x), M = G.trades(G.prepare({ t: B.t, o: neg(B.o), h: neg(B.l), l: neg(B.h), c: neg(B.c) }), op);
A.deepEqual(M.map(x => [-x.side, x.at, x.k, x.why]), full.map(x => [x.side, x.at, x.k, x.why]), 'not symmetric');
const draw = sign => { // ขาขึ้นยาว แล้วเดินตามแผนผังจนแตะทีละเส้น
  const p = Array.from({ length: 1400 }, (_, i) => 1000 + i * .1 + Math.sin(i * 1.3) * .25), bars = () => { const c = p.map(x => sign * x), o = c.map((x, i) => i ? c[i - 1] : x); return { t: p.map((_, i) => T0 + i * 300), o, c, h: c.map((x, i) => Math.max(x, o[i]) + .3), l: c.map((x, i) => Math.min(x, o[i]) - .3) }; };
  const step = (d, stop) => { for (let k = 0; k < 200; k++) { p.push(p.at(-1) + d + Math.sin(p.length * 1.3) * .1); const D = G.prepare(bars()), j = p.length - 1; if (stop(x => sign * D[x][j], p[j], D.atr[j], k)) return; } throw Error('line not reached'); };
  step(.6, (m, v, a, k) => k === 24); const top = Math.max(...p) + .3; step(-.45, (m, v, a) => v - .3 <= m('m15') + .2 * a); step(.35, (m, v) => v > top + 1);
  step(-.5, (m, v, a) => v - .3 <= m('m30') + .2 * a); step(.4, (m, v, a) => v + .3 >= m('m15') - .2 * a); step(-.35, (m, v) => v < m('m60') - 2); return bars();
};
for (const sign of [1, -1]) { const T = G.trades(G.prepare(draw(sign)), {}); A.equal(T.length, 1); A.equal(T[0].side, -sign); A.equal(T[0].why, 'TP'); }
if (require.main === module) console.log('granville ok', full.length, 'signals'); module.exports = { draw };
