// เปิด server จริงไว้ก่อน แล้วรัน: node tests/subrooms-live.js
const D = {}; global.window = global; global.klinecharts = { registerIndicator: d => D[d.name] = d, registerOverlay() {} };
require('../app/static/indicators.js'); const check = require('./subrooms-check.js');
(async () => {
  for (const s of ['XAUUSDm', 'BTCUSDm', 'EURUSDm']) for (const tf of ['M5', 'M15', 'H1', 'H4']) {
    const b = await (await fetch(`${process.env.URL || 'http://127.0.0.1:8790'}/api/bars?symbol=${s}&tf=${tf}&count=3000`)).json();
    console.log(s, tf, check(D.MEEKSTORSI.calc(b, D.MEEKSTORSI)));
  }
})();
