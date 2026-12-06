import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SessionSurveyNotice, SessionSurveyAnswerBoundary } from "./SessionSurveyState";

test("read-only feedback disables native and custom controls without disabling pagination", () => {
  const html = renderToStaticMarkup(<>
    <SessionSurveyNotice feedback={{ message: "Feedback opens after this session finishes." }} />
    <SessionSurveyAnswerBoundary readOnly>
      <input name="score" /><button type="button">Custom control</button>
    </SessionSurveyAnswerBoundary>
    <button type="button">Next page</button>
  </>);
  assert.match(html, /role="status"/);
  assert.match(html, /fieldset disabled="" inert="" aria-disabled="true"/);
  assert.match(html, /<\/fieldset><button type="button">Next page/);
  const unlocked = renderToStaticMarkup(<SessionSurveyAnswerBoundary readOnly={false}><input /></SessionSurveyAnswerBoundary>);
  assert.doesNotMatch(unlocked, /disabled|inert/);
});
