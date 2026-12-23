'use strict';
/* หน้าช่วยตั้งค่า: เลือกแหล่งราคา, พาต่อ Exness/MT5 ทีละขั้น, วิธีใช้, แจ้งว่าอัปเดตแล้ว */
const SETUP = (() => {
  let info = null, view = 'pick', timer = 0, busy = false;
  const get = () => fetch('/api/setup').then(r => r.json()).then(x => (info = { ...x, updated: x.updated ?? info?.updated }));
  const post = async (path, body) => {
    const r = await fetch(`/api/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-chart': '1' }, body: JSON.stringify(body) });
    const data = await r.json().catch(() => ({})); if (!r.ok) throw new Error(typeof data.detail === 'string' ? data.detail : `HTTP ${r.status}`); return data;
  };
  const link = (text, href, cls = '') => el('a', { textContent: text, href, target: '_blank', rel: 'noopener noreferrer', className: cls });
  const guide = file => `https://github.com/${info.repo}/blob/main/${file}`;

  // รายชื่อ symbol ของแต่ละแหล่งไม่เหมือนกัน จึงจำ watchlist แยกกัน
  function enter(name) {
    if (state.from === name) return;
    state.shelf = { ...state.shelf, ...(state.from ? { [state.from]: { symbol: state.symbol, watch: state.watch } } : {}) };
    const old = state.shelf[name]; state.symbol = old?.symbol ?? ''; state.watch = old?.watch ?? []; state.offset = null; state.from = name; save();
  }
  async function use(name, mt5_path, login) {
    if (busy) return; busy = true; $('srcErr').textContent = ''; $('srcBody').classList.add('sending');
    const b = $('srcBody').querySelector('[data-go]'), was = b?.textContent; if (b) { b.disabled = true; b.textContent = 'กำลังต่อ รอสักครู่ ...'; }
    try { await post('source', { name, ...(mt5_path ? { mt5_path } : {}), ...(login ? { login } : {}) }); location.reload(); }
    catch (e) { $('srcErr').textContent = e instanceof TypeError ? 'โปรแกรมปิดอยู่ ดับเบิลคลิกไอคอนเปิดใหม่' : plain(e.message); if (b) { b.disabled = false; b.textContent = was; } busy = false; $('srcBody').classList.remove('sending'); } // สำเร็จ = ค้าง busy ไว้จนหน้าโหลดใหม่
  }
  // ข้อความของ MT5 เป็นภาษาเครื่อง แปลเป็นสิ่งที่ต้องทำ
  const plain = m => /-1000[1-5]/.test(m) ? 'ต่อ MT5 ไม่ได้: เปิด MT5 ให้เห็นราคาวิ่งก่อน แล้วกดอีกครั้ง (ถ้าเปิด MT5 แบบ Run as administrator ให้ปิดแล้วเปิดแบบปกติ)' : /\(-6\)|Authorization/i.test(m) ? 'MT5 ยังไม่ได้ล็อกอิน: เมนู File > Login to Trade Account แล้วกดอีกครั้ง' : m;

  function drawPick() {
    const best = info.mt5.supported ? { mt5: 'แนะนำ', futures: 'ไม่ต้องสมัคร' } : { futures: 'แนะนำ' };
    const cards = info.sources.map(s => el('button', { className: 'pick', onclick: () => { if (s.name !== 'mt5' && !s.fields?.length && !s.file) return use(s.name); view = s.name; draw(); } },
        el('b', { textContent: s.name === 'mt5' ? 'ทองและค่าเงิน ราคาจริง (Exness)' : s.label }), el('span', { textContent: s.name === 'mt5' ? 'ใช้บัญชีเดโมฟรี ตั้งครั้งเดียว มีบอกทีละขั้น ใช้ MT5 ของโบรกเกอร์อื่นก็ได้' : s.desc }),
        ...(info.source && s.name === info.using ? [el('em', { textContent: 'ใช้อยู่' })] : best[s.name] ? [el('em', { textContent: best[s.name] })] : s.custom ? [el('em', { textContent: 'ของฉัน' })] : [])));
    const more = info.web ? Object.entries(MORE).map(([k, m]) => el('button', { className: 'pick', onclick: () => { view = k; draw(); } }, el('b', { textContent: m.title }), el('span', { textContent: m.desc }), el('em', { className: 'soft', textContent: 'ดูวิธี' }))) : [], end = info.sources.findIndex(s => s.file || s.name === 'demo'), cut = end < 0 ? cards.length : end; // ของจริงก่อน ไฟล์และราคาจำลองไว้ท้าย
    $('srcTitle').textContent = info.source ? 'แหล่งราคา' : 'ยินดีต้อนรับ ใช้ราคาจากไหนดี';
    $('srcBody').replaceChildren(el('div', { id: 'srcErr', role: 'alert' }),
      ...cards.slice(0, cut), ...more, ...cards.slice(cut), ...(info.web || info.mt5.supported ? [] : [el('p', { className: 'tiny', textContent: 'ราคาทองจาก Exness ต่อได้เฉพาะ Windows เพราะตัวเชื่อมของ MT5 ไม่มีบน Mac' })]),
      ...[...info.errors, ...customErrors].map(t => el('p', { className: 'tiny', textContent: '⚠ ' + t })),
      el('p', { className: 'tiny' }, 'เปลี่ยนทีหลังได้ที่ปุ่ม "แหล่งราคา" ด้านบน · อยากต่อแหล่งอื่น ', link('ดูวิธีต่อเอง', guide('docs/CUSTOM.md')), info.web ? ' · หน้านี้รันใน browser ของคุณ ดึงราคาตรงจากต้นทาง ค่าที่ตั้งและพอร์ตจำลองอยู่ในเครื่องนี้เท่านั้น' : ''));
  }
  function drawMt5() {
    const m = info.mt5, many = m.installed.length > 1, here = m.installed.length > 0, step = (n, ok, title, ...kids) => el('div', { className: 'step' + (ok ? ' ok' : '') }, el('i', { textContent: ok ? '✓' : n }), el('b', { textContent: title }), el('div', {}, ...kids));
    $('srcTitle').textContent = 'ต่อราคาจริงจาก Exness'; const kept = $('mt5Pick')?.value ?? info.mt5Path;
    const choose = many ? [el('div', { className: 'tiny', textContent: 'เครื่องนี้มี MT5 หลายตัว เลือกตัวที่ล็อกอินไว้' }), el('select', { id: 'mt5Pick', ariaLabel: 'เลือก MT5' }, ...m.installed.map(x => el('option', { value: x.path, textContent: x.name, selected: x.path === kept })))] : [];
    $('srcBody').replaceChildren(el('div', { id: 'srcErr', role: 'alert', textContent: $('srcErr')?.textContent ?? '' }),
      step(1, false, 'สมัคร Exness แล้วเปิดบัญชีเดโม MT5 (ฟรี ไม่ต้องฝากเงิน)', link('เปิดหน้าสมัคร Exness', info.link, 'big'),
        el('div', { className: 'tiny', textContent: 'มีบัญชีอยู่แล้วข้ามได้เลย · ในหน้าบัญชีของ Exness เลือก Demo แล้วจดเลขล็อกอิน (Login) ชื่อเซิร์ฟเวอร์ และตั้งรหัสผ่านไว้' }),
        el('div', { className: 'tiny', textContent: 'ลิงก์นี้เป็นลิงก์แนะนำ ผู้ทำโปรแกรมอาจได้ค่าคอมมิชชันจาก Exness' })),
      step(2, here, here ? 'ลง MT5 แล้ว' : 'ลงโปรแกรม MT5 ในเครื่องนี้', ...(here ? choose : [link('ไปหน้าดาวน์โหลด MT5', 'https://www.metatrader5.com/en/download', 'big soft'), el('div', { className: 'tiny', textContent: 'หรือโหลดจากหน้าบัญชีของ Exness ก็ได้ ลงเสร็จหน้านี้จะขึ้น ✓ เอง' })])),
      step(3, false, 'ล็อกอินบัญชีเดโมใน MT5', el('div', { textContent: m.running ? 'MT5 เปิดอยู่แล้ว ถ้าเห็นราคาวิ่งในนั้นก็ไปข้อ 4 ได้เลย' : 'เปิด MT5 ก่อน' }), el('div', { className: 'tiny', textContent: 'ใน MT5: เมนู File > Login to Trade Account ใส่เลขล็อกอิน รหัสผ่าน และเลือกเซิร์ฟเวอร์ (ไม่เจอเซิร์ฟเวอร์: File > Open an Account แล้วพิมพ์ค้นคำว่า Exness)' })),
      step(4, false, 'ต่อราคาจริง', (() => { const b = el('button', { className: 'big', textContent: 'ต่อเลย', disabled: !here, onclick: () => use('mt5', $('mt5Pick')?.value) }); b.dataset.go = 1; return b; })(), el('button', { className: 'big soft', textContent: 'ย้อนกลับ', onclick: () => { view = 'pick'; draw(); } })),
      el('p', { className: 'tiny', textContent: 'ใส่รหัสผ่านใน MT5 เท่านั้น โปรแกรมนี้ไม่ถามและไม่เก็บรหัสผ่าน' }));
  }
  // แหล่งที่ต้องล็อกอิน: สร้างช่องกรอกจาก fields ของไฟล์นั้น
  function drawLogin(s) {
    $('srcTitle').textContent = s.label;
    const rows = s.fields.map(f => el('label', { className: 'field' }, el('span', { textContent: f.label }), el('input', { name: f.key, type: f.secret ? 'password' : 'text', autocomplete: 'off', spellcheck: false, placeholder: f.saved ? 'บันทึกไว้แล้ว เว้นว่าง = ใช้ค่าเดิม' : f.optional ? 'ไม่ใส่ก็ได้' : f.hint ?? '' })));
    const go = el('button', { className: 'big', type: 'submit', textContent: 'ล็อกอินและใช้ราคานี้' }); go.dataset.go = 1;
    const form = el('form', { onsubmit: e => { e.preventDefault(); use(s.name, null, Object.fromEntries([...e.target.querySelectorAll('input')].map(i => [i.name, i.value]))); } }, ...rows, go, el('button', { className: 'big soft', type: 'button', textContent: 'ย้อนกลับ', onclick: () => { view = 'pick'; draw(); } }));
    $('srcBody').replaceChildren(el('div', { id: 'srcErr', role: 'alert' }), ...(s.desc ? [el('p', { textContent: s.desc })] : []), ...(/^https:\/\//.test(s.signup ?? '') ? [link('ยังไม่มีบัญชี / ขอรหัสเชื่อมต่อ', s.signup)] : []),
      ...(s.steps ?? []).map(([title, text, name, href], i) => el('div', { className: 'step' }, el('i', { textContent: i + 1 }), el('b', { textContent: title }), el('div', {}, el('div', { className: 'tiny', textContent: text }), ...(/^https:\/\//.test(href ?? '') ? [link(name || href, href)] : [])))), form,
      ...(s.fields.some(f => f.saved) ? [el('button', { className: 'tiny', textContent: 'ลบข้อมูลล็อกอินที่บันทึกไว้', onclick: async () => { await post('source/forget', { name: s.name }).catch(() => {}); await get(); draw(); } })] : []),
      el('p', { className: 'tiny', textContent: 'ข้อมูลล็อกอินเก็บในเครื่องนี้เท่านั้น' + (s.custom ? ' · แหล่งนี้มาจากไฟล์ใน custom ใส่รหัสเฉพาะไฟล์ที่เชื่อใจ' : '') }));
  }
  // รุ่นเว็บ: แหล่งที่ต้องใช้โปรแกรมในคอม บอกวิธีในหน้านี้เลย
  const MORE = {
    'more-thai': { title: 'หุ้นไทย ดัชนี SET และ TFEX', desc: 'ใช้บนเว็บและมือถือไม่ได้ ต้องลงโปรแกรมในคอม (ฟรี) กดดูวิธี', why: 'แหล่งราคาหุ้นไทยไม่ยอมให้หน้าเว็บดึงราคาตรงๆ จึงต้องใช้โปรแกรมในคอม Windows หรือ Mac',
      pick: () => [el('div', {}, el('b', { textContent: 'หุ้นไทย ดัชนี SET (ราคาช้า)' }), ' กดแล้วใช้ได้เลย ไม่ต้องสมัคร ราคาช้า 15-30 นาที ไม่มี TFEX'),
        el('div', {}, el('b', { textContent: 'หุ้นไทย TFEX ราคาจริง (Settrade)' }), ' ต้องมีบัญชีโบรกเกอร์ไทยที่รองรับ แล้วล็อกอิน Streaming ไปสร้างกุญแจเอง โปรแกรมบอกทีละขั้น ', link('ดูโบรกเกอร์ที่รองรับ', 'https://developer.settrade.com/open-api/document/broker-list'))] },
    'more-mt5': { title: 'ราคาจาก Exness / MT5', desc: 'ใช้บนเว็บและมือถือไม่ได้ ต้องลงโปรแกรมใน Windows (ฟรี) กดดูวิธี', win: true, why: 'ราคามาจากโปรแกรม MT5 ในเครื่อง หน้าเว็บต่อเข้าไปไม่ได้ และตัวเชื่อม MT5 มีเฉพาะ Windows',
      pick: () => [el('div', {}, el('b', { textContent: 'ทองและค่าเงิน ราคาจริง (Exness)' }), ' แล้วทำตามหน้าจอ 4 ข้อ ใช้บัญชีเดโมฟรี')] },
  };
  function drawMore(m) {
    const step = (n, title, ...kids) => el('div', { className: 'step' }, el('i', { textContent: n }), el('b', { textContent: title }), el('div', {}, ...kids)), home = `https://github.com/${info.repo}`;
    $('srcTitle').textContent = m.title;
    $('srcBody').replaceChildren(el('div', { id: 'srcErr', role: 'alert' }), el('p', { textContent: m.why }),
      step(1, 'ลงโปรแกรมในคอม', link('โหลดตัวติดตั้ง Windows', `${home}/releases/latest/download/AnyTradingView-Setup-Windows.bat`, 'big'), el('div', { className: 'tiny', textContent: 'ดับเบิลคลิกไฟล์ที่โหลดมา รอ 1-2 นาที · ถ้าขึ้นหน้าสีฟ้า กด More info แล้วกด Run anyway' }),
        ...(m.win ? [] : [el('div', {}, link('ใช้ Mac: ดูวิธีลง', `${home}#mac`))])),
      step(2, 'เปิดโปรแกรม แล้วกดปุ่ม "แหล่งราคา" ด้านบน', el('div', { className: 'tiny', textContent: 'เปิดครั้งแรกหน้านี้ขึ้นมาให้เอง' })),
      step(3, 'เลือกแหล่ง', ...m.pick()),
      el('button', { className: 'big soft', textContent: 'ย้อนกลับ', onclick: () => { view = 'pick'; draw(); } }));
  }
  // รุ่นเว็บ: เลือกไฟล์ CSV จากเครื่อง
  function drawFile(s) {
    $('srcTitle').textContent = s.label; const say = t => { $('srcErr').textContent = t; };
    const pick = el('input', { type: 'file', accept: '.csv,.txt', multiple: true, onchange: async e => { try { say(''); if (!e.target.files.length) return; const added = await WEB.addFiles(e.target.files), f = added[0], old = state.from === s.name ? state.watch : []; state.tf = f.tf;
        state.shelf = { ...state.shelf, [s.name]: { symbol: f.name, watch: old.length ? [...new Set([...added.map(x => x.name), ...old])] : [] } }; if (state.from === s.name) Object.assign(state, state.shelf[s.name]); save(); use(s.name); } catch (x) { say(x.message); e.target.value = ''; } } });
    $('srcBody').replaceChildren(el('div', { id: 'srcErr', role: 'alert' }), el('p', { textContent: 'เลือกไฟล์ราคา บรรทัดแรกเป็นหัวตาราง time,open,high,low,close,volume เลือกหลายไฟล์พร้อมกันได้' }), el('label', { className: 'field' }, pick),
      el('button', { className: 'big', textContent: 'ใช้ไฟล์ที่เคยเลือกไว้', onclick: () => use(s.name) }), el('button', { className: 'big soft', textContent: 'ลบไฟล์ที่เก็บไว้', onclick: () => WEB.clearFiles().then(() => say('ลบแล้ว'), x => say(x.message)) }), el('button', { className: 'big soft', textContent: 'ย้อนกลับ', onclick: () => { view = 'pick'; draw(); } }),
      el('p', { className: 'tiny', textContent: 'ไฟล์อ่านและเก็บใน browser เครื่องนี้ ไม่ถูกส่งไปไหน' }));
  }
  function draw() { const s = info.sources.find(x => x.name === view); view === 'mt5' ? drawMt5() : MORE[view] ? drawMore(MORE[view]) : s?.file ? drawFile(s) : s?.fields?.length ? drawLogin(s) : drawPick(); }
  async function open(v = 'pick') {
    view = v; try { await get(); } catch { return showError(OFF, 0, 'off'); } showError('', 0, 'off');
    draw(); if (!$('srcDlg').open) $('srcDlg').showModal(); clearInterval(timer);
    let seen = JSON.stringify(info.mt5); // เพิ่งลงหรือเพิ่งเปิด MT5 = ติ๊กให้เอง
    timer = setInterval(async () => { if (!$('srcDlg').open) return clearInterval(timer); if (view !== 'mt5' || busy) return; try { await get(); } catch { return; } const now = JSON.stringify(info.mt5); if (now !== seen && !busy) { seen = now; draw(); } }, 3000);
  }
  function help() {
    const li = (...x) => el('li', {}, ...x), k = t => el('kbd', { textContent: t }), auto = el('input', { type: 'checkbox', checked: info.autoUpdate, disabled: !info.saved, onchange: e => post('options', { auto_update: e.target.checked }).catch(() => { e.target.checked = !e.target.checked; }) });
    $('helpBody').replaceChildren(
      ...(info.updated ? [el('div', { className: 'note', textContent: `อัปเดตเป็นรุ่น ${info.updated.to} แล้ว\n${info.updated.notes}`.trim() })] : []),
      el('h3', { textContent: 'ดูกราฟ' }), el('ul', {}, li('เปลี่ยนตัวที่ดู: กดชื่อมุมซ้ายบน หรือพิมพ์ชื่อได้เลย เช่น xau'), finger ? li('ลากเพื่อเลื่อน ถ่างสองนิ้วเพื่อย่อขยาย กด ⛶ ในกราฟ = ขยายช่องนั้นเต็มจอ กดอีกครั้ง = คืน') : li('ลากเพื่อเลื่อน หมุนล้อเมาส์เพื่อย่อขยาย ดับเบิลคลิก = ขยายช่องนั้นเต็มจอ ', k('Esc'), ' = คืน'), li('เพิ่ม indicator ที่ปุ่ม ƒx Indicators · ⚙ ข้างชื่อ = ตั้งค่า · ✕ = ลบ')),
      el('h3', { textContent: 'MeekinhuaStockMandayStoRSI' }), el('ul', {}, li('เส้นฟ้า/ส้ม = Stochastic 9,3,3 · เส้นขาว (ดำในธีมสว่าง) = RSI 14 อยู่ช่องเดียวกัน'), li('พื้นสี = ช่วงที่ RSI เข้าโซน OB (เกิน 70) หรือ OS (ต่ำกว่า 30) จนกว่าจะไปถึงอีกฝั่ง สลับสีทุกครั้งที่เริ่มช่วงใหม่'), li('อยากเห็นว่า Stochastic วนมาแล้วกี่รอบในช่วงนั้น: กด ⚙ ข้างชื่อ แล้วติ๊ก "แสดงจำนวนห้องย่อย"')),
      el('h3', { textContent: 'ฝึกและลองเทรด' }), el('ul', {}, li('⏮ Replay = ย้อนเวลาแล้วเดินทีละแท่ง ไม่เห็นอนาคต'), li('อยากลองซื้อขาย: กด "ปุ่มซื้อขาย" ที่แถบพอร์ตด้านล่าง เริ่มที่พอร์ตจำลอง เงินปลอม ไม่ส่งออเดอร์ไปไหน'), ...(info.mt5.supported ? [li('"MT5 เดโม" ส่งเข้าบัญชีเดโมใน MT5 ได้ บัญชีเงินจริงถูกล็อกไว้')] : [])),
      el('h3', { textContent: 'เส้นที่วาด' }), el('ul', {}, finger ? li('เลือกเครื่องมือทางซ้าย · แตะเส้นเพื่อเลือก แล้วกด ลบ · ↶ ด้านบน = เลิกทำ') : li('เลือกเครื่องมือทางซ้าย · คลิกเส้นเพื่อเลือก · ', k('Delete'), ' = ลบ · ', k('Ctrl+Z'), ' = เลิกทำ')),
      el('p', {}, link('คู่มือเต็ม', guide('README.md')), ' · ', link('ปั้นต่อเอง', guide('docs/CUSTOM.md'))),
      info.web ? el('p', { className: 'tiny', textContent: 'มีรุ่นใหม่ จะมีแถบขึ้นด้านบนให้กดอัปเดต · อยากเปิดเหมือนแอป กดปุ่ม 📲 ติดตั้ง ด้านบน' }) : el('label', {}, auto, 'อัปเดตรุ่นใหม่ให้เองตอนเปิดโปรแกรม (ถ้าเปิดค้างไว้ จะมีแถบขึ้นให้กด)'),
      el('p', { className: 'tiny', textContent: `รุ่น ${info.version} · เครื่องมือดูกราฟเพื่อการศึกษา ไม่ใช่คำแนะนำการลงทุน` }));
    $('helpDlg').showModal();
  }
  async function init() {
    $('srcBtn').onclick = () => open(); $('demoFix').onclick = () => open(); $('helpBtn').onclick = () => get().then(help).catch(() => showError(OFF, 0, 'off'));
    try { await get(); } catch { return; }
    if (info.saved && !info.source) open(); // เปิดครั้งแรก
    else if (info.updated) { const t = $('toast'); t.textContent = `อัปเดตเป็นรุ่น ${info.updated.to} แล้ว ดูว่ามีอะไรใหม่ที่ปุ่ม "วิธีใช้"`; t.hidden = false; setTimeout(() => { t.hidden = true; }, 9000); }
    if (info.trouble) showError(`${info.trouble}${info.using === 'demo' ? ' · ตอนนี้แสดงราคาจำลองแทน' : ''}`, true, 'source'), notices.source.about = info.trouble;
    report();
  }
  const report = () => { const all = [...(info?.errors ?? []), ...new Set(customErrors.map(x => `indicator มีปัญหา: ${x}`))]; if (all.length) showError(all.slice(0, 3).join(' · '), false, 'custom'); };

  /* มีรุ่นใหม่: บอกแล้วให้ผู้ใช้กดเอง ไม่สลับให้กลางคัน */
  let offered = '';
  function offer(version, go = restart) {
    if (offered === version) return; offered = version;
    const bar = $('updateBar'), say = el('span', { textContent: `มีรุ่นใหม่${version === 'new' ? '' : ' ' + version} แล้ว` }), yes = el('button', { textContent: 'อัปเดตเลย' }), no = el('button', { textContent: 'ไว้ก่อน', onclick: () => { bar.hidden = true; chart.resize(); } });
    yes.onclick = () => { yes.hidden = no.hidden = true; go(say, () => { yes.hidden = no.hidden = false; }); };
    bar.replaceChildren(say, yes, no); bar.hidden = false; chart.resize();
  }
  async function restart(say, back) { // โปรแกรมในเครื่อง: ปิดตัวเอง อัปเดต แล้วเปิดใหม่ที่เดิม หน้านี้รอ
    say.textContent = 'กำลังอัปเดต หน้านี้จะกลับมาเอง ไม่ต้องปิด ...'; const was = info?.version;
    try { await post('restart', {}); } catch (e) { say.textContent = e instanceof TypeError ? OFF : e.message; return back(); }
    await new Promise(r => setTimeout(r, 1500));
    for (let i = 0; i < 180; i++) {
      const now = await fetch('/api/setup').then(r => r.json()).catch(() => null); if (now && now.version !== was) return location.reload();
      if (now) { say.textContent = 'ยังอัปเดตไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองใหม่'; return back(); }
      await new Promise(r => setTimeout(r, 1000));
    }
    say.textContent = 'อัปเดตนานผิดปกติ ปิดหน้าต่างโปรแกรมแล้วเปิดใหม่จากไอคอน';
  }
  return { init, open, enter, offer, report, get busy() { return busy; } };
})();
