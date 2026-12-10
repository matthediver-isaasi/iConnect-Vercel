import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSpeakerSyncReport, reconcileZoomSpeakers, resolveCreatedZoomPanelist } from './zoomSpeakerSync.js';

test('successful add acknowledgements without identities use a read-back, never another invitation',async()=>{
  const person={name:'Speaker',email:'speaker@example.test'};
  const saved={...person,id:'provider-id'};
  let reads=0;
  for(const response of [{},null,{panelists:[{name:'Speaker'}]}]) {
    assert.deepEqual(await resolveCreatedZoomPanelist(response,person,async()=>{reads++;return [saved];}),saved);
  }
  assert.equal(reads,3);
  assert.deepEqual(await resolveCreatedZoomPanelist({panelists:[saved]},person,async()=>assert.fail('no read needed')),saved);
  for(const found of [[],[saved,{...saved,id:'other'}]]) {
    await assert.rejects(resolveCreatedZoomPanelist({},person,async()=>found),/could not be verified/);
  }
});

function setup() {
  const job = { managed:{}, desired:[{id:'s',found:true,name:'Speaker',email:'speaker@example.test'}],
    webinar_status:'scheduled',start_time:new Date(Date.now()+86400000).toISOString() };
  const people = new Map();
  const calls = [];
  const io = {
    fence:async()=>true, expired:()=>false,
    save:async patch=>Object.assign(job,structuredClone(patch)),
    list:async()=>[...people.values()],
    add:async person=>{const p={...person,id:`p${calls.length}`};calls.push(['add',person.email]);people.set(p.id,p);return p;},
    remove:async id=>{calls.push(['remove',id]);people.delete(id);},
  };
  return {job,io,people,calls,run:()=>reconcileZoomSpeakers(structuredClone(job),io)};
}
test('attach copied event adds speakers once and mirrors subsequent selection removals',async()=>{
  const f=setup();await f.run();assert.equal(f.job.status,'completed');assert.equal(f.calls.length,1);
  await f.run();assert.equal(f.calls.length,1);
  f.job.desired=[];await f.run();assert.equal(f.people.size,0);assert.equal(f.calls.length,2);
});
test('manually added provider panelists are never adopted or deleted',async()=>{
  const f=setup();f.people.set('manual',{id:'manual',name:'Speaker',email:'speaker@example.test'});
  f.people.set('host',{id:'host',name:'Host',email:'host@example.test'});
  await f.run();assert.deepEqual(f.job.managed,{});
  f.job.desired=[];await f.run();assert.equal(f.calls.length,0);assert.equal(f.people.size,2);
});
test('email replacement adds new and removes only our old identity',async()=>{
  const f=setup();await f.run();f.job.desired[0].email='new@example.test';await f.run();
  assert.equal(f.people.size,1);assert.equal([...f.people.values()][0].email,'new@example.test');
});
test('missing speaker/email retains managed panelists and exposes attention',async()=>{
  const f=setup();await f.run();f.job.desired=[{found:false,id:'missing'}];await f.run();
  assert.equal(f.people.size,1);assert.equal(f.job.status,'attention');assert.equal(f.calls.length,1);
});
test('generation change fences all provider mutations',async()=>{
  const f=setup();f.io.fence=async()=>false;await f.run();assert.equal(f.calls.length,0);assert.equal(f.job.status,'pending');
});
test('lost provider response reconciles without resending or assuming deletion authority',async()=>{
  const f=setup();const add=f.io.add;f.io.add=async p=>{await add(p);throw new Error('lost response');};
  await f.run();assert.equal(f.job.status,'pending');
  await f.run();assert.equal(f.calls.length,1);assert.equal(f.job.status,'attention');
  f.job.desired=[];await f.run();assert.equal(f.people.size,1);
});
test('failed list never removes anyone; duplicate provider emails fail closed',async()=>{
  const f=setup();await f.run();f.job.desired=[];f.io.list=async()=>{throw new Error('offline');};
  await f.run();assert.equal(f.calls.length,1);
  f.io.list=async()=>[{id:'a',email:'same@example.test'},{id:'b',email:'same@example.test'}];
  await f.run();assert.equal(f.calls.length,1);
});
test('budget exhaustion requeues and started webinars require attention',async()=>{
  const f=setup();f.io.expired=()=>true;await f.run();assert.equal(f.calls.length,0);assert.equal(f.job.status,'pending');
  f.job.start_time=new Date(0).toISOString();await f.run();assert.equal(f.job.status,'attention');
});
test('shared desired identity is deduplicated and retained while any source selects it',async()=>{
  const f=setup();f.job.desired.push({...f.job.desired[0],id:'s2'});
  await f.run();f.job.desired.shift();await f.run();assert.equal(f.calls.length,1);
});
test('name changes replace managed panelists, not manually created panelists',async()=>{
  const f=setup();await f.run();f.job.desired[0].name='New name';await f.run();
  assert.equal([...f.people.values()][0].name,'New name');assert.equal(f.calls.length,3);
});
test('reconciler persists structured summary counts and per-speaker outcomes',async()=>{
  const f=setup();
  f.people.set('manual',{id:'manual',name:'Matched Speaker',email:'matched@example.test'});
  f.job.desired=[
    {id:'s-add',found:true,name:'Added Speaker',email:'added@example.test'},
    {id:'s-match',found:true,name:'Matched Speaker',email:'matched@example.test'},
    {id:'s-no-email',found:true,name:'No Email',email:''},
    {id:'s-bad-email',found:true,name:'Bad Email',email:'not-an-email'},
    {id:'s-no-name',found:true,name:'   ',email:'noname@example.test'},
    {id:'s-missing',found:false},
  ];
  await f.run();
  assert.equal(f.job.status,'attention');
  assert.equal(f.job.summary.total,6);
  assert.equal(f.job.summary.registered,2);
  assert.equal(f.job.summary.notRegistered,0);
  assert.equal(f.job.summary.missingEmail,2);
  assert.equal(f.job.summary.missingName,1);
  assert.equal(f.job.summary.missingSpeaker,1);
  assert.equal(f.job.summary.invalidSpeakers,4);
  const byId=Object.fromEntries(f.job.summary.speakers.map(s=>[s.id,s]));
  assert.equal(byId['s-add'].status,'added');
  assert.equal(byId['s-add'].registered,true);
  assert.equal(byId['s-match'].status,'matched');
  assert.equal(byId['s-match'].registered,true);
  assert.equal(byId['s-no-email'].status,'missing_email');
  assert.equal(byId['s-bad-email'].status,'invalid_email');
  assert.equal(byId['s-no-name'].status,'missing_name');
  assert.equal(byId['s-missing'].status,'missing_speaker');
});
test('buildSpeakerSyncReport reconciles current saved speaker records, email changes, legacy mirrors, and shared webinars',()=>{
  const job={
    status:'attention',
    managed:{
      'legacy@example.test':{id:'p-legacy',name:'Legacy',owned:true},
      'uncertain@example.test':{id:'p-unc',name:'Uncertain',owned:false,uncertain:true},
    },
    summary:{
      speakers:[
        {id:'sp-1',name:'Manual Match',email:'manual@example.test',status:'matched',registered:true},
        {id:'sp-2',name:'Changed Email',email:'old@example.test',status:'added',registered:true},
        {id:'sp-other-event',name:'Other Event Speaker',email:'other@example.test',status:'added',registered:true},
      ],
    },
  };
  const speakersById=new Map([
    ['sp-1',{id:'sp-1',full_name:'Manual Match',email:'MANUAL@example.test'}],
    ['sp-2',{id:'sp-2',full_name:'Changed Email',email:'new@example.test'}],
    ['sp-3',{id:'sp-3',full_name:'Legacy Managed',email:'legacy@example.test'}],
    ['sp-4',{id:'sp-4',full_name:'Mirrored Panelist',email:'mirrored@example.test'}],
    ['sp-5',{id:'sp-5',full_name:'Uncertain Owner',email:'uncertain@example.test'}],
    ['sp-6',{id:'sp-6',full_name:'Missing Email',email:''}],
  ]);
  const report=buildSpeakerSyncReport({
    speakerIds:['sp-1','sp-2','sp-3','sp-4','sp-5','sp-6','sp-deleted'],
    speakersById,
    job,
    panelistEmails:new Set(['mirrored@example.test']),
  });
  assert.deepEqual(report.counts,{
    total:7,
    registered:4,
    notRegistered:1,
    missingEmail:1,
    missingName:0,
    missingSpeaker:1,
    uncertain:1,
  });
  assert.equal(report.speakersById['sp-1'].status,'registered');
  assert.equal(report.speakersById['sp-2'].status,'not_registered');
  assert.equal(report.speakersById['sp-3'].status,'registered');
  assert.equal(report.speakersById['sp-4'].status,'registered');
  assert.equal(report.speakersById['sp-5'].status,'uncertain');
  assert.equal(report.speakersById['sp-6'].status,'missing_email');
  assert.equal(report.speakersById['sp-deleted'].status,'missing_speaker');
  assert.deepEqual(report.attentionSpeakers.map(s=>s.id),['sp-5','sp-6','sp-deleted']);
});
