require('./lib')('max',async({p,ev,box,log,S})=>{
const wait=()=>p.waitForTimeout(250),H=()=>ev("JSON.stringify(['candle_pane',...subPanes()].map(id=>Math.round(chart.getSize(id).height)))");
await ev("addInd('MEEKSTORSI')");await wait();const before=await H();log('ก่อน',before);
const over=async i=>{const s=JSON.parse(await ev(`JSON.stringify(chart.getSize(['candle_pane',...subPanes()][${i}]))`));await p.mouse.move(box.x+400,box.y+s.top+s.height/2,{steps:3});return s};
const n=await ev('subPanes().length');let bad=0;
for(let i=0;i<=n;i++){await over(i);await p.click('#maxBtn');await wait();const h=JSON.parse(await H());const ok=h[i]>600&&h.every((x,j)=>j===i||x<=1);if(!ok)bad++;log('ขยาย pane',i,ok,JSON.stringify(h));if(i===n)await p.screenshot({path:S+'max.png'});if(i===0)await p.screenshot({path:S+'max0.png'});await p.click('#maxBtn');await wait();if(await H()!==before){bad++;log('คืนไม่ตรง',await H())}}
log('ปุ่ม ผิด (0)',bad);
const dbl=async i=>{const s=await over(i);await p.mouse.dblclick(box.x+400,box.y+s.top+s.height/2);await wait()};
await dbl(n);log('dblclick ขยาย (true)',await ev('!!maxed'));await p.setViewportSize({width:1100,height:600});await wait();log('ย่อหน้าต่างแล้วยังเต็ม',await H());await p.setViewportSize({width:1440,height:850});await wait();
await p.keyboard.press('Escape');await wait();log('Esc คืนตรง (true)',await H()===before);
await dbl(n);await dbl(0);log('dblclick คืน (true)',await H()===before);
await dbl(1);await ev("addInd('ATR')");await wait();log('เพิ่มตอนขยาย คืนก่อน',await H());await dbl(2);await ev('removeInd(state.inds.at(-1))');await wait();log('ลบตอนขยาย (เท่าเดิม)',await H()===before);
await p.click('[data-tool=segment]');await p.mouse.move(box.x+400,box.y+80);await p.mouse.click(box.x+400,box.y+80);await p.mouse.click(box.x+408,box.y+82);await p.waitForTimeout(300);log('วาดเร็วไม่ขยาย (false)',await ev('!!maxed'))})
