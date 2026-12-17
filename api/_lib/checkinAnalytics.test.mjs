import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import cookieSignature from 'cookie-signature';
import { parseAnalyticsQuery, checkinAnalytics } from './checkinAnalytics.js';

const eventId='11111111-1111-4111-8111-111111111111';
const query={action:'analytics',eventId,eventType:'simple'};
const response=()=>({headers:{},setHeader(k,v){this.headers[k]=v;},status(s){this.statusCode=s;return this;},
  json(value){this.body=value;return this;}});
const sample=(window=60)=>({eventId,eventType:'simple',countingPolicy:{unit:'attendee_booking_checkins'},
  coverage:{currentCheckins:0},leaderboard:{entries:[],unattributedTotal:0},
  activity:{buckets:Array.from({length:window},()=>({count:0}))}});

test('strict scalar parameters, default and bounded integer windows; collapsed duplicate detection',()=>{
  assert.equal(parseAnalyticsQuery({query}).windowMinutes,60);
  for (const n of ['1','1440']) assert.equal(parseAnalyticsQuery({query:{...query,windowMinutes:n}}).windowMinutes,Number(n));
  for (const [key,values] of Object.entries({
    eventId:[undefined,'','not-uuid',[eventId],{},eventId+' '],
    eventType:[undefined,'','Simple','other',['simple']],
    windowMinutes:['','0','1441','1.1','1e2','-1','Infinity','NaN',' 60','60 ',['60'],60,{}],
    action:[['analytics'],'other',undefined],
  })) for (const value of values) assert.throws(()=>parseAnalyticsQuery({query:{...query,[key]:value}}),undefined,`${key}: ${value}`);
  for(const key of Object.keys(query).concat('windowMinutes')) {
    assert.throws(()=>parseAnalyticsQuery({query,url:`/?${key}=x&${key}=y`}),/Repeated/);
  }
});

test('isolated aggregate read, scoped RPC arguments, no caching, predictable failures',async()=>{
  const calls=[],db={rpc:async(...args)=>{calls.push(args);return {data:sample()};}};
  const res=response();
  await checkinAnalytics({query},res,{tenantId:'tenant'},db);
  assert.equal(res.statusCode,200);
  assert.deepEqual(calls,[['event_checkin_analytics',{p_tenant_id:'tenant',p_event_id:eventId,p_event_type:'simple',p_window_minutes:60}]]);
  assert.match(res.headers['Cache-Control'],/no-store/);
  assert.match(res.headers.Vary,/Authorization/);
  const invalid=response();
  await checkinAnalytics({query:{...query,eventId:'bad'}},invalid,{tenantId:'tenant'},db);
  assert.equal(invalid.statusCode,400);
  assert.equal(calls.length,1);
  for(const result of [{data:null},{error:{code:'PGRST202'}},{error:{code:'42703'}},{error:{code:'57014'}},
    {data:{}},{data:{...sample(),activity:{buckets:[]}}}]) {
    const r=response();
    await checkinAnalytics({query},r,{tenantId:'tenant'},{rpc:async()=>result});
    assert.equal(r.statusCode,result.data===null?404:503);
    assert.equal(r.body.code,result.data===null?'EVENT_NOT_FOUND':'ANALYTICS_UNAVAILABLE');
    assert.ok(!('data' in r.body));
  }
  const failed=response();
  await checkinAnalytics({query},failed,{tenantId:'tenant'},{rpc:async()=>{throw new Error('private query');}});
  assert.equal(failed.statusCode,503);
  assert.ok(!JSON.stringify(failed.body).includes('private query'));
});

// Bundle the real endpoint with explicit boundaries for unrelated printing and
// authentication infrastructure. Authorization decisions below exercise the
// real endpoint's authorize(), not a replacement endpoint. Session transport
// itself is covered separately by the existing session tests.
async function endpointFixture() {
  const fixture={context:{isAuthenticated:true,tenantId:'tenant',tenantUserId:'staff'},
    admin:true,feature:false,calls:[],rpcResult:{data:sample()}};
  globalThis.__checkinAnalyticsFixture=fixture;
  const output=await build({
    entryPoints:['api/_routes/admin/event-checkin/index.js'],bundle:true,write:false,platform:'node',format:'esm',
    plugins:[{name:'analytics-boundaries',setup(plugin){
      plugin.onResolve({filter:/\/_lib\/(database|tenantContext|checkinService|checkinPrint|checkinBadges|printStations|mobileAccess)\.js$/},
        args=>({path:args.path.match(/([^/]+)\.js$/)[1],namespace:'fixture'}));
      plugin.onLoad({filter:/.*/,namespace:'fixture'},args=>{
        const code={
          mobileAccess:`export const requireMobileCheckinDesk=async()=>true;
            export const mobileAccessHeaders=()=>{};`,
          database:`export const supabase={rpc:async(...args)=>{const f=globalThis.__checkinAnalyticsFixture;f.calls.push(['rpc',...args]);return f.rpcResult;},
            from:()=>{throw new Error('Analytics entered dashboard/attendee reads');}};`,
          tenantContext:`export const getTenantContext=async(req)=>{const f=globalThis.__checkinAnalyticsFixture;f.calls.push(['auth',req.headers]);return f.context;};
            export const hasAdminAccess=async()=>globalThis.__checkinAnalyticsFixture.admin;
            export const hasFeatureAccess=async(role,feature)=>{globalThis.__checkinAnalyticsFixture.calls.push(['feature',role,feature]);return globalThis.__checkinAnalyticsFixture.feature;};`,
          checkinService:`const forbidden=()=>{throw new Error('Analytics touched attendance or tokens');};
            export const resolveCheckinToken=forbidden,markCheckin=forbidden,undoCheckin=forbidden,getActorLabel=forbidden,
            ensureComplexSessionTokens=forbidden,ensureBookingToken=forbidden,getSpeakersByIds=forbidden,
            getMemberPhotosByEmails=forbidden,buildEventCheckinFlagMap=forbidden,getComplexRegisteredSessions=forbidden;`,
          checkinPrint:`export const CHECKIN_PRINT_GET_ACTIONS=new Set(),CHECKIN_PRINT_POST_ACTIONS=new Set();
            export const createCheckinPrint=()=>new Proxy({},{get(){throw new Error('Analytics touched printing');}});`,
          checkinBadges:`export const createCheckinBadges=()=>()=>{throw new Error('Analytics touched badge editing');};`,
          printStations:`export const latestAttendeeJobsByBooking=()=>{throw new Error('Analytics touched print jobs');};`,
        };
        return {contents:code[args.path],loader:'js'};
      });
    }}],
  });
  const {default:handler}=await import(`data:text/javascript;base64,${Buffer.from(output.outputFiles[0].text).toString('base64')}`);
  return {fixture,handler};
}

test('real endpoint dispatch and authorization remain independent of dashboard, tokens and printing',async()=>{
  const {fixture:f,handler}=await endpointFixture();
  try {
    for(const headers of [{cookie:'iconnect.sid=fixture'},{authorization:'Bearer fixture'}]) {
      const res=response();
      await handler({method:'GET',headers,query:{...query,token:'must-not-resolve',sessionId:'must-not-filter'}},res);
      assert.equal(res.statusCode,200);
      assert.deepEqual(f.calls.findLast(c=>c[0]==='auth')[1],headers);
    }
    f.admin=false;f.feature=true;f.context={isAuthenticated:true,tenantId:'tenant',roleId:'scanner'};
    let res=response();
    await handler({method:'GET',headers:{},query},res);
    assert.equal(res.statusCode,200);
    assert.ok(f.calls.some(c=>c[0]==='feature'&&c[2]==='events.event-checkin'));
    for(const context of [{isAuthenticated:false},{isAuthenticated:true,tenantId:'tenant'},
      {isAuthenticated:true,tenantId:'tenant',roleId:'denied'},{isAuthenticated:true}]) {
      f.context=context;f.feature=false;
      const before=f.calls.filter(c=>c[0]==='rpc').length;
      res=response();await handler({method:'GET',headers:{},query},res);
      assert.equal(res.statusCode,!context.isAuthenticated?401:!context.tenantId?400:403);
      assert.match(res.headers['Cache-Control'],/no-store/);
      assert.equal(f.calls.filter(c=>c[0]==='rpc').length,before);
    }
    f.context={isAuthenticated:true,tenantId:'tenant'};f.admin=true;
    for(const bad of [
      {query:{...query,action:['analytics','events']}},
      {query:{...query,action:'events'},url:'/?action=analytics&action=events'},
      {query:{...query,eventId:[eventId,eventId]}},
    ]) {
      res=response();await handler({method:'GET',headers:{},...bad},res);
      assert.equal(res.statusCode,400);
    }
    f.rpcResult={error:{code:'PGRST202'}};
    res=response();await handler({method:'GET',headers:{},query},res);
    assert.equal(res.statusCode,503);
  } finally {delete globalThis.__checkinAnalyticsFixture;}
});

test('actual session reader accepts signed cookies and bearer-only sessions, rejects cookie IDs replayed as bearer',async()=>{
  const state={sessions:{
    web:{sess:{userType:'tenant_user',tenantUserId:'staff',tenantId:'tenant'},expire:'2099-01-01'},
    mobile:{sess:{userType:'tenant_user',tenantUserId:'staff',tenantId:'tenant',authMethod:'bearer'},expire:'2099-01-01'},
  }};
  globalThis.__analyticsSessionFixture=state;
  const output=await build({
    entryPoints:['api/_lib/session.js'],bundle:true,write:false,platform:'node',format:'esm',
    banner:{js:`import {createRequire} from 'node:module'; const require=createRequire(${JSON.stringify(import.meta.url)});`},
    define:{'process.env.SESSION_SECRET':JSON.stringify('isolated-analytics-cookie-secret')},
    plugins:[{name:'session-boundary',setup(plugin){
      plugin.onResolve({filter:/\.\/(database|organisationLoginGate|memberLoginEvidence)\.js$/},
        args=>({path:args.path,namespace:'fixture-session'}));
      plugin.onLoad({filter:/.*/,namespace:'fixture-session'},args=>({contents:args.path.includes('database')
        ? `export const supabase={from(table){if(table!=='session')throw new Error('Unexpected auth table');let sid;
            const q={select(){return q;},eq(k,v){sid=v;return q;},async maybeSingle(){return {data:globalThis.__analyticsSessionFixture.sessions[sid]||null};}};return q;}};`
        : args.path.includes('organisationLoginGate')
          ? `export const evaluateMemberOrganisationLoginAccess=()=>{throw new Error('Unexpected member lookup');};`
          : `export const stampMemberLoginSession=()=>{throw new Error('Unexpected session write');};`,loader:'js'}));
    }}],
  });
  try {
    const {getSession}=await import(`data:text/javascript;base64,${Buffer.from(output.outputFiles[0].text).toString('base64')}`);
    const signed=cookieSignature.sign('web','isolated-analytics-cookie-secret');
    assert.equal((await getSession({headers:{cookie:`iconnect.sid=${encodeURIComponent(`s:${signed}`)}`}})).data.tenantId,'tenant');
    assert.equal((await getSession({headers:{authorization:'Bearer mobile'}})).data.tenantId,'tenant');
    assert.equal(await getSession({headers:{authorization:'Bearer web'}}),null);
    assert.equal(await getSession({headers:{authorization:'Bearer absent'}}),null);
    assert.equal(await getSession({headers:{cookie:'iconnect.sid=s:bad.signature',authorization:'Bearer mobile'}}),null);
  } finally {delete globalThis.__analyticsSessionFixture;}
});
