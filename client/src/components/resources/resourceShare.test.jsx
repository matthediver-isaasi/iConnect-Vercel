// Resource sharing platforms: links, private-resource protection, defaults and
// the empty selection.
// Run: node --import tsx --test client/src/components/resources/resourceShare.test.jsx
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  RESOURCE_SHARE_PLATFORMS,
  getEnabledSharePlatforms,
  resolveResourceShareUrl,
} from "../../lib/resourceSharePlatforms.js";

const { JSDOM } = await import("jsdom");
const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost/" });
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.localStorage = dom.window.localStorage;
globalThis.navigator ??= dom.window.navigator;
const { default: ResourceCard } = await import("./ResourceCard.jsx");

const URL_IN = "https://example.com/a b?x=1&y=2#z";
const TITLE = "Fish & Chips: 100% #1?";
const share = { url: URL_IN, title: TITLE, description: "Salt & vinegar" };

test("every platform link carries the URL (and title where accepted) correctly encoded", () => {
  const expected = {
    x: ["https://twitter.com/intent/tweet", { url: URL_IN, text: TITLE }],
    linkedin: ["https://www.linkedin.com/sharing/share-offsite/", { url: URL_IN }],
    facebook: ["https://www.facebook.com/sharer/sharer.php", { u: URL_IN }],
    whatsapp: ["https://wa.me/", { text: `${TITLE} ${URL_IN}` }],
    threads: ["https://www.threads.com/intent/post", { url: URL_IN, text: TITLE }],
    bluesky: ["https://bsky.app/intent/compose", { text: `${TITLE} ${URL_IN}` }],
    telegram: ["https://t.me/share/url", { url: URL_IN, text: TITLE }],
    reddit: ["https://www.reddit.com/submit", { url: URL_IN, title: TITLE }],
    email: ["mailto:", { subject: TITLE, body: `Salt & vinegar\n\n${URL_IN}` }],
  };
  const linked = RESOURCE_SHARE_PLATFORMS.filter((p) => p.href);
  assert.deepEqual(linked.map((p) => p.id).sort(), Object.keys(expected).sort());
  for (const platform of linked) {
    const link = new URL(platform.href(share));
    const [base, params] = expected[platform.id];
    assert.equal(link.href.split("?")[0], base, platform.id);
    assert.deepEqual(Object.fromEntries(link.searchParams), params, platform.id);
  }
});

test("private resources share the access-checked library link, never the target", () => {
  const protectedUrl = "https://t.example/resources?resourceId=r1";
  const target = "https://cdn.example/secret.pdf";
  for (const is_public of [false, undefined]) {
    assert.equal(
      resolveResourceShareUrl({ id: "r1", is_public, target_url: target }, "https://t.example", "https://t.example/embed"),
      protectedUrl,
    );
  }
  assert.equal(resolveResourceShareUrl({ id: "r1", is_public: true, target_url: target }, "https://t.example"), target);
  assert.equal(resolveResourceShareUrl({ id: "r1", is_public: true }, "https://t.example"), protectedUrl);
});

test("unset settings keep X, LinkedIn and Email; new platforms are opt-in", () => {
  for (const unset of [undefined, null]) {
    assert.deepEqual(getEnabledSharePlatforms(unset).map((p) => p.id), ["x", "linkedin", "email"]);
  }
  assert.deepEqual(getEnabledSharePlatforms(["reddit", "whatsapp", "instagram"]).map((p) => p.id), ["whatsapp", "reddit"]);
  assert.deepEqual(getEnabledSharePlatforms([]), []);
});

test("the stored schema allows exactly the supported platforms", () => {
  const schema = JSON.parse(readFileSync(new URL("../../../../schema/ResourceAuthorSettings.json", import.meta.url), "utf8"));
  assert.deepEqual(
    schema.properties.enabled_social_icons.items.enum,
    RESOURCE_SHARE_PLATFORMS.map((p) => p.id),
  );
});

test("no share button when nothing is enabled or the resource is private", () => {
  const render = (props, is_public = true) => renderToStaticMarkup(React.createElement(ResourceCard, {
    resource: { id: "r1", title: "T", resource_type: "download", is_public, target_url: "https://cdn.example/a.pdf" },
    isAuthenticated: false,
    ...props,
  }));
  assert.ok(render({}).includes("Share resource"));
  assert.ok(!render({ enabledSocialIcons: [] }).includes("Share resource"));
  assert.ok(!render({}, false).includes("Share resource"));
});
