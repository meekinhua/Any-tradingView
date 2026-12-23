// ตรวจห้องย่อยของ MeekSTO ด้วยวิธีนับอิสระจาก indicators.js (ใช้ทั้งใน e2e และ subrooms-live.js)
module.exports = R => {
  const k = R.map(r => r.k), out = [];
  for (const [key, g, nk, inZ, opp] of [['os', 'osG', 'osN', x => x < 20, x => x > 80], ['ob', 'obG', 'obN', x => x > 80, x => x < 20]]) {
    // ห้อง STO = [เริ่ม, แท่งที่ไปถึงฝั่งตรงข้าม)
    const sto = []; let free = true;
    for (let i = 1; i < k.length; i++) {
      if (k[i - 1] === undefined) continue;
      if (opp(k[i]) && !opp(k[i - 1])) { if (sto.length && !sto.at(-1).end) sto.at(-1).end = i; free = true; }
      if (inZ(k[i]) && !inZ(k[i - 1]) && free) { sto.push({ at: i, end: 0 }); free = false; }
    }
    const starts = R.map((r, i) => i && r[key] && r[key] !== R[i - 1][key] ? i : 0).filter(Boolean), want = {}, owner = [];
    for (const s of sto) {
      const lead = starts.find(x => x >= s.at && (!s.end || x < s.end)); // RSI ขึ้นห้องใหม่ระหว่างห้อง STO นี้
      const room = R[lead ?? s.at][key]; owner.push(room); if (room) want[room] = (want[room] ?? 0) + 1;
    }
    const got = {}, boxes = []; R.forEach((r, i) => { if (r[g]) { got[r[g]] = Math.max(got[r[g]] ?? 0, r[nk]); if (!i || r[g] !== R[i - 1][g] || r[nk] !== R[i - 1][nk]) boxes.push(i); } });
    const rooms = Object.keys(got), bad = rooms.filter(r => got[r] !== Math.max(1, want[r] ?? 0));
    out.push(`${key.toUpperCase()} ผิด ${bad.length}/${rooms.length} ห้อง RSI, ช่อง ${boxes.length} = ห้อง STO ${owner.filter(Boolean).length} [${rooms.map(r => got[r])}]`);
  }
  return out.join(' | ');
};
