// Screenshot of a flight in software GL (needs the dev server on port 5199).
// node scripts/gfxshot.cjs name '{"mapId","aircraftId","hour","sky","startMode","q":preset,"set":{},"cam":[yaw,pitch],"w","h"}'
const {chromium}=require('playwright');
(async()=>{const S=require('os').tmpdir();const n=process.argv[2];const a=JSON.parse(process.argv[3]);
const b=await chromium.launch({args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const p=await b.newPage({viewport:{width:a.w||800,height:a.h||450}});const seen=new Set();
const log=(t)=>{t=t.slice(0,a.long?3000:500);if(!seen.has(t)&&seen.size<8){seen.add(t);console.log(n,t)}};
p.on('pageerror',e=>log('ERR '+e.message));p.on('console',m=>{if(['error','warning'].includes(m.type())&&!/GPU stall|swiftshader/i.test(m.text()))log(m.text())});
try{await p.goto('http://127.0.0.1:5199/');await p.waitForFunction(()=>window.__flightsim?.state,null,{timeout:30000});
await p.evaluate((a)=>{const f=window.__flightsim;f.settings.set('quality',a.q||'medium');f.settings.set('gfx_dynamicRes',false);f.settings.set('gfx_density','low');for(const[k,v]of Object.entries(a.set||{}))f.settings.set(k,v);
f.startFlight({aircraftId:a.aircraftId||'fighter',mapId:a.mapId||'grasslands',startMode:a.startMode||'air',hour:a.hour??10,sky:a.sky||'scattered',mode:'quick'})},a);
await p.waitForFunction(()=>window.__flightsim.state.current==='flying',null,{timeout:75000});
await p.evaluate((a)=>{const f=window.__flightsim;f.hud.style.display='none';document.querySelector('.hud')&&(document.querySelector('.hud').style.display='none');if(a.cam){f.session.cameras.head.dragging=true;f.session.cameras.drag(a.cam[0],a.cam[1])}if(a.zoom)f.session.cameras.zoom(a.zoom);if(a.js)new Function('f',a.js)(f)},a);
await p.waitForTimeout(a.wait||6000);
if(a.probe)console.log(n,await p.evaluate(require('fs').readFileSync(a.probe,'utf8')));await p.screenshot({path:`${S}/${n}.png`,timeout:60000});console.log(`${S}/${n}.png`,'ok',await p.evaluate(()=>JSON.stringify(window.__flightsim.scene.post.size)))}catch(e){console.log(n,'FAIL',e.message.slice(0,300))}
await b.close()})()
