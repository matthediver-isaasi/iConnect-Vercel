import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Module from 'node:module';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<html><body></body></html>', { url: 'https://fixture.test' });
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'Element', 'Node', 'Event', 'MouseEvent', 'MutationObserver']) {
  Object.defineProperty(globalThis, key, { configurable: true, value: key === 'window' ? dom.window : dom.window[key] });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { act } = React;
const source = readFileSync('client/src/pages/ZoomWebinarProvisioning.jsx', 'utf8');
const initial = source.match(/const \[meetingFormData, setMeetingFormData\] = useState\([\s\S]*?\n  \}\);/)[0];
const reset = source.match(/const resetMeetingForm = \(\) => \{[\s\S]*?\n  \};/)[0];
const open = source.match(/const openMeetingEditDialog = \(meeting\) => \{[\s\S]*?\n  \};/)[0];
const submit = source.match(/const handleMeetingEditSubmit = \(\) => \{[\s\S]*?\n  \};/)[0];
const control = source.match(/<div className="flex items-start justify-between gap-4 p-4 bg-slate-50 rounded-lg">[\s\S]*?data-testid="switch-edit-meeting-registration"[\s\S]*?<\/div>/)[0];
const success = source.match(/const updateMeetingMutation = useMutation\([\s\S]*?onSuccess: \(\) => \{([\s\S]*?)\n    \},/)[1];
const bundle = await build({
  stdin: { contents: `
    import React, {useState} from 'react';
    import {formatInTimeZone} from 'date-fns-tz';
    import {parseISO} from 'date-fns';
    import {Switch} from './client/src/components/ui/switch';
    import {Label} from './client/src/components/ui/label';
    export default function Harness({meeting, send, invalidations}) {
      ${initial}
      ${reset}
      const [editingMeeting, setEditingMeeting] = useState(null);
      const [showMeetingEditDialog, setShowMeetingEditDialog] = useState(false);
      const setShowMeetingDetailsDialog = () => {};
      const queryClient = {invalidateQueries: value => invalidations.push(value.queryKey)};
      const toast = {error: message => {throw new Error(message)}, success: () => {}};
      const updateMeetingMutation = {mutate: send};
      ${open}
      ${submit}
      return <><button onClick={() => openMeetingEditDialog(meeting)}>Edit</button>
        {showMeetingEditDialog && <>${control}
          <button onClick={handleMeetingEditSubmit}>Save</button>
          <button onClick={() => {setShowMeetingEditDialog(false); setEditingMeeting(null); resetMeetingForm()}}>Cancel</button>
          <button onClick={() => {${success}}}>Success</button>
        </>}
      </>;
    }`, resolveDir: process.cwd(), loader: 'jsx' },
  bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
  alias: { '@': `${process.cwd()}/client/src` },
});
const compiled = new Module(`${process.cwd()}/zoom-registration-edit-fixture.cjs`);
compiled.filename = `${process.cwd()}/zoom-registration-edit-fixture.cjs`;
compiled.paths = Module._nodeModulePaths(process.cwd());
compiled._compile(bundle.outputFiles[0].text, compiled.filename);
after(() => dom.window.close());

test('edit switch loads saved registration, submits explicit true/false, and resets safely', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const sent = [], invalidations = [];
  const meeting = { id: 'local-meeting', topic: 'Example', start_time: '2035-07-02T11:00:00Z', timezone: 'Europe/London', registration_required: false };
  const render = async value => act(async () => root.render(React.createElement(compiled.exports.default, { meeting: value, send: payload => sent.push(payload), invalidations })));
  const click = async text => act(async () => [...container.querySelectorAll('button')].find(button => button.textContent === text).click());
  const toggle = () => container.querySelector('#edit-meeting-registration');
  try {
    await render(meeting);
    await click('Edit');
    assert.equal(toggle().getAttribute('aria-checked'), 'false');
    assert.equal(container.querySelector('label').htmlFor, toggle().id);
    assert.match(document.getElementById(toggle().getAttribute('aria-describedby')).textContent, /Reconcile registrations/);
    await act(async () => toggle().click());
    await click('Save');
    assert.equal(sent.at(-1).id, 'local-meeting');
    assert.equal(sent.at(-1).data.registration_required, true);
    assert.equal(sent.at(-1).data.topic, 'Example');
    await click('Cancel');
    await click('Edit');
    assert.equal(toggle().getAttribute('aria-checked'), 'false');
    await render({ ...meeting, registration_required: true });
    await click('Edit');
    assert.equal(toggle().getAttribute('aria-checked'), 'true');
    await act(async () => toggle().click());
    await click('Save');
    assert.equal(sent.at(-1).data.registration_required, false);
    await click('Success');
    assert.equal(toggle(), null);
    assert.deepEqual(invalidations, [['/api/zoom/meetings'], ['zoom_meeting'], ['event-zoom-evidence']]);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
