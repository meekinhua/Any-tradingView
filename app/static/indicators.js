/* Indicator ที่คำนวณตามสูตรที่ใช้ทั่วไป (RSI/ATR แบบ Wilder, MACD ไม่คูณ 2) */
// ต้องอยู่ก่อนไฟล์ใน custom/indicators จึงจับข้อผิดพลาดตอนโหลดได้ด้วย
const customErrors = [];
addEventListener('error', e => { if (!/\/custom\/(indicators|plugins)\//.test(e.filename ?? '')) return; customErrors.push(`${decodeURIComponent(e.filename.split('/').pop().split('?')[0])} บรรทัด ${e.lineno}: ${e.message}`); if (typeof SETUP !== 'undefined') SETUP.report(); });
(() => {
  const C = { blue: '#2962ff', orange: '#ff6d00', green: '#26a69a', red: '#ef5350', purple: '#7e57c2', grey: '#787b86' };
  const PALETTE = [C.blue, C.orange, '#e91e63', '#4caf50', '#ffb300', '#00bcd4', C.purple, '#8d6e63'];
  // คำนวณค่าเฉลี่ยแบบ recursive: เริ่มด้วย SMA ของ n ค่าแรก แล้วถ่วงด้วย k
  const smooth = (v, n, k) => {
    const out = []; let sum = 0, cnt = 0, prev;
    for (const x of v) {
      if (x === undefined) { out.push(undefined); continue; }
      if (cnt < n) { sum += x; cnt++; prev = cnt === n ? sum / n : undefined; }
      else prev = x * k + prev * (1 - k);
      out.push(prev);
    }
    return out;
  };
  const ema = (v, n) => smooth(v, n, 2 / (n + 1));
  const rma = (v, n) => smooth(v, n, 1 / n);
  const sma = (v, n) => v.map((_, i) => {
    if (i < n - 1) return undefined;
    let s = 0;
    for (let j = i - n + 1; j <= i; j++) { if (v[j] === undefined) return undefined; s += v[j]; }
    return s / n;
  });
  const rsi = (c, n) => {
    const d = c.map((x, i) => i ? x - c[i - 1] : undefined);
    const up = rma(d.map(x => x === undefined ? x : Math.max(x, 0)), n);
    const dn = rma(d.map(x => x === undefined ? x : Math.max(-x, 0)), n);
    return up.map((u, i) => u === undefined ? u : dn[i] === 0 ? 100 : 100 - 100 / (1 + u / dn[i]));
  };
  const atr = (d, n) => rma(d.map((k, i) => i
    ? Math.max(k.high - k.low, Math.abs(k.high - d[i - 1].close), Math.abs(k.low - d[i - 1].close))
    : k.high - k.low), n);
  const macd = (c, f, s, g) => {
    const a = ema(c, f), b = ema(c, s);
    const m = a.map((x, i) => x === undefined || b[i] === undefined ? undefined : x - b[i]);
    const sig = ema(m, g);
    return m.map((x, i) => ({ macd: x, signal: sig[i], hist: sig[i] === undefined ? undefined : x - sig[i] }));
  };
  const stoch = (d, n, k, s) => {
    const raw = d.map((x, i) => {
      if (i < n - 1) return undefined;
      let h = -Infinity, l = Infinity;
      for (let j = i - n + 1; j <= i; j++) { h = Math.max(h, d[j].high); l = Math.min(l, d[j].low); }
      return h === l ? 50 : (x.close - l) / (h - l) * 100;
    });
    const K = sma(raw, k), D = sma(K, s);
    return K.map((x, i) => ({ k: x, d: D[i] }));
  };
  const supertrend = (d, n, mult) => {
    const a = atr(d, n); let ub, lb, up = true;
    return d.map((x, i) => {
      if (a[i] === undefined) return {};
      const mid = (x.high + x.low) / 2, u = mid + mult * a[i], l = mid - mult * a[i];
      const pc = i ? d[i - 1].close : x.close, pu = ub, pl = lb;
      ub = pu === undefined || u < pu || pc > pu ? u : pu;
      lb = pl === undefined || l > pl || pc < pl ? l : pl;
      if (pu !== undefined) up = up ? x.close >= lb : x.close > ub;
      return up ? { up: lb } : { down: ub };
    });
  };
  const vwap = d => {
    let day, pv = 0, vol = 0;
    return d.map(x => {
      const t = Math.floor(x.timestamp / 864e5);
      if (t !== day) { day = t; pv = vol = 0; }
      pv += (x.high + x.low + x.close) / 3 * x.volume; vol += x.volume;
      return { vwap: vol ? pv / vol : undefined };
    });
  };
  const line = (key, title, color, dashed) => ({
    key, ...(title ? { title: title + ': ' } : {}), type: 'line',
    styles: (_, ind) => ({ color: ind?.extendData?.[key] ?? color, ...(dashed ? { style: 'dashed', dashedValue: [4, 4] } : {}) }),
  });
  const closes = d => d.map(x => x.close);
  const multi = (name, fn, figs = p => p.map((n, i) => line('v' + i, name + n, PALETTE[i % PALETTE.length]))) => ({
    name, shortName: name, series: 'price', calcParams: [20, 50, 200],
    figures: figs([20, 50, 200]), regenerateFigures: figs, // ใส่ครั้งแรก library ใช้ figures ไม่เรียก regenerateFigures: เว้นว่างไว้เส้นจะไม่ขึ้นจนกว่าจะเปิดใหม่
    calc: (d, { calcParams: p }) => {
      const cols = p.map(n => fn(closes(d), n));
      return d.map((_, i) => Object.fromEntries(cols.map((c, j) => ['v' + j, c[i]])));
    },
  });
  /* ---------- MeekinhuaStockMandayStoRSI: STO + RSI ใน pane เดียว ---------- */
  // ระบายระหว่างเส้นกับระดับ เฉพาะฝั่งที่เลือก (ใช้ clip จึงคมตรงจุดตัดพอดี); colorAt(row) คืน null = ไม่ระบาย
  const shade = ({ ctx, indicator, visibleRange: r, bounding, xAxis, yAxis }, key, level, above, colorAt) => {
    const y0 = yAxis.convertToPixel(level), rows = indicator.result;
    const at = i => [xAxis.convertToPixel(i), yAxis.convertToPixel(rows[i][key])];
    ctx.save();
    ctx.beginPath(); ctx.rect(0, above ? 0 : y0, bounding.width, above ? y0 : bounding.height - y0); ctx.clip();
    let pts = [], color = null;
    const flush = () => {
      if (color && pts.length > 1) {
        ctx.beginPath(); ctx.moveTo(pts[0][0], y0); pts.forEach(p => ctx.lineTo(...p)); ctx.lineTo(pts.at(-1)[0], y0); ctx.closePath();
        ctx.fillStyle = color; ctx.fill();
      }
      pts = [];
    };
    for (let i = Math.max(1, r.from - 1); i < Math.min(rows.length, r.to + 1); i++) {
      const ok = rows[i][key] !== undefined && rows[i - 1][key] !== undefined, c = ok ? colorAt(rows[i]) : null;
      if (c !== color) { flush(); color = c; }
      if (c) { if (!pts.length) pts.push(at(i - 1)); pts.push(at(i)); }
    }
    flush(); ctx.restore();
  };
  // "ห้อง" ของ RSI: เริ่มเมื่อเข้าโซน และขึ้นห้องใหม่เมื่อไปถึงโซนตรงข้ามแล้วกลับมา (0 = ยังไม่เคยเข้า)
  const rooms = (v, enters, other) => {
    let room = 0, seen = false;
    return v.map((x, i) => {
      const p = v[i - 1];
      if (p === undefined || x === undefined) return 0;
      if (other(p, x)) seen = true;
      if (enters(p, x) && (!room || seen)) { room++; seen = false; }
      return room;
    });
  };
  // ห้องย่อย: แต่ละแท่งอยู่ห้อง STO ที่เท่าไหร่ (n) ของห้อง RSI ไหน (g); ห้อง STO ใช้กติกาเดียวกันที่ 80/20
  // STO เข้าโซนก่อน RSI เสมอ ห้อง STO ที่พา RSI เข้าห้องใหม่จึงเป็นช่อง 1 ของห้องใหม่ทั้งช่อง ไม่ใช่ช่องสุดท้ายของห้องเก่า
  const subRooms = (R, K, enters, other) => {
    let start = -1, seen = false, n = 0, waiting = false, from = -1; // start = แท่งที่เปิดห้อง STO ล่าสุด, from = แท่งแรกของห้อง RSI บนแถบ
    const out = [];
    R.forEach((room, i) => {
      const p = K[i - 1], x = K[i]; let fresh = false;
      if (p !== undefined && x !== undefined) {
        if (other(p, x)) seen = true;
        if (enters(p, x) && (start < 0 || seen)) { start = i; fresh = true; seen = false; }
      }
      if (room && room !== R[i - 1]) {
        waiting = start < 0 || seen; n = 1;
        if (!waiting && start > from) { for (let j = start; j < i; j++) out[j] = { g: room, n: 1 }; from = start; } else from = i;
      } else if (room && fresh) { if (waiting) waiting = false; else n++; }
      out.push(room ? { g: room, n } : { g: 0, n: 0 });
    });
    return out;
  };
  // แถบเลขห้องย่อย: 1 ช่อง = 1 ห้อง STO สีตามห้อง RSI; ถ้าย่อจนช่องแคบจะรวมเป็น "×จำนวน"
  const strip = ({ ctx, indicator: { result: rows }, visibleRange: r, bounding, xAxis }, key, nKey, y, h, color) => {
    const X = i => xAxis.convertToPixel(i), end = Math.min(rows.length, r.to + 1), groups = [];
    for (let i = Math.max(0, r.from - 1); i < end; i++) {
      const room = rows[i][key], n = rows[i][nKey]; if (!room) continue;
      let g = groups.at(-1); if (g?.room !== room) groups.push(g = { room, parts: [] });
      const part = g.parts.at(-1);
      if (part?.n === n) part.to = i + 1; else g.parts.push({ n, from: i, to: i + 1 });
    }
    ctx.save(); ctx.font = 'bold 11px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const label = (t, a, b) => { a = Math.max(a, 0); b = Math.min(b, bounding.width); if (b - a > ctx.measureText(t).width + 2) ctx.fillText(t, (a + b) / 2, y + h / 2 + 1); };
    for (const { room, parts } of groups) {
      const last = parts.at(-1), narrow = parts.some((p, i) => i && p !== last && X(p.to) - X(p.from) < 14);
      parts.forEach(p => { ctx.fillStyle = color(room) + (p.n % 2 ? 'd9' : '99'); ctx.fillRect(X(p.from) + 1, y, Math.max(1, X(p.to) - X(p.from) - 1), h); });
      ctx.fillStyle = isLight() ? '#111' : '#fff';
      if (!narrow) { parts.forEach(p => label(String(p.n), X(p.from), X(p.to))); continue; }
      let i = last.to; while (i < rows.length && rows[i][key] === room) i++; // ห้องที่ล้นขอบจอ ต้องนับถึงตัวสุดท้ายจริง
      label('×' + rows[i - 1][nKey], X(parts[0].from), X(last.to));
    }
    ctx.restore();
  };
  const STORSI_FILL = {
    stoFill: { title: 'พื้น STO เลย OB/OS', color: '#4caf50' }, rsiFill: { title: 'พื้น RSI เลย OB/OS', color: '#f44336' },
    osA: { title: 'ห้อง OS สีที่ 1', color: '#4caf50' }, osB: { title: 'ห้อง OS สีที่ 2', color: '#2196f3' },
    obA: { title: 'ห้อง OB สีที่ 1', color: '#f44336' }, obB: { title: 'ห้อง OB สีที่ 2', color: '#ff9800' },
    band: { title: 'แถบระหว่าง STO กับ RSI', color: '#f44336' },
  };
  const isLight = () => document.documentElement.dataset.theme === 'light';
  const manLine = (key, title, color, alpha, size) => ({ key, title: title + ': ', type: 'line',
    styles: (_, ind) => ({ color: (ind?.extendData?.[key] ?? (typeof color === 'function' ? color() : color)) + (ind && isLight() ? alpha : ''), size }) // พื้นมืดใช้สีเต็ม ไม่งั้นเส้นจมกับสีห้อง
   });
  const manDraw = o => {
    const { ctx, bounding: { width }, yAxis, indicator: { calcParams: [, , , sOb, sOs, , rOb, rOs], extendData: c } } = o;
    const col = k => c?.[k] ?? STORSI_FILL[k].color, y = v => yAxis.convertToPixel(v);
    ctx.fillStyle = col('band') + '1a';
    for (const [m, n] of [[sOb, rOb], [rOs, sOs]]) ctx.fillRect(0, Math.min(y(m), y(n)), width, Math.abs(y(n) - y(m)));
    shade(o, 'rsi', rOs, true, r => r.os ? col(r.os % 2 ? 'osA' : 'osB') + '40' : null);
    shade(o, 'rsi', rOb, false, r => r.ob ? col(r.ob % 2 ? 'obA' : 'obB') + '40' : null);
    ctx.save(); ctx.strokeStyle = C.grey + '99'; ctx.lineWidth = 1; ctx.setLineDash([1, 4]);
    for (const v of [rOb, 50, rOs]) { ctx.beginPath(); ctx.moveTo(0, y(v)); ctx.lineTo(width, y(v)); ctx.stroke(); }
    ctx.restore();
    for (const [key, ob, os, fill] of [['k', sOb, sOs, 'stoFill'], ['rsi', rOb, rOs, 'rsiFill']]) {
      shade(o, key, ob, true, () => col(fill)); shade(o, key, os, false, () => col(fill));
    }
    if (!c?.rooms) return false; // จำนวนห้องย่อย: ปิดไว้ก่อน เปิดได้ที่ ⚙
    const h = Math.min(16, y(0) - y(14));
    strip(o, 'osG', 'osN', y(-2), h, n => col(n % 2 ? 'osA' : 'osB'));
    strip(o, 'obG', 'obN', y(102) - h, h, n => col(n % 2 ? 'obA' : 'obB'));
    return false; // ให้ library วาดเส้นทับต่อ
  };
  /* ---------- Granville + 1-2-3 ---------- */
  const GV_LINES = [['m15', 'M15', '#29b6f6', 900], ['m30', 'M30', '#4caf50', 1800], ['m60', 'H1', '#2962ff', 3600], ['m240', 'H4', '#ffb300', 14400]];
  const GV_FILL = { short: { title: 'จุดฝั่ง Short', color: '#ef5350' }, long: { title: 'จุดฝั่ง Long', color: '#26a69a' } };
  const GV_WAIT = ['', 'แตะ M15 แล้ว รอทำยอดใหม่', 'หลุด M15 พร้อม divergence รอถึง M30', 'ถึง M30 แล้ว รอกลับมาแตะ M15', 'แตะ M15 แล้ว รอแท่งยืนยัน'];
  const barSec = d => { let m = Infinity; for (let i = Math.max(1, d.length - 50); i < d.length; i++) m = Math.min(m, d[i].timestamp - d[i - 1].timestamp); return m / 1000; };
  const gvCalc = (d, { calcParams: [n] }) => {
    const sec = barSec(d), t = d.map(b => b.timestamp / 1000), c = closes(d), ok = (n = Math.round(n)) >= 2 && d.length > 1;
    if (sec !== 300) { // TF อื่นมีแต่เส้น และเฉพาะเส้นที่ใหญ่กว่าแท่งบนกราฟ
      const L = GV_LINES.filter(l => ok && l[3] >= sec).map(([k, , , s]) => [k, GRANVILLE.mtf(t, c, s, n)]);
      return d.map((_, i) => Object.fromEntries(L.map(([k, a]) => [k, a[i] === a[i] ? a[i] : undefined])));
    }
    if (!ok) return d.map(() => ({}));
    const D = GRANVILLE.prepare({ t, o: d.map(b => b.open), h: d.map(b => b.high), l: d.map(b => b.low), c }, n), T = GRANVILLE.trades(D, { sl: 'b', all: true });
    const rows = d.map((_, i) => Object.fromEntries(GV_LINES.map(([k]) => [k, D[k][i] === D[k][i] ? D[k][i] : undefined])));
    rows[0].gv = T; return rows;
  };
  // เส้นประไล่ตามทางที่ราคาเดิน + เลข ①–④ + ป้ายเข้า เส้น SL และจุดจบ
  const gvDraw = ({ ctx, indicator: { result: rows, extendData: c }, visibleRange: r, xAxis, yAxis }) => {
    const T = rows[0]?.gv; if (!T?.length || c?.plain) return false;
    const X = i => xAxis.convertToPixel(i), Y = p => yAxis.convertToPixel(p), ink = isLight() ? '#111' : '#fff', wide = X(1) - X(0) > 2.2;
    ctx.save(); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const x of T) {
      if (x.k < r.from || x.a1.i > r.to) continue;
      const s = x.side, col = c?.[s < 0 ? 'short' : 'long'] ?? GV_FILL[s < 0 ? 'short' : 'long'].color, path = [x.a1, x.one, x.p1, x.p2, x.p3, { i: x.at, p: x.entry }, { i: x.k, p: x.exit }];
      const line = (pts, color, dash, w = 1.5) => { ctx.strokeStyle = color; ctx.lineWidth = w; ctx.setLineDash(dash); ctx.beginPath(); pts.forEach((q, j) => ctx[j ? 'lineTo' : 'moveTo'](X(q.i), Y(q.p))); ctx.stroke(); };
      line(path, col, [4, 3]); line([x.a1, x.p1], ink + '99', [], 1); // a1 → P1 = คู่ที่เกิด divergence
      line([{ i: x.at, p: x.sl }, { i: Math.max(x.k, x.at + 6), p: x.sl }], '#ef5350', [], 1.5);
      const dot = (q, t, below) => { const y = Y(q.p) + (below ? 13 : -13); ctx.setLineDash([]); ctx.fillStyle = col; ctx.beginPath(); ctx.arc(X(q.i), y, 8, 0, 7); ctx.fill(); ctx.fillStyle = '#fff'; ctx.font = 'bold 11px sans-serif'; ctx.fillText(t, X(q.i), y + .5); };
      if (wide) { dot(x.one, '1', s < 0); dot(x.p2, '2', s < 0); dot(x.three, '3', s > 0); if (x.why === 'TP') dot({ i: x.k, p: x.exit }, '4', s < 0); }
      const tag = (i, p, t, bg, below) => { ctx.font = 'bold 11px sans-serif'; const w = ctx.measureText(t).width + 10, y = Y(p) + (below ? 32 : -32); ctx.fillStyle = bg; ctx.beginPath(); ctx.roundRect(X(i) - w / 2, y - 9, w, 18, 4); ctx.fill(); ctx.fillStyle = '#fff'; ctx.fillText(t, X(i), y + .5); };
      tag(x.at, s < 0 ? x.p3.p : x.p3.p, s < 0 ? '▼ Short' : '▲ Long', col, s > 0);
      if (wide && x.why !== 'OPEN') tag(x.k, x.exit, { TP: 'ถึง H1', SL: 'โดน SL', TIME: 'หมดเวลา' }[x.why], x.why === 'TP' ? '#26a69a' : x.why === 'SL' ? '#ef5350' : C.grey, x.why === 'SL' ? s > 0 : s < 0);
    }
    ctx.restore(); return false;
  };
  const DEFS = [
    multi('EMA', ema),
    multi('SMA', sma),
    { name: 'BB', shortName: 'BB', series: 'price', calcParams: [20, 2], allowDecimal: true,
      figures: [line('mid', 'Basis', C.orange), line('up', 'Upper', C.blue), line('dn', 'Lower', C.blue)],
      calc: (d, { calcParams: [n, m] }) => {
        const c = closes(d), a = sma(c, n);
        return a.map((x, i) => {
          if (x === undefined) return {};
          let s = 0; for (let j = i - n + 1; j <= i; j++) s += (c[j] - x) ** 2;
          const sd = Math.sqrt(s / n) * m;
          return { mid: x, up: x + sd, dn: x - sd };
        });
      } },
    { name: 'VWAP', shortName: 'VWAP', series: 'price', calcParams: [],
      figures: [line('vwap', 'VWAP', C.blue)], calc: vwap },
    { name: 'SUPERTREND', shortName: 'Supertrend', series: 'price', calcParams: [10, 3], allowDecimal: true,
      figures: [line('up', 'Up', C.green), line('down', 'Down', C.red)],
      calc: (d, { calcParams: [n, m] }) => supertrend(d, n, m) },
    { name: 'RSI_W', shortName: 'RSI', precision: 2, calcParams: [14], minValue: 0, maxValue: 100,
      figures: [line('hi', '', C.grey, 1), line('lo', '', C.grey, 1), line('rsi', 'RSI', C.purple)],
      calc: (d, { calcParams: [n] }) => rsi(closes(d), n).map(x => ({ hi: 70, lo: 30, rsi: x })) },
    { name: 'MACD_S', shortName: 'MACD', series: 'price', calcParams: [12, 26, 9],
      figures: [{ key: 'hist', title: 'Hist: ', type: 'bar', baseValue: 0, styles: ({ prev, current }) => {
        const v = current.indicatorData?.hist ?? 0, p = prev.indicatorData?.hist ?? 0;
        return { style: 'fill', color: v >= 0 ? (v >= p ? '#26a69a' : '#b2dfdb') : (v < p ? '#ef5350' : '#ffcdd2') };
      } }, line('macd', 'MACD', C.blue), line('signal', 'Signal', C.orange)],
      calc: (d, { calcParams: [f, s, g] }) => macd(closes(d), f, s, g) },
    { name: 'STOCH', shortName: 'Stoch', precision: 2, calcParams: [9, 3, 3], minValue: 0, maxValue: 100,
      figures: [line('hi', '', C.grey, 1), line('lo', '', C.grey, 1), line('k', '%K', C.blue), line('d', '%D', C.orange)],
      calc: (d, { calcParams: [n, k, s] }) => stoch(d, n, k, s).map(x => ({ hi: 80, lo: 20, ...x })) },
    { name: 'MEEKSTORSI', shortName: 'MeekinhuaStockMandayStoRSI', precision: 2, calcParams: [9, 3, 3, 80, 20, 14, 70, 30], minValue: -3, maxValue: 103, fills: STORSI_FILL,
      figures: [manLine('k', '%K', '#2196f3', '9c', 2), manLine('d', '%D', '#ff9800', '6e', 1),
        manLine('rsi', 'RSI', () => isLight() ? '#000000' : '#ffffff', '', 2)],
      calc: (d, { calcParams: [n, k, s, sOb, sOs, len, ob, os] }) => {
        const v = rsi(closes(d), len), up = l => (p, x) => p <= l && x > l, down = l => (p, x) => p >= l && x < l;
        const O = rooms(v, down(os), up(ob)), B = rooms(v, up(ob), down(os));
        const S = stoch(d, n, k, s), K = S.map(x => x.k);
        const On = subRooms(O, K, down(sOs), up(sOb)), Bn = subRooms(B, K, up(sOb), down(sOs));
        return S.map((x, i) => ({ ...x, rsi: v[i], os: O[i], ob: B[i], osG: On[i].g, osN: On[i].n, obG: Bn[i].g, obN: Bn[i].n }));
      },
      createTooltipDataSource: ({ indicator: { calcParams: p, result, extendData: c }, crosshair }) => {
        const r = result[crosshair?.dataIndex] ?? result.at(-1);
        return { calcParamsText: `(${p.slice(0, 3)} · RSI ${p[5]})` + (c?.rooms ? `  STO ในห้อง OS ${r?.osN || '-'} · OB ${r?.obN || '-'}` : '') };
      },
      draw: manDraw },
    { name: 'GRANVILLE', shortName: 'Granville 1-2-3', series: 'price', calcParams: [20], fills: GV_FILL,
      figures: GV_LINES.map(([k, t, col]) => line(k, t, col)), calc: gvCalc, draw: gvDraw,
      createTooltipDataSource: ({ kLineDataList: d, indicator: { calcParams: p, result } }) => {
        const live = result[0]?.gv?.now?.filter(x => x.st).map(x => `${x.side < 0 ? 'Short' : 'Long'}: ${x.side < 0 ? GV_WAIT[x.st] : GV_WAIT[x.st].replace('ยอดใหม่', 'ก้นใหม่').replace('หลุด', 'ทะลุ')}`);
        return { calcParamsText: `(${p}) ` + (d.length < 2 || barSec(d) === 300 ? live?.join(' · ') ?? '' : 'เลข ①–④ ขึ้นบนกราฟ 5m') };
      } },
    { name: 'ATR', shortName: 'ATR', series: 'price', calcParams: [14],
      figures: [line('atr', 'ATR', C.red)],
      calc: (d, { calcParams: [n] }) => atr(d, n).map(x => ({ atr: x })) },
  ];
  DEFS.forEach(({ allowDecimal, fills, ...d }) => klinecharts.registerIndicator(d));

  const item = (name, label, desc, main, params, decimal) => ({ name, label, desc, main, params, decimal });
  window.INDICATORS = [
    item('EMA', 'EMA', 'Exponential Moving Average (ใส่กี่เส้นก็ได้)', true, 'list'),
    item('SMA', 'SMA', 'Simple Moving Average (ใส่กี่เส้นก็ได้)', true, 'list'),
    item('BB', 'BB', 'Bollinger Bands', true, ['Length', 'StdDev'], true),
    item('VWAP', 'VWAP', 'VWAP รายวัน', true, []),
    item('SUPERTREND', 'Supertrend', 'Supertrend', true, ['ATR Length', 'Factor'], true),
    { ...item('GRANVILLE', 'Granville 1-2-3', 'MA ของ M15 M30 H1 H4 พร้อมจุด ①–④ บนกราฟ 5m (ทดสอบย้อนหลังกับทองแล้ว ยังไม่พบว่าทำกำไร ใช้ดูประกอบ)', true, ['คาบ MA (ทุก TF)']), options: [['plain', 'แสดงแค่เส้น ไม่ขึ้นจุดและป้าย']] },
    item('SAR', 'SAR', 'Parabolic SAR', true, []),
    item('VOL', 'Volume', 'Volume พร้อมเส้นเฉลี่ย', false, 'list'),
    item('RSI_W', 'RSI', 'Relative Strength Index', false, ['Length']),
    item('MACD_S', 'MACD', 'Moving Average Convergence Divergence', false, ['Fast', 'Slow', 'Signal']),
    item('STOCH', 'Stoch', 'Stochastic', false, ['%K Length', '%K Smooth', '%D Smooth']),
    { ...item('MEEKSTORSI', 'MeekinhuaStockMandayStoRSI', 'STO 9,3,3 + RSI 14 ในช่องเดียว พร้อมสีห้อง RSI (เปิดจำนวนห้องย่อยได้ที่ ⚙)', false, ['STO %K Length', 'STO %K Smooth', 'STO %D Smooth', 'STO OB', 'STO OS', 'RSI Length', 'RSI OB', 'RSI OS']),
      height: 210, options: [['rooms', 'แสดงจำนวนห้องย่อย']], view: o => o?.rooms ? { minValue: -16, maxValue: 116 } : { minValue: -3, maxValue: 103 }, defaults: [9, 3, 3, 80, 20, 14, 70, 30], levels: [3, 4, 6, 7],
      check: p => [[3, 4, 'STO'], [6, 7, 'RSI']].map(([o, s, n]) => p[o] < 100 && p[s] < p[o] ? '' : `${n} OB ต้องน้อยกว่า 100 และมากกว่า OS`).find(Boolean) },
    item('ATR', 'ATR', 'Average True Range', false, ['Length']),
    item('CCI', 'CCI', 'Commodity Channel Index', false, ['Length']),
    item('DMI', 'DMI / ADX', 'Directional Movement Index', false, ['DI Length', 'ADX Smoothing']),
    item('OBV', 'OBV', 'On Balance Volume', false, ['MA Length']),
    item('AO', 'AO', 'Awesome Oscillator', false, ['Fast', 'Slow']),
    item('ROC', 'ROC', 'Rate of Change', false, ['Length', 'MA Length']),
    item('WR', 'Williams %R', 'Williams Percent Range', false, 'list'),
  ];
  // สีตั้งต้นของเส้นที่เราเขียนเอง ใช้เติมช่องเลือกสีใน dialog
  window.lineColor = (name, key) => {
    const d = DEFS.find(x => x.name === name); if (!d) return null;
    const f = d.figures.find(x => x.key === key); if (f) return f.type === 'line' && f.title ? f.styles(null, null).color : null;
    return /^v\d+$/.test(key) ? PALETTE[key.slice(1) % PALETTE.length] : null;
  };
  const FILLS = {}; window.addFills = (name, fills) => { FILLS[name] = fills; };
  window.fillColors = name => Object.entries(FILLS[name] ?? DEFS.find(x => x.name === name)?.fills ?? {}).map(([key, f]) => ({ key, ...f }));
  /* ---------- indicator ที่ผู้ใช้เขียนเอง (custom/indicators/*.js) วิธีใช้อยู่ใน custom/README.md ---------- */
  window.addIndicator = ({ name, label, desc = '', main = false, params = [], lines, calc, levels = [], min, max, digits, height }) => {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,30}$/.test(name ?? '')) throw new Error('name ต้องเป็นภาษาอังกฤษ ไม่มีเว้นวรรค');
    if (typeof calc !== 'function' || !lines?.length) throw new Error(`${name}: ต้องมี lines และ calc`);
    const id = 'MY_' + name.toUpperCase(); if (INDICATORS.some(d => d.name === id)) throw new Error(`${name}: ชื่อซ้ำ`);
    const P = params.map(p => ({ value: 14, label: 'ค่า', ...p })), ruler = levels.map((v, i) => ['_lv' + i, v]);
    const d = { name: id, shortName: label ?? name, ...(main ? { series: 'price' } : digits == null ? {} : { precision: digits }), calcParams: P.map(p => p.value), ...(min == null ? {} : { minValue: min }), ...(max == null ? {} : { maxValue: max }),
      figures: [...ruler.map(([k]) => line(k, '', C.grey, 1)), ...lines.map((l, i) => line(l.key, l.title ?? l.key, l.color ?? PALETTE[i % PALETTE.length], l.dashed))],
      calc: (bars, { calcParams: p }) => { const out = calc(bars, p, window.TA) ?? [], base = Object.fromEntries(ruler); return bars.map((_, i) => ({ ...base, ...out[i] })); } };
    DEFS.push(d); klinecharts.registerIndicator(d);
    INDICATORS.push({ name: id, label: label ?? name, desc: `ของฉัน · ${desc}`, main, params: P.map(p => p.label), levels: P.flatMap((p, i) => p.decimal ? [i] : []), height, own: true });
  };
  window.TA = { ema, sma, rma, rsi, atr, macd, stoch, supertrend, vwap };

  /* ---------- เครื่องมือวาดที่ library ไม่มี ---------- */
  const text = (x, y, t, bg, baseline = 'bottom') => ({
    type: 'text', ignoreEvent: true, attrs: { x, y, text: t, align: 'center', baseline },
    styles: { color: '#fff', backgroundColor: bg, borderColor: bg, size: 12, paddingLeft: 6, paddingRight: 6, paddingTop: 4, paddingBottom: 4, borderRadius: 3 },
  });
  const colorOf = overlay => overlay.styles?.line?.color ?? C.blue;
  const box = (a, b, color, size = 1) => ({
    type: 'rect', attrs: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) },
    styles: { style: 'stroke_fill', color: color + '26', borderColor: color, borderSize: size },
  });
  const base = { needDefaultPointFigure: true, needDefaultXAxisFigure: true, needDefaultYAxisFigure: true };
  klinecharts.registerOverlay({ ...base, name: 'rectangle', totalStep: 3,
    createPointFigures: ({ overlay, coordinates: c }) => c.length < 2 ? [] : [box(c[0], c[1], colorOf(overlay), overlay.styles?.line?.size)] });
  // แทนของเดิมใน library ที่มีแค่ 0-1: จุดแรก = 1, จุดที่สอง = 0 และมีระดับส่วนขยาย
  // extendData = { color: สีหลัก ('' = ดำ/ขาวตามธีม), fill, alpha, levels: [{ v: ระดับ, on, c?: สีเส้นที่ตั้งเอง, f?: สีพื้นที่ตั้งเอง (พื้นใต้ระดับนี้ลงไปถึงระดับก่อนหน้า) }] }
  const FIB_V = [0, .236, .382, .5, .618, .786, 1, 1.272, 1.618, 2, 2.618, 4.236, 5.854];
  const fibDefault = () => ({ color: '', fill: true, alpha: 1, levels: FIB_V.map(v => ({ v, on: true, ...(v === 1.618 ? { c: '#ff0000' } : {}) })) });
  // รุ่นแรกเก็บเป็น array ที่ทุกระดับมีสี: สีที่ยังเป็นค่าเริ่มต้นเก่าให้กลับไปใช้สีหลัก และเติม 5.854 ถ้ายังมีครบชุดเดิม
  const FIB_OLD = { 0: '#787b86', .236: '#ab47bc', .382: '#ff9800', .5: '#4caf50', .618: '#089981', .786: '#00bcd4', 1: '#787b86', 1.272: '#5c6bc0', 2: '#2962ff', 2.618: '#7e57c2', 4.236: '#ffb300' };
  const fibOf = x => {
    if (Array.isArray(x)) {
      const levels = x.map(({ v, c, on }) => ({ v, on, ...(FIB_OLD[v] === c ? {} : { c }) })), has = v => levels.some(l => l.v === v);
      if (!has(5.854) && FIB_V.every(v => v === 5.854 || has(v))) levels.push({ v: 5.854, on: true });
      return { ...fibDefault(), levels };
    }
    return Array.isArray(x?.levels) ? { ...fibDefault(), ...x } : fibDefault();
  };
  const fibColor = (f, l) => l?.c ?? (f.color || (isLight() ? '#000000' : '#d1d4dc'));
  // สีพื้น: 0-1 เทาอ่อน, 1-1.272 ชมพู, 1.272-1.618 น้ำตาลเข้ม, 1.618-2 เทาเข้ม, เลย 2 จางๆ; ถ้าเลือกสีหลักไว้ ใช้สีนั้นไล่ความเข้มแทน
  const fibZone = (f, l) => {
    const k = [1, 1.272, 1.618, 2, Infinity].findIndex(m => l.v <= m + 1e-9), grey = isLight() ? '#000000' : '#b2b5be';
    return { color: l.f ?? (f.color || [grey, '#f23645', isLight() ? '#4a1c20' : '#b5545c', grey, grey][k]), alpha: Math.min(.9, (isLight() ? [.2, .2, .5, .45, .08] : [.12, .2, .3, .26, .06])[k] * f.alpha) };
  };
  window.FIB = { make: fibDefault, of: fibOf, color: fibColor, zone: fibZone };
  const hexA = (hex, a) => hex + Math.round(a * 255).toString(16).padStart(2, '0');
  const inkOf = hex => { const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)); return r * .299 + g * .587 + b * .114 > 140 ? '#000' : '#fff'; }; // สีตัวหนังสือบนป้ายสี
  klinecharts.registerOverlay({ ...base, name: 'fibonacciLine', totalStep: 3,
    createPointFigures: ({ overlay, coordinates: c, bounding, precision }) => {
      if (c.length < 2) return [];
      const [a, b] = overlay.points, f = fibOf(overlay.extendData), x = Math.min(c[0].x, c[1].x), size = overlay.styles?.line?.size ?? 1;
      const rows = f.levels.filter(l => l.on).sort((p, q) => p.v - q.v).map(l => ({ l, color: fibColor(f, l), y: c[1].y + (c[0].y - c[1].y) * l.v, v: b.value + (a.value - b.value) * l.v }));
      const zones = !f.fill || !f.alpha ? [] : rows.slice(1).map((r, i) => {
        const z = fibZone(f, r.l), fill = hexA(z.color, z.alpha), top = Math.max(-5, Math.min(r.y, rows[i].y)), end = Math.min(bounding.height + 5, Math.max(r.y, rows[i].y));
        return { type: 'rect', ignoreEvent: true, attrs: { x, y: top, width: Math.max(0, bounding.width - x), height: Math.max(0, end - top) }, styles: { style: 'fill', color: fill, borderColor: fill, borderSize: 0 } };
      });
      return [...zones, ...rows.map(({ y, color }) => ({ type: 'line', attrs: { coordinates: [{ x, y }, { x: bounding.width, y }] }, styles: { style: 'solid', color, size } })),
        { type: 'line', attrs: { coordinates: c }, styles: { style: 'dashed', color: C.grey, size: 1 } },
        ...rows.map(({ l, y, v, color }) => ({ type: 'text', ignoreEvent: true, attrs: { x: x + 2, y, text: `${l.v} (${v.toFixed(precision.price)})`, align: 'left', baseline: 'bottom' },
          styles: { color, backgroundColor: 'transparent', borderColor: 'transparent', size: 11, paddingLeft: 2, paddingRight: 2, paddingTop: 1, paddingBottom: 1 } }))];
    } });
  // เส้นจาก Fib คนละชุดที่ห่างกันไม่เกิน tol เท่าของสวิง (จุดแรก-จุดที่สอง) ที่สั้นที่สุดในกลุ่ม: ใช้ได้เท่ากันทุกขนาดและทุก TF; fibs = [{ id, a: ราคาจุดแรก, b: ราคาจุดที่สอง, x: dataIndex เริ่ม, f }]
  const fibClusters = (fibs, tol) => {
    let all = fibs.flatMap(k => k.f.levels.filter(l => l.on).map(l => ({ id: k.id, x: k.x, size: Math.abs(k.a - k.b), dir: Math.sign(k.a - k.b), v: l.v, color: fibColor(k.f, l), price: k.b + (k.a - k.b) * l.v }))).sort((p, q) => p.price - q.price);
    const out = [];
    for (;;) { // หยิบกลุ่มที่มีหลายชุดที่สุดก่อน ถ้าเท่ากันเอากลุ่มที่แคบกว่า
      let best = null;
      for (let i = 0; i < all.length; i++) {
        const near = []; let size = Infinity;
        for (let j = i; j < all.length && all[j].price - all[i].price <= all[i].size * tol; j++) {
          const m = Math.min(size, all[j].size); if (all[j].price - all[i].price > m * tol) continue;
          size = m; near.push(all[j]); const n = new Set(near.map(q => q.id)).size, w = all[j].price - all[i].price;
          if (n < 2 || near.every(q => q.v === 0 || q.v === 1)) continue; // ปลายสวิงเดียวกันชนกันเอง ไม่ใช่ cluster
          if (!best || n > best.n || (n === best.n && w < best.w)) best = { n, w, hits: [...near] };
        }
      }
      if (!best) break;
      const seen = new Set(), hits = best.hits.filter(q => !seen.has(q.id) && seen.add(q.id));
      const same = Math.max(...[1, -1].map(d => hits.filter(q => q.dir === d).length));
      out.push({ n: best.n, same, hits, lo: best.hits[0].price, hi: best.hits.at(-1).price, x: Math.max(...hits.map(q => q.x)) });
      all = all.filter(q => !best.hits.includes(q));
    }
    return out.sort((p, q) => q.hi - p.hi);
  };
  window.FIB.clusters = fibClusters;
  // แถบทองตรงที่ทับกัน + ป้าย "★ จำนวนชุด" ตามด้วยระดับในสีของแต่ละชุด; คนละทิศ = เทาเส้นประ (cluster ไม่ปนทิศ)
  klinecharts.registerOverlay({ name: 'fibCluster', totalStep: 2,
    createPointFigures: ({ bounding, precision, xAxis, yAxis }) => {
      const figs = []; let lastY = -Infinity;
      for (const k of window.FIB.live?.() ?? []) {
        const y0 = yAxis.convertToPixel(k.hi), y1 = yAxis.convertToPixel(k.lo), mid = (y0 + y1) / 2, h = Math.max(7, y1 - y0 + 4), x = Math.max(0, xAxis.convertToPixel(k.x));
        if (mid < -10 || mid > bounding.height + 10 || x > bounding.width) continue;
        const strong = k.same >= 2, color = strong ? '#ffc400' : '#9598a1';
        figs.push({ type: 'rect', ignoreEvent: true, attrs: { x, y: mid - h / 2, width: bounding.width - x, height: h }, styles: { style: 'stroke_fill', color: hexA(color, strong ? Math.min(.75, .25 + .12 * k.n) : .15), borderColor: color, borderSize: strong ? 1 : 1, borderStyle: strong ? 'solid' : 'dashed', borderDashedValue: [4, 4] } });
        if (mid - lastY < 19) continue; // ป้ายซ้อนกันอ่านไม่ออก
        lastY = mid; let right = bounding.width - 6;
        const chip = (t, bg) => { const w = klinecharts.utils.calcTextWidth(t, 11, 'bold') + 10; figs.push({ type: 'text', ignoreEvent: true, attrs: { x: right - w, y: mid, text: t, align: 'left', baseline: 'middle' }, styles: { color: inkOf(bg), backgroundColor: bg, borderColor: '#000000', borderSize: 1, size: 11, weight: 'bold', paddingLeft: 5, paddingRight: 5, paddingTop: 3, paddingBottom: 3, borderRadius: 3 } }); right -= w + 3; };
        [...k.hits].reverse().forEach(q => chip(String(q.v), q.color)); chip(`${strong ? '★' : 'คนละทิศ'} ${k.n} ชุด ${((k.hi + k.lo) / 2).toFixed(precision.price)}`, color);
      }
      return figs;
    } });
  /* ---------- Fixed Range Volume Profile ---------- */
  // กระจายวอลุ่มของแต่ละแท่งลงทุกแถวที่แท่งนั้นวิ่งผ่านตามสัดส่วนราคา; ขึ้น/ลง = สีแท่ง ไม่ใช่แรงซื้อขายจริง
  // Value Area: เริ่มที่ POC แล้วขยายไปฝั่งที่แถวถัดไปวอลุ่มมากกว่า จนครบ va % ของทั้งหมด
  const volumeProfile = (bars, rows, va, tick = 0) => {
    let lo = Infinity, hi = -Infinity; for (const b of bars) { lo = Math.min(lo, b.low); hi = Math.max(hi, b.high); }
    if (!(hi >= lo)) return null;
    const n = tick ? Math.max(1, Math.min(rows, Math.round((hi - lo) / tick))) : hi > lo ? rows : 1, step = (hi - lo) / n || tick || 1;
    const up = Array(n).fill(0), dn = Array(n).fill(0), at = p => Math.max(0, Math.min(n - 1, Math.floor((p - lo) / step)));
    for (const b of bars) {
      const side = b.close >= b.open ? up : dn, i = at(b.low), j = at(b.high), len = b.high - b.low;
      if (i === j || !len) { side[i] += b.volume; continue; }
      for (let k = i; k <= j; k++) side[k] += b.volume * Math.max(0, Math.min(b.high, lo + (k + 1) * step) - Math.max(b.low, lo + k * step)) / len;
    }
    const all = up.map((v, i) => v + dn[i]), total = all.reduce((s, v) => s + v, 0), max = Math.max(...all); if (!total) return null;
    let poc = 0; all.forEach((v, i) => { if (v > all[poc] || (v === all[poc] && Math.abs(i - (n - 1) / 2) < Math.abs(poc - (n - 1) / 2))) poc = i; });
    let a = poc, b = poc, sum = all[poc];
    while (sum < total * va / 100 - total * 1e-9 && (a > 0 || b < n - 1)) { const above = b < n - 1 ? all[b + 1] : -1, below = a > 0 ? all[a - 1] : -1; if (above >= below) { b++; sum += above; } else { a--; sum += below; } }
    return { lo, hi, step, up, dn, all, total, max, iPoc: poc, a, b, poc: lo + (poc + .5) * step, val: lo + a * step, vah: lo + (b + 1) * step };
  };
  window.TA.volumeProfile = volumeProfile;
  const VP_MAKE = { rows: 24, va: 70, width: 30, split: true, ext: false, up: '#0097a7', dn: '#d81b60', poc: '#a020f0' };
  window.VPROF = { make: () => ({ ...VP_MAKE }), of: x => ({ ...VP_MAKE, ...x }), get: () => null }; // get ถูกแทนใน app.js: คืน { p: โปรไฟล์, i0, i1: แท่งแรก/สุดท้ายบนกราฟ }
  klinecharts.registerOverlay({ ...base, needDefaultYAxisFigure: false, name: 'volumeProfile', totalStep: 3,
    createPointFigures: ({ overlay, coordinates: c, bounding, precision, barSpace, xAxis, yAxis }) => {
      if (c.length < 2) return [];
      const f = VPROF.of(overlay.extendData), g = VPROF.get(overlay), half = barSpace.bar / 2, grey = isLight() ? '#5d606b' : '#9598a1';
      const edge = (x, y0, y1) => ({ type: 'line', attrs: { coordinates: [{ x, y: y0 }, { x, y: y1 }] }, styles: { style: 'dashed', dashedValue: [3, 3], color: grey, size: 1 } });
      const cx = c.map(k => k.x); if (!g) return [edge(Math.min(...cx) - half, 0, bounding.height), edge(Math.max(...cx) + half, 0, bounding.height)];
      const { p } = g, Y = v => yAxis.convertToPixel(v), x0 = xAxis.convertToPixel(g.i0) - half, x1 = Math.max(xAxis.convertToPixel(g.i1), ...cx) + half, span = x1 - x0, wide = Math.max(span * f.width / 100, Math.min(span, 60)), top = Y(p.lo + p.step * p.all.length), bottom = Y(p.lo);
      const rect = (x, y, width, height, color, ignoreEvent) => ({ type: 'rect', ignoreEvent, attrs: { x, y, width, height }, styles: { style: 'fill', color, borderColor: color, borderSize: 0 } });
      const figs = [rect(x0, top, span, Math.max(1, bottom - top), hexA(grey, .08), true), edge(x0, top, bottom), edge(x1, top, bottom)];
      p.all.forEach((v, i) => {
        const y = Y(p.lo + (i + 1) * p.step), h = Y(p.lo + i * p.step) - y, gap = h >= 4 ? 1 : 0; if (!v || y > bounding.height || y + h < 0) return;
        const alpha = i >= p.a && i <= p.b ? .72 : .3, u = (f.split ? p.up[i] : v) / p.max * wide, d = f.split ? p.dn[i] / p.max * wide : 0;
        if (u) figs.push(rect(x0, y, u, Math.max(.5, h - gap), hexA(f.up, alpha))); if (d) figs.push(rect(x0 + u, y, d, Math.max(.5, h - gap), hexA(f.dn, alpha)));
      });
      const end = f.ext ? Math.max(x1, bounding.width) : x1, used = [];
      for (const [name, v, color] of [['POC', p.poc, f.poc], ['VAH', p.vah, grey], ['VAL', p.val, grey]]) {
        const y = Y(v), main = name === 'POC', t = `${name} ${v.toFixed(precision.price)}`;
        figs.push({ type: 'line', attrs: { coordinates: [{ x: x0, y }, { x: end, y }] }, styles: { style: main ? 'solid' : 'dashed', dashedValue: [6, 4], color, size: main ? 2 : 1 } });
        if (used.some(q => Math.abs(q - y) < 17)) continue; // ป้ายซ้อนกันอ่านไม่ออก: POC มาก่อน
        used.push(y); const x = Math.min(x1 + 4, bounding.width - klinecharts.utils.calcTextWidth(t, 11, 'bold') - 12); if (x < x0) continue;
        figs.push({ type: 'text', ignoreEvent: true, attrs: { x, y, text: t, align: 'left', baseline: 'middle' }, styles: { color: inkOf(color), backgroundColor: color, borderColor: color, size: 11, weight: 'bold', paddingLeft: 4, paddingRight: 4, paddingTop: 2, paddingBottom: 2, borderRadius: 3 } });
      }
      return figs;
    } });
  klinecharts.registerOverlay({ ...base, name: 'measure', totalStep: 3,
    createPointFigures: ({ overlay, coordinates: c, precision, barSpace }) => {
      if (c.length < 2) return [];
      const [a, b] = overlay.points, diff = b.value - a.value, color = diff >= 0 ? C.blue : C.red;
      const bars = Math.round((c[1].x - c[0].x) / barSpace.bar);
      const label = `${diff.toFixed(precision.price)} (${(diff / a.value * 100).toFixed(2)}%)  ${bars} แท่ง`;
      const up = c[1].y < c[0].y;
      return [box(c[0], c[1], color), text((c[0].x + c[1].x) / 2, c[1].y + (up ? -6 : 6), label, color, up ? 'bottom' : 'top')];
    } });
  // จุดที่ 1 = เข้า, 2 = Take Profit, 3 = Stop Loss
  klinecharts.registerOverlay({ ...base, name: 'riskReward', totalStep: 4,
    createPointFigures: ({ overlay, coordinates: c, precision }) => {
      if (c.length < 2) return [];
      const p = overlay.points, f = v => v.toFixed(precision.price), right = Math.max(...c.slice(1).map(k => k.x));
      const x = Math.min(c[0].x, ...c.slice(1).map(k => k.x)), end = Math.max(right, c[0].x), mid = (x + end) / 2;
      const out = [box({ x, y: c[0].y }, { x: end, y: c[1].y }, C.green),
        text(mid, c[1].y, `TP ${f(p[1].value)} (${((p[1].value / p[0].value - 1) * 100).toFixed(2)}%)`, C.green, c[1].y < c[0].y ? 'bottom' : 'top')];
      if (c.length > 2) {
        const risk = Math.abs(p[0].value - p[2].value), rr = risk ? Math.abs(p[1].value - p[0].value) / risk : 0;
        out.push(box({ x, y: c[0].y }, { x: end, y: c[2].y }, C.red),
          text(mid, c[2].y, `SL ${f(p[2].value)} (${((p[2].value / p[0].value - 1) * 100).toFixed(2)}%)`, C.red, c[2].y < c[0].y ? 'bottom' : 'top'),
          text(mid, c[0].y, `R:R ${rr.toFixed(2)}`, C.grey, 'middle'));
      }
      return out;
    } });
  klinecharts.registerOverlay({ ...base, name: 'note', totalStep: 2,
    createPointFigures: ({ overlay, coordinates: c }) => [{ type: 'text',
      attrs: { x: c[0].x, y: c[0].y - 8, text: overlay.extendData || 'ข้อความ', align: 'left', baseline: 'bottom' },
      styles: { color: '#fff', backgroundColor: colorOf(overlay), borderColor: colorOf(overlay), size: 13, paddingLeft: 6, paddingRight: 6, paddingTop: 4, paddingBottom: 4, borderRadius: 3 } }] });
})();
