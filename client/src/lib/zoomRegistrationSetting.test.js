import test from 'node:test';
import assert from 'node:assert/strict';
import {
  countRegistrationOff, linkedZoomRegistrationRequired, matchesRegistrationFilter, registrationRequiredOf,
} from './zoomRegistrationSetting.js';

test('registration setting reads only stored booleans', () => {
  assert.equal(registrationRequiredOf({ registration_required: true }), true);
  assert.equal(registrationRequiredOf({ registration_required: false }), false);
  assert.equal(registrationRequiredOf({}), null);
  assert.equal(registrationRequiredOf(null), null);
});

test('filter and count', () => {
  const rows = [{ registration_required: true }, { registration_required: false }, {}];
  assert.equal(rows.filter(r => matchesRegistrationFilter(r, 'all')).length, 3);
  assert.equal(rows.filter(r => matchesRegistrationFilter(r, 'required')).length, 1);
  assert.equal(rows.filter(r => matchesRegistrationFilter(r, 'off')).length, 1);
  assert.equal(countRegistrationOff(rows), 1);
});

test('linked meeting or webinar is found by local or Zoom ID', () => {
  const meetings = [{ id: 'm1', zoom_meeting_id: 84888960845, registration_required: false }];
  const webinars = [{ id: 'w1', zoom_webinar_id: '999', registration_required: true }];
  assert.equal(linkedZoomRegistrationRequired({ meetings, webinars, zoomMeetingId: 'm1' }), false);
  assert.equal(linkedZoomRegistrationRequired({ meetings, webinars, zoomMeetingId: '84888960845' }), false);
  assert.equal(linkedZoomRegistrationRequired({ meetings, webinars, zoomWebinarId: '999', zoomMeetingId: 'm1' }), true);
  assert.equal(linkedZoomRegistrationRequired({ meetings, webinars, zoomMeetingId: 'missing' }), null);
  assert.equal(linkedZoomRegistrationRequired({ meetings, webinars }), null);
});

test('complex-event session registration setting', async () => {
  const { sessionZoomRegistrationRequired: req } = await import('./zoomRegistrationSetting.js');
  const meetings = [
    { id: 'm1', zoom_meeting_id: '111', registration_required: true },
    { id: 'm2', zoom_meeting_id: '222', registration_required: false },
  ];
  const webinars = [{ id: 'w1', zoom_webinar_id: '999', registration_required: false }];
  // Auto-created meeting sessions never have registration.
  assert.equal(req({ session: { zoom_type: 'meeting', zoom_link_mode: 'auto_create', auto_create_zoom: true } }), false);
  assert.equal(req({ session: { zoom_type: 'meeting', zoom_meeting_id: '555', zoom_link_mode: 'auto_create' }, meetings }), false);
  assert.equal(req({ session: { zoom_type: 'meeting', zoom_link_mode: 'auto_create', auto_create_zoom: false } }), null);
  // Linked existing meetings use the stored Zoom setting.
  assert.equal(req({ session: { zoom_type: 'meeting', zoom_link_mode: 'link_existing', link_existing_zoom_id: '111' }, meetings }), true);
  assert.equal(req({ session: { zoom_type: 'meeting', zoom_link_mode: 'link_existing', link_existing_zoom_id: '222' }, meetings }), false);
  assert.equal(req({ session: { zoom_type: 'meeting', zoom_link_mode: 'link_existing', link_existing_zoom_id: '333' }, meetings }), null);
  // Webinars: stored Zoom setting wins, otherwise the session switch.
  assert.equal(req({ session: { zoom_type: 'webinar', zoom_link_mode: 'link_existing', link_existing_zoom_id: '999' }, webinars }), false);
  assert.equal(req({ session: { zoom_type: 'webinar', auto_create_zoom: true, zoom_registration_required: true } }), true);
  assert.equal(req({ session: { zoom_type: 'webinar', auto_create_zoom: true, zoom_registration_required: false } }), false);
  // Teams sessions are not Zoom.
  assert.equal(req({ session: { online_provider: 'teams', zoom_type: 'meeting', auto_create_zoom: true } }), null);
});
