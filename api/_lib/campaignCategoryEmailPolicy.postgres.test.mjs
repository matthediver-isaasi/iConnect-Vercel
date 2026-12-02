import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';

test('isolated SQL policy, migration defaults, preparation, source union and delivery-time changes',async()=>{
  const h=await createLocalPostgresHarness('category-organization-policy-');
  const run=(program,args,input='')=>{
    const result=spawnSync(program,args,{input,encoding:'utf8',timeout:30000});
    assert.equal(result.status,0,`${program}: ${result.stderr}\n${result.stdout}`);
    return result.stdout.trim();
  };
  let started=false;
  try{
    run('initdb',['-D',h.data,'--no-locale','--encoding=UTF8','--auth=trust','-U','postgres']);
    run('pg_ctl',['-D',h.data,'-l',join(h.root,'postgres.log'),'-o',`-k ${h.socket} -p ${h.port} -c listen_addresses=''`,'-w','start']);
    started=true;
    const args=['-X','-h',h.socket,'-p',String(h.port),'-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1','-q','-t','-A'];
    const sql=s=>run('psql',args,s);
    const file=p=>readFileSync(new URL(p,import.meta.url),'utf8');
    const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
    const tenant=id(1),other=id(2),org=id(3),member=id(4),category=id(5),allowCategory=id(6),foreignCategory=id(7);
    sql(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
      CREATE TABLE tenant(id uuid PRIMARY KEY,plan_code text);
      CREATE TABLE plan(code text PRIMARY KEY,quotas jsonb);
      CREATE TABLE communication_category(id uuid PRIMARY KEY,tenant_id uuid);
      CREATE TABLE organization(id uuid PRIMARY KEY,tenant_id uuid,member_login_blocked boolean);
      CREATE TABLE member(id uuid PRIMARY KEY,tenant_id uuid,email text,first_name text,last_name text,
        organization_id uuid,login_enabled boolean,communications_opted_out_all boolean);
      CREATE TABLE member_communication_preference(id uuid PRIMARY KEY,tenant_id uuid,member_id uuid,category_id uuid,is_subscribed boolean);
      CREATE TABLE email_unsubscribe(id uuid PRIMARY KEY,tenant_id uuid,email text,unsubscribe_type text,communication_category_id uuid);
      CREATE TABLE complex_event_session_checkin(id uuid,tenant_id uuid,booking_id uuid,checked_in_at timestamptz);
      CREATE TABLE audience_list(id uuid PRIMARY KEY,tenant_id uuid,target_audiences jsonb);
      CREATE TABLE form(id uuid PRIMARY KEY,tenant_id uuid,communication_category_id uuid);
      CREATE TABLE email_campaign(id uuid PRIMARY KEY,tenant_id uuid,status text,updated_at timestamptz,
        scheduled_at timestamptz,category_review_required boolean DEFAULT false,sent_count int DEFAULT 0,
        total_recipients int DEFAULT 0,sent_at timestamptz,subject text,communication_category_id uuid,
        target_audiences jsonb,target_type text,target_ids jsonb);
      CREATE TABLE email_campaign_recipient(id uuid PRIMARY KEY,campaign_id uuid REFERENCES email_campaign(id),
        member_id uuid,email text,first_name text,last_name text,status text,sent_at timestamptz,
        mailgun_message_id text,delivery_is_test boolean);
      CREATE TABLE member_inbox_message_state(tenant_id uuid,member_id uuid,recipient_id uuid,is_read boolean,is_archived boolean);
      GRANT SELECT ON email_campaign TO service_role;
      INSERT INTO communication_category VALUES('${category}','${tenant}'),('${allowCategory}','${tenant}'),('${foreignCategory}','${other}');
      ${file('../../migrations/20261001_campaign_preparation.sql')}
      ${file('../../migrations/20261016_campaign_preparation_eligibility_feedback.sql')}
      ${file('../../supabase/migrations/202701010001_optional_campaign_inbox.sql')}
      ${file('../../supabase/migrations/202712110001_category_organization_email_policy.sql')}
      INSERT INTO tenant VALUES('${tenant}','unlimited'); INSERT INTO plan VALUES('unlimited','{}');
      INSERT INTO organization VALUES('${org}','${tenant}',true);
      INSERT INTO member VALUES('${member}','${tenant}','blocked@example.invalid','Blocked','Member','${org}',true,false);
      INSERT INTO member_communication_preference VALUES(gen_random_uuid(),'${tenant}','${member}','${category}',true);
    `);
    assert.equal(sql('SELECT bool_and(send_to_login_blocked_organizations) FROM communication_category;'),'t','all existing categories default enabled');
    sql(`INSERT INTO communication_category(id,tenant_id) VALUES('${id(8)}','${tenant}');`);
    assert.equal(sql(`SELECT send_to_login_blocked_organizations FROM communication_category WHERE id='${id(8)}';`),'t','new category default enabled');
    const source=ids=>JSON.stringify({category_ids:ids,unrestricted:false});
    const independent=JSON.stringify({category_ids:[],unrestricted:true});
    const allowed=(cat,src,email='blocked@example.invalid')=>sql(`SELECT campaign_category_email_allowed('${tenant}','${email}',${cat?`'${cat}'`:'NULL'},'${src}');`);
    assert.equal(allowed(category,source([category])),'t');
    sql(`UPDATE communication_category SET send_to_login_blocked_organizations=false WHERE id='${category}';`);
    assert.equal(allowed(category,independent),'f','campaign category applies to every source including external duplicates');
    assert.equal(allowed(null,source([category])),'f','category source restriction');
    assert.equal(allowed(null,source([category,allowCategory])),'t','source categories form an OR');
    assert.equal(allowed(category,source([allowCategory])),'f','selected category is a conjunction');
    assert.equal(allowed(null,source([category]),'external-only@example.invalid'),'t','external-only is unaffected');
    assert.equal(allowed(null,source([foreignCategory])),'f','foreign category cannot authorize tenant members');
    sql(`UPDATE organization SET member_login_blocked=false WHERE id='${org}';`);
    assert.equal(allowed(category,independent),'t','unblocked organisation');
    // No automatic login-gate or system-settings query exists in this policy.
    sql(`UPDATE member SET organization_id=NULL WHERE id='${member}';`);
    assert.equal(allowed(category,independent),'t','no organisation');
    sql(`UPDATE member SET organization_id='${org}',login_enabled=false WHERE id='${member}';`);
    assert.equal(allowed(allowCategory,independent),'f','enabled option never overrides individual login');
    sql(`UPDATE member SET login_enabled=true WHERE id='${member}'; UPDATE organization SET member_login_blocked=true WHERE id='${org}';`);
    assert.equal(sql(`SELECT has_function_privilege('anon','campaign_category_email_eligibility(uuid,uuid,jsonb,uuid)','execute');`),'f');
    assert.equal(sql(`SELECT has_function_privilege('authenticated','campaign_category_email_allowed(uuid,text,uuid,jsonb)','execute');`),'f');
    assert.equal(sql(`SELECT has_function_privilege('service_role','campaign_category_email_eligibility(uuid,uuid,jsonb,uuid)','execute');`),'t');

    const prepare=(n,selected,candidates,inbox=false)=>{
      const campaign=id(n),generation=id(n+1),owner=id(n+2);
      sql(`INSERT INTO email_campaign(id,tenant_id,status,updated_at,communication_category_id,deliver_to_inbox_when_opted_out)
        VALUES('${campaign}','${tenant}','draft',now(),${selected?`'${selected}'`:'NULL'},${inbox});
        SELECT campaign_preparation_begin('${campaign}','${tenant}',(SELECT updated_at FROM email_campaign WHERE id='${campaign}'),'draft',NULL,'${generation}');
        SELECT campaign_preparation_step('${generation}','${owner}','claim');`);
      const step=(action,payload={})=>sql(`SELECT campaign_preparation_step('${generation}','${owner}','${action}','${JSON.stringify(payload)}');`);
      step('stream',{segment:0,expected:{},continuation:{},done:true,facts:[],candidates});
      step('stream_resolved');
      step('global_consent',{cursor:0}); step('global_consent',{cursor:candidates.length});
      return {campaign,generation,step};
    };
    const candidate=src=>({email:'blocked@example.invalid',member_id:member,category_email_provenance:JSON.parse(src)});
    // First restricted category row is retained for inbox, but a later valid
    // source still allows its email. Opposite order has the same result.
    for(const reverse of [false,true]){
      const candidates=[candidate(source([category])),candidate(source([allowCategory]))];
      if(reverse)candidates.reverse();
      const p=prepare(reverse?30:20,null,candidates,true);
      p.step('consent',{cursor:0}); p.step('consent',{cursor:2});
      assert.equal(sql(`SELECT total FROM campaign_preparation WHERE id='${p.generation}';`),'1','dedup does not inflate total');
      assert.equal(sql(`SELECT recipient->>'inbox_only' FROM campaign_preparation_recipient WHERE generation='${p.generation}';`),'false');
      p.step('quota'); p.step('insert',{cursor:0});
      assert.ok(sql(`SELECT category_email_provenance FROM email_campaign_recipient WHERE campaign_id='${p.campaign}';`).includes(allowCategory),'promoted recipients retain source evidence');
      const evaluate=()=>sql(`SET ROLE service_role; SELECT allowed FROM campaign_category_email_eligibility(
        '${tenant}',NULL,jsonb_build_array(jsonb_build_object('email','blocked@example.invalid','source',
          (SELECT recipient->'category_email_provenance' FROM campaign_preparation_recipient WHERE generation='${p.generation}'))),'${p.campaign}');`);
      assert.equal(evaluate(),'t');
      sql(`UPDATE communication_category SET send_to_login_blocked_organizations=false WHERE id='${allowCategory}';`);
      assert.equal(evaluate(),'f','current policy checked after preparation, including resumed submissions');
      sql(`UPDATE communication_category SET send_to_login_blocked_organizations=true WHERE id='${allowCategory}';`);
    }
    const p=prepare(40,category,[candidate(independent)],true);
    p.step('consent',{cursor:0});p.step('consent',{cursor:1});
    assert.equal(sql(`SELECT recipient->>'inbox_only' FROM campaign_preparation_recipient WHERE generation='${p.generation}';`),'true','organisation policy does not remove inbox');
    const blocked=prepare(50,category,[candidate(independent)]);
    blocked.step('consent',{cursor:0});
    assert.equal(sql(`SELECT count(*) FROM campaign_preparation_recipient WHERE generation='${blocked.generation}';`),'0','SQL preparation excludes blocked campaign category');
    sql(`INSERT INTO audience_list VALUES('${id(60)}','${tenant}',
      '[{"type":"communication_category","ids":["${category}","${allowCategory}"]}]');
      UPDATE email_campaign SET communication_category_id=NULL,target_audiences=
        '[{"type":"audience_list","ids":["${id(60)}"]}]' WHERE id='${blocked.campaign}';`);
    const legacy=()=>sql(`SET ROLE service_role; SELECT allowed FROM campaign_category_email_eligibility(
      '${tenant}',NULL,'[{"email":"blocked@example.invalid","source":null}]','${blocked.campaign}');`);
    assert.equal(legacy(),'f','missing historical provenance cannot borrow an unrelated permitted category');
    sql(`UPDATE communication_category SET send_to_login_blocked_organizations=true WHERE id='${category}';`);
    assert.equal(legacy(),'t','legacy source keeps default-enabled delivery');
    sql(`UPDATE organization SET member_login_blocked=false WHERE id='${org}';
      INSERT INTO organization VALUES('${id(61)}','${other}',true);
      INSERT INTO member(id,tenant_id,email,organization_id,login_enabled)
        VALUES('${id(62)}','${other}','blocked@example.invalid','${id(61)}',false);`);
    assert.equal(allowed(category,independent),'t','other-tenant address and organisation cannot restrict this tenant');
    const original=sql(`SELECT is_subscribed FROM member_communication_preference WHERE member_id='${member}';`);
    assert.equal(original,'t','delivery policy never rewrites subscription preferences');
  }finally{
    if(started)run('pg_ctl',['-D',h.data,'-m','immediate','-w','stop']);
    await h.cleanup();
  }
});
