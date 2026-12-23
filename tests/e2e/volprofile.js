// Fixed Range Volume Profile: สูตร, วาด, แท่งละเอียด, สลับ TF, ลากขอบ, ตั้งค่า, undo, reload, ลากกราฟ, ช่วงที่ยังวิ่งอยู่
require('./lib')('volprofile',async({p,ev,at,click,log,S})=>{
const wait=(ms=250)=>p.waitForTimeout(ms);let bad=0;const ok=(name,v,...x)=>{if(!v)bad++;log(v?'ok':'ผิด',name,...x)},J=JSON.stringify;
const D=(i=0)=>ev(`drawings()[${i}]`),G=(i=0)=>ev(`(()=>{const g=VPROF.get(chart.getOverlayById(drawings()[${i}].id));return g&&{fine:g.fine,i0:g.i0,i1:g.i1,total:Math.round(g.p.total),rows:g.p.all.length,poc:g.p.poc,vah:g.p.vah,val:g.p.val,lo:g.p.lo,hi:g.p.hi,in:g.p.all.slice(g.p.a,g.p.b+1).reduce((s,v)=>s+v,0)/g.p.total}})()`);
const fine=async(i=0)=>{await p.waitForFunction(i=>VPROF.get(chart.getOverlayById(drawings()[i].id))?.fine,i);return G(i)};
const px=hex=>ev(`(()=>{const c=[1,3,5].map(i=>parseInt('${hex}'.slice(i,i+2),16));let n=0;for(const x of chart.getDom('candle_pane').querySelectorAll('canvas')){const d=x.getContext('2d').getImageData(0,0,x.width||1,x.height||1).data;for(let i=0;i<d.length;i+=4)if(d[i+3]>60&&Math.abs(d[i]-c[0])<4&&Math.abs(d[i+1]-c[1])<4&&Math.abs(d[i+2]-c[2])<4)n++}return n})()`);
// ---------- สูตร ----------
const V=(bars,rows,va=70,tick=0)=>ev(`TA.volumeProfile(${J(bars.map(([open,high,low,close,volume])=>({open,high,low,close,volume})))},${rows},${va},${tick})`);
let v=await V([[0,10,0,10,100],[8,8,6,6,60]],10);
ok('กระจายตามสัดส่วนราคา',Math.abs(v.up[0]-10)<1e-9&&Math.abs(v.dn[6]-30)<1e-9&&Math.abs(v.dn[7]-30)<1e-9&&v.dn[5]===0&&Math.abs(v.total-160)<1e-9);
ok('POC = แถวที่มากสุด',v.iPoc===6&&Math.abs(v.poc-6.5)<1e-9||v.iPoc===7,v.poc);
v=await V([1,2,5,9,20,8,6,1,1].map((q,i)=>[i+.1,i+.9,i+.1,i+.9,q]).concat([[0,0,0,0,0],[9,9,9,9,0]]),9);
ok('Value Area 70% ขยายฝั่งที่มากกว่าก่อน',v.iPoc===4&&v.a===3&&v.b===6&&Math.abs(v.val-3)<1e-9&&Math.abs(v.vah-7)<1e-9,v.a,v.b); // 20+9+8 = 37 ยังไม่ถึง 37.1 จึงต้องเอาแถวถัดไป (6) ด้วย
v=await V([[5,5,5,5,7]],24);ok('แท่งราคาเดียวไม่พัง',v.total===7&&v.poc>=5&&v.poc<=6);ok('ไม่มีแท่ง/ไม่มีวอลุ่ม = ไม่วาด',await V([],24)===null&&await V([[1,2,1,2,0]],24)===null);
ok('แถวไม่เล็กกว่าราคาขยับขั้นต่ำ',(await V([[1,1.05,1,1.05,9]],24,70,.01)).all.length===5);
// ---------- วาด ----------
await ev("state.inds.slice().forEach(removeInd)");await wait();
await p.click('[data-tool=volumeProfile]');await click(.35,.4);await p.mouse.move(...at(.6,.5),{steps:4});await wait(60);
ok('เห็นสดระหว่างวาด',await ev('!!activeDraw')&&await px('#0097a7')+await px('#d81b60')>0||await ev("!!VPROF.get(chart.getOverlayById(activeDraw.id))"));await click(.6,.5);await wait();
let g=await fine();const d0=await D();ok('วาดเสร็จ ใช้แท่งละเอียดกว่ากราฟ',['M1','M2','M3','M5'].includes(g.fine)&&g.rows===24,J(g));
ok('Value Area ≥ 70% และ POC อยู่ในนั้น',g.in>=.7&&g.in<.85&&g.poc>g.val&&g.poc<g.vah);
const own=await ev("(()=>{const o=chart.getOverlayById(drawings()[0].id),r=vpRange(o),g=VPROF.get(o),L=chart.getDataList().filter(b=>b.timestamp>=r.t0&&b.timestamp<r.t1);return [g.i1-g.i0+1===L.length,g.p.lo>0&&r.t1>r.t0,Math.min(...L.map(b=>b.low)),Math.max(...L.map(b=>b.high))]})()");ok('ช่วงตรงกับแท่งบนกราฟ',own[0]&&own[1],J(own));
const bars=await ev("vpCache.get(vpRange(drawings()[0]).key).bars.length"),r=await ev("vpRange(drawings()[0])"),ms=await ev(`TF['${g.fine}'][1]`);ok('แท่งละเอียดครบทั้งช่วง ไม่เกินช่วง',bars===(r.t1-r.t0)/ms&&bars<=5000,bars);
ok('แถบตั้งค่าขึ้นทันที ไม่มีช่องสีเส้น',await p.isVisible('#vpOpts')&&await p.isHidden('#drawColor')&&await p.isHidden('#fibBtn'));await p.mouse.move(...at(.9,.9));await wait();await p.screenshot({path:S+'vp.png'});
// ---------- ตั้งค่า ----------
await p.selectOption('#vpRows','100');await wait();g=await G();ok('เปลี่ยนจำนวนแถว',g.rows===100&&(await D()).extendData.rows===100);
await p.click('#vpExt');await p.click('#vpSplit');await wait();let e=(await D()).extendData;ok('ยืดเส้น / รวมสี',e.ext&&!e.split&&await p.getAttribute('#vpExt','aria-pressed')==='true'&&await p.getAttribute('#vpSplit','aria-pressed')==='false');await p.screenshot({path:S+'vp-ext.png'});
await p.keyboard.press('Control+z');await p.keyboard.press('Control+z');await p.keyboard.press('Control+z');await wait();ok('undo ครบทุกขั้น',J(await D())===J(d0));
const hit=async(i=0)=>ev(`(()=>{const o=chart.getOverlayById(drawings()[${i}].id),g=VPROF.get(o),b=$('chart').getBoundingClientRect(),c=chart.convertToPixel({dataIndex:g.i0,value:g.p.poc},{paneId:'candle_pane',absolute:true}),q=chart.convertToPixel({dataIndex:g.i1,value:g.p.poc},{paneId:'candle_pane',absolute:true});return {x:b.left+c.x+6,y:b.top+c.y,x1:b.left+q.x}})()`);
let h=await hit();await p.mouse.move(h.x,h.y,{steps:3});await wait(700);await p.mouse.dblclick(h.x,h.y);await wait();ok('ดับเบิลคลิก = หน้าต่างตั้งค่า ไม่ขยายช่อง',await p.isVisible('#setDlg')&&!await ev('!!maxed'));
const inp=n=>p.locator('#setBody input').nth(n);await inp(0).fill('1');await p.click('#setDlg .primary');ok('ค่าผิดไม่ให้ผ่าน',await p.isVisible('#setDlg'));await inp(0).fill('60');await inp(1).fill('50');await inp(2).fill('80');await inp(3).evaluate(x=>{x.value='#00ff00'});await p.click('#setDlg .primary');await wait();
g=await G();e=(await D()).extendData;ok('บันทึก: 60 แถว, VA 50%, กว้าง 80%, สี',g.rows===60&&g.in>=.5&&g.in<.6&&e.width===80&&e.up==='#00ff00'&&await p.inputValue('#vpRows')==='60',J(g));await p.keyboard.press('Control+z');await wait();
// ---------- TF อื่น, reload ----------
g=await G();for(const t of ['M15','H4','D1']){await p.click(`[data-tf=${t}]`);await p.waitForFunction(t=>ready&&state.tf===t,t);await wait(400);const q=await ev('!!chart.getOverlayById(drawings()[0].id)')?await fine():null;ok('สลับไป '+t+' โปรไฟล์เท่าเดิม',q&&q.total===g.total&&q.poc===g.poc&&q.fine===g.fine&&J(await D())===J(d0),J(q));if(t==='D1')await p.screenshot({path:S+'vp-d1.png'})}
await p.click('[data-tf=H1]');await p.waitForFunction("ready&&state.tf==='H1'");await wait(400);
await p.reload();await p.waitForFunction('ready');await wait(400);const q=await fine();ok('จำหลัง reload',J(await D())===J(d0)&&q.total===g.total&&q.poc===g.poc);
// ---------- ลากขอบ / ลากกราฟ ----------
const pts=()=>ev(`(()=>{const b=$('chart').getBoundingClientRect(),o=chart.getOverlayById(drawings()[0].id);return chart.convertToPixel(o.points,{paneId:'candle_pane',absolute:true}).map(c=>[b.left+c.x,b.top+c.y])})()`);
h=await hit();await p.mouse.click(h.x,h.y);await wait();ok('คลิกแท่งวอลุ่ม = เลือก',await p.isVisible('#vpOpts'));
let c=await pts();const drag=async(a,dx)=>{await p.mouse.move(...a,{steps:3});await p.mouse.down();await p.mouse.move(a[0]+dx,a[1],{steps:6});await p.mouse.up();await wait()};
await drag(c[1],80);let d1=await D();g=await fine();ok('ลากขอบขวา: ช่วงยาวขึ้น ขอบซ้ายอยู่เดิม',d1.points[1].timestamp>d0.points[1].timestamp&&d1.points[0].timestamp===d0.points[0].timestamp&&g.total>q.total,g.total);
const range=()=>ev('JSON.stringify(chart.getVisibleRange())'),r0=await range(),mid=await ev(`(()=>{const g=VPROF.get(chart.getOverlayById(drawings()[0].id)),b=$('chart').getBoundingClientRect(),c=chart.convertToPixel({dataIndex:Math.round(g.i0+(g.i1-g.i0)*.75),value:g.p.lo+g.p.step*1.5},{paneId:'candle_pane',absolute:true});return [b.left+c.x,b.top+c.y]})()`);
await drag(mid,60);ok('ลากพื้นที่ว่างในโปรไฟล์ = เลื่อนกราฟ โปรไฟล์อยู่ที่เดิม',await range()!==r0&&J(await D())===J(d1));
await p.click('[data-tf=M15]');await p.waitForFunction("ready&&state.tf==='M15'");await wait(400);await ev("chart.scrollToTimestamp(drawings()[0].points[1].timestamp+36e5*6)");await wait();const end=await ev('vpRange(drawings()[0]).t1');
await ev("chart.zoomAtCoordinate(.35)");await ev("chart.scrollToTimestamp(drawings()[0].points[1].timestamp+36e5*6)");await wait();h=await hit();await p.mouse.click(h.x,h.y);await wait();c=await pts();await drag(c[0],30);let d2=await D();ok('ลากขอบซ้ายบน 15m: ปลายขวาอยู่เวลาเดิม',d2.extendData.tf==='M15'&&d2.points[0].timestamp>d1.points[0].timestamp&&await ev('vpRange(drawings()[0]).t1')===end,J(d2.points),end);
await p.keyboard.press('Control+z');await wait();ok('undo การลาก',J(await D())===J(d1));await p.click('[data-tf=H1]');await p.waitForFunction("ready&&state.tf==='H1'");await wait(400);
// ---------- ช่วงที่คลุมแท่งล่าสุด ----------
await ev("(()=>{const L=chart.getDataList(),t=i=>L.at(i).timestamp;drawings().push({id:'vlive',name:'volumeProfile',points:[{timestamp:t(-20),value:L.at(-20).close},{timestamp:t(-1)+36e5*5,value:L.at(-1).close}],extendData:{...VPROF.make(),tf:'H1'}});syncDrawings();chart.scrollToRealTime()})()");
await wait(400);const a=await fine(1);ok('คลุมเลยแท่งล่าสุด',a.i1===await ev('chart.getDataList().length-1'),J(a));const n0=await ev("vpCache.get(vpRange(drawings()[1]).key).bars.at(-1)");await wait(11000);const n1=await ev("vpCache.get(vpRange(drawings()[1]).key).bars.at(-1)");ok('อัปเดตตามราคาที่วิ่ง',J(n0)!==J(n1));
await ev("(()=>{const L=chart.getDataList(),t=i=>L.at(i).timestamp;drawings().push({id:'vtoday',name:'volumeProfile',points:[{timestamp:t(-60),value:L.at(-60).close},{timestamp:t(-2),value:L.at(-2).close}],extendData:{...VPROF.make(),tf:'H1'}});syncDrawings()})()");
const keys=()=>ev("JSON.stringify([1,2].map(i=>vpRange(chart.getOverlayById(drawings()[i].id)).key))"),k0=await keys(),t0=await fine(2);for(const t of ['H4','D1','W1','M15']){await p.click(`[data-tf=${t}]`);await p.waitForFunction(t=>ready&&state.tf===t,t);await wait(400);const k=await keys(),q=await fine(2);ok('จบในแท่งล่าสุด/อนาคต ดูบน '+t+' ช่วงเท่าเดิม',k===k0&&q.total===t0.total&&q.poc===t0.poc&&q.fine===t0.fine,J([q.i0,q.i1]))}
await p.click('[data-tf=H1]');await p.waitForFunction("ready&&state.tf==='H1'");await wait(400);await ev("deleteDrawing('vtoday')");
await p.mouse.move(...at(.1,.9));await wait();await p.screenshot({path:S+'vp-live.png'});await p.click('#themeBtn');await wait(400);await p.screenshot({path:S+'vp-light.png'});
// ---------- โหลดแท่งละเอียดไม่ได้ ----------
if(!await ev("typeof WEB!=='undefined'")){await p.route('**/api/bars*tf=M1&*',x=>x.fulfill({json:[]}));await ev('vpCache.clear();chart.overrideOverlay({id:drawings()[0].id,extendData:{...drawings()[0].extendData}})');const alt=await fine();ok('ไม่มี M1 = ใช้ TF ถัดไป',alt.fine==='M2',alt.fine);await p.unroute('**/api/bars*tf=M1&*')}
await p.click('[data-act=hide]');await wait();ok('ซ่อนได้',await px('#a020f0')===0);await p.click('[data-act=hide]');await wait();ok('แสดงคืน',await px('#a020f0')>50);
await ev("deleteDrawing('vlive')");h=await hit();await p.mouse.click(h.x,h.y);await wait();await p.keyboard.press('Delete');await wait();ok('ลบ',await ev('drawings().length')===0&&await p.isHidden('#drawBar'));
await p.click('[data-tool=segment]');await click(.4,.6);await click(.5,.7);await wait();ok('เส้นอื่นไม่มีปุ่มของ Volume Profile',await p.isVisible('#drawColor')&&await p.isHidden('#vpOpts'));
log('ผิดรวม (0)',bad);if(bad)process.exitCode=1})
