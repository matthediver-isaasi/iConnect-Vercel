// Real editor component against isolated in-memory command fixtures.
// This verifies browser interactions, not deployed tenant or provider behavior.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { build } from 'esbuild';
import { chromium } from 'playwright';
let server, browser, origin;
before(async () => {
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), loader: 'jsx', contents: `
      import React,{useState} from 'react';
      import {createRoot} from 'react-dom/client';
      import AwardEditor from './client/src/components/awards/AwardEditor.jsx';
      const initial={id:'award',version:1,name:'Research Excellence',state:location.search.includes('open')?'open':'draft',timezone:'UTC',cycle:'2027',
        opens_at:'2027-01-01T09:00:00Z',closes_at:'2027-02-01T17:00:00Z',form_id:location.search.includes('unbound')?null:'form',
        form_slug:location.search.includes('open')?'research-application':null,
        retention_policy:location.search.includes('newpolicy')?{}:{retention_days:365,disposal_authority:'Privacy administrator',legal_hold_policy:'Suspend disposal while held'}};
      function Fixture() {
        const [award,setAward]=useState(initial),[dirty,setDirty]=useState(false);
        return <main style={{maxWidth:900,margin:'auto',padding:16}}>
          <AwardEditor award={award} creating={location.search.includes('create')} canEdit={!location.search.includes('readonly')} busy={false}
            onDirtyChange={setDirty} formsQuery={{data:location.search.includes('open')?[]:[
              {id:'form',name:'Research application',slug:'research-application',fields:[{id:'f1',label:'Abstract',type:'textarea'},{id:'f2',label:'Institution',type:'text'}]},
              {id:'second',name:'Alternative application',slug:'alternative-application',fields:[{id:'a1',label:'Summary',type:'textarea'},{id:'a2',label:'Category',type:'select'}]}
            ]}}
            onCommand={async(command,previous,payload)=>{
              if(location.search.includes('conflict')) throw new Error('Award changed; reload before continuing');
              window.commands=[...(window.commands||[]),{command,version:previous.version,payload}];
              const next={...previous,...(command==='configure'?payload:{}),
                ...(command==='bind_form'?{form_id:payload.form_id}:{}),
                ...(command==='transition'?{state:payload.state}:{}),version:previous.version+1};
              setAward(next);return next;
            }} onCancel={()=>{}} />
          <output data-testid="dirty">{String(dirty)}</output>
        </main>;
      }
      createRoot(document.getElementById('root')).render(<Fixture/>);
    ` }, bundle:true, write:false, format:'iife', jsx:'automatic', alias:{'@':`${process.cwd()}/client/src`},
    define:{'process.env.NODE_ENV':'"test"'},
  });
  server=createServer((req,res)=>{
    if(req.url==='/bundle.js'){res.setHeader('Content-Type','text/javascript');return res.end(bundle.outputFiles[0].text);}
    res.setHeader('Content-Type','text/html');
    res.end('<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  origin=`http://127.0.0.1:${server.address().port}`;
  browser=await chromium.launch({headless:true,executablePath:execFileSync('which',['chromium'],{encoding:'utf8'}).trim()});
});
after(async()=>{await browser?.close();if(server)await new Promise(resolve=>server.close(resolve));});
for (const width of [1280,390]) test(`configuration saves, binding survives state updates at ${width}px`,async()=>{
  const page=await browser.newPage({viewport:{width,height:900}});
  page.on('pageerror',error=>console.error(error.message));
  page.setDefaultTimeout(5000);
  try {
    await page.goto(origin);
    await page.getByText('Saved application form: Research application',{exact:true}).waitFor();
    assert.equal(await page.getByLabel('Competition application link',{exact:true}).inputValue(),`${origin}/FormView?slug=research-application&award_id=award`);
    assert.equal(await page.getByLabel('Permitted disposal authority',{exact:true}).count(),0);
    assert.equal(await page.getByLabel('Legal-hold policy',{exact:true}).count(),0);
    await page.locator('#award-name').fill('Updated research award');
    await page.getByRole('button',{name:'Save configuration',exact:true}).click();
    await page.getByText('Configuration saved.',{exact:true}).waitFor();
    assert.equal((await page.evaluate(()=>window.commands))[0].version,1);
    assert.deepEqual((await page.evaluate(()=>window.commands))[0].payload.retention_policy,
      {retention_days:365,disposal_authority:'Privacy administrator',legal_hold_policy:'Suspend disposal while held'});
    page.on('dialog',dialog=>dialog.accept());
    await page.locator('#award-form').selectOption('second');
    assert.equal(await page.getByLabel('Competition application link',{exact:true}).inputValue(),`${origin}/FormView?slug=research-application&award_id=award`);
    await page.getByRole('button',{name:'Bind selected form'}).click();
    await page.getByText('Saved application form: Alternative application',{exact:true}).waitFor();
    assert.equal(await page.getByLabel('Competition application link',{exact:true}).inputValue(),`${origin}/FormView?slug=alternative-application&award_id=award`);
    assert.equal((await page.evaluate(()=>window.commands))[1].version,2);
  }finally{await page.close();}
});
test('first successful binding exposes the link, while a failed binding does not replace it',async()=>{
  const page=await browser.newPage();
  page.setDefaultTimeout(5000);
  page.on('dialog',dialog=>dialog.accept());
  try {
    await page.goto(`${origin}?unbound`);
    assert.equal(await page.getByLabel('Competition application link',{exact:true}).count(),0);
    await page.locator('#award-form').selectOption('second');
    assert.equal(await page.getByLabel('Competition application link',{exact:true}).count(),0);
    await page.getByRole('button',{name:'Bind selected form'}).click();
    await page.getByText('Saved application form: Alternative application',{exact:true}).waitFor();
    assert.equal(await page.getByLabel('Competition application link',{exact:true}).inputValue(),`${origin}/FormView?slug=alternative-application&award_id=award`);
    await page.goto(`${origin}?conflict`);
    await page.locator('#award-form').selectOption('second');
    await page.getByRole('button',{name:'Bind selected form'}).click();
    await page.getByRole('alert').filter({hasText:'Award changed; reload before continuing'}).waitFor();
    assert.equal(await page.getByLabel('Competition application link',{exact:true}).inputValue(),`${origin}/FormView?slug=research-application&award_id=award`);
  }finally{await page.close();}
});
test('application link remains copyable after reopening a locked competition and supports manual copying',async()=>{
  const page=await browser.newPage();
  page.setDefaultTimeout(5000);
  try {
    await page.addInitScript(() => {
      Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.copiedLink=text;}}});
    });
    await page.goto(`${origin}?open&readonly`);
    const link=page.getByLabel('Competition application link',{exact:true});
    assert.equal(await link.inputValue(),`${origin}/FormView?slug=research-application&award_id=award`);
    assert.equal(await link.isEnabled(),true);
    await page.getByRole('button',{name:'Copy application link',exact:true}).click();
    await page.getByText('Application link copied.',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.copiedLink),await link.inputValue());
    await page.reload();
    await link.waitFor();
    assert.equal(await link.inputValue(),`${origin}/FormView?slug=research-application&award_id=award`);
    await page.evaluate(()=>{navigator.clipboard.writeText=async()=>{throw new Error('denied');};});
    await page.getByRole('button',{name:'Copy application link',exact:true}).click();
    await page.getByText('Could not copy automatically. Select the link above and copy it manually.',{exact:true}).waitFor();
    assert.equal(await link.inputValue(),`${origin}/FormView?slug=research-application&award_id=award`);
    await page.goto(`${origin}?unbound`);
    assert.equal(await page.getByLabel('Competition application link',{exact:true}).count(),0);
  } finally {await page.close();}
});
test('retention days save without hidden policy placeholders and invalid days are rejected',async()=>{
  const page=await browser.newPage();
  page.setDefaultTimeout(5000);
  try {
    await page.goto(`${origin}?newpolicy`);
    await page.getByLabel('Retention period (days)',{exact:true}).fill('365');
    await page.getByRole('button',{name:'Save configuration',exact:true}).click();
    await page.getByText('Configuration saved.',{exact:true}).waitFor();
    assert.deepEqual((await page.evaluate(()=>window.commands))[0].payload.retention_policy,{retention_days:365});
    await page.getByLabel('Retention period (days)',{exact:true}).fill('1.5');
    await page.getByRole('button',{name:'Save configuration',exact:true}).click();
    assert.equal((await page.evaluate(()=>window.commands)).length,1);
  } finally { await page.close(); }
});
test('read-only and stale-version error preserve configuration',async()=>{
  const page=await browser.newPage();
  page.on('pageerror',error=>console.error(error.message));
  page.setDefaultTimeout(5000);
  try{
    await page.goto(`${origin}?readonly`);
    assert.equal(await page.locator('#award-name').isDisabled(),true);
    assert.equal(await page.getByRole('button',{name:'Save configuration',exact:true}).count(),0);
    await page.goto(`${origin}?conflict`);
    await page.locator('#award-name').fill('Unsaved change');
    await page.getByRole('button',{name:'Save configuration',exact:true}).click();
    await page.getByRole('alert').filter({hasText:'Award changed; reload before continuing'}).waitFor();
    assert.equal(await page.locator('#award-name').inputValue(),'Unsaved change');
    assert.equal(await page.getByTestId('dirty').textContent(),'true');
  }finally{await page.close();}
});
test('Select all / Clear all toggle judge-visible fields and routine open transition needs no mandatory reason',async()=>{
  const page=await browser.newPage();
  page.on('pageerror',error=>console.error(error.message));
  page.setDefaultTimeout(5000);
  page.on('dialog',dialog=>dialog.accept());
  try{
    await page.goto(origin);
    await page.locator('#award-form').selectOption('second');
    await page.getByRole('button',{name:'Select all',exact:true}).click();
    await page.getByText('2 of 2 selected',{exact:true}).waitFor();
    await page.getByRole('button',{name:'Clear all',exact:true}).click();
    await page.getByText('0 of 2 selected',{exact:true}).waitFor();
    await page.getByRole('button',{name:'Select all',exact:true}).click();
    await page.getByRole('button',{name:'Bind selected form',exact:true}).click();
    await page.getByText('Application form bound.',{exact:true}).waitFor();
    const bindCmd=(await page.evaluate(()=>window.commands)).find(c=>c.command==='bind_form');
    assert.deepEqual(bindCmd.payload.review_field_ids,['a1','a2']);

    await page.getByRole('button',{name:'Open applications',exact:true}).click();
    await page.getByRole('dialog').getByRole('button',{name:'Open applications',exact:true}).click();
    await page.getByText('Competition stage updated.',{exact:true}).waitFor();
    const transitionCmd=(await page.evaluate(()=>window.commands)).find(c=>c.command==='transition');
    assert.equal(transitionCmd.payload.state,'open');
    assert.equal(transitionCmd.payload.reason,'Stage changed to open');
  }finally{await page.close();}
});
test('creating a competition exposes application window immediately and defaults retention to 365 days',async()=>{
  const page=await browser.newPage();
  page.on('pageerror',error=>console.error(error.message));
  page.setDefaultTimeout(5000);
  try{
    await page.goto(`${origin}?create`);
    await page.locator('#award-name').fill('Annual Innovation Award');
    await page.getByRole('button',{name:'Create draft',exact:true}).click();
    await page.getByText('Draft created.',{exact:true}).waitFor();
    const cmd=(await page.evaluate(()=>window.commands))[0];
    assert.equal(cmd.command,'create');
    assert.equal(cmd.payload.name,'Annual Innovation Award');
    assert.equal(cmd.payload.retention_policy.retention_days,365);
  }finally{await page.close();}
});
