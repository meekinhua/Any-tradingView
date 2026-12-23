require('./lib')('draw',async({p,ev,at,click,log,S})=>{
await p.click('[data-tool=segment]');await click(.2,.45);await click(.92,.12);
await p.click('[data-tool=horizontalStraightLine]');await click(.4,.42);
await p.click('[data-tool=riskReward]');await click(.6,.3);await click(.75,.18);await click(.76,.36);
await p.click('[data-tool=rectangle]');await click(.3,.2);await click(.4,.3);
await p.click('[data-tool=measure]');await click(.45,.4);await click(.55,.25);
await p.click('[data-tool=fibonacciLine]');await click(.05,.4);await click(.1,.2);
await p.click('[data-tool=note]');await p.fill('#setBody :is(input,textarea)','ทดสอบ');await p.click('#setDlg .primary');await click(.15,.1);
const D='JSON.stringify(drawings())';const d=await ev(D);log('count (7)',await ev('drawings().length'),d.slice(0,330));
await p.screenshot({path:S+'1.png'});
const px="(()=>{const o=chart.getOverlayById(drawings()[0].id);return JSON.stringify(chart.convertToPixel(o.points,{paneId:'candle_pane'}))})()";const a=await ev(px);
await p.reload();await p.waitForFunction('ready');await p.waitForTimeout(600);
log('persist',d===await ev(D),'overlays (7)',await ev('drawings().filter(d=>chart.getOverlayById(d.id)).length'),a,await ev(px));
for(const t of ['M5','D1','H1']){await p.click(`[data-tf=${t}]`);await p.waitForFunction('ready');await p.waitForTimeout(300);log(t,await ev('chart.getDataList().length'),'ov',await ev('drawings().filter(d=>chart.getOverlayById(d.id)).length'),'unchanged',d===await ev(D))}
await click(.45,.42);log('sel',await ev('selected'));await p.keyboard.press('Delete');log('after delete (6)',await ev('drawings().length'));
await p.click('[data-act=hide]');log('visible',await ev('drawings().some(d=>chart.getOverlayById(d.id).visible)'));
p.on('dialog',x=>x.accept());await p.click('[data-act=trash]');log('trash (0)',await ev('drawings().length'));
await p.click('[data-tool=segment]');await click(.3,.3);await p.keyboard.press('Escape');log('esc',await ev('activeDraw===null&&drawings().length===0'))})
