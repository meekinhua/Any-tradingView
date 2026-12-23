// ตัวอย่างที่ 2: ช่องแยกด้านล่าง ใช้สูตรสำเร็จจาก TA (rsi, ema, sma, atr, macd, stoch, supertrend, vwap)
addIndicator({
  name: 'rsiMa', label: 'RSI + EMA', desc: 'ตัวอย่าง: RSI กับเส้นเฉลี่ยของ RSI',
  params: [{ label: 'RSI', value: 14 }, { label: 'EMA', value: 9 }],
  levels: [70, 30], min: 0, max: 100, digits: 2,
  lines: [{ key: 'rsi', title: 'RSI', color: '#7e57c2' }, { key: 'ma', title: 'EMA', color: '#ff6d00' }],
  calc: (bars, [len, n], TA) => {
    const rsi = TA.rsi(bars.map(b => b.close), len), ma = TA.ema(rsi, n);
    return bars.map((_, i) => ({ rsi: rsi[i], ma: ma[i] }));
  },
});
