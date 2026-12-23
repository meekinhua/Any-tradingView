'use strict';
/* เครื่องมือวาดชุดเต็ม: ตัววาด (OVER), รายการในเมนู (GROUPS), เส้นที่ลากอิสระ, คัดลอก/วาง, รายการเส้น
   ตัวแปรของ app.js (chart, state, drawings, edit, ...) ถูกเรียกตอนใช้งานเท่านั้น ไฟล์นี้จึงโหลดก่อนได้ */
const DRAW = (() => {
  const GREY = '#787b86', RED = '#ef5350', GREEN = '#26a69a', BLUE = '#2962ff', INF = Infinity, errs = [];
  const al = (c, a) => c.slice(0, 7) + Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, '0');
  const P = (x, y) => ({ x, y }), mix = (a, b, t) => P(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t), plus = (a, b, k = 1) => P(a.x + b.x * k, a.y + b.y * k), dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const yOn = (a, b, x) => a.x === b.x ? b.y : a.y + (b.y - a.y) * (x - a.x) / (b.x - a.x);
  // ช่วง t0..t1 ของเส้น a→b (0 = a, 1 = b, ไม่จำกัดได้) เฉพาะส่วนที่อยู่ในจอ
  const clip = (a, b, t0, t1, W, H) => {
    const dx = b.x - a.x, dy = b.y - a.y, M = 40; if (!dx && !dy) return null;
    for (const [p, q] of [[-dx, a.x + M], [dx, W + M - a.x], [-dy, a.y + M], [dy, H + M - a.y]]) {
      if (!p) { if (q < 0) return null; continue; } const r = q / p; if (p < 0) t0 = Math.max(t0, r); else t1 = Math.min(t1, r); if (t0 > t1) return null;
    }
    return [mix(a, b, t0), mix(a, b, t1)];
  };
  const arcPts = (o, rx, ry, a0, a1, n = 48) => Array.from({ length: n + 1 }, (_, i) => { const a = a0 + (a1 - a0) * i / n; return P(o.x + rx * Math.cos(a), o.y + ry * Math.sin(a)); });
  const bez = (ps, n = 40) => Array.from({ length: n + 1 }, (_, i) => { let q = ps; while (q.length > 1) q = q.slice(1).map((b, k) => mix(q[k], b, i / n)); return q[0]; });
  const line = (coordinates, st, ignoreEvent = false) => ({ type: 'line', ignoreEvent, attrs: { coordinates }, styles: { style: 'solid', color: GREY, size: 1, dashedValue: [6, 4], ...st } });
  const dash = (cs, color = GREY) => line(cs, { style: 'dashed', color }, true);
  const area = (coordinates, color, ignoreEvent = true) => ({ type: 'polygon', ignoreEvent, attrs: { coordinates }, styles: { style: 'fill', color } });
  const ink = bg => { const [r, g, b] = [1, 3, 5].map(i => parseInt(bg.slice(i, i + 2), 16)); return r * .299 + g * .587 + b * .114 > 150 ? '#000000' : '#ffffff'; };
  const wide = (t, size = 12, w = 'normal') => klinecharts.utils.calcTextWidth(t, size, w);
  const say = (x, y, text, color, { align = 'left', baseline = 'bottom', size = 11, weight = 'normal' } = {}) => ({ type: 'text', ignoreEvent: true, attrs: { x, y, text: String(text), align, baseline },
    styles: { color, backgroundColor: 'transparent', borderColor: 'transparent', size, weight, paddingLeft: 3, paddingRight: 3, paddingTop: 2, paddingBottom: 2 } });
  // กล่องข้อความหลายบรรทัด at = จุดกลางล่าง / กลางบน / มุมซ้ายบน
  const card = (x, y, t, bg, { at = 'bottom', size = 12, ignore = true } = {}) => {
    const rows = String(t).split('\n'), h = size + 5, w = Math.max(...rows.map(r => wide(r, size))) + 14, H = rows.length * h + 8, X = at === 'left' ? x : x - w / 2, Y = at === 'bottom' ? y - H : at === 'middle' ? y - H / 2 : y;
    return [{ type: 'rect', ignoreEvent: ignore, attrs: { x: X, y: Y, width: w, height: H }, styles: { style: 'fill', color: bg, borderColor: bg, borderSize: 0, borderRadius: 4 } },
      ...rows.map((r, i) => say(X + 4, Y + 4 + h * i + h / 2, r, ink(bg), { size, baseline: 'middle' }))];
  };
  const head = (a, b, color, n = 12) => { const d = dist(a, b) || 1, u = P((b.x - a.x) / d, (b.y - a.y) / d), q = plus(b, u, -n); return area([b, P(q.x - u.y * n * .45, q.y + u.x * n * .45), P(q.x + u.y * n * .45, q.y - u.x * n * .45)], color, false); };
  const span = ms => { const m = Math.round(Math.abs(ms) / 6e4), d = Math.floor(m / 1440), h = Math.floor(m % 1440 / 60), k = m % 60; return [d && d + ' วัน', h && h + ' ชม.', k && k + ' นาที'].filter(Boolean).slice(0, 2).join(' ') || '0'; };
  const theme = () => typeof isLight === 'function' && isLight() || document.documentElement.dataset.theme === 'light' ? '#131722' : '#d1d4dc';
  const bars = () => chart.getDataList();
  const env = ({ overlay: o, coordinates: c, bounding: b, precision, barSpace, xAxis, yAxis }) => {
    const l = o.styles?.line ?? {}, x = typeof o.extendData === 'string' ? { t: o.extendData } : o.extendData ?? {}, color = l.color ?? BLUE, W = b.width, H = b.height;
    const pen = { color, size: l.size ?? 2, style: l.style ?? 'solid', dashedValue: l.dashedValue ?? [6, 4] }, f = v => v.toFixed(precision.price), I = px => Math.round(xAxis.convertFromPixel(px));
    const e = { o, c, p: o.points, x, W, H, color, pen, f, I, X: i => xAxis.convertToPixel(i), Y: v => yAxis.convertToPixel(v), V: y => yAxis.convertFromPixel(y), bar: barSpace.bar, bg: x.bg ?? color, tick: 10 ** -precision.price };
    e.run = (a, b2, t0 = 0, t1 = 1, st = pen, ig) => { const q = t0 === 0 && t1 === 1 ? [a, b2] : clip(a, b2, t0, t1, W, H); return q ? [line(q, st, ig)] : []; };
    e.ext = (a, b2, st, ig) => e.run(a, b2, x.l ? -INF : 0, x.r ? INF : 1, st, ig); // l, r = ยืดซ้าย/ขวา (นับตามทิศที่ลาก)
    e.fill = (cs, k = .15, ig = true) => x.fill === false ? [] : [area(cs, al(e.bg, k), ig)];
    e.words = (px, y, opt) => x.t ? [...x.t.split('\n')].reverse().map((t, i) => say(px, y - i * 16, t, color, { align: 'center', size: 13, ...opt })) : [];
    e.ms = (a, b2) => { const L = bars(), t = i => i >= 0 && i < L.length ? L[i].timestamp : (i < 0 ? L[0].timestamp : L.at(-1).timestamp) + (i < 0 ? i : i - L.length + 1) * TF[state.tf][1]; return t(I(b2.x)) - t(I(a.x)); };
    return e;
  };

  /* ---------- ตัววาด: ชื่อ → [จำนวนจุด, ฟังก์ชัน(e) → รูป, ตัวเลือก] ---------- */
  const OVER = {}, over = (name, n, draw, opt = {}) => { OVER[name] = { n, ...opt }; klinecharts.registerOverlay({
    name, totalStep: (opt.free ? 1 : n) + 1, needDefaultPointFigure: opt.dots !== false, needDefaultXAxisFigure: !opt.free && opt.axis !== false, needDefaultYAxisFigure: !opt.free && opt.axis !== false,
    createPointFigures: a => { try { const e = env(a), c = a.coordinates; return c.length < (opt.free ? 1 : n) ? c.length > 1 ? [line(c, e.pen)] : [] : [draw(e)].flat(Infinity).filter(Boolean); } catch (x) { if (errs.length < 20) errs.push(`${name}: ${x.message}`); return []; } },
    performEventMoveForDrawing: snap }); };
  // กด Shift ค้างตอนลากเส้น = ล็อกมุมที่ 0, 45, 90 องศา
  let shift = false;
  function snap({ points, performPointIndex: i, performPoint: q }) {
    if (!shift || !i || !activeDraw) return; const paneId = chart.getOverlayById(activeDraw.id)?.paneId ?? 'candle_pane', a = points[i - 1];
    const [A, B] = chart.convertToPixel([a, q].map(k => ({ dataIndex: k.dataIndex, value: k.value })), { paneId }), dx = B.x - A.x, dy = B.y - A.y, r = Math.abs(dy) / (Math.abs(dx) || 1e-9);
    if (r < .414) q.value = a.value; else if (r > 2.414) { q.dataIndex = a.dataIndex; q.timestamp = a.timestamp; } else q.value = chart.convertFromPixel([P(B.x, A.y + Math.sign(dy) * Math.abs(dx))], { paneId })[0].value;
  }
  const LINE = { text: 1, ext: 1 };
  over('segment', 2, e => [e.ext(...e.c), e.words((e.c[0].x + e.c[1].x) / 2, (e.c[0].y + e.c[1].y) / 2 - 4)], LINE);
  over('rayLine', 2, e => [e.run(...e.c, 0, INF), e.words(e.c[1].x, e.c[1].y - 4)], { text: 1 });
  over('straightLine', 2, e => [e.run(...e.c, -INF, INF), e.words((e.c[0].x + e.c[1].x) / 2, (e.c[0].y + e.c[1].y) / 2 - 4)], { text: 1 });
  over('arrow', 2, e => [e.run(...e.c), head(...e.c, e.color, 8 + e.pen.size * 3), e.words((e.c[0].x + e.c[1].x) / 2, (e.c[0].y + e.c[1].y) / 2 - 4)], { text: 1 });
  const stats = (e, a = 0, b = 1) => { const d = e.p[b].value - e.p[a].value; return { d, pct: `${d >= 0 ? '+' : ''}${(d / e.p[a].value * 100).toFixed(2)}%`, n: e.I(e.c[b].x) - e.I(e.c[a].x), t: span(e.ms(e.c[a], e.c[b])) }; };
  const deg = (a, b) => Math.atan2(a.y - b.y, b.x - a.x) * 180 / Math.PI;
  over('infoLine', 2, e => { const s = stats(e), [a, b] = e.c; return [e.ext(a, b), card(b.x + 12, b.y + 8, `${s.d >= 0 ? '+' : ''}${e.f(s.d)} (${s.pct})\n${s.n} แท่ง · ${s.t}\nมุม ${deg(a, b).toFixed(1)}°`, '#363a45', { at: 'left' })]; }, { ext: 1 });
  over('angleLine', 2, e => { const [a, b] = e.c, d = deg(a, b); return [e.ext(a, b), dash([a, P(a.x + 60, a.y)], e.color), dash(arcPts(a, 36, 36, 0, -d * Math.PI / 180), e.color), say(a.x + 42, a.y + (d >= 0 ? -4 : 18), d.toFixed(1) + '°', e.color, { size: 12, weight: 'bold' })]; }, { ext: 1 });
  over('hRay', 1, e => [line([e.c[0], P(Math.max(e.W, e.c[0].x), e.c[0].y)], e.pen), e.words(e.c[0].x + 4, e.c[0].y - 2, { align: 'left' })], { text: 1 });
  over('crossLine', 1, e => [line([P(0, e.c[0].y), P(e.W, e.c[0].y)], e.pen), line([P(e.c[0].x, 0), P(e.c[0].x, e.H)], e.pen)]);
  /* ช่องราคา */
  const band = (e, a, b, c, d, mid = true) => { const q = [clip(a, b, e.x.l ? -INF : 0, e.x.r ? INF : 1, e.W, e.H) ?? [a, b], clip(c, d, e.x.l ? -INF : 0, e.x.r ? INF : 1, e.W, e.H) ?? [c, d]]; return [e.fill([...q[0], ...q[1].slice().reverse()]), line(q[0], e.pen), line(q[1], e.pen), mid ? e.ext(mix(a, c, .5), mix(b, d, .5), { color: e.color, size: 1, style: 'dashed' }) : []]; };
  over('channel', 3, e => { const [a, b, q] = e.c, up = P(0, q.y - yOn(a, b, q.x)); return band(e, a, b, plus(a, up), plus(b, up)); }, { fill: 1, ext: 1 });
  over('flatChannel', 3, e => { const [a, b, q] = e.c; return band(e, a, b, P(a.x, q.y), P(b.x, q.y), false); }, { fill: 1, ext: 1 });
  over('disjointChannel', 3, e => { const [a, b, q] = e.c; return band(e, a, b, P(a.x, q.y + b.y - a.y), P(b.x, q.y), false); }, { fill: 1, ext: 1 });
  const regress = (L, i, j) => { // เส้นตรงที่ใกล้ราคาปิดที่สุด (least squares) ± 2 ส่วนเบี่ยงเบน
    const v = L.slice(i, j + 1).map(b => b.close), n = v.length; if (n < 2) return null; const mx = (n - 1) / 2, my = v.reduce((s, y) => s + y, 0) / n; let sxy = 0, sxx = 0, syy = 0;
    v.forEach((y, k) => { sxy += (k - mx) * (y - my); sxx += (k - mx) ** 2; syy += (y - my) ** 2; }); const k = sxy / sxx, a = my - k * mx;
    return { a, b: a + k * (n - 1), sd: Math.sqrt(v.reduce((s, y, q) => s + (y - a - k * q) ** 2, 0) / n), r: syy ? sxy / Math.sqrt(sxx * syy) : 0 };
  };
  over('regression', 2, e => { const L = bars(), [i, j] = [e.I(e.c[0].x), e.I(e.c[1].x)].sort((a, b) => a - b).map(k => Math.max(0, Math.min(L.length - 1, k))), g = regress(L, i, j); if (!g) return [line(e.c, e.pen)];
    const at = (v0, v1) => [P(e.X(i), e.Y(v0)), P(e.X(j), e.Y(v1))], hi = at(g.a + 2 * g.sd, g.b + 2 * g.sd), mid = at(g.a, g.b), lo = at(g.a - 2 * g.sd, g.b - 2 * g.sd);
    return [e.fill([...hi, ...mid.slice().reverse()], .14), e.x.fill === false ? [] : area([...mid, ...lo.slice().reverse()], al(RED, .12)), e.ext(...hi), e.ext(...lo), e.ext(...mid, { color: RED, size: 1, style: 'dashed' }), say(lo[0].x, lo[0].y + 18, 'R ' + g.r.toFixed(2), e.color)]; }, { fill: 1, ext: 1 });
  /* Pitchfork */
  const fork = org => e => { const [a, b, q] = e.c, o = org(a, b), m = mix(b, q, .5), v = plus(m, o, -1), half = plus(q, m, -1), ray = k => clip(plus(m, half, k), plus(plus(m, half, k), v), 0, INF, e.W, e.H);
    const at = [-1, -.5, 0, .5, 1].map(k => ray(k)); return [at[0] && at[4] ? e.fill([...at[0], ...at[4].slice().reverse()], .1) : [], e.run(o, m, 0, INF, { ...e.pen, color: RED }), line([b, q], e.pen), o === a ? [] : dash([a, b]),
      at.map((s, i) => s && i !== 2 && line(s, i % 2 ? { ...e.pen, size: 1, style: 'dashed' } : e.pen))]; };
  over('pitchfork', 3, fork(a => a), { fill: 1 }); over('schiff', 3, fork((a, b) => P(a.x, (a.y + b.y) / 2)), { fill: 1 }); over('modSchiff', 3, fork((a, b) => mix(a, b, .5)), { fill: 1 });
  /* Fibonacci: ระดับและสีใช้หน้าต่างตั้งค่าเดียวกับ Fib retracement */
  const rows = e => { const f = FIB.of(e.x); return f.levels.filter(l => l.on).sort((a, b) => a.v - b.v).map((l, i, all) => { const z = FIB.zone(f, l); return { v: l.v, color: FIB.color(f, l), zone: f.fill && f.alpha && i ? al(z.color, z.alpha) : null, prev: all[i - 1]?.v }; }); };
  const fib = (name, n, draw, lv) => over(name, n, draw, { fib: lv });
  fib('fibExt', 3, e => { const [a, b, q] = e.c, dv = e.p[1].value - e.p[0].value, x0 = Math.min(b.x, q.x), Y = v => q.y + (b.y - a.y) * v; return [rows(e).map(r => [r.zone && area([P(x0, Y(r.prev)), P(e.W, Y(r.prev)), P(e.W, Y(r.v)), P(x0, Y(r.v))], r.zone), line([P(x0, Y(r.v)), P(e.W, Y(r.v))], { color: r.color, size: e.pen.size }), say(x0, Y(r.v), `${r.v} (${e.f(e.p[2].value + dv * r.v)})`, r.color)]), dash(e.c)]; }, [0, .236, .382, .5, .618, .786, 1, 1.272, 1.618, 2.618, 4.236]);
  fib('fibChannel', 3, e => { const [a, b, q] = e.c, d = q.y - yOn(a, b, q.x), at = v => clip(P(a.x, a.y + d * v), P(b.x, b.y + d * v), 0, INF, e.W, e.H); return rows(e).map(r => { const s = at(r.v), z = r.zone && at(r.prev); return s && [z && area([...z, ...s.slice().reverse()], r.zone), line(s, { color: r.color, size: e.pen.size }), say(a.x, a.y + d * r.v, r.v, r.color, { align: 'right', baseline: 'middle' })]; }); }, [0, .25, .382, .5, .618, .75, 1, 1.618, 2.618]);
  const vert = (e, x, t, color, size = 1) => x < -5 || x > e.W + 5 ? [] : [line([P(x, 0), P(x, e.H)], { color, size, style: e.pen.style, dashedValue: e.pen.dashedValue }), say(x + 2, e.H - 4, t, color)];
  fib('fibTime', 2, e => { const u = e.c[1].x - e.c[0].x; return [rows(e).map(r => vert(e, e.c[0].x + u * r.v, r.v, r.color, e.pen.size)), dash(e.c)]; }, [0, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89]);
  fib('fibTrendTime', 3, e => { const u = e.c[1].x - e.c[0].x; return [rows(e).map(r => vert(e, e.c[2].x + u * r.v, r.v, r.color, e.pen.size)), dash(e.c)]; }, [0, .382, .5, .618, 1, 1.382, 1.618, 2, 2.618]);
  const UNIT = [0, .25, .382, .5, .618, .75, 1];
  fib('fibFan', 2, e => { const [a, b] = e.c; return [rows(e).map(r => [P(b.x, a.y + (b.y - a.y) * r.v), P(a.x + (b.x - a.x) * r.v, b.y)].map((q, i) => [e.run(a, q, 0, INF, { color: r.color, size: e.pen.size }), say(q.x, q.y, r.v, r.color, i ? { align: 'center', baseline: b.y < a.y ? 'bottom' : 'top' } : { baseline: 'middle' })])), dash([a, P(a.x, b.y), b, P(b.x, a.y), a])]; }, UNIT);
  const ring = (e, o, rx, ry, a0, a1, labels) => rows(e).map(r => r.v > 0 && [r.zone && area([...arcPts(o, rx * r.v, ry * r.v, a0, a1), ...arcPts(o, rx * r.prev, ry * r.prev, a1, a0)], r.zone), line(arcPts(o, rx * r.v, ry * r.v, a0, a1, 64), { color: r.color, size: e.pen.size }), say(...labels(r.v), r.v, r.color, { align: 'center' })]);
  fib('fibCircles', 2, e => { const [a, b] = e.c, o = mix(a, b, .5), rx = Math.abs(b.x - a.x) / 2 * Math.SQRT2, ry = Math.abs(b.y - a.y) / 2 * Math.SQRT2; return [ring(e, o, rx, ry, 0, 2 * Math.PI, v => [o.x, o.y + ry * v]), dash([a, b])]; }, [.236, .382, .5, .618, .786, 1, 1.618, 2.618]);
  fib('fibArcs', 2, e => { const [a, b] = e.c, R = dist(a, b), dn = b.y > a.y; return [ring(e, a, R, R, dn ? 0 : -Math.PI, dn ? Math.PI : 0, v => [a.x, a.y + (dn ? 1 : -1) * R * v]), dash([a, b])]; }, [.236, .382, .5, .618, .786, 1, 1.618, 2.618]);
  fib('fibWedge', 3, e => { const [a, b, q] = e.c, R = dist(a, b), g = k => Math.atan2(k.y - a.y, k.x - a.x), a0 = g(b); let a1 = g(q); while (a1 - a0 > Math.PI) a1 -= 2 * Math.PI; while (a1 - a0 < -Math.PI) a1 += 2 * Math.PI; const far = k => P(a.x + R * Math.cos(k), a.y + R * Math.sin(k)); return [line([a, far(a0)], e.pen), line([a, far(a1)], e.pen), ring(e, a, R, R, a0, a1, v => { const k = (a0 + a1) / 2; return [a.x + R * v * Math.cos(k), a.y + R * v * Math.sin(k)]; })]; }, [.236, .382, .5, .618, .786, 1]);
  fib('pitchfan', 3, e => { const [a, b, q] = e.c, m = mix(b, q, .5); return [e.run(a, m, 0, INF, { ...e.pen, color: RED }), dash([b, q]), rows(e).map(r => r.v && [1, -1].map(s => { const k = plus(m, plus(q, m, -1), r.v * s); return [e.run(a, k, 0, INF, { color: r.color, size: e.pen.size }), say(k.x, k.y, r.v, r.color)]; }))]; }, [.25, .382, .5, .618, .75, 1]);
  over('fibSpiral', 2, e => { const [a, b] = e.c, R = dist(a, b), g = Math.atan2(b.y - a.y, b.x - a.x), k = 2 * Math.log((1 + Math.sqrt(5)) / 2) / Math.PI, cs = []; if (!R) return []; for (let t = -6 * Math.PI; t <= 5 * Math.PI; t += .1) { const r = R * Math.exp(k * t); if (r > 6 * (e.W + e.H)) break; cs.push(P(a.x + r * Math.cos(g + t), a.y + r * Math.sin(g + t))); } return [line(cs, e.pen), dash([a, b])]; });
  /* Gann */
  const GANN = [[1, 8], [1, 4], [1, 3], [1, 2], [1, 1], [2, 1], [3, 1], [4, 1], [8, 1]];
  over('gannBox', 2, e => { const [a, b] = e.c; return [e.fill([a, P(b.x, a.y), b, P(a.x, b.y)], .07), UNIT.map(v => { const x = a.x + (b.x - a.x) * v, y = a.y + (b.y - a.y) * v, st = { ...e.pen, size: v % 1 ? 1 : e.pen.size }; return [line([P(a.x, y), P(b.x, y)], st), line([P(x, a.y), P(x, b.y)], st), say(Math.min(a.x, b.x) - 2, y, v, e.color, { align: 'right', baseline: 'middle' }), say(x, Math.max(a.y, b.y) + 2, v, e.color, { align: 'center', baseline: 'top' })]; })]; }, { fill: 1 });
  over('gannSquare', 2, e => { const [a, b] = e.c, w = b.x - a.x, h = b.y - a.y, thin = { ...e.pen, size: 1 }; return [e.fill([a, P(b.x, a.y), b, P(a.x, b.y)], .07), [0, 1, 2, 3, 4, 5].map(i => [line([P(a.x, a.y + h * i / 5), P(b.x, a.y + h * i / 5)], thin), line([P(a.x + w * i / 5, a.y), P(a.x + w * i / 5, b.y)], thin), i ? line(arcPts(a, w * i / 5, h * i / 5, 0, Math.PI / 2, 24), thin) : []]), GANN.map(([n, d]) => line([a, n <= d ? P(b.x, a.y + h * n / d) : P(a.x + w * d / n, b.y)], thin, true))]; }, { fill: 1 });
  over('gannFan', 2, e => { const [a, b] = e.c, w = b.x - a.x, h = b.y - a.y; return GANN.map(([n, d]) => { const q = n <= d ? P(b.x, a.y + h * n / d) : P(a.x + w * d / n, b.y); return [e.run(a, q, 0, INF, { ...e.pen, size: n === d ? e.pen.size + 1 : 1 }), say(q.x, q.y, `${n}/${d}`, e.color, { baseline: 'middle' })]; }); });
  /* รูปแบบราคา */
  const names = (e, t) => t.map((n, i) => { const c = e.c, up = i ? c[i].y < c[i - 1].y : c[1].y > c[0].y; return n && card(c[i].x, c[i].y + (up ? -6 : 6), n, e.color, { at: up ? 'bottom' : 'top' }); });
  const len = (e, i, j) => Math.abs(e.p[i].value - e.p[j].value), ratio = (e, i, j, top, bottom) => { const d = len(e, ...bottom), m = mix(e.c[i], e.c[j], .5); return [dash([e.c[i], e.c[j]], e.color), d && card(m.x, m.y, (len(e, ...top) / d).toFixed(3), '#363a45', { at: 'middle', size: 11 })]; };
  const PAT = { fill: 1 };
  over('xabcd', 5, e => [e.fill(e.c.slice(0, 3)), e.fill(e.c.slice(2)), line(e.c, e.pen), ratio(e, 0, 2, [1, 2], [0, 1]), ratio(e, 1, 3, [2, 3], [1, 2]), ratio(e, 2, 4, [3, 4], [2, 3]), ratio(e, 0, 4, [1, 4], [0, 1]), names(e, ['X', 'A', 'B', 'C', 'D'])], PAT);
  over('cypher', 5, e => [e.fill(e.c.slice(0, 3)), e.fill(e.c.slice(2)), line(e.c, e.pen), ratio(e, 0, 2, [1, 2], [0, 1]), ratio(e, 1, 3, [0, 3], [0, 1]), ratio(e, 0, 4, [3, 4], [0, 3]), names(e, ['X', 'A', 'B', 'C', 'D'])], PAT);
  over('abcd', 4, e => [line(e.c, e.pen), ratio(e, 0, 2, [1, 2], [0, 1]), ratio(e, 1, 3, [2, 3], [1, 2]), names(e, ['A', 'B', 'C', 'D'])]);
  over('threeDrives', 7, e => [line(e.c, e.pen), ratio(e, 1, 3, [2, 3], [1, 2]), ratio(e, 3, 5, [4, 5], [3, 4]), names(e, ['', '1', '', '2', '', '3', ''])]);
  over('headShoulders', 7, e => { const c = e.c, n = x => P(x, yOn(c[2], c[4], x)); return [[[0, 1, 2], [2, 3, 4], [4, 5, 6]].map(t => e.fill(t.map(i => c[i]))), line(c, e.pen), line([n(c[0].x), n(c[6].x)], { ...e.pen, style: 'dashed' }), names(e, ['', 'ไหล่ซ้าย', '', 'หัว', '', 'ไหล่ขวา', ''])]; }, PAT);
  over('trianglePattern', 4, e => { const [a, b, q, d] = e.c, m1 = (q.y - a.y) / (q.x - a.x || 1e-9), m2 = (d.y - b.y) / (d.x - b.x || 1e-9), x = (b.y - a.y + m1 * a.x - m2 * b.x) / (m1 - m2 || 1e-9), end = Number.isFinite(x) && x > Math.max(q.x, d.x) && x < d.x + 4 * Math.abs(d.x - a.x) ? x : Math.max(q.x, d.x), top = P(end, yOn(a, q, end)), low = P(end, yOn(b, d, end)); return [e.fill([a, top, low, b]), line(e.c, e.pen), line([a, top], { ...e.pen, style: 'dashed' }), line([b, low], { ...e.pen, style: 'dashed' }), names(e, ['A', 'B', 'C', 'D'])]; }, PAT);
  for (const [n, t] of Object.entries({ elliott5: '0 1 2 3 4 5', elliott3: '0 A B C', elliottTri: '0 A B C D E', elliottWxy: '0 W X Y', elliottWxyxz: '0 W X Y X Z' })) { const k = t.split(' '); over(n, k.length, e => [line(e.c, e.pen), names(e, k.map((s, i) => i ? `(${s})` : '0'))]); }
  over('cyclicLines', 2, e => { const u = Math.abs(e.c[1].x - e.c[0].x); if (u < 2) return []; const out = []; for (let x = e.c[0].x, i = 0; i < 500 && x <= e.W && x >= 0 - 1e5; x += u, i++) if (x >= 0) out.push(line([P(x, 0), P(x, e.H)], e.pen)); return out; });
  over('timeCycles', 2, e => { const u = Math.abs(e.c[1].x - e.c[0].x), y = e.c[0].y; if (u < 4) return []; const out = []; for (let x = Math.min(e.c[0].x, e.c[1].x), i = 0; i < 300 && x <= e.W; x += u, i++) if (x + u >= 0) { const cs = arcPts(P(x + u / 2, y), u / 2, u / 2, -Math.PI, 0, 32); out.push(e.fill(cs, .1), line(cs, e.pen)); } return out; }, { fill: 1 });
  over('sineLine', 2, e => { const [a, b] = e.c, u = b.x - a.x, m = (a.y + b.y) / 2, h = (a.y - b.y) / 2; if (Math.abs(u) < 2) return []; const cs = []; for (let x = 0; x <= e.W; x += 3) cs.push(P(x, m + h * Math.cos(Math.PI * (x - a.x) / u))); return line(cs, e.pen); });
  /* คาดการณ์และวัด */
  over('forecast', 2, e => { const [a, b] = e.c, s = stats(e), up = s.d >= 0, L = bars(), i = e.I(a.x), j = Math.min(e.I(b.x), L.length - 1), hit = L.slice(Math.max(i + 1, 0), j + 1).some(k => up ? k.high >= e.p[1].value : k.low <= e.p[1].value), over_ = e.I(b.x) < L.length - 1, col = hit ? GREEN : over_ ? RED : e.color;
    return [line(bez([a, P((a.x + b.x) / 2, a.y), b]), { ...e.pen, style: 'dashed' }), head(P((a.x + b.x) / 2, a.y), b, e.color), card(a.x, a.y + (up ? 8 : -8), e.f(e.p[0].value), '#363a45', { at: up ? 'top' : 'bottom' }), card(b.x, b.y + (up ? -8 : 8), `${e.f(e.p[1].value)} (${s.pct})\n${s.n} แท่ง · ${s.t}${hit ? '\n✓ ถึงเป้าแล้ว' : over_ ? '\n✗ หมดเวลา ไม่ถึงเป้า' : ''}`, col, { at: up ? 'bottom' : 'top' })]; });
  const stick = (e, x, b, w, up, dn) => { const c = b.close >= b.open ? up : dn, y = [b.open, b.close].map(e.Y).sort((p, q) => p - q); return [line([P(x, e.Y(b.high)), P(x, e.Y(b.low))], { color: c }), area([P(x - w, y[0]), P(x + w, y[0]), P(x + w, Math.max(y[1], y[0] + 1)), P(x - w, Math.max(y[1], y[0] + 1))], c, false)]; };
  over('barsPattern', 3, e => { const L = bars(), [i, j] = [e.I(e.c[0].x), e.I(e.c[1].x)].sort((a, b) => a - b).map(k => Math.max(0, Math.min(L.length - 1, k))), at = e.I(e.c[2].x), d = e.p[2].value - (L[i]?.open ?? 0); return [e.fill([P(e.c[0].x, 0), P(e.c[1].x, 0), P(e.c[1].x, e.H), P(e.c[0].x, e.H)], .06), L.slice(i, Math.min(j + 1, i + 600)).map((b, k) => stick(e, e.X(at + k), { open: b.open + d, close: b.close + d, high: b.high + d, low: b.low + d }, e.bar * .35, al(e.color, .8), al(e.color, .45)))]; }, { fill: 1 });
  let vwapMemo = new Map();
  const vwapOf = (id, t) => { const L = bars(), key = [t, L.length, L[0]?.timestamp, L.at(-1)?.close, L.at(-1)?.volume].join(), m = vwapMemo.get(id); if (m?.key === key) return m; let i = L.findIndex(b => b.timestamp >= t), pv = 0, vv = 0, p2 = 0; const v = [], sd = [], from = i; if (i < 0) return { v, sd, from: 0 }; for (; i < L.length; i++) { const b = L[i], q = (b.high + b.low + b.close) / 3, w = b.volume || 1; pv += q * w; vv += w; p2 += q * q * w; v.push(pv / vv); sd.push(Math.sqrt(Math.max(0, p2 / vv - (pv / vv) ** 2))); } const r = { key, v, sd, from }; if (vwapMemo.size > 50) vwapMemo = new Map(); vwapMemo.set(id, r); return r; };
  over('anchoredVwap', 1, e => { const g = vwapOf(e.o.id, exportPoint(e.p[0]).timestamp), i0 = Math.max(0, e.I(-20) - g.from), i1 = Math.min(g.v.length, e.I(e.W + 20) - g.from + 1), at = k => g.v.slice(i0, i1).map((v, i) => P(e.X(g.from + i0 + i), e.Y(v + k * g.sd[i0 + i]))), mid = at(0); if (mid.length < 2) return [vert(e, e.c[0].x, 'VWAP', e.color)]; const hi = at(1), lo = at(-1); return [e.x.fill === false ? [] : [area([...hi, ...lo.slice().reverse()], al(e.bg, .08)), line(hi, { color: al(e.color, .6) }, true), line(lo, { color: al(e.color, .6) }, true)], line(mid, e.pen), say(mid.at(-1).x + 4, mid.at(-1).y, 'VWAP ' + e.f(g.v[i1 - 1]), e.color, { baseline: 'middle' })]; }, { fill: 1 });
  const corners = (a, b) => [a, P(b.x, a.y), b, P(a.x, b.y)];
  over('priceRange', 2, e => { const [a, b] = e.c, s = stats(e), m = (a.x + b.x) / 2, up = b.y < a.y; return [e.fill(corners(a, b), .15, false), line([a, P(b.x, a.y)], e.pen), line([P(a.x, b.y), b], e.pen), line([P(m, a.y), P(m, b.y)], e.pen), head(P(m, a.y), P(m, b.y), e.color), card(m, b.y + (up ? -6 : 6), `${s.d >= 0 ? '+' : ''}${e.f(s.d)} (${s.pct})`, e.color, { at: up ? 'bottom' : 'top' })]; }, { fill: 1 });
  over('dateRange', 2, e => { const [a, b] = e.c, s = stats(e), m = (a.y + b.y) / 2, L = bars(), [i, j] = [e.I(a.x), e.I(b.x)].sort((p, q) => p - q), vol = L.slice(Math.max(0, i), j + 1).reduce((t, k) => t + (k.volume || 0), 0); return [e.fill(corners(a, b), .15, false), line([a, P(a.x, b.y)], e.pen), line([P(b.x, a.y), b], e.pen), line([P(a.x, m), P(b.x, m)], e.pen), head(P(a.x, m), P(b.x, m), e.color), card((a.x + b.x) / 2, Math.max(a.y, b.y) + 6, `${s.n} แท่ง · ${s.t}\nVol ${Math.round(vol).toLocaleString('en-US')}`, e.color, { at: 'top' })]; }, { fill: 1 });
  over('longPos', 1, e => [dash([P(e.c[0].x, 0), P(e.c[0].x, e.H)])]); over('shortPos', 1, e => [dash([P(e.c[0].x, 0), P(e.c[0].x, e.H)])]);
  /* รูปทรง */
  const SHAPE = { fill: 1, text: 1 }, shape = (e, cs) => [e.fill(cs, .15, false), line([...cs, cs[0]], e.pen), e.words(cs.reduce((s, k) => s + k.x, 0) / cs.length, cs.reduce((s, k) => s + k.y, 0) / cs.length, { baseline: 'middle' })];
  over('rectangle', 2, e => { let [a, b] = e.c; if (e.x.l || e.x.r) { const q = [Math.min(a.x, b.x), Math.max(a.x, b.x)]; a = P(e.x.l ? -5 : q[0], a.y); b = P(e.x.r ? e.W + 5 : q[1], b.y); } return shape(e, corners(a, b)); }, { ...SHAPE, ext: 1 });
  const side = (a, b, q) => { const d = dist(a, b) || 1, n = P(-(b.y - a.y) / d, (b.x - a.x) / d); return { n, h: (q.x - a.x) * n.x + (q.y - a.y) * n.y }; };
  over('rotatedRect', 3, e => { const [a, b, q] = e.c, { n, h } = side(a, b, q); return shape(e, [plus(a, n, h), plus(b, n, h), plus(b, n, -h), plus(a, n, -h)]); }, SHAPE);
  over('circle', 2, e => { const r = dist(...e.c); return shape(e, arcPts(e.c[0], r, r, 0, 2 * Math.PI, 72).slice(0, -1)); }, SHAPE);
  over('ellipse', 3, e => { const [a, b, q] = e.c, { n, h } = side(a, b, q), o = mix(a, b, .5), u = P((b.x - a.x) / 2, (b.y - a.y) / 2); return shape(e, arcPts(P(0, 0), 1, 1, 0, 2 * Math.PI, 72).slice(0, -1).map(k => plus(plus(o, u, k.x), n, h * k.y))); }, SHAPE);
  over('triangle', 3, e => shape(e, e.c), SHAPE);
  over('arc', 3, e => { const [a, b, q] = e.c, cs = bez([a, P(2 * q.x - (a.x + b.x) / 2, 2 * q.y - (a.y + b.y) / 2), b]); return [e.fill(cs, .15, false), line(cs, e.pen)]; }, { fill: 1 });
  over('curve', 3, e => { const [a, b, q] = e.c; return [line(bez([a, q, b]), e.pen)]; }); over('doubleCurve', 4, e => { const [a, b, q, r] = e.c; return [line(bez([a, q, r, b]), e.pen)]; });
  over('arrowMarker', 2, e => { const [a, b] = e.c, d = dist(a, b) || 1, u = P((b.x - a.x) / d, (b.y - a.y) / d), n = P(-u.y, u.x), k = Math.min(26, d * .5), w = k * .28, q = plus(b, u, -k); return [area([a, plus(q, n, w), plus(q, n, k * .7), b, plus(q, n, -k * .7), plus(q, n, -w)], e.color, false), e.words(a.x, a.y + 18)]; }, { text: 1 });
  const mark = s => e => { const q = e.c[0], y = k => q.y + s * k; return [area([P(q.x, y(4)), P(q.x - 9, y(15)), P(q.x - 4, y(15)), P(q.x - 4, y(27)), P(q.x + 4, y(27)), P(q.x + 4, y(15)), P(q.x + 9, y(15))], e.color, false), e.x.t ? e.x.t.split('\n').map((t, i, all) => say(q.x, s > 0 ? y(30) + i * 16 : y(30) - (all.length - 1 - i) * 16, t, e.color, { align: 'center', baseline: s > 0 ? 'top' : 'bottom', size: 12 })) : []]; };
  over('arrowUp', 1, mark(1), { text: 1, pen: { color: '#089981', size: 2 } }); over('arrowDown', 1, mark(-1), { text: 1, pen: { color: '#f23645', size: 2 } });
  const free = e => e.c.map((k, i) => P(k.x + (e.x.off?.[i] ?? 0) * e.bar, k.y)); // ตำแหน่งย่อยในแท่ง ไม่งั้นลายมือเป็นขั้นตามแท่ง
  over('brush', 1, e => [line(free(e), { ...e.pen, smooth: true })], { free: 'drag', dots: false }); over('highlighter', 1, e => [line(free(e), { color: al(e.color, .35), size: e.pen.size * 8, smooth: true })], { free: 'drag', dots: false, pen: { color: '#ffc107', size: 2 } });
  over('path', 1, e => { const c = free(e); return [line(c, e.pen), c.length > 1 && head(c.at(-2), c.at(-1), e.color, 8 + e.pen.size * 3)]; }, { free: 'click' });
  over('polyline', 1, e => { const c = free(e); return [e.x.shut ? e.fill(c, .15, false) : [], line(e.x.shut ? [...c, c[0]] : c, e.pen)]; }, { free: 'click', fill: 1 });
  over('ghostFeed', 1, e => { const out = [line(e.c, { ...e.pen, size: 1, style: 'dashed' })]; let seed = 7, rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647, last = e.p[0].value; for (let k = 1; k < e.c.length; k++) { const i = e.I(e.c[k - 1].x), j = e.I(e.c[k].x), n = Math.min(400, Math.abs(j - i)), v = e.p[k].value - e.p[k - 1].value, w = Math.abs(v) / (n || 1) * .9 + e.tick; for (let s = 1; s <= n; s++) { const close = s === n ? e.p[k].value : e.p[k - 1].value + v * s / n + (rnd() - .5) * w * 1.4, hi = Math.max(last, close) + rnd() * w * .7, lo = Math.min(last, close) - rnd() * w * .7; out.push(stick(e, e.X(i + Math.sign(j - i) * s), { open: last, close, high: hi, low: lo }, e.bar * .35, al(GREEN, .7), al(RED, .7))); last = close; } } return out; }, { free: 'click' });
  /* ข้อความ */
  const under = (e, q) => (e.x.t ? e.x.t.split('\n') : []).map((t, i) => say(q.x, q.y + 8 + i * 16, t, e.color, { align: 'center', baseline: 'top', size: 13 }));
  const TEXT = { text: 1, ask: 1 };
  over('note', 1, e => card(e.c[0].x, e.c[0].y - 8, e.x.t || 'ข้อความ', e.color, { at: 'left', size: 13, ignore: false }).map(k => (k.attrs.y -= (e.x.t || ' ').split('\n').length * 18 + 8, k)), TEXT);
  over('plainText', 1, e => (e.x.t || 'ข้อความ').split('\n').map((t, i) => ({ ...say(e.c[0].x, e.c[0].y + i * (e.pen.size * 4 + 12), t, e.color, { baseline: 'top', size: e.pen.size * 4 + 8 }), ignoreEvent: false })), TEXT);
  over('anchoredText', 1, e => { const q = e.x.fx == null ? e.c[0] : P(e.x.fx * e.W, e.x.fy * e.H); return card(q.x, q.y, e.x.t || 'ข้อความ', e.color, { at: 'middle', size: 13, ignore: false }); }, { ...TEXT, dots: false, axis: false });
  over('callout', 2, e => [line(e.c, e.pen), { type: 'circle', attrs: { ...e.c[0], r: 4 }, styles: { style: 'fill', color: e.color } }, card(e.c[1].x, e.c[1].y - 7, e.x.t || 'ข้อความ', e.color, { size: 13, ignore: false })], TEXT);
  over('comment', 1, e => [area([e.c[0], P(e.c[0].x + 4, e.c[0].y - 14), P(e.c[0].x + 16, e.c[0].y - 14)], e.color), card(e.c[0].x, e.c[0].y - 12 - (e.x.t || ' ').split('\n').length * 18 - 8, e.x.t || 'ข้อความ', e.color, { at: 'left', size: 13, ignore: false })], TEXT);
  over('priceLabel', 1, e => [area([e.c[0], P(e.c[0].x + 6, e.c[0].y - 12), P(e.c[0].x + 16, e.c[0].y - 12)], e.color), card(e.c[0].x + 34, e.c[0].y - 11, e.f(e.p[0].value), e.color, { size: 13, ignore: false })]);
  over('priceNote', 2, e => [line(e.c, e.pen), { type: 'circle', attrs: { ...e.c[0], r: 4 }, styles: { style: 'fill', color: e.color } }, card(e.c[1].x, e.c[1].y - 7, e.f(e.p[0].value) + (e.x.t ? '\n' + e.x.t : ''), e.color, { size: 13, ignore: false })], { text: 1 });
  over('signpost', 1, e => { const L = bars()[e.I(e.c[0].x)], y = L && (e.o.paneId ?? 'candle_pane') === 'candle_pane' ? e.Y(e.c[0].y < e.Y(L.high) ? L.high : L.low) : e.H; return [line([P(e.c[0].x, y), e.c[0]], { ...e.pen, size: 1 }), card(e.c[0].x, e.c[0].y, e.x.t || 'ข้อความ', e.color, { at: 'middle', size: 13, ignore: false })]; }, TEXT);
  over('flag', 1, e => { const q = e.c[0]; return [line([q, P(q.x, q.y - 26)], { ...e.pen, size: 2 }), area([P(q.x, q.y - 26), P(q.x + 18, q.y - 20), P(q.x, q.y - 13)], e.color, false), under(e, q)]; }, { text: 1 });
  over('pin', 1, e => { const q = e.c[0]; return [area([q, ...arcPts(P(q.x, q.y - 18), 9, 9, Math.PI * .85, Math.PI * 2.15, 24)], e.color, false), { type: 'circle', ignoreEvent: true, attrs: { x: q.x, y: q.y - 18, r: 3.500 }, styles: { style: 'fill', color: ink(e.color) } }, under(e, q)]; }, TEXT);
  over('icon', 1, e => [{ type: 'text', attrs: { ...e.c[0], text: e.x.t || '⭐', align: 'center', baseline: 'middle' }, styles: { color: theme(), backgroundColor: 'transparent', borderColor: 'transparent', size: 14 + e.pen.size * 7 } }], { icon: 1 });

  /* ---------- เมนู: [id, ชื่อ, รูปปุ่ม, วิธีคลิก] ---------- */
  const DOT = (x, y) => `M${x - 1.500} ${y}a1.500 1.500 0 1 0 3 0 1.500 1.500 0 0 0-3 0`, W5 = 'M2 16 6 6l4 7 4-9 5 13';
  const GROUPS = [
    ['เคอร์เซอร์', [['', [['cursor', 'กากบาท (Esc)', 'M11 3v16M3 11h16'], ['arrowCursor', 'ลูกศร', 'M6 3l10 9-5 .5 3 6-2.500 1-2.500-6-3 3z'], ['eraser', 'ยางลบ: คลิกเส้นที่จะลบ', 'M4 14 13 5l5 5-8 8H7zM8 10l5 5']]]]],
    ['เส้นและช่องราคา', [
      ['เส้น', [['segment', 'เส้นเทรนด์', 'M5 17 17 5M3 17a2 2 0 1 0 4 0 2 2 0 0 0-4 0M15 5a2 2 0 1 0 4 0 2 2 0 0 0-4 0', 'Alt+T'], ['rayLine', 'Ray', 'M5 17 20 3M3 17a2 2 0 1 0 4 0 2 2 0 0 0-4 0'], ['infoLine', 'เส้นพร้อมข้อมูล', 'M4 18 13 9M12 4h7v6h-7zM14 7h3' + DOT(4, 18)], ['straightLine', 'เส้นยาวสองทาง', 'M2 20 20 2'], ['angleLine', 'เส้นบอกมุม', 'M4 18 17 5M4 18h14M11 18a7 7 0 0 0-2-5'],
        ['horizontalStraightLine', 'เส้นแนวนอน', 'M2 11h18M9 11a2 2 0 1 0 4 0 2 2 0 0 0-4 0', 'Alt+H'], ['hRay', 'Ray แนวนอน', 'M5 11h15' + DOT(4, 11), 'Alt+J'], ['verticalStraightLine', 'เส้นแนวตั้ง', 'M11 2v18M9 11a2 2 0 1 0 4 0 2 2 0 0 0-4 0', 'Alt+V'], ['crossLine', 'เส้นกากบาท', 'M11 2v18M2 11h18' + DOT(11, 11), 'Alt+C']]],
      ['ช่องราคา', [['channel', 'Parallel channel', 'M2 13 13 2M8 20 20 8M5 17 17 5'], ['regression', 'Regression trend', 'M3 14 17 3M5 19 19 8M4 17l5-7 3 2 6-8'], ['flatChannel', 'ช่องบน/ล่างราบ', 'M3 6 19 11M3 18h16'], ['disjointChannel', 'ช่องสองเส้นคนละมุม', 'M3 4 19 9M3 18 19 13'], ['parallelStraightLine', 'เส้นขนานไม่จำกัด', 'M2 14 14 2M8 20 20 8']]],
      ['Pitchfork', [['pitchfork', 'Pitchfork', 'M3 19 19 3M7 5l-2 9M10 3 4 11M19 11l-7 6M5 9l8 8'], ['schiff', 'Schiff pitchfork', 'M3 13 19 5M6 5l13-3M8 19l11-6M6 5l2 14'], ['modSchiff', 'Modified Schiff pitchfork', 'M6 13 19 8M7 5l12-3M9 19l10-5M7 5l2 14M3 19l3-6']]]]],
    ['Fibonacci และ Gann', [
      ['Fibonacci', [['fibonacciLine', 'Fibonacci retracement', 'M3 4h16M3 9h16M3 13h16M3 18h16', 'Alt+F'], ['fibExt', 'Fib extension ตามเทรนด์', 'M3 18 8 8l3 5M11 4h8M11 9h8M13 14h6M11 18h8'], ['fibChannel', 'Fib channel', 'M2 9 11 2M4 13 15 4M6 17 18 7M9 20l10-8'], ['fibTime', 'Fib time zone', 'M3 3v16M6 3v16M10 3v16M18 3v16'], ['fibTrendTime', 'Fib time ตามเทรนด์', 'M2 15l4-8 3 5M11 3v16M15 3v16M20 3v16'], ['fibFan', 'Fib fan', 'M3 19 19 3M3 19 11 3M3 19l16-8M3 19V3M3 19h16'], ['fibCircles', 'Fib circles', 'M8 11a3 3 0 1 0 6 0 3 3 0 0 0-6 0M3 11a8 8 0 1 0 16 0 8 8 0 0 0-16 0'], ['fibArcs', 'Fib arcs', 'M7 17a4 4 0 0 1 8 0M3 17a8 8 0 0 1 16 0M2 17h18'], ['fibWedge', 'Fib wedge', 'M3 18 17 4M3 18l17-3M9 12l1 5M13 8c2 2 3 5 3 8'], ['fibSpiral', 'Fib spiral', 'M11 11c1-1 3 0 3 2s-3 4-6 2-3-8 1-10 11 0 11 7-5 8-8 8'], ['pitchfan', 'Pitchfan', 'M3 11h16M3 11 18 4M3 11l15 7M3 11l9-8M3 11l9 8']]],
      ['Gann', [['gannBox', 'Gann box', 'M4 4h14v14H4zM4 9h14M4 13h14M9 4v14M13 4v14'], ['gannSquare', 'Gann square', 'M4 4h14v14H4zM4 18 18 4M4 9a9 9 0 0 1 9 9M4 18l14-7M4 18l7-14'], ['gannFan', 'Gann fan', 'M3 19 19 3M3 19 10 3M3 19l16-7M3 19V5M3 19h14']]]]],
    ['รูปแบบราคา', [
      ['รูปแบบ', [['xabcd', 'XABCD', W5, 'X → A → B → C → D'], ['cypher', 'Cypher', 'M2 17 7 7l3 5 6-9 4 13', 'X → A → B → C → D'], ['headShoulders', 'หัวและไหล่', 'M2 18l3-7 3 4 3-11 3 11 3-4 3 7', 'เริ่ม → ไหล่ซ้าย → คอ → หัว → คอ → ไหล่ขวา → จบ'], ['abcd', 'ABCD', 'M3 17 8 6l5 7 6-10', 'A → B → C → D'], ['trianglePattern', 'สามเหลี่ยม', 'M3 4 19 11 3 18M5 5l3 11 4-8 2 5', 'A → B → C → D'], ['threeDrives', 'Three drives', 'M2 18l3-6 2 3 4-7 2 3 4-7 3 5', '7 จุดตามรอบขึ้นลง']]],
      ['Elliott wave', [['elliott5', 'Impulse (12345)', 'M2 19l4-7 2 3 5-10 2 4 5-7', '0 → 1 → 2 → 3 → 4 → 5'], ['elliott3', 'Correction (ABC)', 'M3 4l5 9 4-5 7 11', '0 → A → B → C'], ['elliottTri', 'Triangle (ABCDE)', 'M2 4l4 14 4-11 3 8 3-6 3 4', '0 → A → B → C → D → E'], ['elliottWxy', 'Double combo (WXY)', 'M3 5l5 8 5-6 6 11', '0 → W → X → Y'], ['elliottWxyxz', 'Triple combo (WXYXZ)', 'M2 4l4 7 3-4 4 8 3-4 4 8', '0 → W → X → Y → X → Z']]],
      ['รอบเวลา', [['cyclicLines', 'Cyclic lines', 'M4 3v16M8.500 3v16M13 3v16M17.500 3v16'], ['timeCycles', 'Time cycles', 'M2 15a4.500 4.500 0 0 1 9 0M11 15a4.500 4.500 0 0 1 9 0M2 15h18'], ['sineLine', 'Sine line', 'M2 11c2-9 5-9 7 0s5 9 7 0 3-6 4-6']]]]],
    ['คาดการณ์และวัด', [
      ['คาดการณ์', [['longPos', 'Long: คลิกจุดเข้า', 'M4 3h14v9H4zM4 12h14v6H4zM11 10V5M9 7l2-2 2 2'], ['shortPos', 'Short: คลิกจุดเข้า', 'M4 3h14v6H4zM4 9h14v10H4zM11 11v5M9 14l2 2 2-2'], ['riskReward', 'Long/Short: คลิก จุดเข้า → TP → SL', 'M4 3h14v8H4zM4 11h14v7H4zM8 7h6M8 14.500h6', 'จุดเข้า → TP → SL'], ['forecast', 'คาดการณ์เป้า', 'M3 17c8 0 9-6 14-11M13 5h5v5', 'ตอนนี้ → เป้า'], ['barsPattern', 'ก๊อปแท่งมาวาง', 'M5 5v10M9 3v9M13 8v10M17 5v9', 'แท่งแรก → แท่งสุดท้าย → ที่จะวาง'], ['ghostFeed', 'วาดแท่งจำลอง', 'M4 8h3v7H4zM10 5h3v7h-3zM16 9h3v7h-3zM5.500 5v3M11.500 12v4M17.500 6v3']]],
      ['วอลุ่ม', [['anchoredVwap', 'Anchored VWAP: คลิกแท่งเริ่ม', 'M4 3v16M4 14c5 0 6-6 14-7' + DOT(4, 14)], ['volumeProfile', 'Fixed Range Volume Profile: คลิก แท่งเริ่ม → แท่งจบ', 'M4 2v18M4 4.500h5M4 8h9M4 11.500h14M4 15h10M4 18.500h4', 'แท่งเริ่ม → แท่งจบ'], ['anchoredVp', 'Anchored Volume Profile: คลิกแท่งเริ่ม', 'M4 2v18M4 6h8M4 10h13M4 14h9M4 18h4M17 3v4M15 5h4']]],
      ['วัดระยะ', [['measure', 'ราคาและเวลา', 'M3 15 15 3l4 4L7 19zM7 11l2 2M10 8l2 2M13 5l2 2'], ['priceRange', 'ช่วงราคา', 'M4 4h14M4 18h14M11 6v10M9 8l2-2 2 2M9 14l2 2 2-2'], ['dateRange', 'ช่วงเวลา', 'M4 4v14M18 4v14M6 11h10M8 9l-2 2 2 2M14 9l2 2-2 2']]]]],
    ['รูปทรงและแปรง', [
      ['แปรง', [['brush', 'แปรง', 'M4 18c0-3 1-4 3-4s2 4-3 4M8 13 17 3l2 2-9 10'], ['highlighter', 'ปากกาไฮไลต์', 'M5 14l3 3M4 18l2-5 9-9 4 4-9 9zM3 20h16']]],
      ['ลูกศร', [['arrowMarker', 'ลูกศรทึบ', 'M4 18 12 8l-3-1 9-4-2 10-2-3z'], ['arrow', 'ลูกศร', 'M4 18 18 4M11 4h7v7'], ['arrowUp', 'ลูกศรชี้ขึ้น', 'M11 3 4 11h4v8h6v-8h4z'], ['arrowDown', 'ลูกศรชี้ลง', 'M11 19 4 11h4V3h6v8h4z']]],
      ['รูปทรง', [['rectangle', 'กล่อง', 'M4 6h14v10H4z'], ['rotatedRect', 'กล่องเอียง', 'M3 12 13 3l6 7L9 19z'], ['path', 'เส้นหลายจุด มีหัวลูกศร', 'M3 17l5-9 4 5 6-9M14 4h4v4'], ['circle', 'วงกลม', 'M3 11a8 8 0 1 0 16 0 8 8 0 0 0-16 0', 'จุดกลาง → ขอบ'], ['ellipse', 'วงรี', 'M2 11c0-7 18-7 18 0s-18 7-18 0', 'ปลาย → ปลาย → ความกว้าง'], ['polyline', 'รูปหลายเหลี่ยม', 'M4 8 12 3l7 6-3 9H6z'], ['triangle', 'สามเหลี่ยม', 'M11 4l8 14H3z'], ['arc', 'ส่วนโค้ง', 'M3 16c2-13 14-13 16 0z', 'ปลาย → ปลาย → ยอดโค้ง'], ['curve', 'เส้นโค้ง', 'M3 18C5 4 14 4 19 6', 'เริ่ม → จบ → จุดดัด'], ['doubleCurve', 'เส้นโค้งสองทาง', 'M3 17C8 1 13 21 19 5', 'เริ่ม → จบ → จุดดัด 1 → จุดดัด 2']]]]],
    ['ข้อความและไอคอน', [
      ['ข้อความ', [['note', 'ข้อความ', 'M5 6V4h12v2M11 4v14M8 18h6'], ['plainText', 'ข้อความไม่มีพื้น', 'M4 18 11 4l7 14M7 13h8'], ['anchoredText', 'ข้อความติดจอ ไม่เลื่อนตามกราฟ', 'M3 4h16v14H3zM8 8h6M11 8v7'], ['callout', 'กล่องชี้จุด', 'M8 3h11v8H8zM8 11l-5 7' + DOT(3, 18), 'จุดที่ชี้ → กล่อง'], ['comment', 'ความเห็น', 'M3 4h16v10H9l-5 5v-5H3z'], ['priceLabel', 'ป้ายราคา', 'M4 4h15v8H9l-5 6zM8 8h7'], ['priceNote', 'ป้ายราคาพร้อมเส้น', 'M10 3h9v7h-9zM10 10l-6 8M12 6.500h5', 'จุดราคา → ป้าย'], ['signpost', 'ป้ายปักแท่ง', 'M4 3h14v7H4zM11 10v9'], ['flag', 'ธง', 'M5 20V3l12 4-12 5'], ['pin', 'หมุด', 'M11 20C6 13 5 11 5 8a6 6 0 0 1 12 0c0 3-1 5-6 12M9 8a2 2 0 1 0 4 0 2 2 0 0 0-4 0']]],
      ['ไอคอน', [['icon', 'อิโมจิและไอคอน', 'M3 11a8 8 0 1 0 16 0 8 8 0 0 0-16 0M8 9v1M14 9v1M7 13c2 3 6 3 8 0']]]]],
  ];
  const FLAT = GROUPS.map(([, secs]) => secs.flatMap(([, list]) => list)), INFO = Object.fromEntries(FLAT.flatMap((l, g) => l.map(([id, name, icon, how]) => [id, { id, name, icon, how, g }])));
  const EMOJI = [...'⭐🔥✅❌⚠🎯💰💎🚀📈📉🐂🐻👍👎👀❤😀😎😱😡🤔💡🔔⏰📌🏁🔴🟢🔵🟡⬆⬇➡⬅❓❗'];
  const svg = d => `<svg viewBox="0 0 22 22"><path d="${d}"/></svg>`;
  const need = name => spec(name).n ?? { riskReward: 3, parallelStraightLine: 3 }[name] ?? (/^(horizontal|vertical)/.test(name) ? 1 : 2); // จำนวนจุดที่ต้องคลิก
  const spec = name => OVER[name] ?? {}, usable = name => name in INFO || name in OVER;

  /* ---------- แถบเครื่องมือ: ปุ่มละกลุ่ม จำตัวที่ใช้ล่าสุด ลูกศรเล็กเปิดดูทั้งกลุ่ม ---------- */
  const cur = g => { const id = state.tools?.[g]; return INFO[id]?.g === g ? id : FLAT[g][0][0]; };
  const nowTool = () => activeDraw?.name ?? (mode_ === 'eraser' || mode_ === 'arrowCursor' ? mode_ : 'cursor');
  let mode_ = 'cursor', menu = null;
  const toolBtn = (id, own) => { const t = INFO[id], b = el('button', { title: t.name + (/^Alt/.test(t.how ?? '') ? ` (${t.how})` : ''), ariaLabel: t.name, innerHTML: svg(t.icon) }); b.dataset.tool = id; b.onclick = e => { if (own != null && nowTool() === id && id !== 'cursor') return openMenu(own, b.parentElement); pick(id); e.currentTarget.blur(); }; return b; };
  function build(acts) {
    const favs = (state.favTools ?? []).filter(id => INFO[id]);
    $('tools').replaceChildren(...GROUPS.map(([name], g) => {
      const box = el('div', { className: 'tg' }), b = toolBtn(cur(g), g), more = el('button', { className: 'more', title: `${name}ทั้งหมด`, ariaLabel: `${name}ทั้งหมด`, textContent: '›', onclick: e => { menu?.g === g ? closeMenu() : openMenu(g, box); e.currentTarget.blur(); } });
      more.dataset.group = g; b.oncontextmenu = e => { e.preventDefault(); openMenu(g, box); }; let hold; b.onpointerdown = e => { if (e.pointerType === 'touch') hold = setTimeout(() => openMenu(g, box), 450); }; b.onpointerup = b.onpointerleave = b.onpointercancel = () => clearTimeout(hold);
      box.append(b, more); return box;
    }), ...(favs.length ? [el('hr'), ...favs.map(id => { const b = toolBtn(id); b.dataset.fav = '1'; delete b.dataset.tool; b.dataset.favTool = id; return b; })] : []), el('hr'), ...acts);
    show();
  }
  const show = () => { const n = nowTool(); for (const b of document.querySelectorAll('#tools [data-tool],#tools [data-fav-tool]')) b.classList.toggle('on', (b.dataset.tool ?? b.dataset.favTool) === n); hint(); };
  function closeMenu() { menu?.box.remove(); menu = null; }
  function openMenu(g, by) {
    closeMenu(); const r = by.getBoundingClientRect(), fav = state.favTools ??= [];
    const box = el('div', { id: 'toolMenu', role: 'menu' }, ...GROUPS[g][1].flatMap(([head_, list]) => [...(head_ ? [el('b', { textContent: head_ })] : []), ...list.map(([id, name, icon, how]) => {
      const b = el('button', { innerHTML: svg(icon), role: 'menuitem', className: id === nowTool() ? 'on' : '', onclick: () => { closeMenu(); pick(id); } }, el('span', { textContent: name.split(':')[0] }), el('small', { textContent: /^Alt/.test(how ?? '') ? how : '' })); b.dataset.pick = id;
      const s = el('button', { className: 'star', textContent: fav.includes(id) ? '★' : '☆', title: 'ปักไว้บนแถบ', ariaLabel: `ปัก ${name}`, onclick: () => { state.favTools = fav.includes(id) ? fav.filter(x => x !== id) : [...fav, id]; save(); rebuild(); openMenu(g, document.querySelectorAll('#tools .tg')[g]); } }); return el('div', { className: 'tpick' }, b, g ? s : '');
    })]));
    document.body.append(box); menu = { box, g }; box.style.left = r.right + 4 + 'px'; box.style.top = Math.max(6, Math.min(r.top, innerHeight - box.offsetHeight - 6)) + 'px';
  }
  addEventListener('pointerdown', e => { if (menu && !menu.box.contains(e.target) && !e.target.closest?.('#tools .more')) closeMenu(); }, true);
  let rebuild = () => {};
  function pick(id) {
    closeMenu(); (state.tools ??= {})[INFO[id].g] = id; mode_ = id === 'eraser' || id === 'arrowCursor' ? id : 'cursor'; save(); rebuild();
    chart.setStyles({ crosshair: { show: mode_ === 'cursor' } }); $('stage').classList.toggle('erase', mode_ === 'eraser'); startDraw(INFO[id].g ? id : 'cursor'); show();
  }
  const quit = matchMedia('(hover:none)').matches ? 'กดปุ่มกากบาทซ้าย = เลิก' : 'Esc = เลิก';
  function hint() {
    let h = $('drawHint'); const n = activeDraw?.name, t = INFO[n], o = spec(n); if (!h) $('stage').append(h = el('div', { id: 'drawHint', role: 'status' }));
    h.textContent = !t ? mode_ === 'eraser' ? `คลิกเส้นที่จะลบ · ${quit}` : '' : o.free === 'drag' ? `${t.name}: กดค้างแล้วลาก · ${quit}` : o.free ? `${t.name}: คลิกทีละจุด · กดซ้ำที่จุดสุดท้าย = จบ · ${quit}` : `${t.name.split(':')[0]}: ${t.how && !/^Alt/.test(t.how) ? t.how : `คลิก ${need(n)} จุด`} · ${quit}`; h.hidden = !h.textContent;
  }

  /* ---------- เริ่มวาด ---------- */
  const isFib = name => name === 'fibonacciLine' || !!spec(name).fib;
  const fibDef = name => name in OVER && OVER[name].fib ? { ...FIB.make(), levels: OVER[name].fib.map(v => ({ v, on: true, ...(v === 1.618 ? { c: '#ff0000' } : {}) })) } : FIB.make();
  const fibKeep = (name, data) => { if (name === 'fibonacciLine') state.fib = copy(data); else (state.fibs ??= {})[name] = copy(data); };
  const penOf = name => ({ ...(spec(name).pen ? { ...spec(name).pen, ...state.pens?.[name] } : state.pen) });
  const penKeep = (name, pen) => { if (spec(name).pen) (state.pens ??= {})[name] = pen; else state.pen = pen; };
  const dataOf = name => isFib(name) ? copy(FIB.of(name === 'fibonacciLine' ? state.fib : state.fibs?.[name] ?? fibDef(name))) : { ...(state.looks?.[name] ?? {}) };
  // คืน true ถ้ารับไปทำเองแล้ว
  function begin(name, go) {
    const o = spec(name);
    if (o.icon) { const box = el('div', { id: 'toolMenu', className: 'emoji' }, ...EMOJI.map(t => el('button', { textContent: t, onclick: () => { closeMenu(); go({ t }); } }))); const r = document.querySelectorAll('#tools .tg')[INFO.icon.g].getBoundingClientRect(); document.body.append(box); menu = { box, g: -1 }; box.style.left = r.right + 4 + 'px'; box.style.top = Math.max(6, Math.min(r.top, innerHeight - box.offsetHeight - 6)) + 'px'; return true; }
    if (o.ask) { openForm(INFO[name].name.split(':')[0], [['ข้อความ', '', 'textarea']], ([t]) => { if (!t) return 'พิมพ์ข้อความก่อน'; go({ ...dataOf(name), t }); }); $('setBody').querySelector('textarea').focus(); return true; }
    if (o.free) { freehand(name, o.free); return true; }
    if (name === 'anchoredVp') { go({ ...VPROF.of(state.vp), tf: state.tf, anchor: true }, 'longPos'); return true; }
    return false;
  }
  let layer = null; // { name, how, pane, pts, id, box }
  function stop() { if (!layer) return; layer.box.remove(); chart.removeOverlay(layer.id); layer = null; }
  function freehand(name, how) {
    if (hideDraw) toggle('hide'); const c = $('chart'), box = el('div', { id: 'freeLayer' }); Object.assign(box.style, { left: c.offsetLeft + 'px', top: c.offsetTop + 'px', width: c.clientWidth + 'px', height: c.clientHeight + 'px' }); $('stage').append(box);
    const me = layer = { name, how, pts: [], id: 'free' + Date.now(), box }; activeDraw = { id: me.id, name }; markTool();
    const at = e => { const r = box.getBoundingClientRect(), x = e.clientX - r.left; let y = e.clientY - r.top; me.pane ??= paneAt(y) ?? 'candle_pane'; const q = { paneId: me.pane, absolute: true }, k = chart.convertFromPixel([{ x, y }], q)[0];
      if (state.magnet && how === 'click' && me.pane === 'candle_pane') { const b = bars()[k.dataIndex], near = b && ['open', 'high', 'low', 'close'].map(n => b[n]).sort((a, z) => Math.abs(a - k.value) - Math.abs(z - k.value))[0]; if (near !== undefined) k.value = near; }
      return { ...k, x, y, off: how === 'drag' ? (x - chart.convertToPixel({ dataIndex: k.dataIndex, value: k.value }, q).x) / chart.getBarSpace() : 0 }; };
    const draw = pts => { const o = { points: pts.map(({ dataIndex, timestamp, value }) => ({ dataIndex, timestamp, value })), extendData: { ...dataOf(name), off: pts.map(p => p.off) } }; if (chart.getOverlayById(me.id)) chart.overrideOverlay({ id: me.id, ...o }); else chart.createOverlay({ name, id: me.id, lock: true, styles: lineStyle(penOf(name)), ...o }, me.pane); };
    me.end = shut => { const pts = me.pts; if (pts.length < 2) return cancelDraw(); const pane = me.pane; stop(); activeDraw = null; drawnAt = Date.now(); put(name, pts, { ...dataOf(name), ...(how === 'drag' ? { off: pts.map(p => +p.off.toFixed(2)) } : {}), ...(shut ? { shut } : {}) }, penOf(name), pane); markTool(); again(name); };
    box.onpointerdown = e => { if (e.button) return; e.preventDefault(); const q = at(e); if (how === 'drag') { box.setPointerCapture(e.pointerId); me.pts = [q]; me.on = true; return; }
      const last = me.pts.at(-1), first = me.pts[0]; if (last && dist(last, q) < 9) return me.end(); if (me.pts.length > 2 && dist(first, q) < 11 && name === 'polyline') return me.end(true); me.pts.push(q); draw(me.pts); };
    box.onpointermove = e => { if (how === 'drag') { if (!me.on) return; for (const k of e.getCoalescedEvents?.() ?? [e]) { const q = at(k); if (dist(q, me.pts.at(-1)) >= 3 && me.pts.length < 1500) me.pts.push(q); } draw(me.pts); } else if (me.pts.length) draw([...me.pts, at(e)]); };
    box.onpointerup = () => { if (how === 'drag' && me.on) { me.on = false; if (me.pts.length > 1) me.end(); } };
  }
  function put(name, points, extendData, style, pane) {
    const id = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), d = { id, name, extendData, points: points.map(exportPoint), style, ...(pane && pane !== 'candle_pane' ? { pane } : {}) };
    if (REPLAY.on) REPLAY.made.add(id); edit(() => drawings().push(d)); chart.createOverlay({ ...overlayConfig(name, extendData, style), id, points: d.points.map(importPoint) }, d.pane); select(id); return id;
  }
  // วาดด้วยคลิกเดียวแล้วค่อยกางเป็นของจริง: คืน true = ไม่ต้องเก็บตัวนี้
  function grow(name, o, tool) {
    if (o.points.length < need(name) || need(name) > 1 && o.points.every(p => p.value === o.points[0].value && p.dataIndex === o.points[0].dataIndex)) { setTimeout(() => { chart.removeOverlay(o.id); if (!activeDraw && !spec(tool).ask && !spec(tool).icon) startDraw(tool); }); return true; } // ดับเบิลคลิกกลางทาง: จุดไม่ครบ เริ่มใหม่
    if (name !== 'longPos' && name !== 'shortPos') return false; const q = { paneId: 'candle_pane' }, a = o.points[0], px = chart.convertToPixel({ dataIndex: a.dataIndex, value: a.value }, q), H = chart.getSize('candle_pane').height, at = (dx, dy) => chart.convertFromPixel([{ x: px.x + dx, y: px.y + dy }], q)[0], s = name === 'longPos' ? -1 : 1;
    const vp = o.extendData?.anchor; setTimeout(() => { chart.removeOverlay(o.id); if (vp) { const L = bars(); put('volumeProfile', [a, { timestamp: L.at(-1).timestamp, value: a.value }], o.extendData, undefined); } else put('riskReward', [a, at(150, s * H * .2), at(150, -s * H * .1)], undefined, undefined); again(tool); }); return true;
  }
  const again = name => { if (state.stay && !spec(name).ask && !spec(name).icon) setTimeout(() => { if (!activeDraw) startDraw(name); }); };
  function done(name, o) { // หลังวาดเสร็จและเก็บแล้ว
    if (name === 'anchoredText') { const d = drawings().find(x => x.id === o.id), q = chart.convertToPixel({ dataIndex: o.points[0].dataIndex, value: o.points[0].value }, { paneId: o.paneId }), s = chart.getSize(o.paneId, 'main'); patch(d, { fx: q.x / s.width, fy: q.y / s.height }, false); }
    again(name);
  }
  // Volume Profile แบบปักจุดเริ่ม: ปลายขวาตามแท่งล่าสุด
  function follow() { const t = bars().at(-1)?.timestamp; if (t) for (const d of drawings()) if (d.extendData?.anchor && (d.points[1].timestamp !== t || d.extendData.tf !== state.tf)) { d.points[1] = { ...d.points[1], timestamp: t }; d.extendData = { ...d.extendData, tf: state.tf }; if (chart.getOverlayById(d.id)) chart.overrideOverlay({ id: d.id, points: d.points.map(importPoint), extendData: d.extendData }); } }

  /* ---------- แถบแก้เส้นที่เลือก ---------- */
  const find = id => drawings().find(d => d.id === id), xOf = d => typeof d.extendData === 'string' ? { t: d.extendData } : d.extendData ?? {};
  function patch(d, more, log = true) { const data = { ...xOf(d), ...more }; if (log) edit(() => { d.extendData = data; }); else { d.extendData = data; save(); } chart.overrideOverlay({ id: d.id, extendData: data }); }
  const keep = (d, k) => { const { fill, bg, l, r } = { ...xOf(d), ...k }; (state.looks ??= {})[d.name] = Object.fromEntries(Object.entries({ fill, bg, l, r }).filter(([, v]) => v !== undefined)); };
  const flags = d => ({ lock: lockDraw || !!d.lock, visible: !hideDraw && !d.hide });
  const flagAll = () => { for (const d of drawings()) if (d.lock || d.hide) chart.overrideOverlay({ id: d.id, ...flags(d) }); };
  const DASH = { solid: ['ทึบ', { style: 'solid' }], dashed: ['ประ', { style: 'dashed', dashedValue: [7, 5] }], dotted: ['จุด', { style: 'dashed', dashedValue: [2, 3] }] };
  let bar_ = {};
  function initBar() {
    const mk = (id, textContent, title, onclick) => bar_[id] = el('button', { id: 'd' + id, textContent, title, ariaLabel: title, hidden: true, onclick: e => { const d = find(selected); if (d && !lockDraw) { onclick(d); select(d.id); } e.currentTarget.blur(); } });
    const flip = k => d => { const v = !(k === 'fill' ? xOf(d).fill !== false : xOf(d)[k]); keep(d, { [k]: v }); patch(d, { [k]: v }); };
    bar_.Dash = el('select', { id: 'dDash', title: 'แบบเส้น', ariaLabel: 'แบบเส้น', onchange: e => { restyle(); e.target.blur(); } }, ...Object.entries(DASH).map(([value, [textContent]]) => el('option', { value, textContent })));
    bar_.Bg = el('input', { id: 'dBg', type: 'color', title: 'สีพื้น', ariaLabel: 'สีพื้น', onchange: e => { const d = find(selected); if (d) { keep(d, { bg: e.target.value }); patch(d, { bg: e.target.value }); } } });
    $('drawSize').after(bar_.Dash, bar_.Bg, mk('Fill', 'พื้น', 'เปิดปิดสีพื้น', flip('fill')), mk('L', '⇤', 'ยืดไปทางต้นเส้น', flip('l')), mk('R', '⇥', 'ยืดไปทางปลายเส้น', flip('r')), mk('Text', 'T', 'ใส่หรือแก้ข้อความ', d => setup(d.id)));
    $('drawDel').before(mk('Set', '⚙', 'ตั้งค่าและราคาแต่ละจุด (หรือดับเบิลคลิก)', d => setup(d.id)), mk('Clone', '⧉', 'ทำสำเนา (Ctrl+C, Ctrl+V)', d => paste(JSON.stringify([d]))), mk('Lock', '🔓', 'ล็อกเส้นนี้', d => { edit(() => { d.lock = !d.lock; if (!d.lock) delete d.lock; }); chart.overrideOverlay({ id: d.id, ...flags(d) }); }));
  }
  function mark_(d) { // เรียกจาก select()
    if (!bar_.Dash) return; const o = spec(d.name), x = xOf(d), plain = !FIXED.includes(d.name);
    bar_.Dash.hidden = !plain || !!(o.fib || o.ask || o.icon) || d.name === 'fibonacciLine' || d.name === 'highlighter'; bar_.Dash.value = d.style?.dash ?? 'solid';
    bar_.Fill.hidden = !o.fill; bar_.Fill.setAttribute('aria-pressed', x.fill !== false); bar_.Bg.hidden = !o.fill || x.fill === false; bar_.Bg.value = x.bg ?? d.style?.color ?? BLUE;
    for (const k of ['L', 'R']) { bar_[k].hidden = !o.ext; bar_[k].setAttribute('aria-pressed', !!x[k.toLowerCase()]); }
    bar_.Text.hidden = !o.text; bar_.Set.hidden = isFib(d.name) || d.name === 'volumeProfile'; bar_.Clone.hidden = !!x.anchor; bar_.Lock.hidden = false; bar_.Lock.textContent = d.lock ? '🔒' : '🔓'; bar_.Lock.title = d.lock ? 'ปลดล็อกเส้นนี้' : 'ล็อกเส้นนี้'; if (o.icon) $('drawColor').hidden = true;
  }
  function setup(id) { // หน้าต่างตั้งค่า: ข้อความ + ราคาแต่ละจุด
    const d = find(id); if (!d || lockDraw || d.lock) return; const o = spec(d.name), x = xOf(d), pts = o.free || d.name === 'anchoredText' ? [] : d.points.map((p, i) => [i, p]).filter(([, p]) => Number.isFinite(p.value)), dg = digits(state.symbol);
    const names_ = d.name === 'riskReward' ? ['จุดเข้า', 'TP', 'SL'] : null, was = pts.map(([, p]) => p.value.toFixed(dg)); if (!o.text && !pts.length) return;
    openForm(INFO[d.name]?.name.split(':')[0] ?? 'ตั้งค่า', [...(o.text ? [['ข้อความ', x.t ?? '', 'textarea']] : []), ...pts.map(([i], k) => [names_?.[i] ?? (pts.length > 1 ? `ราคาจุดที่ ${i + 1}` : 'ราคา'), was[k]])], all => {
      const t = o.text ? all.shift() : undefined, v = all.map(s => Number(s.replace(/,/g, ''))); if (o.ask && !t) return 'พิมพ์ข้อความก่อน'; if (all.some((s, i) => !s || !Number.isFinite(v[i]))) return 'ราคาต้องเป็นตัวเลข';
      edit(() => { pts.forEach(([i], k) => { if (all[k] !== was[k]) d.points[i] = { ...d.points[i], value: v[k] }; }); if (o.text && t !== (x.t ?? '')) { d.extendData = { ...x, t }; if (!t) delete d.extendData.t; } });
      chart.overrideOverlay({ id: d.id, points: d.points.map(importPoint), extendData: d.extendData }); select(d.id);
    });
  }
  /* ---------- คัดลอก/วาง และรายการเส้น ---------- */
  const TAG = 'ATV-DRAW:';
  function paste(text) {
    let list; try { list = JSON.parse(text); } catch { return false; } if (!Array.isArray(list) || !ready) return false; let n = 0;
    for (const d of list.slice(0, 50)) {
      if (!usable(d?.name) || !Array.isArray(d.points) || !d.points.length || d.points.length > 1500 || d.points.some(p => !Number.isFinite(p?.value) || p.timestamp != null && !Number.isFinite(p.timestamp))) continue;
      const pane = d.pane && subPanes().includes(d.pane) ? d.pane : 'candle_pane', q = { paneId: pane }, pts = d.points.map(p => { if (p.timestamp == null) p = { ...p, timestamp: bars().at(-1).timestamp }; const k = importPoint(p), i = k.dataIndex ?? idxAt(p.timestamp), s = chart.convertToPixel({ dataIndex: i, value: p.value }, q), v = chart.convertFromPixel([{ x: s.x, y: s.y + 24 }], q)[0].value, L = bars(), j = i + 3; return { dataIndex: j, timestamp: L[j]?.timestamp, value: v }; });
      put(d.name, pts, d.extendData && copy(d.extendData), d.style && copy(d.style), pane); n++;
    }
    return n > 0;
  }
  const typing = e => document.querySelector('dialog[open]') || /INPUT|SELECT|TEXTAREA/.test(e.target?.tagName ?? '');
  addEventListener('copy', e => { const d = !typing(e) && !String(getSelection()) && find(selected); if (!d || xOf(d).anchor) return; e.clipboardData.setData('text/plain', TAG + JSON.stringify([d])); e.preventDefault(); }, true);
  addEventListener('paste', e => { const t = e.clipboardData?.getData('text/plain') ?? ''; if (typing(e) || !t.startsWith(TAG)) return; e.preventDefault(); e.stopImmediatePropagation(); paste(t.slice(TAG.length)); }, true);
  addEventListener('keydown', e => { shift = e.shiftKey; }, true); addEventListener('keyup', e => { shift = e.shiftKey; }, true); addEventListener('pointermove', e => { shift = e.shiftKey; }, true);
  const KEYS = { KeyT: 'segment', KeyH: 'horizontalStraightLine', KeyJ: 'hRay', KeyV: 'verticalStraightLine', KeyC: 'crossLine', KeyF: 'fibonacciLine' };
  function key(e) { // คืน true = รับไปแล้ว
    if (layer && e.key === 'Enter') { layer.end(); return true; }
    if (e.altKey && !e.ctrlKey && !e.metaKey && KEYS[e.code]) { pick(KEYS[e.code]); return true; }
    if (e.key === 'Escape' && menu) { closeMenu(); return true; }
    if (e.key === 'Escape' && !activeDraw && mode_ !== 'cursor') { pick('cursor'); return true; }
    return false;
  }
  function openList() {
    let dlg = $('objDlg'); if (!dlg) { dlg = el('dialog', { id: 'objDlg' }, el('div', { className: 'dlgHead' }, el('b', { textContent: 'เส้นที่วาดไว้' }), el('button', { textContent: '✕', ariaLabel: 'ปิด', onclick: () => dlg.close() })), el('div', { id: 'objList' })); dlg.addEventListener('mousedown', e => { if (e.target === dlg) dlg.close(); }); document.body.append(dlg); }
    const fill = () => { const act = (textContent, title, fn, pressed) => el('button', { textContent, title, ariaLabel: title, ariaPressed: String(!!pressed), onclick: () => { fn(); fill(); } });
      $('objList').replaceChildren(...(drawings().length ? drawings().slice().reverse().map(d => { const t = INFO[d.name], x = xOf(d), v = d.points[0].value; const row = el('div', { className: 'obj' + (d.hide ? ' off' : '') }, el('button', { className: 'go', innerHTML: svg(t?.icon ?? 'M4 11h14'), title: 'ไปที่เส้นนี้', onclick: () => { dlg.close(); if (d.points[0].timestamp <= bars().at(-1).timestamp && needsTime(d)) chart.scrollToTimestamp(Math.max(...d.points.map(p => Math.min(p.timestamp, bars().at(-1).timestamp)))); if (!d.hide) select(d.id); } }, el('span', { textContent: (t?.name ?? d.name).split(':')[0] }), el('small', { textContent: x.t ? String(x.t).slice(0, 24) : Number.isFinite(v) ? v.toFixed(digits(state.symbol)) : '' })),
        act(d.hide ? '🙈' : '👁', d.hide ? 'แสดง' : 'ซ่อน', () => { edit(() => { if (d.hide) delete d.hide; else d.hide = true; }); chart.overrideOverlay({ id: d.id, ...flags(d) }); if (d.hide && selected === d.id) select(null); }, d.hide), act(d.lock ? '🔒' : '🔓', d.lock ? 'ปลดล็อก' : 'ล็อก', () => { edit(() => { if (d.lock) delete d.lock; else d.lock = true; }); chart.overrideOverlay({ id: d.id, ...flags(d) }); }, d.lock), act('✕', 'ลบ', () => deleteDrawing(d.id))); row.dataset.id = d.id; return row; }) : [el('p', { textContent: `ยังไม่มีเส้นบน ${state.symbol}` })])); };
    fill(); dlg.showModal();
  }
  /* ---------- ซูมตามกรอบที่ลาก ---------- */
  let zoomed = null;
  function zoom() {
    if (zoomed) { const { space, right } = zoomed; zoomed = null; chart.setBarSpace(space); right == null ? chart.scrollToRealTime() : chart.scrollToDataIndex(right); return markActions(); }
    cancelDraw(); const c = $('chart'), box = el('div', { id: 'freeLayer' }), sel = el('div', { className: 'zoomBox', hidden: true }); box.append(sel); Object.assign(box.style, { left: c.offsetLeft + 'px', top: c.offsetTop + 'px', width: c.clientWidth + 'px', height: c.clientHeight + 'px' }); $('stage').append(box); layer = { box, id: 'zoom', name: 'zoom', end: () => cancelDraw() }; activeDraw = { id: 'zoom', name: 'zoom' }; markTool(); let a = null;
    box.onpointerdown = e => { box.setPointerCapture(e.pointerId); a = e.offsetX; }; box.onpointermove = e => { if (a == null) return; const x = e.clientX - box.getBoundingClientRect().left; sel.hidden = false; Object.assign(sel.style, { left: Math.min(a, x) + 'px', width: Math.abs(x - a) + 'px' }); };
    box.onpointerup = e => { const x = e.clientX - box.getBoundingClientRect().left, from = a; a = null; if (from == null || Math.abs(x - from) < 8) return cancelDraw(); const q = { paneId: 'candle_pane' }, [i, j] = chart.convertFromPixel([{ x: Math.min(from, x), y: 5 }, { x: Math.max(from, x), y: 5 }], q).map(k => k.dataIndex), W = chart.getSize('candle_pane', 'main').width, r = chart.getVisibleRange(); cancelDraw(); zoomed = { space: chart.getBarSpace(), right: r.realTo >= bars().length ? null : r.realTo - 1 }; chart.setBarSpace(Math.min(50, W / Math.max(3, j - i + 1))); chart.scrollToDataIndex(j); markActions(); };
  }
  // ข้อความติดจอ: ลากแล้วจำตำแหน่งเป็นสัดส่วนของจอ
  let grab = null;
  function dragText(kind, { overlay: o, x, y }) {
    const d = o.name === 'anchoredText' && find(o.id); if (!d) return; const s = chart.getSize(o.paneId, 'main'), g = xOf(d);
    if (kind === 'start') grab = { x, y, fx: g.fx, fy: g.fy }; else if (grab) { const m = { fx: Math.max(.02, Math.min(.98, grab.fx + (x - grab.x) / s.width)), fy: Math.max(.02, Math.min(.98, grab.fy + (y - grab.y) / s.height)) }; if (kind === 'move') chart.overrideOverlay({ id: d.id, extendData: { ...g, ...m } }); else { grab = null; patch(d, m); } }
  }
  return { build, show, pick, begin, stop, grow, done, follow, select: mark_, setup, flags, flagAll, key, openList, zoom, initBar, dragText, isFib, fibDef, fibKeep, penOf, penKeep, dataOf, put, paste, find, info: INFO, groups: GROUPS, over: OVER, errs, regress, openMenu, closeMenu,
    dash: k => (DASH[k] ?? DASH.solid)[1], get erasing() { return mode_ === 'eraser'; }, get zoomed() { return !!zoomed; }, set rebuild(fn) { rebuild = fn; }, get dashNow() { return bar_.Dash?.hidden === false ? bar_.Dash.value : 'solid'; } };
})();
