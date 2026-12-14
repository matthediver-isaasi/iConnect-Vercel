import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  buildSponsorEventPickerOptions,
  findSponsorEventPickerOption,
  resolveSponsorEventDirect,
  resolveLegacySponsorEvent,
} from './sponsorBlockEvents.mjs';
import {
  BLOCK_DEFAULTS,
  BLOCK_TYPES,
  createBlock,
  normalizeCanvasDesign,
  validateBlock,
} from '../../../lib/canvasDesign.js';

const dynamicBlocksSource = fs.readFileSync(
  new URL('./dynamicBlocks.jsx', import.meta.url),
  'utf8',
);

test('sponsor block defaults and normalization persist eventType while keeping legacy blocks blank', () => {
  for (const type of [BLOCK_TYPES.SPONSOR_GRID, BLOCK_TYPES.SPONSOR_CAROUSEL]) {
    assert.equal(BLOCK_DEFAULTS[type].content.eventType, '');

    const fresh = createBlock(type);
    assert.equal(fresh.content.eventId, '');
    assert.equal(fresh.content.eventType, '');

    const explicit = createBlock(type, {
      content: { eventId: 'evt-complex-1', eventType: 'complex' },
    });
    assert.equal(explicit.content.eventId, 'evt-complex-1');
    assert.equal(explicit.content.eventType, 'complex');

    // Legacy block stored only a slug/ID without eventType — normalization must
    // keep eventType empty so the renderer takes the legacy fallback path.
    const design = normalizeCanvasDesign({
      root: {
        sections: [
          {
            id: 'sec-1',
            children: [
              {
                id: 'blk-legacy',
                type,
                content: { eventId: 'legacy-annual-conference' },
              },
            ],
          },
        ],
      },
    });
    const normalizedBlock = design.root.sections[0].children[0];
    assert.equal(normalizedBlock.content.eventId, 'legacy-annual-conference');
    assert.equal(normalizedBlock.content.eventType, '');

    // Validation still requires eventId.
    const errors = validateBlock(createBlock(type));
    assert.ok(errors.some((e) => /requires an event/i.test(e)));
    assert.equal(validateBlock(explicit).length, 0);
  }
});

test('picker options include public, private, draft, group-only, and funnel-unlisted simple & complex events with clear badges', () => {
  const simpleEvents = [
    { id: 's-pub', slug: 'annual-gala', title: 'Annual Gala', status: 'published', is_private: false },
    { id: 's-priv', slug: 'board-retreat', title: 'Board Retreat', status: 'published', is_private: true },
    { id: 's-draft', slug: 'spring-draft', title: 'Spring Workshop', status: 'draft', is_private: false },
    { id: 's-group', slug: 'committee-day', title: 'Committee Day', status: 'published', member_group_id: 'grp-1', group_event_public: false },
    { id: 's-funnel', slug: 'invite-funnel', title: 'Invite Funnel', status: 'published', funnel_unlisted: true },
  ];
  const complexEvents = [
    { id: 'c-pub', slug: 'national-congress', title: 'National Congress', status: 'published', event_state: 'active', is_private: false },
    { id: 'c-priv-draft', slug: 'vip-summit', title: 'VIP Summit', status: 'published', event_state: 'draft', is_private: true },
    { id: 'c-group', slug: 'group-conference', title: 'Group Conference', status: 'published', member_group_id: 'grp-2', group_event_public: false },
  ];

  const options = buildSponsorEventPickerOptions(simpleEvents, complexEvents);
  assert.equal(options.length, 8);

  const byValue = new Map(options.map((o) => [o.value, o]));
  assert.deepEqual(byValue.get('simple:s-pub').badges, []);
  assert.equal(byValue.get('simple:s-pub').label, 'Annual Gala');

  assert.deepEqual(byValue.get('simple:s-priv').badges, ['Private']);
  assert.equal(byValue.get('simple:s-priv').label, 'Board Retreat (Private)');

  assert.deepEqual(byValue.get('simple:s-draft').badges, ['Draft']);
  assert.equal(byValue.get('simple:s-draft').label, 'Spring Workshop (Draft)');

  assert.ok(byValue.has('simple:s-group'));
  assert.ok(byValue.has('simple:s-funnel'));

  assert.deepEqual(byValue.get('complex:c-pub').badges, ['Complex']);
  assert.equal(byValue.get('complex:c-pub').label, 'National Congress (Complex)');

  assert.deepEqual(byValue.get('complex:c-priv-draft').badges, ['Complex', 'Private', 'Draft']);
  assert.equal(byValue.get('complex:c-priv-draft').label, 'VIP Summit (Complex, Private, Draft)');

  assert.deepEqual(byValue.get('complex:c-group').badges, ['Complex']);
});

test('picker matches explicit eventId+eventType and legacy slug-only / ID-only selections', () => {
  const options = buildSponsorEventPickerOptions(
    [{ id: 'shared-id', slug: 'simple-slug', title: 'Simple Event' }],
    [{ id: 'shared-id', slug: 'complex-slug', title: 'Complex Event', is_private: true }],
  );

  // Explicit eventType disambiguates matching IDs across simple and complex tables.
  assert.equal(
    findSponsorEventPickerOption(options, 'shared-id', 'simple')?.value,
    'simple:shared-id',
  );
  assert.equal(
    findSponsorEventPickerOption(options, 'shared-id', 'complex')?.value,
    'complex:shared-id',
  );

  // Legacy slug-only saved selections still match without eventType.
  assert.equal(
    findSponsorEventPickerOption(options, 'simple-slug', '')?.value,
    'simple:shared-id',
  );
  assert.equal(
    findSponsorEventPickerOption(options, 'complex-slug', undefined)?.value,
    'complex:shared-id',
  );
  assert.equal(findSponsorEventPickerOption(options, '', ''), null);
});

test('direct sponsor resolution bypasses public event lists when eventType is explicit', () => {
  assert.deepEqual(
    resolveSponsorEventDirect('priv-simple-uuid', 'simple'),
    { id: 'priv-simple-uuid', eventType: 'simple' },
  );
  assert.deepEqual(
    resolveSponsorEventDirect('priv-complex-uuid', 'complex'),
    { id: 'priv-complex-uuid', eventType: 'complex' },
  );

  // Legacy blocks without explicit eventType return null so fallback resolution runs.
  assert.equal(resolveSponsorEventDirect('legacy-slug', ''), null);
  assert.equal(resolveSponsorEventDirect('legacy-slug', undefined), null);
  assert.equal(resolveSponsorEventDirect('legacy-slug', 'invalid'), null);
  assert.equal(resolveSponsorEventDirect('', 'simple'), null);
});

test('legacy fallback resolves slug or ID across both public simple and complex event lists', () => {
  const publicSimple = [
    { id: 's-1', slug: 'spring-seminar', title: 'Spring Seminar' },
  ];
  const publicComplex = [
    { id: 'c-1', slug: 'annual-congress', title: 'Annual Congress' },
  ];

  assert.deepEqual(
    resolveLegacySponsorEvent('spring-seminar', publicSimple, publicComplex),
    { id: 's-1', eventType: 'simple' },
  );
  assert.deepEqual(
    resolveLegacySponsorEvent('s-1', publicSimple, publicComplex),
    { id: 's-1', eventType: 'simple' },
  );
  assert.deepEqual(
    resolveLegacySponsorEvent('annual-congress', publicSimple, publicComplex),
    { id: 'c-1', eventType: 'complex' },
  );
  assert.deepEqual(
    resolveLegacySponsorEvent('c-1', publicSimple, publicComplex),
    { id: 'c-1', eventType: 'complex' },
  );
  assert.equal(
    resolveLegacySponsorEvent('missing-event', publicSimple, publicComplex),
    null,
  );
});

test('Sponsor Grid and Sponsor Carousel wire SponsorEventPickerField and direct useEventSponsors resolution', () => {
  const hookStart = dynamicBlocksSource.indexOf('function useEventSponsors(');
  const pickerStart = dynamicBlocksSource.indexOf('function SponsorEventPickerField(', hookStart);
  const pickerEnd = dynamicBlocksSource.indexOf('\nfunction SponsorDetail(', pickerStart);
  assert.notEqual(hookStart, -1);
  assert.notEqual(pickerStart, -1);
  assert.notEqual(pickerEnd, -1);

  const hookSource = dynamicBlocksSource.slice(hookStart, pickerStart);
  const pickerSource = dynamicBlocksSource.slice(pickerStart, pickerEnd);

  // Direct resolution gates public list queries via enabled: needsLegacyResolution.
  assert.match(hookSource, /resolveSponsorEventDirect\(value,\s*explicitEventType\)/);
  assert.match(hookSource, /const needsLegacyResolution = !!value && !direct/);
  assert.match(hookSource, /queryFn:\s*\(\)\s*=>\s*publicClient\.listEvents\(\)[\s\S]*?enabled:\s*needsLegacyResolution/);
  assert.match(hookSource, /queryFn:\s*\(\)\s*=>\s*publicClient\.listComplexEvents\(\)[\s\S]*?enabled:\s*needsLegacyResolution/);
  assert.match(hookSource, /publicClient\.getEventSponsors\(resolved\.id,\s*resolved\.eventType\)/);

  // Picker loads both simple and complex tenant events from authenticated entity APIs.
  assert.match(pickerSource, /base44\.entities\.Event\.list\(/);
  assert.match(pickerSource, /base44\.entities\.ComplexEvent\.list\(/);
  assert.match(pickerSource, /<CommandInput\b/);
  assert.match(pickerSource, /onChange\(\{\s*eventId:\s*o\.eventId,\s*eventType:\s*o\.eventType\s*\}\)/);

  // All four callers pass c.eventType, and both inspectors use SponsorEventPickerField.
  const gridRender = dynamicBlocksSource.slice(
    dynamicBlocksSource.indexOf('function SponsorGridRender('),
    dynamicBlocksSource.indexOf('function SponsorGridInspector('),
  );
  assert.match(gridRender, /useEventSponsors\(c\.eventId,\s*c\.eventType,\s*c\.categoryOrder\)/);

  const gridInspector = dynamicBlocksSource.slice(
    dynamicBlocksSource.indexOf('function SponsorGridInspector('),
    dynamicBlocksSource.indexOf('function SponsorCarouselRender('),
  );
  assert.match(gridInspector, /useEventSponsors\(c\.eventId,\s*c\.eventType\)/);
  assert.match(gridInspector, /<SponsorEventPickerField[\s\S]*?eventId=\{c\.eventId \|\| ''\}[\s\S]*?eventType=\{c\.eventType \|\| ''\}[\s\S]*?set\(\{\s*eventId,\s*eventType,\s*categoryIds:\s*\[\],\s*categoryOrder:\s*\[\]\s*\}\)/);

  const carouselRender = dynamicBlocksSource.slice(
    dynamicBlocksSource.indexOf('function SponsorCarouselRender('),
    dynamicBlocksSource.indexOf('function SponsorCarouselInspector('),
  );
  assert.match(carouselRender, /useEventSponsors\(c\.eventId,\s*c\.eventType\)/);

  const carouselInspector = dynamicBlocksSource.slice(
    dynamicBlocksSource.indexOf('function SponsorCarouselInspector('),
    dynamicBlocksSource.indexOf('// ============================================================================\n// DIRECTORY CAROUSEL'),
  );
  assert.match(carouselInspector, /useEventSponsors\(c\.eventId,\s*c\.eventType\)/);
  assert.match(carouselInspector, /<SponsorEventPickerField[\s\S]*?eventId=\{c\.eventId \|\| ''\}[\s\S]*?eventType=\{c\.eventType \|\| ''\}[\s\S]*?set\(\{\s*eventId,\s*eventType,\s*categoryIds:\s*\[\]\s*\}\)/);
});
