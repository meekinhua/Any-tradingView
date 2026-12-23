require('./lib')('watch',async({p,ev,log,S})=>{const wait=(t=200)=>p.waitForTimeout(t),ok=(n,v,x='')=>{log(v?'ok':'ผิด',n,v?'':x);if(!v)process.exitCode=1};
// ใส่ indicator ครั้งแรกต้องขึ้นเส้นทันที ไม่ต้องเปิดใหม่
await ev("state.inds.slice().forEach(removeInd)");
for(const [n,k] of [['EMA',3],['SMA',3]]){await p.click('#indBtn');await p.fill('#indInput',n.toLowerCase());await p.locator('#indList button',{hasText:n}).first().click();await wait(300);
 const r=await ev(`(()=>{const i=chart.getIndicatorByPaneId('candle_pane','${n}');return [i.figures.length,Object.keys(i.result.at(-1)).length].join()})()`);ok(n+' ขึ้นเส้นทันที',r===k+','+k,r)}
await p.screenshot({path:S+'ema.png'});await ev("editInd(state.inds.find(i=>i.name==='EMA'))");await p.fill('#setBody input','9, 21');await p.click('#setDlg .primary');ok('เปลี่ยนเหลือ 2 เส้น',await ev("chart.getIndicatorByPaneId('candle_pane','EMA').figures.length")===2);
await p.reload();await p.waitForFunction('ready');await wait(400);ok('เปิดใหม่ยังอยู่',await ev("chart.getIndicatorByPaneId('candle_pane','EMA').figures.length")===2);
// ลากเรียง
const list=()=>ev('state.watch.join()'),dom=()=>ev("[...document.querySelectorAll('.w')].map(r=>r.dataset.s).join()"),mid=async(i,s='')=>{const b=await p.locator(`.w >> nth=${i}`).locator(s||'b').boundingBox();return[b.x+b.width/2,b.y+b.height/2]};
if(await p.isHidden('#side'))await p.click('#sideBtn');const w=(await list()).split(','),sym=await ev('state.symbol'),move=(a,i,j)=>{a=a.slice();a.splice(j,0,...a.splice(i,1));return a.join()};
let [x,y]=await mid(0),[,y2]=await mid(4);await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x,y+20,{steps:4});await p.mouse.move(x,y2+4,{steps:12});await p.screenshot({path:S+'watch-drag.png'});await p.mouse.up();await wait();
ok('ลากลง 4 ช่อง',await list()===move(w,0,4)&&await dom()===await list(),await list());ok('ลากแล้วไม่เปลี่ยนกราฟ',await ev('state.symbol')===sym);
[x,y]=await mid(4);[,y2]=await mid(0);await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x,y2-30,{steps:12});await p.mouse.up();await wait();ok('ลากกลับขึ้นบนสุด',await list()===w.join(),await list());
[x,y]=await mid(1);await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x,y+90,{steps:8});await p.keyboard.press('Escape');await p.mouse.up();await wait();ok('Esc = ไม่ย้าย',await list()===w.join()&&await dom()===w.join());
await wait(350);await p.click('.w >> nth=2');ok('คลิกยังเปลี่ยนกราฟได้',await ev('state.symbol')===w[2]);await p.waitForFunction('ready');
await p.focus('.w >> nth=2');await p.keyboard.press('Alt+ArrowUp');ok('Alt+↑',await list()===move(w,2,1)&&await ev("document.activeElement.dataset.s")===w[2]);await p.keyboard.press('Alt+ArrowDown');ok('Alt+↓',await list()===w.join());
const c=await p.context().newCDPSession(p);await c.send('Emulation.setTouchEmulationEnabled',{enabled:true});const t=(type,q)=>c.send('Input.dispatchTouchEvent',{type,touchPoints:q?[{x:q[0],y:q[1]}]:[]});
const g=await mid(0,'.grip');[,y2]=await mid(2);await t('touchStart',g);for(let i=1;i<=8;i++){await t('touchMove',[g[0],g[1]+(y2+4-g[1])*i/8]);await wait(20)}await t('touchEnd');await wait();ok('นิ้วลากที่ ⠿',await list()===move(w,0,2),await list());await c.send('Emulation.setTouchEmulationEnabled',{enabled:false});
await p.reload();await p.waitForFunction('ready');ok('เปิดใหม่ลำดับยังอยู่',await list()===move(w,0,2)&&await dom()===await list());
// เพิ่ม/เอาออกหลายตัวรวดเดียว
if(await p.isHidden('#side'))await p.click('#sideBtn');const extra=await ev("symbols.map(s=>s.name).filter(n=>!state.watch.includes(n)).slice(0,1)");const pick=extra[0]??w[0],had=!extra[0];await p.click('#addBtn');await p.fill('#symInput',pick);await wait();
const row=p.locator('#symList button').first();await row.click();ok('หน้าต่างเปิดค้าง',await p.isVisible('#symDlg'));ok('กดครั้งแรก',(await list()).split(',').includes(pick)===!had);ok('มีเครื่องหมาย ✓',(await row.textContent()).includes('✓')===!had,await row.textContent());await row.click();ok('กดซ้ำ = กลับ',(await list()).split(',').includes(pick)===had);
await p.keyboard.press('Escape');await wait();ok('Esc ปิด',await p.isHidden('#symDlg'))})
