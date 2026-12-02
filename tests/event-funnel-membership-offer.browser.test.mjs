import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
let browser,server,origin;
before(async()=>{
  const output=await build({stdin:{resolveDir:process.cwd(),loader:'jsx',contents:`
    import React from 'react';import {createRoot} from 'react-dom/client';
    import Offer from './client/src/components/booking/EventFunnelMembershipOffer.jsx';
    const p=window.__props;
    createRoot(document.getElementById('root')).render(<Offer node={{id:'m'}} offer={p.offer} guest={p.guest} email={p.email}
      change={async c=>{window.changes.push(c)}} pending={false}/>);
  `},bundle:true,write:false,outdir:'out',format:'esm',jsx:'automatic',alias:{'@':path.resolve('client/src')}});
  const js=output.outputFiles.find(f=>f.path.endsWith('.js')).text;
  server=createServer((req,res)=>{
    if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');return res.end(js);}
    res.setHeader('Content-Type','text/html');res.end('<!doctype html><div id="root"></div><script type="module" src="/app.js"></script>');
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));origin=`http://127.0.0.1:${server.address().port}`;
  browser=await chromium.launch({executablePath:execFileSync('which',['chromium'],{encoding:'utf8'}).trim(),headless:true,args:['--no-sandbox']});
});
after(async()=>{await browser?.close();if(server)await new Promise(r=>server.close(r));});
async function open(props){
  const page=await browser.newPage();
  await page.addInitScript(p=>{window.__props=p;window.changes=[];},props);
  await page.goto(origin);await page.getByTestId('journey-membership-offer').waitFor();
  return page;
}
const individual={available:true,name:'Full member',scope:'member',recipientMode:'purchaser'};
test('a signed-out booker can accept an individual membership saved against their email',async()=>{
  const page=await open({offer:individual,guest:true,email:'guest@example.test'});
  assert.match(await page.getByTestId('journey-membership-offer').innerText(),/saved against the email address you booked with \(guest@example\.test\)/);
  await page.getByTestId('journey-membership-accept').click();
  assert.deepEqual(await page.evaluate(()=>window.changes),[{type:'membership',nodeId:'m',decision:'accept'}]);
  await page.close();
});
test('an organisation membership asks a signed-out booker to sign in instead of accepting',async()=>{
  const page=await open({offer:{...individual,scope:'organization'},guest:true,email:''});
  await page.getByTestId('journey-membership-sign-in').waitFor();
  assert.equal(await page.getByTestId('journey-membership-accept').count(),0);
  assert.equal(await page.getByTestId('journey-membership-decline').count(),1);
  await page.close();
});
test('signed-in members keep the existing wording',async()=>{
  const page=await open({offer:individual,guest:false});
  assert.match(await page.getByTestId('journey-membership-offer').innerText(),/added to your own membership record/);
  await page.close();
});
