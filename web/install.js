/* ติดตั้งเป็นแอป (เฉพาะรุ่นเว็บ): Android/คอม = กดแล้วติดตั้งเลย, iPhone และ browser ที่สั่งให้ไม่ได้ = บอกวิธีทีละขั้น */
const INSTALL = (() => {
  const ua = navigator.userAgent, ios = /iPhone|iPad|iPod/.test(ua) || /Macintosh/.test(ua) && navigator.maxTouchPoints > 1, phone = ios || /Android/.test(ua);
  const inside = /\bLine\/|FBAN|FBAV|FB_IAB|Instagram|TikTok|musical_ly/i.test(ua); // browser ในแอปแชต ติดตั้งไม่ได้
  const app = matchMedia('(display-mode: standalone)'), running = () => app.matches || navigator.standalone === true;
  const make = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  let ask = null, box;
  const btn = make('button', { id: 'installBtn', title: 'ติดตั้งลงหน้าจอเหมือนแอป', textContent: '📲 ติดตั้ง', hidden: true, onclick: go });
  document.getElementById('srcBtn').after(btn);
  const show = () => { btn.hidden = running() || !(ask || phone); };

  async function go() {
    if (!ask) return guide();
    const e = ask; ask = null; e.prompt();
    const { outcome } = await e.userChoice; if (outcome !== 'accepted') show();
  }
  function guide() {
    const li = (...x) => make('li', {}, ...x), b = t => make('b', { textContent: t });
    const steps = inside ? [li('กดเมนู ', b('⋯'), ' ของหน้านี้ แล้วเลือก ', b(ios ? 'เปิดใน Safari' : 'เปิดใน Chrome')), li('กดปุ่ม ', b('📲 ติดตั้ง'), ' อีกครั้งในนั้น')]
      : ios ? [li('กดปุ่ม ', b('แชร์'), ' (สี่เหลี่ยมมีลูกศรชี้ขึ้น)  ถ้าไม่เห็น ให้กด ', b('⋯'), ' ก่อน'), li('เลื่อนลงแล้วเลือก ', b('เพิ่มไปยังหน้าจอโฮม')), li('กด ', b('เพิ่ม'))]
        : [li('กดเมนู ', b('⋮'), ' ของ browser'), li('เลือก ', b('ติดตั้งแอป'), ' หรือ ', b('เพิ่มลงในหน้าจอหลัก'))];
    box ??= document.body.appendChild(make('dialog', { id: 'installDlg', onmousedown: e => e.target === box && box.close() }));
    box.replaceChildren(make('div', { className: 'dlgHead' }, make('b', { textContent: 'ติดตั้งลงหน้าจอ' }), make('button', { textContent: '✕', ariaLabel: 'ปิด', onclick: () => box.close() })),
      make('div', { className: 'insBody' }, make('img', { src: 'icon-192.png', alt: '', width: 72, height: 72 }), make('ol', {}, ...steps),
        ...(ios && !inside ? [make('p', { className: 'tiny', textContent: 'บน iPhone แอปที่ติดตั้งเก็บข้อมูลแยกจาก Safari เส้นที่วาดและพอร์ตจำลองจะเริ่มใหม่ในแอป' })] : [])));
    box.showModal();
  }
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); ask = e; show(); });
  addEventListener('appinstalled', () => { ask = null; btn.hidden = true; });
  app.addEventListener('change', show); show();
  return { go };
})();
