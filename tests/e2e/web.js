// รุ่นเว็บ: เปิดลิงก์ใช้ได้เลย ราคาจริงจากหลายแหล่ง, CSV, พอร์ตจำลอง, เปิดได้ตอนไม่มีเน็ต (URL = ที่วางไฟล์จาก tools/build_web.py)
const fs=require('fs');require('./lib')('setup',async({p,ev,log,S})=>{let bad=0;const ok=(n,v,...x)=>{if(!v)bad++;log(v?'ok':'ผิด',n,...x)},wait=(ms=400)=>p.waitForTimeout(ms),base=new URL(process.env.URL);
const hosts=new Set();p.on('request',r=>{const u=new URL(r.url());if(/^http/.test(u.protocol)&&u.host!==base.host)hosts.add(u.host)});
const go=async name=>{if(!await p.isVisible('#srcDlg'))await p.click('#srcBtn');await wait(200);await Promise.all([p.waitForNavigation({timeout:20000}),p.click(`.pick:has-text("${name}")`)]);await p.waitForFunction('ready',null,{timeout:20000});await wait(1500)};
const moves=async()=>{const c='JSON.stringify(chart.getDataList().at(-1))',a=await ev(c);for(let i=0;i<25;i++){await wait(800);if(await ev(c)!==a)return true}return false};
const bars='chart.getDataList().length',good="(()=>{const d=chart.getDataList();return d.every((b,i)=>b.high>=Math.max(b.open,b.close)&&b.low<=Math.min(b.open,b.close)&&(!i||b.timestamp>d[i-1].timestamp))})()";
ok('เปิดลิงก์แล้วเห็นทองทันที',await ev('state.symbol')==='XAUUSDT'&&await ev(bars)>500&&await ev(good),await ev(bars));await p.screenshot({path:S+'web-1.png'});
ok('มีตัวชี้วัดตัวเดียว',await ev("state.inds.map(i=>i.name).join()")==='MEEKSTORSI');
if(await p.isVisible('#srcDlg'))await p.keyboard.press('Escape');
ok('ทองขยับสด',await moves());
for(const tf of ['M1','M2','M10','H1','D1','W1','MN1']){await ev(`setTf('${tf}')`).catch(()=>ev(`document.querySelector('[data-tf="${tf}"]').click()`));await wait(1800);ok('ทอง '+tf,await ev('state.tf')===tf&&await ev(bars)>5&&await ev(good),await ev(bars))}
await go('ย้อนหลังยาว');ok('Binance Spot',await ev('state.symbol')==='BTCUSDT'&&await ev(good)&&await moves(),await ev(bars));
await go('Bitkub');ok('Bitkub เงินบาท',await ev('state.symbol')==='BTC_THB'&&await ev(bars)>100&&await ev(good)&&await ev('chart.getDataList().at(-1).close')>1e5,await ev(bars));
const rows=['time,open,high,low,close,volume'];for(let i=0;i<900;i++){const x=100+10*Math.sin(i/30);rows.push(`${new Date(17e11+i*3e5).toISOString().slice(0,16).replace('T',' ')},${x},${x+1},${x-1},${(x+.5).toFixed(2)},5`)}fs.writeFileSync(S+'TEST_M5.csv',rows.join('\n'));fs.writeFileSync(S+'bad.csv','a,b\n1,2');
await p.click('#srcBtn');await wait(200);await p.click('.pick:has-text("CSV")');await wait(200);await p.setInputFiles('#srcBody input[type=file]',S+'bad.csv');await wait();ok('CSV ผิดรูปแบบ: บอกเหตุผล',/หัวตาราง/.test(await p.textContent('#srcErr')),await p.textContent('#srcErr'));
await Promise.all([p.waitForNavigation(),p.setInputFiles('#srcBody input[type=file]',S+'TEST_M5.csv')]);await p.waitForFunction('ready');await wait();ok('CSV ของตัวเอง',await ev('state.symbol')==='TEST'&&await ev('state.tf')==='M5'&&await ev(bars)===900,await ev('state.tf+" "+chart.getDataList().length'));
await go('Futures');ok('กลับมาทอง จำของเดิม',await ev('state.symbol')==='XAUUSDT');
const api=(path,body)=>ev(`fetch('/api/${path}',${body?`{method:'POST',headers:{'x-chart':'1'},body:${JSON.stringify(JSON.stringify(body))}}`:'undefined'}).then(async r=>({ok:r.ok,...await r.json()}))`),lot={mode:'paper',symbol:'XAUUSDT',side:'buy',volume:10};
const a=await api('trade/order',{...lot,key:'k1'}),b=await api('trade/order',{...lot,key:'k1'});let t=await api('trade');ok('ซื้อพอร์ตจำลอง กดซ้ำไม่ซ้อน',a.ok&&a.id===b.id&&t.positions.length===1&&Math.abs(t.equity-1e4)<50,t.equity);
ok('SL ผิดฝั่งถูกปฏิเสธ',/SL ต้องต่ำกว่า/.test((await api('trade/order',{...lot,key:'k2',sl:1e6})).detail));ok('โหมด MT5 ไม่มีบนเว็บ',!(await api('trade/order',{...lot,mode:'mt5',key:'k3'})).ok);
await p.reload();await p.waitForFunction('ready');ok('พอร์ตอยู่ครบหลังรีเฟรช',(await api('trade')).positions.length===1);await api('trade/close',{mode:'paper',key:'k4',id:a.id});t=await api('trade');ok('ปิดไม้',t.positions.length===0&&(await ev("fetch('/api/trade/history').then(r=>r.json())")).length===1,t.balance);
await p.click('#helpBtn');await wait();ok('วิธีใช้ของรุ่นเว็บ',/กดปุ่ม 📲 ติดตั้ง/.test(await p.textContent('#helpBody'))&&!/MT5 เดโม/.test(await p.textContent('#helpBody')));await p.screenshot({path:S+'web-help.png'});await p.keyboard.press('Escape');
await p.click('#srcBtn');await wait();await p.screenshot({path:S+'web-src.png'});await p.keyboard.press('Escape');
await p.setViewportSize({width:390,height:780});await wait();ok('มือถือไม่ล้นจอ',await ev('document.documentElement.scrollWidth<=innerWidth'));await p.screenshot({path:S+'web-390.png'});
ok('ติดต่อเฉพาะต้นทางราคา',[...hosts].every(h=>/(^|\.)(binance\.vision|binance\.com|bitkub\.com)$/.test(h)),[...hosts].join());
await p.evaluate(()=>navigator.serviceWorker.ready.then(()=>1));await wait(500);await p.context().setOffline(true);await p.goto(base.href.split('?')[0]+'?source=demo');await p.waitForFunction('ready');await wait();ok('ไม่มีเน็ตก็เปิดได้',await ev(bars)>500&&await p.isVisible('#demoBar'));await p.context().setOffline(false);
log('รวม',bad+' ผิด')});
