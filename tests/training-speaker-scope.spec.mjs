import {test,expect} from '@playwright/test';
import {build} from 'esbuild';
import {existsSync} from 'node:fs';
import path from 'node:path';
const origin='http://training-speakers.fixture';
let script;
test.beforeAll(async()=>{
  const bundle=await build({
    stdin:{contents:`
      import React,{useState} from 'react';
      import {createRoot} from 'react-dom/client';
      import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
      import TrainingAgendaEditor from './client/src/components/events/TrainingAgendaEditor.jsx';
      import SpeakerAwardsSection,{configToFormState,formStateToConfig} from './client/src/components/events/SpeakerAwardsSection.jsx';
      import {SpeakerAwardsHistoryView} from './client/src/components/SpeakerAwardsHistory.jsx';
      const speaker={id:'speaker',full_name:'Example Speaker'};
      function App(){
        const scope=new URLSearchParams(location.search).get('scope');
        const [awards,setAwards]=useState(()=>configToFormState(JSON.parse(localStorage.getItem('award-copy')||'null')));
        const [lines,setLines]=useState([
          {id:'line-a',start_date:'2027-03-01',description:'First workshop',speaker_ids:['speaker'],item_type:'Workshop',
            speaker_award_config:scope==='training'?JSON.parse(localStorage.getItem('award-copy')||'null'):null},
          {id:'line-b',start_date:'2027-03-02',description:'Second workshop',speaker_ids:['speaker'],item_type:'Workshop'}
        ]);
        const [legacy,setLegacy]=useState(['speaker']);
        if(scope) {
          const saved=scope==='training'?lines[0].speaker_award_config:formStateToConfig(awards);
          return <>{scope==='training'
            ? <TrainingAgendaEditor isTraining lines={lines.slice(0,1)} onChange={setLines} speakers={[speaker]}
                agendaItemTypes={[{name:'Workshop',behaviour:'none'}]}/>
            : <SpeakerAwardsSection speakers={[speaker]} value={awards} onChange={setAwards}
                eventId={scope==='status'?'event':undefined} eventType="event"/>}
            <button onClick={()=>localStorage.setItem('award-copy',JSON.stringify(saved))}>Save copy</button>
            <pre data-testid="saved">{JSON.stringify(saved)}</pre></>;
        }
        return <><TrainingAgendaEditor isTraining lines={lines} onChange={setLines} speakers={[speaker]}
          agendaItemTypes={[{name:'Workshop',behaviour:'none'}]} legacySpeakerIds={legacy}
          onResolveLegacySpeaker={id=>setLegacy(ids=>ids.filter(sid=>sid!==id))}/>
          <pre data-testid="saved">{JSON.stringify({lines,legacy})}</pre>
          <SpeakerAwardsHistoryView data={{awards:[
            {id:'award-a',event_title:'Training programme',agenda_item_id:'line-a',agenda_description:'First workshop',
              agenda_start_date:'2027-03-01',agenda_end_date:'2027-03-01',agenda_timezone:'Europe/London',status:'active'},
            {id:'award-b',event_title:'Training programme',agenda_item_id:'line-b',agenda_description:'Second workshop',
              agenda_start_date:'2027-03-02',agenda_end_date:'2027-03-02',agenda_timezone:'Europe/London',status:'active'}
          ]}} page={1} setPage={()=>{}} onFile={()=>{}}/>
        </>;
      }
      const q=new QueryClient({defaultOptions:{queries:{retry:false}}});
      createRoot(document.getElementById('root')).render(<QueryClientProvider client={q}><App/></QueryClientProvider>);
    `,loader:'jsx',resolveDir:process.cwd()},
    bundle:true,write:false,jsx:'automatic',define:{'process.env.NODE_ENV':'"test"','import.meta.env':'{}'},
    plugins:[{name:'isolated-training',setup(b){
      b.onResolve({filter:/^@\/components\/events\/(EventSponsorSelector|AttendancePolicyEditor|TeamsMeetingConfig|ZoomSessionPicker|ItemCpdPointsField)$/},
        args=>({path:args.path,namespace:'empty'}));
      b.onLoad({filter:/.*/,namespace:'empty'},()=>({contents:'export default ()=>null;'}));
      b.onResolve({filter:/^@\/api\/base44Client$/},args=>({path:args.path,namespace:'api'}));
      b.onLoad({filter:/.*/,namespace:'api'},()=>({contents:'export const getActiveTenantId=()=>null; export const base44={entities:{Badge:{list:async()=>[]}}};'}));
      b.onResolve({filter:/^@\//},args=>{
        const base=path.resolve('client/src',args.path.slice(2));
        return {path:[base,`${base}.jsx`,`${base}.js`,`${base}.mjs`].find(existsSync)};
      });
    }}],
  });
  script=bundle.outputFiles[0].text;
});

test('grant panel distinguishes an issued badge and waiting voucher, and the reverse',async({page})=>{
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin) return route.abort();
    if(url.pathname==='/') return route.fulfill({contentType:'text/html',body:'<div id="root"></div><script src="/fixture.js"></script>'});
    if(url.pathname==='/fixture.js') return route.fulfill({contentType:'application/javascript',body:script});
    if(url.pathname==='/api/admin/speaker-award-grants') return route.fulfill({json:{grants:[
      {id:'a',speaker_name:'First Speaker',agenda_item_id:null,status:'pending',lifecycle_version:1,badge_state:'issued',voucher_state:'waiting_end'},
      {id:'b',speaker_name:'Second Speaker',agenda_item_id:null,status:'pending',lifecycle_version:1,badge_state:'waiting_end',voucher_state:'issued'},
    ]}});
    throw new Error(`Unexpected request ${url.pathname}`);
  });
  await page.goto(`${origin}/?scope=status`);
  await expect(page.getByTestId('list-speaker-award-grants')).toContainText('badge: Granted; voucher: Waiting until end');
  await expect(page.getByTestId('list-speaker-award-grants')).toContainText('badge: Waiting until end; voucher: Granted');
});
test('line award editing, explicit legacy allocation, reordering and separate history',async({page})=>{
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin) return route.abort();
    if(url.pathname==='/') return route.fulfill({contentType:'text/html',body:'<div id="root"></div><script src="/fixture.js"></script>'});
    if(url.pathname==='/fixture.js') return route.fulfill({contentType:'application/javascript',body:script});
    if(url.pathname==='/api/admin/speakers/certificate-templates') return route.fulfill({json:{templates:[]}});
    if(url.pathname==='/api/admin/speaker-award-eligibility') return route.fulfill({json:{eligibility:{}}});
    throw new Error(`Unexpected fixture request: ${route.request().method()} ${url.pathname}`);
  });
  await page.goto(origin);
  await expect(page.getByTestId('speaker-needs-allocation')).toContainText('2 items selected');
  const first=page.getByTestId('agenda-line-0');
  const second=page.getByTestId('agenda-line-1');
  await first.getByTestId('switch-speaker-awards').click();
  await first.getByTestId('input-award-voucher-value').fill('25');
  await first.getByTestId('input-award-voucher-expiry').fill('2028-01-01');
  await first.getByTestId('select-award-badge-timing').click();
  await page.getByRole('option',{name:'At assignment',exact:true}).click();
  await first.getByTestId('select-award-voucher-timing').click();
  await page.getByRole('option',{name:'At end',exact:true}).click();
  await expect(second.getByTestId('switch-speaker-awards')).toHaveAttribute('aria-checked','false');
  await second.getByTestId('switch-speaker-awards').click();
  await second.getByTestId('input-award-voucher-value').fill('50');
  await second.getByTestId('input-award-voucher-expiry').fill('2028-02-01');
  await page.getByRole('button',{name:'Resolve allocation',exact:true}).click();
  await expect(page.getByTestId('speaker-needs-allocation')).toHaveCount(0);
  await page.getByTestId('button-agenda-up-1').click();
  const saved=JSON.parse(await page.getByTestId('saved').textContent());
  expect(saved.lines.map(line=>line.id)).toEqual(['line-b','line-a']);
  expect(saved.lines.map(line=>line.speaker_award_config.default.voucher_value)).toEqual([50,25]);
  expect(saved.lines[1].speaker_award_config.badge_timing).toEqual('on_assignment');
  expect(saved.lines[1].speaker_award_config.voucher_timing).toEqual('event_end');
  expect(saved.legacy).toEqual([]);
  await expect(page.getByTestId('speaker-award-award-a')).toContainText('First workshop');
  await expect(page.getByTestId('speaker-award-award-b')).toContainText('Second workshop');
  expect(errors).toEqual([]);
});

for (const scope of ['simple','complex','training']) test(`${scope}: mounted shared editor saves and reloads all nine timing combinations`,async({page})=>{
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin) return route.abort();
    if(url.pathname==='/') return route.fulfill({contentType:'text/html',body:'<div id="root"></div><script src="/fixture.js"></script>'});
    if(url.pathname==='/fixture.js') return route.fulfill({contentType:'application/javascript',body:script});
    if(url.pathname==='/api/admin/speakers/certificate-templates') return route.fulfill({json:{templates:[]}});
    if(url.pathname==='/api/admin/speaker-award-eligibility') return route.fulfill({json:{eligibility:{}}});
    throw new Error(`Unexpected request ${url.pathname}`);
  });
  await page.goto(`${origin}/?scope=${scope}`);
  await page.getByTestId('switch-speaker-awards').click();
  const options=[['on_assignment','At assignment'],['event_start','At start'],['event_end','At end']];
  for(const [badge,label] of options) for(const [voucher,voucherLabel] of options){
    await page.getByTestId('select-award-badge-timing').click();
    await page.getByRole('option',{name:label,exact:true}).click();
    await page.getByTestId('select-award-voucher-timing').click();
    await page.getByRole('option',{name:voucherLabel,exact:true}).click();
    const cfg=JSON.parse(await page.getByTestId('saved').textContent());
    expect(cfg.badge_timing).toEqual(badge); expect(cfg.voucher_timing).toEqual(voucher);
    await page.getByRole('button',{name:'Save copy',exact:true}).click();
    await page.reload();
    await expect(page.getByTestId('select-award-badge-timing')).toContainText(label);
    await expect(page.getByTestId('select-award-voucher-timing')).toContainText(voucherLabel);
  }
  expect(errors).toEqual([]);
});
