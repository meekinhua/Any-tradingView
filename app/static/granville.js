'use strict';
/* Granville + 1-2-3 (MTF MA): ราคาไล่ทดสอบเส้น MA ของ M15 → M30 → กลับมาแตะ M15 → H1 บนกราฟ 5 นาที
   ไฟล์นี้มีแต่การคำนวณ ใช้ทั้งในกราฟและในตัวทดสอบย้อนหลัง (node) ทุกค่าที่แท่ง i รู้ได้ตั้งแต่แท่ง i เปิด (เส้น MA) หรือปิด (สัญญาณ) */
const GRANVILLE = (() => {
  const TFS = [900, 1800, 3600, 14400], RULE = { tol: .25, brk: .5, leg: 1.5, div: 2, timeout: 96, rr: 1, pad: .5, hold: 288 };
  const wilder = (n, count, at) => { // เริ่มด้วยค่าเฉลี่ย n ค่าแรก แล้วถ่วงแบบ Wilder
    const out = new Float64Array(count).fill(NaN); let sum = 0, seen = 0, v;
    for (let i = 0; i < count; i++) { const x = at(i); if (x !== x) continue; if (seen < n) { sum += x; if (++seen === n) out[i] = v = sum / n; } else out[i] = v = (v * (n - 1) + x) / n; }
    return out;
  };
  const atr = (h, l, c, n = 14) => wilder(n, c.length, i => i ? Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1])) : h[i] - l[i]);
  const rsi = (c, n = 14) => {
    const up = wilder(n, c.length, i => i ? Math.max(c[i] - c[i - 1], 0) : NaN), dn = wilder(n, c.length, i => i ? Math.max(c[i - 1] - c[i], 0) : NaN);
    return up.map((u, i) => u !== u ? NaN : u + dn[i] === 0 ? 50 : 100 * u / (u + dn[i]));
  };
  // เส้น MA ของ TF ใหญ่ รวมแท่งจากแท่งเล็กเอง นับเฉพาะแท่งใหญ่ที่ปิดแล้ว ค่าจึงไม่ขยับระหว่างที่แท่งใหญ่ยังไม่ปิด
  const mtf = (t, c, sec, n, kind = 'SMA') => {
    const out = new Float64Array(t.length).fill(NaN), ring = new Float64Array(n); let bucket = null, seen = 0, sum = 0, v = NaN;
    for (let i = 0; i < t.length; i++) {
      const b = Math.floor(t[i] / sec);
      if (bucket !== null && b !== bucket) {
        const x = c[i - 1];
        if (kind === 'EMA') { if (seen < n) { sum += x; if (++seen === n) v = sum / n; } else v += (x - v) * 2 / (n + 1); }
        else { sum += x - (seen >= n ? ring[seen % n] : 0); ring[seen++ % n] = x; if (seen >= n) v = sum / n; }
      }
      bucket = b; out[i] = v;
    }
    return out;
  };
  // bars = { t: วินาที, o, h, l, c }
  const prepare = (B, n = 20, kind = 'SMA') => {
    const [m15, m30, m60, m240] = TFS.map(s => mtf(B.t, B.c, s, n, kind));
    return { ...B, m15, m30, m60, m240, t15: m15, t30: m30, t60: m60, atr: atr(B.h, B.l, B.c), rsi: rsi(B.c) }; // t.. = เส้นที่ใช้ดูว่าเรียงเป็นเทรนด์ไหม
  };
  const neg = a => a.map(x => -x);
  // ฝั่ง Long ใช้กติกา Short เดิมกับราคากลับเครื่องหมาย
  const mirror = D => ({ ...D, o: neg(D.o), h: neg(D.l), l: neg(D.h), c: neg(D.c), rsi: D.rsi.map(x => 100 - x), ...Object.fromEntries(['m15', 'm30', 'm60', 'm240', 't15', 't30', 't60'].map(k => [k, neg(D[k])])) });

  /* เดินทีละแท่งที่ปิดแล้ว คืนสัญญาณเข้า (เข้าที่ราคาเปิดแท่งถัดไป) ในกรอบราคาของฝั่ง Short
     opt: entry 'E1' = ปิดใต้ M15 และเป็นแท่งแดง, 'E2' = ปิดใต้ P2; sl 'a' = เหนือ P3, 'b' = เหนือ P1; nodiv = ไม่ดู divergence
     หลังทำ high ใหม่แล้วลงมาแตะ M15: นับเป็น ① รอบใหม่ต่อเมื่อดีดทำ high สูงกว่าเดิมได้ ถ้าหลุดไปเลยยังใช้ divergence เดิม (literal = นับทันทีที่แตะ ตามตัวอักษรของสเปก V.1) */
  const scan = (D, opt = {}, note = () => {}) => {
    const { o, h, l, c, m15, m30, m60, t15, t30, t60, rsi: R, atr: A } = D, r = { ...RULE, ...opt }, E2 = r.entry === 'E2', slB = r.sl === 'b', out = [], n = c.length;
    let st = 0, since = 0, top = { p: -Infinity }, a1, p1, p2, p3, touch, one, two, three, on = false;
    const reset = (i, why) => { note(i, st, why); st = 0; }, go = (i, next) => { note(i, st, next); st = next; since = i; };
    for (let i = 1; i < n; i++) {
      if (!(m60[i] === m60[i] && A[i] === A[i] && R[i] === R[i] && t60[i] === t60[i])) continue;
      const tol = r.tol * A[i], brk = r.brk * A[i], leg = r.leg * A[i], trend = t15[i] > t30[i] && t30[i] > t60[i];
      if (!trend) on = false; else if (!on) { on = true; top = { p: -Infinity }; }
      const before = top; if (on && h[i] > top.p) top = { p: h[i], i, r: R[i] };
      if (st && i - since > r.timeout) { reset(i, 'timeout'); continue; }
      if (st === 0) {
        if (on && l[i] <= m15[i] + tol && c[i] >= m15[i] - brk && before.p - l[i] >= leg) { a1 = before; one = { i, p: l[i] }; p1 = { p: -Infinity }; touch = null; go(i, 1); }
      } else if (st === 1) {
        const was = p1;
        if (h[i] > p1.p) { if (touch) { a1 = p1; one = touch; since = touch.i; touch = null; } p1 = { p: h[i], i, r: R[i] }; }
        if (c[i] < m15[i] - brk) {
          if (!(p1.p > a1.p)) reset(i, 'no_new_high');
          else if (!r.nodiv && !(p1.r <= a1.r - r.div)) reset(i, 'no_div');
          else { p2 = { p: Infinity }; for (let k = p1.i + 1; k <= i; k++) if (l[k] < p2.p) p2 = { i: k, p: l[k] }; go(i, 2); }
        } else if (was.p > a1.p && l[i] <= m15[i] + tol && was.p - l[i] >= leg) { if (!r.literal) touch = { i, p: l[i] }; else { a1 = was; one = { i, p: l[i] }; p1 = { p: -Infinity }; go(i, 1); } }
      } else if (st === 2) {
        if (h[i] > p1.p) { reset(i, 'above_p1'); continue; }
        if (l[i] < p2.p) p2 = { i, p: l[i] };
        if (l[i] <= m30[i] + tol) { two = { i, p: l[i] }; go(i, 3); }
      } else if (st === 3) {
        const low = p2.p; if (l[i] < p2.p) p2 = { i, p: l[i] };
        if (h[i] >= p1.p) reset(i, 'above_p1');
        else if (c[i] < m30[i] - brk) reset(i, 'direct_break');
        else if (h[i] >= m15[i] - tol && h[i] - low >= leg) { three = { i, p: h[i] }; p3 = three; go(i, 4); }
      } else {
        if (h[i] > p3.p) p3 = { i, p: h[i] };
        if (h[i] >= p1.p) reset(i, 'above_p1');
        else if (c[i] > m15[i] + brk) reset(i, 'retest_failed');
        else if (E2 ? c[i] < p2.p : c[i] < m15[i] && c[i] < o[i]) {
          if (i + 1 >= n) { note(i, 4, 'pending'); break; }
          const entry = o[i + 1], tp = m60[i + 1], sl = (slB ? p1.p : p3.p) + r.pad * A[i], rr = (entry - tp) / (sl - entry), ok = tp < entry && sl > entry && rr >= r.rr;
          const s = { i, at: i + 1, entry, sl, tp, rr, ok, a1, one, p1, two, p2, three, p3 };
          reset(i, ok ? 'signal' : 'skipped_rr'); out.push(s);
        }
      }
    }
    out.now = { st, a1, one, p1, two, p2, three, p3 };
    return out;
  };
  /* เดินไม้จนออก: ชน SL ก่อน TP ในแท่งเดียวกัน, เปิดกระโดดเลย SL ใช้ราคาเปิดจริง, TP = เส้น H1 ที่ขยับตามแท่ง (fixed = ตรึงค่าตอนเข้า) */
  const walk = (D, s, { fixed = false, hold = RULE.hold } = {}) => {
    const { o, h, l, c, m60 } = D, n = c.length; let was = s.tp;
    for (let k = s.at; k < n; k++) {
      const tp = fixed ? s.tp : m60[k];
      if (k > s.at && o[k] >= s.sl) return { k, p: o[k], why: 'SL' };
      if (k > s.at && o[k] <= tp) return { k, p: tp === was ? tp : o[k], why: 'TP' };
      if (h[k] >= s.sl) return { k, p: s.sl, why: 'SL' };
      if (l[k] <= tp) return { k, p: tp, why: 'TP' };
      if (k - s.at + 1 >= hold) return { k, p: c[k], why: 'TIME' };
      was = tp;
    }
    return { k: n - 1, p: c[n - 1], why: 'OPEN' };
  };
  // ทั้งสองฝั่ง ถือทีละไม้ (all = เอาทุกสัญญาณ) ราคาที่คืนเป็นราคาจริง (ไม่กลับเครื่องหมาย)
  const trades = (D, opt = {}, note = () => {}) => {
    const M = mirror(D), now = [], all = [[D, -1], [M, 1]].flatMap(([X, side]) => { const S = scan(X, opt, (i, a, b) => note(side, i, a, b)); now.push({ side, st: S.now.st }); return S.filter(s => s.ok).map(s => ({ X, side, s })); }).sort((a, b) => a.s.at - b.s.at || a.side - b.side), out = [];
    let free = -1;
    for (const { X, side, s } of all) {
      if (!opt.all && s.at <= free) { note(side, s.i, 4, 'busy'); continue; }
      const e = walk(X, s, opt); free = e.k; const f = p => side < 0 ? p : -p, pt = q => q && { i: q.i, p: f(q.p), r: q.r };
      out.push({ side, i: s.i, at: s.at, entry: f(s.entry), sl: f(s.sl), tp: f(s.tp), rr: s.rr, exit: f(e.p), k: e.k, why: e.why, R: (s.entry - e.p) / (s.sl - s.entry), a1: pt(s.a1), one: pt(s.one), p1: pt(s.p1), two: pt(s.two), p2: pt(s.p2), three: pt(s.three), p3: pt(s.p3) });
    }
    out.now = now; return out;
  };
  return { TFS, RULE, mtf, atr, rsi, prepare, mirror, scan, walk, trades };
})();
if (typeof module !== 'undefined') module.exports = GRANVILLE;
