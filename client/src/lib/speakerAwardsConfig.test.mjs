import test from 'node:test';
import assert from 'node:assert/strict';
import {
  configToFormState,
  formStateToConfig,
  resolveSpeakerAwardFormValue,
} from './speakerAwardsConfig.js';

test('configuration round-trips defaults, overrides, exclusions and stored timestamps', () => {
  const form = configToFormState({
    enabled: true,
    default: { voucher_value: 100, voucher_expiry: '2027-01-31T12:00:00Z', badge_id: 'b1', certificate_template_id: 'c1' },
    overrides: {
      s1: { voucher_value: 50, voucher_expiry: '2027-02-01', badge_id: 'b2', certificate_template_id: 'c2' },
      s2: { excluded: true },
      s3: { certificate_template_id: null },
    },
  });
  assert.equal(form.default.voucher_value, '100');
  assert.equal(form.default.voucher_expiry, '2027-01-31');
  assert.deepEqual(form.overrides.s2, { excluded: true });
  assert.deepEqual(formStateToConfig(form), {
    enabled: true,
    badge_timing: 'event_start',
    voucher_timing: 'event_start',
    certificate_timing: 'event_start',
    default: { voucher_value: 100, voucher_expiry: '2027-01-31', badge_id: 'b1', certificate_template_id: 'c1' },
    overrides: {
      s1: { voucher_value: 50, voucher_expiry: '2027-02-01', badge_id: 'b2', certificate_template_id: 'c2' },
      s2: { excluded: true },
      s3: { voucher_value: null, voucher_expiry: null, badge_id: null, certificate_template_id: null },
    },
  });
});

test('badge timing defaults old configurations to event start and persists on-assignment', () => {
  assert.equal(configToFormState({ enabled: true }).badge_timing, 'event_start');
  const state = configToFormState({ enabled: true, badge_timing: 'on_assignment', default: {} });
  assert.equal(formStateToConfig(state).badge_timing, 'on_assignment');
  assert.equal(configToFormState({ enabled: true, badge_timing: 'immediate' }).badge_timing, 'on_assignment');
});

test('all nine timing combinations and legacy end aliases round-trip independently', () => {
  for (const badge_timing of ['on_assignment','event_start','event_end']) {
    for (const voucher_timing of ['on_assignment','event_start','event_end']) {
      const saved = formStateToConfig(configToFormState({ enabled: true, badge_timing, voucher_timing }));
      assert.equal(saved.badge_timing, badge_timing);
      assert.equal(saved.voucher_timing, voucher_timing);
    }
  }
  for (const alias of ['end','at_end','on_end']) {
    const form = configToFormState({ enabled: true, badge_timing: alias, voucher_timing: alias });
    assert.equal(form.badge_timing, 'event_end');
    assert.equal(form.voucher_timing, 'event_end');
  }
  assert.equal(configToFormState({ enabled: true, badge_timing: 'on_assignment' }).voucher_timing, 'event_start');
});

test('empty config defaults all three timings to event_start and preserves certificate_timing round-trip', () => {
  assert.equal(configToFormState({ enabled: true }).certificate_timing, 'event_start');
  for (const certificate_timing of ['on_assignment', 'event_start', 'event_end']) {
    const saved = formStateToConfig(configToFormState({ enabled: true, certificate_timing }));
    assert.equal(saved.certificate_timing, certificate_timing);
  }
  assert.equal(configToFormState({ enabled: true, certificate_timing: 'at_end' }).certificate_timing, 'event_end');
  assert.equal(configToFormState({ enabled: true, badge_timing: 'on_assignment' }).certificate_timing, 'event_start');
});

test('disabled configuration persists as null and empty overrides are omitted', () => {
  assert.equal(formStateToConfig(configToFormState(null)), null);
  const state = configToFormState({ enabled: true, default: {}, overrides: { s1: {} } });
  assert.deepEqual(formStateToConfig(state).overrides, {});
});

test('certificate-only awards and explicit opt-out survive serialization', () => {
  const state = configToFormState({
    enabled: true,
    default: { certificate_template_id: 'c1' },
    overrides: { inherit: {}, none: { certificate_template_id: null }, other: { certificate_template_id: 'c2' } },
  });
  const saved = formStateToConfig(state);
  assert.equal(saved.default.certificate_template_id, 'c1');
  assert.deepEqual(saved.overrides.inherit, undefined);
  assert.equal(saved.overrides.none.certificate_template_id, null);
  assert.equal(resolveSpeakerAwardFormValue(state, 'none').certificate_template_id, null);
  assert.equal(resolveSpeakerAwardFormValue(state, 'inherit').certificate_template_id, 'c1');
  assert.equal(resolveSpeakerAwardFormValue(state, 'other').certificate_template_id, 'c2');
});

test('override values take precedence while blank fields inherit defaults', () => {
  const state = configToFormState({
    enabled: true,
    default: { voucher_value: 100, voucher_expiry: '2027-01-31', badge_id: 'b1' },
    overrides: { s1: { voucher_value: 50 }, s2: { excluded: true } },
  });
  assert.deepEqual(resolveSpeakerAwardFormValue(state, 's1'), {
    voucher_value: '50', voucher_expiry: '2027-01-31', badge_id: 'b1', certificate_template_id: null,
  });
  assert.deepEqual(resolveSpeakerAwardFormValue(state, 's2'), { excluded: true });
});