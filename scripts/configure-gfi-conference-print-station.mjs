#!/usr/bin/env node
// Approved configuration only, through existing audited RPCs. No print/attendance actions.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { BADGE_RENDER_VERSION, normalizeBadgeDefinition, referencedBadgeAssets } from '../shared/badgeRenderer/contract.js';

const PROJECT = 'lvmzliemqnieeoruhkik';
const TENANT = 'fd82da65-aab7-4a5c-85b8-b2febeb2003d';
const EVENT = '6ffbefa9-7d56-4d1b-9c58-fafb30b11bfa';
const TEMPLATE = '40fa31ec-e21f-4e23-b5f6-0238e3d76772';
const HUB = '63dcdd32-b147-4eff-a10f-4b1ca7929e75';
const ACTOR = 'owner-approved:gfi-conference-print-configuration';

export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export async function main(args = process.argv.slice(2)) {
  const mode = args[0] || '--inspect';
  assert(['--inspect', '--apply', '--verify'].includes(mode), 'Unknown mode');
  assert(args.length <= (mode === '--apply' ? 2 : 1), 'Unexpected arguments');
  const expectedHash = args[1]?.replace(/^--definition-sha256=/, '');
  if (mode === '--apply') assert(/^[a-f0-9]{64}$/.test(expectedHash || ''), 'Inspected definition SHA-256 required');
  assert(process.env.DEST_SUPABASE_URL === `https://${PROJECT}.supabase.co`, 'DEST project pin mismatch');
  assert(process.env.DEST_SUPABASE_KEY, 'DEST access unavailable');
  const db = createClient(process.env.DEST_SUPABASE_URL, process.env.DEST_SUPABASE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const read = async request => {
    const { data, error } = await request;
    if (error) throw new Error(`Database operation failed (${error.code || 'unknown'}); inspect configuration before retrying.`);
    return data;
  };
  const rpc = async (name, params) => {
    const result = await read(db.rpc(name, params));
    return Array.isArray(result) ? result[0] : result;
  };
  const tenant = await read(db.from('tenant').select('name,slug').eq('id', TENANT).single());
  assert.equal(tenant.slug, 'gfi');
  const event = await read(db.from('event').select('title,is_online').eq('id', EVENT).eq('tenant_id', TENANT).single());
  assert.equal(event.title, 'Leadership Conference 2027');
  assert.notEqual(event.is_online, true);
  const template = await read(db.from('badge_template')
    .select('name,draft_revision,current_version,draft_definition,archived_at').eq('id', TEMPLATE).eq('tenant_id', TENANT).single());
  assert.equal(template.name, 'Leadership Conference');
  assert.equal(template.archived_at, null);
  const definition = normalizeBadgeDefinition(template.draft_definition);
  assert.equal(canonical(definition), canonical(template.draft_definition), 'Draft requires editing; approval needed');
  assert.equal(referencedBadgeAssets(definition).length, 0, 'Draft asset requirements changed');
  const hash = createHash('sha256').update(canonical(definition)).digest('hex');
  const hub = await read(db.from('print_hub').select('name,printer_type,printer_name,last_heartbeat_at')
    .eq('id', HUB).eq('tenant_id', TENANT).single());
  assert.equal(hub.name, 'GFI Hub');
  const credentials = await read(db.from('print_hub_credential').select('hub_id')
    .eq('tenant_id', TENANT).eq('hub_id', HUB).is('revoked_at', null).limit(1));
  assert(credentials.length > 0, 'Hub access revoked');
  const jobs = async () => {
    const result = await db.from('print_job').select('id', { count: 'exact', head: true }).eq('tenant_id', TENANT).eq('event_id', EVENT);
    if (result.error) throw new Error('Could not verify print job count');
    return result.count;
  };
  const jobsBefore = await jobs();
  let station;
  if (mode === '--apply') {
    assert.equal(hash, expectedHash, 'Draft changed since inspection');
    assert.equal(template.draft_revision, 1);
    assert.equal(template.current_version, null, 'Already published; inspect rather than republish');
    const existing = await read(db.from('print_station').select('id').eq('tenant_id', TENANT)
      .or(`event_id.eq.${EVENT},print_hub_id.eq.${HUB}`));
    assert.equal(existing.length, 0, 'Station/hub assignment changed; approval needed');
    const settings = await read(db.from('event_badge_print_settings').select('event_id').eq('tenant_id', TENANT).eq('event_id', EVENT));
    assert.equal(settings.length, 0, 'Settings changed; approval needed');
    // Each RPC is atomic and audited. On any failure stop; do not automatically
    // undo a published version, delete a station or repeat publication.
    await rpc('publish_badge_template', { p_tenant: TENANT, p_template: TEMPLATE, p_expected_revision: 1,
      p_definition: definition, p_definition_sha256: hash, p_render_version: BADGE_RENDER_VERSION, p_actor: ACTOR });
    station = await rpc('print_station_save', { p_tenant: TENANT, p_station: null, p_event_type: 'simple', p_event: EVENT,
      p_name: event.title, p_description: null, p_enabled: true, p_printer_config: {}, p_template: TEMPLATE,
      p_qr_code: `ps_${randomBytes(12).toString('base64url')}`, p_actor: ACTOR });
    await rpc('print_station_assign_hub', { p_tenant: TENANT, p_station: station.id, p_hub: HUB, p_actor: ACTOR });
    // Enable last, after the template and assigned station exist.
    await rpc('print_event_settings_save', { p_tenant: TENANT, p_event_type: 'simple', p_event: EVENT,
      p_enabled: true, p_trigger: 'manual', p_template: TEMPLATE, p_require_station: false,
      p_allow_reprints: true, p_copies: 1, p_actor: ACTOR });
  }
  if (mode !== '--inspect') {
    const published = await read(db.from('badge_template_version').select('version,definition,definition_sha256')
      .eq('tenant_id', TENANT).eq('template_id', TEMPLATE).eq('version', 1).single());
    assert.equal(canonical(published.definition), canonical(definition));
    assert.equal(published.definition_sha256, hash);
    station = await read(db.from('print_station').select('id,name,enabled,print_hub_id,badge_template_id,printer_config,event_type,qr_code')
      .eq('tenant_id', TENANT).eq('event_id', EVENT).single());
    assert.equal(station.name, event.title);
    assert.equal(station.enabled, true);
    assert.equal(station.event_type, 'simple');
    assert.equal(station.print_hub_id, HUB);
    assert.equal(station.badge_template_id, TEMPLATE);
    assert.deepEqual(station.printer_config, {});
    assert.match(station.qr_code, /^ps_[A-Za-z0-9_-]+$/);
    const settings = await read(db.from('event_badge_print_settings')
      .select('enabled,print_trigger,default_template_id,require_station,allow_reprints,default_copies')
      .eq('tenant_id', TENANT).eq('event_id', EVENT).eq('event_type', 'simple').single());
    assert.deepEqual(settings, { enabled: true, print_trigger: 'manual', default_template_id: TEMPLATE,
      require_station: false, allow_reprints: true, default_copies: 1 });
    assert.equal(await jobs(), jobsBefore, 'Print job count changed during configuration');
  }
  console.log(JSON.stringify({ mode, target: `verified DEST ${PROJECT}`, tenant: tenant.name, event: event.title,
    definitionSha256: hash, templateVersion: mode !== '--inspect' ? 1 : template.current_version,
    stationId: station?.id, stationQr: station ? `iconn-station:${station.qr_code}` : undefined,
    hub: hub.name, printerType: hub.printer_type, printerName: hub.printer_name, conferencePrintJobs: jobsBefore,
    configurationApplied: mode === '--apply' }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error.name === 'AssertionError' || error.message.startsWith('Database operation failed')
      ? error.message : `Configuration failed (${error.code || error.name}); no success confirmed.`);
    process.exitCode = 1;
  });
}
