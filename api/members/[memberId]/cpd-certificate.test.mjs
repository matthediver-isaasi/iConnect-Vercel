import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

process.env.ROLE_ACCESS_OVERLAY_SKIP_PRIME = '1';
const { __setRoleAccessOverlayForTests } = await import('../../_lib/roleVisibility.js');
__setRoleAccessOverlayForTests([]);
const { createMemberCpdCertificateHandler } = await import('../../_routes/members/[memberId]/cpd-certificate.js');

const tenant = '11111111-1111-4111-8111-111111111111';
const memberId = '22222222-2222-4222-8222-222222222222';
const awardId = '33333333-3333-4333-8333-333333333333';
const bookingId = '44444444-4444-4444-8444-444444444444';
const eventId = '55555555-5555-4555-8555-555555555555';
const templateId = '66666666-6666-4666-8666-666666666666';
const member = { id: memberId, tenant_id: tenant, role_id: 'role', member_excluded_features: [] };

async function historicFixture() {
  const f = await fixture();
  Object.assign(f.db.rows.member_cpd_points_ledger[0], {
    entry_kind: 'imported_award', activity_title: 'Historic symposium',
    activity_description: 'Not the title', activity_date: '2019-05-06', booking_id: null, event_id: null,
  });
  Object.assign(f.db.rows.member[0], { first_name: 'Historical', last_name: 'Member' });
  f.db.rows.historic_cpd_certificate = [{ tenant_id: tenant, template_id: templateId, revision: 'first' }];
  f.db.rows.cpd_certificate_placeholder.push({
    ...f.db.rows.cpd_certificate_placeholder[0], id: 'title', placeholder_key: 'historic_event_title', y: 60, width: 450,
    sample_value: 'Never use sample', default_value: 'Never use default',
  });
  return f;
}

test('historic awards resolve actual title, identity, original points and dates without event evidence', async () => {
  const f = await historicFixture();
  const { resolveHistoricCertificate } = await import('../../_lib/historicCpdCertificate.js');
  const resolved = await resolveHistoricCertificate(f.db, { tenantId: tenant, memberCertificateId: memberId,
    row: f.db.rows.member_cpd_points_ledger[0] });
  assert.equal(resolved.values.historic_event_title, 'Historic symposium');
  assert.equal(resolved.values['member.full_name'], 'Historical Member');
  assert.equal(resolved.values['cpd.cpd_points'], 5);
  assert.equal(resolved.values['cpd.activity_date'], '2019-05-06');
  assert.equal(resolved.values['cpd.cpd_hours'], undefined);
  assert.equal(resolved.values['event.name'], undefined);
  const result = await request(f);
  assert.equal(result.statusCode, 200);
  assert.equal((await PDFDocument.load(result.body)).getPageCount(), 1);
  assert.ok(!f.queried.includes('booking'));
});

test('historic unavailable states never issue certificates', async () => {
  for (const mutate of [
    f => { f.db.rows.historic_cpd_certificate = []; },
    f => { f.db.rows.cpd_certificate_template = []; },
    f => { f.db.rows.cpd_certificate_template[0].status = 'archived'; },
    f => { f.db.rows.cpd_certificate_template[0].tenant_id = 'foreign'; },
    f => { f.db.rows.cpd_certificate_template[0].source_path = 'foreign/private.pdf'; },
    f => { f.db.rows.cpd_certificate_template[0].source_sha256 = '0'.repeat(64); },
    f => { f.db.rows.cpd_certificate_placeholder[0].placeholder_key = 'cpd.cpd_hours'; },
    f => { f.db.rows.member_cpd_points_ledger[0].points_value = 0; },
    f => { f.db.rows.member_cpd_points_ledger[0].entry_kind = 'manual_adjustment'; },
    f => { f.db.rows.member_cpd_points_ledger.push({ tenant_id: tenant, member_id: memberId, reversal_of: awardId }); },
    f => { f.db.rows.member_cpd_points_ledger[0].member_id = 'other'; },
  ]) {
    const f = await historicFixture(); mutate(f);
    const result = await request(f, { ledger_entry_ids: awardId });
    assert.equal(result.body.certificates[awardId].available, false);
    assert.notEqual((await request(f)).statusCode, 200);
  }
});

test('historic data, selection and reversal races reject rendered output', async () => {
  for (const mutate of [
    f => { f.db.rows.historic_cpd_certificate[0].revision = 'replacement'; },
    f => { f.db.rows.member_cpd_points_ledger[0].activity_title = 'Changed'; },
    f => { f.db.rows.member[0].first_name = 'Changed'; },
    f => { f.db.rows.member_cpd_points_ledger.push({ tenant_id: tenant, member_id: memberId, reversal_of: awardId }); },
  ]) {
    const f = await historicFixture();
    const result = await request(f, {}, { renderAttendeeCertificate: async () => { mutate(f); return Buffer.from('discard'); } });
    assert.equal(result.statusCode, 409);
  }
});

test('historic transient source failures allow retry and authorization stays mandatory', async () => {
  const f = await historicFixture();
  const storage = f.db.storage;
  f.db.storage = { from: () => ({ download: async () => ({ error: new Error('temporary') }) }) };
  const result = await request(f, { ledger_entry_ids: awardId });
  assert.equal(result.body.certificates[awardId].retryable, true);
  f.db.storage = storage;
  assert.equal((await request(f, { ledger_entry_ids: awardId })).body.certificates[awardId].available, true);
  assert.equal((await request(f, {}, { getSessionMember: async () => null })).statusCode, 403);
  assert.equal((await request(f, {}, {
    getSessionMember: async () => null, getTenantContext: async () => ({ tenantId: tenant, tenantMismatch: true }),
    hasAdminAccess: async () => true,
  })).statusCode, 403);
});

test('historic availability and PDF fail closed when a designated template omits title or original points', async () => {
  for (const keys of [[], ['historic_event_title'], ['cpd.cpd_points'], ['event.name', 'cpd.cpd_points']]) {
    const f = await historicFixture();
    f.db.rows.cpd_certificate_placeholder = keys.map(placeholder_key => ({
      ...f.db.rows.cpd_certificate_placeholder[0], placeholder_key,
    }));
    const metadata = await request(f, { ledger_entry_ids: awardId });
    assert.equal(metadata.body.certificates[awardId].available, false);
    assert.equal(metadata.body.certificates[awardId].retryable, false);
    assert.equal((await request(f)).statusCode, 409);
  }
  const f = await historicFixture();
  f.db.rows.cpd_certificate_placeholder[1].placeholder_key = 'cpd.activity_title';
  assert.equal((await request(f)).statusCode, 200);
});

async function fixture(source = 'booking') {
  const doc = await PDFDocument.create(); doc.addPage([500, 300]);
  const bytes = Buffer.from(await doc.save());
  const db = { rows: {
    member_cpd_points_ledger: [{ id: awardId, tenant_id: tenant, member_id: memberId, entry_kind: 'event_award',
      points_value: 5, booking_id: bookingId, booking_type: source,
      event_type: source === 'booking' ? 'event' : 'complex_event', event_id: eventId }],
    [source]: [{ id: bookingId, tenant_id: tenant, event_id: eventId, status: 'confirmed',
      attendee_email: 'attendee@example.test', attendee_first_name: 'Real',
      attendee_last_name: 'Attendee', ticket_class_id: 'ticket', member_id: 'purchaser' }],
    [source === 'booking' ? 'event' : 'complex_event']: [{ id: eventId, tenant_id: tenant,
      title: 'Conference', start_date: '2026-03-29', end_date: '2026-03-30',
      pricing_config: { ticket_classes: [{ id: 'ticket', name: 'Ticket' }] } }],
    member: [{ id: memberId, tenant_id: tenant, email: 'attendee@example.test' },
      { id: 'purchaser', tenant_id: tenant, email: 'purchaser@example.test' }],
    complex_event_ticket_class: [{ id: 'ticket', tenant_id: tenant, complex_event_id: eventId }],
    event_cpd_certificate_config: [{ tenant_id: tenant, event_id: eventId,
      event_type: source === 'booking' ? 'event' : 'complex_event',
      config: { eventRule: { template_id: templateId, date_mode: 'event', start_date: null, end_date: null },
        ticketRules: {} } }],
    cpd_certificate_template: [{ id: templateId, tenant_id: tenant, name: 'Conference certificate',
      status: 'active', source_bucket: 'private-uploads', source_path: `${tenant}/source.pdf`,
      source_sha256: createHash('sha256').update(bytes).digest('hex') }],
    cpd_certificate_placeholder: [{ id: 'placeholder', tenant_id: tenant, template_id: templateId,
      placeholder_key: 'cpd.cpd_points', page_number: 1, display_order: 0, x: 20,
      y: 20, width: 100, height: 30, font_size: 12, missing_policy: 'error' }],
  } };
  const queried = [];
  db.from = table => {
    queried.push(table);
    assert.notEqual(table, 'email_template', 'member download must not prepare email');
    assert.notEqual(table, 'certificate_survey_entitlement', 'member download must not create survey grants');
    const conditions = [];
    let offset = 0; let count = Infinity; let ordering = null;
    const q = {
      select() { return q; },
      insert(value) { (db.rows[table] ||= []).push(value); return Promise.resolve({ error: null }); },
      eq(key, value) { conditions.push(row => String(row[key]) === String(value)); return q; },
      ilike(key, value) { conditions.push(row => row[key]?.toLowerCase() === value.toLowerCase()); return q; },
      order(key) { ordering = key; return q; },
      limit(n) { count = n; return q; },
      range(a, b) { offset = a; count = b - a + 1; return q; },
      maybeSingle() { return Promise.resolve({ data: result()[0] || null, error: null }); },
      then(resolve, reject) { return Promise.resolve({ data: result(), error: null }).then(resolve, reject); },
    };
    function result() {
      const input = table === 'member_cpd_effective_ledger'
        ? (db.rows.member_cpd_points_ledger || []).map(row => ({ ...row, effective_member_id: row.effective_member_id || row.member_id }))
        : (db.rows[table] || []);
      let rows = input.filter(row => conditions.every(condition => condition(row)));
      if (ordering) rows = rows.slice().sort((a, b) => String(a[ordering]).localeCompare(String(b[ordering])));
      return rows.slice(offset, offset + count).map(row => ({ ...row }));
    }
    return q;
  };
  const stored = new Map();
  db.storage = { from(bucket) {
    if (bucket === 'issued-cpd-certificates') return {
      async upload(path, pdf) { stored.set(path, Buffer.from(pdf)); return { error: null }; },
      async download(path) { return stored.has(path) ? { data: new Blob([stored.get(path)]) } : { error: new Error('missing') }; },
      async remove(paths) { paths.forEach(path => stored.delete(path)); return { error: null }; },
    };
    assert.equal(bucket, 'private-uploads');
    return { async download(path) { assert.equal(path, `${tenant}/source.pdf`); return { data: new Blob([bytes]) }; } };
  } };
  return { db, queried };
}

async function request(f, query = { ledger_entry_id: awardId, format: 'pdf' }, overrides = {}) {
  const output = { statusCode: 200, headers: {} };
  const res = {
    setHeader(k, v) { output.headers[k] = v; },
    status(code) { output.statusCode = code; return res; },
    json(body) { output.body = body; return res; },
    send(body) { output.body = body; return res; },
  };
  const handler = createMemberCpdCertificateHandler({
    db: f.db, getSessionMember: async () => member,
    getTenantContext: async () => null,
    resolveMemberExclusions: async () => [], ...overrides,
  });
  await handler({ method: 'GET', query: { memberId,
    ...(Object.hasOwn(query, 'ledger_entry_ids') ? {} : { ledger_entry_id: awardId, format: 'pdf' }),
    ...query } }, res);
  return output;
}

test('issued event and historic PDFs survive template deletion and name edits; reversals still block access', async () => {
  for (const make of [() => fixture('booking'), () => fixture('complex_event_booking'), historicFixture]) {
    const f = await make();
    const first = await request(f);
    assert.equal(first.statusCode, 200, JSON.stringify(first.body));
    assert.equal(f.db.rows.issued_cpd_certificate.length, 1);
    f.db.rows.cpd_certificate_template = [];
    f.db.rows.cpd_certificate_placeholder = [];
    f.db.rows.historic_cpd_certificate = [];
    f.db.rows.event_cpd_certificate_config = [];
    f.db.rows.member[0].first_name = 'Updated name';
    const again = await request(f);
    assert.equal(again.statusCode, 200, JSON.stringify(again.body));
    assert.deepEqual(again.body, first.body, 'downloads must return identical stored bytes');
    const metadata = await request(f, { ledger_entry_ids: awardId });
    assert.equal(metadata.body.certificates[awardId].available, true);
    f.db.rows.member_cpd_points_ledger.push({ tenant_id: tenant, member_id: memberId, reversal_of: awardId });
    assert.equal((await request(f)).statusCode, 404);
  }
});

test('a missing saved PDF fails closed rather than generating a replacement', async () => {
  const f = await fixture();
  assert.equal((await request(f)).statusCode, 200);
  f.db.rows.issued_cpd_certificate[0].source_path = `${tenant}/issued-cpd/missing.pdf`;
  assert.equal((await request(f)).statusCode, 503);
});

test('transferred event and imported certificates retain original PDFs and deny the retained source', async () => {
  const kept = '88888888-8888-4888-8888-888888888888';
  for (const make of [() => fixture('booking'), () => fixture('complex_event_booking'), historicFixture]) {
    for (const disposition of ['keep','anonymise','reassign','third-party-purchaser']) {
      const f = await make();
      const original = await request(f);
      assert.equal(original.statusCode,200);
      const snapshots = structuredClone(f.db.rows.issued_cpd_certificate);
      const entry = f.db.rows.member_cpd_points_ledger[0];
      entry.effective_member_id = kept;
      f.db.rows.member.push({id:kept,tenant_id:tenant,email:'kept@example.test',first_name:'Kept',last_name:'Member'});
      if (entry.entry_kind === 'event_award') {
        // Mirrors the source-owned booking and the merge's existing disposal choices.
        f.db.rows[entry.booking_type][0].member_id = disposition === 'third-party-purchaser'
          ? 'purchaser' : disposition === 'reassign' ? kept : memberId;
      }
      if (disposition !== 'keep') {
        Object.assign(f.db.rows.member[0],{email:'deleted@deleted.local',first_name:'Deleted',last_name:'Member'});
      }
      const auth={getSessionMember:async()=>({...member,id:kept})};
      const access = await request(f,{memberId:kept,ledger_entry_ids:awardId},auth);
      assert.equal(access.body.certificates[awardId].available,true,`${entry.entry_kind}/${disposition}`);
      const download=await request(f,{memberId:kept},auth);
      assert.equal(download.statusCode,200);
      assert.deepEqual(download.body,original.body);
      assert.deepEqual(f.db.rows.issued_cpd_certificate,snapshots);
      assert.equal((await request(f)).statusCode,404);
      f.db.rows.member_cpd_points_ledger.push({tenant_id:tenant,member_id:memberId,reversal_of:awardId});
      assert.equal((await request(f,{memberId:kept},auth)).statusCode,404);
    }
  }
});

test('ownership changing during PDF generation prevents the old owner download', async () => {
  const f = await historicFixture();
  const result=await request(f,{},{
    renderAttendeeCertificate:async()=> {
      f.db.rows.member_cpd_points_ledger[0].effective_member_id='another-member';
      return Buffer.from('discard');
    },
  });
  assert.equal(result.statusCode,409);
});

test('member downloads embed signatures for both event types and historic awards; retained bytes never change', async () => {
  for (const make of [() => fixture('booking'), () => fixture('complex_event_booking'), historicFixture]) {
    const f=await make();
    const image=await sharp({create:{width:80,height:40,channels:4,background:{r:0,g:0,b:0,alpha:0.5}}}).png().toBuffer();
    const assetId='77777777-7777-4777-8777-777777777777';
    const hash=createHash('sha256').update(image).digest('hex');
    f.db.rows.cpd_certificate_image=[{id:assetId,tenant_id:tenant,mime_type:'image/png',sha256:hash,content_base64:image.toString('base64')}];
    f.db.rows.cpd_certificate_image_binding=[{tenant_id:tenant,template_id:templateId,asset_id:assetId}];
    f.db.rows.cpd_certificate_placeholder.push({id:'signature',tenant_id:tenant,template_id:templateId,
      placeholder_key:'signature.signer',field_type:'image',image_asset_id:assetId,image_sha256:hash,
      page_number:1,x:20,y:150,width:80,height:40,missing_policy:'error'});
    // Missing image refuses initial generation without creating an archive.
    f.db.rows.cpd_certificate_image_binding=[];
    assert.notEqual((await request(f)).statusCode,200);
    assert.equal(f.db.rows.issued_cpd_certificate?.length||0,0);
    f.db.rows.cpd_certificate_image_binding=[{tenant_id:tenant,template_id:templateId,asset_id:assetId}];
    const first=await request(f);
    assert.equal(first.statusCode,200,JSON.stringify(first.body));
    const pdf=await pdfjs.getDocument({data:new Uint8Array(first.body),disableWorker:true}).promise;
    const ops=await (await pdf.getPage(1)).getOperatorList();
    assert.ok(ops.fnArray.includes(pdfjs.OPS.paintImageXObject),'downloaded PDF contains the image, not just an editor overlay');
    await pdf.destroy();
    f.db.rows.cpd_certificate_image=[];
    f.db.rows.cpd_certificate_image_binding=[];
    f.db.rows.cpd_certificate_placeholder=[];
    assert.deepEqual((await request(f)).body,first.body,'retained signature PDF remains byte-identical after template edits');
  }
});

test('both event types render actual ledger-backed PDFs, without email or survey access', async () => {
  for (const source of ['booking', 'complex_event_booking']) {
    const f = await fixture(source);
    const result = await request(f);
    assert.equal(result.statusCode, 200, JSON.stringify(result.body));
    assert.equal(result.headers['Cache-Control'], 'private, no-store');
    assert.equal(result.headers['Content-Type'], 'application/pdf');
    assert.match(result.headers['Content-Disposition'], new RegExp(awardId));
    assert.equal((await PDFDocument.load(result.body)).getPageCount(), 1);
    assert.equal(f.queried.includes('event_cpd_points_rule'), false);
  }
});

test('independent tenant administration serves metadata and actual PDF for either event type', async () => {
  for (const source of ['booking', 'complex_event_booking']) {
    const f = await fixture(source);
    const inputs = [];
    const options = {
      getSessionMember: async () => null,
      resolveMemberExclusions: async () => assert.fail('admin must not require self-service access'),
      getTenantContext: async () => ({ tenantId: tenant, isAuthenticated: true, tenantUserId: 'admin' }),
      hasAdminAccess: async context => {
        assert.equal(context.tenantId, tenant);
        return true;
      },
      resolveAttendeeCertificate: async (db, input) => {
        inputs.push(input);
        const { resolveAttendeeCertificate } = await import('../../_lib/attendeeCpdCertificate.js');
        return resolveAttendeeCertificate(db, input);
      },
    };
    const metadata = await request(f, { ledger_entry_ids: awardId }, {
      ...options, renderAttendeeCertificate: async () => assert.fail('metadata must not render'),
    });
    assert.equal(metadata.statusCode, 200, JSON.stringify(metadata.body));
    assert.equal(metadata.body.certificates[awardId].available, true);
    const download = await request(f, {}, options);
    assert.equal(download.statusCode, 200, JSON.stringify(download.body));
    assert.equal(download.headers['Content-Type'], 'application/pdf');
    assert.equal((await PDFDocument.load(download.body)).getPageCount(), 1);
    assert.deepEqual(inputs, Array(3).fill(null).map(() => ({
      tenantId: tenant, bookingId, bookingSource: source === 'booking' ? 'standard' : 'complex',
      memberCertificateId: memberId,
      cpdEntry: { ...f.db.rows.member_cpd_points_ledger[0], effective_member_id: memberId },
    })));
    assert.equal(f.queried.includes('email_template'), false);
    assert.equal(f.queried.includes('certificate_survey_entitlement'), false);
  }
});

test('admin selects the path member, never the admin identity, for attendee and ticket overrides', async () => {
  for (const source of ['booking', 'complex_event_booking']) {
    const f = await fixture(source);
    const options = {
      getSessionMember: async () => ({ ...member, id: 'admin', role_id: null }),
      getTenantContext: async () => ({ tenantId: tenant, isAuthenticated: true, tenantUserId: 'admin' }),
      hasAdminAccess: async () => true,
      resolveMemberExclusions: async () => assert.fail('admin role must not be required'),
    };
    const booking = f.db.rows[source][0];
    booking.member_id = 'admin';
    // The purchaser does not replace the attendee even on the admin path.
    assert.equal((await request(f, { ledger_entry_ids: awardId }, options)).body.certificates[awardId].available, true);
    f.db.rows.event_cpd_certificate_config[0].config.ticketRules.ticket = {
      template_mode: 'none', date_mode: 'inherit',
    };
    assert.equal((await request(f, { ledger_entry_ids: awardId }, options)).body.certificates[awardId].available, false);
    assert.equal((await request(f, {}, options)).statusCode, 409);
    f.db.rows.event_cpd_certificate_config[0].config.ticketRules = {};
    booking.attendee_email = 'purchaser@example.test';
    assert.equal((await request(f, { ledger_entry_ids: awardId }, options)).body.certificates[awardId].available, false);
    assert.equal((await request(f, {}, options)).statusCode, 404);
  }
});

test('admin fails closed for cross-tenant and forged IDs, ordinary callers and mismatched contexts', async () => {
  const f = await fixture();
  const admin = {
    getSessionMember: async () => null,
    getTenantContext: async () => ({ tenantId: tenant, isAuthenticated: true, tenantUserId: 'admin' }),
    hasAdminAccess: async () => true,
  };
  const foreign = '88888888-8888-4888-8888-888888888888';
  for (const query of [
    { memberId: foreign },
    { ledger_entry_id: foreign },
    { memberId: foreign, ledger_entry_ids: awardId },
    { ledger_entry_ids: foreign },
  ]) {
    const result = await request(f, query, admin);
    if (query.ledger_entry_ids) assert.equal(result.body.certificates[query.ledger_entry_ids].available, false);
    else assert.equal(result.statusCode, 404);
  }
  for (const options of [
    { ...admin, getTenantContext: async () => ({ tenantId: foreign, isAuthenticated: true, tenantUserId: 'admin' }) },
    { ...admin, getTenantContext: async () => ({ tenantId: tenant, tenantMismatch: true }), hasAdminAccess: async () => true },
    { ...admin, getTenantContext: async () => null },
    { ...admin, hasAdminAccess: async () => false },
    { ...admin, hasAdminAccess: async () => { throw new Error('admin unavailable'); } },
    { getSessionMember: async () => ({ ...member, id: foreign }), getTenantContext: async () => ({
      tenantId: tenant, isAuthenticated: true, memberId: foreign,
    }), hasAdminAccess: async () => false },
  ]) {
    const result = await request(f, {}, options);
    assert.notEqual(result.statusCode, 200);
    assert.notEqual(result.headers['Content-Type'], 'application/pdf');
  }
  f.db.rows.member_cpd_points_ledger[0].tenant_id = foreign;
  const result = await request(f, { ledger_entry_ids: awardId }, admin);
  assert.equal(result.body.certificates[awardId].available, false);
  assert.equal((await request(f, {}, admin)).statusCode, 404);
});

test('admin fallback survives a dangling self role but uses the authorized context tenant', async () => {
  const f = await fixture();
  const result = await request(f, {}, {
    getSessionMember: async () => ({ ...member, tenant_id: 'untrusted-tenant' }),
    resolveMemberExclusions: async () => { throw new Error('dangling role'); },
    getTenantContext: async () => ({ tenantId: tenant, isAuthenticated: true, tenantUserId: 'admin' }),
    hasAdminAccess: async () => true,
  });
  assert.equal(result.statusCode, 200, JSON.stringify(result.body));
  assert.equal((await PDFDocument.load(result.body)).getPageCount(), 1);
});

test('batch metadata is bounded and does not render PDFs or expose private paths', async () => {
  const f = await fixture();
  const missing = '77777777-7777-4777-8777-777777777777';
  const meta = await request(f, { ledger_entry_ids: `${awardId},${missing}` }, {
    renderAttendeeCertificate: async () => assert.fail('batch must not render PDF'),
  });
  assert.equal(meta.statusCode, 200, JSON.stringify(meta.body));
  assert.equal(meta.body.certificates[awardId].available, true);
  assert.equal(meta.body.certificates[missing].available, false);
  assert.equal(JSON.stringify(meta.body).includes('source.pdf'), false);
  for (const ids of ['', 'bad', `${awardId},${awardId}`, Array(21).fill(awardId).join(',')]) {
    assert.equal((await request(f, { ledger_entry_ids: ids })).statusCode, 400);
  }
});

test('member-only feature check rejects anonymous, wrong member, excluded feature and dangling role', async () => {
  const f = await fixture();
  for (const options of [
    { getSessionMember: async () => null },
    { getSessionMember: async () => ({ ...member, id: 'other' }) },
    { getSessionMember: async () => ({ ...member, role_id: null }) },
    { resolveMemberExclusions: async () => ['cpd.member_cpd'] },
    { resolveMemberExclusions: async () => ['cpd'] },
    { resolveMemberExclusions: async () => { throw new Error('dangling role'); } },
  ]) {
    const result = await request(f, {}, options);
    assert.notEqual(result.statusCode, 200);
    assert.notEqual(result.headers['Content-Type'], 'application/pdf');
  }
  assert.equal(f.queried.includes('member_cpd_points_ledger'), false);
});

test('denies foreign tenant/member, reversed, zero and inconsistent booking or purchaser identity', async () => {
  const f = await fixture();
  const award = f.db.rows.member_cpd_points_ledger[0];
  for (const [key, value] of [
    ['tenant_id', 'other'], ['member_id', 'other'],
    ['entry_kind', 'reversal'], ['points_value', 0], ['event_id', 'other'],
    ['booking_type', 'wrong'],
  ]) {
    const saved = award[key]; award[key] = value;
    assert.equal((await request(f)).statusCode, 404, key);
    award[key] = saved;
  }
  f.db.rows.member_cpd_points_ledger.push({ id: 'reversal', tenant_id: tenant, member_id: memberId, reversal_of: awardId });
  assert.equal((await request(f)).statusCode, 404);
  f.db.rows.member_cpd_points_ledger.pop();
  f.db.rows.booking[0].attendee_email = 'purchaser@example.test';
  assert.equal((await request(f)).statusCode, 404);
});

test('missing/suppressed config, failed render and post-render reversal fail closed', async () => {
  const f = await fixture();
  f.db.rows.event_cpd_certificate_config[0].config.ticketRules.ticket = { template_mode: 'none', date_mode: 'inherit' };
  assert.equal((await request(f)).statusCode, 409);
  f.db.rows.event_cpd_certificate_config[0].config.ticketRules = {};
  const failed = await request(f, {}, { renderAttendeeCertificate: async () => { throw new Error('private source path'); } });
  assert.equal(failed.statusCode, 503);
  assert.doesNotMatch(JSON.stringify(failed.body), /private source path/);
  const changed = await request(f, {}, { renderAttendeeCertificate: async () => {
    f.db.rows.member_cpd_points_ledger.push({
      id: 'reversal', tenant_id: tenant, member_id: memberId, reversal_of: awardId,
    });
    return Buffer.from('fake pdf');
  } });
  assert.equal(changed.statusCode, 409);
  assert.notEqual(changed.headers['Content-Type'], 'application/pdf');
});

test('admin metadata and PDF reject reversal, deleted event, render failure and post-render changes', async () => {
  for (const source of ['booking', 'complex_event_booking']) {
    const f = await fixture(source);
    const options = {
      getSessionMember: async () => null,
      getTenantContext: async () => ({ tenantId: tenant, isAuthenticated: true, tenantUserId: 'admin' }),
      hasAdminAccess: async () => true,
    };
    const reversal = { id: 'reversal', tenant_id: tenant, member_id: memberId, reversal_of: awardId };
    f.db.rows.member_cpd_points_ledger.push(reversal);
    assert.equal((await request(f, { ledger_entry_ids: awardId }, options)).body.certificates[awardId].available, false);
    assert.equal((await request(f, {}, options)).statusCode, 404);
    f.db.rows.member_cpd_points_ledger.pop();
    const event = f.db.rows[source === 'booking' ? 'event' : 'complex_event'].pop();
    assert.equal((await request(f, { ledger_entry_ids: awardId }, options)).body.certificates[awardId].available, false);
    assert.equal((await request(f, {}, options)).statusCode, 404);
    f.db.rows[source === 'booking' ? 'event' : 'complex_event'].push(event);
    const failed = await request(f, {}, { ...options, renderAttendeeCertificate: async () => {
      throw new Error('private source path');
    } });
    assert.equal(failed.statusCode, 503);
    assert.doesNotMatch(JSON.stringify(failed.body), /private source path/);
    const changed = await request(f, {}, { ...options, renderAttendeeCertificate: async () => {
      f.db.rows.member_cpd_points_ledger.push(reversal);
      return Buffer.from('not a PDF');
    } });
    assert.equal(changed.statusCode, 409);
    assert.notEqual(changed.headers['Content-Type'], 'application/pdf');
    f.db.rows.member_cpd_points_ledger.pop();
    const replacedBooking = await request(f, {}, { ...options, renderAttendeeCertificate: async () => {
      f.db.rows.member_cpd_points_ledger[0].booking_id = '99999999-9999-4999-8999-999999999999';
      f.db.rows[source].push({ ...f.db.rows[source][0], id: '99999999-9999-4999-8999-999999999999' });
      return Buffer.from('not a PDF');
    } });
    assert.equal(replacedBooking.statusCode, 409);
    assert.notEqual(replacedBooking.headers['Content-Type'], 'application/pdf');
    f.db.rows.member_cpd_points_ledger[0].booking_id = bookingId;
    const changedEvent = await request(f, {}, { ...options, renderAttendeeCertificate: async () => {
      f.db.rows[source === 'booking' ? 'event' : 'complex_event'].pop();
      return Buffer.from('not a PDF');
    } });
    assert.equal(changedEvent.statusCode, 409);
    assert.notEqual(changedEvent.headers['Content-Type'], 'application/pdf');
  }
});