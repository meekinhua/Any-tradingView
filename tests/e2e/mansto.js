require('./lib')('mansto',async({p,ev,log,S})=>{
const one="state.inds.find(i=>i.name==='MEEKSTORSI')",get=`chart.getIndicatorByPaneId(${one}.pane,'MEEKSTORSI')`,open=()=>ev(`editInd(${one})`),f=n=>p.locator('#setBody input').nth(n),ok=()=>p.click('#setDlg .primary');
// นับ pixel สีทึบของพื้น STO/RSI ใน pane นี้ เทียบกับว่าข้อมูลบนจอเลยระดับจริงไหม
const px=()=>ev(`(()=>{let s=0,r=0;for(const x of chart.getDom(${one}.pane).querySelectorAll('canvas')){const d=x.getContext('2d').getImageData(0,0,x.width||1,x.height||1).data;for(let i=0;i<d.length;i+=4)if(d[i+3]===255){if(d[i]===76&&d[i+1]===175&&d[i+2]===80)s++;if(d[i]===244&&d[i+1]===67&&d[i+2]===54)r++}}return JSON.stringify({sto:s,rsi:r})})()`);
await ev("state.inds.slice().forEach(removeInd);addInd('MEEKSTORSI')");await p.waitForTimeout(400);
log('params (9,3,3,80,20,14,70,30)',await ev(get+'.calcParams.join()'));
log('same as TA (true true)',await ev(`JSON.stringify(TA.stoch(chart.getDataList(),9,3,3).at(-1).k)===JSON.stringify(${get}.result.at(-1).k)`),await ev(`TA.rsi(chart.getDataList().map(b=>b.close),14).at(-1)===${get}.result.at(-1).rsi`));
// ห้อง: เทียบกับ state machine ที่ลอกบรรทัดต่อบรรทัดจาก Pine
log('rooms diff vs Pine (0)',await ev(`(()=>{const R=${get}.result,v=R.map(r=>r.rsi);const run=(en,le,op)=>{let inC=false,left=false,saw=false,n=0;return v.map((x,i)=>{const p=v[i-1];if(p===undefined||x===undefined)return 0;if(inC&&op(p,x))saw=true;if(en(p,x)){if(!inC){inC=true;left=false;saw=false;n++}else if(left&&saw){left=false;saw=false;n++}else if(left&&!saw)left=false}if(inC&&le(p,x))left=true;return n})};
const xo=l=>(p,x)=>p<=l&&x>l,xu=l=>(p,x)=>p>=l&&x<l;const a=run(xu(30),xo(30),xo(70)),b=run(xo(70),xu(70),xu(30));return R.filter((r,i)=>r.os!==a[i]||r.ob!==b[i]).length+' ห้อง '+a.at(-1)+'/'+b.at(-1)})()`));
// ห้องย่อย: หาห้อง STO ทั้งหมดก่อน แล้วให้แต่ละห้องเป็นของห้อง RSI เดียว เทียบทั้งจำนวนและห้ามนับซ้ำ (เคยนับซ้ำที่ท้ายห้อง)
const shot=async()=>(await ev(`chart.getDom(${one}.pane,'main').querySelector('canvas').toDataURL()`)),q0=await shot();
log('ห้องย่อยปิดไว้ก่อน (true)',await ev(`!${one}.opts?.rooms&&${get}.minValue===-3`));await open();await p.check('#setBody input[type=checkbox]');await ok();await p.waitForTimeout(300);log('เปิดห้องย่อยที่ ⚙ (true)',await ev(`${one}.opts.rooms===true&&${get}.minValue===-16`)&&await shot()!==q0);
log('sub-room ผิด (0)',await ev('('+require('../subrooms-check.js')+`)(${get}.result)`));
await p.screenshot({path:S+'mansto-near.png'});await ev("chart.setBarSpace(4)");await p.waitForTimeout(200);log('fill (มากกว่า 0 ทั้งคู่)',await px());await p.screenshot({path:S+'mansto.png'});
await ev('chart.setBarSpace(1)');await p.waitForTimeout(200);await p.screenshot({path:S+'mansto-far.png'});await ev('chart.setBarSpace(4)');
await p.click('#themeBtn');await p.waitForTimeout(200);await p.screenshot({path:S+'mansto-light.png'});await p.click('#themeBtn');
await open();log('fields',await ev("[...document.querySelectorAll('#setBody label')].map(l=>l.textContent).join(' | ')"));
await f(3).fill('15');await ok();log('err',await p.textContent('#setErr'));await p.screenshot({path:S+'mansto-set.png'});
for(const [i,v] of [[3,99.9],[4,.1],[6,99.9],[7,.1]])await f(i).fill(''+v);await ok();await p.waitForTimeout(300);log('fill at 99.9/0.1 (0,0)',await px());
await open();for(const [i,v] of [[3,75.5],[4,25],[6,65],[7,35]])await f(i).fill(''+v);await p.evaluate(()=>{const n=[...document.querySelectorAll('#setBody label')].find(l=>l.textContent.includes('พื้น STO')).querySelector('input');n.value='#ffff00'});await ok();
await p.reload();await p.waitForFunction('ready');await p.waitForTimeout(400);log('after reload',await ev(get+'.calcParams.join()'),await ev(`JSON.stringify(${get}.extendData)`));
await ev(`${one}.params=[9,9,3,80,20];save()`);await p.reload();await p.waitForFunction('ready');log('old saved (9,9,3,80,20,14,70,30)',await ev(get+'.calcParams.join()'))})
