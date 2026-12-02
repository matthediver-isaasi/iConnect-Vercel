import test from 'node:test';
import assert from 'node:assert/strict';
import { categoryEmailDecisions, categoryEmailSource, mergeCategoryEmailSources, unrestrictedEmailSource, createCategoryEmailSubmissionGate } from './campaignCategoryEmailPolicy.js';
import { validateCategoryEmailPolicy } from './communicationPreferenceGenericAccess.js';

test('explicit boolean writes only; legacy reads and audience changes do not mutate subscription helpers', () => {
  for (const value of [null, 'false', 0, 1, {}]) {
    assert.equal(validateCategoryEmailPolicy('CommunicationCategory', {send_to_login_blocked_organizations:value}).status, 400);
  }
  for (const value of [true, false]) assert.equal(validateCategoryEmailPolicy('CommunicationCategory', {send_to_login_blocked_organizations:value}), null);
  assert.equal(validateCategoryEmailPolicy('CommunicationCategory', {}), null);
});

test('source union preserves independent sources and every category', () => {
  assert.deepEqual(mergeCategoryEmailSources(categoryEmailSource(['a','b']), categoryEmailSource(['b','c'])),
    {category_ids:['a','b','c'],unrestricted:false});
  assert.equal(mergeCategoryEmailSources(categoryEmailSource(['a']),unrestrictedEmailSource()).unrestricted,true);
});

test('whole audience checks use fresh bounded bulk requests and reject incomplete evidence', async () => {
  const recipients = Array.from({length:405},(_,i)=>({email:`member${i}@example.invalid`,
    category_email_provenance:categoryEmailSource(['a'])}));
  const calls=[];
  let allowed=true;
  const db={async rpc(name,args){
    calls.push(args); assert.equal(name,'campaign_category_email_eligibility');
    return {data:args.p_recipients.map((r,i)=>({ordinal:i+1,allowed}))};
  }};
  const campaign={communication_category_id:'selected'};
  assert.ok((await categoryEmailDecisions(db,recipients,campaign,'tenant')).every(Boolean));
  assert.deepEqual(calls.map(c=>c.p_recipients.length),[200,200,5]);
  allowed=false;
  assert.ok((await categoryEmailDecisions(db,recipients,campaign,'tenant')).every(v=>!v));
  await assert.rejects(categoryEmailDecisions({rpc:async()=>({data:[]})},recipients,campaign,'tenant'),/could not be verified/);
  await assert.rejects(categoryEmailDecisions({rpc:async()=>({error:{}})},recipients,campaign,'tenant'),/could not be verified/);
});

test('campaigns without category sources or a selected category remain unchanged',async()=>{
  const db={rpc(){throw new Error('Out-of-scope policy read');}};
  assert.deepEqual(await categoryEmailDecisions(db,[{email:'external@example.invalid'}],
    {target_type:'all_members'},'tenant'),[true]);
});

test('legacy submissions coalesce concurrent gates but never cache earlier permission',async()=>{
  const sizes=[];let allowed=true;
  const gate=createCategoryEmailSubmissionGate({rpc:async(name,args)=>{
    sizes.push(args.p_recipients.length);
    return {data:args.p_recipients.map((r,i)=>({ordinal:i+1,allowed}))};
  }},{communication_category_id:'category'},'tenant');
  assert.deepEqual(await Promise.all(Array.from({length:12},()=>gate({email:'member@example.invalid'}))),Array(12).fill(true));
  allowed=false;
  assert.equal(await gate({email:'member@example.invalid'}),false);
  assert.deepEqual(sizes,[12,1]);
});
