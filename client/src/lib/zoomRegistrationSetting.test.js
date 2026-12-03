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
