import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";

import { RespondentSignInPrompt, RespondentSignInSubmitError } from "./RespondentSignInRequired.jsx";
import { surveyRequiresRespondentSignIn, surveySignInNoticePolicy } from "./SurveySignInRequiredNotice.jsx";
import {
  respondentSignInUrl,
  isRespondentSignInRequiredError,
  isRespondentEmailOrSignInRequiredError,
  respondentIdentityRequiredSubmitMessage,
  stripPublicApiErrorPrefix,
  RESPONDENT_SIGN_IN_SUBMIT_MESSAGE,
} from "../../lib/anonymousSurveySubmission.js";

test("sign-in return URL keeps the survey path and query but never the invitation fragment", () => {
  const url = respondentSignInUrl({ pathname: "/survey/abc", search: "?utm=x", hash: "#certificate_grant=secret" });
  assert.equal(url, `/login?returnTo=${encodeURIComponent("/survey/abc?utm=x")}`);
  assert.doesNotMatch(url, /certificate_grant|secret/);
});

test("only the 401 verified-respondent rejection is treated as a sign-in prompt", () => {
  assert.equal(isRespondentSignInRequiredError({ status: 401, errorData: { code: "RESPONDENT_IDENTITY_REQUIRED" } }), true);
  // Legacy dedupe without an email keeps its existing message.
  assert.equal(isRespondentSignInRequiredError({ status: 400, errorData: { code: "RESPONDENT_IDENTITY_REQUIRED" } }), false);
  assert.equal(isRespondentSignInRequiredError({ status: 401, errorData: { code: "OTHER" } }), false);
  assert.equal(isRespondentSignInRequiredError(null), false);
});

test("pre-form prompt explains sign-in and offers a sign-in button with no questions", () => {
  const html = renderToStaticMarkup(React.createElement(RespondentSignInPrompt, { eventTitle: "Annual Meeting" }));
  assert.match(html, /Sign in to complete this survey/);
  assert.match(html, /Annual Meeting/);
  assert.match(html, /data-testid="button-survey-sign-in"/);
  assert.match(html, /invitation link/);
  assert.doesNotMatch(html, /<input|<textarea/);
});

test("submit rejection warns before leaving and returns to the same survey only after confirmation", async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: "https://tenant.example.org/survey/tok?x=1#certificate_grant=abc" });
  const previous = { window: globalThis.window, document: globalThis.document, act: globalThis.IS_REACT_ACT_ENVIRONMENT };
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(dom.window.document.getElementById("root"));
  const navigations = [];
  let answer = false;
  const prompts = [];
  try {
    await act(async () => root.render(React.createElement(RespondentSignInSubmitError, {
      confirm: (message) => { prompts.push(message); return answer; },
      navigate: (url) => navigations.push(url),
    })));
    const text = dom.window.document.body.textContent;
    assert.ok(text.includes(RESPONDENT_SIGN_IN_SUBMIT_MESSAGE));
    assert.match(text, /will not be kept/);
    const button = dom.window.document.querySelector('[data-testid="button-submission-sign-in"]');
    await act(async () => button.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })));
    assert.equal(prompts.length, 1);
    assert.deepEqual(navigations, [], "declining keeps the visitor and their answers on the page");
    answer = true;
    await act(async () => button.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })));
    assert.deepEqual(navigations, [`/login?returnTo=${encodeURIComponent("/survey/tok?x=1")}`]);
  } finally {
    await act(async () => root.unmount());
    globalThis.window = previous.window;
    globalThis.document = previous.document;
    globalThis.IS_REACT_ACT_ENVIRONMENT = previous.act;
  }
});

test("admin notice follows the published snapshot, falling back to working settings before publication", () => {
  const enhancedOnce = { response_identity: "anonymous", anonymous_completion_version: 1, one_submission_per_respondent: true };
  const form = { id: "f1", survey_settings: { current_version: 2, response_identity: "identified" } };
  assert.equal(surveyRequiresRespondentSignIn(form, [{ form_id: "f1", version_number: 2, survey_settings: enhancedOnce }]), true);
  assert.equal(surveyRequiresRespondentSignIn(form, [{ form_id: "f1", version_number: 1, survey_settings: enhancedOnce }]), false);
  assert.equal(surveyRequiresRespondentSignIn({ id: "f2", survey_settings: enhancedOnce }, []), true);
  assert.equal(surveyRequiresRespondentSignIn({ id: "f3", survey_settings: { response_identity: "anonymous", anonymous_completion_version: 1 } }, []), false);
  assert.equal(surveyRequiresRespondentSignIn(undefined, []), false);
});

test("FormView shows the sign-in prompt before rendering questions and maps the submit rejection", () => {
  const source = readFileSync("client/src/pages/FormView.jsx", "utf8");
  const prompt = source.indexOf("assignmentMeta?.respondent_sign_in_required && rawForm?.__assignmentBlocked");
  const firstRenderer = source.indexOf("<FormRenderer", prompt);
  assert.ok(prompt > 0 && firstRenderer > prompt);
  assert.match(source, /if \(isRespondentSignInRequiredError\(error\)\) \{\s*setSubmissionError\(RESPONDENT_SIGN_IN_SUBMIT_MESSAGE\);/);
  assert.equal((source.match(/<RespondentSignInSubmitError/g) || []).length, 2);
});

test("visitor signed in to another organisation signs out first so login does not bounce back", async () => {
  const { signOutThenSignIn } = await import("../../lib/anonymousSurveySubmission.js");
  const calls = [];
  const removed = [];
  const navigations = [];
  const location = { pathname: "/survey/tok", search: "", hash: "#certificate_grant=abc" };
  await signOutThenSignIn({
    fetchImpl: async (url, init) => { calls.push([url, init.method, init.credentials]); return { ok: true }; },
    storage: { removeItem: key => removed.push(key) },
    navigate: url => navigations.push(url),
    location,
  });
  assert.deepEqual(calls, [["/api/auth/logout", "POST", "include"]]);
  assert.deepEqual(removed, ["agcas_member", "agcas_organization"]);
  assert.deepEqual(navigations, [`/login?returnTo=${encodeURIComponent("/survey/tok")}`]);

  // Fails closed: a failed sign-out never navigates into the login redirect loop.
  const stuck = [];
  await assert.rejects(signOutThenSignIn({
    fetchImpl: async () => ({ ok: false }), storage: null, navigate: url => stuck.push(url), location,
  }), /Unable to sign out/);
  assert.deepEqual(stuck, []);
});

test("prompt for another organisation's session offers sign-out-and-sign-in and surfaces sign-out failure", async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: "https://tenant-b.example.org/survey/tok" });
  const previous = { window: globalThis.window, document: globalThis.document, act: globalThis.IS_REACT_ACT_ENVIRONMENT };
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(dom.window.document.getElementById("root"));
  const direct = [];
  const signOuts = [];
  let fail = true;
  try {
    await act(async () => root.render(React.createElement(RespondentSignInPrompt, {
      signedInElsewhere: true,
      navigate: url => direct.push(url),
      signOut: async ({ navigate }) => {
        signOuts.push(1);
        if (fail) throw new Error("Unable to sign out of your current account.");
        navigate("/login?returnTo=%2Fsurvey%2Ftok");
      },
    })));
    const button = dom.window.document.querySelector('[data-testid="button-survey-sign-in"]');
    assert.match(button.textContent, /Sign out and sign in/);
    assert.ok(dom.window.document.querySelector('[data-testid="text-survey-signed-in-elsewhere"]'));
    await act(async () => button.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })));
    assert.equal(signOuts.length, 1);
    assert.deepEqual(direct, []);
    assert.match(dom.window.document.body.textContent, /Unable to sign out/);
    fail = false;
    await act(async () => button.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })));
    assert.deepEqual(direct, ["/login?returnTo=%2Fsurvey%2Ftok"]);
  } finally {
    await act(async () => root.unmount());
    globalThis.window = previous.window;
    globalThis.document = previous.document;
    globalThis.IS_REACT_ACT_ENVIRONMENT = previous.act;
  }
});

test("FormView passes other-organisation sessions to every sign-in prompt", () => {
  const source = readFileSync("client/src/pages/FormView.jsx", "utf8");
  assert.match(source, /signedInElsewhere=\{!!memberInfo\}/);
  assert.equal((source.match(/<RespondentSignInSubmitError[^>]*signedInElsewhere=\{!!memberInfo\}/g) || []).length, 2);
});

test("identified sign-in prompt explains single response without claiming anonymity", () => {
  const identifiedHtml = renderToStaticMarkup(React.createElement(RespondentSignInPrompt, {
    eventTitle: "Member Feedback",
    anonymous: false,
    showInvitationHint: false,
  }));
  assert.match(identifiedHtml, /Sign in to complete this survey/);
  assert.match(identifiedHtml, /verifies your identity so only one response is recorded per person/);
  assert.doesNotMatch(identifiedHtml, /anonymous/i);
  assert.doesNotMatch(identifiedHtml, /invitation link/i);

  const anonymousHtml = renderToStaticMarkup(React.createElement(RespondentSignInPrompt, {
    eventTitle: "Anonymous Poll",
    anonymous: true,
  }));
  assert.match(anonymousHtml, /Your answers stay anonymous/);
  assert.match(anonymousHtml, /invitation link/);
});

test("submission error helpers strip raw Public API Error prefixes and guide missing identity cleanly", () => {
  assert.equal(
    stripPublicApiErrorPrefix("Public API Error (400): This survey requires an email address to prevent duplicate responses."),
    "This survey requires an email address to prevent duplicate responses."
  );
  assert.equal(stripPublicApiErrorPrefix("Network unavailable"), "Network unavailable");
  assert.equal(stripPublicApiErrorPrefix(null), "");

  assert.equal(isRespondentEmailOrSignInRequiredError({ status: 400, errorData: { code: "RESPONDENT_IDENTITY_REQUIRED" } }), true);
  assert.equal(isRespondentEmailOrSignInRequiredError({ status: 401, errorData: { code: "RESPONDENT_IDENTITY_REQUIRED" } }), false);
  assert.equal(isRespondentEmailOrSignInRequiredError({ status: 400, errorData: { code: "OTHER" } }), false);

  const withEmailIdentified = respondentIdentityRequiredSubmitMessage({ anonymous: false, hasEmailField: true });
  assert.match(withEmailIdentified, /enter your email address above or sign in/i);
  assert.doesNotMatch(withEmailIdentified, /anonymous/i);

  const withEmailAnonymous = respondentIdentityRequiredSubmitMessage({ anonymous: true, hasEmailField: true });
  assert.match(withEmailAnonymous, /enter your email address above or sign in/i);
  assert.match(withEmailAnonymous, /stay anonymous/i);

  const noEmailIdentified = respondentIdentityRequiredSubmitMessage({ anonymous: false, hasEmailField: false });
  assert.match(noEmailIdentified, /Please sign in to submit/);
  assert.doesNotMatch(noEmailIdentified, /anonymous/i);

  const customErrorHtml = renderToStaticMarkup(React.createElement(RespondentSignInSubmitError, {
    message: withEmailIdentified,
  }));
  assert.ok(customErrorHtml.includes(withEmailIdentified));
  assert.match(customErrorHtml, /data-testid="button-submission-sign-in"/);
});

test("admin notice policy covers dedupe surveys with missing or optional email fields", () => {
  const identifiedDedupe = { response_identity: "identified", one_submission_per_respondent: true };
  const noEmail = [{ id: "q1", type: "text", label: "Feedback" }];
  const optionalEmail = [...noEmail, { id: "e1", type: "email", label: "Email", required: false }];
  const requiredEmail = [...noEmail, { id: "e1", type: "email", label: "Email", required: true }];

  assert.deepEqual(
    surveySignInNoticePolicy({ id: "f1", survey_settings: identifiedDedupe, fields: noEmail }, []),
    { kind: "dedupe_without_email", anonymous: false }
  );
  assert.deepEqual(
    surveySignInNoticePolicy({ id: "f1", survey_settings: { response_identity: "anonymous_dedupe" }, fields: noEmail }, []),
    { kind: "dedupe_without_email", anonymous: true }
  );
  assert.deepEqual(
    surveySignInNoticePolicy({ id: "f1", survey_settings: identifiedDedupe, fields: optionalEmail }, []),
    { kind: "dedupe_optional_email", anonymous: false }
  );
  assert.equal(
    surveySignInNoticePolicy({ id: "f1", survey_settings: identifiedDedupe, fields: requiredEmail }, []),
    null
  );
  assert.equal(
    surveySignInNoticePolicy({ id: "f1", require_authentication: true, survey_settings: identifiedDedupe, fields: noEmail }, []),
    null
  );
  assert.equal(
    surveyRequiresRespondentSignIn({ id: "f1", survey_settings: identifiedDedupe, fields: noEmail }, []),
    true
  );
  assert.equal(
    surveyRequiresRespondentSignIn({ id: "f1", survey_settings: identifiedDedupe, fields: optionalEmail }, []),
    false
  );
});

test("FormView and FormBuilder wire direct-slug sign-in, error stripping, and admin dedupe warnings", () => {
  const formView = readFileSync("client/src/pages/FormView.jsx", "utf8");
  assert.match(formView, /rawForm\?\.respondent_sign_in_required/);
  assert.match(formView, /isRespondentEmailOrSignInRequiredError\(error\)/);
  assert.match(formView, /stripPublicApiErrorPrefix\(error\?\.message\)/);

  const formBuilder = readFileSync("client/src/pages/FormBuilder.jsx", "utf8");
  assert.match(formBuilder, /surveyDedupeAdminWarning\(/);
  assert.match(formBuilder, /data-testid="dedupe-no-email-warning"/);
  assert.match(formBuilder, /data-testid="dedupe-optional-email-warning"/);
});
