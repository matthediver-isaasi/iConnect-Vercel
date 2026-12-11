import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<html><body></body></html>', { url: 'https://crm.example.test/members' });
globalThis.window = dom.window;
globalThis.document = dom.window.document;
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true, writable: true });
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const React = (await import('react')).default;
const { act } = React;
globalThis.React = React;
const { createRoot } = await import('react-dom/client');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
const { base44 } = await import('../api/base44Client.js');
const {
  useCrmOpenInNewTab,
  crmOpenInNewTabPreferenceKey,
  crmOpenInNewTabStorageKey,
  navigateToCrmRecord,
  shouldOpenInNewTab,
} = await import('./useCrmOpenInNewTab.js');

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 15)); });

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function resetLocalStorage() {
  window.localStorage.clear();
}

async function mount(props = {}, client = new QueryClient({
  defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { gcTime: 0 } },
})) {
  let current;
  const toasts = [];
  let context = {
    memberId: 'member-1',
    tenantId: 'tenant-a',
    toastFn: (t) => toasts.push(t),
    ...props,
  };
  const element = document.createElement('div');
  document.body.append(element);
  const root = createRoot(element);
  function Probe() {
    current = useCrmOpenInNewTab(context);
    return null;
  }
  const render = () => root.render(
    <QueryClientProvider client={client}>
      <Probe />
    </QueryClientProvider>,
  );
  await act(async () => render());
  await settle();
  return {
    client,
    toasts,
    get current() { return current; },
    async context(next) {
      context = { ...context, ...next };
      await act(async () => render());
      await settle();
    },
    async unmount() {
      await act(async () => root.unmount());
      element.remove();
    },
    async cleanup() {
      await act(async () => root.unmount());
      client.clear();
      element.remove();
    },
  };
}

test('defaults to true when no saved preference exists', async () => {
  resetLocalStorage();
  const calls = [];
  base44.entities.SystemSettings.list = async (opts) => {
    calls.push(opts);
    return [];
  };
  const view = await mount();
  try {
    assert.equal(view.current.openInNewTab, true);
    assert.equal(view.current.isLoaded, true);
    assert.deepEqual(calls[0].filter, { setting_key: crmOpenInNewTabPreferenceKey('member-1') });
    assert.equal(calls[0].limit, 1);
    assert.ok(calls[0].signal instanceof AbortSignal);
  } finally {
    await view.cleanup();
  }
});

test('hydrates immediately from localStorage while server query is pending', async () => {
  resetLocalStorage();
  const storageKey = crmOpenInNewTabStorageKey('tenant-a', 'member-1');
  window.localStorage.setItem(storageKey, JSON.stringify({ openInNewTab: false }));

  const pending = deferred();
  base44.entities.SystemSettings.list = async () => pending.promise;

  const view = await mount();
  try {
    assert.equal(view.current.openInNewTab, false);
    assert.equal(view.current.isLoaded, false);
    pending.resolve([{
      id: 'row-1',
      setting_key: crmOpenInNewTabPreferenceKey('member-1'),
      setting_value: JSON.stringify({ openInNewTab: true }),
    }]);
    await settle();
    assert.equal(view.current.openInNewTab, true);
    assert.equal(view.current.isLoaded, true);
    assert.equal(JSON.parse(window.localStorage.getItem(storageKey)).openInNewTab, true);
  } finally {
    await view.cleanup();
  }
});

test('persists false then true, updates existing row, and shares cache across remount', async () => {
  resetLocalStorage();
  const writes = [];
  let listCalls = 0;
  base44.entities.SystemSettings.list = async () => {
    listCalls++;
    return [];
  };
  base44.entities.SystemSettings.create = async (body) => {
    writes.push(['create', body]);
    return { id: 'pref-row-1' };
  };
  base44.entities.SystemSettings.update = async (id, patch) => {
    writes.push(['update', id, patch]);
    return { id };
  };

  const first = await mount();
  try {
    await act(async () => {
      await first.current.setOpenInNewTab(false);
    });
    await settle();
    assert.equal(first.current.openInNewTab, false);
    assert.equal(writes.length, 1);
    assert.equal(writes[0][0], 'create');
    assert.equal(writes[0][1].setting_key, 'crm_open_in_new_tab_member-1');
    assert.deepEqual(JSON.parse(writes[0][1].setting_value), { openInNewTab: false });
    assert.equal(
      JSON.parse(window.localStorage.getItem(crmOpenInNewTabStorageKey('tenant-a', 'member-1'))).openInNewTab,
      false,
    );

    await first.unmount();
    const second = await mount({}, first.client);
    try {
      assert.equal(second.current.openInNewTab, false);
      assert.equal(listCalls, 1);

      await act(async () => {
        await second.current.setOpenInNewTab(true);
      });
      await settle();
      assert.equal(second.current.openInNewTab, true);
      assert.equal(writes.length, 2);
      assert.equal(writes[1][0], 'update');
      assert.equal(writes[1][1], 'pref-row-1');
      assert.deepEqual(JSON.parse(writes[1][2].setting_value), { openInNewTab: true });
    } finally {
      await second.cleanup();
    }
  } catch (error) {
    first.client.clear();
    throw error;
  }
});

test('serializes rapid toggles so concurrent saves create only one SystemSettings row', async () => {
  resetLocalStorage();
  const firstWrite = deferred();
  let creates = 0;
  const updates = [];
  base44.entities.SystemSettings.list = async () => [];
  base44.entities.SystemSettings.create = async (body) => {
    creates++;
    await firstWrite.promise;
    return { id: 'single-row', ...body };
  };
  base44.entities.SystemSettings.update = async (id, patch) => {
    updates.push([id, patch]);
    return { id };
  };

  const view = await mount();
  try {
    let p1;
    let p2;
    await act(async () => {
      p1 = view.current.setOpenInNewTab(false);
      p2 = view.current.setOpenInNewTab(true);
    });
    assert.equal(view.current.openInNewTab, true);
    firstWrite.resolve();
    await act(async () => {
      await Promise.all([p1, p2]);
    });
    await settle();
    assert.equal(creates, 1);
    assert.equal(updates.length, 1);
    assert.equal(updates[0][0], 'single-row');
    assert.deepEqual(JSON.parse(updates[0][1].setting_value), { openInNewTab: true });
    assert.equal(view.current.openInNewTab, true);
  } finally {
    await view.cleanup();
  }
});

test('scopes preferences by tenant and member without cross-tenant leakage', async () => {
  resetLocalStorage();
  const updates = [];
  base44.entities.SystemSettings.list = async ({ filter }) => {
    if (filter.setting_key === 'crm_open_in_new_tab_member-1') {
      return [{
        id: 'row-m1',
        setting_key: 'crm_open_in_new_tab_member-1',
        setting_value: JSON.stringify({ openInNewTab: false }),
      }];
    }
    return [];
  };
  base44.entities.SystemSettings.update = async (id, patch) => {
    updates.push([id, patch]);
  };
  base44.entities.SystemSettings.create = async (body) => ({ id: `created-${body.setting_key}` });

  const view = await mount({ tenantId: 'tenant-a', memberId: 'member-1' });
  try {
    assert.equal(view.current.openInNewTab, false);

    // Switch to another member in the same tenant -> defaults to true
    await view.context({ tenantId: 'tenant-a', memberId: 'member-2' });
    assert.equal(view.current.openInNewTab, true);

    // Switch to another tenant with the same memberId -> separate cache & storage key
    base44.entities.SystemSettings.list = async () => [{
      id: 'row-tenant-b',
      setting_key: 'crm_open_in_new_tab_member-1',
      setting_value: JSON.stringify({ openInNewTab: true }),
    }];
    await view.context({ tenantId: 'tenant-b', memberId: 'member-1' });
    assert.equal(view.current.openInNewTab, true);

    await act(async () => {
      await view.current.setOpenInNewTab(false);
    });
    await settle();
    assert.equal(updates.length, 1);
    assert.equal(updates[0][0], 'row-tenant-b');
  } finally {
    await view.cleanup();
  }
});

test('reverts preference and localStorage with an error toast when saving fails', async () => {
  resetLocalStorage();
  const storageKey = crmOpenInNewTabStorageKey('tenant-a', 'member-1');
  base44.entities.SystemSettings.list = async () => [{
    id: 'row-err',
    setting_key: 'crm_open_in_new_tab_member-1',
    setting_value: JSON.stringify({ openInNewTab: true }),
  }];
  base44.entities.SystemSettings.update = async () => {
    throw new Error('Save failed');
  };

  const view = await mount();
  try {
    assert.equal(view.current.openInNewTab, true);
    await act(async () => {
      await view.current.setOpenInNewTab(false);
    });
    await settle();

    assert.equal(view.current.openInNewTab, true);
    assert.equal(JSON.parse(window.localStorage.getItem(storageKey)).openInNewTab, true);
    assert.equal(view.toasts.length, 1);
    assert.equal(view.toasts[0].variant, 'destructive');
    assert.match(view.toasts[0].title, /Could not save preference/i);
  } finally {
    await view.cleanup();
  }
});

test('navigateToCrmRecord respects openInNewTab preference and Cmd/Ctrl modifier keys', () => {
  const opened = [];
  const navigated = [];
  const openWindow = (...args) => opened.push(args);
  const navigate = (url) => navigated.push(url);

  // Preference ON -> opens in new tab
  assert.equal(shouldOpenInNewTab(true, {}), true);
  navigateToCrmRecord('/members/m-1', { openInNewTab: true, event: {}, navigate, openWindow });
  assert.deepEqual(opened, [['/members/m-1', '_blank', 'noopener,noreferrer']]);
  assert.deepEqual(navigated, []);

  // Preference OFF + normal click -> navigates in same tab
  assert.equal(shouldOpenInNewTab(false, {}), false);
  navigateToCrmRecord('/organisations/o-1', { openInNewTab: false, event: {}, navigate, openWindow });
  assert.equal(opened.length, 1);
  assert.deepEqual(navigated, ['/organisations/o-1']);

  // Preference OFF + Cmd-click -> opens in new tab
  assert.equal(shouldOpenInNewTab(false, { metaKey: true }), true);
  navigateToCrmRecord('/members/m-2', { openInNewTab: false, event: { metaKey: true }, navigate, openWindow });
  assert.deepEqual(opened[1], ['/members/m-2', '_blank', 'noopener,noreferrer']);
  assert.equal(navigated.length, 1);

  // Preference OFF + Ctrl-click -> opens in new tab
  assert.equal(shouldOpenInNewTab(false, { ctrlKey: true }), true);
  navigateToCrmRecord('/organisations/o-2', { openInNewTab: false, event: { ctrlKey: true }, navigate, openWindow });
  assert.deepEqual(opened[2], ['/organisations/o-2', '_blank', 'noopener,noreferrer']);
  assert.equal(navigated.length, 1);
});
