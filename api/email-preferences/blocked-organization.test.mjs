import test from 'node:test';
import assert from 'node:assert/strict';
import { supabase } from '../_lib/database.js';
import preferences,{generateMemberPreferencesToken} from './index.js';
import unsubscribe from '../_routes/email-campaigns/unsubscribe.js';

test('signed-out blocked-organisation preference links and one-click unsubscribe need no login or delivery eligibility',async()=>{
  const originalFrom=supabase.from,originalRpc=supabase.rpc;
  const category={id:'category',tenant_id:'tenant',name:'News',member_enabled:true,is_active:true};
  const member={id:'member',tenant_id:'tenant',organization_id:'blocked-org',email:'member@example.invalid',
    login_enabled:true,role_id:'member-role',communications_opted_out_all:false};
  const tables={
    member:[member],
    organization:[{id:'blocked-org',tenant_id:'tenant',member_login_blocked:true}],
    communication_category:[category],communication_category_role:[],
    member_communication_preference:[{tenant_id:'tenant',member_id:'member',category_id:'category',is_subscribed:true}],
    tenant:[{id:'tenant',slug:'fixture'}],
    email_campaign_recipient:[{id:'recipient',campaign_id:'campaign',member_id:'member',email:member.email}],
    email_campaign:[{id:'campaign',tenant_id:'tenant',name:'News'}],email_unsubscribe:[],
  };
  const calls=[];
  supabase.from=table=>{
    // Neither organisation access nor session tables may gate opt-outs.
    assert.notEqual(table,'organization');
    assert.ok(Object.hasOwn(tables,table),`Unexpected authentication/delivery lookup ${table}`);
    const filters=[];let single=false,operation='read',payload;
    const q={
      select(){return q;},order(){return q;},
      eq(k,v){filters.push(r=>r[k]===v);return q;},
      in(k,v){filters.push(r=>v.includes(r[k]));return q;},
      single(){single=true;return q;},maybeSingle(){single=true;return q;},
      update(value){operation='update';payload=value;return q;},
      upsert(value){operation='upsert';payload=value;return q;},
      then(resolve){
        let data=tables[table].filter(r=>filters.every(f=>f(r)));
        if(operation==='update')data.forEach(r=>Object.assign(r,payload));
        if(operation==='upsert')tables[table].push(payload);
        resolve({data:single?data[0]||null:data,error:null});
      },
    };return q;
  };
  supabase.rpc=async(name,args)=>{
    calls.push({name,args});
    if(name==='set_email_preference_category_state')tables.member_communication_preference[0].is_subscribed=args.p_is_subscribed;
    else if(name==='set_email_preference_global_state')member.communications_opted_out_all=args.p_opt_out_all;
    else throw new Error(`Unexpected delivery RPC ${name}`);
    return {error:null};
  };
  const response=()=>({statusCode:200,status(code){this.statusCode=code;return this;},
    json(body){this.body=body;return this;},send(body){this.body=body;return this;}});
  const token=generateMemberPreferencesToken('tenant','member');
  const request=async(method,body={},t=token)=>{
    const res=response();await preferences({method,query:{t},body,headers:{}},res);return res;
  };
  try{
    let result=await request('GET');
    assert.equal(result.statusCode,200);
    assert.equal(result.body.categories[0].isSubscribed,true);
    for(const change of ['role','visibility']){
      if(change==='role')tables.communication_category_role=[{tenant_id:'tenant',category_id:'category',role_id:'other-role'}];
      else category.member_enabled=false;
      result=await request('GET');
      assert.deepEqual(result.body.categories,[]);
      result=await request('POST',{action:'set_category_subscription',categoryId:'category',isSubscribed:false});
      assert.equal(result.statusCode,200,'unavailable category still permits opt-out');
      assert.equal(result.body.isSubscribed,false);
      assert.equal((await request('POST',{action:'set_category_subscription',categoryId:'category',isSubscribed:true})).statusCode,403);
    }
    result=await request('POST',{action:'toggle_all',optOutAll:true});
    assert.equal(result.statusCode,200);
    assert.equal(member.communications_opted_out_all,true);
    assert.ok(calls.some(c=>c.name==='set_email_preference_global_state'));
    assert.equal((await request('GET',{},Buffer.from('m:tenant:member:invalid').toString('base64url'))).statusCode,400);
    assert.equal((await request('GET',{},generateMemberPreferencesToken('other-tenant','member'))).statusCode,400);
    const res=response();
    await unsubscribe({method:'POST',query:{t:Buffer.from('campaign:recipient').toString('base64url')},headers:{}},res);
    assert.equal(res.statusCode,200);
    assert.equal(res.body.success,true);
    assert.equal(tables.email_unsubscribe[0].unsubscribe_type,'all');
    const invalid=response();
    await unsubscribe({method:'POST',query:{t:Buffer.from('wrong:recipient').toString('base64url')},headers:{}},invalid);
    assert.equal(invalid.statusCode,400);
  }finally{supabase.from=originalFrom;supabase.rpc=originalRpc;}
});
