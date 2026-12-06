import test from 'node:test';
import assert from 'node:assert/strict';
import { enrichMessagingAvatars, messagingAvatarUrl } from './eventMessagingAvatars.js';
import { conferenceFixture } from '../../tests/fixtures/conference.mjs';

const T = '10000000-0000-4000-8000-000000000001';
const OTHER = '10000000-0000-4000-8000-000000000002';
const M = '20000000-0000-4000-8000-000000000001';
const S = '30000000-0000-4000-8000-000000000001';
const L = '30000000-0000-4000-8000-000000000002';
const I = '40000000-0000-4000-8000-000000000001';
const M2 = '20000000-0000-4000-8000-000000000002';
const message = (kind = 'member', id = M) => ({
  id: `${kind}-${id}`, text: 'A private message', sender: { id: `${kind}:${id}`, role: kind === 'member' ? 'delegate' : 'staff', name: 'Original sender' },
});
function fixture() {
  const f = conferenceFixture();
  f.tables.member = [
    { id: M, tenant_id: T, profile_photo_url: 'https://images.example.invalid/member.png', private_secret: 'never-return' },
    { id: M2, tenant_id: T, profile_photo_url: '/photos/linked-member.png' },
  ];
  f.tables.tenant_user = [{ id: L, tenant_id: T, status: 'active', identity_id: I }];
  f.tables.tenant_membership = [
    { id: 'membership1', tenant_id: T, identity_id: S, status: 'active' },
    { id: 'membership2', tenant_id: T, identity_id: I, status: 'active', member_id: M2 },
  ];
  f.tables.tenant_identity = [
    { id: S, avatar_url: 'https://images.example.invalid/staff.png', private_secret: 'never-return' },
    { id: I, avatar_url: null },
  ];
  return f;
}

test('avatars enrich sender, thread member and last-message surfaces without changing identities', async () => {
  const f = fixture();
  const data = { messages: [message(),message('tenant_user',S),message('tenant_user',L)],
    thread: { id: 'thread', member: { id: M, name: 'Delegate' }, lastMessage: message('tenant_user',S) } };
  const result = await enrichMessagingAvatars(f.db,T,data);
  assert.equal(result.messageAvatarsV1,true);
  assert.equal(result.messages[0].sender.avatarUrl,'https://images.example.invalid/member.png');
  assert.equal(result.messages[1].sender.avatarUrl,'https://images.example.invalid/staff.png');
  assert.equal(result.messages[2].sender.avatarUrl,'/photos/linked-member.png');
  assert.equal(result.thread.member.avatarUrl,result.messages[0].sender.avatarUrl);
  assert.equal(result.thread.lastMessage.sender.avatarUrl,result.messages[1].sender.avatarUrl);
  assert.equal(result.messages[1].sender.name,'Original sender');
  assert.equal(data.messages[0].sender.avatarUrl,undefined,'do not mutate stored payload');
  assert.doesNotMatch(JSON.stringify(result),/never-return|identity_id|membership1|private_secret/);
  assert.equal(f.calls.length,4,'batch by source, never by message');
  assert.ok(f.calls.every(c=>c.columns!=='*'));
});

test('thread lists and immediate send responses expose the same nullable avatar contract', async () => {
  const f=fixture();
  const list=await enrichMessagingAvatars(f.db,T,{threads:[{id:'thread',member:{id:M,name:'Delegate'},lastMessage:message()}],nextCursor:'cursor'});
  assert.equal(list.threads[0].member.avatarUrl,'https://images.example.invalid/member.png');
  assert.equal(list.threads[0].lastMessage.sender.avatarUrl,list.threads[0].member.avatarUrl);
  assert.equal(list.nextCursor,'cursor');
  const sent=await enrichMessagingAvatars(f.db,T,{message:message('tenant_user',S),threadId:'thread',replayed:true});
  assert.equal(sent.message.sender.avatarUrl,'https://images.example.invalid/staff.png');
  assert.equal(sent.replayed,true);
  assert.deepEqual(await enrichMessagingAvatars(f.db,T,{thread:null}),{thread:null,messageAvatarsV1:true});
  const summary={unansweredCount:2}; assert.equal(await enrichMessagingAvatars(f.db,T,summary),summary);
});

test('foreign and revoked identity links cannot disclose global identity or member photos', async () => {
  const f=fixture();
  f.tables.member[0].tenant_id=OTHER;
  f.tables.tenant_membership[0].tenant_id=OTHER;
  f.tables.tenant_user[0].status='inactive';
  const data=await enrichMessagingAvatars(f.db,T,{messages:[message(),message('tenant_user',S),message('tenant_user',L)]});
  assert.ok(data.messages.every(m=>m.sender.avatarUrl===null));
  assert.equal(data.messageAvatarsV1,true);
  assert.equal(f.calls.some(c=>c.table==='tenant_identity'),false);
});

test('legacy team ids require explicit identity linkage and ambiguous member links do not choose a photo', async () => {
  const f=fixture();
  f.tables.tenant_user[0].identity_id=null;
  assert.equal((await enrichMessagingAvatars(f.db,T,{message:message('tenant_user',L)})).message.sender.avatarUrl,null);
  f.tables.tenant_user[0].identity_id=I;
  f.tables.tenant_membership.push({id:'membership3',tenant_id:T,identity_id:I,status:'active',member_id:M});
  assert.equal((await enrichMessagingAvatars(f.db,T,{message:message('tenant_user',L)})).message.sender.avatarUrl,null);
  f.tables.tenant_identity.find(r=>r.id===I).avatar_url='/photos/team.png';
  assert.equal((await enrichMessagingAvatars(f.db,T,{message:message('tenant_user',L)})).message.sender.avatarUrl,'/photos/team.png');
});

test('member-role staff use their own member photo; names and email never nominate another profile', async () => {
  const f=fixture();
  const m={...message(),sender:{...message().sender,role:'staff',name:'Same name as another member'}};
  const result=await enrichMessagingAvatars(f.db,T,{message:m});
  assert.equal(result.message.sender.avatarUrl,'https://images.example.invalid/member.png');
  assert.equal(result.message.sender.role,'staff');
  assert.ok(f.calls.every(c=>!c.columns.includes('email')));
  const invalid=await enrichMessagingAvatars(f.db,T,{message:message('tenant_user','not-an-id')});
  assert.equal(invalid.message.sender.avatarUrl,null);
});

test('missing or unsafe URLs become null and valid root-relative/HTTP(S) URLs are unchanged', () => {
  for(const value of [null,undefined,'',' javascript:alert(1)','data:image/png;base64,x','//foreign.invalid/x','/\\foreign.invalid/x',
    'https://user:password@host.invalid/a','https://example.invalid/a\nx','/path with space','x'.repeat(4097)]) {
    assert.equal(messagingAvatarUrl(value),null,String(value));
  }
  for(const value of ['/images/a.png','https://images.example.invalid/a.png?v=2&x=3','http://images.example.invalid/a.png']) {
    assert.equal(messagingAvatarUrl(value),value);
  }
});

test('optional provider failure withdraws all enrichment, not a successful message send', async () => {
  const f=fixture(), logs=[]; f.fail='tenant_identity';
  const sent={message:message('tenant_user',S),threadId:'thread',replayed:false};
  const result=await enrichMessagingAvatars(f.db,T,sent,{log:(...args)=>logs.push(args)});
  assert.equal(result.messageAvatarsV1,false);
  assert.equal(result.message.sender.avatarUrl,null);
  assert.equal(result.message.text,sent.message.text);
  assert.equal(result.replayed,false);
  assert.equal(logs.length,1);
  assert.doesNotMatch(JSON.stringify(logs),/private|message|tenant_user|https:/);
  f.fail='member';
  const mixed=await enrichMessagingAvatars(f.db,T,{messages:[message(),message('tenant_user',S)]},{log:()=>{}});
  assert.ok(mixed.messages.every(m=>m.sender.avatarUrl===null),'never return partial lookup after source failure');
});

test('photo lookups time out without holding up chat indefinitely', async () => {
  const logs=[];
  const db={from(){return {select(){return this;},eq(){return this;},in(){return this;},order(){return this;},
    range(){return this;},abortSignal(){return new Promise(()=>{});}};}};
  const result=await enrichMessagingAvatars(db,T,{message:message()},{timeoutMs:10,log:(...args)=>logs.push(args)});
  assert.equal(result.messageAvatarsV1,false);
  assert.equal(result.message.sender.avatarUrl,null);
  assert.equal(logs.length,1);
});
