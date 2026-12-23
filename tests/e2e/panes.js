// จัดลำดับช่อง indicator: ▲ ▼, ลาก ⠿, จำหลัง reload
require('./lib')('panes',async({p,ev,box,log,S})=>{
const wait=()=>p.waitForTimeout(250);let bad=0;const ok=(name,v,...x)=>{if(!v)bad++;log(v?'ok':'ผิด',name,...x)};
// ลำดับจริงบนจอ (ตาม top) + ความสูง
const now=()=>ev("state.inds.filter(i=>i.pane!=='candle_pane').map(i=>({n:i.name,h:Math.round(chart.getSize(i.pane).height),t:chart.getSize(i.pane).top})).sort((a,b)=>a.t-b.t).map(x=>x.n+x.h).join()");
const names=async()=>(await now()).replace(/\d+(?=,|$)/g,'');
await ev("state.inds.slice().forEach(removeInd);['EMA','VOL','RSI_W','MEEKSTORSI','ATR'].forEach(addInd)");await wait();
await ev("chart.setPaneOptions({id:state.inds.find(i=>i.name==='RSI_W').pane,height:77})");
await ev("(()=>{const i=state.inds.find(i=>i.name==='RSI_W');i.params=[21];i.colors={rsi:'#00ff01'};chart.overrideIndicator({name:i.name,calcParams:[21],...indColors(i)},i.pane)})()");await wait();
const start=await now(),price=await ev("chart.getSize('candle_pane').height");log('เริ่ม',start);
const over=async n=>{const s=await ev(`(()=>{const s=chart.getSize(${n?`state.inds.find(i=>i.name==='${n}').pane`:"'candle_pane'"});return {top:s.top,height:s.height}})()`);await p.mouse.move(box.x+300,box.y+s.top+s.height/2,{steps:3});return s};
await over();ok('กราฟราคาไม่มีปุ่มย้าย',await p.locator('#upBtn').isHidden()&&await p.locator('#maxBtn').isVisible());
await over('VOL');ok('ช่องแรกขึ้นไม่ได้',await p.locator('#upBtn').isDisabled());await over('ATR');ok('ช่องสุดท้ายลงไม่ได้',await p.locator('#downBtn').isDisabled());
await over('MEEKSTORSI');await p.screenshot({path:S+'panes.png'});await p.click('#upBtn');await wait();ok('▲ MEEKSTORSI',await names()==='VOL,MEEKSTORSI,RSI_W,ATR',await now());
ok('แถบปุ่มตามช่องที่ย้าย',await ev("$('maxBtn').dataset.pane===state.inds.find(i=>i.name==='MEEKSTORSI').pane&&Math.abs(parseFloat($('paneBar').style.top)-chart.getSize($('maxBtn').dataset.pane).top-6)<1"));
await p.click('#upBtn');await wait();ok('▲ อีกครั้ง',await names()==='MEEKSTORSI,VOL,RSI_W,ATR');
await p.click('#downBtn');await wait();await p.click('#downBtn');await wait();ok('▼▼ กลับที่เดิม ความสูงเท่าเดิม',await now()===start,await now());
ok('กราฟราคาสูงเท่าเดิม',await ev("chart.getSize('candle_pane').height")===price);
const grab=async n=>{await over(n);const b=await p.locator('#gripBtn').boundingBox();await p.mouse.move(b.x+10,b.y+10);await p.mouse.down()};
const mid=async(n,f)=>{const s=await ev(`(()=>{const s=chart.getSize(state.inds.find(i=>i.name==='${n}').pane);return s.top+s.height*${f}})()`);await p.mouse.move(box.x+300,box.y+s,{steps:6})};
await grab('ATR');await mid('VOL',.2);ok('เห็นเส้นจุดวาง',await p.locator('#dropLine').isVisible());await p.screenshot({path:S+'panes-drag.png'});await p.mouse.up();await wait();ok('ลาก ATR ขึ้นบนสุด',await names()==='ATR,VOL,RSI_W,MEEKSTORSI',await now());
await grab('ATR');await mid('MEEKSTORSI',.9);await p.mouse.up();await wait();ok('ลากลงล่างสุด',await now()===start);
await grab('VOL');await mid('MEEKSTORSI',.9);await p.keyboard.press('Escape');await p.mouse.up();await wait();ok('Esc ยกเลิก',await now()===start&&await p.locator('#dropLine').isHidden());
await grab('VOL');await p.mouse.up();await wait();ok('กดไม่ลาก = ไม่ย้าย',await now()===start);
await grab('RSI_W');await mid('MEEKSTORSI',.9);await p.mouse.up();await wait();const moved=await now();
ok('ค่า/สี RSI ตามไป',await ev("(()=>{const i=state.inds.find(i=>i.name==='RSI_W'),x=chart.getIndicatorByPaneId(i.pane,'RSI_W');return x.calcParams[0]===21&&x.extendData.rsi==='#00ff01'&&x.result.length===chart.getDataList().length})()"),moved);
await over('RSI_W');await p.click('#maxBtn');await wait();ok('ขยายแล้วซ่อนปุ่มย้าย',await p.locator('#upBtn').isHidden());await p.keyboard.press('Escape');await wait();ok('ขยายแล้วคืนลำดับเดิม',await now()===moved);
await p.reload();await p.waitForFunction('ready');await wait();ok('จำหลัง reload',await names()==='VOL,MEEKSTORSI,RSI_W,ATR',await now());
await ev("removeInd(state.inds.find(i=>i.name==='MEEKSTORSI'))");await wait();ok('ลบช่องกลาง',await names()==='VOL,RSI_W,ATR');
log('ผิดรวม (0)',bad);if(bad)process.exitCode=1})
