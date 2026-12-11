// Isolated browser test for the Organisation Directory Profile modal vertical
// scrolling and viewport containment across desktop and mobile viewports.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';

const TENANT_ID = 'modal-scroll-tenant';
const CONTACT_ROLE_ID = 'role-clinical-lead';
const VIEW_MEMBERS_ROLE_ID = 'role-member';

const TALL_ORG_ID = 'tall-org';
const SHORT_ORG_ID = 'short-org';

const TALL_ORG = {
  id: TALL_ORG_ID,
  tenant_id: TENANT_ID,
  name: "St Jude's Royal University Hospital & Nuclear Medicine Research Centre",
  domain: 'stjudes.example.invalid',
  website_url: 'https://stjudes.example.invalid/nuclear-medicine',
  phone: '+44 20 7946 0100',
  description:
    'Regional specialist hospital providing diagnostic nuclear medicine, PET-CT imaging, molecular radiotherapy, and clinical training across the metropolitan network.',
  invoicing_address: '100 Academic Way\nWest Wing\nSW1A 1AA',
  logo_url: null,
  member_count: 24,
};

const SHORT_ORG = {
  id: SHORT_ORG_ID,
  tenant_id: TENANT_ID,
  name: 'Compact Clinic',
  domain: null,
  website_url: null,
  phone: null,
  description: null,
  invoicing_address: null,
  logo_url: null,
  member_count: 2,
};

const CUSTOM_FIELDS = [
  ['org-town', 'Town / city', 'town_city', 1],
  ['org-region', 'Region', 'region', 2],
  ['org-country', 'Country', 'country', 3],
  ...Array.from({ length: 16 }, (_, idx) => [
    `org-custom-${idx + 1}`,
    `Clinical Capability ${idx + 1}`,
    `clinical_capability_${idx + 1}`,
    idx + 4,
  ]),
].map(([id, label, name, display_order]) => ({
  id,
  tenant_id: TENANT_ID,
  label,
  name,
  field_type: 'text',
  entity_scope: 'organization',
  is_active: true,
  show_in_directory_card: true,
  display_order,
  directory_visibility: {
    ids: ['main'],
    labels: {},
    display: { main: { back: true, order: display_order } },
  },
}));

const TALL_ORG_VALUES = [
  ['org-town', 'London'],
  ['org-region', 'Greater London'],
  ['org-country', 'United Kingdom'],
  ...Array.from({ length: 16 }, (_, idx) => [
    `org-custom-${idx + 1}`,
    `Accredited Tier ${idx + 1} Service`,
  ]),
].map(([field_id, value], idx) => ({
  id: `val-${idx}`,
  organization_id: TALL_ORG_ID,
  field_id,
  value,
}));

const CONTACTS = Array.from({ length: 6 }, (_, idx) => ({
  id: `contact-${idx + 1}`,
  tenant_id: TENANT_ID,
  organization_id: TALL_ORG_ID,
  role_id: CONTACT_ROLE_ID,
  first_name: `Dr. Alex`,
  last_name: `Clinician ${idx + 1}`,
  job_title: `Lead Consultant Physicist ${idx + 1}`,
  email: `clinician.${idx + 1}@stjudes.example.invalid`,
  profile_photo_url: null,
}));

const RELATIONSHIP_ID = 'rel-org-departments';
const OBJECT_ID = 'obj-department';
const sourceKey = (fieldId) => `object-field:${RELATIONSHIP_ID}:source:${OBJECT_ID}:${fieldId}`;
const SOURCE_FIELDS = [
  ['dept-name', 'Name', 'name'],
  ['dept-addr-1', 'Address line 1', 'address_line_1'],
  ['dept-postcode', 'Address post code', 'address_post_code'],
].map(([id, label, field_key]) => ({
  key: sourceKey(id),
  label,
  field_label: label,
  object_label: 'Department',
  relationship_label: 'Organisation departments',
  relationship_id: RELATIONSHIP_ID,
  object_id: OBJECT_ID,
  direction: 'source',
  field_id: id,
  is_primary_display_field: id === 'dept-name',
  field: { id, label, field_key, field_type: 'text' },
}));

const DEPARTMENTS = Array.from({ length: 4 }, (_, idx) => ({
  record_id: `dept-${idx + 1}`,
  label: `Nuclear Medicine Unit ${idx + 1}`,
  values: {
    'dept-name': `Nuclear Medicine Unit ${idx + 1}`,
    'dept-addr-1': `${idx + 1}00 Research Pavilion`,
    'dept-postcode': `SW1A ${idx + 1}AA`,
  },
}));

const SETTINGS = [
  ['org_directory_header', 'Organisation Directory'],
  ['org_directory_show_logo', 'true'],
  ['org_directory_show_title', 'true'],
  ['org_directory_show_domains', 'false'],
  ['org_directory_show_member_count', 'true'],
  ['org_directory_show_name_tooltip', 'false'],
  ['org_directory_cards_per_row', '3'],
  ['org_directory_excluded_orgs', '[]'],
  ['org_directory_allowed_application_statuses', '[]'],
  ['org_directory_visible_org_types', '[]'],
  ['org_directory_reverse_card_role_ids', JSON.stringify([CONTACT_ROLE_ID])],
  ['org_directory_view_members_role_ids', JSON.stringify([VIEW_MEMBERS_ROLE_ID])],
  [
    'org_directory_back_field_order',
    JSON.stringify([
      'org_website',
      'org_phone',
      'org_description',
      'org_member_count',
      ...CUSTOM_FIELDS.map((field) => `custom:${field.id}`),
      'org_members_list',
      ...SOURCE_FIELDS.map((source) => source.key),
    ]),
  ],
  ['org_directory_custom_fields_label', 'Organisation details'],
].map(([setting_key, setting_value], index) => ({
  id: `setting-${index}`,
  tenant_id: TENANT_ID,
  setting_key,
  setting_value,
}));

let browser;
let server;
let origin;

before(async () => {
  const output = await build({
    stdin: {
      contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import { MemoryRouter } from 'react-router-dom';
        import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
        import OrganisationDirectoryPage from './client/src/pages/OrganisationDirectory.jsx';

        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        createRoot(document.getElementById('root')).render(
          <MemoryRouter initialEntries={['/organisationdirectory']}>
            <QueryClientProvider client={client}>
              <OrganisationDirectoryPage />
            </QueryClientProvider>
          </MemoryRouter>
        );
      `,
      resolveDir: process.cwd(),
      loader: 'jsx',
    },
    bundle: true,
    write: false,
    format: 'esm',
    jsx: 'automatic',
    alias: { '@': `${process.cwd()}/client/src` },
    define: { 'process.env.NODE_ENV': '"test"' },
    plugins: [
      {
        name: 'org-directory-fixture',
        setup(builder) {
          builder.onResolve({ filter: /\/useMemberAccess$/ }, () => ({
            path: 'member-access',
            namespace: 'fixture',
          }));
          builder.onLoad({ filter: /^member-access$/, namespace: 'fixture' }, () => ({
            contents: `
              export const useMemberAccess = () => ({
                memberInfo: { id: 'viewer-1', tenant_id: '${TENANT_ID}', role_id: '${VIEW_MEMBERS_ROLE_ID}' },
                authResolved: true,
                isAdmin: false,
                isFeatureExcluded: () => false,
              });
            `,
          }));
          builder.onResolve({ filter: /base44Client$/ }, () => ({
            path: 'base44',
            namespace: 'fixture',
          }));
          builder.onLoad({ filter: /^base44$/, namespace: 'fixture' }, () => ({
            contents: `
              const getJson = async (url) => {
                const res = await fetch(url);
                if (!res.ok) throw new Error('HTTP ' + res.status);
                return res.json();
              };
              export const getActiveTenantId = () => '${TENANT_ID}';
              export const base44 = {
                entities: {
                  SystemSettings: { list: () => getJson('/api/entities/SystemSettings') },
                  Member: { listAll: () => getJson('/api/entities/Member') },
                  Role: { list: () => getJson('/api/entities/Role') },
                  PreferenceField: {
                    list: (filter) => getJson('/api/entities/PreferenceField?filter=' + encodeURIComponent(JSON.stringify(filter || {}))),
                  },
                  OrganizationPreferenceValue: {
                    list: (filter) => getJson('/api/entities/OrganizationPreferenceValue?filter=' + encodeURIComponent(JSON.stringify(filter || {}))),
                  },
                  Organization: {
                    update: async () => { throw new Error('Unexpected write'); },
                  },
                },
                integrations: {
                  Core: { UploadFile: async () => { throw new Error('Unexpected upload'); } },
                },
              };
            `,
          }));
        },
      },
    ],
  });

  const css = execFileSync(
    'node',
    ['node_modules/tailwindcss/lib/cli.js', '-i', 'client/src/index.css'],
    { maxBuffer: 10 * 1024 * 1024 },
  );

  server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const json = (body, status = 200) => {
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(body));
    };

    if (url.pathname === '/fixture.js') {
      res.setHeader('Content-Type', 'text/javascript');
      return res.end(output.outputFiles[0].text);
    }
    if (url.pathname === '/fixture.css') {
      res.setHeader('Content-Type', 'text/css');
      return res.end(css);
    }
    if (url.pathname === '/api/entities/SystemSettings') return json(SETTINGS);
    if (url.pathname === '/api/entities/Member') return json(CONTACTS);
    if (url.pathname === '/api/entities/Role') {
      return json([
        { id: CONTACT_ROLE_ID, name: 'Clinical Lead' },
        { id: VIEW_MEMBERS_ROLE_ID, name: 'Member' },
      ]);
    }
    if (url.pathname === '/api/entities/PreferenceField') return json(CUSTOM_FIELDS);
    if (url.pathname === '/api/entities/OrganizationPreferenceValue') {
      const filterParam = url.searchParams.get('filter');
      const filter = filterParam ? JSON.parse(filterParam) : {};
      if (filter.organization_id === TALL_ORG_ID) return json(TALL_ORG_VALUES);
      return json([]);
    }
    if (url.pathname === '/api/organisation-directory/filters') {
      if (req.method === 'GET') return json({ fields: [], allowCsvDownload: false });
      return json({
        fields: [],
        organizations: [TALL_ORG, SHORT_ORG],
        total: 2,
        page: 1,
        pageSize: 12,
      });
    }
    if (url.pathname === '/api/organisation-directory/custom-object-fields') {
      const orgId = url.searchParams.get('organization_id');
      if (!orgId) return json({ sources: SOURCE_FIELDS });
      const source = SOURCE_FIELDS.find((item) => item.key === url.searchParams.get('source_key'));
      const records = orgId === TALL_ORG_ID ? DEPARTMENTS : [];
      const items = records
        .filter((record) => Object.prototype.hasOwnProperty.call(record.values, source?.field_id))
        .map((record) => ({
          record_id: record.record_id,
          label: record.label,
          value: record.values[source.field_id],
        }));
      return json({
        source,
        values: { has_multiple_records: items.length > 1 },
        has_multiple_records: items.length > 1,
        items,
        nextCursor: null,
      });
    }
    if (url.pathname === '/api/organisation-directory/csv-settings') {
      return json({ allowCsvDownload: false });
    }
    if (url.pathname.startsWith('/api/')) {
      return json({ error: `Unexpected fixture API: ${req.method} ${url.pathname}` }, 500);
    }

    res.setHeader('Content-Type', 'text/html');
    res.end(
      '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>',
    );
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  const chromiumPath =
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
    || execFileSync('which', ['chromium'], { encoding: 'utf8' }).trim();
  browser = await chromium.launch({ headless: true, executablePath: chromiumPath });
});

after(async () => {
  await browser?.close();
  server?.close();
});

async function settleAnimations(locator) {
  await locator.evaluate(async (el) => {
    await Promise.all(
      el.getAnimations({ subtree: true }).map((animation) => animation.finished.catch(() => undefined)),
    );
  });
}

for (const viewport of [
  { name: 'desktop', width: 1280, height: 720 },
  { name: 'mobile', width: 390, height: 667 },
]) {
  test(`tall organisation modal stays within viewport, scrolls vertically to bottom content, and keeps header/footer accessible on ${viewport.name}`, async () => {
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
    const page = await context.newPage();
    try {
      await page.goto(origin);
      const card = page.getByTestId(`card-organisation-${TALL_ORG_ID}`);
      await card.waitFor({ state: 'visible' });
      await card.click();

      const dialog = page.getByRole('dialog');
      await dialog.waitFor({ state: 'visible' });
      const body = dialog.getByTestId('organisation-profile-modal-body');
      await dialog.getByText('Nuclear Medicine Unit 4', { exact: true }).waitFor({ state: 'attached' });
      await settleAnimations(dialog);

      const beforeScroll = await dialog.evaluate((dialogEl) => {
        const bodyEl = dialogEl.querySelector('[data-testid="organisation-profile-modal-body"]');
        const titleEl = dialogEl.querySelector('h2');
        const closeIconEl = dialogEl.querySelector('button svg.lucide-x')?.closest('button');
        const buttons = [...dialogEl.querySelectorAll('button')];
        const closeBtn = buttons.find((b) => b.textContent?.trim() === 'Close');
        const viewMembersBtn = dialogEl.querySelector('[data-testid="button-view-members"]');
        const rect = (el) => {
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height };
        };
        return {
          viewport: { width: window.innerWidth, height: window.innerHeight },
          documentScrollWidth: document.documentElement.scrollWidth,
          dialogRect: rect(dialogEl),
          bodyRect: rect(bodyEl),
          bodyScrollHeight: bodyEl.scrollHeight,
          bodyClientHeight: bodyEl.clientHeight,
          bodyScrollTop: bodyEl.scrollTop,
          titleRect: rect(titleEl),
          closeIconRect: rect(closeIconEl),
          closeBtnRect: rect(closeBtn),
          viewMembersRect: rect(viewMembersBtn),
        };
      });

      // Modal fits within viewport vertically & horizontally
      assert.ok(beforeScroll.dialogRect.top >= -1, `dialog top ${beforeScroll.dialogRect.top} must be >= 0`);
      assert.ok(
        beforeScroll.dialogRect.bottom <= viewport.height + 1,
        `dialog bottom ${beforeScroll.dialogRect.bottom} must be <= ${viewport.height}`,
      );
      assert.ok(
        beforeScroll.dialogRect.height <= viewport.height * 0.9 + 2,
        `dialog height ${beforeScroll.dialogRect.height} must be <= 90dvh (${viewport.height * 0.9})`,
      );
      assert.ok(beforeScroll.dialogRect.left >= -1, `dialog left ${beforeScroll.dialogRect.left} must be >= 0`);
      assert.ok(
        beforeScroll.dialogRect.right <= viewport.width + 1,
        `dialog right ${beforeScroll.dialogRect.right} must be <= ${viewport.width}`,
      );
      assert.ok(
        beforeScroll.documentScrollWidth <= viewport.width,
        `page should not overflow horizontally (${beforeScroll.documentScrollWidth} > ${viewport.width})`,
      );

      // Scrollable body overflows vertically
      assert.ok(
        beforeScroll.bodyScrollHeight > beforeScroll.bodyClientHeight + 100,
        `expected tall modal body to scroll (scrollHeight=${beforeScroll.bodyScrollHeight}, clientHeight=${beforeScroll.bodyClientHeight})`,
      );

      // Header, close X, Close button, and View Members button are visible inside viewport
      for (const [label, r] of [
        ['title', beforeScroll.titleRect],
        ['close icon', beforeScroll.closeIconRect],
        ['Close button', beforeScroll.closeBtnRect],
        ['View Members button', beforeScroll.viewMembersRect],
      ]) {
        assert.ok(r, `${label} must exist`);
        assert.ok(r.top >= 0 && r.bottom <= viewport.height + 1, `${label} must be within viewport vertically (${JSON.stringify(r)})`);
        assert.ok(r.left >= 0 && r.right <= viewport.width + 1, `${label} must be within viewport horizontally (${JSON.stringify(r)})`);
      }

      // Scroll to bottom of modal body and verify last section is reachable while header & footer remain pinned
      const afterScroll = await dialog.evaluate((dialogEl) => {
        const bodyEl = dialogEl.querySelector('[data-testid="organisation-profile-modal-body"]');
        bodyEl.scrollTop = bodyEl.scrollHeight;
        const lastUnit = [...bodyEl.querySelectorAll('*')].find(
          (node) => node.children.length === 0 && node.textContent?.trim() === 'Nuclear Medicine Unit 4',
        );
        const titleEl = dialogEl.querySelector('h2');
        const closeIconEl = dialogEl.querySelector('button svg.lucide-x')?.closest('button');
        const buttons = [...dialogEl.querySelectorAll('button')];
        const closeBtn = buttons.find((b) => b.textContent?.trim() === 'Close');
        const viewMembersBtn = dialogEl.querySelector('[data-testid="button-view-members"]');
        const rect = (el) => {
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height };
        };
        return {
          bodyScrollTop: bodyEl.scrollTop,
          bodyRect: rect(bodyEl),
          lastUnitRect: rect(lastUnit),
          titleRect: rect(titleEl),
          closeIconRect: rect(closeIconEl),
          closeBtnRect: rect(closeBtn),
          viewMembersRect: rect(viewMembersBtn),
        };
      });

      assert.ok(afterScroll.bodyScrollTop > 100, `expected body to scroll (scrollTop=${afterScroll.bodyScrollTop})`);
      assert.ok(afterScroll.lastUnitRect, 'last linked department unit must exist');
      assert.ok(
        afterScroll.lastUnitRect.top >= afterScroll.bodyRect.top - 1
          && afterScroll.lastUnitRect.bottom <= afterScroll.bodyRect.bottom + 1,
        `bottom-most section should be visible within scroll area (unit=${JSON.stringify(afterScroll.lastUnitRect)}, body=${JSON.stringify(afterScroll.bodyRect)})`,
      );

      // Header and footer remain pinned and usable after scrolling
      for (const [label, r] of [
        ['title', afterScroll.titleRect],
        ['close icon', afterScroll.closeIconRect],
        ['Close button', afterScroll.closeBtnRect],
        ['View Members button', afterScroll.viewMembersRect],
      ]) {
        assert.ok(r.top >= 0 && r.bottom <= viewport.height + 1, `${label} must stay in viewport after scroll (${JSON.stringify(r)})`);
      }

      // Footer Close button works
      await dialog.getByRole('button', { name: 'Close', exact: true }).first().click();
      await dialog.waitFor({ state: 'hidden' });
    } finally {
      await context.close();
    }
  });

  test(`short organisation modal sizes naturally without unnecessary scrollbars on ${viewport.name}`, async () => {
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
    const page = await context.newPage();
    try {
      await page.goto(origin);
      const card = page.getByTestId(`card-organisation-${SHORT_ORG_ID}`);
      await card.waitFor({ state: 'visible' });
      await card.click();

      const dialog = page.getByRole('dialog');
      await dialog.waitFor({ state: 'visible' });
      await dialog.getByText('2 members', { exact: true }).waitFor({ state: 'visible' });
      await settleAnimations(dialog);

      const metrics = await dialog.evaluate((dialogEl) => {
        const bodyEl = dialogEl.querySelector('[data-testid="organisation-profile-modal-body"]');
        const dialogRect = dialogEl.getBoundingClientRect();
        return {
          dialogHeight: dialogRect.height,
          dialogTop: dialogRect.top,
          dialogBottom: dialogRect.bottom,
          bodyScrollHeight: bodyEl.scrollHeight,
          bodyClientHeight: bodyEl.clientHeight,
        };
      });

      assert.ok(
        metrics.bodyScrollHeight <= metrics.bodyClientHeight + 1,
        `short modal should not show vertical scrollbar (scrollHeight=${metrics.bodyScrollHeight}, clientHeight=${metrics.bodyClientHeight})`,
      );
      assert.ok(
        metrics.dialogHeight < viewport.height * 0.7,
        `short modal should size naturally without stretching (height=${metrics.dialogHeight}, viewport=${viewport.height})`,
      );
      assert.ok(metrics.dialogTop >= 0 && metrics.dialogBottom <= viewport.height + 1);
    } finally {
      await context.close();
    }
  });
}
