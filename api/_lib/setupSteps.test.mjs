import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isNotNeeded, setupProgress } from '../../shared/setupSteps.js';

const zoom = { key: 'connect_zoom', done: false };

test('the wizard answer applies until the admin changes it', () => {
  assert.equal(isNotNeeded({ ...zoom, intent: 'not_needed' }, undefined), true);
  assert.equal(isNotNeeded({ ...zoom, intent: 'not_needed' }, { connect_zoom: false }), false);
  assert.equal(isNotNeeded(zoom, { connect_zoom: true }), true);
  assert.equal(isNotNeeded(zoom, {}), false);
});

test('only unconnected connection steps can be left out', () => {
  assert.equal(isNotNeeded({ ...zoom, done: true }, { connect_zoom: true }), false);
  assert.equal(isNotNeeded({ key: 'branding', done: false }, { branding: true }), false);
});

test('steps not needed do not stop setup reaching 100%', () => {
  assert.deepEqual(setupProgress([{ done: true }, { done: false, notNeeded: true }, { done: false, tracked: false }]), { done: 1, total: 1 });
});
