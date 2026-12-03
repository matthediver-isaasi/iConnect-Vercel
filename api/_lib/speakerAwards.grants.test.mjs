// Effect/concurrency tests live in independentSpeakerTimings.test.mjs against
// real disposable PostgreSQL. These check the application/RPC authority boundary.
import test from 'node:test';
import assert from 'node:assert/strict';
import { grantSpeakerAwardsForEvent, normalizeSpeakerAwardConfig, reconcileAssignmentSpeakerBadges, removeSpeakerAwardGrant } from './speakerAwards.js';

const event={id:'event',tenant_id:'tenant',status:'published',event_state:'active',
  speaker_award_config:{enabled:true,badge_timing:'event_end',voucher_timing:'on_assignment'}};

test('all timing combinations retain independent server normalization and aliases',()=>{
  for(const badge of ['on_assignment','event_start','event_end']) for(const voucher of ['on_assignment','event_start','event_end']){
    const c=normalizeSpeakerAwardConfig({badge_timing:badge,voucher_timing:voucher});
    assert.equal(c.badge_timing,badge); assert.equal(c.voucher_timing,voucher);
  }
  assert.equal(normalizeSpeakerAwardConfig({badge_timing:'immediate'}).badge_timing,'on_assignment');
  assert.equal(normalizeSpeakerAwardConfig({badge_timing:'end'}).badge_timing,'event_end');
  assert.equal(normalizeSpeakerAwardConfig({badge_timing:'on_assignment'}).voucher_timing,'event_start');
});

for(const eventType of ['event','complex_event']) test(`${eventType} fulfilment passes only persisted identity, never client intents or clock`,async()=>{
  const calls=[], results=[{status:'pending',badge_state:'waiting_end',voucher_state:'issued'}];
  const db={rpc:async(name,args)=>{calls.push({name,args}); return {data:results};}};
  assert.equal(await grantSpeakerAwardsForEvent(db,{eventType,event,speakers:[{id:'untrusted'}],badgeOnly:true,now:new Date('2099-01-01')}),results);
  assert.deepEqual(calls,[{name:'process_speaker_award_scope',args:{p_tenant:'tenant',p_type:eventType,p_event:'event',p_line:null}}]);
});

test('training is routed only through the transactional appearance processor',async()=>{
  const calls=[];
  const db={rpc:async(name,args)=>{calls.push({name,args});return {data:[]};}};
  await grantSpeakerAwardsForEvent(db,{eventType:'event',event:{...event,is_training:true}});
  assert.deepEqual(calls,[{name:'process_training_speaker_awards',args:{p_tenant:'tenant',p_event:'event',p_assignment:false}}]);
});

test('missing migration, processing failure and invalid responses fail explicitly without JS effects',async()=>{
  for (const result of [{error:{message:'missing function'}},{data:null},{data:{}}]){
    const db={rpc:async()=>result,from:()=>{throw new Error('Unexpected direct effect');}};
    await assert.rejects(grantSpeakerAwardsForEvent(db,{eventType:'event',event}),/Speaker awards/);
  }
});

test('successful-save reconciliation runs voucher assignment even when badge waits for end',async()=>{
  const calls=[];
  const chain={select(){return this;},eq(){return this;},then(resolve){return resolve({data:[]});}};
  const db={from:()=>chain,rpc:async(name,args)=>{calls.push({name,args});return {data:[]};}};
  await reconcileAssignmentSpeakerBadges(db,{eventType:'event',event,speakers:[]});
  assert.equal(calls[0].name,'process_speaker_award_scope');
  calls.length=0;
  await reconcileAssignmentSpeakerBadges(db,{eventType:'event',event:{...event,event_state:'draft'},speakers:[]});
  assert.equal(calls.length,0);
});

test('removal delegates to current-assignment and badge-provenance checks under the database lock',async()=>{
  const calls=[], result={status:'current_assignment',revoked:false};
  const db={rpc:async(name,args)=>{calls.push({name,args});return {data:result};}};
  assert.equal(await removeSpeakerAwardGrant(db,{tenantId:'tenant',grantId:'grant',revokeRemoved:true}),result);
  assert.deepEqual(calls[0],{name:'reconcile_removed_speaker_award_grant',args:{
    p_tenant_id:'tenant',p_grant_id:'grant',p_revoke:true,p_actor_type:'system',p_actor_id:null,p_actor_label:'Speaker assignment reconciliation',
  }});
});
