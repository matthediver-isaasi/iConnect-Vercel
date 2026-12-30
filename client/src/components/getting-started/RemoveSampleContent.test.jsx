import test from "node:test";
import assert from "node:assert/strict";
import React, { act } from "react";
import { JSDOM } from "jsdom";

const dom = new JSDOM('<div id="root"></div>', { url: "https://tenant.example.org/", pretendToBeVisual: true });
for (const key of ["window", "document", "navigator", "Node", "NodeFilter", "Element", "HTMLElement", "HTMLInputElement",
  "MutationObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame", "CustomEvent", "Event"]) {
  Object.defineProperty(globalThis, key, { value: key === "window" ? dom.window : dom.window[key], configurable: true, writable: true });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.React = React;

const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { default: RemoveSampleContent } = await import("./RemoveSampleContent.jsx");

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
const click = async (selector) => {
  await act(async () => { document.querySelector(selector).dispatchEvent(new window.MouseEvent("click", { bubbles: true })); });
  await settle();
};

test("an administrator can keep an item, then sees what removal kept and why", async () => {
  let kept = false;
  const requests = [];
  globalThis.fetch = async (_url, options = {}) => {
    requests.push([options.method || "GET", options.body]);
    if (options.method === "PATCH") kept = JSON.parse(options.body).kept;
    const body = options.method === "DELETE"
      ? { removed: { event: 1, file: 1 }, kept: [{ type: "member", name: "Alex Sample", reason: "you chose to keep it" }] }
      : { keepAvailable: true, items: [{ type: "member", id: "m1", name: "Alex Sample", kept }] };
    return { ok: true, json: async () => body };
  };
  const root = createRoot(document.getElementById("root"));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => { root.render(<QueryClientProvider client={client}><RemoveSampleContent present /></QueryClientProvider>); });
  await click('[data-testid="button-remove-sample-content"]');
  await click('[data-testid="button-keep-sample-m1"]');
  assert.deepEqual(requests.find(([method]) => method === "PATCH"), ["PATCH", JSON.stringify({ type: "member", id: "m1", kept: true })]);
  assert.equal(document.querySelector('[data-testid="button-keep-sample-m1"]').getAttribute("aria-pressed"), "true");
  await click('[data-testid="button-confirm-remove-sample"]');
  assert.match(document.body.textContent, /1 sample record was removed, with 1 sample file\./);
  assert.match(document.querySelector('[data-testid="list-sample-kept"]').textContent, /Member: Alex Sample — you chose to keep it/);
  await act(async () => root.unmount());
  client.clear();
});
