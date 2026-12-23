require('./lib')('edit',async({p,ev,click,log,S})=>{
const n='drawings().length',wait=ms=>p.waitForTimeout(ms),sum=async()=>JSON.parse(await ev(`JSON.stringify(drawings())`));
await p.click('[data-tool=segment]');await click(.2,.45);await click(.5,.2);
await p.click('[data-tool=horizontalStraightLine]');await click(.4,.42);
log('count (2)',await ev(n));
await p.keyboard.press('Control+z');log('undo (1)',await ev(n),'overlays (1)',await ev('drawings().filter(d=>chart.getOverlayById(d.id)).length'));
await p.keyboard.press('Control+y');log('redo (2)',await ev(n));
await click(.55,.42);log('drawBar visible',await p.isVisible('#drawBar'));
await p.evaluate(()=>{const c=document.getElementById('drawColor');c.value='#ff0000';c.dispatchEvent(new Event('change'))});await p.selectOption('#drawSize','4');
const s=(await sum())[1];log('style',JSON.stringify(s.style),'on chart',await ev(`JSON.stringify(chart.getOverlayById('${s.id}').styles.line)`));
await p.keyboard.press('Control+z');await p.keyboard.press('Control+z');log('undo style (blue/2)',JSON.stringify((await sum())[1].style));
await p.keyboard.press('Control+y');await p.keyboard.press('Control+y');
await p.reload();await p.waitForFunction('ready');await wait(400);log('style after reload',await ev(`JSON.stringify(chart.getOverlayById('${s.id}').styles.line)`));
p.on('dialog',x=>x.accept());await p.click('[data-act=trash]');log('trash (0)',await ev(n));await p.click('#undoBtn');log('undo trash (2)',await ev(n));
await p.click('[data-tool=fibonacciLine]');await click(.2,.5);await click(.3,.4);
await ev("addInd('STOCH')");await ev("addInd('CCI')");
for(const i of ['EMA','CCI']){await ev(`editInd(state.inds.find(i=>i.name==='${i}'))`);await p.evaluate(()=>{document.querySelector('#setBody input[type=color]').value='#00ff00'});await p.click('#setDlg .primary')}
await wait(300);log('ind colors',await ev("JSON.stringify(state.inds.filter(i=>i.colors).map(i=>[i.name,Object.values(i.colors)[0]]))"),'stoch',await ev("JSON.stringify(state.inds.find(i=>i.name==='STOCH').params)"));
await p.waitForFunction('state.offset!=null');for(const z of ['th','utc','server']){await p.selectOption('#tz',z);await wait(300);log(z,await ev('chart.getTimezone()'),await p.textContent('#clock'))}
await p.selectOption('#tz','th');await wait(300);log('countdown',await p.textContent('#countdown'),await p.isVisible('#countdown'));await p.screenshot({path:S+'edit.png'});
await p.click('[data-tf=D1]');await p.waitForFunction('ready');log('D1 tz (Etc/UTC)',await ev('chart.getTimezone()'));
await p.selectOption('#moreTf','H2');await p.waitForFunction('ready');log('H2 step (7200000)',await ev('chart.getDataList().at(-1).timestamp-chart.getDataList().at(-2).timestamp'));
await p.reload();await p.waitForFunction('ready');await wait(400);log('ind colors after reload',await ev("JSON.stringify(state.inds.filter(i=>i.colors).map(i=>chart.getIndicatorByPaneId(i.pane,i.name)).map(i=>[i.name,i.extendData?.v0??i.styles?.lines?.[0].color]))"))})
