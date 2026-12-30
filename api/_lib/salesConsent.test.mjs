import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { resolveConsentRequest } from './cookieConsent.js';

const fakeDb = (preference) => {
  const reads = [];
  return {
    reads,
    from(table) {
      const query = {
        select: (columns) => { reads.push(`${table}:${columns}`); return query; },
        eq: () => query,
        maybeSingle: async () => ({
          data: table === 'tenant' ? { id: 'isaasi-id' } : preference && { value: preference },
          error: null,
        }),
      };
      return query;
    },
  };
};

const request = (host) => ({ headers: { host } });

test('isaasi.co.uk uses only the platform measurement ID', async () => {
  for (const host of ['isaasi.co.uk', 'www.isaasi.co.uk']) {
    const db = fakeDb({ measurementId: 'G-ISAASI1234', privacyUrl: 'https://example.org/privacy' });
    const context = await resolveConsentRequest(request(host), { db });
    assert.equal(context.active, true);
    assert.equal(context.tenant.settings.ga4_measurement_id, 'G-ISAASI1234');
    assert.equal(context.effective.privacyUrl, 'https://example.org/privacy');
    // No workspace settings are read at all.
    assert.deepEqual(db.reads.sort(), ['platform_preferences:value', 'tenant:id']);
  }
});

test('with no or a malformed ID, isaasi.co.uk has no analytics', async () => {
  for (const preference of [null, { measurementId: '' }, { measurementId: '<script>' }]) {
    const context = await resolveConsentRequest(request('www.isaasi.co.uk'), { db: fakeDb(preference) });
    assert.equal(context.active, false);
    assert.equal(context.tenant.settings.ga4_measurement_id, null);
  }
});

test('no workspace can be resolved or claimed on the sales domain', () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  const resolver = read('./tenantResolver.js');
  assert.match(resolver, /if \(isSalesDomain\(hostname\)\) return null;/);
  assert.match(resolver, /if \(isSalesDomain\(getHostFromRequest\(req\)\)\) return null;/);
  assert.match(read('../_routes/functions/add-tenant-domain.js'), /isSalesDomain\(cleanDomain\)/);
});
