// Exercise the real endpoint's authorization/dispatch, with no network or DB.
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

test('preview dispatch keeps staff authorization and never marks attendance; mark forwards explicit deferral only', async () => {
  const fixture = {
    context: { isAuthenticated: true, tenantId: 'tenant', roleId: 'scanner' },
    allowed: true, calls: [],
    resolved: { tenantId: 'tenant', type: 'simple', event: { id: 'event' }, booking: { id: 'booking' }, attendee: {} },
  };
  globalThis.__badgePreviewDispatch = fixture;
  const output = await build({
    entryPoints: ['api/_routes/admin/event-checkin/index.js'], bundle: true, write: false, platform: 'node', format: 'esm',
    plugins: [{ name: 'badge-preview-boundaries', setup(plugin) {
      plugin.onResolve({ filter: /\/_lib\/(database|tenantContext|checkinService|checkinPrint|printStations|checkinBadges|mobileAccess)\.js$/ },
        args => ({ path: args.path.match(/([^/]+)\.js$/)[1], namespace: 'fixture' }));
      plugin.onLoad({ filter: /.*/, namespace: 'fixture' }, args => {
        const code = {
          // Full mobile admission/revocation is covered in mobileAccess.test.mjs.
          mobileAccess: `export const requireMobileCheckinDesk=async()=>true;
            export const mobileAccessHeaders=()=>{};`,
          database: `export const supabase={from(){throw new Error('Unexpected DB access');}};`,
          tenantContext: `export const getTenantContext=async()=>globalThis.__badgePreviewDispatch.context;
            export const hasAdminAccess=async()=>false;
            export const hasFeatureAccess=async(role,feature)=>{const f=globalThis.__badgePreviewDispatch;
              f.calls.push(['feature',role,feature]);return f.allowed;};`,
          checkinService: `export const resolveCheckinToken=async()=>globalThis.__badgePreviewDispatch.resolved;
            export const markCheckin=async()=>{const f=globalThis.__badgePreviewDispatch;f.calls.push(['mark']);
              return {ok:true,resolved:f.resolved,alreadyCheckedIn:false};};
            export const getActorLabel=()=> 'staff';
            const forbidden=()=>{throw new Error('Unexpected attendance operation');};
            export const undoCheckin=forbidden,ensureComplexSessionTokens=forbidden,ensureBookingToken=forbidden,
              getSpeakersByIds=forbidden,getMemberPhotosByEmails=forbidden,buildEventCheckinFlagMap=forbidden,
              getComplexRegisteredSessions=forbidden;`,
          checkinPrint: `export const CHECKIN_PRINT_GET_ACTIONS=new Set(['print-stations']);
            export const CHECKIN_PRINT_POST_ACTIONS=new Set(['print-preview','print-badge']);
            export const createCheckinPrint=()=>({
              handlePost:async(action,body,req,res)=>{globalThis.__badgePreviewDispatch.calls.push(['print',action,body]);return res.status(200).json({data:{}});},
              handleGet:async(action,req,res)=>res.status(200).json({data:{}}),
              afterMark:async(args)=>{globalThis.__badgePreviewDispatch.calls.push(['afterMark',args]);return {outcome:'manual',job:null};}
            });`,
          printStations: `export const latestAttendeeJobsByBooking=()=>{throw new Error('Unexpected dashboard read');};`,
          checkinBadges: `export const createCheckinBadges=()=>async(action,req,res)=>{globalThis.__badgePreviewDispatch.calls.push(['badge',action]);return res.status(200).json({data:{}});};`,
        };
        return { contents: code[args.path], loader: 'js' };
      });
    } }],
  });
  const { default: handler } = await import(`data:text/javascript;base64,${Buffer.from(output.outputFiles[0].text).toString('base64')}`);
  const run = async body => {
    const res = { statusCode: 200, setHeader() {}, status(code) { this.statusCode = code; return this; },
      json(data) { this.body = data; return this; } };
    await handler({ method: 'POST', headers: { authorization: 'Bearer isolated-fixture' }, body, query: {} }, res);
    return res;
  };
  try {
    assert.equal((await run({ action: 'print-preview', attendeeToken: 't', printStationId: 's' })).statusCode, 200);
    assert.equal(fixture.calls.some(c => c[0] === 'mark'), false);
    assert.ok(fixture.calls.some(c => c[0] === 'feature' && c[2] === 'events.event-checkin'));
    for (const [context, allowed, code] of [
      [{ isAuthenticated: false }, true, 401],
      [{ isAuthenticated: true, tenantId: 'tenant' }, true, 403],
      [{ isAuthenticated: true, tenantId: 'tenant', roleId: 'denied' }, false, 403],
    ]) {
      fixture.context = context; fixture.allowed = allowed;
      const count = fixture.calls.filter(c => c[0] === 'print').length;
      assert.equal((await run({ action: 'print-preview', attendeeToken: 't' })).statusCode, code);
      assert.equal(fixture.calls.filter(c => c[0] === 'print').length, count);
    }
    fixture.context = { isAuthenticated: true, tenantId: 'tenant', roleId: 'scanner' };
    fixture.allowed = true;
    for (const flag of [true, false, undefined, 'true']) {
      assert.equal((await run({ action: 'mark', token: 't', printStationId: 's', deferBadgePrint: flag })).statusCode, 200);
      assert.equal(fixture.calls.findLast(c => c[0] === 'afterMark')[1].deferBadgePrint, flag === true);
    }
    assert.equal(fixture.calls.filter(c => c[0] === 'mark').length, 4);
    assert.equal((await run({ action: 'badge-save', token: 'must-never-mark' })).statusCode, 200);
    assert.equal(fixture.calls.filter(c => c[0] === 'mark').length, 4);
  } finally { delete globalThis.__badgePreviewDispatch; }
});
