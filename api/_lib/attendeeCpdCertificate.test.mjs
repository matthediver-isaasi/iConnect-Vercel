import test from 'node:test';
import { CPD_TEXT_EXAMPLE } from '../../shared/cpdCertificateDisplay.js';
import { layoutPlaceholder } from './cpdCertificatePdf.js';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { PDFDocument } from 'pdf-lib';
import { resolveAttendeeCertificate, renderAttendeeCertificate, realCertificatePlaceholders } from './attendeeCpdCertificate.js';
import { handleAttendeeCertificate } from '../_routes/reports/attendee-cpd-certificate.js';
import { renderCpdEmailContent, prepareCpdEmail } from './eventCpdEmail.js';
import { resolveCertificateSurveyGrantState } from './certificateSurveyGrants.js';

const tenantId = '11111111-1111-4111-8111-111111111111';
const otherTenant = '22222222-2222-4222-8222-222222222222';
const bookingId = '33333333-3333-4333-8333-333333333333';
const eventId = '44444444-4444-4444-8444-444444444444';
const templateId = '55555555-5555-4555-8555-555555555555';
const identity = { tenantId, bookingId, bookingSource: 'standard' };
test('inline points use attendee ledger for both booking sources, never designer defaults', async () => {
  for (const source of ['standard', 'complex']) {
    const f = await fixture(source);
    f.db.rows.cpd_certificate_placeholder = [field('text.credits', {
      text_template: CPD_TEXT_EXAMPLE, sample_value: '999', default_value: '999', missing_policy: 'error',
    })];
    f.db.rows.member = [{ id: 'member', tenant_id: tenantId, email: f.booking.attendee_email }];
    for (const points of [8, 2.5, 0]) {
      f.db.rows.member_cpd_points_ledger = [{ id: 'award', tenant_id: tenantId, member_id: 'member',
        booking_type: source === 'standard' ? 'booking' : 'complex_event_booking',
        booking_id: bookingId, event_id: eventId, event_type: source === 'standard' ? 'event' : 'complex_event', points_value: points }];
      const result = await resolveAttendeeCertificate(f.db, { ...f.identity, memberCertificateId: 'member' });
      assert.equal(result.available, true);
      assert.equal(layoutPlaceholder(result.placeholders[0], result.values).value,
        CPD_TEXT_EXAMPLE.replace('{{number_of_cpd_points}}', String(points)));
    }
    f.db.rows.member_cpd_points_ledger = [];
    assert.match((await resolveAttendeeCertificate(f.db, { ...f.identity, memberCertificateId: 'member' })).reason, /cpd.cpd_points/);
  }
});
const field = (key, extra = {}) => ({
  id: randomUUID(), tenant_id: tenantId, template_id: templateId, placeholder_key: key,
  page_number: 1, display_order: 0, x: 20, y: 20, width: 350, height: 35,
  font_size: 12, missing_policy: 'blank', ...extra,
});

// Fluent REST mock applies every tenant and identity filter, and never reaches
// any real DB/email provider. SQL concurrency is covered by the migration test.
function database(rows) {
  return {
    rows,
    from(table) {
      const filters = [];
      let update, insert, offset = 0, count = Infinity, single = false;
      const orders = [];
      const q = {
        select() { return q; }, eq(k, v) { filters.push(row => row[k] === v); return q; },
        is(k,v) { filters.push(row=>row[k]===v);return q; },
        insert(value) { insert = value; return q; },
        ilike(k, v) { filters.push(row => String(row[k] || '').toLowerCase() === v.toLowerCase()); return q; },
        order(k, opts = {}) { orders.push([k, opts.ascending !== false]); return q; },
        limit(n) { count = n; return q; },
        range(a, b) { offset = a; count = b - a + 1; return q; },
        update(value) {
          if (table === 'attendee_cpd_certificate_delivery') {
            const writable = new Set(['status', 'provider_message_id', 'error', 'updated_at', 'rendered_email']);
            assert.ok(Object.keys(value).every(key => writable.has(key)), 'delivery finalization must respect service_role column grants');
          }
          update = value; return q;
        },
        maybeSingle() { single = true; return q; }, single() { single = true; return q; },
        then(resolve, reject) {
          try {
            if (insert) {
              rows[table] ||= [];
              if (table === 'certificate_survey_entitlement' && rows[table].some(row =>
                ['tenant_id', 'booking_source', 'booking_id', 'assignment_id'].every(key => row[key] === insert[key]))) {
                return Promise.resolve({ data: null, error: { code: '23505' } }).then(resolve, reject);
              }
              const inserted = { id: randomUUID(), ...insert };
              rows[table].push(inserted);
              filters.push(row => row.id === inserted.id);
            }
            const input = table === 'member_cpd_effective_ledger'
              ? (rows.member_cpd_points_ledger || []).map(row => ({ ...row, effective_member_id: row.effective_member_id || row.member_id }))
              : (rows[table] || []);
            let data = input.filter(row => filters.every(f => f(row)));
            if (update) data.forEach(row => Object.assign(row, update));
            data = data.slice().sort((a, b) => {
              for (const [key, asc] of orders) {
                if (a[key] !== b[key]) return (a[key] > b[key] ? 1 : -1) * (asc ? 1 : -1);
              }
              return 0;
            }).slice(offset, offset + count).map(row => ({ ...row }));
            return Promise.resolve({ data: single ? data[0] || null : data, error: null }).then(resolve, reject);
          } catch (error) { return Promise.reject(error).then(resolve, reject); }
        },
      };
      return q;
    },
  };
}

async function fixture(source = 'standard') {
  const document = await PDFDocument.create(); document.addPage([500, 300]);
  const bytes = Buffer.from(await document.save());
  const booking = { id: bookingId, tenant_id: tenantId, event_id: eventId, status: 'confirmed',
    ticket_class_id: 'ticket', attendee_first_name: 'Real', attendee_last_name: 'Attendee',
    attendee_email: 'attendee@example.test' };
  const event = { id: eventId, tenant_id: tenantId, title: 'Real event',
    start_date: '2026-03-29', end_date: '2026-03-30', timezone: 'Europe/London',
    pricing_config: { ticket_classes: [{ id: 'ticket', name: 'Ticket' }] } };
  const template = { id: templateId, tenant_id: tenantId, status: 'active', version: 1, name: 'Certificate',
    source_bucket: 'private-uploads', source_path: `${tenantId}/cpd-certificate-templates/source.pdf`,
    source_sha256: createHash('sha256').update(bytes).digest('hex') };
  const config = { eventRule: { template_id: templateId, date_mode: 'event', start_date: null, end_date: null }, ticketRules: {} };
  const db = database({
    [source === 'standard' ? 'booking' : 'complex_event_booking']: [booking],
    [source === 'standard' ? 'event' : 'complex_event']: [event],
    complex_event_ticket_class: [{ id: 'ticket', tenant_id: tenantId, complex_event_id: eventId, name: 'Ticket' }],
    event_cpd_certificate_config: [{ tenant_id: tenantId, event_id: eventId, event_type: source === 'standard' ? 'event' : 'complex_event', config }],
    cpd_certificate_template: [template], cpd_certificate_placeholder: [field('member.full_name')],
    member: [], event_cpd_points_rule: [],
    attendee_cpd_certificate_delivery: [],
  });
  const stored = new Map();
  db.storage = { from(bucket) {
    if (bucket === 'issued-cpd-certificates') return {
      async upload(path, pdf) { stored.set(path, Buffer.from(pdf)); return { error: null }; },
      async download(path) { return stored.has(path) ? { data: new Blob([stored.get(path)]) } : { error: new Error('missing') }; },
      async remove(paths) { paths.forEach(path => stored.delete(path)); return { error: null }; },
    };
    assert.equal(bucket, 'private-uploads');
    return { async download(path) { assert.equal(path, template.source_path); return { data: new Blob([bytes]) }; } };
  } };
  return { db, booking, event, template, config, bytes, identity: { ...identity, bookingSource: source } };
}

test('daily certificate requires finalized programme and uses awarded snapshots rather than edited allowances', async () => {
  for (const source of ['standard','complex']) {
    const f=await fixture(source);
    if(source==='standard') f.event.is_training=true;
    f.db.rows[source==='standard'?'event_agenda_item':'complex_event_session']=[{
      id:'item',tenant_id:tenantId,event_id:eventId,complex_event_id:eventId,cpd_points:999,
    }];
    f.db.rows.member=[{id:'member',tenant_id:tenantId,email:f.booking.attendee_email}];
    let ready=false;
    f.db.rpc=async name=>{assert.equal(name,'item_cpd_certificate_state');return {data:{enabled:true,ready}};};
    f.db.rows.cpd_certificate_placeholder=[field('cpd.daily_points',{multiline:true,height:90,width:460,missing_policy:'error'}),field('cpd.cpd_points')];
    f.db.rows.member_cpd_points_ledger=[['a','2026-01-05',2],['b','2026-01-06',1]].map(([id,day,points_value])=>({
      id,tenant_id:tenantId,member_id:'member',booking_type:source==='standard'?'booking':'complex_event_booking',
      booking_id:bookingId,event_id:eventId,event_type:source==='standard'?'event':'complex_event',
      entry_kind:'event_award',points_value,rule_snapshot:{itemCpd:{day}},
    }));
    const request={...f.identity,memberCertificateId:'member'};
    assert.match((await resolveAttendeeCertificate(f.db,request)).reason,/programme ends/);
    ready=true;
    const resolved=await resolveAttendeeCertificate(f.db,request);
    assert.equal(resolved.available,true,resolved.reason);
    assert.equal(resolved.values['cpd.cpd_points'],3);
    assert.equal(resolved.values['cpd.daily_points'],'Monday 5th January 2026 – 2 points\nTuesday 6th January 2026 – 1 point');
    assert.equal((await renderAttendeeCertificate(f.db,resolved)).subarray(0,5).toString(),'%PDF-');
    f.db.rows.member_cpd_points_ledger=[];
    assert.match((await resolveAttendeeCertificate(f.db,request)).reason,/No attended/);
  }
});

test('preview and test email do not issue; real send and resend use a retained PDF after template removal', async () => {
  const f = await fixture(); claims(f);
  let resolved = await resolveAttendeeCertificate(f.db, f.identity);
  const base = { booking_id: bookingId, booking_source: 'standard', expected_fingerprint: resolved.fingerprint };
  assert.equal((await invoke(f, { ...base, action: 'preview' })).statusCode, 200);
  assert.equal(f.db.rows.issued_cpd_certificate?.length || 0, 0);
  const testSend = await invoke(f, { ...base, action: 'test-send', confirmed: true,
    test_recipient: 'test@example.test', request_id: randomUUID() }, { send: async () => ({ success: true }) });
  assert.equal(testSend.statusCode, 200);
  assert.equal(f.db.rows.issued_cpd_certificate?.length || 0, 0);
  let original;
  const first = await invoke(f, { ...base, action: 'send', confirmed: true, request_id: randomUUID() }, {
    send: async opts => { original = opts.attachments[0].data; return { success: true }; },
  });
  assert.equal(first.statusCode, 200, JSON.stringify(first.body));
  assert.equal(f.db.rows.issued_cpd_certificate.length, 1);
  f.db.rows.cpd_certificate_template = [];
  f.db.rows.cpd_certificate_placeholder = [];
  resolved = await resolveAttendeeCertificate(f.db, f.identity);
  assert.equal(resolved.available, true);
  const second = await invoke(f, { ...base, expected_fingerprint: resolved.fingerprint,
    action: 'send', confirmed: true, deliberate_resend: true, request_id: randomUUID() }, {
    send: async opts => { assert.deepEqual(opts.attachments[0].data, original); return { success: true }; },
  });
  assert.equal(second.statusCode, 200, JSON.stringify(second.body));
  assert.equal(f.db.rows.issued_cpd_certificate.length, 1);
  f.booking.attendee_email = 'someone-else@example.test';
  assert.equal((await resolveAttendeeCertificate(f.db, f.identity)).available, false);
});

test('issued guest certificate survives verified member conversion and an equal initial award, never changed points', async () => {
  for (const { source, memberLink } of ['standard', 'complex'].flatMap(source =>
    [null, undefined, 'converted'].map(memberLink => ({ source, memberLink })))) {
    const f = await fixture(source);
    claims(f);
    f.db.rows.event_cpd_points_rule = [{ id: 'rule', tenant_id: tenantId,
      event_type: source === 'standard' ? 'event' : 'complex_event', event_id: eventId,
      ticket_id: null, active: true, trigger_type: 'registration', points_value: '1' }];
    const input = { booking_id: bookingId, booking_source: source };
    let r = await resolveAttendeeCertificate(f.db, f.identity);
    let original;
    const first = await invoke(f, { ...input, action: 'send', confirmed: true,
      request_id: randomUUID(), expected_fingerprint: r.fingerprint }, {
      send: async opts => { original = opts.attachments[0].data; return { success: true }; },
    });
    assert.equal(first.statusCode, 200, JSON.stringify(first.body));
    const archiveBefore = JSON.stringify(f.db.rows.issued_cpd_certificate);
    f.booking.member_id = memberLink;
    f.db.rows.member = [{ id: 'converted', tenant_id: tenantId, email: f.booking.attendee_email }];
    r = await resolveAttendeeCertificate(f.db, f.identity);
    assert.equal(r.available, true, r.reason);
    assert.equal(r.award_required, false, 'resending an archive must not award points');
    assert.equal(r.provenance.verified_guest_conversion, true);
    assert.deepEqual(await renderAttendeeCertificate(f.db, r), original);
    const download = await resolveAttendeeCertificate(f.db, { ...f.identity, memberCertificateId: 'converted' });
    assert.equal(download.available, true, download.reason);
    assert.deepEqual(await renderAttendeeCertificate(f.db, download), original);
    assert.equal((await resolveAttendeeCertificate(f.db, { ...f.identity, memberCertificateId: 'someone-else' })).available, false);
    const resend = await invoke(f, { ...input, action: 'send', confirmed: true, deliberate_resend: true,
      request_id: randomUUID(), expected_fingerprint: r.fingerprint }, {
      send: async opts => { assert.deepEqual(opts.attachments[0].data, original); return { success: true }; },
    });
    assert.equal(resend.statusCode, 200, JSON.stringify(resend.body));
    assert.equal(f.db.rows.member_cpd_points_ledger?.length || 0, 0);
    const award = { id: 'new-award', tenant_id: tenantId, member_id: 'converted',
      booking_type: source === 'standard' ? 'booking' : 'complex_event_booking',
      event_type: source === 'standard' ? 'event' : 'complex_event',
      booking_id: bookingId, event_id: eventId, entry_kind: 'event_award', points_value: '1.0000' };
    f.db.rows.member_cpd_points_ledger = [award];
    const beforeAwardFingerprint = r.fingerprint;
    r = await resolveAttendeeCertificate(f.db, f.identity);
    assert.equal(r.available, true, r.reason);
    assert.notEqual(r.fingerprint, beforeAwardFingerprint);
    assert.equal(r.award_status, 'awarded');
    assert.deepEqual(await renderAttendeeCertificate(f.db, r), original);
    const awardedDownload = await resolveAttendeeCertificate(f.db, { ...f.identity, memberCertificateId: 'converted' });
    assert.equal(awardedDownload.available, true, awardedDownload.reason);
    assert.deepEqual(await renderAttendeeCertificate(f.db, awardedDownload), original);
    assert.equal(f.booking.member_id, memberLink, 'reading a guest certificate must not link the booking');
    award.points_value = '2';
    assert.equal((await resolveAttendeeCertificate(f.db, f.identity)).available, false);
    award.points_value = '1';
    award.entry_kind = 'manual_adjustment';
    assert.equal((await resolveAttendeeCertificate(f.db, f.identity)).available, false);
    award.entry_kind = 'event_award';
    f.db.rows.member_cpd_points_ledger.push({ ...award, id: 'reversal', entry_kind: 'reversal', points_value: '-1' });
    assert.equal((await resolveAttendeeCertificate(f.db, f.identity)).available, false);
    f.db.rows.member_cpd_points_ledger = [];
    const oldName = f.booking.attendee_first_name;
    f.booking.attendee_first_name = 'Another person';
    assert.equal((await resolveAttendeeCertificate(f.db, f.identity)).available, false);
    f.booking.attendee_first_name = oldName;
    const snapshot = f.db.rows.issued_cpd_certificate[0].snapshot;
    const savedEmail = snapshot.values['attendee.email'];
    snapshot.values['attendee.email'] = 'someone-else@example.test';
    assert.equal((await resolveAttendeeCertificate(f.db, { ...f.identity, memberCertificateId: 'converted' })).available, false);
    snapshot.values['attendee.email'] = savedEmail;
    snapshot.policy.provenance.event_id = 'another-event';
    assert.equal((await resolveAttendeeCertificate(f.db, { ...f.identity, memberCertificateId: 'converted' })).available, false);
    snapshot.policy.provenance.event_id = eventId;
    f.booking.member_id = 'purchaser';
    assert.equal((await resolveAttendeeCertificate(f.db, f.identity)).available, false);
    f.booking.member_id = 'converted';
    f.db.rows.member.push({ id: 'duplicate', tenant_id: tenantId, email: f.booking.attendee_email });
    // An ambiguous member match must not be accepted as a conversion.
    assert.equal((await resolveAttendeeCertificate(f.db, { ...f.identity, memberCertificateId: 'converted' })).available, false);
    assert.equal(JSON.stringify(f.db.rows.issued_cpd_certificate), archiveBefore);
  }
});

test('regular and complex guests resolve real data without attendance or points awards, and render actual PDFs', async () => {
  for (const source of ['standard', 'complex']) {
    const f = await fixture(source);
    const resolved = await resolveAttendeeCertificate(f.db, f.identity);
    assert.equal(resolved.available, true);
    assert.equal(resolved.can_send, true);
    assert.equal(resolved.values['member.full_name'], 'Real Attendee');
    assert.equal(resolved.values['cpd.activity_date_range'], '29 March 2026 – 30 March 2026');
    assert.equal(resolved.values['cpd.cpd_points'], undefined);
    const pdf = await renderAttendeeCertificate(f.db, resolved);
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
    assert.equal((await PDFDocument.load(pdf)).getPageCount(), 1);
  }
});

test('suppression, ticket template override, independent dates, inactive/missing/private ownership and cancellation fail closed', async () => {
  const f = await fixture();
  f.config.ticketRules.ticket = { template_mode: 'none', date_mode: 'inherit' };
  assert.match((await resolveAttendeeCertificate(f.db, identity)).reason, /no template/);
  const override = { ...f.template, id: randomUUID(), name: 'Override' };
  f.db.rows.cpd_certificate_template.push(override);
  f.config.ticketRules.ticket = { template_mode: 'override', template_id: override.id,
    date_mode: 'custom', start_date: '2026-08-03', end_date: '2026-08-04' };
  let r = await resolveAttendeeCertificate(f.db, identity);
  assert.equal(r.template.id, override.id);
  assert.equal(r.values['cpd.activity_date_range'], '3 August 2026 – 4 August 2026');
  override.status = 'archived';
  assert.match((await resolveAttendeeCertificate(f.db, identity)).reason, /inactive/);
  override.status = 'active'; override.tenant_id = otherTenant;
  assert.match((await resolveAttendeeCertificate(f.db, identity)).reason, /unavailable/);
  override.tenant_id = tenantId; override.source_path = `${otherTenant}/source.pdf`;
  assert.equal((await resolveAttendeeCertificate(f.db, identity)).available, false);
  f.booking.status = 'cancelled';
  assert.match((await resolveAttendeeCertificate(f.db, identity)).reason, /cancelled/);
});

test('invalid date, missing name, ambiguous legacy ticket and unknown required fields explain unavailability', async () => {
  const f = await fixture();
  f.event.start_date = null;
  assert.match((await resolveAttendeeCertificate(f.db, identity)).reason, /date unavailable/);
  f.event.start_date = '2026-03-29'; f.booking.ticket_class_id = null;
  assert.match((await resolveAttendeeCertificate(f.db, identity)).reason, /unambiguously/);
  f.booking.ticket_class_name = 'Ticket';
  assert.equal((await resolveAttendeeCertificate(f.db, identity)).available, true);
  f.db.rows.cpd_certificate_placeholder.push(field('cpd.certificate_number', { missing_policy: 'error', default_value: 'FAKE', sample_value: 'SAMPLE' }));
  assert.match((await resolveAttendeeCertificate(f.db, identity)).reason, /cpd.certificate_number/);
  f.db.rows.cpd_certificate_placeholder = [];
  f.booking.attendee_first_name = ''; f.booking.attendee_last_name = '';
  assert.match((await resolveAttendeeCertificate(f.db, identity)).reason, /name is missing/);
});

test('sample/default/literal data cannot leak; missing email permits preview; only matched attendee ledger values contribute member points', async () => {
  assert.deepEqual(realCertificatePlaceholders([field('x', { sample_value: 'SAMPLE', default_value: 'FAKE', missing_policy: 'literal' })], {}).placeholders[0].default_value, null);
  const f = await fixture();
  f.booking.attendee_email = '';
  f.db.rows.cpd_certificate_placeholder.push(field('cpd.cpd_points', { default_value: '800' }));
  let r = await resolveAttendeeCertificate(f.db, identity);
  assert.equal(r.available, true); assert.equal(r.can_send, false);
  assert.equal(r.values['cpd.cpd_points'], undefined);
  f.db.rows.member_cpd_points_ledger = [
    { id: '1', tenant_id: tenantId, booking_type: 'booking', booking_id: bookingId, event_type: 'event', event_id: eventId, points_value: '8' },
    { id: '2', tenant_id: tenantId, booking_type: 'booking', booking_id: bookingId, event_type: 'event', event_id: eventId, points_value: '-2' },
    { id: '3', tenant_id: otherTenant, booking_type: 'booking', booking_id: bookingId, event_type: 'event', event_id: eventId, points_value: '999' },
  ];
  f.db.rows.member = [{ id: 'attendee-member', tenant_id: tenantId, email: '', first_name: 'Real' }];
  f.booking.attendee_email = 'attendee@example.test';
  f.db.rows.member[0].email = 'attendee@example.test';
  f.db.rows.member_cpd_points_ledger[0].member_id = 'attendee-member';
  f.db.rows.member_cpd_points_ledger[1].member_id = 'attendee-member';
  r = await resolveAttendeeCertificate(f.db, identity);
  assert.equal(r.values['cpd.cpd_points'], 6);
  await assert.rejects(resolveAttendeeCertificate(f.db, { ...identity, tenantId: otherTenant }), /not found/);
  r.template.source_sha256 = 'bad';
  await assert.rejects(renderAttendeeCertificate(f.db, r), /source changed/);
});

async function invoke(f, input = {}, extra = {}) {
  const output = { statusCode: 200, headers: {} };
  const res = { setHeader(k, v) { output.headers[k] = v; },
    status(s) { output.statusCode = s; return res; },
    json(data) { output.body = data; return res; }, send(data) { output.body = data; return res; } };
  const { method = 'POST', ...body } = input;
  await handleAttendeeCertificate({ method, body, query: body }, res, {
    db: f.db, contextFor: async () => ({ tenantId, isAuthenticated: true, roleId: 'report-role', memberId: 'admin' }),
    adminAccess: async () => true, featureAccess: async () => true, ...extra,
  });
  return output;
}

test('manual member certificate awards only on explicit send, then renders ledger points; preview and test remain read-only', async () => {
  const f = await fixture();
  f.db.rows.member = [{ id: 'attendee', tenant_id: tenantId, email: f.booking.attendee_email }];
  f.db.rows.event_cpd_points_rule = [{ id: 'manual-rule', tenant_id: tenantId, event_type: 'event',
    event_id: eventId, active: true, ticket_id: null, trigger_type: 'attendance', points_value: '10' }];
  f.db.rows.member_cpd_points_ledger = [];
  claims(f);
  const claimRpc = f.db.rpc;
  let awards = 0, sends = 0;
  f.db.rpc = async (name, args) => {
    if (name !== 'award_manual_certificate_points') return claimRpc(name, args);
    awards++;
    assert.equal(args.p_rule_id, 'manual-rule');
    assert.equal(args.p_points, 10);
    f.db.rows.member_cpd_points_ledger.push({ id: 'award', tenant_id: tenantId, member_id: 'attendee',
      booking_type: 'booking', booking_id: bookingId, event_type: 'event', event_id: eventId, entry_kind: 'event_award', points_value: 10 });
    return { data: 'award', error: null };
  };
  const resolved = await resolveAttendeeCertificate(f.db, identity);
  const input = { booking_id: bookingId, booking_source: 'standard', expected_fingerprint: resolved.fingerprint,
    request_id: randomUUID(), confirmed: true };
  const deps = { send: async () => { sends++; return { success: true }; } };
  assert.equal((await invoke(f, { ...input, action: 'preview' }, deps)).statusCode, 200);
  assert.equal((await invoke(f, { ...input, action: 'test-send', test_recipient: 'review@example.test' }, deps)).statusCode, 200);
  assert.equal(awards, 0);
  assert.equal((await invoke(f, { ...input, action: 'send', request_id: randomUUID() }, deps)).statusCode, 400);
  const sent = await invoke(f, { ...input, action: 'send', request_id: randomUUID(),
    award_confirmed: true, override_reason: 'Approved individual advance certificate request' }, deps);
  assert.equal(sent.statusCode, 200, JSON.stringify(sent.body));
  assert.equal(sent.body.award_status, 'awarded');
  assert.equal(awards, 1); assert.equal(sends, 2);
  const after = await resolveAttendeeCertificate(f.db, identity);
  assert.equal(after.certificate_points_source, 'member_ledger');
  assert.equal(after.certificate_points, 10);
  assert.equal(after.award_required, false);
});

test('test send uses only the chosen recipient and isolated audit, without attendee sent status', async () => {
  const f = await fixture();
  const resolved = await resolveAttendeeCertificate(f.db, identity);
  claims(f);
  const input = { booking_id: bookingId, booking_source: 'standard', action: 'test-send',
    test_recipient: ' reviewer@example.test ', expected_fingerprint: resolved.fingerprint,
    confirmed: true, request_id: randomUUID() };
  let sent;
  const deps = { send: async message => { sent = message; return { success: true }; },
    prepareSurveyLinks: async () => { throw new Error('No survey list in this template'); } };
  const result = await invoke(f, input, deps);
  assert.equal(result.statusCode, 200);
  assert.equal(result.body.test_recipient, 'reviewer@example.test');
  assert.equal(result.body.latest_delivery, undefined);
  assert.equal(sent.to, 'reviewer@example.test');
  assert.equal(sent.subject, `[TEST] ${resolved.email_message.subject}`);
  assert.ok(sent.html.endsWith(resolved.email_message.html));
  assert.match(sent.html, /REAL ATTENDEE SURVEY LINKS.*do not submit/);
  assert.match(sent.html, /private\/signed-out browser/);
  assert.match(sent.text, /private\/signed-out browser/);
  assert.match(sent.text, /Submitting records a real response/);
  assert.equal(sent.resolveTransactionalPreferences, false);
  assert.equal(sent.cc, undefined);
  assert.equal(sent.bcc, undefined);
  assert.equal(sent.testMode, undefined, 'test emails must actually be delivered');
  assert.equal(sent.attachments[0].filename, 'cpd-certificate.pdf');
  assert.ok(sent.attachments[0].data.length > 0);
  assert.equal(f.db.rows.attendee_cpd_certificate_delivery[0].purpose, 'test');
  assert.equal(result.body.test_delivery.status, 'accepted');
  const meta = await invoke(f, { ...input, method: 'GET' });
  assert.equal(meta.body.latest_delivery, null);
  assert.equal(meta.body.can_send, true);
  assert.equal((await invoke(f, { ...input, confirmed: false }, deps)).statusCode, 400);
  assert.equal((await invoke(f, { ...input, request_id: undefined }, deps)).statusCode, 400);
  assert.equal((await invoke(f, input, { send: async () => assert.fail('replayed') })).body.duplicate, true);
  for (const address of ['', 'bad', 'a@example.test,b@example.test', 'a@example.test\r\nBcc:b@example.test']) {
    assert.equal((await invoke(f, { ...input, test_recipient: address }, {
      send: async () => { assert.fail('invalid recipient reached provider'); },
    })).statusCode, 400);
  }
  assert.equal((await invoke(f, input, { adminAccess: async () => false })).statusCode, 403);
  assert.equal((await invoke(f, { ...input, expected_fingerprint: 'stale' }, deps)).statusCode, 409);
  assert.equal((await invoke(f, { ...input, request_id: randomUUID() }, { send: async () => { throw new Error('timeout'); } })).statusCode, 502);
  assert.equal((await invoke(f, { ...input, request_id: randomUUID() }, deps)).statusCode, 409);
  assert.equal((await invoke(f, await sendInput(f), deps)).body.success, true);
});

test('report permissions, method validation, stale preview fingerprint and private PDF response', async () => {
  const f = await fixture();
  const input = { booking_id: bookingId, booking_source: 'standard' };
  assert.equal((await invoke(f, input, { contextFor: async () => null })).statusCode, 401);
  assert.equal((await invoke(f, input, { contextFor: async () => ({ tenantId, isAuthenticated: true, tenantMismatch: true }) })).statusCode, 409);
  assert.equal((await invoke(f, input, { adminAccess: async () => false })).statusCode, 403);
  assert.equal((await invoke(f, input, { featureAccess: async () => false })).statusCode, 403);
  assert.equal((await invoke(f, { ...input, method: 'DELETE' })).statusCode, 405);
  const meta = await invoke(f, { ...input, method: 'GET' });
  assert.equal(meta.body.template, undefined); assert.equal(meta.body.values, undefined);
  assert.equal(meta.body.available, true);
  const preview = { ...input, action: 'preview', expected_fingerprint: meta.body.fingerprint };
  assert.equal((await invoke(f, { ...preview, expected_fingerprint: 'stale' })).statusCode, 409);
  const pdf = await invoke(f, preview);
  assert.equal(pdf.headers['Content-Type'], 'application/pdf');
  assert.equal(pdf.headers['Cache-Control'], 'private, no-store');
  assert.equal(pdf.body.subarray(0, 5).toString(), '%PDF-');
  f.booking.attendee_email = 'changed@example.test';
  assert.equal((await invoke(f, preview)).statusCode, 409);
});

function claims(f) {
  f.db.rpc = async (name, p) => {
    assert.equal(name, 'claim_attendee_cpd_certificate_delivery');
    const rows = f.db.rows.attendee_cpd_certificate_delivery;
    const retry = rows.find(row => row.request_id === p.p_request_id);
    if (retry) {
      if (retry.purpose !== p.p_purpose || retry.recipient !== p.p_recipient
        || retry.fingerprint !== p.p_fingerprint || retry.booking_id !== p.p_booking_id
        || retry.booking_source !== p.p_booking_source)
        return { data: { claimed: false, reason: 'request_conflict' } };
      return { data: { claimed: false, reason: 'retry', delivery: retry } };
    }
    const unresolved = rows.find(row => row.purpose === p.p_purpose && ['pending', 'unknown'].includes(row.status));
    if (unresolved) return { data: { claimed: false, reason: 'unresolved', delivery: unresolved } };
    const accepted = rows.find(row => p.p_purpose === 'attendee' && row.purpose === 'attendee' && row.status === 'accepted');
    if (accepted && !p.p_deliberate_resend) return { data: { claimed: false, reason: 'resend_required', delivery: accepted } };
    const row = { id: randomUUID(), request_id: p.p_request_id, status: 'pending', tenant_id: tenantId,
      booking_source: p.p_booking_source, booking_id: p.p_booking_id, recipient: p.p_recipient,
      created_at: new Date().toISOString(), provenance: p.p_provenance, actor: p.p_actor,
      purpose: p.p_purpose, fingerprint: p.p_fingerprint };
    rows.push(row);
    return { data: { claimed: true, delivery: row } };
  };
}
test('badge-only notification uses configured event email without a PDF and has isolated delivery purpose',async()=>{
  const f=await fixture();
  selectEmail(f);
  const memberId=randomUUID();
  f.db.rows.member=[{id:memberId,tenant_id:tenantId,email:f.booking.attendee_email}];
  f.db.rows.member_badge=[{id:randomUUID(),tenant_id:tenantId,member_id:memberId,badge_id:randomUUID(),
    booking_id:bookingId,booking_type:'booking',event_id:eventId,source:'event_cpd',revoked_at:null}];
  // A badge notification does not depend on an active PDF template.
  f.template.status='inactive';
  f.config.eventRule.template_id=null;
  f.db.storage.from=()=>assert.fail('Badge-only email must not download a PDF');
  claims(f);
  const originalRpc=f.db.rpc;
  f.db.rpc=async(name,args)=>{assert.equal(args.p_purpose,'badge');return originalRpc(name,args);};
  const input={booking_id:bookingId,booking_source:'standard',notification_kind:'badge'};
  const metadata=await invoke(f,{...input,method:'GET'});
  assert.equal(metadata.statusCode,200);
  assert.equal(metadata.body.can_send,true,metadata.body.reason||metadata.body.send_reason);
  const result=await invoke(f,{...input,action:'send',confirmed:true,deliberate_resend:true,
    request_id:randomUUID(),expected_fingerprint:metadata.body.fingerprint},{
    send:async message=>{
      assert.equal(message.to,f.booking.attendee_email);
      assert.deepEqual(message.attachments,[]);
      assert.match(message.subject,/Real event/);
      return {success:true,id:'mock-badge-delivery'};
    }
  });
  assert.equal(result.statusCode,200,JSON.stringify(result.body));
  assert.equal(result.body.success,true);
  const certificateMetadata=await invoke(f,{booking_id:bookingId,booking_source:'standard',method:'GET'});
  assert.equal(certificateMetadata.body.latest_delivery,null);
});

async function sendInput(f) {
  const r = await resolveAttendeeCertificate(f.db, identity);
  return { booking_id: bookingId, booking_source: 'standard', action: 'send',
    expected_fingerprint: r.fingerprint, confirmed: true, request_id: randomUUID() };
}

test('send uses server recipient, real PDF, tenant transport; duplicate/concurrent requests never replay; deliberate resend allowed', async () => {
  const f = await fixture(); claims(f);
  const input = await sendInput(f);
  let sends = 0;
  const send = async opts => {
    sends++;
    assert.equal(opts.to, 'attendee@example.test'); assert.equal(opts.tenantId, tenantId);
    assert.equal(opts.attachments[0].contentType, 'application/pdf');
    assert.equal((await PDFDocument.load(opts.attachments[0].data)).getPageCount(), 1);
    return { success: true, messageId: 'provider-1', renderedSubject: 'Final subject',
      renderedHtml: '<p>Final recipient footer</p>', renderedText: 'Final text', fromAddress: 'sender@example.test', domain: 'example.test' };
  };
  const results = await Promise.all([
    invoke(f, { ...input, recipient: 'attacker@example.test' }, { send }), invoke(f, input, { send }),
  ]);
  assert.equal(sends, 1);
  assert.equal(results.some(r => r.body.success), true);
  const delivery = f.db.rows.attendee_cpd_certificate_delivery[0];
  assert.equal(delivery.provenance.delivered_email, undefined);
  assert.deepEqual(delivery.rendered_email, {
    subject: 'Final subject', html: '<p>Final recipient footer</p>', text: 'Final text',
    from: 'sender@example.test', domain: 'example.test',
  });
  const retry = await invoke(f, input, { send });
  assert.equal(retry.body.duplicate, true); assert.equal(retry.body.latest_delivery.status, 'accepted');
  assert.equal((await invoke(f, { ...input, request_id: randomUUID() }, { send })).statusCode, 409);
  const resent = await invoke(f, { ...input, request_id: randomUUID(), deliberate_resend: true }, { send });
  assert.equal(resent.body.success, true); assert.equal(sends, 2);
});

test('confirmation required; ambiguous/throwing provider fenced; definitive rejection recorded; pre-provider data change prevents send', async () => {
  for (const provider of [
    async () => ({ success: false, status: 400, ambiguousEffect: true, error: 'timeout' }),
    async () => { throw new Error('socket lost'); },
    async () => ({ success: false, status: 503, error: 'provider unavailable' }),
    async () => ({ success: false, status: 400, error: 'rejected' }),
  ]) {
    const f = await fixture(); claims(f);
    const input = await sendInput(f);
    assert.equal((await invoke(f, { ...input, confirmed: false }, { send: provider })).statusCode, 400);
    const result = await invoke(f, input, { send: provider });
    assert.equal(result.statusCode, 502);
    const status = result.body.latest_delivery.status;
    assert.equal(['unknown', 'failed'].includes(status), true);
    if (status === 'unknown') {
      let called = false;
      assert.equal((await invoke(f, { ...input, request_id: randomUUID(), deliberate_resend: true },
        { send: async () => { called = true; } })).statusCode, 409);
      assert.equal(called, false);
    }
  }
  const f = await fixture(); claims(f);
  const input = await sendInput(f);
  let calls = 0;
  const result = await invoke(f, input, {
    render: async () => { f.booking.attendee_email = 'new@example.test'; return Buffer.from('pdf'); },
    send: async () => { calls++; },
  });
  assert.equal(calls, 0); assert.equal(result.body.latest_delivery.status, 'failed');
});

test('missing recipient prevents transport, preparation failure records failed and audit-write failure keeps permanent pending fence', async () => {
  const f = await fixture(); claims(f);
  f.booking.attendee_email = 'invalid@example';
  let sends = 0;
  const send = async () => { sends++; return { success: true }; };
  assert.equal((await invoke(f, await sendInput(f), { send })).statusCode, 409);
  assert.equal(sends, 0);
  f.booking.attendee_email = 'real@example.test';
  const preparation = await invoke(f, await sendInput(f), {
    send, render: async () => { throw new Error('Source could not be read'); },
  });
  assert.equal(preparation.body.latest_delivery.status, 'failed');
  assert.equal(sends, 0);
  const realFrom = f.db.from;
  f.db.from = table => {
    const q = realFrom(table);
    if (table === 'attendee_cpd_certificate_delivery') {
      q.update = () => {
        q.then = (resolve, reject) => Promise.resolve({ error: new Error('DB connection lost') }).then(resolve, reject);
        return q;
      };
    }
    return q;
  };
  const input = await sendInput(f);
  const lost = await invoke(f, input, { send });
  assert.equal(lost.statusCode, 503); assert.match(lost.body.error, /Do not resend/);
  assert.equal(sends, 1);
  assert.equal(f.db.rows.attendee_cpd_certificate_delivery.some(row => row.status === 'pending'), true);
  const retry = await invoke(f, { ...input, request_id: randomUUID(), deliberate_resend: true }, { send });
  assert.equal(retry.statusCode, 409); assert.equal(sends, 1);
});

function selectEmail(f) {
  const email = { id: '66666666-6666-4666-8666-666666666666', tenant_id: tenantId,
    name: 'Personal certificate', category: 'events', is_active: true,
    subject: '{{attendee_first_name}}: {{event_name}} ({{cpd_points}})',
    body: '<p>{{attendee_name}} {{activity_date_range}} {{cpd_points}} {{organisation_name}}</p>{{communication_preferences_link}}',
    from_name: 'Certificates', reply_to: 'help@example.test' };
  f.config.eventRule.email_template_id = email.id;
  f.db.rows.email_template = [email];
  return email;
}

test('CPD email rendering is single-pass, escapes guest data, blanks unknowns and missing values, retains zero and authored preference tokens', () => {
  const html = renderCpdEmailContent('{{attendee_name}} {{cpd_points}} {{unknown}} {{organisation_name}} {{communication_preferences_link}}',
    { attendee_name: '<a>{{communication_preferences_url}}</a>', cpd_points: 0 }, true);
  assert.match(html, /&lt;a&gt;&#123;&#123;communication_preferences_url/);
  assert.match(html, / 0 /);
  assert.equal(html.endsWith('{{communication_preferences_link}}'), true);
  assert.equal(html.includes('{{unknown}}'), false);
  assert.equal(renderCpdEmailContent('{{attendee_name}}', { attendee_name: '{{cpd_points}}' }), 'cpd_points');
});

test('simple and complex saved templates personalize matched attendees using ledger points, attach PDF and audit message; selection/content invalidate confirmation', async () => {
  for (const source of ['standard', 'complex']) {
    const f = await fixture(source); claims(f);
    const email = selectEmail(f);
    f.db.rows.member_cpd_points_ledger = [
      { id: '1', tenant_id: tenantId, booking_type: source === 'standard' ? 'booking' : 'complex_event_booking',
        booking_id: bookingId, event_id: eventId, event_type: source === 'standard' ? 'event' : 'complex_event', points_value: 4 },
      { id: '2', tenant_id: tenantId, booking_type: source === 'standard' ? 'booking' : 'complex_event_booking',
        booking_id: bookingId, event_id: eventId, event_type: source === 'standard' ? 'event' : 'complex_event', points_value: -1 },
    ];
    f.db.rows.member = [{ id: 'attendee-member', tenant_id: tenantId, email: f.booking.attendee_email }];
    f.db.rows.member_cpd_points_ledger.forEach(row => { row.member_id = 'attendee-member'; });
    const r = await resolveAttendeeCertificate(f.db, f.identity);
    assert.equal(r.email_template_name, email.name);
    assert.equal(r.email_is_default, false);
    assert.equal(r.email_message.subject, 'Real: Real event (3)');
    assert.match(r.email_message.html, /29 March 2026 – 30 March 2026 3/);
    assert.equal(r.provenance.email.rendered_message.subject, r.email_message.subject);
    const input = { booking_id: bookingId, booking_source: source, action: 'send',
      expected_fingerprint: r.fingerprint, confirmed: true, request_id: randomUUID() };
    let sends = 0;
    const send = async opts => {
      sends++;
      assert.equal(opts.subject, r.email_message.subject);
      assert.equal(opts.to, f.booking.attendee_email);
      assert.equal(opts.replyTo, 'help@example.test');
      assert.equal(opts.resolveTransactionalPreferences, true);
      assert.equal(opts.attachments[0].data.subarray(0, 5).toString(), '%PDF-');
      return { success: true };
    };
    assert.equal((await invoke(f, input, { send })).body.success, true);
    email.body += ' Updated';
    assert.equal((await invoke(f, { ...input, request_id: randomUUID(), deliberate_resend: true }, { send })).statusCode, 409);
    email.body = r.provenance.email.body;
    f.config.eventRule.email_template_id = null;
    assert.equal((await invoke(f, input, { send })).statusCode, 409);
    assert.equal(sends, 1);
  }
});

test('guest certificate uses ticket override instead of event points; preview and email attach the same PDF without a member award', async () => {
  for (const source of ['standard', 'complex']) {
    const f = await fixture(source); claims(f); selectEmail(f);
    f.booking.member_id = 'purchaser';
    f.db.rows.member = [{ id: 'purchaser', tenant_id: tenantId, email: 'purchaser@example.test',
      membership_number: 'PURCHASER' }];
    f.db.rows.cpd_certificate_placeholder.push(field('cpd.cpd_points', { missing_policy: 'error' }));
    f.db.rows.event_cpd_points_rule = [
      { id: 'wide', tenant_id: tenantId, event_type: source === 'standard' ? 'event' : 'complex_event',
        event_id: eventId, active: true, ticket_id: null, trigger_type: 'registration', points_value: '8' },
      { id: 'ticket-rule', tenant_id: tenantId, event_type: source === 'standard' ? 'event' : 'complex_event',
        event_id: eventId, active: true, ticket_id: 'ticket', trigger_type: 'registration', points_value: '5' },
    ];
    f.db.rows.member_cpd_points_ledger = [{ id: 'purchaser-award', tenant_id: tenantId,
      member_id: 'purchaser', booking_type: source === 'standard' ? 'booking' : 'complex_event_booking',
      booking_id: bookingId, event_type: source === 'standard' ? 'event' : 'complex_event',
      event_id: eventId, points_value: 8 }];
    let r = await resolveAttendeeCertificate(f.db, f.identity);
    assert.equal(r.values['cpd.cpd_points'], '5');
    assert.equal(r.values['member.membership_number'], '');
    assert.equal(r.email_message.subject, 'Real: Real event (5)');
    assert.equal(r.provenance.guest_certificate_points_evidence.rule_id, 'ticket-rule');
    assert.deepEqual(r.provenance.points_ledger, []);
    const input = { booking_id: bookingId, booking_source: source };
    const metadata = (await invoke(f, { ...input, method: 'GET' })).body;
    assert.equal(metadata.certificate_points, '5');
    assert.equal(metadata.certificate_points_source, 'guest_rule');
    const pdf = (await invoke(f, { ...input, action: 'preview', expected_fingerprint: metadata.fingerprint })).body;
    let sent = 0;
    const response = await invoke(f, { ...input, action: 'send', confirmed: true,
      expected_fingerprint: metadata.fingerprint, request_id: randomUUID() }, {
      send: async opts => {
        sent++;
        assert.equal(opts.to, 'attendee@example.test');
        assert.equal(opts.subject, 'Real: Real event (5)');
        assert.deepEqual(opts.attachments[0].data, pdf);
        return { success: true };
      },
    });
    assert.equal(response.body.success, true);
    assert.equal(sent, 1);
    assert.equal(f.db.rows.member_cpd_points_ledger.length, 1);
    assert.equal(f.db.rows.attendee_cpd_certificate_delivery[0].provenance.guest_certificate_points_evidence.qualifies, true);
    f.booking.ticket_class_id = null;
    f.booking.ticket_class_name = 'Ticket';
    r = await resolveAttendeeCertificate(f.db, f.identity);
    assert.equal(r.values['cpd.cpd_points'], '5');
    f.booking.ticket_class_id = 'ticket';
    f.db.rows.event_cpd_points_rule[1].active = false;
    // A later rule edit does not rewrite a guest certificate already issued.
    assert.equal((await resolveAttendeeCertificate(f.db, f.identity)).values['cpd.cpd_points'], '5');
  }
});

test('guest disabled, zero and attendance-only overrides cannot inherit registration points or use stale attendance', async () => {
  for (const source of ['standard', 'complex']) {
    const f = await fixture(source);
    f.db.rows.cpd_certificate_placeholder.push(field('cpd.cpd_points', { missing_policy: 'error' }));
    f.db.rows.event_cpd_points_rule = [
      { id: 'wide', tenant_id: tenantId, event_type: source === 'standard' ? 'event' : 'complex_event',
        event_id: eventId, active: true, ticket_id: null, trigger_type: 'registration', points_value: '8' },
      { id: 'ticket-rule', tenant_id: tenantId, event_type: source === 'standard' ? 'event' : 'complex_event',
        event_id: eventId, active: true, ticket_id: 'ticket', trigger_type: 'attendance', points_value: '5' },
    ];
    let r = await resolveAttendeeCertificate(f.db, f.identity);
    assert.match(r.reason, /cpd.cpd_points/);
    if (source === 'standard') {
      f.booking.checked_in_at = '2026-03-29T12:00:00Z';
      f.booking.check_in_reversed_at = '2026-03-29T13:00:00Z';
      assert.match((await resolveAttendeeCertificate(f.db, f.identity)).reason, /cpd.cpd_points/);
      f.booking.checked_in_at = '2026-03-29T14:00:00Z';
    } else {
      f.db.rows.complex_event_session_checkin = [{ id: 'checkin', tenant_id: tenantId,
        complex_event_id: eventId, booking_id: bookingId, session_id: 'session',
        checked_in_at: '2026-03-29T14:00:00Z' }];
      assert.match((await resolveAttendeeCertificate(f.db, f.identity)).reason, /cpd.cpd_points/);
      f.db.rows.complex_event_session = [{ id: 'session', tenant_id: tenantId, complex_event_id: eventId }];
    }
    r = await resolveAttendeeCertificate(f.db, f.identity);
    assert.equal(r.values['cpd.cpd_points'], '5');
    f.db.rows.event_cpd_points_rule[1].is_no_award = true;
    assert.match((await resolveAttendeeCertificate(f.db, f.identity)).reason, /cpd.cpd_points/);
    f.db.rows.event_cpd_points_rule[1].is_no_award = false;
    f.db.rows.event_cpd_points_rule[1].points_value = '0';
    assert.match((await resolveAttendeeCertificate(f.db, f.identity)).reason, /cpd.cpd_points/);
  }
});

test('matched attendee with missing member award does not borrow guest rule or purchaser ledger', async () => {
  const f = await fixture();
  f.db.rows.cpd_certificate_placeholder.push(field('cpd.cpd_points', { missing_policy: 'error' }));
  f.db.rows.member = [{ id: 'attendee', tenant_id: tenantId, email: f.booking.attendee_email }];
  f.db.rows.event_cpd_points_rule = [{ id: 'wide', tenant_id: tenantId, event_type: 'event',
    event_id: eventId, active: true, ticket_id: null, trigger_type: 'registration', points_value: '8' }];
  f.db.rows.member_cpd_points_ledger = [{ id: 'other', tenant_id: tenantId, member_id: 'purchaser',
    booking_type: 'booking', booking_id: bookingId, event_type: 'event', event_id: eventId, points_value: 8 }];
  const prospective = await resolveAttendeeCertificate(f.db, identity);
  assert.equal(prospective.certificate_points, 8);
  assert.equal(prospective.award_required, true);
  assert.equal(prospective.certificate_points_source, 'member_rule');
  assert.deepEqual(prospective.provenance.points_ledger, []);
  f.db.rows.member_cpd_points_ledger.push({ ...f.db.rows.member_cpd_points_ledger[0],
    id: 'attendee-award', member_id: 'attendee', points_value: 5 });
  assert.equal((await resolveAttendeeCertificate(f.db, identity)).values['cpd.cpd_points'], 5);
});

test('guest attendance points require current online outcome belonging to a tracked target in the event', async () => {
  const f = await fixture();
  f.db.rows.cpd_certificate_placeholder.push(field('cpd.cpd_points', { missing_policy: 'error' }));
  f.db.rows.event_cpd_points_rule = [{ id: 'attendance', tenant_id: tenantId, event_type: 'event',
    event_id: eventId, active: true, ticket_id: 'ticket', trigger_type: 'attendance', points_value: '5' }];
  f.db.rows.attendance_current_outcome = [{ tenant_id: tenantId, booking_type: 'booking',
    booking_id: bookingId, provider: 'zoom', status: 'attended',
    attendance_target_id: 'target', outcome_revision_id: 'revision' }];
  f.db.rows.attendance_target = [{ tenant_id: tenantId, id: 'target', event_id: 'other', tracking_enabled: true }];
  assert.match((await resolveAttendeeCertificate(f.db, identity)).reason, /cpd.cpd_points/);
  f.db.rows.attendance_target[0].event_id = eventId;
  f.db.rows.attendance_target[0].tracking_enabled = false;
  assert.match((await resolveAttendeeCertificate(f.db, identity)).reason, /cpd.cpd_points/);
  f.db.rows.attendance_target[0].tracking_enabled = true;
  const eligible = await resolveAttendeeCertificate(f.db, identity);
  assert.equal(eligible.values['cpd.cpd_points'], '5');
  assert.equal(eligible.provenance.guest_certificate_points_evidence.id, 'revision');
  f.db.rows.attendance_current_outcome[0].status = 'absent';
  const current = await resolveAttendeeCertificate(f.db, identity);
  assert.notEqual(current.fingerprint, eligible.fingerprint);
  assert.match(current.reason, /cpd.cpd_points/);
});

test('deleted, cross-tenant, inactive and wrong-category email templates block sending but preserve PDF preview', async () => {
  for (const mutate of [
    (f) => { f.db.rows.email_template = []; },
    (_f, email) => { email.tenant_id = otherTenant; },
    (_f, email) => { email.is_active = false; },
    (_f, email) => { email.category = 'welcome'; },
  ]) {
    const f = await fixture(); const email = selectEmail(f); mutate(f, email);
    const r = await resolveAttendeeCertificate(f.db, identity);
    assert.equal(r.available, true); assert.equal(r.can_send, false);
    assert.match(r.email_reason, /administrator/);
    assert.equal(r.email_is_default, false);
    const result = await invoke(f, { booking_id: bookingId, booking_source: 'standard', action: 'preview', expected_fingerprint: r.fingerprint });
    assert.equal(result.statusCode, 200);
    assert.equal(result.body.subarray(0, 5).toString(), '%PDF-');
  }
});

test('tenant sender constraints reject unsafe envelopes and recheck content changes immediately before provider', async () => {
  const f = await fixture(); const email = selectEmail(f); claims(f);
  email.from_email = 'impersonate@another-tenant.test';
  assert.equal((await resolveAttendeeCertificate(f.db, identity)).can_send, false);
  email.from_email = null;
  email.from_name = 'Bad\r\nBcc: victim@example.test';
  assert.match((await prepareCpdEmail(f.db, tenantId, { template: email }, {})).reason, /sender name/);
  email.from_name = 'Certificates';
  const r = await resolveAttendeeCertificate(f.db, identity);
  let calls = 0;
  const result = await invoke(f, { booking_id: bookingId, booking_source: 'standard', action: 'send',
    confirmed: true, request_id: randomUUID(), expected_fingerprint: r.fingerprint }, {
    render: async () => { email.subject += ' changed'; return Buffer.from('pdf'); },
    send: async () => { calls++; return { success: true }; },
  });
  assert.equal(calls, 0);
  assert.equal(result.body.latest_delivery.status, 'failed');
});

test('certificate email preview and send use survey list without leaking delivered bearer into audit', async () => {
  const f = await fixture(); claims(f);
  const template = selectEmail(f);
  template.body = '<p>Hello {{attendee_name}}</p>{{event_survey_list}}';
  f.db.rows.tenant = [{ id: tenantId, slug: 'tenant', domain: 'tenant.example.test' }];
  f.db.rows.event_survey_assignment = [{
    id: randomUUID(), form_id: randomUUID(), tenant_id: tenantId, event_id: eventId,
    event_type: 'event', status: 'active', access_mode: 'authenticated',
    token: 'shared-link', closes_at: '2099-01-01T00:00:00Z',
  }];
  f.db.rows.form = [{
    id: f.db.rows.event_survey_assignment[0].form_id, tenant_id: tenantId,
    form_type: 'survey', name: 'Feedback', description: 'Share your thoughts',
    is_active: true, survey_settings: { status: 'published', current_version: 1 },
  }];
  const resolved = await resolveAttendeeCertificate(f.db, identity);
  assert.match(resolved.email_message.html, /Feedback/);
  assert.doesNotMatch(JSON.stringify(resolved.provenance), /certificate_grant/);
  const input = { booking_id: bookingId, booking_source: 'standard', expected_fingerprint: resolved.fingerprint };
  const meta = await invoke(f, { ...input, method: 'GET' });
  assert.equal(meta.body.can_preview_email, true);
  const preview = await invoke(f, { ...input, action: 'email-preview' });
  assert.equal(preview.statusCode, 200);
  assert.match(preview.body.html, /Feedback/);
  assert.equal(preview.body.recipient, resolved.recipient);
  assert.doesNotMatch(preview.body.html, /certificate_grant/);
  assert.equal(preview.body.attachment.filename, 'cpd-certificate.pdf');
  assert.ok(preview.body.attachment.bytes > 100);
  assert.match(preview.body.attachment.sha256, /^[a-f0-9]{64}$/);
  assert.match(preview.body.text, /Feedback/);
  assert.equal(f.db.rows.attendee_cpd_certificate_delivery.length, 0);
  const token = 'z'.repeat(43);
  let issued = 0;
  const result = await invoke(f, {
    ...input, action: 'send', confirmed: true, request_id: randomUUID(),
  }, {
    prepareSurveyLinks: async ({ preview: isPreview, bookingId: selectedBooking, deliveryId }) => {
      assert.equal(isPreview, false); assert.equal(selectedBooking, bookingId);
      assert.match(deliveryId, /^[0-9a-f-]{36}$/);
      issued++;
      const url = `https://tenant.example.test/survey/shared-link#certificate_grant=${token}`;
      return { html: `<a href="${url}">Complete survey</a>`, text: `Complete survey: ${url}`,
        grantIds: ['credential-1'], snapshot: resolved.survey_list.snapshot };
    },
    setSurveyGrantDelivery: async () => { throw new Error('Acceptance requires no second write'); },
    send: async message => {
      assert.equal(message.enableTracking, false);
      assert.match(message.html, new RegExp(token));
      assert.match(message.text, new RegExp(token));
      return { success: true, renderedHtml: message.html, renderedText: message.text };
    },
  });
  assert.equal(result.body.success, true);
  assert.equal(issued, 1);
  assert.doesNotMatch(JSON.stringify(f.db.rows.attendee_cpd_certificate_delivery), new RegExp(token));
  assert.doesNotMatch(JSON.stringify(f.db.rows.attendee_cpd_certificate_delivery[0].provenance), /certificate_grant/);
});

test('genuine test links share attendee entitlement and accepted-only security without attendee delivery side effects', async () => {
  for (const providerStatus of ['accepted', 'failed', 'unknown']) {
    const f = await fixture(); claims(f);
    const template = selectEmail(f);
    template.body = '{{event_survey_list}}';
    f.db.rows.tenant = [{ id: tenantId, slug: 'tenant', domain: 'tenant.example.test' }];
    const assignment = { id: randomUUID(), tenant_id: tenantId, event_id: eventId,
      event_type: 'event', status: 'active', token: 'shared-token',
      form_id: randomUUID(), closes_at: '2099-01-01T00:00:00Z' };
    f.db.rows.event_survey_assignment = [assignment];
    f.db.rows.form = [{ id: assignment.form_id, tenant_id: tenantId, form_type: 'survey',
      name: 'Feedback', is_active: true, survey_settings: { status: 'published', current_version: 1 } }];
    const resolved = await resolveAttendeeCertificate(f.db, identity);
    const input = { booking_id: bookingId, booking_source: 'standard', action: 'test-send',
      expected_fingerprint: resolved.fingerprint, confirmed: true, request_id: randomUUID(),
      test_recipient: 'reviewer@example.test' };
    let token;
    const result = await invoke(f, input, { send: async message => {
      token = message.html.match(/certificate_grant=([A-Za-z0-9_-]{43})/)[1];
      assert.equal(message.to, input.test_recipient);
      assert.equal(await resolveCertificateSurveyGrantState(f.db, tenantId, assignment, token), null);
      return providerStatus === 'accepted' ? { success: true, renderedHtml: message.html }
        : { success: false, status: providerStatus === 'failed' ? 400 : 503 };
    } });
    assert.equal(result.body.latest_delivery, undefined);
    assert.equal(result.body.test_delivery.status, providerStatus);
    const entitlement = f.db.rows.certificate_survey_entitlement[0];
    assert.equal(entitlement.recipient_email, f.booking.attendee_email);
    assert.equal(entitlement.completed_at, undefined);
    const state = await resolveCertificateSurveyGrantState(f.db, tenantId, assignment, token);
    assert.equal(state?.status || null, providerStatus === 'accepted' ? 'active' : null);
    assert.equal(Boolean(f.db.rows.certificate_survey_credential[0].revoked_at), providerStatus === 'failed');
    assert.doesNotMatch(JSON.stringify(f.db.rows), new RegExp(token));
    const meta = await invoke(f, { ...input, method: 'GET' });
    assert.equal(meta.body.latest_delivery, null);
    assert.equal(meta.body.can_send, true);
    await invoke(f, input, { send: async () => assert.fail('test replay reached provider') });
    const live = await invoke(f, { ...input, action: 'send', request_id: randomUUID() }, {
      send: async message => {
        assert.equal(message.to, f.booking.attendee_email);
        return { success: true };
      },
    });
    assert.equal(live.body.success, true);
    assert.equal(f.db.rows.certificate_survey_entitlement.length, 1);
    assert.equal(f.db.rows.certificate_survey_credential.length, 2);
    assert.equal(entitlement.completed_at, undefined);
    f.booking.status = 'cancelled';
    assert.equal(await resolveCertificateSurveyGrantState(f.db, tenantId, assignment, token), null);
  }
});

test('partial test credential issuance is revoked by delivery scope before any provider call', async () => {
  const f = await fixture(); claims(f);
  const template = selectEmail(f);
  template.body = '{{event_survey_list}}';
  f.db.rows.tenant = [{ id: tenantId, slug: 'tenant', domain: 'tenant.example.test' }];
  const input = { ...await sendInput(f), action: 'test-send', test_recipient: 'reviewer@example.test' };
  f.db.rows.certificate_survey_credential = [{ id: 'other-credential', delivery_id: 'other-delivery' }];
  const result = await invoke(f, input, {
    prepareSurveyLinks: async ({ deliveryId, recipient }) => {
      assert.equal(recipient, f.booking.attendee_email, 'grant recipient is never the admin tester');
      f.db.rows.certificate_survey_credential.push({ id: 'partial-credential', delivery_id: deliveryId });
      throw new Error('Second invitation could not be issued');
    },
    send: async () => assert.fail('partial preparation must not reach provider'),
  });
  assert.equal(result.statusCode, 502);
  assert.equal(result.body.test_delivery.status, 'failed');
  assert.equal(result.body.latest_delivery, undefined);
  assert.ok(f.db.rows.certificate_survey_credential[1].revoked_at);
  assert.equal(f.db.rows.certificate_survey_credential[0].revoked_at, undefined);
});

test('pending delivery fences sending, but does not fence reading the current email preview', async () => {
  const f = await fixture();
  const resolved = await resolveAttendeeCertificate(f.db, identity);
  f.db.rows.attendee_cpd_certificate_delivery.push({
    id: randomUUID(), tenant_id: tenantId, booking_source: 'standard', booking_id: bookingId,
    status: 'pending', purpose: 'attendee', recipient: resolved.recipient, created_at: new Date().toISOString(),
  });
  const input = { booking_id: bookingId, booking_source: 'standard', expected_fingerprint: resolved.fingerprint };
  const meta = await invoke(f, { ...input, method: 'GET' });
  assert.equal(meta.body.can_send, false);
  assert.equal(meta.body.can_preview_email, true);
  const preview = await invoke(f, { ...input, action: 'email-preview' });
  assert.equal(preview.statusCode, 200);
  assert.equal(preview.body.recipient, resolved.recipient);
  assert.equal(f.db.rows.attendee_cpd_certificate_delivery.length, 1);
});

test('empty attached-survey list is neutral and ordinary placeholder values remain escaped', async () => {
  const f = await fixture(); const template = selectEmail(f);
  template.body = '<p>{{attendee_name}}</p>{{event_survey_list}}';
  f.db.rows.tenant = [{ id: tenantId, slug: 'tenant', domain: 'tenant.example.test' }];
  f.booking.attendee_first_name = '<script>';
  const resolved = await resolveAttendeeCertificate(f.db, identity);
  assert.match(resolved.email_message.html, /&lt;script&gt;/);
  assert.doesNotMatch(resolved.email_message.html, /<script>/);
  assert.match(resolved.email_message.html, /No surveys are currently available/);
  assert.match(resolved.email_message.text, /No surveys are currently available/);
  assert.deepEqual(resolved.survey_list.grantIds, []);
});

test('survey assignment identity, publication version, completion and eligibility invalidate certificate consent', async () => {
  const f = await fixture(); const template = selectEmail(f);
  template.body = '{{event_survey_list}}';
  f.db.rows.tenant = [{ id: tenantId, slug: 'tenant', domain: 'tenant.example.test' }];
  const assignment = { id: randomUUID(), tenant_id: tenantId, event_id: eventId,
    event_type: 'event', status: 'active', token: 'shared-token',
    form_id: randomUUID(), closes_at: '2099-01-01T00:00:00Z' };
  f.db.rows.event_survey_assignment = [assignment];
  f.db.rows.form = [{ id: assignment.form_id, tenant_id: tenantId, name: 'Feedback',
    form_type: 'survey', is_active: true, survey_settings: { status: 'published', current_version: 1 } }];
  const original = await resolveAttendeeCertificate(f.db, identity);
  const initialFingerprint = original.fingerprint;
  f.db.rows.form[0].survey_settings.current_version = 2;
  const version = await resolveAttendeeCertificate(f.db, identity);
  assert.notEqual(version.fingerprint, initialFingerprint);
  f.db.rows.form[0].survey_settings.current_version = 1;
  assignment.id = randomUUID();
  assert.notEqual((await resolveAttendeeCertificate(f.db, identity)).fingerprint, initialFingerprint);
  assignment.id = original.survey_list.snapshot[0].assignment_id;
  f.db.rows.certificate_survey_entitlement = [{
    tenant_id: tenantId, booking_source: 'standard', booking_id: bookingId,
    assignment_id: assignment.id, completed_at: new Date().toISOString(),
  }];
  const completed = await resolveAttendeeCertificate(f.db, identity);
  assert.notEqual(completed.fingerprint, initialFingerprint);
  assert.match(completed.email_message.text, /Response received/);
  f.db.rows.event_survey_assignment = [];
  assert.notEqual((await resolveAttendeeCertificate(f.db, identity)).fingerprint, initialFingerprint);
});

test('failed send revokes invitation; ambiguous provider outcome leaves it inactive and fences retry', async () => {
  for (const provider of [
    { success: false, status: 400, error: 'Rejected' },
    { success: false, status: 503, error: 'Uncertain' },
  ]) {
    const f = await fixture(); claims(f);
    const template = selectEmail(f);
    template.body = '{{event_survey_list}}';
    f.db.rows.tenant = [{ id: tenantId, slug: 'tenant', domain: 'tenant.example.test' }];
    let finalized = null; let minted = 0;
    const options = {
      prepareSurveyLinks: async () => {
        minted++;
        return { html: '<p>Survey</p>', text: 'Survey', grantIds: ['credential-1'],
          snapshot: (await resolveAttendeeCertificate(f.db, identity)).survey_list.snapshot };
      },
      setSurveyGrantDelivery: async ({ status }) => { finalized = status; },
      send: async () => provider,
    };
    const result = await invoke(f, await sendInput(f), options);
    assert.equal(minted, 1);
    assert.equal(result.body.latest_delivery.status, provider.status === 400 ? 'failed' : 'unknown');
    assert.equal(finalized, provider.status === 400 ? 'failed' : null);
    if (provider.status === 503) {
      await invoke(f, { ...(await sendInput(f)), deliberate_resend: true }, options);
      assert.equal(minted, 1);
    }
  }
});

test('assignment change at issuance aborts before provider and revokes newly issued credential', async () => {
  const f = await fixture(); claims(f);
  const template = selectEmail(f); template.body = '{{event_survey_list}}';
  f.db.rows.tenant = [{ id: tenantId, slug: 'tenant', domain: 'tenant.example.test' }];
  f.db.rows.event_survey_assignment = [{ id: randomUUID(), form_id: randomUUID(),
    tenant_id: tenantId, event_id: eventId, event_type: 'event', token: 'shared',
    status: 'active', closes_at: '2099-01-01T00:00:00Z' }];
  f.db.rows.form = [{ id: f.db.rows.event_survey_assignment[0].form_id, tenant_id: tenantId,
    name: 'Feedback', form_type: 'survey', is_active: true,
    survey_settings: { status: 'published', current_version: 1 } }];
  let sendCalls = 0; let revoked = 0;
  const result = await invoke(f, await sendInput(f), {
    prepareSurveyLinks: async () => ({
      snapshot: [], html: '<p>Changed</p>', text: 'Changed', grantIds: ['credential-1'],
    }),
    setSurveyGrantDelivery: async ({ status }) => {
      assert.equal(status, 'failed'); revoked++;
    },
    send: async () => { sendCalls++; return { success: true }; },
  });
  assert.equal(sendCalls, 0);
  assert.equal(revoked, 1);
  assert.equal(result.body.latest_delivery.status, 'failed');
});