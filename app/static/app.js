'use strict';
const $ = id => document.getElementById(id);
const TF = { M1: ['1m', 6e4], M2: ['2m', 12e4], M3: ['3m', 18e4], M5: ['5m', 3e5], M10: ['10m', 6e5], M15: ['15m', 9e5], M30: ['30m', 18e5],
  H1: ['1h', 36e5], H2: ['2h', 72e5], H4: ['4h', 144e5], H6: ['6h', 216e5], H8: ['8h', 288e5], H12: ['12h', 432e5], D1: ['D', 864e5], W1: ['W', 6048e5], MN1: ['M', 2592e6] };
const MORE_TF = ['M2', 'M3', 'M10', 'H2', 'H6', 'H8', 'H12'];
const KEY = 'any-tradingview';
const state = { symbol: '', tf: 'H1', type: 'candle_solid', theme: 'light', side: true, watch: [], magnet: false, tz: 'th', offset: null, pen: { color: '#2962ff', size: 2 },
  inds: [{ name: 'MEEKSTORSI', params: [9, 3, 3, 80, 20, 14, 70, 30] }], drawings: {} };
try { Object.assign(state, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch { /* ค่าที่บันทึกไว้เสีย ใช้ค่าเริ่มต้น */ }
const save = () => {
  try { localStorage.setItem(KEY, JSON.stringify(state)); if (notices.save) showError('', 0, 'save'); } catch { showError('บันทึก layout ไม่ได้: พื้นที่ browser เต็มหรือถูกปิด', 0, 'save'); }
};

let feed = ''; // แหล่งราคาที่ server ส่งมาในรอบก่อน
const notices = {}; // เรื่องที่ต้องบอกพร้อมกันได้หลายเรื่อง แต่ละเรื่องหายเองเมื่อแก้แล้ว
let provider = '', symbols = [], chart, loadId = 0, ready = false, sock, quotes = {}, hideDraw = false, lockDraw = false, activeDraw = null, drawnAt = 0, overlayAt = 0, selected = null;
const info = s => symbols.find(x => x.name === s);
const digits = s => info(s)?.digits ?? 2;
const fmt = (v, s) => v == null ? '–' : v.toLocaleString('en-US', { minimumFractionDigits: digits(s), maximumFractionDigits: digits(s) });
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
function showError(msg, fix, about = 'load') { // fix = มีปุ่มไปหน้าแหล่งราคา
  if (msg) notices[about] = { msg, fix }; else delete notices[about];
  const all = Object.values(notices), was = $('errorBar').hidden;
  $('errorBar').replaceChildren(all.map(x => x.msg).join(' · '), ...(all.some(x => x.fix) ? [el('button', { textContent: 'แก้ไข / เปลี่ยนแหล่งราคา', onclick: () => SETUP.open() })] : []),
    ...(notices.custom ? [el('button', { textContent: 'ปิด', onclick: () => showError('', 0, 'custom') })] : []));
  $('errorBar').hidden = !all.length; if (was !== $('errorBar').hidden) chart?.resize();
}
const OFF = 'โปรแกรมปิดอยู่ ดับเบิลคลิกไอคอน Any TradingView อีกครั้ง';
const serverNow = () => REPLAY.on ? REPLAY.T : Date.now() + (state.offset ?? 0) * 36e5;
async function api(path, params = {}) {
  if (path === 'bars' && REPLAY.on) return REPLAY.bars(params); // Replay: ห้ามมีทางไหนดึงแท่งหลังเวลาที่ดูอยู่
  const epoch = REPLAY.epoch, data = await live(path, params); if (path === 'bars' && epoch !== REPLAY.epoch) throw new Error('เปลี่ยนเวลาแล้ว'); // ราคาสดที่ขอไว้ก่อนเข้า Replay
  return data;
}
async function live(path, params = {}) { // ข้อมูลจริงเสมอแม้อยู่ใน Replay: ใช้กับการแจ้งเตือนเท่านั้น ห้ามเอาไปแสดงบนกราฟ
  const r = await fetch(`/api/${path}?${new URLSearchParams(params)}`).catch(() => { throw new Error(OFF); });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || `HTTP ${r.status}`);
  return r.json();
}

/* ---------- กราฟ ---------- */
function applyStyle() {
  roomTop();
  document.documentElement.dataset.theme = state.theme; document.querySelector('meta[name=theme-color]')?.setAttribute('content', state.theme === 'dark' ? '#131722' : '#ffffff');
  const dark = state.theme === 'dark', up = dark ? '#26a69a' : '#089981', down = dark ? '#ef5350' : '#f23645';
  const text = dark ? '#b2b5be' : '#131722', grid = dark ? '#1f2430' : '#f0f3fa', axis = dark ? '#2a2e39' : '#e0e3eb', tag = dark ? '#363a45' : '#131722';
  const axisStyle = { axisLine: { color: axis }, tickLine: { color: axis }, tickText: { color: text } };
  const cross = { line: { color: '#787b86' }, text: { backgroundColor: tag, borderColor: tag } };
  const icon = (id, ch) => ({ id, position: 'middle', marginLeft: 8, marginTop: 7, marginRight: 0, marginBottom: 0, paddingLeft: 3, paddingTop: 1, paddingRight: 3, paddingBottom: 1,
    icon: ch, fontFamily: 'Segoe UI Symbol, sans-serif', size: 13, color: text, activeColor: '#2962ff', backgroundColor: 'transparent', activeBackgroundColor: axis });
  chart.setStyles({
    grid: { horizontal: { color: grid }, vertical: { color: grid } },
    candle: { type: state.type,
      bar: { upColor: up, downColor: down, noChangeColor: '#888', upBorderColor: up, downBorderColor: down, upWickColor: up, downWickColor: down },
      area: { lineColor: '#2962ff', lineSize: 2, value: 'close', backgroundColor: [{ offset: 0, color: 'rgba(41,98,255,.03)' }, { offset: 1, color: 'rgba(41,98,255,.28)' }] },
      priceMark: { high: { color: text }, low: { color: text }, last: { upColor: up, downColor: down } },
      tooltip: { offsetTop: state.trade?.bar ? 60 : 8, text: { color: text }, custom: ({ current: k }) => {
        const color = k.close >= k.open ? up : down, val = v => ({ text: fmt(v, state.symbol), color });
        return [{ title: `${state.symbol} · ${TF[state.tf][0]}`, value: '' }, { title: 'O ', value: val(k.open) }, { title: 'H ', value: val(k.high) }, { title: 'L ', value: val(k.low) }, { title: 'C ', value: val(k.close) },
          { title: 'Vol ', value: { text: k.volume.toLocaleString('en-US'), color } }];
      } } },
    indicator: { tooltip: { text: { color: text }, icons: [icon('edit', '⚙'), icon('remove', '✕')] } },
    xAxis: axisStyle, yAxis: axisStyle, separator: { color: axis }, crosshair: { horizontal: cross, vertical: cross },
    overlay: { line: { color: '#2962ff', size: 2 }, point: { color: '#2962ff', borderColor: 'rgba(41,98,255,.35)' } },
  });
}
// จอแคบ: ชื่อกับราคา OHLC กินหลายบรรทัด เว้นด้านบนเพิ่มไม่ให้ทับแท่ง
const roomTop = () => chart.setPaneOptions({ id: 'candle_pane', gap: { top: $('stage').clientWidth >= 520 ? .2 : state.trade?.bar ? .4 : .3, bottom: .1 } });
function initChart() {
  chart = klinecharts.init('chart', { timezone: 'Etc/UTC', customApi: { formatBigNumber: v => {
    const n = Number(v); return Math.abs(n) >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : Math.abs(n) >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : Math.abs(n) >= 1e4 ? (n / 1e3).toFixed(1) + 'K' : String(v);
  } } });
  chart.setOffsetRightDistance(90);
  applyStyle();
  state.inds = state.inds.filter(i => INDICATORS.some(d => d.name === i.name));
  state.inds.forEach(mountInd);
  chart.setLoadDataCallback(async ({ type, data, callback }) => {
    if (type !== 'forward' || !data || !ready) return callback([], type === 'forward');
    const id = loadId;
    try {
      const older = await fetchBars(data.timestamp);
      if (id !== loadId) return;
      callback(older, older.length > 0); showError('', 0, 'older');
      syncDrawings(); MARK.draw();
    } catch (e) { if (id === loadId) { callback([], true); showError(e.message, 0, 'older'); } }
  });
  chart.subscribeAction('onTooltipIconClick', ({ paneId, indicatorName, iconId }) => {
    const ind = state.inds.find(i => i.pane === paneId && i.name === indicatorName);
    if (ind) setTimeout(() => iconId === 'edit' ? editInd(ind) : iconId === 'remove' ? removeInd(ind) : def(ind.name).onIcon?.(iconId, ind));
  });
  const live = () => { const r = chart.getVisibleRange(); $('liveBtn').style.display = r.realTo < chart.getDataList().length ? 'block' : 'none'; };
  chart.subscribeAction('onVisibleRangeChange', live);
  let T = 0, hid = hideDraw; setInterval(() => { if (REPLAY.on && T !== REPLAY.T) { T = REPLAY.T; ANY.emit('time'); } if (hid !== hideDraw) ANY.emit('hide', hid = hideDraw); ANY.emit('tick'); }, 250);
  setInterval(tickClock, 250); setInterval(liveVp, 5000);
  new ResizeObserver(() => { chart.resize(); roomTop(); if (provider) TRADE.fit(); if (maxed) layoutMax(); if (maxed || finger) placeMax(); }).observe($('stage'));
}
/* ---------- เวลา: timestamp ทุกแท่งเป็นเวลาเซิร์ฟเวอร์ แปลงเฉพาะตอนแสดง ---------- */
const tzShift = () => state.offset == null || state.tz === 'server' ? 0 : Math.round((state.tz === 'th' ? 7 : 0) - state.offset);
function applyTz() {
  const h = TF[state.tf][1] >= 864e5 ? 0 : tzShift(); // แท่งวันขึ้นไปแสดงเป็นวันที่ ห้ามเลื่อน
  chart.setTimezone(h ? `Etc/GMT${h > 0 ? '-' : '+'}${Math.abs(h)}` : 'Etc/UTC'); // เครื่องหมายของ Etc/GMT กลับด้านตามมาตรฐาน
}
function barEnd(t, tf = state.tf) {
  if (tf !== 'MN1') return t + TF[tf][1];
  const d = new Date(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
}
function tickClock() {
  const box = $('countdown'), known = state.offset != null, now = serverNow();
  $('clock').textContent = known ? new Date(now + tzShift() * 36e5).toISOString().slice(11, 19) : 'รอราคาขยับเพื่อเทียบเวลา';
  const k = ready && known && chart.getDataList().at(-1), left = k ? Math.floor((barEnd(k.timestamp) - now) / 1000) : 0;
  const y = left > 0 && chart.convertToPixel({ value: k.close }, { paneId: 'candle_pane', absolute: true })?.y, axis = chart.getSize('candle_pane', 'yAxis'), pane = chart.getSize('candle_pane');
  box.hidden = !(left > 0 && y > 0 && axis && y < pane.top + pane.height - 24);
  if (box.hidden) return;
  const p = n => String(n).padStart(2, '0'), d = Math.floor(left / 86400), h = Math.floor(left / 3600) % 24, m = Math.floor(left / 60) % 60;
  box.textContent = d ? `${d}d ${p(h)}h` : h ? `${p(h)}:${p(m)}:${p(left % 60)}` : `${p(m)}:${p(left % 60)}`;
  const last = chart.getStyles().candle.priceMark.last;
  Object.assign(box.style, { top: y + 10 + 'px', width: axis.width + 'px', background: k.close >= k.open ? last.upColor : last.downColor });
}

const fetchBars = (before) => api('bars', { symbol: state.symbol, tf: state.tf, count: 1500, ...(before ? { before } : {}) });
let timeSeen = 0;
async function load() {
  const id = ++loadId; ready = false; ANY.emit('leave', { time: timeSeen !== REPLAY.epoch }); timeSeen = REPLAY.epoch;
  $('symbolBtn').textContent = state.symbol; document.title = state.symbol;
  document.querySelectorAll('#tfs button').forEach(b => b.classList.toggle('on', b.dataset.tf === state.tf));
  $('moreTf').value = MORE_TF.includes(state.tf) ? state.tf : ''; $('moreTf').classList.toggle('on', MORE_TF.includes(state.tf));
  applyTz(); markHist();
  cancelDraw(); clearOverlays(); chart.clearData(); renderWatch(); save();
  try {
    let bars = await fetchBars();
    // โหลดย้อนไปให้ถึงเส้นเก่าสุดที่เคยวาด เพื่อให้เส้นอยู่ตรงตำแหน่งเดิม
    const want = Math.min(...drawings().filter(needsTime).flatMap(d => d.points.map(p => p.timestamp)));
    let more = bars.length > 0;
    for (let i = 0; i < 8 && more && Number.isFinite(want) && want < bars[0].timestamp; i++) {
      if (id !== loadId) return;
      const older = await fetchBars(bars[0].timestamp);
      more = older.length > 0; bars = older.concat(bars);
    }
    if (id !== loadId) return;
    chart.setPriceVolumePrecision(digits(state.symbol), 0);
    chart.applyNewData(bars, more, () => { if (id === loadId) { ready = true; syncDrawings(); REPLAY.show(); MARK.show(); ANY.emit('bars'); } });
    showError(bars.length ? '' : `ไม่มีข้อมูล ${state.symbol} ${state.tf} `);
    subscribe();
  } catch (e) {
    if (id !== loadId) return;
    showError(e.message);
    setTimeout(() => id === loadId && load(), 5000);
  }
}

/* ---------- ราคา real-time ---------- */
const subscribe = () => { if (sock?.readyState === 1 && state.symbol) sock.send(JSON.stringify({ symbol: state.symbol, tf: state.tf, watch: [...new Set([...state.watch, state.symbol])] })); };
function connect() {
  let opened = false;
  sock = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  sock.onopen = () => { opened = true; $('conn').className = 'ok'; $('conn').textContent = 'เชื่อมต่อแล้ว'; subscribe(); };
  sock.onclose = () => { $('conn').className = ''; $('conn').textContent = 'หลุดการเชื่อมต่อ กำลังลองใหม่'; setTimeout(connect, opened ? 1000 : 3000); if (provider) TRADE.tick(); };
  sock.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    const was = feed; feed = m.source; if (was && feed && was !== feed && !SETUP.busy) return location.reload(); // แหล่งราคาถูกเปลี่ยนจากแท็บอื่น หรือเพิ่งต่อกลับมาได้เอง
    if ((m.trouble ?? '') !== (notices.source?.about ?? '')) { showError(m.trouble ? m.trouble + (m.source === 'demo' ? ' · ตอนนี้แสดงราคาจำลองแทน' : '') : '', true, 'source'); if (notices.source) notices.source.about = m.trouble; }
    if (m.latest) SETUP.offer(m.latest);
    m.quotes.forEach(q => { quotes[q.symbol] = q; }); ALERT.see(m.quotes);
    updateQuotes();
    if (m.offset != null && m.offset !== state.offset) { state.offset = m.offset; applyTz(); save(); }
    $('conn').className = m.error ? '' : 'ok'; $('conn').textContent = m.error || m.late || 'ราคา real-time';
    if (REPLAY.on || !ready || m.symbol !== state.symbol || m.tf !== state.tf || !m.bars.length) return;
    const list = chart.getDataList(), last = list[list.length - 1];
    if (!last || m.bars[0].timestamp > last.timestamp) return load(); // ขาดช่วง เช่น เครื่องเพิ่งตื่นจาก sleep
    m.bars.filter(b => b.timestamp >= last.timestamp).forEach(b => chart.updateData(b)); ANY.emit('price');
  };
}

/* ---------- indicators ---------- */
const def = name => INDICATORS.find(d => d.name === name);
// keep = { id, height } ตอนสร้างช่องเดิมซ้ำในตำแหน่งใหม่ (id เดิม เส้นที่วาดไว้ในช่องจึงตามไปด้วย)
function mountInd(ind, keep) {
  const { main, height, defaults } = def(ind.name);
  if (defaults && ind.params?.length < defaults.length) ind.params = [...ind.params, ...defaults.slice(ind.params.length)]; // ค่าที่บันทึกจากรุ่นก่อน
  const create = { name: ind.name, ...(ind.params?.length ? { calcParams: ind.params } : {}), ...indColors(ind) };
  ind.pane = main ? 'candle_pane' : keep?.id ?? ind.pane ?? 'ind_' + Math.random().toString(36).slice(2);
  chart.createIndicator(create, main, main ? { id: 'candle_pane' } : { id: ind.pane, height: keep?.height ?? height ?? 110 }); def(ind.name).onMount?.(ind);
}
// indicator ที่เราเขียนเองอ่านสีจาก extendData ส่วนของ library อ่านจาก styles.lines ตามลำดับเส้น
function lineFigures(ind) {
  const base = chart.getStyles().indicator.lines; let n = 0;
  return (chart.getIndicatorByPaneId(ind.pane, ind.name)?.figures ?? []).filter(f => f.type === 'line').map(f => {
    const auto = base[n++ % base.length].color, own = def(ind.name).name in OWN ? lineColor(ind.name, f.key) : auto;
    return own && { key: f.key, title: (f.title || f.key).replace(/:\s*$/, ''), color: ind.colors?.[f.key] ?? own };
  }).filter(Boolean).concat(fillColors(ind.name).map(f => ({ ...f, color: ind.colors?.[f.key] ?? f.color })));
}
const OWN = Object.fromEntries(['EMA', 'SMA', 'BB', 'VWAP', 'SUPERTREND', 'RSI_W', 'MACD_S', 'STOCH', 'MEEKSTORSI', 'ATR', ...INDICATORS.filter(d => d.own).map(d => d.name)].map(n => [n, 1]));
function indColors(ind) {
  const { options, view } = def(ind.name);
  if (options) return { extendData: { ...ind.colors, ...ind.opts }, ...view?.(ind.opts) };
  if (!ind.colors) return {};
  if (ind.name in OWN) return { extendData: { ...ind.colors } };
  const base = chart.getStyles().indicator.lines, list = Object.values(ind.colors);
  return { styles: { lines: base.map((l, i) => ({ ...l, color: list[i] ?? l.color })) } };
}
function addInd(name) {
  const d = def(name), same = state.inds.find(i => i.name === name);
  $('indDlg').close();
  if (d.main && same) return editInd(same); // บนกราฟราคามีได้ชนิดละชุด แต่ EMA/SMA ใส่ได้หลายเส้นในชุดเดียว
  restorePanes();
  const ind = { name }; mountInd(ind);
  const made = chart.getIndicatorByPaneId(ind.pane, name);
  ind.params = [...(made?.calcParams ?? [])];
  state.inds.push(ind); save(); if (finger) setTimeout(placeMax); ANY.emit('added', name);
}
/* ---------- ขยาย pane เดียวให้เต็มกราฟ (ปุ่มมุมขวาบนของ pane, ดับเบิลคลิก, Esc = คืน) ---------- */
let maxed = null; // { id, heights } ความสูงเดิมไว้คืน
let finger = matchMedia('(pointer:coarse)').matches, tapped = null; // จอสัมผัสไม่มีเมาส์ให้ชี้: แถบปุ่มอยู่ที่ช่องที่แตะล่าสุดตลอด (เริ่มที่ indicator ช่องแรก)
const restPane = () => finger ? (tapped === 'candle_pane' || subPanes().includes(tapped) ? tapped : subPanes()[0]) : undefined;
const subPanes = () => state.inds.filter(i => i.pane !== 'candle_pane').map(i => i.pane);
const paneAt = y => ['candle_pane', ...subPanes()].find(id => { const s = chart.getSize(id); return s && y >= s.top && y < s.top + s.height; });
function layoutMax() {
  if (!maxed) return;
  const panes = subPanes(), room = $('chart').clientHeight - chart.getSize('x_axis_pane').height - panes.length * chart.getStyles().separator.size;
  // library รับเฉพาะความสูง > 0 และถ้ารวมกันเกินที่ว่างจะยุบ pane เป็น 0 จึงย่อตัวอื่นก่อนและเผื่อไว้ 1px
  panes.filter(id => id !== maxed.id).forEach(id => chart.setPaneOptions({ id, height: .01, minHeight: 0, dragEnabled: false }));
  if (maxed.id !== 'candle_pane') chart.setPaneOptions({ id: maxed.id, height: Math.max(room - 1, 30), dragEnabled: false });
}
function restorePanes() {
  if (!maxed) return;
  const { id: big, heights } = maxed; maxed = null;
  // คืนตัวที่ขยายก่อน ไม่งั้นที่ว่างไม่พอให้ตัวอื่น
  Object.entries(heights).sort(([a], [b]) => (b === big) - (a === big)).forEach(([id, height]) => chart.setPaneOptions({ id, height, minHeight: 30, dragEnabled: true }));
  placeMax();
}
function toggleMax(id) {
  if (maxed) return restorePanes();
  if (!id || !subPanes().length) return;
  maxed = { id, heights: Object.fromEntries(subPanes().map(p => [p, chart.getSize(p).height])) };
  layoutMax(); placeMax(id);
}
function placeMax(id = maxed?.id ?? restPane()) {
  const bar = $('paneBar'), b = $('maxBtn'), s = id && chart.getSize(id), panes = subPanes(), at = panes.indexOf(id);
  bar.hidden = !s || !panes.length; if (bar.hidden) return;
  for (const k of ['gripBtn', 'upBtn', 'downBtn']) $(k).hidden = !!maxed || at < 0 || panes.length < 2; // กราฟราคาอยู่บนสุดเสมอ
  $('upBtn').disabled = at === 0; $('downBtn').disabled = at === panes.length - 1;
  b.dataset.pane = id; b.classList.toggle('on', !!maxed); b.title = maxed ? 'คืนขนาดเดิม (Esc หรือดับเบิลคลิก)' : 'ขยายเต็มกราฟ (หรือดับเบิลคลิก)'; b.setAttribute('aria-label', b.title);
  Object.assign(bar.style, { top: s.top + (finger ? Math.max(s.height - 42, 0) : 6) + 'px', right: chart.getSize(id, 'yAxis').width + 8 + 'px' });
}
/* ---------- จัดลำดับช่อง indicator (▲ ▼ หรือลาก ⠿) ---------- */
// library ไม่มีคำสั่งสลับช่อง จึงถอดแล้วสร้างใหม่ตามลำดับ เฉพาะช่องที่ตำแหน่งเปลี่ยน
function moveInd(id, to) {
  const subs = state.inds.filter(i => i.pane !== 'candle_pane'), from = subs.findIndex(i => i.pane === id);
  if (maxed || from < 0 || to < 0 || to >= subs.length || to === from) return;
  subs.splice(to, 0, ...subs.splice(from, 1));
  const redo = subs.slice(Math.min(from, to)).map(ind => [ind, { id: ind.pane, height: chart.getSize(ind.pane).height }]);
  redo.forEach(([ind]) => chart.removeIndicator(ind.pane, ind.name)); redo.forEach(([ind, keep]) => mountInd(ind, keep));
  state.inds = [...state.inds.filter(i => i.pane === 'candle_pane'), ...subs]; save();
  setTimeout(() => placeMax(tapped = id)); // รอ library จัดความสูงก่อน
}
let paneDrag = null; // { id, to }
function dragPaneTo(y) {
  const panes = subPanes(), sizes = panes.map(p => chart.getSize(p)), from = panes.indexOf(paneDrag.id), me = sizes[from];
  const gap = sizes.filter(s => s.top + s.height / 2 < y).length, end = sizes.at(-1);
  paneDrag.to = gap > from ? gap - 1 : gap;
  Object.assign($('dragPane').style, { top: me.top + 'px', height: me.height + 'px' }); $('dragPane').hidden = false;
  $('dropLine').style.top = (gap < panes.length ? sizes[gap].top : end.top + end.height) + 'px'; $('dropLine').hidden = paneDrag.to === from;
}
function endPaneDrag(drop) {
  const d = paneDrag; paneDrag = null; $('dragPane').hidden = $('dropLine').hidden = true;
  if (d && drop && d.to != null) moveInd(d.id, d.to);
}
function removeInd(ind) {
  restorePanes();
  if (ind.pane !== 'candle_pane') for (const [s, list] of Object.entries(state.drawings)) { // เส้นที่วาดในช่องนี้ไปพร้อมกับช่อง
    list.filter(d => d.pane === ind.pane).forEach(d => chart.removeOverlay(d.id)); state.drawings[s] = list.filter(d => d.pane !== ind.pane);
  }
  chart.removeIndicator(ind.pane, ind.name); def(ind.name).onRemove?.(ind); state.inds = state.inds.filter(i => i !== ind); save(); if (finger) setTimeout(placeMax); }
function editInd(ind) {
  const d = def(ind.name), isList = d.params === 'list'; if (d.onEdit) return d.onEdit(ind);
  const lines = lineFigures(ind), hasParams = isList || d.params.length > 0;
  if (!hasParams && !lines.length) return;
  const fields = isList ? [['ค่า Length (คั่นด้วย ,)', ind.params.join(', ')]] : d.params.map((l, i) => [l, ind.params[i]]);
  const opts = d.options ?? [];
  openForm(d.label, [...fields, ...opts.map(([k, t]) => [t, !!ind.opts?.[k], 'checkbox']), ...lines.map(l => [l.title, l.color, 'color'])], all => {
    const vals = all.slice(0, fields.length), ticks = all.slice(fields.length, fields.length + opts.length), colors = all.slice(fields.length + opts.length);
    const nums = (isList ? vals[0].split(/[\s,]+/).filter(Boolean) : vals).map(Number);
    const bad = (hasParams && !nums.length) || nums.some((n, i) => !(n > 0 && n <= 5000) || !(Number.isInteger(n) || (d.decimal && i === 1) || d.levels?.includes(i)));
    if (bad) return 'ใส่ตัวเลขมากกว่า 0 (Length ต้องเป็นจำนวนเต็ม)';
    const wrong = d.check?.(nums); if (wrong) return wrong;
    ind.params = nums; if (opts.length) ind.opts = Object.fromEntries(opts.map(([k], i) => [k, ticks[i]]));
    const changed = lines.map((l, i) => [l, colors[i]]).filter(([l, c]) => l.color !== c);
    // ของ library ต้องเก็บครบทุกเส้นเพราะอ้างตามลำดับ
    if (changed.length) ind.colors = { ...ind.colors, ...Object.fromEntries((ind.name in OWN ? changed : lines.map((l, i) => [l, colors[i]])).map(([l, c]) => [l.key, c])) };
    chart.overrideIndicator({ name: ind.name, ...(hasParams ? { calcParams: nums } : {}), ...indColors(ind) }, ind.pane); save();
  });
}
// fields = [ชื่อ, ค่า, ชนิดของ input | รายการ [ค่า, ข้อความ] | 'textarea' | 'head' = หัวข้อ, คำอธิบาย], extra = ปุ่มเพิ่ม [ข้อความ, ทำอะไร]
function openForm(title, fields, submit, extra = []) {
  $('setTitle').textContent = title; $('setErr').textContent = '';
  $('setBody').replaceChildren(...fields.map(([l, v, type, hint]) => type === 'head' ? el('b', { className: 'setHead', textContent: l }) : el('label', hint ? { title: hint } : {}, hint ? `${l} ⓘ` : l,
    Array.isArray(type) ? (() => { const s = el('select', {}, ...type.map(([value, textContent]) => el('option', { value, textContent }))); s.value = v; return s; })() : type === 'textarea' ? el('textarea', { value: v, rows: 3 }) : el('input', { type: type ?? 'text', ...(type === 'checkbox' ? { checked: v } : { value: v }), autocomplete: 'off' }))));
  $('setMore').replaceChildren(...extra.map(([textContent, act]) => el('button', { type: 'button', textContent, onclick: () => { $('setDlg').close(); act(); } })));
  $('setForm').onsubmit = e => { const err = submit([...$('setBody').querySelectorAll('input,select,textarea')].map(i => i.type === 'checkbox' ? i.checked : i.value.trim())); if (err) { e.preventDefault(); $('setErr').textContent = err; } };
  $('setDlg').showModal(); $('setBody').querySelector('input')?.select?.();
}

/* ---------- เครื่องมือวาด ---------- */
const ACTIONS = [
  ['magnet', 'แม่เหล็ก: ดูดเข้าราคา OHLC', 'M5 4v7a6 6 0 0 0 12 0V4h-4v7a2 2 0 0 1-4 0V4zM5 7h4M13 7h4'],
  ['stay', 'วาดต่อเนื่อง: วาดเสร็จแล้วใช้เครื่องมือเดิมต่อ', 'M4 18l1-4L14 5l3 3-9 9zM12 7l3 3M12 19h7'],
  ['lock', 'ล็อกเส้นทั้งหมด', 'M5 10h12v8H5zM8 10V7a3 3 0 0 1 6 0v3'],
  ['hide', 'ซ่อนเส้นทั้งหมด', 'M2 11s3-6 9-6 9 6 9 6-3 6-9 6-9-6-9-6zM9 11a2 2 0 1 0 4 0 2 2 0 0 0-4 0'],
  ['zoom', 'ซูมช่วงที่ลาก (กดอีกครั้ง = กลับ)', 'M4 9a5 5 0 1 0 10 0 5 5 0 0 0-10 0M13 13l6 6M9 7v4M7 9h4'],
  ['list', 'รายการเส้นที่วาดไว้', 'M4 6h2M9 6h9M4 11h2M9 11h9M4 16h2M9 16h9'],
  ['trash', 'ลบเส้นทั้งหมดของ symbol นี้', 'M4 6h14M8 6V4h6v2M6 6l1 13h8l1-13'],
];
const drawings = () => state.drawings[state.symbol] ??= [];
// ทุกการแก้เส้นต้องผ่าน edit() เพื่อให้ undo/redo ได้ (ประวัติแยกตาม symbol หายเมื่อปิดหน้า)
const hist = {}, H = () => hist[state.symbol] ??= { past: [], future: [] };
const markHist = () => { $('undoBtn').disabled = !H().past.length; $('redoBtn').disabled = !H().future.length; };
function edit(fn) {
  const before = JSON.stringify(drawings()); fn();
  if (JSON.stringify(drawings()) !== before) { const h = H(); h.past.push(before); if (h.past.length > 100) h.past.shift(); h.future = []; }
  save(); markHist();
}
function stepHist(from, to) {
  if (activeDraw) return cancelDraw();
  const h = H(); if (!ready || !h[from].length) return;
  h[to].push(JSON.stringify(drawings())); state.drawings[state.symbol] = JSON.parse(h[from].pop());
  clearOverlays(); syncDrawings(); save(); markHist();
}
const undo = () => stepHist('past', 'future'), redo = () => stepHist('future', 'past');
const FIXED = ['riskReward', 'measure', 'volumeProfile']; // สีมีความหมาย (กำไร/ขาดทุน) จึงไม่ให้เปลี่ยน
const lineStyle = s => s ? { line: { ...s, ...DRAW.dash(s.dash) } } : undefined;
function select(id) {
  selected = id; const d = id && drawings().find(x => x.id === id);
  $('drawBar').hidden = !d || lockDraw; if (!d) return;
  $('drawColor').hidden = $('drawSize').hidden = FIXED.includes(d.name);
  const vp = d.name === 'volumeProfile'; $('vpOpts').hidden = !vp; if (vp) markVp(VPROF.of(d.extendData));
  const fib = findFib(id) && fibData(d); $('fibBtn').hidden = $('fibPick').hidden = $('fillBtn').hidden = !fib;
  if (fib) { markSw($('fibPick'), fib.color); $('fillBtn').setAttribute('aria-pressed', fib.fill); }
  $('drawColor').value = fib ? FIB.color({ color: fib.color }) : d.style?.color ?? '#2962ff'; $('drawSize').value = d.style?.size ?? 2; DRAW.select(d);
}
function restyle() {
  const d = drawings().find(x => x.id === selected); if (!d) return;
  if (findFib(d.id) && $('drawColor').value !== FIB.color({ color: fibData(d).color })) return setFib({ color: $('drawColor').value }); // สีของ Fib เก็บแยกจากเส้นอื่น
  const pen = { color: findFib(d.id) ? state.pen.color : $('drawColor').value, size: +$('drawSize').value, ...(DRAW.dashNow === 'solid' ? {} : { dash: DRAW.dashNow }) }; DRAW.penKeep(d.name, pen);
  edit(() => { d.style = { ...pen }; });
  chart.overrideOverlay({ id: d.id, styles: lineStyle(d.style) });
}
/* ---------- Fixed Range Volume Profile: ใช้แท่ง TF เล็กสุดที่ครอบทั้งช่วงได้ใน 5000 แท่ง ระหว่างรอใช้แท่งบนกราฟไปก่อน ---------- */
const vpCache = new Map(), vpWant = new Map(); // ช่วง → { bars, open, memo } ; id เส้น → ช่วงที่กำลังรอโหลด
const idxAt = t => { const L = chart.getDataList(); let lo = 0, hi = L.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (L[m].timestamp <= t) lo = m; else hi = m - 1; } return lo; };
const findVp = id => { const d = drawings().find(x => x.id === id); return d?.name === 'volumeProfile' ? d : null; };
// tf ใน extendData = TF ตอนวาด ช่วงจึงจบที่เวลาเดิมแม้สลับไปดู TF อื่น
function vpRange(o) {
  const tf = o.extendData?.tf ?? state.tf, saved = drawings().find(d => d.id === o.id)?.points;
  // จุดที่ไม่ได้ถูกลากใช้เวลาที่บันทึกไว้ เพราะบน TF ใหญ่กว่า จุดในแท่งล่าสุดหรืออนาคตถูกปัดเข้าแท่ง
  const t = o.points.map((p, i) => { const x = exportPoint(p).timestamp; return saved?.[i] && (exportPoint(importPoint(saved[i])).timestamp === x || sameBar(saved[i], x)) ? saved[i].timestamp : x; }), t0 = Math.min(...t), t1 = barEnd(Math.max(...t), tf);
  return { tf, t0, t1, key: [state.symbol, tf, t0, t1].join('|') };
}
VPROF.get = o => {
  const L = chart.getDataList(); if (!L.length) return null;
  const r = vpRange(o), f = VPROF.of(o.extendData), tick = 10 ** -digits(state.symbol); if (!(r.t0 < barEnd(L.at(-1).timestamp))) return null; // ช่วงอยู่ในอนาคตทั้งหมด
  const i0 = idxAt(r.t0), i1 = idxAt(r.t1 - 1), e = vpCache.get(r.key);
  if (!e && vpWant.get(o.id)?.key !== r.key) { clearTimeout(vpWant.get(o.id)?.timer); vpWant.set(o.id, { key: r.key, timer: setTimeout(loadVp, 200, o.id, r) }); } // กำลังลากอยู่ยังไม่โหลด
  if (!e?.bars) { const p = TA.volumeProfile(L.slice(i0, i1 + 1), f.rows, f.va, tick); return p && { p, i0, i1, fine: '' }; }
  const m = f.rows + '|' + f.va; if (e.memo?.m !== m) e.memo = { m, p: TA.volumeProfile(e.bars, f.rows, f.va, tick) };
  return e.memo.p && { p: e.memo.p, i0, i1, fine: e.tf };
};
async function loadVp(id, r) {
  const L = chart.getDataList(), symbol = state.symbol, e = vpCache.get(r.key) ?? {}; if (!ready || !L.length || e.busy || !r.key.startsWith(symbol + '|')) return void vpWant.delete(id);
  const open = r.t1 > L.at(-1).timestamp, get = (tf, count) => api('bars', { symbol, tf, count, before: r.t1 });
  const span = Math.min(r.t1 - r.t0, (idxAt(r.t1 - 1) - idxAt(r.t0) + 1) * (state.tf === 'MN1' ? 31 * 864e5 : TF[state.tf][1])); // ไม่นับวันหยุด
  e.busy = true; let ok = false;
  try {
    if (e.bars?.length) { // ช่วงที่ยังวิ่งอยู่: เติมแค่ท้าย
      const tail = await get(e.tf, 60);
      if (tail.length && tail[0].timestamp <= e.bars.at(-1).timestamp) { e.bars = e.bars.filter(b => b.timestamp < tail[0].timestamp).concat(tail.filter(b => b.timestamp >= r.t0)); ok = true; }
    }
    for (const [tf, [, ms]] of ok ? [] : Object.entries(TF)) {
      const n = Math.ceil(span / ms); if (ms > TF[r.tf][1] || n > 5000) continue;
      const bars = (await get(tf, Math.max(1, n))).filter(b => b.timestamp >= r.t0);
      if (bars.length && bars[0].timestamp < barEnd(r.t0, r.tf)) { e.bars = bars; e.tf = tf; ok = true; break; } // MT5 เก็บ TF เล็กย้อนหลังไม่ถึงต้นช่วง: ลอง TF ถัดไป
    }
  } catch { /* รอบหน้าลองใหม่ */ } finally { e.busy = false; if (vpWant.get(id)?.key === r.key) vpWant.delete(id); }
  if (ok) { e.open = open; e.memo = null; e.miss = 0; } else e.open = (e.miss = (e.miss ?? 0) + 1) < 6 || open; // ไม่สำเร็จ = ลองใหม่ใน liveVp ระหว่างนี้ใช้แท่งบนกราฟ
  vpCache.set(r.key, e); if (vpCache.size > 60) vpCache.delete(vpCache.keys().next().value);
  const o = state.symbol === symbol && chart.getOverlayById(id); if (o) chart.overrideOverlay({ id, extendData: { ...o.extendData } }); // object ใหม่ = วาดใหม่
}
function liveVp() { if (ready) DRAW.follow(); if (ready && !hideDraw) for (const d of drawings()) { const o = d.name === 'volumeProfile' && chart.getOverlayById(d.id); if (o) { const r = vpRange(o); if (vpCache.get(r.key)?.open) loadVp(d.id, r); } } }
function markVp(f) {
  const s = $('vpRows'); if (![...s.options].some(o => +o.value === f.rows)) s.append(el('option', { value: f.rows, textContent: `${f.rows} แถว` })); s.value = f.rows;
  $('vpSplit').setAttribute('aria-pressed', f.split); $('vpExt').setAttribute('aria-pressed', f.ext);
}
function setVp(patch) {
  const d = findVp(selected); if (!d || lockDraw) return;
  const data = { ...VPROF.of(d.extendData), ...patch }; state.vp = { ...data }; delete state.vp.tf; // อันต่อไปใช้ค่าล่าสุด
  edit(() => { d.extendData = data; }); chart.overrideOverlay({ id: d.id, extendData: data }); select(d.id);
}
function openVp(id) {
  if (!findVp(id) || lockDraw) return; select(id); const f = VPROF.of(findVp(id).extendData);
  openForm('Volume Profile', [['จำนวนแถว (2-500)', f.rows], ['Value Area %', f.va], ['กว้าง % ของช่วง', f.width], ['สีแท่งขึ้น', f.up, 'color'], ['สีแท่งลง', f.dn, 'color'], ['สี POC', f.poc, 'color']], ([a, b, c, up, dn, poc]) => {
    const rows = Number(a), va = Number(b), width = Number(c);
    if (!Number.isInteger(rows) || rows < 2 || rows > 500) return 'จำนวนแถวต้องเป็นจำนวนเต็ม 2-500';
    if (!(va > 0 && va <= 100 && width > 0 && width <= 100)) return 'เปอร์เซ็นต์ต้องมากกว่า 0 ไม่เกิน 100';
    setVp({ rows, va, width, up, dn, poc });
  });
}
function bindVp() {
  $('vpRows').onchange = e => { setVp({ rows: +e.target.value }); e.target.blur(); };
  for (const [k, key] of [['vpSplit', 'split'], ['vpExt', 'ext']]) $(k).onclick = e => { setVp({ [key]: !VPROF.of(findVp(selected)?.extendData)[key] }); e.currentTarget.blur(); };
  $('vpSet').onclick = () => openVp(selected);
}
/* ---------- ตั้งระดับและสี Fibonacci ---------- */
const FIB_PICK = ['', '#2979ff', '#00c853', '#ff9100', '#b14dff', '#00bcd4']; // '' = ดำ/ขาวตามธีม; ไม่มีแดงเพราะสงวนให้ 1.618
const copy = x => JSON.parse(JSON.stringify(x));
const fibData = d => FIB.of(d?.extendData), findFib = id => { const d = drawings().find(x => x.id === id); return d && DRAW.isFib(d.name) ? d : null; };
let fibId = null, fibMain = ''; // เส้นและสีหลักที่กำลังตั้งในหน้าต่าง
const swatches = pick => FIB_PICK.map(c => { const b = el('button', { type: 'button', className: 'sw', title: c ? 'เปลี่ยนสี Fib ชุดนี้' : 'สีดำ/ขาวตามธีม', ariaLabel: c || 'สีดำ/ขาวตามธีม', onclick: () => pick(c) }); b.dataset.c = c; return b; });
const markSw = (box, color) => { for (const b of box.querySelectorAll('.sw')) { b.setAttribute('aria-pressed', b.dataset.c === color); b.style.setProperty('--c', b.dataset.c || FIB.color({ color: '' })); } };
const showFib = (id, data) => chart.overrideOverlay({ id, extendData: data });
function setFib(patch) { // จากแถบด้านบน: กดครั้งเดียวเปลี่ยนทั้งชุด
  const d = findFib(selected); if (!d || lockDraw) return;
  const data = { ...copy(fibData(d)), ...patch };
  DRAW.fibKeep(d.name, data); edit(() => { d.extendData = data; }); showFib(d.id, data); select(d.id);
}
function fibRow(l) {
  const own = (key, title) => { const i = el('input', { type: 'color', title, ariaLabel: title, oninput: () => { i.dataset.own = 1; } }); if (l[key]) { i.dataset.own = 1; i.value = l[key]; } return i; };
  const row = el('div', { className: 'fib' }, el('input', { type: 'checkbox', checked: l.on, title: 'แสดงระดับนี้', ariaLabel: 'แสดงระดับนี้' }), el('input', { type: 'text', inputMode: 'decimal', value: l.v, autocomplete: 'off', ariaLabel: 'ระดับ' }),
    own('c', 'สีเส้น'), own('f', 'สีพื้นใต้ระดับนี้'), el('button', { type: 'button', textContent: '✕', title: 'ลบระดับนี้', ariaLabel: 'ลบระดับนี้', onclick: () => { row.remove(); previewFib(); } }));
  return row;
}
// แถวที่เว้นว่างถือว่าไม่ใช้; คืน null ถ้ามีค่าที่ไม่ใช่ตัวเลข; ช่องสีที่ไม่ได้ตั้งเองแสดงสีที่ใช้จริงตามสีหลัก
function readFib() {
  const f = { color: fibMain, fill: $('fibFill').checked, alpha: +$('fibAlpha').value, levels: [] }; let ok = true;
  for (const row of $('fibRows').children) {
    const [on, v, c, z] = row.querySelectorAll('input'), l = { v: Number(v.value.trim()), on: on.checked, ...(c.dataset.own ? { c: c.value } : {}), ...(z.dataset.own ? { f: z.value } : {}) };
    row.classList.toggle('off', !l.on); if (!c.dataset.own) c.value = FIB.color(f, l); if (!z.dataset.own) z.value = FIB.zone(f, l).color;
    if (v.value.trim() === '') continue;
    if (!Number.isFinite(l.v) || Math.abs(l.v) > 100) ok = false; else f.levels.push(l);
  }
  markSw($('fibMain'), fibMain); $('fibAll').value = FIB.color({ color: fibMain });
  return ok ? f : null;
}
function previewFib() {
  const f = readFib(), tol = readTol(); $('fibErr').textContent = !f ? 'ระดับต้องเป็นตัวเลข เช่น 1.618 หรือ -0.27' : tol === null ? TOL_ERR : '';
  if (tol !== null) { fibTry = tol; $('fibSlide').value = tol; }
  if (f) showFib(fibId, f);
  $('fibHits').textContent = !fibTol() ? 'ปิดอยู่' : `ทับ ${FIB.live().length} จุด`;
}
function fillFib(f) { fibMain = f.color; $('fibFill').checked = f.fill; $('fibAlpha').value = f.alpha; $('fibRows').replaceChildren(...f.levels.map(fibRow)); }
function openFib(id) {
  const d = findFib(id); if (!d || lockDraw) return;
  fibId = id; $('fibErr').textContent = ''; $('fibTol').value = fibTol(); fillFib(fibData(d)); previewFib(); $('fibDlg').showModal();
}
// เหลื่อมกันได้กี่ % ของสวิงที่สั้นกว่าจึงยังถือว่าทับ, 0 = ไม่ไฮไลต์; fibTol = คีย์รุ่นแรก (2 คือค่าเริ่มต้นเก่าที่ถูกบันทึกติดมา)
const TOL = 3, TOL_ERR = 'ระยะเหลื่อมต้องอยู่ระหว่าง 0 ถึง 20 %';
let fibTry = null; // ค่าที่กำลังลองในหน้าต่าง ยังไม่กดตกลง
const fibTol = () => fibTry ?? [state.fibSlip, state.fibTol === 2 ? null : state.fibTol].find(Number.isFinite) ?? TOL;
const readTol = () => { const t = Number($('fibTol').value.trim() || 0); return t >= 0 && t <= 20 ? t : null; };
// ชุดออโต้ที่ลากขาเดียวกับชุดอื่น (เช่น ลูกกับหลานยึดยอด/ก้นเดียวกัน) เส้นตรงกันทุกระดับอยู่แล้ว นับเป็นชุดเดียว ไม่ใช่ cluster
function bindFib() {
  $('fibPick').append(...swatches(c => setFib({ color: c }))); $('fibMain').prepend(...swatches(c => { fibMain = c; previewFib(); }));
  $('fillBtn').onclick = e => { setFib({ fill: !fibData(findFib(selected)).fill }); e.currentTarget.blur(); };
  $('fibBtn').onclick = () => openFib(selected);
  $('fibRows').oninput = $('fibFill').oninput = $('fibAlpha').oninput = $('fibTol').oninput = previewFib;
  $('fibSlide').oninput = e => { $('fibTol').value = e.target.value; previewFib(); };
  $('fibAdd').onclick = () => { const r = fibRow({ v: '', on: true }); $('fibRows').append(r); readFib(); r.querySelector('[type=text]').focus(); };
  $('fibAll').oninput = e => { fibMain = e.target.value; previewFib(); };
  $('fibReset').onclick = () => { fillFib(DRAW.fibDef(findFib(fibId)?.name)); $('fibTol').value = TOL; previewFib(); };
  $('fibForm').onsubmit = e => {
    const f = readFib(), tol = readTol();
    if (!f) return e.preventDefault();
    if (tol === null) return e.preventDefault();
    f.levels.sort((a, b) => a.v - b.v); state.fibSlip = tol; DRAW.fibKeep(findFib(fibId).name, f); // Fib เส้นต่อไปใช้ชุดนี้
    edit(() => { findFib(fibId).extendData = f; });
  };
  $('fibDlg').onclose = () => { fibTry = null; const d = findFib(fibId); if (d) { showFib(d.id, fibData(d)); if (selected === d.id) select(d.id); } fibId = null; }; // ยกเลิก = คืนของเดิม
  // อ่านจุดจากเส้นบนกราฟโดยตรง จึงเห็นการทับกันสดตั้งแต่ยังลากไม่เสร็จ
  const barAt = p => { // จุดที่โหลดกลับมามีแต่ timestamp
    if (p.timestamp == null) return p.dataIndex ?? 0;
    const L = chart.getDataList(); let lo = 0, hi = L.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (L[m].timestamp <= p.timestamp) lo = m; else hi = m - 1; }
    return lo;
  };
  FIB.live = () => {
    if (hideDraw || !fibTol()) return [];
    const ids = [...drawings().filter(d => d.name === 'fibonacciLine').map(d => d.id), ...(activeDraw?.name === 'fibonacciLine' ? [activeDraw.id] : [])];
    const fibs = ANY.run('fibIds', ids).map(id => chart.getOverlayById(id)).filter(o => o?.points.length > 1 && (o.paneId ?? 'candle_pane') === 'candle_pane' && o.points.every(p => Number.isFinite(p.value)));
    return fibs.length < 2 ? [] : ANY.run('fibClusters', FIB.clusters(ANY.run('fibSets', fibs.map(o => ({ id: o.id, a: o.points[0].value, b: o.points[1].value, x: Math.min(...o.points.map(barAt)), f: FIB.of(o.extendData) }))), fibTol() / 100));
  };
  chart.createOverlay({ name: 'fibCluster', id: 'fibCluster', groupId: 'cluster', lock: true, zLevel: 9, points: [{ value: 0 }] }, 'candle_pane');
}
const needsTime = d => d.name !== 'horizontalStraightLine';
const mode = () => state.magnet ? 'strong_magnet' : 'normal';
// จุดที่วาดเลยแท่งล่าสุดไปไม่มี timestamp จึงคำนวณเวลาในอนาคตให้ แล้วแปลงกลับตอนโหลด
function exportPoint(p) {
  const list = chart.getDataList(), n = list.length - 1;
  const timestamp = p.timestamp ?? (n >= 0 && p.dataIndex > n ? list[n].timestamp + (p.dataIndex - n) * TF[state.tf][1] : list[Math.max(p.dataIndex ?? 0, 0)]?.timestamp);
  return { timestamp, value: p.value };
}
const sameBar = (p, t) => p.timestamp >= t && p.timestamp < barEnd(t);
function importPoint(p) {
  const list = chart.getDataList(), n = list.length - 1, last = list[n].timestamp;
  if (p.timestamp > last && p.timestamp < barEnd(last)) return { ...p, timestamp: last }; // กลางแท่งล่าสุด: ไลบรารีจะปัดไปแท่งก่อนหน้า
  return p.timestamp >= barEnd(last) ? { dataIndex: n + Math.round((p.timestamp - last) / TF[state.tf][1]), value: p.value } : { ...p };
}
function overlayConfig(name, extendData, style) {
  return { name, groupId: 'draw', styles: lineStyle(style), mode: mode(), lock: lockDraw, visible: !hideDraw, extendData,
    onDrawEnd: ({ overlay }) => {
      const tool = activeDraw?.name ?? name; activeDraw = null; drawnAt = Date.now(); markTool(); if (DRAW.grow(name, overlay, tool)) return false; if (REPLAY.on) REPLAY.made.add(overlay.id);
      edit(() => drawings().push({ id: overlay.id, name, extendData, points: overlay.points.map(exportPoint), style, ...(subPanes().includes(overlay.paneId) ? { pane: overlay.paneId } : {}) }));
      DRAW.done(name, overlay); return false;
    },
    onPressedMoveStart: e => { DRAW.dragText('start', e); return false; }, onPressedMoving: e => { DRAW.dragText('move', e); return false; },
    onPressedMoveEnd: e => {
      const { overlay } = e, d = drawings().find(x => x.id === overlay.id); if (overlay.name === 'anchoredText') { DRAW.dragText('end', e); return false; }
      if (d) edit(() => {
        const was = d.name === 'volumeProfile' && vpRange(d), old = JSON.stringify(d.points); d.points = overlay.points.map((p, i) => { const q = exportPoint(p), o = d.points[i]; return o && sameBar(o, q.timestamp) ? { ...q, timestamp: o.timestamp } : q; }); // ยังอยู่แท่งเดิม = เวลาเดิม
        if (!was || was.tf === state.tf || JSON.stringify(d.points) === old) return; // แค่คลิกไม่นับ; ย้ายขอบบน TF อื่น: จากนี้นับช่วงตาม TF นี้ โดยปลายที่ไม่ได้ขยับอยู่เวลาเดิม
        const last = d.points.reduce((a, b) => b.timestamp > a.timestamp ? b : a); if (barEnd(last.timestamp, was.tf) === was.t1) last.timestamp = chart.getDataList()[idxAt(was.t1 - 1)].timestamp;
        d.extendData = { ...d.extendData, tf: state.tf }; chart.overrideOverlay({ id: d.id, points: d.points.map(importPoint), extendData: d.extendData });
      });
      return false;
    },
    // library ไม่ยิง onSelected ถ้าเส้น id เดิมถูกสร้างใหม่ (undo, สลับ timeframe) จึงต้องฟัง onClick ด้วย
    onClick: ({ overlay }) => { overlayAt = Date.now(); if (DRAW.erasing && !lockDraw) setTimeout(() => { if (DRAW.find(overlay.id)) deleteDrawing(overlay.id); }); else select(overlay.id); return false; },
    onSelected: ({ overlay }) => { select(overlay.id); return false; },
    onDeselected: ({ overlay }) => { if (selected === overlay.id) select(null); return false; },
    onRightClick: ({ overlay }) => { if (!lockDraw) deleteDrawing(overlay.id); return true; },
  };
}
function deleteDrawing(id) { chart.removeOverlay(id); edit(() => { state.drawings[state.symbol] = drawings().filter(d => d.id !== id); }); select(null); }
function clearOverlays() { chart.removeOverlay({ groupId: 'draw' }); select(null); }
function syncDrawings() {
  const list = chart.getDataList();
  if (!ready || !list.length) return; DRAW.follow();
  for (const d of drawings()) {
    if (chart.getOverlayById(d.id) || d.pane && !subPanes().includes(d.pane)) continue;
    if (REPLAY.on && !REPLAY.made.has(d.id) && (!needsTime(d) || d.points.some(p => p.timestamp >= REPLAY.T))) continue; // เส้นที่วาดช่วงหลังจากนี้ หรือเส้นราคาที่ไม่รู้ว่าวาดจากช่วงไหน = อาจบอกอนาคต
    if (needsTime(d) && d.points.some(p => p.timestamp < list[0].timestamp)) continue; // รอให้เลื่อนไปโหลดช่วงนั้นก่อน
    chart.createOverlay({ ...overlayConfig(d.name, d.extendData, d.style), ...DRAW.flags(d), id: d.id, points: d.points.map(importPoint) }, d.pane);
  }
}
// เปิดไว้หลายแท็บ: รับเส้นที่แท็บอื่นเพิ่งวาดมาด้วย ไม่งั้นแท็บที่บันทึกทีหลังจะทับของอีกแท็บ
function adopt() {
  let other; try { other = JSON.parse(localStorage.getItem(KEY) || '{}').drawings; } catch { return; }
  if (!other) return;
  for (const s of new Set([...Object.keys(state.drawings), ...Object.keys(other)])) {
    const mine = state.drawings[s] ?? [], theirs = other[s] ?? []; if (JSON.stringify(mine) === JSON.stringify(theirs)) continue;
    state.drawings[s] = theirs; delete hist[s]; if (s !== state.symbol) continue;
    const same = new Set(theirs.map(d => JSON.stringify(d))); mine.filter(d => !same.has(JSON.stringify(d))).forEach(d => { chart.removeOverlay(d.id); if (selected === d.id) select(null); });
    syncDrawings(); markHist();
  }
}
addEventListener('storage', e => { if (e.key === KEY) adopt(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) adopt(); });
const markTool = () => DRAW.show();
function cancelDraw() { DRAW.stop(); if (activeDraw) { const { id } = activeDraw; activeDraw = null; chart.removeOverlay(id); } markTool(); }
function startDraw(name) {
  cancelDraw();
  if (name === 'cursor' || !ready) return;
  const go = (extend, as = name) => { // as = ตัววาดจริง ถ้าไม่ตรงกับชื่อปุ่ม
    if (hideDraw) toggle('hide');
    const id = chart.createOverlay({ ...overlayConfig(as, extend, FIXED.includes(name) ? undefined : DRAW.penOf(name)), id: 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), lock: false });
    activeDraw = { id, name }; markTool();
  };
  if (DRAW.begin(name, go)) return;
  const own = DRAW.dataOf(name); go(name === 'volumeProfile' ? { ...VPROF.of(state.vp), tf: state.tf } : Object.keys(own).length ? own : undefined);
}
function toggle(a) {
  if (a === 'trash') { if (drawings().length && confirm(`ลบเส้นทั้งหมดของ ${state.symbol}?`)) { cancelDraw(); clearOverlays(); edit(() => { state.drawings[state.symbol] = []; }); } return; }
  if (a === 'list') return DRAW.openList();
  if (a === 'zoom') return ready && DRAW.zoom();
  if (a === 'stay') { state.stay = !state.stay; save(); return markActions(); }
  if (a === 'magnet') { state.magnet = !state.magnet; save(); }
  if (a === 'lock') lockDraw = !lockDraw;
  if (a === 'hide') hideDraw = !hideDraw;
  MARK.draw();
  chart.overrideOverlay({ groupId: 'draw', lock: lockDraw, visible: !hideDraw, mode: mode() });
  DRAW.flagAll(); select(selected); markActions();
}
const markActions = () => { const on = { magnet: state.magnet, lock: lockDraw, hide: hideDraw, stay: state.stay, zoom: DRAW.zoomed }; document.querySelectorAll('#tools [data-act]').forEach(b => b.classList.toggle('on', !!on[b.dataset.act])); };
function buildTools() {
  DRAW.build(ACTIONS.map(([id, title, path]) => { const b = el('button', { title, ariaLabel: title, innerHTML: `<svg viewBox="0 0 22 22"><path d="${path}"/></svg>`, onclick: () => toggle(id) }); b.dataset.act = id; return b; }));
  markActions();
}

/* ---------- watchlist ---------- */
const change = q => q?.prev ? (q.price / q.prev - 1) * 100 : null;
const pct = c => c == null ? '–' : `${c >= 0 ? '+' : ''}${c.toFixed(2)}%`;
const cls = c => c == null ? '' : c >= 0 ? 'up' : 'down';
function renderWatch() {
  $('watch').replaceChildren(...state.watch.map(s => {
    const x = el('button', { textContent: '✕', title: `เอา ${s} ออก`, onclick: e => { e.stopPropagation(); state.watch = state.watch.filter(w => w !== s); save(); renderWatch(); subscribe(); } });
    const row = el('div', { className: 'w' + (s === state.symbol ? ' on' : ''), tabIndex: 0, title: 'ลากเพื่อเรียงลำดับ (หรือ Alt+↑ ↓)', onpointerdown: e => dragWatch(e, row), onclick: () => { if (Date.now() - watchMoved > 300) setSymbol(s); },
      onkeydown: e => { if (e.target !== row) return; if (e.key === 'Enter') setSymbol(s); if (e.altKey && /^Arrow(Up|Down)$/.test(e.key)) { e.preventDefault(); const i = state.watch.indexOf(s), j = i + (e.key === 'ArrowUp' ? -1 : 1); if (j < 0 || j >= state.watch.length) return; state.watch.splice(j, 0, ...state.watch.splice(i, 1)); save(); renderWatch(); $('watch').children[j].focus(); } } },
      el('b', { textContent: s }), el('span'), el('span'), x, el('i', { className: 'grip', textContent: '⠿' }));
    row.dataset.s = s; return row;
  }));
  updateQuotes();
}
// ลากเรียงลำดับ: เมาส์จับตรงไหนของแถวก็ได้ นิ้วจับที่ ⠿ (ที่อื่นไว้เลื่อนรายการ); แถวข้างๆ สลับที่ให้ดูทันที ปล่อยแล้วจำ
let watchMoved = 0;
function dragWatch(e, row) {
  if (e.button || e.target.closest('button') || e.pointerType !== 'mouse' && !e.target.closest('.grip')) return;
  const box = $('watch'), y0 = e.clientY, top0 = row.offsetTop; let on = false, y = y0, timer = 0;
  const place = () => {
    const mid = () => row.offsetTop + row.offsetHeight / 2, want = top0 + (y - y0) + box.scrollTop - from + row.offsetHeight / 2; let k;
    while ((k = row.nextElementSibling) && want > mid() + k.offsetHeight / 2) box.insertBefore(k, row); // ย้ายแถวข้างๆ ไม่ย้ายแถวที่จับอยู่ ไม่งั้นเมาส์หลุด
    while ((k = row.previousElementSibling) && want < mid() - k.offsetHeight / 2) box.insertBefore(k, row.nextElementSibling);
    row.style.transform = `translateY(${want - mid()}px)`;
  };
  const from = box.scrollTop, move = m => {
    y = m.clientY; if (!on && Math.abs(y - y0) < 5) return;
    if (!on) { on = true; row.setPointerCapture(e.pointerId); row.classList.add('drag'); timer = setInterval(() => { const r = box.getBoundingClientRect(), v = y < r.top + 24 ? -8 : y > r.bottom - 24 ? 8 : 0; if (v) { box.scrollTop += v; place(); } }, 30); }
    m.preventDefault(); place();
  };
  const end = ok => {
    removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', stop); removeEventListener('keydown', esc, true); clearInterval(timer);
    if (!on) return; watchMoved = Date.now(); if (ok) { state.watch = [...box.children].map(r => r.dataset.s); save(); } renderWatch();
  };
  const up = () => end(true), stop = () => end(false), esc = k => { if (k.key === 'Escape') { k.stopPropagation(); end(false); } };
  addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', stop); addEventListener('keydown', esc, true);
}
function updateQuotes() {
  document.querySelectorAll('.w').forEach(r => {
    const q = quotes[r.dataset.s], c = change(q);
    r.children[1].textContent = fmt(q?.price, r.dataset.s);
    r.children[2].textContent = pct(c); r.children[2].className = cls(c);
  });
  const s = state.symbol, q = quotes[s], c = change(q), i = info(s);
  $('detail').replaceChildren(el('b', { textContent: s }), el('br'), el('small', { textContent: i?.description ?? '' }),
    el('div', { className: 'price', textContent: fmt(q?.price, s) }),
    el('div', { className: cls(c), textContent: q?.prev ? `${q.price >= q.prev ? '+' : ''}${fmt(q.price - q.prev, s)}  ${pct(c)}` : '' }),
    el('small', { textContent: q ? `Bid ${fmt(q.bid, s)} · Ask ${fmt(q.ask, s)}` : '' }));
  if (provider) TRADE.tick();
}
const setSymbol = s => { if (s !== state.symbol) { state.symbol = s; load(); } };
const setTf = t => { if (t !== state.tf) { state.tf = t; load(); } };

/* ---------- dialog ค้นหา ---------- */
function picker(input, list, find, choose, none) { // none = บอกอะไรเมื่อหาไม่เจอ
  let sel = 0, rows = [];
  const mark = () => [...list.children].forEach((b, i) => { b.classList.toggle('sel', i === sel); if (i === sel) b.scrollIntoView({ block: 'nearest' }); });
  const draw = () => {
    rows = find(input.value.trim().toLowerCase()).slice(0, 200); sel = 0;
    list.replaceChildren(...(rows.length ? rows.map(r => el('button', { onclick: () => choose(r) }, el('b', { textContent: r.label ?? r.name }), el('span', { textContent: r.desc ?? r.description }), el('span', { textContent: r.group ?? '' })))
      : [el('div', { className: 'empty' }, ...(none?.(input.value.trim()) ?? ['ไม่พบ']))]));
    mark();
  };
  input.oninput = draw;
  input.onkeydown = e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, Math.min(rows.length - 1, sel + (e.key === 'ArrowDown' ? 1 : -1))); mark(); }
    if (e.key === 'Enter' && rows[sel]) { e.preventDefault(); choose(rows[sel]); }
  };
  return draw;
}
let adding = false;
// ลืมเปลี่ยนแป้นเป็นอังกฤษ: แปลงเป็นตัวที่ตั้งใจกด (แป้นเกษมณี)
const THAI = 'ๆไำพะัีรนยฟหกดเ้่าสผปแอิืทภถุึคตจข', LATIN = 'qwertyuiopasdfghjklzxcvbnm4567890-', latin = s => [...s].map(c => LATIN[THAI.indexOf(c)] ?? c).join('');
const findSyms = q => {
  const rank = s => { const n = s.name.toLowerCase(); return n === q ? 0 : n.startsWith(q) ? 1 : n.includes(q) ? 2 : 3; };
  return symbols.filter(s => `${s.name} ${s.description}`.toLowerCase().includes(q)).sort((a, b) => rank(a) - rank(b) || b.visible - a.visible);
};
const drawSyms = picker($('symInput'), $('symList'), q => (q => { const r = findSyms(q); return r.length || !/[\u0e00-\u0e7f]/.test(q) ? r : findSyms(latin(q)); })(q).map(s => adding ? { ...s, group: state.watch.includes(s.name) ? '✓ อยู่ในรายการ' : '' } : s), s => {
  if (!adding) { $('symDlg').close(); return setSymbol(s.name); }
  if (state.watch.length >= 59 && !state.watch.includes(s.name)) return showError('watchlist เต็ม (59 ตัว)');
  state.watch.includes(s.name) ? state.watch = state.watch.filter(w => w !== s.name) : state.watch.push(s.name); // เปิดค้างไว้ เลือกได้หลายตัว กดซ้ำ = เอาออก
  save(); renderWatch(); subscribe(); const at = $('symList').scrollTop; drawSyms(); $('symList').scrollTop = at;
}, q => [el('p', { textContent: `ไม่พบ "${q}" ในแหล่งราคาที่ใช้อยู่` }), ...(typeof WEB === 'undefined' ? [] : [el('p', { textContent: 'หุ้นไทย TFEX และราคาจาก Exness ใช้ได้ในโปรแกรมที่ลงในคอม (ฟรี)' })]),
  el('button', { className: 'big soft', textContent: 'ดูแหล่งราคาอื่น', onclick: () => { $('symDlg').close(); SETUP.open(); } })]);
const drawInds = picker($('indInput'), $('indList'), q => INDICATORS.filter(d => !d.off && `${d.label} ${d.desc}`.toLowerCase().includes(q)).sort((a, b) => (b.name === 'MEEKSTORSI') - (a.name === 'MEEKSTORSI')), d => addInd(d.name));
function openSymbols(add, text = '') { adding = add; $('symTitle').textContent = add ? 'เพิ่มในรายการที่ดู' : 'เลือกตัวที่จะดู'; $('symInput').value = text; drawSyms(); $('symDlg').showModal(); $('symInput').focus(); }

/* ---------- ปุ่มและคีย์ลัด ---------- */
function bind() {
  bindFib(); bindVp(); REPLAY.init(); SETUP.init(); PINE.init(); ALERT.init();
  $('replayBtn').onclick = e => { REPLAY.toggle(); e.currentTarget.blur(); };
  $('tfs').append(...Object.entries(TF).filter(([k]) => !MORE_TF.includes(k)).map(([k, [label]]) => { const b = el('button', { textContent: label, onclick: () => setTf(k) }); b.dataset.tf = k; return b; }));
  $('moreTf').append(el('option', { value: '', textContent: 'อื่นๆ', hidden: true }), ...MORE_TF.map(k => el('option', { value: k, textContent: TF[k][0] })));
  $('moreTf').onchange = e => { setTf(e.target.value); e.target.blur(); };
  $('tz').value = state.tz; $('tz').onchange = e => { state.tz = e.target.value; applyTz(); save(); e.target.blur(); };
  $('undoBtn').onclick = undo; $('redoBtn').onclick = redo;
  $('drawColor').onchange = restyle; $('drawSize').onchange = e => { restyle(); e.target.blur(); };
  $('drawDel').onclick = () => selected && deleteDrawing(selected);
  $('chartType').value = state.type;
  $('chartType').onchange = e => { state.type = e.target.value; applyStyle(); save(); e.target.blur(); };
  $('symbolBtn').onclick = () => openSymbols(false);
  $('addBtn').onclick = () => openSymbols(true);
  $('indBtn').onclick = () => { $('indInput').value = ''; drawInds(); $('indDlg').showModal(); $('indInput').focus(); };
  $('themeBtn').onclick = () => { state.theme = state.theme === 'dark' ? 'light' : 'dark'; applyStyle(); save(); };
  $('sideBtn').onclick = () => { const s = $('side'); s.hidden = !s.hidden; if (!matchMedia('(max-width:760px)').matches) { state.side = !s.hidden; save(); } };
  // จอมือถือ: watchlist บังกราฟ จึงปิดไว้ก่อน และปิดเองเมื่อเลือก symbol แล้ว
  const small = matchMedia('(max-width:760px)'); $('side').hidden = !state.side || small.matches;
  $('watch').addEventListener('click', e => { if (small.matches && !e.target.closest('button')) $('side').hidden = true; });
  $('liveBtn').onclick = () => chart.scrollToRealTime(200);
  const yOf = e => e.clientY - $('chart').getBoundingClientRect().top;
  $('stage').addEventListener('pointerdown', e => { finger = e.pointerType === 'touch'; if (!finger || maxed || $('paneBar').contains(e.target)) return; const id = paneAt(yOf(e)); if (id) placeMax(tapped = id); }, true);
  $('stage').addEventListener('mousemove', e => { if (!finger && !maxed && !e.buttons && !$('paneBar').contains(e.target)) placeMax(paneAt(yOf(e))); });
  $('stage').addEventListener('mouseleave', () => { if (!finger && !maxed && !paneDrag) placeMax(null); });
  $('maxBtn').onclick = e => { toggleMax(e.currentTarget.dataset.pane); e.currentTarget.blur(); };
  for (const [k, step] of [['upBtn', -1], ['downBtn', 1]]) $(k).onclick = e => { const id = $('maxBtn').dataset.pane; moveInd(id, subPanes().indexOf(id) + step); e.currentTarget.blur(); };
  const grip = $('gripBtn');
  grip.onpointerdown = e => { if (e.button) return; e.preventDefault(); grip.setPointerCapture(e.pointerId); paneDrag = { id: $('maxBtn').dataset.pane }; };
  grip.onpointermove = e => { if (paneDrag) dragPaneTo(yOf(e)); };
  grip.onpointerup = () => endPaneDrag(true); grip.onpointercancel = () => endPaneDrag(false);
  $('chart').addEventListener('dblclick', e => { // บนแกนราคา ดับเบิลคลิกเป็นของ library (คืนสเกล)
    if (selected && Date.now() - overlayAt < 600 && findFib(selected)) return openFib(selected);
    if (selected && Date.now() - overlayAt < 600 && findVp(selected)) return openVp(selected);
    if (selected && Date.now() - overlayAt < 600 && DRAW.find(selected)) return DRAW.setup(selected);
    const id = paneAt(yOf(e)); if (activeDraw || !id || Date.now() - drawnAt < 600) return; // เพิ่งวาดเสร็จด้วยคลิกเร็ว ไม่ใช่ดับเบิลคลิก
    if (e.clientX - $('chart').getBoundingClientRect().left < chart.getSize(id, 'main').width) toggleMax(id);
  });
  $('fullBtn').hidden = !document.documentElement.requestFullscreen; // iPhone ไม่มี
  $('fullBtn').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {});
  const more = () => { const h = document.querySelector('header'); h.classList.toggle('more', h.scrollLeft + h.clientWidth < h.scrollWidth - 8); };
  document.querySelector('header').addEventListener('scroll', more, { passive: true }); addEventListener('resize', more); setTimeout(more, 500);
  $('shotBtn').onclick = () => el('a', { href: chart.getConvertPictureUrl(true, 'png', state.theme === 'dark' ? '#131722' : '#fff'), download: `${state.symbol}_${state.tf}.png` }).click();
  document.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => b.closest('dialog').close(); });
  document.querySelectorAll('dialog').forEach(d => d.addEventListener('mousedown', e => { if (e.target === d) d.close(); }));
  $('chart').addEventListener('contextmenu', e => e.preventDefault());
  document.addEventListener('keydown', e => {
    if (document.querySelector('dialog[open]') || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
    if (!e.ctrlKey && !e.altKey && !e.metaKey && ANY.emit('key', e)) return e.preventDefault();
    if (ready && DRAW.key(e)) return e.preventDefault();
    if ((e.ctrlKey || e.metaKey) && (e.code === 'KeyZ' || e.code === 'KeyY')) { e.preventDefault(); return e.code === 'KeyY' || e.shiftKey ? redo() : undo(); }
    if (e.key === 'Escape') { if (paneDrag) endPaneDrag(false); else if (activeDraw) cancelDraw(); else restorePanes(); }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && selected && !lockDraw) deleteDrawing(selected);
    else if (/^[a-z]$/i.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); openSymbols(false, e.key.toUpperCase()); }
    else if (/^Key[A-Z]$/.test(e.code) && /^[\u0e00-\u0e7f]$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); openSymbols(false, e.code.slice(3)); }
  });
}
async function start() {
  try {
    const [st, sy] = [await api('status'), await api('symbols')];
    symbols = sy; SETUP.enter(st.provider); if (!provider) { provider = st.provider; TRADE.init(provider); } $('demoBar').hidden = st.provider !== 'demo' && !st.late; if (st.late) $('demoText').textContent = `${st.late}: ไว้ดูกราฟย้อนหลัง ไม่ใช่ราคาตอนนี้`, $('demoFix').textContent = 'เปลี่ยนแหล่งราคา'; showError('');
  } catch (e) { showError(e.message, e.message !== OFF); return void setTimeout(start, 3000); }
  if (!symbols.length) return showError('แหล่งราคานี้ยังไม่มีรายชื่อ symbol', true);
  const shown = symbols.filter(s => s.visible);
  if (!state.watch.length) state.watch = (shown.length ? shown : symbols).slice(0, 12).map(s => s.name);
  if (!info(state.symbol)) state.symbol = (symbols.find(s => /^(XAUUSD|GOLD)/i.test(s.name)) ?? shown[0] ?? symbols[0]).name;
  load(); connect();
}
initChart(); DRAW.rebuild = buildTools; DRAW.initBar(); buildTools(); bind(); ANY.emit('start'); start();
