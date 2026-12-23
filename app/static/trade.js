'use strict';
// ปุ่มซื้อ/ขาย, เส้น SL/TP บนกราฟ และแถบพอร์ตข้างล่าง ใช้ตัวช่วยจาก app.js (state, chart, api, el, quotes, ...)
// โหมด paper = พอร์ตจำลองใน server ของเราเอง, mt5 = บัญชีที่ MT5 ล็อกอินอยู่ (server ยอมส่งเฉพาะเดโม)
const TRADE = (() => {
  const T = state.trade = { mode: 'paper', open: false, bar: false, height: 190, tab: 'pos', span: 'all', lots: {}, sl: true, tp: true, risk: 1, ...state.trade };
  const MODE = { paper: 'พอร์ตจำลอง', mt5: 'MT5 เดโม' }, SIDE = { buy: 'ซื้อ', sell: 'ขาย' }, WHY = { sl: 'โดน SL', tp: 'ถึง TP', manual: 'ปิดเอง', stopout: 'เงินหมด' };
  const SPANS = { day: ['วันนี้', 0], week: ['7 วัน', 7], month: ['30 วัน', 30], all: ['ทั้งหมด', Infinity] };
  let snap = null, hist = [], histSig = '', specs = {}, draft = null, drag = null, armed = '', armTimer, toastTimer, pollId = 0, busy = false, looping = false, provider = '';
  const lines = new Map(); // key -> { node, row }
  const dir = side => side === 'buy' ? 1 : -1, q = () => quotes[state.symbol];
  const unit = () => (snap?.currency ?? 'USD') === 'USD' ? '$' : snap.currency + ' ';
  const money = (v, plus) => v == null ? '–' : `${v < 0 ? '−' : plus && v > 0 ? '+' : ''}${unit()}${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const lotText = v => String(+(+v).toFixed(8)), when = ms => ms ? new Date(ms + tzShift() * 36e5).toISOString().slice(2, 16).replace('T', ' ') : '–';
  const round = (v, s = state.symbol) => +v.toFixed(digits(s));
  const gain = (symbol, side, volume, from, to) => { const s = specs[symbol]; return s ? (to - from) * dir(side) / s.tickSize * s.tickValue * volume : null; };
  const color = v => v > 0 ? 'up' : v < 0 ? 'down' : '';

  function toast(text, bad) {
    const t = $('toast'); t.textContent = text; t.className = bad ? 'bad' : ''; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, bad ? 7000 : 4000);
  }
  // key ใหม่ทุกการกด: ถ้าคำสั่งเดิมไปถึง server สองรอบ จะถูกทำครั้งเดียว
  async function send(path, body) {
    if (busy) return false;
    busy = true; document.body.classList.add('sending'); const mode = T.mode;
    try {
      const r = await fetch(`/api/trade/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-chart': '1' }, body: JSON.stringify({ mode, key: crypto.randomUUID(), ...body }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(typeof j.detail === 'string' ? j.detail : 'ค่าที่ใส่ไม่ถูกต้อง');
      return j;
    } catch (e) { toast(e instanceof TypeError ? 'โปรแกรมไม่ตอบ ไม่รู้ผลของคำสั่ง ดูรายการไม้ก่อนกดซ้ำ' : e.message, true); return false; }
    finally { busy = false; document.body.classList.remove('sending'); await poll(); }
  }
  async function poll() {
    const id = ++pollId, mode = T.mode;
    try {
      const s = await api('trade', { mode }); if (id !== pollId || mode !== T.mode) return;
      snap = s; const sig = mode + s.positions.map(p => `${p.id}:${p.volume}`).join() + '|' + s.orders.map(o => o.id).join();
      if (sig !== histSig) {
        const h = await api('trade/history', { mode }); if (mode !== T.mode) return;
        const last = histSig.startsWith(mode) ? hist.at(-1)?.closeTime ?? 0 : Infinity; hist = h; histSig = sig;
        for (const x of h) if (x.closeTime > last && x.reason !== 'manual') toast(`${SIDE[x.side]} ${x.symbol} ${WHY[x.reason]} ${money(x.profit, true)}`);
        renderBody();
      }
    } catch (e) { if (id !== pollId || mode !== T.mode) return; snap = { mode, ready: false, reason: e.message, positions: snap?.mode === mode ? snap.positions : [], orders: snap?.mode === mode ? snap.orders : [] }; }
    for (const s of new Set([state.symbol, ...snap.positions.map(p => p.symbol)])) if (s && (!specs[s] || Date.now() - specs[s].at > 3e5)) api('spec', { symbol: s }).then(v => { specs[s] = { ...v, at: Date.now() }; if (s === state.symbol) { fixLot(); tick(); } }).catch(() => {});
    render();
  }
  function setMode(mode) {
    if (mode === T.mode || busy || (mode === 'mt5' && provider !== 'mt5')) return;
    T.mode = mode; snap = null; hist = []; histSig = ''; save(); render(); renderBody(); poll();
  }

  /* ---------- ปุ่มขาย/ซื้อบนกราฟ ---------- */
  const lot = () => T.lots[state.symbol] ?? specs[state.symbol]?.start ?? specs[state.symbol]?.min ?? .01;
  function setLot(v, typed) {
    const s = specs[state.symbol]; if (!s || !Number.isFinite(v)) return fixLot();
    if (typed && (v > s.max || v < s.min)) toast(`${state.symbol} ใส่ได้ ${lotText(s.min)} ถึง ${lotText(s.max)} lot จึงปรับให้`, true);
    T.lots[state.symbol] = +Math.min(s.max, Math.max(s.min, Math.round(v / s.step) * s.step)).toFixed(8); save(); fixLot(); showDraft();
  }
  const readLot = t => parseFloat(/^\s*0,/.test(t) ? t.replace(',', '.') : t.replace(/,(?=\d{3}(?!\d))/g, '').replace(',', '.')); // 1,000 = หนึ่งพัน แต่ 0,01 = 0.01
  const fixLot = () => { for (const i of [$('lot'), $('tLot')]) if (document.activeElement !== i) i.value = lotText(lot()); };
  function tick() {
    const k = q(), s = state.symbol;
    $('sellBtn').lastChild.textContent = fmt(k?.bid, s); $('buyBtn').lastChild.textContent = fmt(k?.ask, s);
    $('spread').textContent = k ? `ห่าง ${(k.ask - k.bid).toFixed(digits(s))}` : '';
    $('sellBtn').disabled = $('buyBtn').disabled = !k?.bid || !ready || sock?.readyState !== 1; // หลุดการเชื่อมต่อ ราคาบนปุ่มเก่าแล้ว
    if (draft && draft.symbol !== s) closeTicket();
    if (draft) showDraft();
  }

  /* ---------- หน้าต่างสั่งซื้อขาย ---------- */
  const entry = () => draft.price ?? (draft.side === 'buy' ? q()?.ask : q()?.bid);
  function reach() { // ระยะตั้งต้นของ SL: 1.5 เท่าของความกว้างแท่งเฉลี่ย 14 แท่ง เป็นแค่จุดเริ่มให้ลากต่อ
    const d = chart.getDataList().slice(-14), k = q(); return Math.max(1.5 * d.reduce((s, b) => s + b.high - b.low, 0) / (d.length || 1), 5 * (k.ask - k.bid));
  }
  function openTicket(side) {
    if (!q() || !ready) return;
    if (draft?.side === side) return closeTicket();
    const at = side === 'buy' ? q().ask : q().bid, r = reach() * dir(side);
    draft = { symbol: state.symbol, side, price: null, sl: T.sl ? round(at - r) : null, tp: T.tp ? round(at + 2 * r) : null };
    $('ticket').hidden = false; fixLot(); showDraft(true);
  }
  function closeTicket() { draft = null; $('ticket').hidden = true; $('sellBtn').classList.remove('on'); $('buyBtn').classList.remove('on'); render(); }
  function flip(side) {
    if (!draft || draft.side === side) return;
    const at = draft.price ?? (side === 'buy' ? q().ask : q().bid); // สลับฝั่ง: SL/TP พลิกข้ามราคาเข้า ระยะเท่าเดิม
    draft.side = side; for (const k of ['sl', 'tp']) if (draft[k]) draft[k] = round(2 * at - draft[k]); showDraft(true);
  }
  function level(k, on) { T[k] = on; save(); draft[k] = on ? round(entry() + (k === 'sl' ? -1 : 2) * reach() * dir(draft.side)) : null; showDraft(true); }
  function problem() {
    const { side, price, sl, tp } = draft, k = q(), b = price ?? k.bid, a = price ?? k.ask, s = specs[draft.symbol];
    if (!snap) return 'กำลังโหลดพอร์ต';
    if (sock?.readyState !== 1) return 'หลุดการเชื่อมต่อ รอสักครู่';
    if (!snap.ready) return snap.reason;
    if (!s) return 'กำลังโหลดข้อมูล symbol';
    if ([price, sl, tp].some(v => v != null && !(v > 0))) return 'ใส่ราคาเป็นตัวเลขมากกว่า 0';
    if (price === (side === 'buy' ? k.ask : k.bid)) return 'ราคารอเข้าเท่ากับราคาปัจจุบัน';
    if (sl != null && (side === 'buy' ? sl >= b : sl <= a)) return `SL ต้อง${side === 'buy' ? 'ต่ำ' : 'สูง'}กว่าราคาเข้า`;
    if (tp != null && (side === 'buy' ? tp <= b : tp >= a)) return `TP ต้อง${side === 'buy' ? 'สูง' : 'ต่ำ'}กว่าราคาเข้า`;
    return '';
  }
  function showDraft(fill) {
    if (!draft) return;
    const { side, price, sl, tp, symbol } = draft, at = entry(), v = lot(), put = (id, val) => { if (fill || document.activeElement !== $(id)) $(id).value = val == null ? '' : val.toFixed(digits(symbol)); };
    $('ticket').dataset.side = side; $('sellBtn').classList.toggle('on', side === 'sell'); $('buyBtn').classList.toggle('on', side === 'buy');
    $('tName').textContent = symbol; $('tMode').textContent = MODE[T.mode]; $('tMode').dataset.mode = T.mode;
    for (const b of $('tSide').children) b.setAttribute('aria-pressed', b.value === side);
    for (const b of $('tType').children) b.setAttribute('aria-pressed', (b.value === 'wait') === (price != null));
    $('tPriceRow').hidden = price == null; put('tPrice', price); put('tSl', sl); put('tTp', tp);
    $('tSlOn').checked = sl != null; $('tTpOn').checked = tp != null; $('tSl').disabled = sl == null; $('tTp').disabled = tp == null;
    const loss = sl != null ? gain(symbol, side, v, at, sl) : null, win = tp != null ? gain(symbol, side, v, at, tp) : null, eq = snap?.equity;
    $('tSlSum').textContent = loss == null ? '' : money(loss, true); $('tTpSum').textContent = win == null ? '' : money(win, true);
    $('tRisk').textContent = loss == null ? 'ไม่มี SL: ขาดทุนได้ไม่จำกัด' : `เสี่ยง ${eq > 0 ? (Math.abs(loss) / eq * 100).toFixed(2) : '–'}% ของพอร์ต${win > 0 && loss < 0 ? ` · ได้ต่อเสีย ${(win / -loss).toFixed(2)}` : ''}`;
    const far = 10 ** Math.floor(Math.log10(at / 1000)), each = gain(symbol, 'buy', v, at, at + far); $('tUnit').textContent = each ? `ราคาขยับ ${+far.toFixed(10)} = ได้หรือเสีย ${money(each)}` : '';
    $('tCalc').disabled = !(loss < 0 && eq > 0); const bad = problem();
    $('tErr').textContent = bad; $('tGo').disabled = !!bad || busy;
    $('tGo').textContent = `${price != null ? 'ตั้งรอ' : ''}${SIDE[side]} ${lotText(v)} lot${price != null ? ` ที่ ${fmt(price, symbol)}` : ' ทันที'}`;
    drawLines();
  }
  async function submit() {
    if (!draft || problem()) return;
    const { symbol, side, price, sl, tp } = draft, volume = lot(), r = await send('order', { symbol, side, volume, price, sl, tp });
    if (!r) return showDraft();
    toast(price != null ? `ตั้งรอ${SIDE[side]} ${lotText(volume)} ${symbol} ที่ ${fmt(price, symbol)} แล้ว` : `เปิดไม้${SIDE[side]} ${lotText(volume)} ${symbol}${r.price ? ` ที่ ${fmt(r.price, symbol)}` : ''} แล้ว`);
    closeTicket();
  }
  function calcLot() { // lot ที่ทำให้โดน SL แล้วเสียไม่เกิน % ที่ตั้ง (ปัดลง)
    const s = specs[draft.symbol], one = -gain(draft.symbol, draft.side, 1, entry(), draft.sl), want = snap.equity * T.risk / 100, v = Math.floor(want / one / s.step + 1e-9) * s.step;
    if (v < s.min) return toast(`เสี่ยง ${T.risk}% เปิดไม่ได้: lot เล็กสุด ${s.min} เสี่ยง ${money(one * s.min)} แล้ว ลด lot ไม่ได้อีก`, true);
    setLot(v);
  }

  /* ---------- เส้นบนกราฟ: ราคาเข้า SL TP ลากได้ ---------- */
  function rows() {
    const out = [], add = (src, x, at) => { for (const k of ['sl', 'tp']) if (x[k] != null) out.push({ key: `${src}:${x.id}:${k}`, src, x, kind: k, price: x[k], at }); };
    if (snap) {
      for (const p of snap.positions) if (p.symbol === state.symbol) { out.push({ key: `pos:${p.id}`, src: 'pos', x: p, kind: 'entry', price: p.open }); add('pos', p, p.open); }
      for (const o of snap.orders) if (o.symbol === state.symbol) { out.push({ key: `ord:${o.id}`, src: 'ord', x: o, kind: 'wait', price: o.price }); add('ord', o, o.price); }
    }
    if (draft && q()) { const x = { id: 'new', symbol: draft.symbol, side: draft.side, volume: lot(), sl: draft.sl, tp: draft.tp }; out.push({ key: 'new', src: 'new', x, kind: draft.price != null ? 'wait' : 'entry', price: entry() }); add('new', x, entry()); }
    return out;
  }
  function chip(r) {
    const { x, kind, src } = r, parts = [], btn = (text, title, run) => el('button', { textContent: text, title, onclick: e => { e.stopPropagation(); run(); } });
    if (kind === 'sl' || kind === 'tp') {
      parts.push(el('b', { textContent: kind.toUpperCase() }), el('span', { textContent: money(gain(x.symbol, x.side, x.volume, r.at, r.price), true) }), btn('✕', `เอา ${kind.toUpperCase()} ออก`, () => setLevels(r, null)));
    } else {
      parts.push(el('b', { textContent: `${src === 'new' ? 'ร่าง ' : ''}${kind === 'wait' ? 'รอ' : ''}${SIDE[x.side]} ${lotText(x.volume)}` }));
      if (src === 'pos') parts.push(el('span', { className: color(x.profit), textContent: money(x.profit, true) }));
      if (src !== 'new') for (const k of ['sl', 'tp']) if (x[k] == null) parts.push(btn(k.toUpperCase(), `เพิ่ม ${k.toUpperCase()} แล้วลากปรับ`, () => addLevel(r, k)));
      if (src === 'new') parts.push(btn('✕', 'ปิดหน้าต่างสั่ง', closeTicket));
      else { const key = `x${x.id}`; parts.push(btn(armed === key ? 'กดอีกครั้ง' : '✕', src === 'pos' ? 'ปิดไม้นี้ (กดสองครั้ง)' : 'ยกเลิกคำสั่งรอ (กดสองครั้ง)', () => closeOne(x, key))); }
    }
    return parts;
  }
  const label = r => JSON.stringify([r.price, r.x.volume, r.x.profit, r.x.sl == null, r.x.tp == null, r.x.side, r.kind, r.at, armed === `x${r.x.id}`, specs[r.x.symbol]?.tickValue]);
  function drawLines() {
    const want = rows(), keys = new Set(want.map(r => r.key));
    for (const [k, l] of lines) if (!keys.has(k)) { l.node.remove(); lines.delete(k); if (drag?.key === k) drag = null; }
    for (const r of want) {
      let l = lines.get(r.key);
      if (!l) { l = { node: el('div', {}, el('i'), el('div', { className: 'chip' }), el('em')) }; l.node.onpointerdown = e => grab(e, r.key); $('lines').append(l.node); lines.set(r.key, l); }
      if (drag?.key === r.key) r.price = drag.price;
      const sig = label(r); l.row = r;
      if (l.sig !== sig) { l.sig = sig; l.node.className = `ol ${r.kind === 'sl' || r.kind === 'tp' ? r.kind : r.x.side} ${r.src}${canDrag(r) ? ' drag' : ''}`; l.node.dataset.key = r.key; l.node.children[1].replaceChildren(...chip(r)); l.node.lastChild.textContent = fmt(r.price, r.x.symbol); l.w = 0; }
    }
    if (lines.size && !looping) { looping = true; requestAnimationFrame(place); }
  }
  const canDrag = r => r.kind !== 'entry';
  function place() { // ตามสเกลราคาทุกเฟรม เขียนเฉพาะค่าที่เปลี่ยน
    if (!lines.size) { looping = false; return; }
    requestAnimationFrame(place);
    const pane = chart.getSize('candle_pane'), main = chart.getSize('candle_pane', 'main'), box = $('lines'), hide = !ready || !pane || pane.height < 60 || hideDraw && !draft;
    if (box.hidden !== hide) box.hidden = hide; if (hide) return;
    const css = [pane.top, pane.height, main.width].join(); if (box.dataset.css !== css) { box.dataset.css = css; Object.assign(box.style, { top: pane.top + 'px', height: pane.height + 'px' }); box.style.setProperty('--w', main.width + 'px'); }
    const used = [];
    for (const l of [...lines.values()].map(l => { const y = chart.convertToPixel({ value: l.row.price }, { paneId: 'candle_pane' })?.y; return { l, y }; }).filter(o => Number.isFinite(o.y)).sort((a, b) => a.y - b.y)) {
      const node = l.l.node, y = Math.min(pane.height - 13, Math.max(13, l.y)), off = l.y < 0 ? '▲' : l.y > pane.height ? '▼' : ''; // อยู่นอกจอ: ปักป้ายไว้ที่ขอบ
      l.l.w ||= node.children[1].offsetWidth; let x = 8;
      for (let moved = true; moved;) { moved = false; for (const u of used) if (Math.abs(u.y - y) < 23 && x < u.x + u.w + 5 && u.x < x + l.l.w + 5) { x = u.x + u.w + 5; moved = true; } }
      used.push({ x, y, w: l.l.w }); const at = `${y.toFixed(1)}|${x}|${off}`;
      if (l.l.at !== at) { l.l.at = at; node.style.top = y + 'px'; node.children[1].style.right = x + 'px'; node.dataset.off = off; }
    }
  }
  function grab(e, key) {
    const l = lines.get(key); if (!l || e.button || e.target.tagName === 'BUTTON' || !canDrag(l.row) || busy) return;
    e.preventDefault(); e.stopPropagation(); l.node.setPointerCapture(e.pointerId); drag = { key, price: l.row.price, y0: e.clientY, from: l.row.price };
    l.node.onpointermove = m => {
      if (drag?.key !== key || Math.abs(m.clientY - drag.y0) < 3 && drag.price === drag.from) return;
      const pane = chart.getSize('candle_pane'), y = Math.min(pane.height - 2, Math.max(2, m.clientY - $('stage').getBoundingClientRect().top - pane.top)), p = chart.convertFromPixel({ y }, { paneId: 'candle_pane' })?.value;
      if (!(p > 0)) return; drag.price = round(p);
      const r = lines.get(key).row; if (r.src === 'new') { if (r.kind === 'wait') draft.price = drag.price; else draft[r.kind] = drag.price; showDraft(true); } else drawLines();
    };
    l.node.onpointerup = l.node.onpointercancel = m => {
      l.node.onpointermove = l.node.onpointerup = l.node.onpointercancel = null; const d = drag; if (d?.key !== key) return;
      const r = lines.get(key).row; if (m.type === 'pointercancel' || r.src === 'new' || d.price === d.from) { drag = null; return drawLines(); }
      setLevels(r, d.price).finally(() => { if (drag === d) drag = null; drawLines(); }); // เส้นค้างที่ใหม่จนรู้ผล ถ้าไม่ผ่านจะเด้งกลับ
    };
  }
  async function setLevels(r, price) {
    const { x, kind, src } = r;
    if (src === 'new') { if (kind !== 'wait') { draft[kind] = null; T[kind] = false; save(); } return showDraft(true); }
    await send('modify', { id: x.id, sl: x.sl, tp: x.tp, ...(kind === 'wait' ? { price } : { [kind]: price }) });
  }
  function addLevel(r, k) {
    const { x } = r, now = x.price; if (!now) return;
    send('modify', { id: x.id, sl: x.sl, tp: x.tp, [k]: round(now + (k === 'sl' ? -1 : 2) * reach() * dir(x.side)) });
  }
  async function closeOne(x, key) { // กดสองครั้งภายใน 3 วินาที กันมือลั่น
    clearTimeout(armTimer);
    if (armed !== key) { armed = key; armTimer = setTimeout(() => { armed = ''; render(); }, 3000); return render(); }
    armed = ''; const pos = 'open' in x; if (await send('close', { id: x.id })) toast(pos ? `ปิดไม้${SIDE[x.side]} ${x.symbol} แล้ว` : `ยกเลิกคำสั่งรอ ${x.symbol} แล้ว`);
  }

  /* ---------- แถบพอร์ตข้างล่าง ---------- */
  function render() {
    const s = snap, mt5 = T.mode === 'mt5';
    for (const b of $('modePick').children) { b.setAttribute('aria-pressed', b.value === T.mode); b.hidden = b.value === 'mt5' && provider !== 'mt5'; }
    $('tradeBar').dataset.mode = $('dock').dataset.mode = T.mode; $('barMode').textContent = MODE[T.mode];
    $('tradeBar').hidden = !T.bar; $('barBtn').setAttribute('aria-pressed', T.bar);
    $('dockBtn').textContent = `พอร์ต ${T.open ? '▾' : '▴'}`; $('dockBtn').setAttribute('aria-expanded', T.open);
    $('sums').replaceChildren(...[['ยอดเงิน', money(s?.balance)], ['มูลค่าพอร์ต', money(s?.equity)], ['กำไรที่เปิดอยู่', money(s?.profit, true), color(s?.profit)], ...(mt5 ? [['มาร์จินใช้ไป', money(s?.margin)]] : [])]
      .map(([k, v, c]) => el('span', {}, el('small', { textContent: k }), el('b', { textContent: v, className: c ?? '' }))));
    $('dockWhy').textContent = s && !s.ready ? s.reason : ''; $('resetBtn').hidden = mt5;
    const n = { pos: s?.positions.length, ord: s?.orders.length, hist: hist.length };
    for (const b of $('tabs').children) { b.setAttribute('aria-selected', b.value === T.tab); b.textContent = { pos: 'ไม้ที่เปิด', ord: 'รอเข้า', hist: 'ประวัติ', report: 'สรุปผล' }[b.value] + (n[b.value] ? ` ${n[b.value]}` : ''); }
    $('spanPick').hidden = !['hist', 'report'].includes(T.tab); $('spanPick').value = T.span;
    if (T.tab === 'pos' || T.tab === 'ord') renderBody();
    drawLines();
  }
  const table = (heads, body, empty) => body.length ? el('table', {}, el('thead', {}, el('tr', {}, ...heads.map(h => el('th', { textContent: h })))), el('tbody', {}, ...body)) : el('div', { className: 'empty', textContent: empty });
  const cell = (text, c = '') => el('td', { textContent: text, className: c }), sideCell = s => cell(SIDE[s], s === 'buy' ? 'up' : 'down');
  const row = (symbol, ...cells) => el('tr', { onclick: () => setSymbol(symbol), title: `เปิดกราฟ ${symbol}` }, el('td', {}, el('b', { textContent: symbol })), ...cells);
  const xBtn = (x, text) => { const key = `x${x.id}`; return el('td', {}, el('button', { className: 'xBtn', textContent: armed === key ? 'กดอีกครั้ง' : text, onclick: e => { e.stopPropagation(); closeOne(x, key); } })); };
  function inSpan() {
    const days = SPANS[T.span][1], now = Date.now() + (state.offset ?? 0) * 36e5, shift = tzShift() * 36e5, day0 = Math.floor((now + shift) / 864e5) * 864e5 - shift;
    return hist.filter(h => h.closeTime >= (days ? now - days * 864e5 : day0));
  }
  function renderBody() {
    const box = $('dockBody'); box.hidden = $('dockGrip').hidden = $('dockTabs').hidden = !T.open; if (!T.open) return;
    box.style.height = Math.min(T.height, innerHeight * .6, Math.max(72, $('stage').clientHeight + box.offsetHeight - 150)) + 'px'; // จอเตี้ย: กราฟต้องเหลือ
    if (!snap) return box.replaceChildren(el('div', { className: 'empty', textContent: 'กำลังโหลด…' }));
    if (T.tab === 'pos') box.replaceChildren(table(['Symbol', 'ฝั่ง', 'Lot', 'ราคาเข้า', 'ราคาตอนนี้', 'SL', 'TP', 'กำไร', 'เปิดเมื่อ', ''], snap.positions.map(p => row(p.symbol, sideCell(p.side), cell(lotText(p.volume)), cell(fmt(p.open, p.symbol)), cell(fmt(p.price, p.symbol)), cell(fmt(p.sl, p.symbol)), cell(fmt(p.tp, p.symbol)), cell(money(p.profit, true), color(p.profit)), cell(when(p.openTime)), xBtn(p, 'ปิดไม้'))), 'ยังไม่มีไม้ที่เปิด กด ขาย หรือ ซื้อ บนกราฟเพื่อเริ่ม'));
    else if (T.tab === 'ord') box.replaceChildren(table(['Symbol', 'ฝั่ง', 'ชนิด', 'Lot', 'ราคาที่รอ', 'SL', 'TP', 'ตั้งเมื่อ', ''], snap.orders.map(o => row(o.symbol, sideCell(o.side), cell(o.type === 'limit' ? 'Limit' : 'Stop'), cell(lotText(o.volume)), cell(fmt(o.price, o.symbol)), cell(fmt(o.sl, o.symbol)), cell(fmt(o.tp, o.symbol)), cell(when(o.time)), xBtn(o, 'ยกเลิก'))), 'ไม่มีคำสั่งที่รอเข้า'));
    else if (T.tab === 'hist') {
      const h = inSpan().reverse(); box.replaceChildren(table(['Symbol', 'ฝั่ง', 'Lot', 'ราคาเข้า', 'ราคาออก', 'กำไร', 'ออกเพราะ', 'เปิดเมื่อ', 'ปิดเมื่อ'], h.slice(0, 300).map(x => row(x.symbol, sideCell(x.side), cell(lotText(x.volume)), cell(fmt(x.open, x.symbol)), cell(fmt(x.close, x.symbol)), cell(money(x.profit, true), color(x.profit)), cell(WHY[x.reason]), cell(when(x.openTime)), cell(when(x.closeTime)))), 'ยังไม่มีไม้ที่ปิดในช่วงนี้'));
      if (h.length > 300) box.append(el('div', { className: 'empty', textContent: `แสดง 300 ไม้ล่าสุดจาก ${h.length} ไม้ (สรุปผลนับครบ)` }));
    } else renderReport(box);
  }
  function stats(h, end) { // end = ยอดเงินตอนนี้ ใช้ย้อนหายอดก่อนเริ่มช่วง (ไม่รู้เรื่องฝาก/ถอนใน MT5)
    const win = h.filter(x => x.profit > 0), loss = h.filter(x => x.profit < 0), sum = a => a.reduce((s, x) => s + x.profit, 0), net = sum(h); let bal = end - net, peak = bal, dd = 0, ddPct = 0;
    const curve = [{ t: h[0]?.openTime ?? h[0]?.closeTime, v: 0 }]; let run = 0;
    for (const x of h) { run += x.profit; bal += x.profit; peak = Math.max(peak, bal); if (peak - bal > dd) { dd = peak - bal; ddPct = peak > 0 ? dd / peak * 100 : 0; } curve.push({ t: x.closeTime, v: run, x }); }
    return { n: h.length, net, win: win.length, rate: h.length ? win.length / h.length * 100 : 0, pf: loss.length ? sum(win) / -sum(loss) : null, avgWin: win.length ? sum(win) / win.length : null, avgLoss: loss.length ? sum(loss) / loss.length : null, dd, ddPct, curve };
  }
  function renderReport(box) {
    const h = inSpan(); if (!h.length) return box.replaceChildren(el('div', { className: 'empty', textContent: 'ยังไม่มีไม้ที่ปิดในช่วงนี้ ปิดไม้แรกแล้วสรุปจะขึ้นที่นี่' }));
    const s = stats(h, snap.balance ?? 0), tile = (k, v, note, c) => el('div', { className: 'tile' }, el('small', { textContent: k }), el('b', { textContent: v, className: c ?? '' }), el('small', { textContent: note ?? '' }));
    const by = Object.entries(h.reduce((m, x) => { (m[x.symbol] ??= []).push(x); return m; }, {})).map(([k, a]) => [k, stats(a, 0)]).sort((a, b) => b[1].net - a[1].net);
    box.replaceChildren(el('div', { id: 'report' }, el('div', { id: 'tiles' },
      tile('กำไรสุทธิ', money(s.net, true), 'ไม้ที่ปิดแล้ว', color(s.net)), tile('จำนวนไม้', s.n, `ชนะ ${s.win} · แพ้ ${h.filter(x => x.profit < 0).length}`), tile('ชนะ', s.rate.toFixed(0) + '%', s.n < 30 ? 'ไม้ยังน้อย อย่าเพิ่งเชื่อ' : ''),
      tile('Profit factor', s.pf == null ? '–' : s.pf.toFixed(2), 'กำไรรวม ÷ ขาดทุนรวม'), tile('ชนะเฉลี่ย / แพ้เฉลี่ย', money(s.avgWin), money(s.avgLoss)), tile('ติดลบจากยอดสูงสุด', money(-s.dd), `${s.ddPct.toFixed(1)}% ของพอร์ต`)),
      el('div', { id: 'curve' }, el('small', { textContent: 'กำไรสะสม (นับตอนปิดไม้)' })), el('div', { id: 'bySym' }, table(['Symbol', 'ไม้', 'ชนะ', 'กำไร'], by.map(([k, v]) => row(k, cell(v.n), cell(v.rate.toFixed(0) + '%'), cell(money(v.net, true), color(v.net)))), ''))));
    drawCurve($('curve'), s.curve);
  }
  function drawCurve(box, pts) {
    const W = Math.max(200, box.clientWidth), H = Math.max(90, box.clientHeight - 18), vs = pts.map(p => p.v), lo = Math.min(0, ...vs), hi = Math.max(0, ...vs), L = 6, R = 74, y = v => 10 + (hi - v) / (hi - lo || 1) * (H - 20), x = i => L + i / (pts.length - 1) * (W - L - R);
    const NS = 'http://www.w3.org/2000/svg', n = (t, a, text) => { const e = document.createElementNS(NS, t); for (const k in a) e.setAttribute(k, a[k]); if (text) e.textContent = text; return e; };
    const svg = n('svg', { width: W, height: H, role: 'img', 'aria-label': `กำไรสะสมจบที่ ${money(vs.at(-1), true)}` }), hair = n('line', { y1: 4, y2: H - 4, class: 'hair', visibility: 'hidden' }), dot = n('circle', { r: 4, class: 'dot' }), tip = el('div', { className: 'tip', hidden: true });
    svg.append(n('line', { x1: L, x2: W - R, y1: y(0), y2: y(0), class: 'zero' }), n('path', { d: pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.v).toFixed(1)}`).join(''), class: 'line' }), hair, dot, n('text', { x: W - R + 10, y: y(vs.at(-1)) + 4, class: 'end' }, money(vs.at(-1), true)));
    if (Math.abs(y(0) - y(vs.at(-1))) > 14) svg.append(n('text', { x: W - R + 10, y: y(0) + 4 }, money(0)));
    const show = i => { const p = pts[i]; dot.setAttribute('cx', x(i)); dot.setAttribute('cy', y(p.v)); return p; }; show(pts.length - 1);
    svg.onpointermove = e => { const i = Math.max(0, Math.min(pts.length - 1, Math.round((e.clientX - svg.getBoundingClientRect().left - L) / (W - L - R) * (pts.length - 1)))), p = show(i); hair.setAttribute('x1', x(i)); hair.setAttribute('x2', x(i)); hair.setAttribute('visibility', 'visible');
      tip.textContent = p.x ? `ไม้ที่ ${i} · ${p.x.symbol} ${SIDE[p.x.side]} ${money(p.x.profit, true)} · รวม ${money(p.v, true)} · ${when(p.t)}` : 'เริ่ม'; tip.hidden = false; tip.style.left = Math.min(x(i) + 8, W - tip.offsetWidth - 4) + 'px'; };
    svg.onpointerleave = () => { hair.setAttribute('visibility', 'hidden'); tip.hidden = true; show(pts.length - 1); };
    box.append(svg, tip);
  }
  let kept = null; // ความสูงช่อง indicator ก่อนกางพอร์ต
  function fitPanes() { // กางพอร์ต: ช่อง indicator หดให้กราฟราคาเหลืออย่างน้อยครึ่งหนึ่ง, ย่อพอร์ต: คืนขนาดเดิม
    if (maxed) return; const ids = subPanes(), set = (id, h) => chart.setPaneOptions({ id, height: h }), low = $('chart').clientHeight < 420; // จอเตี้ย เช่น มือถือแนวนอน
    if (!T.open && !low) { chart.resize(); if (kept) for (const id of ids) if (kept[id]) set(id, kept[id]); kept = null; return; }
    const now = kept ?? Object.fromEntries(ids.map(id => [id, chart.getSize(id).height])), base = id => now[id] ?? chart.getSize(id).height;
    const total = ids.reduce((s, id) => s + base(id), 0), room = ($('chart').clientHeight - chart.getSize('x_axis_pane').height) * (low ? .35 : .5);
    if (total > room) { kept = now; for (const id of ids) set(id, Math.max(30, Math.floor(base(id) * room / total))); } else if (kept) { chart.resize(); for (const id of ids) set(id, base(id)); }
    chart.resize();
  }
  function toggleDock(open = !T.open) { T.open = open; save(); render(); renderBody(); fitPanes(); }

  function bindTrade() {
    $('sellBtn').onclick = e => { openTicket('sell'); e.currentTarget.blur(); }; $('buyBtn').onclick = e => { openTicket('buy'); e.currentTarget.blur(); };
    for (const id of ['lot', 'tLot']) { $(id).onchange = e => { setLot(readLot(e.target.value), true); e.target.value = lotText(lot()); }; $(id).onkeydown = e => { if (e.key === 'Enter') e.target.blur(); }; }
    document.querySelectorAll('[data-lot]').forEach(b => { b.onclick = () => { setLot(lot() + b.dataset.lot * (specs[state.symbol]?.step ?? .01)); }; });
    for (const b of $('tSide').children) b.onclick = () => flip(b.value);
    for (const b of $('tType').children) b.onclick = () => { // เริ่มราคารอที่ห่างออกไปครึ่งระยะ SL ฝั่งที่ได้ราคาดีกว่า
      const wait = b.value === 'wait'; if (wait === (draft.price != null)) return;
      const old = entry(); draft.price = wait ? round(old - .5 * reach() * dir(draft.side)) : null; const move = entry() - old; for (const k of ['sl', 'tp']) if (draft[k] != null) draft[k] = round(draft[k] + move); showDraft(true); };
    for (const [id, k] of [['tPrice', 'price'], ['tSl', 'sl'], ['tTp', 'tp']]) { $(id).oninput = e => { const v = parseFloat(e.target.value.replace(/,/g, '')); draft[k] = Number.isFinite(v) ? round(v) : 0; showDraft(); }; $(id).onchange = () => showDraft(true); $(id).onkeydown = e => { if (e.key === 'Enter') e.target.blur(); }; }
    $('tSlOn').onchange = e => level('sl', e.target.checked); $('tTpOn').onchange = e => level('tp', e.target.checked);
    $('tPct').value = T.risk; $('tPct').onchange = e => { const v = parseFloat(e.target.value); T.risk = v > 0 && v <= 100 ? v : T.risk; e.target.value = T.risk; save(); }; $('tCalc').onclick = calcLot;
    $('tGo').onclick = submit; $('tClose').onclick = closeTicket;
    for (const b of $('modePick').children) b.onclick = () => setMode(b.value);
    $('barBtn').onclick = () => { T.bar = !T.bar; save(); if (!T.bar) closeTicket(); applyStyle(); render(); };
    $('dockBtn').onclick = e => { toggleDock(); e.currentTarget.blur(); };
    for (const b of $('tabs').children) b.onclick = () => { T.tab = b.value; save(); render(); renderBody(); };
    $('spanPick').append(...Object.entries(SPANS).map(([k, [t]]) => el('option', { value: k, textContent: t }))); $('spanPick').onchange = e => { T.span = e.target.value; save(); renderBody(); e.target.blur(); };
    $('resetBtn').onclick = () => openForm('เริ่มพอร์ตจำลองใหม่ (ลบไม้และประวัติเดิมทั้งหมด)', [['เงินเริ่มต้น', String(snap?.start ?? 10000)]], ([v]) => { const n = +v.replace(/,/g, ''); if (!(n >= 1 && n <= 1e9)) return 'ใส่ตัวเลขตั้งแต่ 1 ขึ้นไป'; send('reset', { balance: n }).then(r => { if (r) { histSig = ''; poll(); toast(`เริ่มพอร์ตจำลองใหม่ด้วย ${money(n)}`); } }); });
    const g = $('dockGrip'); g.onpointerdown = e => { e.preventDefault(); g.setPointerCapture(e.pointerId); const y0 = e.clientY, h0 = $('dockBody').offsetHeight; g.onpointermove = m => { T.height = Math.round(Math.max(110, Math.min(innerHeight * .6, h0 + y0 - m.clientY))); $('dockBody').style.height = T.height + 'px'; }; g.onpointerup = g.onpointercancel = () => { g.onpointermove = null; save(); fitPanes(); if (T.tab === 'report') renderBody(); }; };
    addEventListener('resize', () => T.open && renderBody());
    document.addEventListener('keydown', e => {
      if (document.querySelector('dialog[open]')) return;
      if (e.key === 'Escape' && drag) { const l = lines.get(drag.key); if (l) l.node.onpointermove = l.node.onpointerup = l.node.onpointercancel = null; if (l?.row.src === 'new') { if (l.row.kind === 'wait') draft.price = drag.from; else draft[l.row.kind] = drag.from; } drag = null; e.stopPropagation(); return draft ? showDraft(true) : drawLines(); }
      if (e.key === 'Escape' && draft && !activeDraw) { e.stopPropagation(); return closeTicket(); }
      if (e.key === '9' && !/INPUT|SELECT/.test(e.target.tagName) && !e.ctrlKey && !e.altKey && !e.metaKey) toggleDock();
    }, true);
    setInterval(() => { if (!document.hidden && !busy) poll(); }, 1000);
  }
  return { init(p) { provider = p; if (p !== 'mt5') T.mode = 'paper'; bindTrade(); render(); renderBody(); fitPanes(); tick(); poll(); }, tick, fit: fitPanes, get draft() { return draft; }, get snap() { return snap; }, get hist() { return hist; }, get specs() { return specs; }, lines };
})();
