import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { mobileSurveyRequest } from './mobileSurveyBridge.js';

test('mobile survey bridge keeps authentication native and only bridges the selected questionnaire', async () => {
  const dom = new JSDOM('', { url: 'https://app.example.invalid/survey/selected-token?mobileSurvey=1&tenant=example' });
  const oldWindow = globalThis.window, oldDocument = globalThis.document;
  globalThis.window = dom.window; globalThis.document = dom.window.document;
  const sent = [];
  dom.window.ReactNativeWebView = { postMessage(message) { sent.push(JSON.parse(message)); } };
  const reply = (message, status, body, target = dom.window) => target.dispatchEvent(
    new dom.window.MessageEvent('message', { data: JSON.stringify({
      type: 'iconn:survey-response', requestId: message.requestId, status, body,
    }) }));
  try {
    assert.equal(mobileSurveyRequest('/api/public/event?id=event'), null);
    assert.equal(mobileSurveyRequest('/api/public/survey-assignment/other-token'), null);
    assert.equal(mobileSurveyRequest('https://other.example.invalid/api/public/survey-assignment/selected-token'), null);
    const read = mobileSurveyRequest('/api/public/survey-assignment/selected-token');
    assert.equal(sent[0].method, 'GET');
    assert.doesNotMatch(JSON.stringify(sent[0]), /authorization|bearer|credentials/i);
    reply(sent[0], 200, { form: { id: 'form' }, session_feedback: { canAnswer: false } });
    assert.deepEqual(await read, { form: { id: 'form' }, session_feedback: { canAnswer: false } });
    const submit = mobileSurveyRequest('/api/public/form-submission', { method: 'POST',
      body: JSON.stringify({ assignment_token: 'selected-token', form_id: 'form', submission_data: { score: 4 } }) });
    assert.equal(sent[1].body.assignment_token, 'selected-token');
    reply(sent[1], 403, { error: 'Session has not ended', code: 'SESSION_NOT_ENDED' }, dom.window.document);
    await assert.rejects(submit, { status: 403, code: 'SESSION_NOT_ENDED' });
    await assert.rejects(mobileSurveyRequest('/api/public/form-submission', { method: 'POST',
      body: JSON.stringify({ assignment_token: 'other-token' }) }), /context changed/);
    dom.reconfigure({ url: 'https://app.example.invalid/survey/selected-token' });
    assert.equal(mobileSurveyRequest('/api/public/survey-assignment/selected-token'), null);
  } finally {
    dom.window.close(); globalThis.window = oldWindow; globalThis.document = oldDocument;
  }
});
