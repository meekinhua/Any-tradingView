require('./lib')('ind',async({p,ev,box,log,S})=>{
for(const n of await ev('INDICATORS.map(d=>d.name)'))await ev(`addInd('${n}');document.querySelectorAll('dialog[open]').forEach(d=>d.close())`);
await p.waitForTimeout(500);log('all',await ev('state.inds.length'),await ev(`JSON.stringify(state.inds.filter(i=>{const r=chart.getIndicatorByPaneId(i.pane,i.name)?.result;return !r||!Object.values(r.at(-1)).some(Number.isFinite)}).map(i=>i.name))`));
await ev("state.inds.slice().forEach(i=>i.name!=='EMA'&&removeInd(i))");
await ev("editInd(state.inds[0])");await p.fill('#setBody input','9, x');await p.click('#setDlg .primary');log('err',await p.textContent('#setErr'));
await p.fill('#setBody input','9, 21');await p.click('#setDlg .primary');log(await ev('JSON.stringify(state.inds)'));
let icon=false;for(let x=90;x<200&&!icon;x+=5){await p.mouse.move(box.x+x,box.y+92);await p.mouse.click(box.x+x,box.y+92);await p.waitForTimeout(40);icon=await p.isVisible('#setDlg')}log('gear works',icon);if(icon)await p.keyboard.press('Escape');
await p.keyboard.press('e');await p.waitForTimeout(100);await p.keyboard.type('uru');await p.screenshot({path:S+'3.png'});await p.keyboard.press('Enter');await p.waitForFunction('ready');log(await ev('state.symbol'));
await p.click('#themeBtn');await p.selectOption('#chartType','area');await p.waitForTimeout(300);await p.screenshot({path:S+'4.png'});
log(await ev(`(()=>{const c=[44.34,44.09,44.15,43.61,44.33,44.83,45.10,45.42,45.84,46.08,45.89,46.03,45.61,46.28,46.28,46.00];return TA.rsi(c,14).slice(-2).map(x=>x.toFixed(2)).join()+' ema '+TA.ema([1,2,3,4,5],3).join()})()`))})
