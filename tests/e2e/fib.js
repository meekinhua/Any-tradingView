// Fibonacci: สีหลัก/ปุ่มสีด่วน, พื้นระหว่างเส้น, ตั้งทีละระดับ, ไฮไลต์เส้นคนละชุดที่ทับกัน, undo, reload, เส้นรุ่นก่อน
require('./lib')('fib',async({p,ev,at,click,log,S})=>{
const wait=(ms=250)=>p.waitForTimeout(ms);let bad=0;const ok=(name,v,...x)=>{if(!v)bad++;log(v?'ok':'ผิด',name,...x)};
const px=hex=>ev(`(()=>{const c=[1,3,5].map(i=>parseInt('${hex}'.slice(i,i+2),16));let n=0;for(const x of chart.getDom('candle_pane').querySelectorAll('canvas')){const d=x.getContext('2d').getImageData(0,0,x.width||1,x.height||1).data;for(let i=0;i<d.length;i+=4)if(d[i+3]===255&&d[i]===c[0]&&d[i+1]===c[1]&&d[i+2]===c[2])n++}return n})()`);
const J=x=>JSON.stringify(x),D=(i=0)=>ev(`drawings()[${i}].extendData`),G=(i=0)=>ev(`chart.getOverlayById(drawings()[${i}].id).extendData`),lv=(f,v)=>f.levels.find(l=>l.v===v);
const row=v=>p.locator('#fibRows .fib').nth(v),color=(loc,c)=>loc.evaluate((e,c)=>{e.value=c;e.dispatchEvent(new Event('input',{bubbles:true}))},c),ci=(r,n)=>r.locator('[type=color]').nth(n);
// สีพื้น (ค่า alpha>0) บน canvas ของเส้นวาด กลางโซนระหว่างสองระดับ
const zone=(i,v0,v1)=>ev(`(()=>{const o=chart.getOverlayById(drawings()[${i}].id),[a,b]=o.points,y=chart.convertToPixel({value:b.value+(a.value-b.value)*${(v0+v1)/2}},{paneId:'candle_pane'}).y,c=[...chart.getDom('candle_pane').querySelectorAll('canvas')].map(x=>[...x.getContext('2d').getImageData(Math.round(x.width*.62),Math.round(y*x.height/x.clientHeight),1,1).data]);return c.map(q=>q.join()).join('|')})()`);
await ev("state.inds.slice().forEach(removeInd)");
await p.click('[data-tool=fibonacciLine]');await click(.2,.35);await click(.3,.55);await wait();
const base=await D();ok('13 ระดับ มี 5.854, สีหลักเดียว ยกเว้น 1.618 แดง',base.levels.length===13&&base.color===''&&base.levels.filter(l=>l.c).map(l=>l.v+l.c).join()==='1.618#ff0000'&&base.levels.at(-1).v===5.854);
ok('เห็นเส้นแดงและเส้นสีหลัก',await px('#ff0000')>300&&await px('#d1d4dc')>1500);await p.screenshot({path:S+'fib-default.png'});
const z=[await zone(0,.5,.618),await zone(0,1,1.272),await zone(0,1.272,1.618),await zone(0,1.618,2)];ok('พื้น 4 โซนสีไม่ซ้ำ',new Set(z).size===4);
ok('วาดเสร็จมีแถบสีทันที',await p.isVisible('#fibPick')&&await p.isVisible('#fibBtn'));
await p.locator('#fibPick .sw').nth(1).click();await wait();let d=await D();ok('กดสีครั้งเดียวเปลี่ยนทั้งชุด 1.618 ยังแดง',d.color==='#2979ff'&&lv(d,1.618).c==='#ff0000'&&await px('#2979ff')>1500&&await px('#ff0000')>300&&await px('#d1d4dc')===0);
ok('พื้นเปลี่ยนตามสี',await zone(0,.5,.618)!==z[0]);await p.keyboard.press('Control+z');await wait();ok('undo ครั้งเดียวกลับสีเดิม',(await D()).color===''&&J(await D())===J(await G()));
await click(.6,.55);await wait();await color(p.locator('#drawColor'),'#0a0bfe');await ev("$('drawColor').onchange()");await wait();ok('เลือกสีอื่นเองจากแถบ',(await D()).color==='#0a0bfe'&&await ev('state.pen.color')==='#2962ff');
const on=await zone(0,.5,.618);await p.click('#fillBtn');await wait();ok('ปุ่มพื้น ปิด',!(await D()).fill&&await zone(0,.5,.618)!==on);await p.click('#fillBtn');await wait();ok('ปุ่มพื้น เปิด',await zone(0,.5,.618)===on);
const before=J(await D());
await p.click('#fibBtn');await color(ci(row(4),0),'#0102fe');await color(ci(row(4),1),'#00ff00');await wait();ok('แก้สีเห็นสด',await px('#0102fe')>300);await p.screenshot({path:S+'fib-dlg.png'});
await p.locator('#fibMain .sw').nth(2).click();await wait();ok('สีหลักไม่ทับระดับที่ตั้งเอง',await px('#0102fe')>300&&await px('#ff0000')>300&&await px('#00c853')>1000);
await p.click('#fibDlg .dlgFoot [data-close]');await wait();ok('ยกเลิก = คืนเดิม',J(await D())===before&&J(await G())===before&&await px('#0102fe')===0);
await p.click('#fibBtn');await row(1).locator('[type=checkbox]').uncheck();await row(2).locator('button').click();await color(ci(row(3),0),'#0102fe');await color(ci(row(3),1),'#00ff00');
await p.click('#fibAdd');await p.keyboard.type('abc');await p.click('#fibDlg .primary');ok('ค่าผิดไม่ให้ผ่าน',await p.isVisible('#fibDlg')&&(await p.textContent('#fibErr')).length>5);
await p.locator('#fibRows .fib').last().locator('[type=text]').fill('-0.27');await p.click('#fibAdd');await p.fill('#fibTol','99');await p.click('#fibDlg .primary');ok('ระยะทับผิดไม่ให้ผ่าน',await p.isVisible('#fibDlg'));await p.fill('#fibTol','3');await p.click('#fibDlg .primary');await wait();
d=await D();ok('บันทึก: เพิ่ม -0.27, ปิด .236, ลบ .382, สีเส้น/พื้นของ .618',d.levels.length===13&&d.levels[0].v===-.27&&!d.levels[0].c&&!lv(d,.236).on&&!lv(d,.382)&&lv(d,.618).c==='#0102fe'&&lv(d,.618).f==='#00ff00'&&J(d)===J(await G()),J(d).slice(0,200));
const a=J(d);await p.keyboard.press('Control+z');await wait();ok('undo',J(await D())===before);await p.keyboard.press('Control+y');await wait();ok('redo',J(await D())===a);
await p.click('[data-tool=fibonacciLine]');await click(.6,.3);await click(.7,.4);await wait();ok('เส้นต่อไปใช้ชุดล่าสุด',J(await D(1))===a);await p.locator('#fibPick .sw').nth(3).click();await wait();ok('เปลี่ยนสีเฉพาะชุดที่เลือก',J(await D())===a&&(await D(1)).color==='#ff9100');
await ev("addInd('VOL')");await wait(300);const y=await ev("chart.convertToPixel({value:drawings()[1].points[1].value},{paneId:'candle_pane',absolute:true}).y"),bx=await p.locator('#chart').boundingBox();
await p.mouse.move(bx.x+bx.width*.75,bx.y+y,{steps:3});await wait(700);await p.mouse.dblclick(bx.x+bx.width*.75,bx.y+y);await wait();ok('ดับเบิลคลิกเปิดหน้าต่าง ไม่ขยาย pane',await p.isVisible('#fibDlg')&&!await ev('!!maxed'));
await p.click('#fibReset');await p.click('#fibDlg .primary');await wait();ok('คืนค่าเริ่มต้น',J(await D(1))===J(base));await p.selectOption('#drawSize','4');await wait();ok('ความหนาไม่กระทบสี',await ev("chart.getOverlayById(drawings()[1].id).styles.line.size")===4&&J(await D(1))===J(base));
await p.reload();await p.waitForFunction('ready');await wait(400);ok('จำหลัง reload',J(await D())===a&&J(await G())===a);
await p.click('[data-tf=M15]');await p.waitForFunction('ready');await wait(400);ok('สลับ TF',J(await G())===a);await p.click('[data-tf=H1]');await p.waitForFunction('ready');await wait(400);
// เส้นรุ่นก่อน: array สีเต็ม -> สีหลัก + 5.854, สีที่ตั้งเองไม่หาย
const old="[[0,'#787b86'],[.236,'#ab47bc'],[.382,'#123456'],[.5,'#4caf50'],[.618,'#089981'],[.786,'#00bcd4'],[1,'#787b86'],[1.272,'#5c6bc0'],[1.618,'#ff0000'],[2,'#2962ff'],[2.618,'#7e57c2'],[4.236,'#ffb300']].map(([v,c])=>({v,c,on:true}))";
ok('แปลงเส้นรุ่นก่อน',await ev(`(()=>{const f=FIB.of(${old});return f.levels.length===13&&f.levels.filter(l=>l.c).map(l=>l.v).join()==='0.382,1.618'&&FIB.of(undefined).levels.length===13&&FIB.of('x').levels.length===13})()`));
// กลุ่มที่ทับกัน (คำนวณ): A ลง 100->200 ; B ให้ 1.618 ตรงกับ 1.272 ของ A ; C คนละทิศ
const cl=(list,tol=.02)=>ev(`FIB.clusters(${J(list)}.map(([a,b],i)=>({id:'f'+i,a,b,x:i,f:FIB.make()})),${tol}).map(k=>[k.n,k.same,k.hits.map(q=>q.v).join('+'),+k.lo.toFixed(2)].join(' '))`);
const b1=1000+(872.8-1000)/1.618,one=await cl([[900,1000],[b1,1000]]);ok('ทับ 1.272+1.618',one.some(k=>k.startsWith('2 2 1.272+1.618')||k.startsWith('2 2 1.618+1.272')),J(one));
ok('ปลายสวิงเดียวกันไม่นับ',!(one.some(k=>/ (0|1)\+(0|1) /.test(k))));ok('ห่างเกินไม่นับ',(await cl([[900,1000],[800.7,901.3]],.0001)).length===0);
const opp=await cl([[900,1000],[872.8,800]]);ok('คนละทิศแยกได้',opp.some(k=>k.startsWith('2 1 ')),J(opp));
const three=await cl([[900,1000],[b1,1000],[872.8+30,872.8-200*0+130]]);log('3 ชุด',J(three));
// บนกราฟจริง: วาดให้ทับกัน แล้วดูแถบทอง + สดระหว่างลาก
await ev("(()=>{clearOverlays();state.drawings[state.symbol]=[];const L=chart.getDataList(),t=i=>L.at(i).timestamp,h=L.at(-1).close,f=(id,a,b,i,c)=>({id,name:'fibonacciLine',points:[{timestamp:t(i),value:a},{timestamp:t(i+15),value:b}],style:{color:'#2962ff',size:2},extendData:{...FIB.make(),color:c}});drawings().push(f('q1',h-10,h+20,-80,''),f('q2',h+20-38.16/1.618,h+20,-60,'#2979ff'));syncDrawings()})()");await wait(400);
const live=()=>ev("FIB.live().map(k=>k.same+':'+k.hits.map(q=>q.v).join('+'))");let k=await live();ok('ทับกันบนกราฟ',k.some(x=>x==='2:1.272+1.618'||x==='2:1.618+1.272'),J(k));ok('แถบทองเริ่มตรงที่ชุดหลังเริ่ม',await ev("FIB.live().every(k=>k.x===chart.getDataList().length-60)"));ok('เห็นแถบ/ป้ายทอง',await px('#ffc400')>200,await px('#ffc400'));await p.mouse.move(...at(.4,.02));await wait(300);await p.screenshot({path:S+'fib-cluster.png'});
const n0=k.length,vy=v=>ev(`chart.convertToPixel({value:${v}},{paneId:'candle_pane',absolute:true}).y`),q=await ev("drawings()[0].points.map(p=>p.value)"),bb=await p.locator('#chart').boundingBox(),Y=async v=>bb.y+await vy(q[1]+(q[0]-q[1])*v);
await p.click('[data-tool=fibonacciLine]');await p.mouse.move(bb.x+500,await Y(.382),{steps:2});await p.mouse.click(bb.x+500,await Y(.382));await p.mouse.move(bb.x+560,await Y(-.1),{steps:5});await wait();const mid=await live();ok('เห็นทับสดระหว่างลาก',await ev('!!activeDraw')&&J(mid)!==J(k),J(mid));await p.keyboard.press('Escape');await wait();ok('Esc แล้วกลับเดิม',J(await live())===J(k));
const vol=await ev("(()=>{const s=chart.getSize(state.inds.find(i=>i.name==='VOL').pane);return s.top+s.height/2})()");await p.click('[data-tool=fibonacciLine]');await p.mouse.move(bb.x+500,bb.y+vol,{steps:2});await p.mouse.click(bb.x+500,bb.y+vol);await p.mouse.move(bb.x+560,bb.y+vol-20,{steps:4});await wait();ok('Fib ในช่อง indicator ไม่เอามาเทียบ',await ev('!!activeDraw')&&J(await live())===J(k));await p.keyboard.press('Escape');await wait();
// ระยะเหลื่อม: เลื่อนแล้วเห็นผลทันที, ยกเลิก = คืน, ตกลง = จำ
const nk=async()=>(await live()).length,slide=v=>p.locator('#fibSlide').evaluate((e,v)=>{e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}))},v),open=()=>ev("openFib('q1')"),was=await nk();
await open();await slide(8);await wait();const wide=await nk();ok('เลื่อนกว้างขึ้น เจอเพิ่มทันที',wide>was&&(await p.textContent('#fibHits')).includes(wide)&&await p.inputValue('#fibTol')==='8',was,wide);await p.screenshot({path:S+'fib-slip.png'});
await slide(0);await wait();ok('0 = ปิด',await nk()===0&&await p.textContent('#fibHits')==='ปิดอยู่');await p.click('#fibDlg .dlgFoot [data-close]');await wait();ok('ยกเลิก = ค่าเดิม',await nk()===was&&await ev('fibTol()')===3);
await open();await slide(8);await p.click('#fibDlg .primary');await wait();ok('ตกลง = จำค่า',await nk()===wide&&await ev("JSON.parse(localStorage['any-tradingview']).fibSlip")===8);await open();await p.click('#fibReset');await p.click('#fibDlg .primary');await wait();ok('คืนค่าเริ่มต้น 3%',await ev('fibTol()')===3&&await nk()===was);
ok('ค่าที่ตั้งไว้ในรุ่นแรกไม่หาย (2 = ค่าเริ่มต้นเก่า)',await ev("(()=>{const s=state.fibSlip,r=[];delete state.fibSlip;for(const v of [2,5,undefined]){state.fibTol=v;r.push(fibTol())}delete state.fibTol;state.fibSlip=s;return r.join()})()")==='3,5,3');
await p.click('[data-act=hide]');await wait();ok('ซ่อนเส้น = ซ่อนแถบทอง',await px('#ffc400')===0);await p.click('[data-act=hide]');await wait();
await ev("deleteDrawing('q2')");await wait();ok('ลบชุดหนึ่ง แถบทองหาย',(await live()).length===0&&await px('#ffc400')===0);
await click(.02,.95);await p.click('[data-tool=segment]');await click(.4,.6);await click(.5,.7);await wait();ok('เส้นอื่นยังมีช่องสี ไม่มีปุ่ม Fib',await p.isVisible('#drawColor')&&await p.isHidden('#fibBtn')&&await p.isHidden('#fibPick')&&await p.isHidden('#fillBtn'));
await p.click('#themeBtn');await wait(400);await p.screenshot({path:S+'fib-light.png'});ok('ธีมสว่างใช้เส้นดำ',await px('#000000')>1000);
log('ผิดรวม (0)',bad);if(bad)process.exitCode=1})
