'use strict';
/* Replay: ย้อนเวลาแล้วเดินทีละแท่ง โดยไม่เห็นอนาคต
   T = "ตอนนี้" ของ replay (ms เวลาเซิร์ฟเวอร์) ทุก TF ใช้ T เดียวกัน; api('bars') ทุกที่ผ่าน REPLAY.bars ซึ่งตัดทุกแท่งหลัง T
   แท่งที่ T อยู่ตรงกลางถูกประกอบใหม่จากแท่งเล็กที่ปิดก่อน T ไม่งั้น High/Low/Close ของแท่งนั้นคืออนาคต */
const REPLAY = (() => {
  const BLOCK = 300, cache = new Map(), made = new Set(), SPEED = { 1000: 'ช้า', 350: 'กลาง', 100: 'เร็ว' };
  let on = false, T = 0, far = 0, epoch = 0, open = false, pick = false, playing = false, stepping = false, down = null, note = '', speed = 350, later = 0;
  const now = () => Date.now() + (state.offset ?? 0) * 36e5, ms = tf => TF[tf][1];
  // MT5 ย้อนเกินประวัติที่มี = รอ 5 วิแล้วตอบ error (ไม่ใช่ว่าง) จำไว้ 10 นาที ไม่งั้นช้าทุกก้าว; near = เดินหน้าไปอีกเท่านี้ค่อยลองใหม่
  const lost = new Map(), noBars = (symbol, tf) => Object.assign(new Error(`ไม่มีแท่ง ${TF[tf][0]} ย้อนไปถึงช่วงนี้`), { gone: true });
  async function raw(symbol, tf, count, before, need = Infinity, near = 0) { // ก้อนที่จบในอดีตไม่เปลี่ยนแล้ว เก็บไว้ใช้ซ้ำ; ก้อนที่แตะปัจจุบันใช้ซ้ำได้ถ้าดึงมาหลังเวลาที่ต้องใช้ (need) ไม่งั้นเก็บแค่ 2 วินาที
    const past = before <= now(), key = [symbol, tf, count, past ? before : 'live'].join('|'), old = cache.get(key); if (old && (past || old.at >= need || now() - old.at < 2000 && need === Infinity)) return old.job;
    const id = symbol + '|' + tf, g = lost.get(id); if (past && g && before <= g.t + near && Date.now() - g.at < 6e5) throw noBars(symbol, tf);
    const job = fetch(`/api/bars?${new URLSearchParams({ symbol, tf, count, ...(past ? { before } : {}) })}`).then(async r => { if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || `HTTP ${r.status}`); return r.json(); }).catch(async x => {
      if (!past || !/Call failed/.test(x.message) || !await fetch(`/api/bars?${new URLSearchParams({ symbol, tf: 'D1', count: 1 })}`).then(r => r.ok, () => false)) throw x; // error อื่น หรือแท่งวันก็ดึงไม่ได้ = พลาดชั่วคราว ไม่ใช่ไม่มีประวัติ
      lost.set(id, { t: Math.max(before, lost.get(id)?.t ?? 0), at: Date.now() }); throw noBars(symbol, tf); });
    cache.set(key, { at: now(), job }); job.catch(() => cache.delete(key)); if (cache.size > 80) cache.delete(cache.keys().next().value); return job;
  }
  const blockEnd = (tf, t) => (Math.floor(t / (ms(tf) * BLOCK)) + 1) * ms(tf) * BLOCK;
  const block = (symbol, tf, count, t, need = t, near = 0) => raw(symbol, tf, Math.min(5000, Math.ceil(count / BLOCK) * BLOCK + BLOCK), blockEnd(tf, t), need, near);
  const sum = (list, timestamp) => list.length ? { timestamp, open: list[0].open, high: Math.max(...list.map(b => b.high)), low: Math.min(...list.map(b => b.low)), close: list.at(-1).close, volume: list.reduce((a, b) => a + b.volume, 0) } : null;
  // ราคาช่วง [from, t) จากแท่งเล็กสุดที่ยังมีประวัติถึง
  async function part(symbol, tf, from, t) {
    if (ms(tf) > 864e5) { // สัปดาห์/เดือน = วันที่ปิดแล้ว + วันที่กำลังวิ่ง
      const day = Math.floor(t / 864e5) * 864e5, days = (await block(symbol, 'D1', 40, t)).filter(b => b.timestamp >= from && b.timestamp + 864e5 <= t), rest = day < t ? await part(symbol, 'D1', Math.max(day, from), t) : null;
      return sum(rest ? [...days, rest] : days, from);
    }
    for (const f of ['M1', 'M5', 'M15', 'M30', 'H1']) { if (ms(f) >= ms(tf)) break;
      const got = await block(symbol, f, Math.ceil((t - from) / ms(f)) + 2, t, t, t % 3e5 ? 0 : 2592e5).catch(x => { if (x.gone) return []; throw x; }); // เวลาลงตัว 5 นาที: แท่ง 5m ให้ราคาเท่าแท่ง 1m
      const list = got.filter(b => b.timestamp >= from && b.timestamp + ms(f) <= t); if (list.length) return sum(list, from); }
    return null; // ไม่มีข้อมูลละเอียดพอ: ไม่โชว์แท่งนั้น ดีกว่าโชว์อนาคต
  }
  async function bars({ symbol, tf, count = 1500, before }) {
    const e = epoch, t = T, lim = Math.min(before ?? Infinity, t), list = (lim === t ? await block(symbol, tf, count, t) : await raw(symbol, tf, count, lim)).filter(b => b.timestamp < lim).slice(-count), last = list.at(-1);
    if (last && barEnd(last.timestamp, tf) > t) { const p = await part(symbol, tf, last.timestamp, t); list.pop(); if (p) list.push(p); }
    if (e !== epoch) throw new Error('เปลี่ยนเวลาแล้ว'); return list;
  }
  // แท่งแรกที่จบหลัง t (ข้ามช่วงตลาดปิด) ; null = ถึงปัจจุบันแล้ว
  async function next(symbol, tf, t) {
    const hit = list => list.find(b => barEnd(b.timestamp, tf) > t), fin = b => b && barEnd(b.timestamp, tf) <= now() ? b : null, first = hit(await block(symbol, tf, BLOCK, t, Infinity)), W = Math.max(3 * 864e5, BLOCK * ms(tf)); if (first) return fin(first);
    for (let i = 1, end = blockEnd(tf, t); i <= 14 && end < now(); i++, end += W) { const b = hit(await raw(symbol, tf, Math.ceil(W / ms(tf)) + 10, end + W)); if (b) return fin(b); } // ทีละช่วงต่อกัน จึงไม่ข้ามแท่ง
    return null;
  }
  // ข้อมูลที่คิดไว้จากเวลาเดิมต้องทิ้งทั้งหมด
  function reset() { epoch++; vpCache.clear(); vpWant.clear(); document.body.classList.toggle('replay', on); MARK.stop(); return load(); }
  const follow = () => liveVp();
  function begin(t, saw = t) { far = on ? Math.max(far, t) : Math.max(t, saw); // far = เวลาไกลสุดที่ผู้ใช้เคยเห็นในรอบนี้ เก็บไว้กับไม้ เพื่อแยกไม้ที่ตัดสินใจโดยไม่รู้อนาคตจริงๆ
    if (!on && !$('ticket').hidden) $('tClose').click(); pick = false; on = true; T = t; note = ''; reset(); show(); }
  async function step() {
    if (!on || !ready || stepping) return on; stepping = true; const e = epoch, symbol = state.symbol, tf = state.tf, from = T;
    try {
      const b = await next(symbol, tf, from); if (e !== epoch || symbol !== state.symbol || tf !== state.tf) return on;
      if (!b) { note = 'ถึงแท่งล่าสุดแล้ว'; return false; }
      T = barEnd(b.timestamp, tf); far = Math.max(far, T); note = ''; const fresh = await bars({ symbol, tf, count: 2 }); if (e !== epoch || symbol !== state.symbol || tf !== state.tf || !ready) return on; // สลับ TF ระหว่างทาง: load() ใช้ T ใหม่แล้ว
      const last = chart.getDataList().at(-1); fresh.filter(x => !last || x.timestamp >= last.timestamp).forEach(x => chart.updateData(x));
      const seg = b.timestamp >= from ? b : await part(symbol, tf, from, T); syncDrawings(); const hit = MARK.step(seg); follow(); clearTimeout(later); later = setTimeout(follow, 200); // รอบก่อนอาจยังโหลดค้าง
      return !hit; // โดน SL = หยุดให้ดู
    } catch (x) { if (e === epoch) { note = `เดินไม่ได้: ${x.message}`; return false; } return on; } finally { stepping = false; show(); }
  }
  async function play() {
    if (playing || !on) { playing = false; return show(); } playing = true; show();
    while (playing && on) { const t0 = Date.now(); if (!await step()) break; await new Promise(r => setTimeout(r, Math.max(15, speed - (Date.now() - t0)))); }
    playing = false; show();
  }
  function back() { const L = chart.getDataList(); if (!on || !ready || stepping || L.length < 2) return; playing = false; T = L.at(-1).timestamp; note = ''; reset(); show(); }
  async function random() { // เริ่มวันที่ผู้ใช้ไม่รู้ล่วงหน้า ในช่วงที่ยังมีแท่งเล็กให้ดู
    const span = ms(state.tf) <= 9e5 ? 60 : ms(state.tf) <= 36e5 ? 200 : 900, symbol = state.symbol, tf = state.tf; playing = false;
    try { // ไฟล์ CSV เก่าจบก่อนวันนี้: นับถอยจากแท่งสุดท้ายที่มี
      const end = Math.min(now(), barEnd((await raw(symbol, tf, 1, Infinity)).at(-1)?.timestamp ?? now(), tf)), b = await next(symbol, tf, Math.floor(end - (3 + Math.random() * span) * 864e5)); if (symbol !== state.symbol || tf !== state.tf) return; if (b) { on = false; begin(barEnd(b.timestamp, tf)); } else { note = 'ไม่มีข้อมูลช่วงนั้น กดสุ่มใหม่'; show(); } } catch (x) { note = `สุ่มไม่ได้: ${x.message}`; show(); }
  }
  function quit() { open = pick = playing = false; note = ''; const was = on; on = false; made.clear(); if (was) reset(); show(); MARK.show(); }
  function toggle() { if (open) return quit(); open = pick = true; MARK.stop(); show(); }
  function show() {
    const bar = $('replayBar'), was = bar.hidden; bar.hidden = !open; if (was !== bar.hidden) chart.resize(); $('replayBtn')?.setAttribute('aria-pressed', open); $('chart').classList.toggle('picking', pick); if (!open) return;
    const h = ms(state.tf) >= 864e5 && T % 864e5 === 0 ? 0 : tzShift(); for (const id of ['rBack', 'rPlay', 'rStep']) $(id).disabled = !on; $('rPick').setAttribute('aria-pressed', pick);
    $('rPlay').textContent = playing ? '❚❚ หยุด' : '▶ เล่น';
    $('rSay').textContent = note || (pick ? 'คลิกแท่งที่จะเริ่มบนกราฟ หรือกดสุ่มวัน' : on ? new Date(T + h * 36e5).toLocaleString('th-TH', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : 'กดเลือกจุดเริ่ม หรือสุ่มวัน');
  }
  function init() {
    const btn = (id, text, title, fn) => el('button', { id, textContent: text, title, onclick: e => { e.currentTarget.blur(); fn(); } });
    $('replayBar').append(el('b', { textContent: 'REPLAY' }), btn('rPick', '✂ เลือกจุดเริ่ม', 'แล้วคลิกแท่งบนกราฟ แท่งหลังจากนั้นจะถูกซ่อน', () => { pick = !pick; playing = false; MARK.stop(); show(); }), btn('rRandom', 'สุ่มวัน', 'เริ่มวันที่ไม่รู้ล่วงหน้า เหมาะกับการทดสอบตัวเอง', random),
      btn('rBack', '◀ ถอย', 'ถอย 1 แท่ง (ลูกศรซ้าย)', back), btn('rPlay', '▶ เล่น', 'เดินเองต่อเนื่อง (Space)', play), btn('rStep', 'เดิน 1 แท่ง ▶', 'เดิน 1 แท่งของ TF นี้ (ลูกศรขวา)', () => { playing = false; step(); }),
      el('select', { id: 'rSpeed', title: 'ความเร็วตอนเล่น', ariaLabel: 'ความเร็วตอนเล่น', onchange: e => { speed = +e.target.value; e.target.blur(); } }, ...Object.entries(SPEED).map(([v, t]) => el('option', { value: v, textContent: t, selected: +v === speed }))),
      el('span', { id: 'rSay', role: 'status' }), el('span', { className: 'grow' }), btn('rQuit', '✕ ออกจาก Replay', 'กลับไปราคาสด', quit));
    const pos = e => { const r = $('chart').getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    $('chart').addEventListener('pointerdown', e => { down = pick && e.button === 0 && e.isPrimary ? pos(e) : null; }, true);
    addEventListener('pointerup', e => { const [x, y] = pos(e), d = down, L = chart.getDataList(); down = null; if (!d || !pick || !ready || !L.length || Math.hypot(x - d[0], y - d[1]) >= 5 || x > chart.getSize('candle_pane', 'main').width) return;
      const i = Math.max(0, Math.min(L.length - 1, chart.convertFromPixel({ x, y }, { paneId: 'candle_pane', absolute: true }).dataIndex)); begin(Math.min(barEnd(L[i].timestamp), on ? T : now()), L[Math.max(0, Math.min(L.length, chart.getVisibleRange().to) - 1)].timestamp); }, true);
    document.addEventListener('keydown', e => {
      if (!open || document.querySelector('dialog[open]') || /INPUT|SELECT/.test(e.target.tagName) || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
      if (e.key === 'Escape' && pick) { e.stopPropagation(); pick = false; return show(); }
      const fn = !on ? null : e.key === 'ArrowRight' ? () => { playing = false; step(); } : e.key === 'ArrowLeft' ? () => { if (!e.repeat) back(); } : e.code === 'Space' ? () => { if (!e.repeat) play(); } : null; if (fn) { e.preventDefault(); e.stopPropagation(); fn(); }
    }, true);
  }
  return { init, bars, step, toggle, show, begin, made, get on() { return on; }, get T() { return T; }, get far() { return far; }, get epoch() { return epoch; }, get open() { return open; }, get playing() { return playing; }, get busy() { return stepping; } };
})();
