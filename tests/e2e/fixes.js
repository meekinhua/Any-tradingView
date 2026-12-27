// จุดที่เคยพัง: เส้นในช่อง indicator, สองแท็บ, แป้นไทย, หาไม่เจอ, จอมือถือแนวนอน, แถบอัปเดต, โปรแกรมปิดกลางคัน
require('./lib')('fixes', async ({ p, ev, box, log }) => {
  const ok = (name, yes, more = '') => log(yes ? 'ผ่าน' : 'ผิด', name, more), wait = ms => p.waitForTimeout(ms);
  // เส้นในช่อง indicator ต้องอยู่ช่องเดิมหลังโหลดใหม่ และหายไปพร้อมช่อง
  const pane = await ev('subPanes()[0]'), s = await ev(`(({top,height})=>({top,height}))(chart.getSize('${pane}'))`), y = box.y + s.top + s.height / 2, x = box.x + box.width * .4;
  await ev("startDraw('segment')"); await p.mouse.move(x, y, { steps: 3 }); await p.mouse.click(x, y); await wait(80); await p.mouse.move(x + 120, y - 10, { steps: 3 }); await p.mouse.click(x + 120, y - 10); await wait(200);
  const id = await ev('drawings().at(-1)?.id'); ok('จำช่องของเส้น', await ev('drawings().at(-1)?.pane') === pane);
  await p.reload(); await p.waitForFunction('ready'); await wait(300);
  ok('โหลดใหม่เส้นอยู่ช่องเดิม', await ev(`chart.getOverlayById('${id}')?.paneId`) === pane, await ev(`chart.getOverlayById('${id}')?.paneId`));
  // จุดกลางแท่งล่าสุดของ TF ใหญ่ ต้องอยู่แท่งล่าสุด (เคยเลื่อนซ้ายหนึ่งแท่ง) และแค่คลิกเวลาต้องไม่เปลี่ยน
  const tf0 = await ev('state.tf'), go = async t => { await ev(`setTf('${t}')`); await p.waitForFunction(t => ready && state.tf === t && chart.getDataList().length > 50, t); await wait(500); };
  await go('D1'); await ev(`(()=>{const L=chart.getDataList(),b=L.at(-1);edit(()=>{drawings().push({id:'lastbar',name:'segment',points:[{timestamp:L.at(-12).timestamp,value:b.close},{timestamp:b.timestamp+36e5,value:b.close}]})});syncDrawings()})()`); await wait(300);
  const at = () => ev(`(()=>{const L=chart.getDataList(),o=chart.getOverlayById('lastbar'),q=o.points[1],x=k=>chart.convertToPixel(k,{paneId:'candle_pane'}).x;return x({timestamp:q.timestamp,dataIndex:q.dataIndex,value:q.value})-x({dataIndex:L.length-1,value:q.value})})()`), time = () => ev("(()=>{const q=drawings().find(d=>d.id==='lastbar').points[1].timestamp;return q-chart.getDataList().at(-1).timestamp})()");
  ok('จุดกลางแท่งล่าสุดอยู่แท่งล่าสุด', await at() === 0, await at());
  const mid = await ev(`(()=>{const q=chart.getOverlayById('lastbar').points,c=q.map(k=>chart.convertToPixel({timestamp:k.timestamp,value:k.value},{paneId:'candle_pane'}));return {x:(c[0].x+c[1].x)/2,y:c[0].y}})()`);
  await p.mouse.click(box.x + mid.x, box.y + mid.y); await wait(300); ok('คลิกโดนเส้น เวลาเดิม', await ev('selected') === 'lastbar' && await time() === 36e5, await ev('selected') + ' ' + await time());
  await ev("deleteDrawing('lastbar')"); await go(tf0);
  // สองแท็บ
  const [b] = await Promise.all([p.waitForEvent('popup'), ev('void window.open(location.href)')]); await b.waitForLoadState(); await b.waitForFunction("typeof ready !== 'undefined' && ready");
  const line = (q, n, v) => q.evaluate(([n, v]) => edit(() => { drawings().push({ id: n, name: 'horizontalStraightLine', points: [{ value: v }] }); }), [n, v]);
  const price = await ev('chart.getDataList().at(-1).close'); await line(b, 'dB', price); await wait(300); await line(p, 'dA', price * 1.001); await wait(300);
  const kept = await ev(`JSON.parse(localStorage.getItem(KEY)).drawings[state.symbol].map(d=>d.id).join()`); ok('สองแท็บเส้นไม่หาย', /dB/.test(kept) && /dA/.test(kept), kept);
  ok('แท็บนี้เห็นเส้นจากอีกแท็บ', await ev("!!chart.getOverlayById('dB')")); await b.close();
  await ev(`removeInd(state.inds.find(i=>i.pane==='${pane}'))`); ok('เอาช่องออกเส้นไปด้วย', !await ev(`drawings().some(d=>d.id==='${id}')||!!chart.getOverlayById('${id}')`));
  await ev("addInd('MEEKSTORSI')"); await wait(200);
  // แป้นไทยและหาไม่เจอ
  await ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'ป',code:'KeyX',bubbles:true}))"); ok('แป้นไทยเปิดช่องค้นหา', await ev("$('symDlg').open&&$('symInput').value") === 'X');
  await p.fill('#symInput', 'ปฟี'); ok('แปลงแป้นไทย', /XAU/.test(await p.innerText('#symList')), (await p.innerText('#symList')).slice(0, 20));
  await p.fill('#symInput', 'PTT'); ok('หาไม่เจอมีทางไปต่อ', /ดูแหล่งราคาอื่น/.test(await p.innerText('#symList'))); await p.click('#symList .big'); ok('ไปหน้าแหล่งราคา', await p.waitForFunction("$('srcDlg').open").then(() => true, () => false)); await ev("$('srcDlg').close()");
  await p.click('#indBtn'); ok('ตัวหลักอยู่บนสุด', /^MeekinhuaStockMandayStoRSI/.test(await p.innerText('#indList button'))); await ev("$('indDlg').close()");
  // lot
  if (!await p.isVisible('#tradeBar')) await p.click('#barBtn'); await p.waitForFunction('TRADE.specs[state.symbol]'); const lot = async v => { await p.fill('#lot', v); await p.press('#lot', 'Enter'); await wait(60); return p.inputValue('#lot'); };
  { ok('0,05 = 0.05', await lot('0,05') === '0.05'); await lot('1,000'); ok('1,000 ไม่ใช่ 1', await p.inputValue('#lot') !== '1', await p.inputValue('#lot')); await lot('0.01'); await p.click('#buyBtn'); await wait(150); ok('บอกว่า lot นี้แปลว่ากี่เงิน', /ราคาขยับ/.test(await p.innerText('#tUnit')), await p.innerText('#tUnit')); await p.keyboard.press('Escape'); await p.click('#barBtn'); }
  // มือถือแนวนอน เปิดพอร์ต
  await p.setViewportSize({ width: 844, height: 390 }); await wait(400); const h = () => ev("chart.getSize('candle_pane').height"); ok('แนวนอนกราฟราคายังดูได้', await h() >= 90, await h());
  if (!await ev('state.trade.open')) await p.click('#dockBtn'); await wait(400); await p.screenshot({ path: __dirname + '/out/fixes-land.png' }); ok('แนวนอนเปิดพอร์ตกราฟไม่หาย', await ev("$('stage').clientHeight") >= 130 && await h() >= 50, await ev("$('stage').clientHeight") + ' ' + await h());
  await p.click('#dockBtn'); await p.setViewportSize({ width: 1440, height: 850 }); await wait(400);
  // แถบอัปเดต
  await ev("SETUP.offer('9.9.9',()=>{window.pressed=1})"); ok('แถบอัปเดต', /9\.9\.9/.test(await p.innerText('#updateBar'))); await p.click('#updateBar button'); ok('กดแล้วทำงาน', await ev('window.pressed') === 1); await ev("$('updateBar').hidden=true");
  // หลายเรื่องพร้อมกันไม่ลบกัน
  await ev("showError('ก',true,'source');showError('ข')"); await ev("showError('')"); ok('ข้อความเตือนไม่ลบกัน', await ev("$('errorBar').textContent.startsWith('ก')")); await ev("showError('',0,'source')"); ok('หายครบ', await ev("$('errorBar').hidden"));
  if (!p.url().includes('nosw')) { await p.route('**/api/**', r => r.abort()); await ev('load()'); await wait(300); const t = await p.innerText('#errorBar'); ok('โปรแกรมปิด บอกเป็นไทย', /โปรแกรมปิดอยู่/.test(t), t.slice(0, 40)); await p.unroute('**/api/**'); }
});
