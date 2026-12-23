// ตัวอย่างที่ 1: เส้นวาดทับบนราคา  (อยากเลิกใช้: ลบไฟล์นี้ หรือเติม _ หน้าชื่อไฟล์)
addIndicator({
  name: 'donchian', label: 'Donchian', desc: 'ตัวอย่าง: ราคาสูงสุด/ต่ำสุดย้อนหลัง N แท่ง',
  main: true, // true = วาดบนกราฟราคา, false = แยกเป็นช่องล่าง
  params: [{ label: 'จำนวนแท่ง', value: 20 }],
  lines: [{ key: 'up', title: 'สูงสุด', color: '#26a69a' }, { key: 'dn', title: 'ต่ำสุด', color: '#ef5350' }],
  calc: (bars, [n]) => bars.map((_, i) => {
    if (i < n) return {};                    // แท่งยังไม่พอ: ไม่วาด
    const past = bars.slice(i - n, i);       // ไม่รวมแท่งปัจจุบัน จึงไม่เปลี่ยนย้อนหลัง
    return { up: Math.max(...past.map(b => b.high)), dn: Math.min(...past.map(b => b.low)) };
  }),
});
