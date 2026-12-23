'use strict';
/* แจ้งเตือน: ราคาแตะที่ตั้งไว้ และ alert / alertcondition / ออเดอร์ของสคริปต์ Pine
   เฝ้าในหน้านี้เอง ไม่ผ่าน server ใคร และไม่ผูกกับตัวที่เปิดดูอยู่ เปลี่ยน TF หรือเข้า Replay ก็ยังเฝ้าของเดิมต่อ
   มือถือชอบหยุดหน้าเว็บที่พับไว้ โหมดเฝ้าเบื้องหลังจึงเล่นเสียงเบามากค้างไว้แบบแอปเพลง ถ้ายังโดนหยุด กลับมาแล้วเช็คย้อนหลังให้ */
const ALERT = (() => {
  const KEY = 'any-tradingview-alerts', MAX = 30, LOG = 40, runs = new Map(), wrong = new Map(), phone = /iPhone|iPad|iPod|Android/.test(navigator.userAgent) || /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1, ios = phone && !/Android/.test(navigator.userAgent);
  const read = () => { let d; try { d = JSON.parse(localStorage.getItem(KEY)); } catch { /* ค่าที่เก็บเสีย เริ่มใหม่ */ } return { list: [], log: [], stay: 0, beat: 0, ...d }; };
  const write = f => { const d = read(); f(d); d.log = d.log.slice(0, LOG); try { localStorage.setItem(KEY, JSON.stringify(d)); } catch { showError('เก็บการแจ้งเตือนไม่ได้: พื้นที่ browser เต็มหรือถูกปิด', 0, 'alert'); } return d; }; // อ่านก่อนเขียนทุกครั้ง หลายแท็บจึงไม่ทับกัน
  const change = (id, f) => write(d => { const a = d.list.find(x => x.id === id); if (a) f(a); });
  const now = () => Date.now() + (state.offset ?? 0) * 36e5, clock = t => new Date(t).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }), when = t => (new Date(t).toDateString() === new Date().toDateString() ? '' : new Date(t).toLocaleDateString('th-TH', { day: 'numeric', month: 'short' }) + ' ') + clock(t);
  let leader = false;

  /* ---------- ส่งถึงผู้ใช้ ---------- */
  let sound; const beep = () => { try { sound ??= new AudioContext(); sound.resume?.(); [0, .18, .36].forEach((d, i) => { const o = sound.createOscillator(), g = sound.createGain(), t = sound.currentTime + d; o.frequency.value = [880, 1175, 1568][i]; g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(.25, t + .02); g.gain.exponentialRampToValueAtTime(.0001, t + .16); o.connect(g).connect(sound.destination); o.start(t); o.stop(t + .17); }); } catch { /* browser ยังไม่ให้มีเสียง */ } };
  const allowed = () => typeof Notification !== 'undefined' && Notification.permission === 'granted';
  async function system(title, body, tag) { // แถบแจ้งเตือนของเครื่อง: มือถือต้องส่งผ่าน service worker
    if (!allowed()) return false; const o = { body, tag, renotify: true, icon: typeof WEB === 'undefined' ? undefined : 'icon-192.png', badge: typeof WEB === 'undefined' ? undefined : 'icon-192.png' };
    try { const reg = await navigator.serviceWorker?.getRegistration(); if (reg?.active) { await reg.showNotification(title, { ...o, vibrate: [200, 100, 200] }); return true; } const n = new Notification(title, o); n.onclick = () => { window.focus(); n.close(); }; return true; } catch (e) { console.warn('notification', e); return false; }
  }
  function fire(title, body = '', { id = '', at = Date.now(), late = false } = {}) {
    write(d => { d.log.unshift({ at, title, body, late }); }); beep(); const box = $('alertPop'); const row = el('button', { className: 'pop', onclick: () => { row.remove(); open(); } }, el('b', { textContent: title }), el('span', { textContent: (late ? `ย้อนหลัง ${when(at)} · ` : '') + body }));
    box.prepend(row); while (box.children.length > 4) box.lastChild.remove(); setTimeout(() => row.remove(), 20000); badge(); if ($('alertDlg').open) draw(); return system(title, (late ? `เกิดตอน ${when(at)} · ` : '') + body, `any-${id || title}`);
  }
  async function permit() { if (typeof Notification === 'undefined') return false; try { if (Notification.permission === 'default') await Notification.requestPermission(); } catch { /* browser เก่า */ } return allowed(); }

  /* ---------- ราคาแตะ ---------- */
  const ranges = new Map(); // สูงสุด/ต่ำสุดของทุกราคาที่ไหลเข้ามาระหว่างรอบเช็ค ไส้ที่พุ่งแล้วกลับเร็วจึงไม่หลุด
  function see(list) { const t = now(); for (const q of list) { const v = q.bid ?? q.price, r = ranges.get(q.symbol); if (v == null) continue; if (!r) ranges.set(q.symbol, { t, hi: v, lo: v }); else { r.hi = Math.max(r.hi, v); r.lo = Math.min(r.lo, v); } } }
  const hits = (a, hi, lo) => a.up ? hi >= a.price : lo <= a.price;
  async function price(a) {
    const r = runs.get(a.id) ?? { next: 0 }; runs.set(a.id, r); const q = quotes[a.symbol], bid = q?.bid ?? q?.price, w = ranges.get(a.symbol), wide = w && w.t >= a.since; let at = 0, last = bid;
    if (bid != null && hits(a, wide ? w.hi : bid, wide ? w.lo : bid) && now() - (q.time ?? now()) < 6e5) at = Date.now(); // ราคาค้างเก่ามากไม่ใช้
    else {
      if (Date.now() < r.next) return; r.next = Date.now() + 10000; const from = a.seen ?? a.since, gap = Math.max(2, Math.min(5000, Math.ceil((now() - from) / 6e4) + 2)), bars = await live('bars', { symbol: a.symbol, tf: 'M1', count: gap });
      const b = bars.find(b => b.timestamp >= a.since && b.timestamp + 6e4 > from && hits(a, b.high, b.low)); last = bars.at(-1)?.close; if (b) at = Math.min(Date.now(), b.timestamp + 6e4 - (state.offset ?? 0) * 36e5); else if (bars.length) { const t = bars.at(-1).timestamp; change(a.id, x => { x.seen = Math.max(x.since, t); }); }
    }
    if (!at || !read().list.find(x => x.id === a.id)?.on) return; change(a.id, x => { x.on = false; x.hit = at; }); // เตือนครั้งเดียวแล้วพัก กดเปิดใหม่ได้
    fire(`${a.symbol} แตะ ${fmt(a.price, a.symbol)}`, last == null ? '' : `ราคาตอนนี้ ${fmt(last, a.symbol)}`, { id: a.id, at, late: Date.now() - at > 15e4 });
  }

  /* ---------- Pine ---------- */
  const wants = (a, e, S) => a.what === 'all' ? e.kind !== 'cond' : e.kind === 'cond' && e.title === a.what;
  async function pine(a) {
    const S = PINE.all.get(a.name), r = runs.get(a.id) ?? { next: 0, job: PINE.worker() }; runs.set(a.id, r); if (Date.now() < r.next) return; if (!S) throw new Error('ไม่มีสคริปต์นี้แล้ว'); r.next = Date.now() + 5000;
    const { symbol, tf } = a, tip = await live('bars', { symbol, tf, count: 2 }), b = tip.at(-1); if (!b) return; const fresh = r.code !== S.code || !r.bars || r.bars.at(-1).timestamp !== b.timestamp, sig = `${b.close}|${b.high}|${b.low}|${b.volume}`, close = a.what !== 'all' && a.timing !== 'now'; if (!fresh && (close || r.sig === sig)) return;
    if (fresh) r.bars = await live('bars', { symbol, tf, count: PINE.strategy(S) ? 5000 : 1500 }); else r.bars[r.bars.length - 1] = b; const bars = r.bars, n = bars.length - 1, out = await PINE.compute(r.job, S, bars, { symbol, tf, inputs: a.inputs }); r.code = S.code; r.sig = sig; r.next = Date.now() + Math.max(5000, out.ms * 5);
    const cur = read().list.find(x => x.id === a.id); if (!cur?.on) return; const sent = new Set(cur.sent), news = [];
    for (const e of out.alerts) {
      const open = e.i === n, end = open ? Infinity : bars[e.i + 1].timestamp; if (!wants(a, e, S) || end <= (cur.seen ?? cur.since)) continue; // เกิดก่อนตั้ง หรือเช็คไปแล้ว
      if (open && (e.kind === 'cond' ? a.timing !== 'now' : e.freq.endsWith('bar_close'))) continue; const key = `${e.t}|${e.kind}|${e.k}${e.freq === 'all' ? '|' + e.msg : ''}`; if (sent.has(key)) continue; sent.add(key); news.push({ ...e, end });
    }
    change(a.id, x => { x.seen = Math.max(x.since, x.seen ?? 0, bars[n].timestamp); /* แท่งที่ปิดไม่เกินเวลานี้เช็คแล้ว ห้ามถอยไปก่อนเวลาที่ตั้ง */ x.sent = [...sent].slice(-60); });
    const title = `${symbol} ${TF[tf][0]} · ${a.title}`, say = e => e.msg || (e.kind === 'order' ? `${e.order.dir > 0 ? 'ซื้อ' : 'ขาย'} ${+e.order.qty.toFixed(4)} ที่ ${fmt(e.order.price, symbol)} (${e.order.id})` : e.title || 'เข้าเงื่อนไข');
    const old = e => e.end !== Infinity && now() - e.end > Math.max(15e4, TF[tf][1] / 2), late = news.filter(old); if (late.length > 3) fire(title, `ระหว่างที่ไม่ได้เฝ้า มี ${late.length} ครั้ง ล่าสุด: ${say(late.at(-1))}`, { id: a.id, at: late.at(-1).end - (state.offset ?? 0) * 36e5, late: true });
    for (const e of late.length > 3 ? news.filter(e => !old(e)) : news) fire(title, say(e), { id: a.id + e.k, at: old(e) ? e.end - (state.offset ?? 0) * 36e5 : Date.now(), late: old(e) });
  }

  /* ---------- วนเฝ้า ---------- */
  const busy = { price: false, pine: false }; let slept = null;
  async function round(kind, work) {
    if (busy[kind]) return; busy[kind] = true;
    try { for (const a of read().list) if (a.on && a.kind === kind && a.from === provider) try { await work(a); if (wrong.delete(a.id) && $('alertDlg').open) draw(); } catch (e) { if (e.gone) continue; const was = wrong.get(a.id); wrong.set(a.id, e.message); const r = runs.get(a.id); if (r) r.next = Date.now() + (e.slow || e.own ? 6e4 : 15000); if (was !== e.message && $('alertDlg').open) draw(); } } finally { busy[kind] = false; }
  }
  function beat() {
    if (!leader || !provider || !symbols.length) return; const d = read(), on = d.list.some(a => a.on), t = Date.now();
    if (on && d.beat && t - d.beat > 12e4) { slept = { from: d.beat, to: t }; for (const r of runs.values()) r.next = 0; if ($('alertDlg').open) draw(); } // หน้านี้ถูกพักหรือปิดไปนานแค่ไหน
    if (t - d.beat > 5000) write(x => { x.beat = on ? t : 0; }); round('price', price).then(() => ranges.clear()); round('pine', pine); for (const [id, r] of runs) if (!d.list.some(a => a.id === id && a.on)) { r.job?.worker?.terminate(); runs.delete(id); wrong.delete(id); }
  }

  /* ---------- เฝ้าเบื้องหลังบนมือถือ ---------- */
  let hum; function wav() { // เสียงต่ำเบามาก ลำโพงมือถือเล่นไม่ออก แต่ระบบนับว่ากำลังเล่นอยู่
    const rate = 8000, n = rate * 4, b = new DataView(new ArrayBuffer(44 + n * 2)), s = (o, t) => [...t].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0))); s(0, 'RIFF'); b.setUint32(4, 36 + n * 2, true); s(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true); b.setUint32(24, rate, true); b.setUint32(28, rate * 2, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true); s(36, 'data'); b.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) b.setInt16(44 + i * 2, Math.round(40 * Math.sin(2 * Math.PI * 25 * i / rate)), true); return URL.createObjectURL(new Blob([b], { type: 'audio/wav' }));
  }
  const staying = () => !!hum && !hum.paused; let held = false, sure = false; // held = ผู้ใช้กดพักจากแถบเล่นเพลง, sure = กำลังถามยืนยัน
  const show = () => { badge(); if ($('alertDlg').open) draw(); };
  /* เปิดเฉพาะเมื่อผู้ใช้กดยืนยันเอง แล้วเฝ้าไปจนกว่าจะกดเลิก เตือนครบทุกรายการแล้วก็ไม่ปิดเอง */
  async function stay(on) {
    if (!on) { write(d => { d.stay = 0; }); held = false; hum?.pause(); const m = navigator.mediaSession; if (m) { m.playbackState = 'none'; m.metadata = null; } return show(); }
    await play(); write(d => { d.stay = Date.now(); }); show();
  }
  async function play() {
    const m = navigator.mediaSession; held = false; if (!hum) { hum = new Audio(wav()); hum.loop = true; hum.onplaying = show; hum.onpause = () => { show(); if (read().stay) system('หยุดเฝ้าชั่วคราว', held ? 'แตะเปิดแอปเพื่อเฝ้าต่อ' : 'แอปอื่นใช้เสียงอยู่ แตะเปิดแอปเพื่อเฝ้าต่อ', 'any-stay'); }; }
    await hum.play(); if (!m) return; m.metadata = new MediaMetadata({ title: 'กำลังเฝ้าราคา', artist: 'Any TradingView', artwork: typeof WEB === 'undefined' ? [] : [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }] }); m.playbackState = 'playing';
    try { m.setActionHandler('pause', () => { held = true; hum.pause(); m.playbackState = 'paused'; }); m.setActionHandler('play', () => play().catch(() => {})); } catch { /* ไม่มีปุ่มก็เฝ้าได้ */ }
  }
  const resume = () => { if (read().stay && phone && !staying()) play().catch(() => {}); }; // ยืนยันไว้แล้ว: เปิดแอปใหม่เฝ้าต่อเอง (browser ให้เริ่มได้เมื่อแตะจอครั้งแรก)
  function stayBox(d) {
    const small = t => el('p', { className: 'tiny', textContent: t }), btn = (id, textContent, onclick, cls = 'big') => el('button', { id, type: 'button', className: cls, textContent, onclick });
    if (!phone) return [small('เปิดหน้านี้ค้างไว้ ย่อหน้าต่างได้ ปิดหน้านี้หรือเครื่องหลับ = หยุดเฝ้า แล้วเช็คย้อนหลังให้ตอนเปิดใหม่')];
    if (d.stay) return [el('b', { className: staying() ? 'okText' : 'warn', textContent: staying() ? `● กำลังเฝ้าตลอด ตั้งแต่ ${when(d.stay)}` : '● หยุดเฝ้าชั่วคราว แตะหน้าจอเพื่อเฝ้าต่อ' }), small('พับแอปหรือปิดหน้าจอได้ แต่อย่าปัดแอปทิ้ง จะเฝ้าไปจนกว่าจะกดเลิก'), btn('alStop', 'เลิกเฝ้า', () => stay(false), 'big soft')];
    if (sure) return [el('b', { textContent: 'ให้แอปทำงานตลอดจนกว่าจะกดเลิก?' }), el('ul', { className: 'tiny' }, ...['เฝ้าต่อแม้พับแอปหรือปิดหน้าจอ และไม่หยุดเองแม้เตือนครบแล้ว', 'กินแบตและเน็ตเพิ่ม', 'จะมีแถบ "กำลังเฝ้าราคา" เหมือนตอนเล่นเพลง เปิดเพลงจากแอปอื่นจะทำให้หยุดเฝ้า', ios ? 'iPhone อาจพักแอปเอง กลับมาเปิดแล้วจะเช็คย้อนหลังให้' : 'ปัดแอปทิ้ง = หยุดเฝ้า'].map(textContent => el('li', { textContent }))), btn('alYes', 'ยืนยัน เฝ้าตลอด', async () => { try { await stay(true); sure = false; await permit(); } catch { say('เปิดไม่ได้ แตะอีกครั้ง'); } draw(); }), btn('alNo', 'ยังก่อน', () => { sure = false; draw(); }, 'big soft')];
    return [small('ตอนนี้เฝ้าเฉพาะตอนเปิดแอปอยู่'), btn('alStay', 'เฝ้าต่อแม้พับแอป...', () => { sure = true; draw(); }, 'big soft')];
  }

  /* ---------- หน้าตั้งเตือน ---------- */
  const badge = () => { const n = read().list.filter(a => a.on).length; $('alertBtn').textContent = n ? `🔔 ${n}` : '🔔 เตือน'; $('alertBtn').classList.toggle('staying', phone && staying()); };
  const scripts = () => [...PINE.all.values()].map(S => ({ S, has: PINE.alerts(S) })).filter(x => x.has).sort((a, b) => !!PINE.mounted(b.S) - !!PINE.mounted(a.S));
  const what = a => a.kind === 'price' ? `${a.symbol} แตะ ${fmt(a.price, a.symbol)}` : `${a.symbol} ${TF[a.tf]?.[0] ?? a.tf} · ${a.title}${a.what === 'all' ? '' : `: ${a.what}`}`;
  function status(a) { if (a.from !== provider) return ['off', `พักอยู่: ตั้งไว้กับแหล่งราคา ${a.fromLabel || a.from}`]; if (a.on && wrong.has(a.id)) return ['bad', wrong.get(a.id)]; if (a.kind === 'price') return a.on ? ['ok', 'กำลังเฝ้า เตือนครั้งเดียว'] : ['off', a.hit ? `เตือนแล้ว ${when(a.hit)}` : 'ปิดอยู่']; return a.on ? ['ok', a.what === 'all' ? 'กำลังเฝ้าทุกสัญญาณของสคริปต์' : a.timing === 'now' ? 'กำลังเฝ้า เตือนทันที' : 'กำลังเฝ้า เตือนเมื่อปิดแท่ง'] : ['off', 'ปิดอยู่']; }
  const priceNow = () => { const q = quotes[state.symbol]; return q?.bid ?? q?.price ?? chart.getDataList().at(-1)?.close; };
  function arm(a) { const p = a.kind === 'price' ? a.now : 0; a.on = true; a.since = now(); delete a.seen; delete a.hit; a.sent = []; if (a.kind === 'price') { a.up = a.price > p; } delete a.now; return a; }
  async function toggle(a) { if (a.on) change(a.id, x => { x.on = false; }); else { let p = 0; if (a.kind === 'price') { p = quotes[a.symbol]?.bid ?? (await live('bars', { symbol: a.symbol, tf: 'M1', count: 1 })).at(-1)?.close; if (p == null) throw new Error('ยังไม่มีราคาตอนนี้'); if (p === a.price) throw new Error('ราคาอยู่ที่ระดับนี้พอดี'); } change(a.id, x => arm(Object.assign(x, { now: p }))); permit(); } runs.delete(a.id); badge(); draw(); }
  let form = {}; const say = (t, bad = true) => { $('alertErr').textContent = t; $('alertErr').className = bad ? 'err' : 'okText'; };
  async function add(e) {
    e.preventDefault(); say(''); if (read().list.length >= MAX) return say(`ตั้งได้ไม่เกิน ${MAX} รายการ ลบของเก่าก่อน`); if (REPLAY.on) return say('ออกจาก Replay ก่อน การเตือนใช้ราคาจริง');
    const base = { id: Math.random().toString(36).slice(2, 10), from: provider, fromLabel: SETUP.label?.(provider) ?? '', symbol: state.symbol }; let a;
    if (form.kind === 'price') { const v = +$('alPrice').value.replace(/,/g, ''), p = priceNow(); if (!(v > 0)) return say('ใส่ราคาที่จะให้เตือน'); if (p == null) return say('ยังไม่มีราคาตอนนี้ รอสักครู่'); if (v === p) return say('ราคาอยู่ที่ระดับนี้พอดี ใส่ราคาอื่น'); a = arm({ ...base, kind: 'price', price: v, now: p }); }
    else { const S = PINE.all.get(form.kind.slice(5)); a = arm({ ...base, kind: 'pine', name: S.name, title: S.title, tf: state.tf, what: form.what, timing: form.timing, inputs: PINE.mounted(S)?.inputs ?? {} }); }
    write(d => { d.list.unshift(a); }); badge(); draw(); const ok = await permit(); draw(); say(ok ? 'ตั้งแล้ว' : 'ตั้งแล้ว', false);
  }
  function draw() {
    const d = read(), list = scripts(), pick = form.kind && (form.kind === 'price' || list.some(x => 'pine:' + x.S.name === form.kind)) ? form.kind : form.kind = 'price', cur = list.find(x => 'pine:' + x.S.name === pick), opt = (v, t) => el('option', { value: v, textContent: t });
    const kind = el('select', { id: 'alKind', ariaLabel: 'เตือนเมื่อ', onchange: e => { form = { kind: e.target.value }; draw(); } }, opt('price', 'ราคาแตะ'), ...list.map(x => opt('pine:' + x.S.name, `Pine: ${x.S.title}`))); kind.value = pick; const rows = [el('label', {}, 'เตือนเมื่อ', kind)];
    if (!cur) rows.push(el('label', {}, `ราคา ${state.symbol}`, el('input', { id: 'alPrice', inputMode: 'decimal', autocomplete: 'off', value: form.price ?? (priceNow() ?? 0).toFixed(digits(state.symbol)), oninput: e => { form.price = e.target.value; } })));
    else { const c = cur.has.conds, all = cur.has.alert || PINE.strategy(cur.S), names = [...(all ? ['all'] : []), ...c]; if (!names.includes(form.what)) form.what = names[0]; const w = el('select', { id: 'alWhat', ariaLabel: 'สัญญาณ', onchange: e => { form.what = e.target.value; draw(); } }, ...names.map(x => opt(x, x === 'all' ? PINE.strategy(cur.S) ? 'ทุกออเดอร์และ alert()' : 'ทุก alert() ในโค้ด' : x))); w.value = form.what; rows.push(el('label', {}, 'สัญญาณ', w));
      if (form.what !== 'all') { form.timing ??= 'close'; const t = el('select', { id: 'alTiming', ariaLabel: 'จังหวะ', onchange: e => { form.timing = e.target.value; } }, opt('close', 'เมื่อปิดแท่ง (แม่นกว่า)'), opt('now', 'ทันที แท่งละครั้ง')); t.value = form.timing; rows.push(el('label', {}, 'จังหวะ', t)); } rows.push(el('p', { className: 'tiny', textContent: `เฝ้าที่ ${state.symbol} ${TF[state.tf][0]} ด้วยค่าที่ตั้งอยู่ตอนนี้ เปลี่ยนกราฟไปดูตัวอื่นแล้วยังเฝ้าตัวนี้ต่อ` })); }
    $('alertForm').replaceChildren(...rows, el('button', { className: 'big', type: 'submit', textContent: 'ตั้งเตือน' }));
    const denied = typeof Notification !== 'undefined' && Notification.permission === 'denied', none = typeof Notification === 'undefined', any = d.list.some(a => a.on);
    $('alertStay').replaceChildren(...stayBox(d),
      ...(none ? [el('p', { className: 'warn', textContent: ios ? 'iPhone ต้องติดตั้งเป็นแอปก่อน จึงจะเด้งแจ้งเตือนได้' : 'browser นี้เด้งแจ้งเตือนไม่ได้ ใช้ Chrome หรือ Edge' }), ...(ios && typeof INSTALL !== 'undefined' ? [el('button', { className: 'big soft', type: 'button', textContent: 'ดูวิธีติดตั้ง', onclick: () => { $('alertDlg').close(); INSTALL.go(); } })] : [])] : denied ? [el('p', { className: 'warn', textContent: 'เครื่องนี้ปิดการแจ้งเตือนของแอปไว้ เปิดได้ในการตั้งค่าของเครื่องหรือ browser' })] : any && !allowed() ? [el('button', { className: 'big soft', type: 'button', textContent: 'อนุญาตให้เด้งแจ้งเตือน', onclick: () => permit().then(draw) })] : allowed() ? [el('button', { className: 'big soft', type: 'button', id: 'alTest', textContent: 'ลองเด้งดู', onclick: () => fire('ทดสอบแจ้งเตือน', 'เห็นข้อความนี้ = ใช้ได้', { id: 'test' }) })] : []),
      ...(slept ? [el('p', { className: 'warn', textContent: `ไม่ได้เฝ้าช่วง ${when(slept.from)} – ${when(slept.to)} (แอปถูกพักหรือปิด) เช็คย้อนหลังให้แล้ว` })] : []));
    $('alertList').replaceChildren(...(d.list.length ? d.list.map(a => { const [cls, text] = status(a); return el('div', { className: `alRow ${cls}` }, el('span', {}, el('b', { textContent: what(a) }), el('span', { className: 'tiny', textContent: text })), el('button', { type: 'button', textContent: a.on ? 'ปิด' : 'เปิด', ariaLabel: `${a.on ? 'ปิด' : 'เปิด'} ${what(a)}`, disabled: a.from !== provider, onclick: () => toggle(a).catch(x => say(x.message)) }), el('button', { type: 'button', textContent: '✕', ariaLabel: `ลบ ${what(a)}`, onclick: () => { write(x => { x.list = x.list.filter(y => y.id !== a.id); }); badge(); draw(); } })); }) : [el('p', { className: 'tiny', textContent: 'ยังไม่ได้ตั้งเตือน' })]));
    $('alertLog').replaceChildren(...(d.log.length ? [el('h3', { textContent: 'ที่เตือนไปแล้ว' }), ...d.log.slice(0, 15).map(x => el('div', { className: 'alLog' }, el('span', { className: 'tiny', textContent: when(x.at) + (x.late ? ' ย้อนหลัง' : '') }), el('span', {}, el('b', { textContent: x.title }), ' ', x.body)))] : []));
  }
  function open(kind) { form = kind ? { kind } : {}; if (!kind) { const x = scripts().find(x => PINE.mounted(x.S)); if (x) form = { kind: 'pine:' + x.S.name }; } delete form.price; sure = false; say(''); draw(); if (!$('alertDlg').open) $('alertDlg').showModal(); }
  function init() {
    $('alertBtn').onclick = () => open(); $('alertForm').onsubmit = add; badge(); addEventListener('storage', e => { if (e.key === KEY) { badge(); if ($('alertDlg').open) draw(); } }); if (phone) document.addEventListener('pointerdown', resume, true); resume();
    const w = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 2000)'], { type: 'text/javascript' }))); w.onmessage = beat; // นาฬิกาใน Worker ไม่ช้าลงเมื่อหน้านี้ถูกซ่อน
    document.addEventListener('visibilitychange', () => { if (!document.hidden) beat(); }); const lead = () => { leader = true; beat(); }; if (navigator.locks) navigator.locks.request('any-tradingview-alerts', () => { lead(); return new Promise(() => {}); }).catch(lead); else lead(); // เปิดหลายแท็บ เฝ้าแท็บเดียว ไม่เตือนซ้ำ
  }
  return { init, open, fire, beat, see, read, stay, staying, get slept() { return slept; } };
})();
