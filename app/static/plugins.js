'use strict';
/* จุดเสียบของเสริม (custom/plugins/ชื่อ/): ของเสริมฟังเหตุการณ์จากตรงนี้ ไม่ต้องแก้หรือทับฟังก์ชันของโปรแกรม อัปเดตแล้วจึงยังใช้ได้
   ANY.on(เหตุการณ์, fn)  start = กราฟพร้อม, leave({ time }) = กำลังเปลี่ยนตัวที่ดู/TF/เวลา ให้ทิ้งของเก่า, bars = แท่งชุดใหม่ขึ้นแล้ว, price = แท่งล่าสุดขยับ,
                            time = Replay เดินไปข้างหน้า, hide(ซ่อนอยู่ไหม) = กดซ่อนเส้น, added(ชื่อ) = ใส่ตัวชี้วัด, tick = ทุก 250 ms, key(e) = กดปุ่ม คืน true ถ้ารับไปแล้ว
   ANY.pipe(ชื่อ, fn)       แก้ค่าก่อนโปรแกรมใช้: fibIds, fibSets, fibClusters
   ANY.indicator(def, item) ตัวชี้วัดแบบเต็มของ KLineChart (วาดเองได้)   ANY.strip(...ของ) แถบเครื่องมือใต้แถบบน */
const ANY = (() => {
  const ears = {}, pipes = {}, add = (box, name, fn) => { (box[name] ??= []).push(fn); return () => { box[name] = box[name].filter(f => f !== fn); }; };
  const told = new Set(), oops = (what, e) => { console.warn('plugin', what, e); const t = `ของเสริม (${what}): ${e.message}`; if (told.has(t)) return; told.add(t); customErrors.push(t); if (typeof SETUP !== 'undefined') SETUP.report(); };
  return {
    api: 1, on: (name, fn) => add(ears, name, fn), pipe: (name, fn) => add(pipes, name, fn),
    emit(name, ...a) { let hit = false; for (const fn of ears[name] ?? []) try { if (fn(...a) === true) hit = true; } catch (e) { oops(name, e); } return hit; }, // ของเสริมตัวเดียวพังไม่ให้กราฟหยุด
    run(name, value) { for (const fn of pipes[name] ?? []) try { value = fn(value) ?? value; } catch (e) { oops(name, e); } return value; },
    indicator({ fills, ...def }, item) {
      klinecharts.registerIndicator(def); if (fills) addFills(def.name, fills);
      if (item) INDICATORS.splice(item.first ? 0 : INDICATORS.length, 0, { params: [], ...item, name: def.name, own: true });
    },
    strip(...kids) { const s = document.getElementById('plugBar'); s.append(...kids); s.hidden = false; return s; },
  };
})();
