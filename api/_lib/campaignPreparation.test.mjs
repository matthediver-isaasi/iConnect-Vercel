import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareCampaignAudience, preparationContext, isRetryablePreparationError } from './campaignPreparation.js';
import { resolveEventSurveyAudience } from './eventSurveyAudience.js';
import { resolvePreparationChunk } from './campaignPreparationStream.js';
import { resolveSpeakerAudience, validateSpeakerAudienceSegments } from './eventSpeakerAudience.js';
import { organizationGroupConditionError } from '../../shared/audienceOrganizationGroup.js';

process.env.SUPABASE_URL = 'https://campaign-preparation.invalid';
process.env.SUPABASE_SERVICE_KEY = 'isolated-test-key';
const { default: audienceListHandler } = await import('../audience-lists.js');
const { getTargetRecipients, applyConditionToQuery, applyPrefValueCondition, campaignReadBudget, checkCampaignBatchGate } = await import('./campaignService.js');
const { supabase } = await import('./database.js');

test('speaker preview and resumed preparation share assignments, identities, suppression and deduplication', async () => {
  const segment = { type: 'event_speakers', ids: ['simple', 'complex'], events: [
    { id: 'simple', source: 'event' }, { id: 'complex', source: 'complex_event' },
  ] };
  const speaker = (id, extra = {}) => ({ id, tenant_id: 'tenant', email: `${id}@example.com`, is_active: true, ...extra });
  const many = Array.from({ length: 405 }, (_, i) => speaker(`bulk-${String(i).padStart(3, '0')}`));
  const tables = {
    event: [{ id: 'simple', tenant_id: 'tenant', speaker_ids: ['linked', 'external', 'duplicate', 'inactive', 'missing', 'bad', 'foreign', 'dangling', 'no-member-email', 'deleted', 'optout', 'unsub', ...many.map(s => s.id)] }],
    complex_event: [{ id: 'complex', tenant_id: 'tenant', speaker_ids: ['external'] }],
    event_agenda_item: Array.from({ length: 205 }, (_, i) => ({ id: `agenda-${String(i).padStart(3, '0')}`, tenant_id: 'tenant', event_id: 'simple', speaker_ids: ['agenda-speaker'] })),
    complex_event_session: [{ id: 'session', tenant_id: 'tenant', complex_event_id: 'complex', speaker_ids: ['session-speaker', 'external'] }],
    speaker: [speaker('linked', { member_id: 'member' }), speaker('external', { email: ' EXTERNAL@example.com ' }),
      speaker('inactive', { is_active: false }), speaker('bad', { email: 'invalid' }),
      speaker('foreign', { tenant_id: 'other' }), speaker('dangling', { member_id: 'foreign-member' }),
      speaker('duplicate', { email: 'external@example.com' }),
      speaker('no-member-email', { member_id: 'no-email' }), speaker('deleted', { email: 'deleted_person@deleted.local' }),
      speaker('optout', { member_id: 'opted-member' }), speaker('unsub'),
      speaker('agenda-speaker'), speaker('session-speaker'), ...many],
    member: [{ id: 'member', tenant_id: 'tenant', email: 'member@example.com' },
      { id: 'no-email', tenant_id: 'tenant', email: null },
      { id: 'opted-member', tenant_id: 'tenant', email: 'opted@example.com', communications_opted_out_all: true }],
    booking: [{ id: 'attendee-only', tenant_id: 'tenant', event_id: 'simple', status: 'confirmed', attendee_email: 'attendee@example.com' }],
    email_unsubscribe: [{ id: 'unsub', tenant_id: 'tenant', email: 'unsub@example.com', unsubscribe_type: 'all' }],
  };
  const model = fixture(tables, [segment, { type: 'individual_members', ids: ['member'] }]);
  const preview = await preparationContext.run({ db: model.db }, () => getTargetRecipients(model.state.snapshot, 'tenant'));
  assert.equal(preview.success, true, preview.error);
  const addresses = new Set(preview.recipients.map(r => r.email));
  assert.equal(addresses.size, 409);
  assert.ok(addresses.has('member@example.com'));
  assert.ok(!addresses.has('linked@example.com'));
  assert.ok(!addresses.has('attendee@example.com'));
  const external = preview.recipients.find(r => r.email === 'external@example.com');
  assert.equal(external.member_id, null);
  const count = await preparationContext.run({ db: model.db }, () => getTargetRecipients(model.state.snapshot, 'tenant', true));
  assert.equal(count.count, addresses.size);
  model.crashAfter = 'chunk';
  for (let attempt = 0; attempt < 400 && model.state.phase !== 'complete'; attempt++) {
    await model.run({ resolveChunk: resolvePreparationChunk });
  }
  assert.equal(model.state.phase, 'complete', 'many agenda assignments must make forward progress');
  assert.deepEqual(new Set(model.recipients.keys()), addresses);
  const bypass = await preparationContext.run({ db: model.db }, () => getTargetRecipients({ ...model.state.snapshot, ignore_opt_outs: true }, 'tenant'));
  assert.equal(bypass.recipients.length, 411);
  tables.member_communication_preference = [{ tenant_id: 'tenant', member_id: 'member', category_id: 'category', is_subscribed: true }];
  tables.email_unsubscribe.push({ id: 'category-unsub', tenant_id: 'tenant', email: 'external@example.com',
    unsubscribe_type: 'category', communication_category_id: 'category' });
  const category = await preparationContext.run({ db: model.db }, () => getTargetRecipients({
    ...model.state.snapshot, communication_category_id: 'category',
  }, 'tenant'));
  assert.equal(category.success, true, category.error);
  assert.equal(category.recipients.length, 408);
  assert.ok(category.recipients.some(r => r.email === 'member@example.com'));
  await assert.rejects(validateSpeakerAudienceSegments(model.db, 'other', [segment]), /inaccessible/);
  await assert.rejects(resolveSpeakerAudience(model.db, 'tenant', { ...segment, events: [{ id: 'simple', source: 'wrong' }] }), /event kind/);
  await assert.rejects(resolveSpeakerAudience({ from() { throw new Error('Source unavailable'); } }, 'tenant', segment), /Source unavailable/);
});

// Any escape from the journal/client injected into a test is a failure, never
// a real database read/write.
supabase.from = () => { throw new Error('Unexpected non-journal database access'); };
supabase.rpc = () => { throw new Error('Unexpected non-journal RPC'); };

function fixture(tables, segments = [{ type: 'all_members', ids: [] }]) {
  const state = {
    id: 'generation', campaign_id: 'campaign', tenant_id: 'tenant',
    snapshot: { id: 'campaign', tenant_id: 'tenant', status: 'preparing',
      sent_at: '2026-01-01T00:00:00Z', target_audiences: segments },
    phase: 'resolve', segment: 0, cursor: 0, total: 0, continuation: {},
  };
  const model = {
    state, clock: 0, journal: [], staged: new Map(), recipients: new Map(),
    sourceReads: new Map(), actions: [], status: 'preparing', pageSizes: [],
    sourceCost: 700, writeCost: 20, quotaAllowed: true,
    facts: new Map(), candidates: [], sourceQueries: [],
  };
  const db = {
    from(table) {
      const filters = []; let start = 0; let end = Infinity; let single = false; let max = Infinity;
      let after = '', ordering, columns, regexIdentity='';
      const query = {
        select(value) { columns=value; return this; },
        eq(k,v) { filters.push(r => k.split('.').reduce((o,key)=>o?.[key],r) === v); return this; },
        neq(k,v) { filters.push(r => r[k] !== v); return this; },
        or(expression) {
          if (expression.startsWith('value.eq.')) {
            const choices = [...expression.matchAll(/value\.eq\.("(?:\\.|[^"\\])*")/g)].map(m => JSON.parse(m[1]));
            filters.push(r => choices.some(v => r.value === v || r.value?.includes(JSON.stringify(v))));
            return this;
          }
          const emails = [...expression.matchAll(/email\.ilike\.([^,]+)/g)].map(m => m[1].replaceAll('"','').toLowerCase());
          filters.push(r => emails.includes(r.email?.toLowerCase()));
          return this;
        },
        is(k,v) { filters.push(r => r[k] === v); return this; },
        filter(k,op,v) { assert.equal(op,'imatch');regexIdentity=JSON.stringify([k,op,v]);const regex=new RegExp(v,'i');filters.push(r=>regex.test(r[k] || ''));return this; },
        in(k,v) { filters.push(r => v.includes(r[k])); return this; },
        not(k,op,v) {
          if (op === 'ilike') filters.push(r => !r[k]?.startsWith('deleted_'));
          else if(op === 'is') filters.push(r => k.split('.').reduce((o,key)=>o?.[key],r) !== v);
          return this;
        },
        gte(k,v) { filters.push(r => r[k] >= v); return this; },
        lt(k,v) { filters.push(r => r[k] < v); return this; },
        gt(k,v) { after=String(v); filters.push(r => r[k] > v); return this; },
        order(k) { ordering=k; return this; },
        range(a,b) { start=a; end=b; return this; },
        limit(n) { max=n; return this; },
        single() { single=true; return this; },
        maybeSingle() { single=true; return this; },
        abortSignal() { return this; },
        async then(resolve, reject) {
          try {
            const journal = table === 'campaign_preparation_read';
            model.clock += journal ? 2 : model.sourceCost;
            if (!journal) {
              model.sourceQueries.push({table,columns});
              const key = `${table}:${start}:${after}:${regexIdentity}:${columns}`;
              model.sourceReads.set(key,(model.sourceReads.get(key)||0)+1);
            }
            if (model.failTable === table) throw new Error('Source unavailable');
            const source = journal ? model.journal : table === 'campaign_preparation_fact'
              ? [...model.facts.values()] : tables[table] || [];
            const rows = source.filter(row => filters.every(f => f(row)))
              .sort((a,b) => ordering ? (a[ordering] < b[ordering] ? -1 : a[ordering] > b[ordering] ? 1 : 0) : 0)
              .slice(start,end+1).slice(0,max);
            if (journal) model.pageSizes.push(rows.length);
            return resolve({ data: structuredClone(single ? rows[0] || null : rows), error: null });
          } catch (error) { return reject(error); }
        },
      };
      return query;
    },
    async rpc(name, args) {
      if (name === 'campaign_category_email_eligibility') {
        return { data: args.p_recipients.map((r, i) => {
          const members=(tables.member||[]).filter(m=>m.tenant_id===args.p_tenant &&
            m.email?.trim().toLowerCase()===r.email?.trim().toLowerCase());
          const disabled=members.some(m=>m.login_enabled===false);
          const blocked=members.some(m=>(tables.organization||[]).some(o=>
            o.tenant_id===args.p_tenant && o.id===m.organization_id && o.member_login_blocked===true));
          const categoryAllowed=id=>!blocked || !(tables.communication_category||[]).some(c=>
            c.id===id && c.tenant_id===args.p_tenant && c.send_to_login_blocked_organizations===false);
          return {ordinal:i+1,allowed:(!args.p_category || (!disabled && categoryAllowed(args.p_category))) &&
            (r.source?.unrestricted===true || (!disabled && (!blocked || r.source?.category_ids.some(categoryAllowed))))};
        }), error: null };
      }
      if (name === 'member_lifecycle_operational_ready') {
        if (model.lifecycleMissing) return { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.member_lifecycle_operational_ready() in the schema cache' } };
        return { data: true, error: null };
      }
      if(name==='member_lifecycle_closed_addresses'){
        model.clock+=model.sourceCost;
        if(model.lifecycleMissing) return{data:null,error:{code:'PGRST202',message:'Could not find the function public.member_lifecycle_closed_addresses(p_emails, p_tenant) in the schema cache'}};
        return{data:[...new Set((tables.member||[]).filter(row=>row.tenant_id===args.p_tenant
          && ['archived','minimised','deleted'].includes(row.lifecycle_state)
          && args.p_emails.includes(row.email?.trim().toLowerCase())).map(row=>row.email.trim().toLowerCase()))],error:null};
      }
      if(name==='campaign_preparation_email_members'){
        model.clock+=model.sourceCost;
        const result=args.p_emails.flatMap(key=>{
          const found=(tables.member||[]).filter(m=>m.tenant_id===args.p_tenant&&
            (args.p_trim?m.email?.trim():m.email)?.toLowerCase()===key)
            .sort((a,b)=>a.id>b.id?-1:1);
          return found.length?[{...found[0],email_key:key,any_opted_out:found.some(m=>m.communications_opted_out_all===true)}]:[];
        });
        return {data:result,error:null};
      }
      if(name==='campaign_preparation_attended_bookings') return {data:(tables.complex_event_session_checkin || [])
        .filter(r => r.tenant_id === args.p_tenant && args.p_ids.includes(r.booking_id) && r.checked_in_at)
        .map(r => ({booking_id:r.booking_id})),error:null};
      assert.equal(name,'campaign_preparation_step');
      const action=args.p_action, p=args.p_payload;
      model.actions.push(action);
      model.clock += model.writeCost;
      if (model.status !== 'preparing') return { error: { message:'Preparation no longer authorized' } };
      if (action==='claim') {
        if (model.owner && model.owner!==args.p_owner) return { data:null };
        model.owner=args.p_owner;
      } else {
        if (model.owner!==args.p_owner) return { error:{message:'Preparation lease expired'} };
        if (action==='read') {
          if (!model.journal.some(r => r.key===p.key && r.segment===p.segment)) model.journal.push({
            generation:state.id,segment:p.segment,sequence:p.sequence,key:p.key,result:structuredClone(p.result),
          });
        } else if(action==='stream'){
          assert.deepEqual(p.expected,state.continuation);
          assert.ok(p.candidates.length<=200);
          for(const f of p.facts)model.facts.set(`${state.segment}:${f.bucket}:${f.key}`,
            {generation:state.id,segment:state.segment,...structuredClone(f)});
          model.candidates.push(...structuredClone(p.candidates));
          state.continuation=p.done?{}:structuredClone(p.continuation);
          model.journal=model.journal.filter(r=>r.segment!==state.segment);
          if(p.done)state.segment++;
        } else if(action==='stream_resolved'){
          state.phase='global_consent';state.cursor=0;
        } else if(action==='global_consent'){
          const batch=model.candidates.slice(state.cursor,state.cursor+200);
          for(const r of batch){
            r.globalEligible=r.bypass_opt_out || (!r.communications_opted_out_all&&
              !(tables.email_unsubscribe||[]).some(u=>u.tenant_id===state.tenant_id&&u.unsubscribe_type==='all'&&u.email.trim().toLowerCase()===r.email.trim().toLowerCase()));
          }
          state.cursor+=batch.length;
          if(!batch.length){state.phase='consent';state.cursor=0;}
        } else if(action==='consent'){
          const eligible=model.candidates.filter(r=>r.globalEligible);
          const batch=eligible.slice(state.cursor,state.cursor+200);
          for(const r of batch)if(!model.staged.has(r.email.toLowerCase()))model.staged.set(r.email.toLowerCase(),r);
          state.cursor+=batch.length;state.total=model.staged.size;
          if(!batch.length){
            if(!state.total)return {error:{code:'P0001',message:'No recipients found for this campaign'}};
            state.phase='quota';state.cursor=0;
          }
        } else if (action==='stage') {
          assert.equal(p.cursor,state.cursor);
          for (const r of p.recipients) if (!model.staged.has(r.email.toLowerCase())) model.staged.set(r.email.toLowerCase(),r);
          state.cursor+=p.recipients.length;
        } else if (action==='segment') {
          state.segment++;state.cursor=0;
          model.journal=model.journal.filter(r => r.segment!==p.segment);
        } else if (action==='resolved') {
          state.phase='quota';state.cursor=0;state.total=model.staged.size;
        } else if (action==='quota') {
          if (!model.quotaAllowed) return {error:{message:'Plan quota exceeded'}};
          state.phase='insert';
        } else if (action==='insert') {
          assert.equal(p.cursor,state.cursor);
          for (const r of [...model.staged.values()].slice(state.cursor,state.cursor+200)) model.recipients.set(r.email,r);
          state.cursor=Math.min(state.total,state.cursor+200);
        } else if (action==='complete') {
          assert.equal(state.cursor,state.total);
          if (!model.quotaAllowed) return {error:{message:'Plan quota exceeded'}};
          state.phase='complete';model.status='sending';
        } else if (action==='fail') {
          state.phase='failed';state.last_error=p.error;model.status='failed';model.owner=null;
        } else if (action==='release') { model.owner=null;state.last_error=p.error; }
      }
      if (model.afterAction) await model.afterAction(action);
      if (model.crashAfter===action) {
        model.crashAfter=null;
        throw Object.assign(new Error(`Lost response after committed ${action}`), {code:'ECONNRESET'});
      }
      return { data:structuredClone(state),error:null };
    },
  };
  model.db = db;
  model.run = (overrides={}) => prepareCampaignAudience({
    db,generation:state.id,owner:'worker',now:()=>model.clock,deadline:model.clock+4200,
    authorize:async()=>{},quota:async()=>({ok:true}),resolve:getTargetRecipients,...overrides,
  });
  model.finish = async(overrides={}) => {
    for(let attempts=0; attempts<300 && state.phase!=='complete'; attempts++) await model.run(overrides);
    assert.equal(state.phase,'complete','preparation must make progress across budgets');
  };
  const stream=input=>resolvePreparationChunk({...input,conditions:{applyConditionToQuery,applyPrefValueCondition}});
  model.stream = overrides => model.run({resolveChunk:stream,...overrides});
  model.finishStream = overrides => model.finish({resolveChunk:stream,...overrides});
  return model;
}

test('attendance preview and preparation agree for Zoom, check-in, both and neither, for both booking sources', async () => {
  for (const complex of [false, true]) {
    for (const selection of ['attended', 'not_attended', 'all']) {
      const type = complex ? 'complex_event_booking' : 'booking';
      const ids = ['zoom', 'checkin', 'both', 'absent', 'neither', 'foreign-outcome', 'wrong-source', 'disabled-target', 'opted'];
      const tables = {
        [type]: ids.map(id => ({ id, tenant_id:'tenant', event_id:'event', status:'confirmed',
          attendee_email:`${id}@example.com`, checked_in_at:!complex && ['checkin','both'].includes(id) ? '2026-01-01' : null })),
        complex_event_session_checkin: complex ? ['checkin','both'].map(booking_id =>
          ({tenant_id:'tenant',booking_id,checked_in_at:'2026-01-01'})) : [],
        attendance_current_outcome: [
          ...['zoom','both','opted'].map(booking_id => ({tenant_id:'tenant',booking_type:type,booking_id,status:'attended',
            attendance_target:{tenant_id:'tenant',tracking_enabled:true}})),
          {tenant_id:'tenant',booking_type:type,booking_id:'disabled-target',status:'attended',
            attendance_target:{tenant_id:'tenant',tracking_enabled:false}},
          {tenant_id:'tenant',booking_type:type,booking_id:'absent',status:'absent'},
          {tenant_id:'other',booking_type:type,booking_id:'foreign-outcome',status:'attended'},
          {tenant_id:'tenant',booking_type:complex?'booking':'complex_event_booking',booking_id:'wrong-source',status:'attended'},
        ],
        email_unsubscribe:[{id:'u',tenant_id:'tenant',email:'opted@example.com',unsubscribe_type:'all'}],
      };
      const model = fixture(tables, [{type:'event_attendees',ids:['event'],attendance_selection:{event:selection}}]);
      const preview = await preparationContext.run({db:model.db}, () => getTargetRecipients(model.state.snapshot,'tenant'));
      assert.equal(preview.success,true,preview.error);
      const expected = selection === 'attended' ? ['zoom','checkin','both'] :
        selection === 'not_attended' ? ['absent','neither','foreign-outcome','wrong-source','disabled-target'] : ids.filter(id=>id!=='opted');
      const emails = new Set(expected.map(id=>`${id}@example.com`));
      assert.deepEqual(new Set(preview.recipients.map(r=>r.email)),emails,`${type} ${selection} preview`);
      await model.finishStream();
      assert.deepEqual(new Set(model.recipients.keys()),emails,`${type} ${selection} prepared`);
      if (selection === 'all') assert(!model.sourceQueries.some(q => q.table === 'attendance_current_outcome'));
    }
  }
});

function groupAudienceFixture(operator = 'equals', value = 'trust') {
  const c = { entity_scope: 'organization_group', field_type: 'custom', field_key: 'group-field', data_type: 'dropdown', operator, value };
  const member = (id, organization_id, organization_group_id, extra = {}) => ({
    id, tenant_id: 'tenant', email: `${id}@example.com`, organization_id, organization_group_id, ...extra,
  });
  const tables = {
    preference_field: [{ id: 'group-field', tenant_id: 'tenant', entity_scope: 'organization_group', is_active: true, field_type: 'dropdown', options: ['trust', 'university'] }],
    organization_group: ['trust', 'university', 'empty', 'missing'].map(id => ({ id, tenant_id: 'tenant' })),
    organization: [{ id: 'org', tenant_id: 'tenant', organization_group_id: 'trust' }, { id: 'no-group', tenant_id: 'tenant' }],
    organization_group_preference_value: [
      { tenant_id: 'tenant', field_id: 'group-field', organization_group_id: 'trust', value: 'trust' },
      { tenant_id: 'tenant', field_id: 'group-field', organization_group_id: 'university', value: 'university' },
      { tenant_id: 'tenant', field_id: 'group-field', organization_group_id: 'empty', value: '' },
    ],
    member: [
      member('inherited', 'org', null), member('conflicting', 'org', 'university'),
      member('direct', null, 'trust'), member('other', null, 'university'),
      member('empty', null, 'empty'), member('missing', null, 'missing'),
      member('none', null, null), member('org-without-group', 'no-group', 'trust'),
      member('foreign-org', 'foreign', 'trust'), member('foreign-group', null, 'foreign'),
      member('opted', null, 'trust', { communications_opted_out_all: true }),
      member('deleted', null, 'trust', { email: 'deleted_person@deleted.local' }),
    ],
  };
  const segment = { type: 'field_filter', filter_groups: [{ conditions: [c] }] };
  return { tables, segment, c };
}

test('Organisation Group conditions are validated on list create and update before any write', async () => {
  for (const method of ['POST', 'PATCH']) {
    for (const invalid of [false, true]) {
      const { tables, segment } = groupAudienceFixture();
      if (invalid) tables.preference_field[0].is_active = false;
      const model = fixture(tables);
      let writes = 0;
      const db = { from(table) {
        if (table !== 'audience_list') return model.db.from(table);
        const query = {
          insert() { writes++; return query; }, update() { writes++; return query; },
          eq() { return query; }, select() { return query; },
          single() { return Promise.resolve({ data: { id: 'saved', target_audiences: [segment] } }); },
        };
        return query;
      } };
      const res = { code: 200, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
      await audienceListHandler({ method, body: { id: 'saved', name: 'Groups', target_audiences: [segment] } }, res, {
        supabase: db, getTenantContext: async () => ({ isAuthenticated: true, tenantId: 'tenant' }), hasAdminAccess: async () => true,
      });
      assert.equal(res.code, invalid ? 400 : method === 'POST' ? 201 : 200);
      assert.equal(writes, invalid ? 0 : 1);
    }
  }
});

test('Organisation Group typed operands reject malformed values and accept typed controls', () => {
  const field = type => ({ is_active: true, entity_scope: 'organization_group', field_type: type });
  const check = (type, operator, value) => organizationGroupConditionError({ field_type: 'custom', data_type: type, operator, value }, field(type));
  assert.equal(check('number', 'greater_than', '4.5'), null);
  assert.ok(check('number', 'greater_than', 'bad'));
  assert.ok(check('date', 'before', '2026-02-30'));
  assert.equal(check('date', 'after', '2026-02-28'), null);
  assert.equal(check('boolean', 'is_true', ''), null);
  assert.ok(check('boolean', 'equals', 'true'));
  assert.equal(check('multiselect', 'contains', ['a']), 'Organisation Group field choices are unavailable.');
});

test('Optionless Organisation Group list and country arrays match scalar and array storage in both resolvers', async () => {
  for (const type of ['list', 'country', 'countries']) {
    const { tables, segment, c } = groupAudienceFixture('contains', ['trust', 'university']);
    c.data_type = type;
    tables.preference_field[0].field_type = type;
    delete tables.preference_field[0].options;
    tables.organization_group_preference_value[1].value = '["university","other"]';
    const model = fixture(tables, [segment]); model.sourceCost = 10;
    const preview = await preparationContext.run({ db: model.db }, () => getTargetRecipients(model.state.snapshot, 'tenant'));
    assert.equal(preview.success, true, preview.error);
    assert.deepEqual(preview.recipients.map(r => r.id).sort(), ['conflicting', 'direct', 'inherited', 'other']);
    await model.finishStream();
    assert.deepEqual([...model.recipients.keys()].sort(), preview.recipients.map(r => r.email).sort());
  }
});

test('Organisation Group preview, count and resumed preparation preserve inheritance, emptiness and negative semantics', async () => {
  for (const [operator, value, expected] of [
    ['equals', 'trust', ['conflicting', 'direct', 'inherited']],
    ['not_equals', 'trust', ['empty', 'other']],
    ['is_empty', '', ['empty', 'missing']],
    ['is_not_empty', '', ['conflicting', 'direct', 'inherited', 'other']],
    ['is_one_of', ['trust', 'university'], ['conflicting', 'direct', 'inherited', 'other']],
  ]) {
    const { tables, segment } = groupAudienceFixture(operator, value);
    const model = fixture(tables, [segment]); model.sourceCost = 10;
    const preview = await preparationContext.run({ db: model.db }, () => getTargetRecipients(model.state.snapshot, 'tenant'));
    assert.equal(preview.success, true, preview.error);
    assert.deepEqual(preview.recipients.map(r => r.id).sort(), expected);
    const count = await preparationContext.run({ db: model.db }, () => getTargetRecipients(model.state.snapshot, 'tenant', true));
    assert.equal(count.count, expected.length);
    await model.finishStream();
    assert.deepEqual([...model.recipients.keys()].sort(), expected.map(id => `${id}@example.com`).sort());
  }
});

test('Organisation Group AND/OR and duplicate lists exceed a query page without truncation', async () => {
  const { tables, segment, c } = groupAudienceFixture();
  tables.member = Array.from({ length: 1205 }, (_, i) => ({
    id: `m${String(i).padStart(4, '0')}`, email: `m${i}@example.com`, tenant_id: 'tenant', organization_id: 'org', organization_group_id: 'university', login_enabled: i % 2 === 0,
  }));
  segment.filter_groups = [
    { conditions: [c, { entity_scope: 'member', field_type: 'core', field_key: 'login_enabled', operator: 'is_true' }] },
    { conditions: [{ ...c, operator: 'is_empty', value: '' }] },
  ];
  tables.audience_list = [{ id: 'list', tenant_id: 'tenant', target_audiences: [segment], ignore_opt_outs: false }];
  const model = fixture(tables, [{ type: 'audience_list', ids: ['list', 'list'] }]); model.sourceCost = 10;
  const preview = await preparationContext.run({ db: model.db }, () => getTargetRecipients(model.state.snapshot, 'tenant'));
  assert.equal(preview.success, true, preview.error);
  assert.equal(preview.recipients.length, 603);
  await model.finishStream();
  assert.deepEqual([...model.recipients.keys()].sort(), preview.recipients.map(r => r.email).sort());
});

test('Organisation Group invalid metadata, operands and failed reads stop preview and preparation', async () => {
  for (const variant of ['foreign', 'inactive', 'deleted', 'scope', 'type', 'operator', 'value', 'array',
    'preference_field', 'organization', 'organization_group', 'organization_group_preference_value']) {
    const { tables, segment, c } = groupAudienceFixture();
    if (variant === 'foreign') tables.preference_field[0].tenant_id = 'other';
    if (variant === 'inactive') tables.preference_field[0].is_active = false;
    if (variant === 'deleted') tables.preference_field = [];
    if (variant === 'scope') tables.preference_field[0].entity_scope = 'member';
    if (variant === 'type') c.field_type = 'core';
    if (variant === 'operator') c.operator = 'unknown';
    if (variant === 'value') c.value = 'unavailable';
    if (variant === 'array') c.value = ['trust'];
    const model = fixture(tables, [segment]); model.sourceCost = 1;
    if (variant.includes('_') || variant === 'organization') model.failTable = variant;
    const preview = await preparationContext.run({ db: model.db }, () => getTargetRecipients(model.state.snapshot, 'tenant'));
    assert.equal(preview.success, false, variant);
    const result = await model.stream();
    assert.equal(result.success, false, variant);
    assert.equal(model.recipients.size, 0);
  }
});

test('streamed preparation and preview proceed without querying lifecycle_state when the member lifecycle runtime is not installed', async () => {
  const model = fixture({ member: [
    { id: 'one', tenant_id: 'tenant', email: 'one@example.com', status: 'active' },
    { id: 'two', tenant_id: 'tenant', email: 'two@example.com', status: 'active' },
  ] });
  model.lifecycleMissing = true;
  const preview = await preparationContext.run({ db: model.db }, () => getTargetRecipients(model.state.snapshot, 'tenant'));
  assert.equal(preview.success, true, preview.error);
  assert.deepEqual(preview.recipients.map(r => r.email).sort(), ['one@example.com', 'two@example.com']);
  assert.ok(model.sourceQueries.every(q => !String(q.columns || '').includes('lifecycle_state')),
    'preview must not query lifecycle_state when lifecycle runtime is not installed');
  await model.finishStream();
  assert.equal(model.state.phase, 'complete');
  assert.deepEqual([...model.recipients.keys()].sort(), ['one@example.com', 'two@example.com']);
});

test('preparation reports aggregate work without recipient contents', async () => {
  const model = fixture({ member: [{ id: 'one', tenant_id: 'tenant', email: 'private@example.invalid', status: 'active' }] });
  const summaries = [];
  await model.finishStream({ onMetrics: m => summaries.push(m) });
  assert.ok(summaries.some(m => m.transitions > 0 && m.sourceReads > 0 && m.readCheckpoints > 0));
  assert.equal(summaries.at(-1).finalPhase, 'complete');
  assert.ok(summaries.every(m => Number.isFinite(m.elapsedMs)));
  assert.ok(!JSON.stringify(summaries).includes('private@example.invalid'));
});

test('12,000 normal members: resolution checkpoints before insertion, consent, dedup and bounded journal pages',async()=>{
  const members=Array.from({length:12000},(_,i)=>({
    id:`member-${i}`,tenant_id:'tenant',email:`recipient-${i}@example.com`,
    communications_opted_out_all:i%10===0,
  }));
  const model=fixture({member:members,email_unsubscribe:[
    {id:'unsubscribe',tenant_id:'tenant',unsubscribe_type:'all',email:'recipient-1@example.com'},
  ]});
  const first=await model.run();
  assert.equal(first.status,'preparing');
  assert.equal(model.state.phase,'resolve');
  assert.equal(model.recipients.size,0);
  assert.ok(model.journal.length>0,'source resolution itself must be checkpointed');
  await model.finish();
  assert.equal(model.recipients.size,10799);
  assert.ok(model.pageSizes.every(n=>n<=8),'journal history is never loaded without a page bound');
  assert.ok([...model.sourceReads.values()].every(n=>n===1),'completed source reads replay instead of restarting');
});

test('large real survey resolver preserves assignment, attendee identity and responded/no-response distinction across crashes',async()=>{
  const scoped={tenant_id:'tenant',form_id:'form'};
  const tables={
    form:[{id:'form',tenant_id:'tenant',form_type:'survey',survey_settings:{current_version:1}}],
    event_survey_assignment:[{...scoped,id:'assignment',event_type:'event',event_id:'event',survey_version_id:'version',status:'archived'}],
    event:[{id:'event',tenant_id:'tenant'}],
    survey_version:[{...scoped,id:'version',version_number:1,survey_settings:{response_identity:'identified'}}],
    form_submission:Array.from({length:2500},(_,i)=>({...scoped,id:`response-${i}`,
      survey_assignment_id:'assignment',survey_version_id:'version',
      submitted_by_email:`attendee-${i}@example.com`,is_anonymous:false})),
    booking:Array.from({length:6000},(_,i)=>({id:`booking-${i}`,tenant_id:'tenant',
      event_id:'event',status:i===5999?'cancelled':'confirmed',member_id:'purchaser',
      attendee_email:`attendee-${i}@example.com`})),
  };
  const segment={type:'event_form',form_id:'form',survey_assignment_id:'assignment',received:false};
  const model=fixture(tables,[segment]);
  const resolve=async campaign=>({success:true,recipients:await resolveEventSurveyAudience(
    preparationContext.getStore().db,'tenant',campaign.target_audiences[0])});
  model.crashAfter='read';
  await model.run({resolve});
  model.crashAfter='stage';
  await model.finish({resolve});
  assert.equal(model.recipients.size,3499);
  assert.ok([...model.recipients.values()].every(r=>r.member_id===null));
  assert.ok(!model.recipients.has('attendee-0@example.com'));
  assert.ok(!model.recipients.has('attendee-5999@example.com'));
});

for(const crash of ['stage','segment','resolved','quota','insert','complete']){
  test(`committed ${crash} with lost response resumes idempotently and cannot promote a prefix`,async()=>{
    const model=fixture({member:Array.from({length:650},(_,i)=>({
      id:`member-${i}`,tenant_id:'tenant',email:`member-${i}@example.com`,
    }))});
    model.sourceCost=1;
    model.crashAfter=crash;
    await model.run({deadline:model.clock+100000});
    if(crash!=='complete') assert.equal(model.status,'preparing');
    await model.finish();
    assert.equal(model.recipients.size,650);
    assert.equal(model.state.total,650);
  });
}

test('quota failures retain resolved audience for retry; cancellation fences partial insertion',async()=>{
  const model=fixture({member:Array.from({length:500},(_,i)=>({
    id:`m${i}`,tenant_id:'tenant',email:`m${i}@example.com`,
  }))});
  model.sourceCost=1;model.quotaAllowed=false;
  const blocked=await model.run();
  assert.equal(blocked.success,false);
  assert.match(blocked.error,/quota/i);
  assert.equal(model.state.phase,'quota');
  assert.equal(model.recipients.size,0);
  const reads=[...model.sourceReads.values()].reduce((a,b)=>a+b,0);
  model.quotaAllowed=true;
  model.afterAction=async action=>{if(action==='insert') model.status='cancelled';};
  await model.run();
  assert.equal(model.status,'cancelled');
  assert.equal(model.recipients.size,200);
  assert.equal([...model.sourceReads.values()].reduce((a,b)=>a+b,0),reads);
  assert.ok(!model.actions.includes('complete'));
});

test('authority revocation stops before any audience mutation; paused claims do not run',async()=>{
  const model=fixture({});
  const result=await model.run({authorize:async()=>{throw new Error('Group authority revoked');}});
  assert.match(result.error,/authority revoked/);
  assert.equal(model.journal.length,0);
  assert.equal(model.recipients.size,0);
  model.status='paused';
  await assert.rejects(model.run(),/no longer authorized/);
});

test('60,000-member single segment progresses when old replay history alone exceeds the entire budget',async()=>{
  const members=Array.from({length:60000},(_,i)=>({id:`m${String(i).padStart(8,'0')}`,
    tenant_id:'tenant',email:`member${i}@example.com`,communications_opted_out_all:i%10===0}));
  const model=fixture({member:members});
  // A legacy replay would need 20,000 sequential lookups, already more than
  // the invocation budget without even fetching a new source page.
  model.journal=Array.from({length:20000},(_,i)=>({
    generation:model.state.id,segment:0,sequence:i,key:`old-${i}`,result:{data:[],error:null},
  }));
  // Lifecycle address checks are also journalled; allow their bounded reads to
  // resume without extending the invocation budget or losing the source page.
  for(let attempt=0;attempt<10 && !model.candidates.length;attempt++)await model.stream();
  assert.ok(model.candidates.length>=200);
  assert.ok(model.journal.every(row=>!row.key.startsWith('old-')),'committed transition retires prior read history; new chunk reads may already be checkpointed');
  assert.ok(model.state.continuation.stack[0].cursor);
  await model.finishStream();
  assert.equal(model.recipients.size,54000);
  assert.ok(model.pageSizes.every(n=>n<=8));
  assert.ok([...model.sourceReads.entries()].filter(([key])=>key.startsWith('member:')).every(([,n])=>n===1));
});

test('streamed survey policy/evidence and attendee membership survive crashes without replaying history',async()=>{
  const scoped={tenant_id:'tenant',form_id:'form'};
  const tables={
    form:[{id:'form',tenant_id:'tenant',form_type:'survey',survey_settings:{current_version:1}}],
    event_survey_assignment:[{...scoped,id:'assignment',event_type:'event',event_id:'event',survey_version_id:'version',status:'archived'}],
    event:[{id:'event',tenant_id:'tenant'}],
    survey_version:[{...scoped,id:'version',version_number:1,survey_settings:{response_identity:'identified'}}],
    form_submission:Array.from({length:2500},(_,i)=>({...scoped,id:`response-${String(i).padStart(6,'0')}`,
      survey_assignment_id:'assignment',survey_version_id:'version',submitted_by_email:`a${i}@example.com`,is_anonymous:false})),
    booking:Array.from({length:6000},(_,i)=>({id:`booking-${String(i).padStart(6,'0')}`,tenant_id:'tenant',
      event_id:'event',status:i===5999?'cancelled':'confirmed',member_id:'purchaser',attendee_email:`a${i}@example.com`})),
  };
  const segment={type:'event_form',form_id:'form',survey_assignment_id:'assignment',received:false};
  const model=fixture(tables,[segment]);
  model.sourceCost=100;
  model.crashAfter='stream';
  await model.stream();
  await model.finishStream();
  assert.equal(model.recipients.size,3499);
  assert.ok([...model.recipients.values()].every(r=>r.member_id===null));
  assert.ok(model.facts.size>2500,'policy/evidence are indexed facts, not continuation arrays');
  assert.ok(JSON.stringify(model.state.continuation).length<100,'completed segment drops its continuation');
});

test('streamed field-filter sets and per-condition reductions remain bounded and match the legacy resolver',async()=>{
  const members=Array.from({length:5000},(_,i)=>({id:`m${String(i).padStart(6,'0')}`,tenant_id:'tenant',
    email:`m${i}@example.com`,login_enabled:i%2===0,communications_opted_out_all:false}));
  const tables={member:members,member_preference_value:members.map((m,i)=>({
    id:`p${String(i).padStart(6,'0')}`,member_id:m.id,field_id:'score',value:String(i%100),
  }))};
  const segment={type:'field_filter',filter_groups:[{conditions:[
    {entity_scope:'member',field_type:'core',field_key:'login_enabled',operator:'is_true'},
    {entity_scope:'member',field_type:'custom',field_key:'score',operator:'greater_than',data_type:'number',value:75},
  ]}]};
  const model=fixture(tables,[segment]);model.sourceCost=100;
  const legacy=await preparationContext.run({db:model.db},()=>getTargetRecipients(model.state.snapshot,'tenant'));
  assert.equal(legacy.success,true);
  model.sourceReads.clear();
  await model.finishStream();
  assert.deepEqual([...model.recipients.keys()].sort(),legacy.recipients.map(r=>r.email.toLowerCase()).sort());
  assert.equal(model.recipients.size,600);
});

test('streamed anonymous policy fails closed and never reads anonymous answer or identity columns',async()=>{
  for(const variant of ['responded','no-response','unknown-current','flag-mismatch']){
    const scoped={tenant_id:'tenant',form_id:'form'};
    const tables={
      form:[{id:'form',tenant_id:'tenant',form_type:'survey',survey_settings:{current_version:2}}],
      event_survey_assignment:[{...scoped,id:'assignment',event_type:'event',event_id:'event',survey_version_id:'version',status:'active'}],
      event:[{id:'event',tenant_id:'tenant'}],
      survey_version:[
        {...scoped,id:'version',version_number:1,survey_settings:{response_identity:'anonymous',anonymous_completion_version:1}},
        {...scoped,id:'current',version_number:2,survey_settings:variant==='unknown-current'?{}:{response_identity:'identified'}},
      ],
      form_submission:[{...scoped,id:'response',survey_assignment_id:'assignment',survey_version_id:'version',
        is_anonymous:variant!=='flag-mismatch',submitted_by_email:'private@example.com',submission_data:{secret:'never read'}}],
      survey_completion:[{...scoped,id:'completion',assignment_id:'assignment',recipient_email:'yes@example.com'}],
      booking:[{id:'booking',tenant_id:'tenant',event_id:'event',status:'confirmed',attendee_email:'yes@example.com'}],
    };
    const segment={type:'event_form',form_id:'form',survey_assignment_id:'assignment',received:variant!=='no-response'};
    const model=fixture(tables,[segment]);model.sourceCost=10;
    if(variant==='responded'){
      await model.finishStream();assert.equal(model.recipients.size,1);
    }else{
      const result=await model.stream();assert.equal(result.success,false,variant);
      assert.match(result.error,/policy|completeness|inconsistent/i);
      assert.equal(model.recipients.size,0);
    }
    assert.ok(model.sourceQueries.filter(q=>q.table==='form_submission')
      .every(q=>!/submitted_by|submission_data|member_id/.test(q.columns)));
  }
});

test('streamed custom-object predicates bind the same record and edge across thousands of relationships',async()=>{
  const condition={entity_scope:'custom_object',version:1,custom_object_id:'object',
    relationship_definition_id:'rel',object_side:'source',field_type:'relationship',
    field_id:'respondent',field_key:'respondent',data_type:'boolean',operator:'is_true'};
  const member=Array.from({length:3000},(_,i)=>({id:`m${String(i).padStart(6,'0')}`,
    tenant_id:'tenant',email:`m${i}@example.com`,communications_opted_out_all:false}));
  const tables={
    member,
    custom_object_definition:[{id:'object',tenant_id:'tenant',status:'active',archived_at:null,singular_label:'Department'}],
    custom_object_relationship_definition:[{id:'rel',tenant_id:'tenant',status:'active',archived_at:null,
      source_kind:'custom_object',source_custom_object_id:'object',target_kind:'member',
      configuration:{relationship_fields:[{id:'respondent',key:'respondent',type:'boolean'}]}}],
    preference_field:[{id:'name-field',tenant_id:'tenant',custom_object_id:'object',entity_scope:'custom_object',
      is_active:true,name:'name',label:'Name',field_type:'text'}],
    custom_object_record:['a','b'].map(id=>({id,tenant_id:'tenant',custom_object_id:'object',archived_at:null,data:{name:id}})),
    custom_object_relationship:member.flatMap((m,i)=>['a','b'].map(id=>({
      id:`${m.id}-${id}`,tenant_id:'tenant',relationship_definition_id:'rel',source_record_id:id,
      target_record_id:m.id,archived_at:null,field_values:{respondent:id==='b'||i%3===0},
    }))),
  };
  const segment={type:'field_filter',filter_groups:[{conditions:[condition,{
    ...condition,field_type:'record',field_id:'name-field',field_key:'name',data_type:'text',operator:'equals',value:'a',
  }]}]};
  const model=fixture(tables,[segment]);model.sourceCost=100;
  const legacy=await preparationContext.run({db:model.db},()=>getTargetRecipients(model.state.snapshot,'tenant'));
  assert.equal(legacy.success,true);
  await model.finishStream();
  assert.equal(model.recipients.size,1000);
  assert.deepEqual([...model.recipients.keys()].sort(),legacy.recipients.map(r=>r.email.toLowerCase()).sort());
});

test('20,000-member group retains role, expiry, tenant and opt-out semantics while advancing source pages',async()=>{
  const member=Array.from({length:20000},(_,i)=>({id:`m${String(i).padStart(6,'0')}`,
    tenant_id:i%11===0?'other':'tenant',email:`m${i}@example.com`,communications_opted_out_all:i%7===0}));
  const tables={member,member_group_assignment:member.map((m,i)=>({
    id:m.id,member_id:m.id,group_id:'group',group_role:i%2===0?'chair':'member',
    expires_at:i%3===0?'2025-01-01T00:00:00Z':null,
  }))};
  const segment={type:'member_group',ids:['group'],roles:['chair']};
  const model=fixture(tables,[segment]);model.sourceCost=100;
  const legacy=await preparationContext.run({db:model.db,at:model.state.snapshot.sent_at},()=>getTargetRecipients(model.state.snapshot,'tenant'));
  assert.equal(legacy.success,true);
  await model.finishStream();
  assert.deepEqual([...model.recipients.keys()].sort(),legacy.recipients.map(r=>r.email.toLowerCase()).sort());
});

for(const action of ['stream','stream_resolved','global_consent','consent']){
  test(`streamed ${action} checkpoint survives a committed-but-lost response without skipping or duplicating recipients`,async()=>{
    const member=Array.from({length:401},(_,i)=>({id:`m${String(i).padStart(6,'0')}`,
      tenant_id:'tenant',email:`m${i}@example.com`,communications_opted_out_all:i%5===0}));
    const model=fixture({member});model.crashAfter=action;
    await model.finishStream();
    assert.equal(model.candidates.length,401);
    assert.equal(model.recipients.size,320);
    assert.equal(model.recipients.has('m400@example.com'),false);
    assert.ok(model.actions.includes(action));
  });
}

test('permanent preparation failures terminate durably, including zero recipients, denied authority and unknown errors',async()=>{
  for(const variant of ['empty','permission','unknown']){
    const model=fixture({});
    const result=await model.stream(variant==='permission'
      ? {authorize:async()=>{throw new Error('Group administrator permission revoked');}}
      : variant==='unknown'?{resolveChunk:async()=>{throw new Error('Unexpected resolver invariant violation');}}:{});
    assert.equal(result.success,false);
    assert.equal(result.terminal,true);
    assert.equal(result.status,'failed');
    assert.equal(result.preparationPending,false);
    assert.equal(model.status,'failed');
    assert.equal(model.state.phase,'failed');
    assert.equal(model.state.last_error,result.error);
    assert.equal(model.recipients.size,0);
  }
});

test('category organisation policy preview keeps source unions and selected-category restrictions separate',async()=>{
  const tables={
    member:[
      {id:'blocked',tenant_id:'tenant',email:'blocked@example.invalid',organization_id:'blocked-org',login_enabled:true},
      {id:'open',tenant_id:'tenant',email:'open@example.invalid',organization_id:'open-org',login_enabled:true},
      {id:'none',tenant_id:'tenant',email:'none@example.invalid',login_enabled:true},
      {id:'disabled',tenant_id:'tenant',email:'disabled@example.invalid',organization_id:'blocked-org',login_enabled:false},
    ],
    organization:[{id:'blocked-org',tenant_id:'tenant',member_login_blocked:true},
      {id:'open-org',tenant_id:'tenant',member_login_blocked:false}],
    communication_category:[
      {id:'restricted',tenant_id:'tenant',send_to_login_blocked_organizations:false},
      {id:'permitted',tenant_id:'tenant',send_to_login_blocked_organizations:true},
    ],
    member_communication_preference:['blocked','open','none','disabled'].map((id,index)=>({
      id:`pref${index}`,tenant_id:'tenant',member_id:id,category_id:'restricted',is_subscribed:true})),
    email_subscriber:[
      {id:'external-copy',tenant_id:'tenant',email:'blocked@example.invalid',communication_category_id:'restricted',opted_out:false},
      {id:'external-only',tenant_id:'tenant',email:'external@example.invalid',communication_category_id:'restricted',opted_out:false},
    ],
    email_unsubscribe:[],
  };
  const m=fixture(tables);
  const preview=async(categories,selected=null)=>preparationContext.run({db:m.db},()=>getTargetRecipients({
    target_audiences:[{type:'communication_category',ids:categories}],communication_category_id:selected},'tenant'));
  let result=await preview(['restricted']);
  assert.equal(result.success,true,result.error);
  assert.deepEqual(result.recipients.map(r=>r.email).sort(),['external@example.invalid','none@example.invalid','open@example.invalid']);
  tables.member_communication_preference.push({id:'pref-allowed',tenant_id:'tenant',member_id:'blocked',category_id:'permitted',is_subscribed:true});
  result=await preview(['restricted','permitted']);
  assert.ok(result.recipients.some(r=>r.email==='blocked@example.invalid'),'another eligible category supplies membership');
  assert.ok(!result.recipients.some(r=>r.email==='disabled@example.invalid'));
  result=await preview(['permitted'],'restricted');
  assert.ok(!result.recipients.some(r=>r.email==='blocked@example.invalid'),'campaign category applies to all sources');
  tables.communication_category[0].send_to_login_blocked_organizations=true;
  result=await preview(['restricted']);
  assert.ok(result.recipients.some(r=>r.email==='blocked@example.invalid'),'enabled retains historical delivery');
  assert.equal(tables.member_communication_preference.length,5,'delivery does not change subscriptions');
});

test('known operational and quota failures retain resumable state; unknown and permission failures do not',async()=>{
  for(const error of [
    Object.assign(new Error('serialization failure'),{code:'40001'}),
    Object.assign(new Error('database connection unavailable'),{code:'08006'}),
    Object.assign(new Error('connection reset'),{code:'ECONNRESET'}),
    Object.assign(new Error('temporarily unavailable'),{status:503}),
    new Error('Plan email quota exceeded: used 100, limit 100'),
  ]){
    assert.equal(isRetryablePreparationError(error),true);
    const model=fixture({member:[{id:'m1',tenant_id:'tenant',email:'one@example.com'}]});
    const result=await model.stream({resolveChunk:async()=>{throw error;}});
    assert.equal(result.status,'preparing');
    assert.equal(result.retryable,true);
    assert.equal(model.state.last_error,error.message);
    await model.finishStream();
    assert.equal(model.recipients.size,1);
  }
  assert.equal(isRetryablePreparationError(Object.assign(new Error('permission denied'),{code:'42501'})),false);
  assert.equal(isRetryablePreparationError(new Error('unknown')),false);
});

test('campaignReadBudget converts in-flight PostgREST AbortError resolutions and rejections into PREPARATION_YIELD and resumes cleanly', async () => {
  const model = fixture({ member: [{ id: 'm1', tenant_id: 'tenant', email: 'one@example.com' }] });
  model.state.snapshot.from_email = 'sender@example.com';
  model.sourceCost = 1;
  let authorizeCalls = 0;
  const campaignRow = { id: 'campaign', tenant_id: 'tenant', status: 'preparing', archived_at: null, from_email: 'sender@example.com' };
  const makeGateDb = (mode) => ({
    from(table) {
      assert.equal(table, 'email_campaign');
      let signal = null;
      const query = {
        select() { return this; },
        eq() { return this; },
        single() { return this; },
        abortSignal(s) { signal = s; return this; },
        then(resolve, reject) {
          if (mode === 'resolve_abort_error' || mode === 'reject_abort_error') {
            return new Promise((res, rej) => {
              const onAbort = () => {
                if (mode === 'resolve_abort_error') {
                  res({ data: null, error: { message: 'AbortError: This operation was aborted', details: '', hint: '', code: '' } });
                } else {
                  rej(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }));
                }
              };
              if (signal?.aborted) onAbort();
              else signal?.addEventListener('abort', onAbort, { once: true });
            }).then(resolve, reject);
          }
          return Promise.resolve({ data: campaignRow, error: null }).then(resolve, reject);
        },
      };
      return query;
    },
  });

  // 1) Budget fires while checkCampaignBatchGate is in flight at promotion (after recipient insert)
  const first = await model.stream({
    authorize: async snapshot => {
      authorizeCalls++;
      const abortOnThisCall = authorizeCalls === 2;
      const budget = campaignReadBudget(makeGateDb(abortOnThisCall ? 'resolve_abort_error' : 'ok'), Date.now() + (abortOnThisCall ? 15 : 5000));
      try {
        await preparationContext.run({ db: budget.db }, async () => {
          const gate = await checkCampaignBatchGate(snapshot.id, snapshot.tenant_id, snapshot, true);
          if (!gate.allowed) throw Object.assign(new Error(gate.error), { retryable: gate.retryable === true || gate.stopped === true });
        });
      } finally { budget.dispose(); }
    },
  });
  assert.equal(authorizeCalls, 2);
  assert.equal(first.success, true);
  assert.equal(first.status, 'preparing');
  assert.equal(first.budgetExhausted, true);
  assert.equal(first.terminal, false);
  assert.equal(model.status, 'preparing');
  assert.equal(model.state.last_error, null);
  assert.ok(model.actions.includes('release'));
  assert.ok(!model.actions.includes('fail'));

  // Next tick resumes and completes promotion cleanly
  const second = await model.stream({
    authorize: async snapshot => {
      const budget = campaignReadBudget(makeGateDb('ok'), Date.now() + 5000);
      try {
        await preparationContext.run({ db: budget.db }, async () => {
          const gate = await checkCampaignBatchGate(snapshot.id, snapshot.tenant_id, snapshot, true);
          if (!gate.allowed) throw Object.assign(new Error(gate.error), { retryable: gate.retryable === true || gate.stopped === true });
        });
      } finally { budget.dispose(); }
    },
  });
  assert.equal(second.success, true);
  assert.equal(second.status, 'sending');
  assert.equal(model.status, 'sending');
  assert.equal(model.recipients.size, 1);

  // 2) In-flight rejection with AbortError also converts to PREPARATION_YIELD
  const rejectBudget = campaignReadBudget(makeGateDb('reject_abort_error'), Date.now() + 15);
  try {
    await assert.rejects(
      async () => await rejectBudget.db.from('email_campaign').select('*').eq('id', 'campaign').eq('tenant_id', 'tenant').single(),
      err => err?.code === 'PREPARATION_YIELD',
    );
  } finally { rejectBudget.dispose(); }
});

test('transient PostgREST AbortError is retryable while genuine missing campaign (PGRST116) remains terminal', async () => {
  assert.equal(isRetryablePreparationError({ message: 'AbortError: This operation was aborted', code: '' }), true);
  assert.equal(isRetryablePreparationError(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })), true);
  assert.equal(isRetryablePreparationError({ code: 'ABORT_ERR', message: 'The operation was aborted' }), true);
  assert.equal(isRetryablePreparationError({ code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' }), false);

  const runWithGateResponse = async response => {
    const model = fixture({ member: [{ id: 'm1', tenant_id: 'tenant', email: 'one@example.com' }] });
    const gateDb = {
      from() {
        const query = {
          select() { return this; },
          eq() { return this; },
          single() { return this; },
          abortSignal() { return this; },
          then(resolve) { return Promise.resolve(response).then(resolve); },
        };
        return query;
      },
    };
    let observedGate = null;
    const result = await model.stream({
      authorize: async snapshot => {
        await preparationContext.run({ db: gateDb }, async () => {
          observedGate = await checkCampaignBatchGate(snapshot.id, snapshot.tenant_id, snapshot, true);
          if (!observedGate.allowed) throw Object.assign(new Error(observedGate.error), { retryable: observedGate.retryable === true || observedGate.stopped === true });
        });
      },
    });
    return { model, result, gate: observedGate };
  };

  // Transient PostgREST AbortError without budget abort -> retryable release, not terminal fail
  const transient = await runWithGateResponse({
    data: null,
    error: { message: 'AbortError: The operation was aborted.', code: '' },
  });
  assert.equal(transient.gate.code, 'CAMPAIGN_SEND_GATE_UNAVAILABLE');
  assert.equal(transient.gate.retryable, true);
  assert.equal(transient.result.status, 'preparing');
  assert.equal(transient.result.retryable, true);
  assert.equal(transient.result.terminal, false);
  assert.ok(transient.model.actions.includes('release'));
  assert.ok(!transient.model.actions.includes('fail'));

  // Genuine missing campaign (PGRST116) -> terminal failure
  const missingPgrst = await runWithGateResponse({
    data: null,
    error: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' },
  });
  assert.equal(missingPgrst.gate.code, 'CAMPAIGN_SEND_GATE_UNAVAILABLE');
  assert.equal(missingPgrst.gate.retryable, false);
  assert.equal(missingPgrst.result.status, 'failed');
  assert.equal(missingPgrst.result.terminal, true);
  assert.equal(missingPgrst.model.status, 'failed');
  assert.ok(missingPgrst.model.actions.includes('fail'));

  // Missing row with null error -> terminal failure
  const missingNull = await runWithGateResponse({ data: null, error: null });
  assert.equal(missingNull.gate.retryable, false);
  assert.equal(missingNull.result.status, 'failed');
  assert.equal(missingNull.result.terminal, true);
});