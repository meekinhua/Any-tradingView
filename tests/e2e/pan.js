// ลากกราฟแล้วเมาส์พ้นช่องราคา ต้องเลื่อนต่อ; ปล่อยเส้นนอกช่องต้องบันทึกตรงกับที่เห็น (patch ใน klinecharts.min.js)
// OLD=<ไฟล์ library เดิม> = ใช้ตัวเก่าเทียบ ต้องตก
require('./lib')('pan',async({p,ev,box,log,S})=>{let bad=0;const ok=(n,c,...a)=>{if(!c)bad++;log(c?'ok':'FAIL',n,...a)};
if(process.env.OLD){await p.route('**/klinecharts.min.js*',r=>r.fulfill({path:process.env.OLD,contentType:'text/javascript'}));await p.reload();await p.waitForFunction('ready')}
await ev("addInd('MEEKSTORSI')");await p.waitForTimeout(700);const H=await ev("chart.getSize('candle_pane').height"),x=box.x+box.width*.45,y=box.y+H*.6;
const pos=()=>ev("chart.convertToPixel({dataIndex:chart.getDataList().length-60},{paneId:'candle_pane'}).x"),drag=async(dx,dy)=>{const a=await pos();await p.mouse.move(x,y);await p.mouse.down();for(let i=1;i<=8;i++)await p.mouse.move(x+dx*i/8,y+dy*i/8);const c=await pos();await p.mouse.up();return Math.round(c-a)};
for(const zoom of [0,8]){await p.mouse.move(x,y);for(let i=0;i<zoom;i++){await p.mouse.wheel(0,-200);await p.waitForTimeout(25)}
for(const [n,dy] of [['ตรง',0],['ลงช่องล่าง',H*.4+60],['พ้นขอบบน',-H*.6-40]]){const r=await drag(160,dy),l=await drag(-160,dy);ok(`ซูม ${zoom} ลาก${n}`,Math.abs(r-160)<=2&&Math.abs(l+160)<=2,r,l)}}
// ภาพต้องขยับจริง ทั้งตอนลากและตอนราคาวิ่ง (วัดพิกเซล ไม่ใช่ช่วงแท่ง)
const look=async(n,id)=>{const s=await ev(`(({top,height})=>({top,height}))(chart.getSize('${id}'))`),X=box.x+box.width*.45,Y=box.y+s.top+s.height*.6,clip={x:box.x+340,y:box.y+s.top+80,width:box.width-520,height:s.height-100};
await p.mouse.move(box.x+4,box.y+4);await p.waitForTimeout(200);const a=await p.screenshot({clip});await p.mouse.move(X,Y);await p.mouse.down();for(let i=1;i<=6;i++)await p.mouse.move(X+20*i,Y);await p.mouse.up();await p.mouse.move(box.x+4,box.y+4);await p.waitForTimeout(300);const b=await p.screenshot({clip});ok(`${n}: ลากแล้วภาพขยับ`,!a.equals(b));
await ev('chart.scrollToRealTime()');await p.waitForTimeout(300);const drawn=await p.evaluate(async i=>{const c=chart.getDom(i,'main').querySelector('canvas'),f=()=>new Promise(requestAnimationFrame),b={...chart.getDataList().at(-1)};await f();await f();const l=c.toDataURL();
for(let n=0;n<3;n++){chart.updateData({...b,high:b.high*1.01,close:b.close*1.01});await f()}return c.toDataURL()!==l},id);ok(`${n}: ราคาใหม่ถูกวาด`,drawn)};
const sub=await ev('subPanes().at(-1)'),mid=async id=>{const s=await ev(`(({top,height})=>({top,height}))(chart.getSize('${id}'))`);return[box.x+box.width*.45,box.y+s.top+s.height*.6]};
await look('ปกติ','candle_pane');
for(const [n,id] of [['ดับเบิลคลิกช่องราคา','candle_pane'],['ดับเบิลคลิก MeekSTO',sub]]){await p.mouse.dblclick(...await mid(id));await p.waitForTimeout(400);ok(n+': ขยายแล้ว',await ev('maxed?.id')===id);await look(n,id);if(id==='candle_pane')await p.screenshot({path:S+'pan-max.png'});await p.keyboard.press('Escape');await p.waitForTimeout(400)}
await p.mouse.move(...await mid('candle_pane'));await p.waitForTimeout(150);await p.click('#maxBtn');await p.waitForTimeout(400);await look('ปุ่ม ⛶','candle_pane');await p.setViewportSize({width:1200,height:700});await p.waitForTimeout(500);await look('⛶ แล้วย่อหน้าต่าง','candle_pane');await p.setViewportSize({width:1440,height:850});await p.keyboard.press('Escape');await p.waitForTimeout(500);await look('คืนขนาดแล้ว','candle_pane');
await p.waitForTimeout(1500);/* รอราคาจริงทับแท่งที่ดันขึ้น 1% ข้างบน ไม่งั้นแกนขยับหลังคลิก */await p.click('[data-tool=horizontalStraightLine]');await p.mouse.click(x,y);await p.waitForTimeout(300);const v=()=>ev('drawings()[0].points[0].value'),v0=await v();
await p.mouse.move(x+90,y);await p.waitForTimeout(100);await p.mouse.down();await p.mouse.move(x+90,y-30,{steps:4});await p.mouse.move(x+90,box.y+H+50,{steps:6});await p.mouse.up();await p.waitForTimeout(300);const v1=await v(),shown=await ev('chart.getOverlayById(drawings()[0].id).points[0].value');
ok('ปล่อยเส้นนอกช่อง บันทึกตรงกับที่เห็น',v1!==v0&&Math.abs(v1-shown)<1e-6,v0,v1,shown);
await p.mouse.move(x,box.y+H*.25);const q=await pos();await p.mouse.down();await p.mouse.move(x+80,box.y+H*.25,{steps:5});const q2=await pos();await p.mouse.up();ok('หลังปล่อยนอกช่อง ลากกราฟได้',Math.abs(q2-q-80)<=2,Math.round(q2-q));
await p.screenshot({path:S+'pan.png'});log('ผิดรวม (0)',bad);if(bad)process.exitCode=1})
