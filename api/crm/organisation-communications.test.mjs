import test from 'node:test';
import assert from 'node:assert/strict';
import { engagementFixture, engagementContext, eid } from '../../tests/fixtures/organisationEngagementDb.mjs';
import { createOrganisationEngagementHandler } from './organisation-engagement.js';
import { communicationsComparison, communicationsTrend } from '../_lib/organisationCommunications.js';
import { __setRoleAccessOverlayForTests } from '../_lib/roleVisibility.js';
__setRoleAccessOverlayForTests([]);

const now = new Date('2026-12-07T12:00:00Z');
const totals = (sent = 0, opened = 0, optOuts = 0) => ({ sent, opened, optOuts });
const result = () => ({ rows: [{ id: eid(50), title: 'Organisation campaign', subject: 'Retained subject',
  date: '2026-12-01T00:00:00Z', ...totals(80,20,2) }], total: 105, summary: totals(1200,300,3),
  current: totals(80,20,2), previous: totals(40,0,1), undatedSent: 2 });
function fixture() {
  const db = engagementFixture();
  db.rpcCalls = [];
  db.rpcResult = result();
  db.rpc = async (name, params) => {
    db.rpcCalls.push({ name, params });
    return { data: db.rpcError ? null : db.rpcResult, error: db.rpcError };
  };
  return db;
}
async function request(db, query = {}, options = {}) {
  const res = { statusCode: 200, headers: {}, setHeader(k,v) { this.headers[k]=v; },
    status(n) { this.statusCode=n;return this; }, json(body) {this.body=body;return this;} };
  await createOrganisationEngagementHandler({ db, getTenantContext: async () => options.context || engagementContext,
    hasAdminAccess: async () => options.admin !== false, now: () => now })({
    method:'GET', query: { organizationId:eid(10), view:'communications', ...query },
  },res);
  return res;
}
test('bounded independent communications read: full-result totals, dates, selected scope and private projection', async () => {
  const db=fixture();
  const res=await request(db,{communicationsPage:'3', memberId:eid(20), includeDisabled:'true', eventRegistration:'none'});
  assert.equal(res.statusCode,200);
  const c=res.body.communications;
  assert.deepEqual([c.summary.sent,c.summary.opened,c.summary.openRate,c.total,c.page,c.pageSize],[1200,300,25,105,3,50]);
  assert.deepEqual(c.comparison.metrics.sent,{current:80,previous:40,change:40,percentChange:100});
  assert.equal(c.comparison.metrics.opened.percentChange,null);
  assert.equal(c.comparison.noPreviousSends,false);
  assert.deepEqual(db.rpcCalls,[{name:'crm_organisation_communications_v1',params:{
    p_tenant_id:eid(1),p_organization_id:eid(10),p_include_disabled:true,p_member_id:eid(20),
    p_start:null,p_end:null,p_page:3,p_current_start:'2026-09-08',p_current_end:'2026-12-06',
    p_previous_start:'2026-06-10',p_previous_end:'2026-09-07',p_as_of:now.toISOString(),
  }}]);
  assert.ok(db.calls.every(c=>['organization','member','role','role_access_item','system_settings'].includes(c.table)),
    'communications paging does not compute unrelated categories');
  assert.equal(res.headers['Cache-Control'],'private, no-store');
  assert.equal(res.headers.Vary,'Cookie, Authorization');
  assert.doesNotMatch(JSON.stringify(res.body),/@example|memberNames|recipient_id|href/);
});
test('EMS canonical, parent, per-member and overlay restrictions prevent RPC access', async () => {
  for (const options of [
    { excluded:['communication.management'] }, {excluded:['communication']}, {memberExcludedFeatures:['communication.management']},
    {excluded:['restricted-ems-parent'],overlay:true},
  ]) {
    const db=fixture();
    db.tables.role[0].excluded_features=options.excluded || [];
    if(options.overlay) db.tables.role_access_item=[
      {id:eid(700),item_key:'restricted-ems-parent',item_type:'module'},
      {id:eid(701),item_key:'communication.management',item_type:'page',parent_id:eid(700)},
    ];
    const res=await request(db,{}, {context:{...engagementContext,memberExcludedFeatures:options.memberExcludedFeatures || []}});
    assert.equal(res.body.communications.state,'restricted');
    assert.equal(db.rpcCalls.length,0);
    assert.equal(res.body.communications.summary,undefined);
    const dashboard=await request(db,{view:undefined});
    assert.equal(dashboard.statusCode,200);
    assert.equal(dashboard.body.categories.events.state,'empty');
  }
});
test('CRM admin, tenant, member and parameter validation rejects before communication reads',async()=>{
  for (const [query,options,status] of [
    [{},{admin:false},403], [{},{context:{...engagementContext,isAuthenticated:false}},401],
    [{},{context:{...engagementContext,tenantMismatch:true}},409],
    [{organizationId:eid(11)},{},404], [{memberId:eid(23)},{},404], [{memberId:eid(21)},{},404],
    [{communicationsPage:'0'},{},400], [{communicationsPage:'1.5'},{},400], [{communicationsPage:'10001'},{},400],
    [{includeDisabled:'yes'},{},400], [{period:'custom',startDate:'2026-12-02',endDate:'2026-12-01'},{},400],
    [{view:'unknown'},{},400], [{memberId:eid(20),eventRegistration:'bogus'},{},400],
  ]){
    const db=fixture(),res=await request(db,query,options);
    assert.equal(res.statusCode,status,JSON.stringify(query));
    assert.equal(db.rpcCalls.length,0);
  }
  for(const excluded of ['crm.members','crm.organisations','admin.role-management']){
    const db=fixture(); db.tables.role[0].excluded_features=[excluded];
    assert.equal((await request(db)).statusCode,403);
    assert.equal(db.rpcCalls.length,0);
  }
});
test('deleted lifecycle markers are honored before member selection without requiring optional columns',async()=>{
  for(const marker of ['deleted_at','anonymised_at','anonymized_at','is_deleted']){
    const db=fixture();
    db.tables.member[0][marker]=marker==='is_deleted'?true:'2026-01-01';
    assert.equal((await request(db,{memberId:eid(20)})).statusCode,404);
    assert.equal(db.rpcCalls.length,0);
  }
});
test('missing, restricted, failed and verified-empty sources remain distinguishable; source errors are independent',async()=>{
  for(const [code,state] of [['PGRST202','not_recorded'],['42883','not_recorded'],['42703','not_recorded'],['42P01','not_recorded'],['XX000','error']]){
    const db=fixture();db.rpcError={code};
    const res=await request(db);
    assert.equal(res.statusCode,200);
    assert.equal(res.body.communications.state,state);
    assert.equal(res.body.communications.summary,undefined);
    assert.equal((await request(db,{view:undefined})).body.categories.events.state,'empty');
  }
  const db=fixture();db.rpcResult={rows:[],total:0,summary:totals(),current:totals(),previous:totals(),undatedSent:0};
  const c=(await request(db)).body.communications;
  assert.equal(c.state,'empty');
  assert.deepEqual(c.summary,{...totals(),openRate:null});
  assert.equal(c.comparison.noPreviousSends,true);
  for(const malformed of [null,{}, {...result(),total:null},{...result(),summary:{sent:12}},{...result(),rows:null},
    {...result(),rows:[{...result().rows[0],opened:1000}]},
    {...result(),rows:Array.from({length:51},()=>result().rows[0])}]){
    db.rpcResult=malformed;
    assert.equal((await request(db)).body.communications.state,'error');
  }
});
test('comparison uses equal-length complete UTC days, leap boundaries, and nonzero-baseline percentages only',()=>{
  const all=communicationsComparison({start:null,end:null},new Date('2026-12-07T00:00:00Z'));
  assert.deepEqual(all.current,{start:'2026-09-08',end:'2026-12-06'});
  assert.deepEqual(all.previous,{start:'2026-06-10',end:'2026-09-07'});
  assert.deepEqual(communicationsComparison({start:'2024-02-29',end:'2024-03-01'},now).previous,{start:'2024-02-27',end:'2024-02-28'});
  assert.deepEqual(communicationsComparison({start:'2026-01-01',end:'2026-12-31'},now).previous,{start:'2025-01-01',end:'2025-12-31'});
  assert.deepEqual(communicationsTrend(5,0),{current:5,previous:0,change:5,percentChange:null});
  assert.deepEqual(communicationsTrend(0,2),{current:0,previous:2,change:-2,percentChange:-100});
});
