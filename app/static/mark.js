'use strict';
/* จุดของผม (ปิดไว้ เปิดด้วย MARK.init() ดู custom/indicators/_my-marks.js): ผู้ใช้จิ้มบนกราฟว่าจะเข้าและออกตรงไหน เก็บที่ server (data/marks.json) ไว้ทบทวน ไม่ใช่ออเดอร์
   ใน Replay กดแล้วเข้า/ออกที่ราคาปิดล่าสุดทันที (ย้อนไปจิ้มแท่งเก่าไม่ได้ เหมือนเล่นสด) และโดน SL เองเมื่อเดินถึง
   m = { id, symbol, side, tf, entry:{t,p}, seen, exit:{t,p}|null, exitTf, sl, replay, at, exitAt, why, whyOut, made }  t = เวลาเริ่มแท่งที่จิ้ม, seen = แท่งขวาสุดที่เห็นตอนจิ้ม (เห็นอนาคตไปแค่ไหน) */
const MARK = (() => {
  const COLOR = { buy: '#1f5eff', sell: '#d32f3c' }, NAME = { buy: 'ซื้อ', sell: 'ขาย' };
  let live = false, list = [], cur = null, wait = null, down = null, placed = 0, note = '', queue = Promise.resolve(); // wait = buy | sell | exit
  const mine = () => list.filter(m => m.symbol === state.symbol).sort((a, b) => a.entry.t - b.entry.t || a.made - b.made);
  const gain = m => m.exit ? (m.exit.p - m.entry.p) * (m.side === 'buy' ? 1 : -1) : null;
  // ใน Replay เห็นเฉพาะจุดที่เกิดก่อนเวลาที่ดูอยู่
  const shown = m => !REPLAY.on || (m.at ?? m.entry.t + 1) <= REPLAY.T, outNow = m => m.exit && (!REPLAY.on || (m.exitAt ?? m.exit.t + 1) <= REPLAY.T);
  const held = () => REPLAY.on ? mine().findLast(m => m.replay && !m.exit && shown(m)) : null;
  const signed = v => `${v >= 0 ? '+' : '−'}${fmt(Math.abs(v), state.symbol)}`;

  klinecharts.registerOverlay({ name: 'myMark', totalStep: 3, needDefaultPointFigure: false, needDefaultXAxisFigure: false, needDefaultYAxisFigure: false,
    createPointFigures: ({ overlay, coordinates: [a, b], yAxis }) => {
      const { m, n, on, out } = overlay.extendData ?? {}; if (!m || !a) return [];
      const color = COLOR[m.side], d = m.side === 'buy' ? 1 : -1, figs = []; // ลูกศรชี้ที่ราคาพอดี: ซื้อ = อยู่ใต้, ขาย = อยู่เหนือ
      const chip = (x, y, text, bg) => ({ type: 'text', attrs: { x, y, text, align: 'center', baseline: 'middle' }, styles: { color: '#fff', backgroundColor: bg, borderColor: on ? '#ffc400' : '#ffffff', borderSize: on ? 2 : 1, size: 12, weight: 'bold', paddingLeft: 6, paddingRight: 6, paddingTop: 3, paddingBottom: 3, borderRadius: 4 } });
      if (m.sl) { const y = yAxis.convertToPixel(m.sl); figs.push({ type: 'line', attrs: { coordinates: [{ x: a.x - 14, y }, { x: Math.max(a.x + 60, out ? b.x : 0), y }] }, styles: { style: 'solid', color: '#e65100', size: 2 } }, { type: 'text', attrs: { x: a.x - 18, y, text: 'SL', align: 'right', baseline: 'middle' }, styles: { color: '#e65100', backgroundColor: 'transparent', size: 11, weight: 'bold' } }); }
      if (out && b) {
        const v = gain(m), bg = v >= 0 ? '#00796b' : '#6a1b9a';
        figs.push({ type: 'line', attrs: { coordinates: [a, b] }, styles: { style: 'dashed', color, size: on ? 3 : 2, dashedValue: [5, 4] } },
          { type: 'circle', attrs: { x: b.x, y: b.y, r: 5 }, styles: { style: 'stroke_fill', color: bg, borderColor: '#ffffff', borderSize: 2 } }, chip(b.x, b.y - 20 * d, `${n} ออก ${signed(v)}`, bg));
      }
      figs.push({ type: 'polygon', attrs: { coordinates: [a, { x: a.x - 8, y: a.y + 14 * d }, { x: a.x + 8, y: a.y + 14 * d }] }, styles: { style: 'stroke_fill', color, borderColor: '#ffffff', borderSize: 1 } }, chip(a.x, a.y + 27 * d, `${n} ${NAME[m.side]}`, color));
      return figs;
    } });

  function draw() { // จุดเก็บเป็นเวลา จึงตามไปทุก TF; จุดที่เก่ากว่าแท่งที่โหลดไว้จะขึ้นเมื่อเลื่อนไปถึง
    chart.removeOverlay({ groupId: 'mark' }); const L = chart.getDataList(); if (!ready || !L.length || !live || !state.mark || hideDraw) return;
    const at = q => ({ timestamp: L[idxAt(q.t)].timestamp, value: q.p });
    mine().forEach((m, i) => { if (m.entry.t < L[0].timestamp || !shown(m)) return; const out = outNow(m);
      chart.createOverlay({ name: 'myMark', id: 'mark_' + m.id, groupId: 'mark', lock: true, zLevel: 5, extendData: { m, n: i + 1, on: m === cur, out }, points: [at(m.entry), at(out ? m.exit : m.entry)],
        onClick: () => { if (!wait && Date.now() - placed > 400) { cur = m; note = ''; show(); } return true; }, onRightClick: () => true }, 'candle_pane'); });
  }
  function show() {
    if (!live) return;
    const bar = $('markBar'), was = bar.hidden; bar.hidden = !state.mark; if (was !== bar.hidden) chart.resize();
    $('markBtn')?.setAttribute('aria-pressed', !!state.mark); $('chart').classList.toggle('marking', !!wait);
    if (cur && (cur.symbol !== state.symbol || !list.includes(cur))) { cur = null; if (wait === 'exit') wait = null; }
    if (cur && !shown(cur)) cur = null; const pos = held(); if (pos && !cur) cur = pos;
    draw(); if (!state.mark) return; const last = chart.getDataList().at(-1);
    const all = mine(), done = all.filter(m => m.exit).length, n = cur ? all.indexOf(cur) + 1 : 0;
    for (const b of bar.querySelectorAll('[data-w]')) { const s = b.dataset.w, sign = s === 'buy' ? '▲' : '▼'; b.setAttribute('aria-pressed', wait === s); b.textContent = pos && pos.side !== s ? `${sign} ปิดไม้นี้` : `${sign} ผมจะ${NAME[s]}`; b.disabled = !!pos && pos.side === s; }
    $('markSay').textContent = note || (pos && cur === pos && last ? `ถือไม้ ${n} ${NAME[pos.side]} ${fmt(pos.entry.p, pos.symbol)} · ตอนนี้ ${signed((last.close - pos.entry.p) * (pos.side === 'buy' ? 1 : -1))}` : REPLAY.on && !cur ? 'กดซื้อ/ขาย = เข้าที่ราคาปิดแท่งล่าสุดทันที' : wait === 'exit' ? `ไม้ ${n}: คลิกจุดที่จะออก (ยังไม่ออก กด Esc)` : wait ? `คลิกจุดที่จะ${NAME[wait]}บนกราฟ` : cur ? `ไม้ ${n} ${NAME[cur.side]} ${fmt(cur.entry.p, cur.symbol)}${outNow(cur) ? ` → ${fmt(cur.exit.p, cur.symbol)} (${signed(gain(cur))})` : ' · ยังไม่ออก'}` : 'กดซื้อหรือขาย แล้วคลิกจุดเข้าบนกราฟ');
    $('markEdit').hidden = !cur; if (cur) { if (document.activeElement !== $('markIn')) $('markIn').value = cur.why ?? ''; if (document.activeElement !== $('markOut')) $('markOut').value = cur.whyOut ?? ''; $('markOut').parentElement.hidden = !outNow(cur); $('markExit').textContent = cur.exit ? 'ย้ายจุดออก' : REPLAY.on ? 'ออกตรงนี้' : 'ใส่จุดออก'; $('markExit').hidden = REPLAY.on && !!cur.exit; if (document.activeElement !== $('markSl')) $('markSl').value = cur.sl ?? ''; }
    $('markSum').textContent = all.length ? `จิ้มแล้ว ${all.length} ไม้${done < all.length ? ` (ยังไม่ออก ${all.length - done})` : ''}` : '';
  }
  // ส่งทีละคำสั่งตามลำดับ ถ้าไม่ถึง server จะลองใหม่เอง จุดยังอยู่บนกราฟระหว่างนั้น
  const post = (path, body) => fetch(`/api/marks${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-chart': '1' }, body: JSON.stringify(body) }).then(async r => { if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || `HTTP ${r.status}`); return r.json(); });
  const HOLD = 'any-tradingview-mark:'; // จุดที่ยังส่งไม่ถึง server เก็บใน browser ก่อน รีเฟรชแล้วจึงไม่หาย
  const hold = m => { try { if (m.dirty) { const { dirty, ...body } = m; localStorage.setItem(HOLD + m.id, JSON.stringify(body)); } else localStorage.removeItem(HOLD + m.id); } catch { /* browser เต็ม: ยังลองส่งต่อ */ } };
  function store(m) {
    m.dirty = true; hold(m);
    queue = queue.then(async () => { if (!m.dirty || !list.includes(m)) return; m.dirty = false; const { dirty, ...body } = m; try { m.made = (await post('', body)).made; if (!m.dirty) hold(m); if (note.startsWith('บันทึก')) { note = ''; show(); } } catch (e) { m.dirty = true; note = `บันทึกไม่ได้ กำลังลองใหม่: ${typeof e.message === 'string' ? e.message : ''}`; show(); } });
  }
  // Replay: เข้า/ออกที่ราคาปิดล่าสุดทันที; ถือไม้อยู่แล้วกดฝั่งตรงข้าม = ปิดไม้
  function now(w) {
    const last = chart.getDataList().at(-1), pos = held(); if (!last) return; wait = null; note = ''; const spot = { t: last.timestamp, p: last.close };
    if (pos && w === pos.side) { note = `ถือไม้${NAME[w]}อยู่แล้ว กดอีกฝั่งเพื่อปิด`; cur = pos; return show(); }
    const m = pos ?? (w === 'exit' && cur && !cur.exit ? cur : null);
    if (m) { if (spot.t < m.entry.t) return; close(m, spot); }
    else if (w !== 'exit') { cur = { id: 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7), symbol: state.symbol, side: w, tf: state.tf, entry: spot, seen: REPLAY.far, exit: null, exitTf: null, sl: null, replay: true, at: REPLAY.T, exitAt: null, why: '', whyOut: '', made: Date.now() }; list.push(cur); store(cur); }
    show();
  }
  function close(m, spot, why) { m.exit = spot; m.exitTf = state.tf; m.exitAt = REPLAY.T; if (why) m.whyOut = why; cur = m; store(m); }
  // ราคาที่เพิ่งเดินผ่าน: โดน SL = ออกที่ SL หรือราคาเปิดถ้ากระโดดข้าม
  function step(seg) {
    const m = held(), s = m?.side === 'buy' ? 1 : -1, last = chart.getDataList().at(-1); let hit = false;
    if (m?.sl && seg && last && m.at < REPLAY.T && (s > 0 ? seg.low <= m.sl : seg.high >= m.sl)) { hit = true; close(m, { t: last.timestamp, p: s > 0 ? Math.min(m.sl, seg.open) : Math.max(m.sl, seg.open) }, 'โดน SL'); note = `ไม้ ${mine().indexOf(m) + 1} โดน SL (${signed(gain(m))})`; }
    else note = ''; show(); return hit;
  }
  const stop = () => { wait = null; note = ''; if (list) show(); };
  function arm(w) { if (!ready || !list || (REPLAY.open && !REPLAY.on)) return; if (!state.mark) { state.mark = true; save(); } if (REPLAY.on) return now(w); if (hideDraw) toggle('hide'); cancelDraw(); select(null); wait = wait === w ? null : w; if (w !== 'exit') cur = null; note = ''; show(); }
  function place(x, y) {
    const L = chart.getDataList(), main = chart.getSize('candle_pane', 'main'), pane = chart.getSize('candle_pane');
    if (!L.length || x < 0 || x > main.width || y < pane.top || y > pane.top + pane.height) return;
    const q = chart.convertFromPixel({ x, y }, { paneId: 'candle_pane', absolute: true }), i = Math.max(0, Math.min(L.length - 1, q.dataIndex)), k = L[i];
    const spot = { t: k.timestamp, p: +Math.max(k.low, Math.min(k.high, q.value)).toFixed(digits(state.symbol)) }; // ราคาต้องเป็นราคาที่แท่งนั้นมีจริง
    const seen = L[Math.max(0, Math.min(L.length, chart.getVisibleRange().to) - 1)].timestamp; placed = Date.now(); note = '';
    if (wait === 'exit') {
      if (spot.t < cur.entry.t) { note = 'จุดออกต้องอยู่หลังจุดเข้า คลิกใหม่'; return show(); }
      cur.exit = spot; cur.exitTf = state.tf; cur.exitAt = null; wait = null;
    } else {
      cur = { id: 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7), symbol: state.symbol, side: wait, tf: state.tf, entry: spot, seen: Math.max(seen, spot.t), exit: null, exitTf: null, sl: null, replay: false, at: null, exitAt: null, why: '', whyOut: '', made: Date.now() };
      list.push(cur); wait = 'exit';
    }
    store(cur); show();
  }
  function del() {
    if (!cur || !confirm('ลบไม้นี้?')) return; const m = cur; m.dirty = false; hold(m); list = list.filter(x => x !== m); cur = wait = null; note = ''; show();
    queue = queue.then(() => post('/delete', { id: m.id })).catch(e => { list.push(m); note = `ลบไม่ได้: ${e.message}`; show(); });
  }
  const set = () => { if (state.mark) { wait = null; cur = null; } state.mark = !state.mark; note = ''; save(); show(); };
  function init() {
    if (live) return; live = true;
    $('markBtn').hidden = false; $('markBtn').onclick = e => { set(); e.currentTarget.blur(); };
    $('markBar').append(...['buy', 'sell'].map(s => { const b = el('button', { textContent: s === 'buy' ? '▲ ผมจะซื้อ' : '▼ ผมจะขาย', title: s === 'buy' ? 'แล้วคลิกจุดเข้าบนกราฟ (กด =)' : 'แล้วคลิกจุดเข้าบนกราฟ (กด -)', onclick: e => { arm(s); e.currentTarget.blur(); } }); b.dataset.w = s; return b; }),
      el('span', { id: 'markSay', role: 'status' }), el('span', { id: 'markEdit', hidden: true },
        el('label', {}, 'SL', el('input', { id: 'markSl', inputMode: 'decimal', autocomplete: 'off', placeholder: 'ราคา', title: 'จุดยอมแพ้ ใน Replay จะปิดไม้ให้เองเมื่อราคาถึง' })), el('label', {}, 'เข้าเพราะ', el('input', { id: 'markIn', maxLength: 300, autocomplete: 'off', placeholder: 'ไม่ใส่ก็ได้' })), el('label', {}, 'ออกเพราะ', el('input', { id: 'markOut', maxLength: 300, autocomplete: 'off', placeholder: 'ไม่ใส่ก็ได้' })),
        el('button', { id: 'markExit', onclick: e => { arm('exit'); e.currentTarget.blur(); } }), el('button', { id: 'markDel', textContent: 'ลบ', onclick: e => { e.currentTarget.blur(); del(); } })), el('span', { className: 'grow' }), el('span', { id: 'markSum' }));
    for (const [id, key] of [['markIn', 'why'], ['markOut', 'whyOut']]) { let of = null; $(id).onfocus = () => { of = cur; }; $(id).onblur = () => { const v = $(id).value.trim(), m = of; of = null; if (m && list.includes(m) && v !== (m[key] ?? '')) { m[key] = v; store(m); } show(); }; $(id).onkeydown = e => { if (e.key === 'Enter' || e.key === 'Escape') { if (e.key === 'Escape') $(id).value = of?.[key] ?? ''; e.stopPropagation(); e.target.blur(); } }; }
    { const i = $('markSl'); let of = null; i.onfocus = () => { of = cur; }; i.onkeydown = e => { if (e.key === 'Enter' || e.key === 'Escape') { if (e.key === 'Escape') i.value = of?.sl ?? ''; e.stopPropagation(); i.blur(); } };
      i.onblur = () => { const m = of, t = i.value.replace(/,/g, '').trim(), v = t ? +(+t).toFixed(digits(state.symbol)) : null; of = null; if (!m || !list.includes(m) || v === (m.sl ?? null)) return show();
        if (v !== null && !(v > 0 && (v - m.entry.p) * (m.side === 'buy' ? 1 : -1) < 0)) note = `SL ของไม้${NAME[m.side]}ต้อง${m.side === 'buy' ? 'ต่ำ' : 'สูง'}กว่าจุดเข้า`; else { m.sl = v; note = ''; store(m); } show(); }; }
    const pos = e => { const r = $('chart').getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    // ลากเลื่อนกราฟได้ระหว่างรอจิ้ม: นับเฉพาะคลิกที่เมาส์ไม่ขยับ
    $('chart').addEventListener('pointerdown', e => { down = wait && e.button === 0 && e.isPrimary ? pos(e) : null; }, true);
    addEventListener('pointerup', e => { const [x, y] = pos(e), d = down; down = null; if (d && wait && Math.hypot(x - d[0], y - d[1]) < 5) place(x, y); }, true);
    document.addEventListener('keydown', e => {
      if (document.querySelector('dialog[open]') || /INPUT|SELECT/.test(e.target.tagName) || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
      if (e.key === 'Escape' && wait) { e.stopPropagation(); wait = null; note = ''; return show(); }
      if (e.code === 'Equal' || e.code === 'NumpadAdd') arm('buy'); else if (e.code === 'Minus' || e.code === 'NumpadSubtract') arm('sell');
    }, true);
    setInterval(() => list.forEach(m => m.dirty && store(m)), 5000);
    for (const k of Object.keys(localStorage)) if (k.startsWith(HOLD)) try { const m = JSON.parse(localStorage.getItem(k)); if (m?.id && m.entry) { m.dirty = true; list.push(m); } } catch { localStorage.removeItem(k); }
    const load = () => api('marks').then(all => { const own = new Set(list.map(m => m.id)); list.push(...all.filter(m => !own.has(m.id))); show(); list.forEach(m => m.dirty && store(m)); }).catch(() => setTimeout(load, 3000)); load();
  }
  return { init, draw, show, set, arm, step, stop, get list() { return list; }, get cur() { return cur; }, get wait() { return wait; }, mine };
})();
