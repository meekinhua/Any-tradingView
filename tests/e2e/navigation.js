require('./lib')('nav',async({p,ev,at,log})=>{await p.click('[data-tf=M15]');await p.waitForFunction('ready');
const c='JSON.stringify(chart.getDataList().at(-1))';const a=await ev(c);await p.waitForTimeout(3000);log('live moved',a!==await ev(c));
await ev('chart.scrollToDataIndex(5)');await p.waitForTimeout(200);await p.mouse.move(...at(.4,.3));await p.mouse.down();await p.mouse.move(...at(.8,.3),{steps:8});await p.mouse.up();await p.waitForTimeout(1000);
log('paged (3000)',await ev('chart.getDataList().length'),'sorted',await ev('chart.getDataList().every((b,i,a)=>!i||b.timestamp>a[i-1].timestamp)'));
await p.click('#liveBtn');await p.waitForTimeout(500);log('live btn hidden',!(await p.isVisible('#liveBtn')));
await ev('sock.close()');await p.waitForTimeout(300);log('conn',await p.textContent('#conn'));await p.waitForTimeout(1500);log('conn',await p.textContent('#conn'))})
