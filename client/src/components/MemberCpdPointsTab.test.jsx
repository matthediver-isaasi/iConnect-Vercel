import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";

const dom = new JSDOM("<!doctype html><html><body></body></html>");
globalThis.window = dom.window;
globalThis.document = dom.window.document;
Object.defineProperty(globalThis, "navigator", { value: dom.window.navigator, configurable: true, writable: true });

const React = (await import("react")).default;
globalThis.React = React;
const { renderToStaticMarkup } = await import("react-dom/server");
const { MemberCpdPointsHistoryView } = await import("./MemberCpdPointsTab.jsx");
const { default: MemberCpdPointsTab } = await import("./MemberCpdPointsTab.jsx");
const { createRoot } = await import("react-dom/client");
const { act } = React;
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { MemoryRouter, Routes, Route } = await import("react-router-dom");
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
for (const key of ["HTMLElement", "HTMLInputElement", "Element", "Node", "NodeFilter", "DocumentFragment", "MutationObserver", "CustomEvent", "Event"]) {
  globalThis[key] = dom.window[key];
}
globalThis.getComputedStyle = dom.window.getComputedStyle;

test("Activity retains member since and timeline but no CPD; dedicated tab keeps permission readiness", () => {
  const source = readFileSync(new URL("../pages/MemberDetail.jsx", import.meta.url), "utf8");
  const activity = source.split('<TabsContent value="activity"')[1].split("</TabsContent>")[0];
  assert.match(activity, /text-member-created-date/);
  assert.match(activity, /MemberActivityTimeline/);
  assert.doesNotMatch(activity, /Cpd|cpd|CPD/);
  const cpd = source.split('<TabsContent value="cpd-points"')[1].split("</TabsContent>")[0];
  assert.match(cpd, /enabled=\{isAccessReady && activeTab === 'cpd-points'\}/);
  assert.match(cpd, /canCorrect=\{isAccessReady && isFeatureExcluded && !isFeatureExcluded\('cpd.points-corrections'\)\}/);
   assert.match(cpd, /preferences=\{balancesPreference\}/);
  assert.doesNotMatch(cpd, /cpd\.member_cpd/);
});

async function mountTab(run) {
  const client = new QueryClient({ defaultOptions: {
    queries: { retry: false, gcTime: 0 },
    mutations: { retry: false, gcTime: 0 },
  } });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const originalFetch = globalThis.fetch;
  const render = async (props = {}) => {
    const { route, ...tabProps } = props;
    const tab = <MemberCpdPointsTab memberId="member" {...tabProps} />;
    await act(async () => root.render(
      <QueryClientProvider client={client}>
        {route ? <MemoryRouter initialEntries={[route]}><Routes>
          <Route path="/members/:id" element={tab} /><Route path="/my-cpd" element={tab} />
        </Routes></MemoryRouter> : tab}
      </QueryClientProvider>,
    ));
    await settle();
  };
  try { await run({ render, client, container }); }
  finally {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
    globalThis.fetch = originalFetch;
  }
}
async function settle() {
  for (let i = 0; i < 4; i++) await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
}
function button(text) {
  return [...document.querySelectorAll("button")].find(el => el.textContent.trim() === text);
}
async function click(text) {
  assert.ok(button(text), `Missing button: ${text}`);
  await act(async () => button(text).click());
  await settle();
}
async function fill(id, value) {
  const input = document.getElementById(id);
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value").set.call(input, value);
    input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    input.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  });
}
const award = { id: "award", entry_kind: "event_award", points_value: 5, event_name: "Conference" };
const json = (data, ok = true) => ({ ok, json: async () => data });

test("manual awards are gated to permitted matching member-detail routes, not self-service", async () => {
  for (const props of [
    { route: "/my-cpd", canCorrect: true },
    { route: "/members/another-member", canCorrect: true },
    { route: "/members/member", canCorrect: false },
    { route: "/members/member", canCorrect: true, enabled: false },
  ]) await mountTab(async ({ render }) => {
    globalThis.fetch = async () => json({ balance: 0, items: [], entries: [] });
    await render(props);
    assert.equal(button("Award manual CPD"), undefined);
  });
  await mountTab(async ({ render }) => {
    const calls = [];
    let failOptions = true;
    globalThis.fetch = async url => {
      calls.push(url);
      if (url.includes("manual-cpd-awards")) {
        if (failOptions) return json({ error: "Templates unavailable" }, false);
        return json({ templates: [], member: { name: "Nadia Mills", email: "nadia@example.test" } });
      }
      return json({ balance: 0, items: [], entries: [] });
    };
    await render({ route: "/members/member", canCorrect: true });
    assert.ok(button("Award manual CPD"));
    assert.equal(calls.filter(url => url.includes("manual-cpd-awards")).length, 0);
    await click("Award manual CPD");
    assert.match(document.body.textContent, /Templates unavailable/);
    failOptions = false;
    await click("Retry templates");
    assert.match(document.body.textContent, /Nadia Mills/);
    assert.match(document.body.textContent, /No certificate templates are available/);
    assert.equal(button("Award CPD").disabled, true);
    await click("Cancel");
  });
});

test("manual awards have a distinct history label and participate in certificate eligibility", async () => {
  await mountTab(async ({ render, container }) => {
    let certificateRequest = "";
    globalThis.fetch = async url => {
      if (url.includes("cpd-certificate")) {
        certificateRequest = url;
        return json({ certificates: { "manual-ledger": { available: true } } });
      }
      return json({ balance: 2.75, total: 1, items: [{
        id: "manual-ledger", entry_kind: "manual_award", activity_title: "Clinical review workshop",
        points_value: "2.75", evidence_date: "2026-05-21",
      }] });
    };
    await render({ certificates: true });
    assert.match(container.textContent, /Manual award/);
    assert.match(container.textContent, /Clinical review workshop/);
    assert.match(certificateRequest, /ledger_entry_ids=manual-ledger/);
    assert.ok(button("View certificate"));
  });
});

test("manual award dialog locks ambiguous retries, refreshes ledger queries and retains email retry after save", async () => {
  await mountTab(async ({ render }) => {
    const posts = [];
    let historyReads = 0;
    let correctionReads = 0;
    globalThis.fetch = async (url, options = {}) => {
      if (url.includes("manual-cpd-awards") && options.method !== "POST") return json({
        templates: [{ id: "template-7", name: "Professional development certificate" }],
        member: { id: "member", name: "Nadia Mills", email: "nadia@example.test" },
      });
      if (options.method === "POST") {
        const body = JSON.parse(options.body);
        posts.push(body);
        if (body.action === "award") {
          if (posts.length === 1) throw new TypeError("Response lost");
          return json({ entry: { id: "manual-ledger" }, email_status: "not_sent" });
        }
        return json({ status: posts.filter(post => post.action === "email").length === 1 ? "failed" : "sent" });
      }
      if (url.includes("/api/admin/member-cpd-points")) {
        correctionReads++;
        return json({ entries: [] });
      }
      historyReads++;
      return json({ items: [], balance: 0 });
    };
    await render({ route: "/members/member", canCorrect: true });
    await click("Award manual CPD");
    const trigger = document.getElementById("manual-cpd-template");
    if (!HTMLElement.prototype.scrollIntoView) HTMLElement.prototype.scrollIntoView = () => {};
    await act(async () => trigger.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    await settle();
    const option = document.querySelector('[role="option"]');
    assert.ok(option);
    await act(async () => option.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    await settle();
    await fill("manual-cpd-title", "Clinical review workshop");
    await fill("manual-cpd-points", "2.75");
    await fill("manual-cpd-date", "2026-05-21");
    assert.equal(button("Award CPD").disabled, false);
    await click("Award CPD");
    assert.match(document.body.textContent, /This award may already exist/);
    assert.equal(document.getElementById("manual-cpd-title").disabled, true);
    assert.equal(button("Cancel").disabled, true);
    await click("Retry award request");
    assert.deepEqual(posts[0], posts[1]);
    assert.match(document.body.textContent, /Manual CPD award saved/);
    assert.ok(historyReads >= 2);
    assert.ok(correctionReads >= 2);
    await click("Email certificate");
    assert.match(document.body.textContent, /award is saved, but the certificate email failed/);
    await click("Close");
    await click("View saved manual CPD award");
    await click("Retry certificate email");
    assert.match(document.body.textContent, /Certificate email sent/);
    assert.equal(posts.filter(post => post.action === "award").length, 2);
    assert.deepEqual(posts[2], posts[3]);
    await click("Close");
  });
});

test("disabled tabs make no requests; viewers have history only; pagination and empty/error retry survive", async () => {
  await mountTab(async ({ render, container }) => {
    const calls = [];
    let failure = false;
    globalThis.fetch = async (url) => {
      calls.push(url);
      if (failure) return json({ error: "unavailable" }, false);
      return json({ balance: 5, total: 21, pageSize: 20, items: url.includes("page=2") ? [] : [award] });
    };
    await render({ enabled: false, canCorrect: true });
    assert.equal(calls.length, 0);
    await render();
    assert.equal(calls.length, 1);
    assert.equal(button("Adjust"), undefined);
    await click("Next");
    assert.match(container.textContent, /Page 2 of 2/);
    assert.match(container.textContent, /No CPD points recorded yet/);
    failure = true;
    await click("Previous");
    assert.match(container.textContent, /Couldn't load CPD points history/);
    failure = false;
    await click("Try again");
    assert.match(container.textContent, /Conference/);
    await render({ enabled: false });
    const count = calls.length;
    await settle();
    assert.equal(calls.length, count);
    assert.ok(calls.every(url => !url.includes("/admin/")));
  });
});

test("corrections preserve reason validation and retry key, refreshing both caches and reversal eligibility", async () => {
  await mountTab(async ({ render, container }) => {
    const posts = [];
    let balance = 5;
    let failPost = true;
    let entries = [award];
    let historyReads = 0;
    let correctionReads = 0;
    globalThis.fetch = async (url, options) => {
      if (options?.method === "POST") {
        const payload = JSON.parse(options.body);
        posts.push(payload);
        if (failPost) return json({ error: "Retry this correction" }, false);
        balance = payload.action === "adjust" ? 7 : 2;
        if (payload.action === "reverse") entries = [award, { id: "rev", reversal_of: "award", entry_kind: "reversal" }];
        return json({ ok: true });
      }
      if (url.includes("/admin/")) {
        correctionReads++;
        return json({ entries });
      }
      historyReads++;
      return json({ balance, total: 1, items: [{ ...award, is_reversed: entries.length > 1 }] });
    };
    await render({ canCorrect: true });
    assert.equal(container.querySelectorAll('[data-testid="member-cpd-points-balance"]').length, 1);
    assert.equal(container.querySelector('[data-testid="cpd-points-total"]'), null);
    await click("Adjust");
    assert.equal(button("Record correction").disabled, true);
    await fill("cpd-adjustment", "2");
    await fill("cpd-reason", "   ");
    assert.equal(button("Record correction").disabled, true);
    await fill("cpd-reason", "Correct attendance evidence");
    await click("Record correction");
    assert.equal(posts.length, 1);
    failPost = false;
    await click("Record correction");
    assert.deepEqual(posts[0], posts[1]);
    assert.ok(posts[0].correction_key);
    assert.equal(container.querySelector('[data-testid="member-cpd-points-balance"]').textContent, "7");
    assert.ok(historyReads >= 2 && correctionReads >= 2);
    await click("Reverse");
    await fill("cpd-reason", "Incorrect award");
    await click("Record correction");
    assert.equal(posts[2].action, "reverse");
    assert.equal(posts[2].ledger_entry_id, "award");
    assert.equal(container.querySelector('[data-testid="member-cpd-points-balance"]').textContent, "2");
    assert.equal(button("Reversed").disabled, true);
  });
});

test("history loading and correction lookup failures keep controls unavailable without hiding history", async () => {
  await mountTab(async ({ render, container }) => {
    let resolveHistory;
    globalThis.fetch = async (url) => {
      if (url.includes("/admin/")) return json({ error: "Permission denied" }, false);
      return new Promise(resolve => { resolveHistory = resolve; });
    };
    await render({ canCorrect: true });
    assert.ok(container.querySelector('[aria-label="Loading CPD points history"]'));
    await act(async () => resolveHistory(json({ balance: 5, total: 1, items: [award] })));
    await settle();
    assert.match(container.textContent, /Conference/);
    assert.match(container.textContent, /Could not load correction controls: Permission denied/);
    assert.equal(button("Adjust"), undefined);
    assert.equal(button("Reverse"), undefined);
  });
});

test("older paginated awards remain correctable and recent corrections retain admin audit details", async () => {
  await mountTab(async ({ render, container }) => {
    globalThis.fetch = async (url) => json(url.includes("/admin/") ? {
      entries: [{ id: "adjust", entry_kind: "manual_adjustment", points_value: 2,
        created_at: "2026-09-25T12:00:00Z", reason: "Old award corrected today", created_by: "admin-actor" }],
    } : { balance: 7, total: 1, items: [{ ...award, evidence_date: "2020-01-01" }] });
    await render({ canCorrect: true });
    assert.ok(button("Adjust"));
    assert.ok(button("Reverse"));
    assert.match(container.textContent, /Old award corrected today/);
    assert.match(container.textContent, /Recorded:/);
    assert.match(container.textContent, /Actor: admin-actor/);
    await click("Adjust");
    assert.ok(document.getElementById("cpd-reason"));
  });
});

test("renders signed balance, reversal states, snapshot fields and pagination", () => {
  const html = renderToStaticMarkup(
    <MemberCpdPointsHistoryView
      page={1}
      setPage={() => {}}
      data={{
        balance: "3.5",
        total: 21,
        pageSize: 20,
        items: [
          {
            id: "award",
            entry_kind: "event_award",
            points_value: "5",
            event_name: "Snapshotted conference",
            ticket_name_snapshot: "Member ticket",
            award_trigger: "attendance",
            evidence_date: "2026-09-01T10:00:00Z",
            is_reversed: true,
          },
          {
            id: "reversal",
            entry_kind: "reversal",
            points_value: "-1.5",
            event_name: "Historical activity",
            activity_description: "Imported evidence",
            evidence_date: "2025-05-01",
          },
        ],
      }}
    />,
  );
  assert.match(html, /3\.5/);
  assert.match(html, /Snapshotted conference/);
  assert.match(html, /Member ticket/);
  assert.match(html, /Attendance/);
  assert.match(html, /Reversed/);
  assert.match(html, /Historical activity/);
  assert.match(html, /Imported evidence/);
  assert.match(html, /Reversal/);
  assert.match(html, /Page 1 of 2/);
  assert.match(html, />Next</);
});

test("certificate-enabled history opts into bounded metadata independently of corrections; disabled tabs do not", async () => {
  await mountTab(async ({ render, container }) => {
    const calls = [];
    globalThis.fetch = async url => {
      calls.push(url);
      if (url.includes("cpd-certificate")) return json({ certificates: {
        award: { available: true, filename: "conference.pdf" },
        import: { available: true, filename: "historic.pdf" },
        missing: { available: false, reason: "No certificate configured", retryable: false },
      } });
      return json({ balance: 5, total: 4, items: [
        award, { ...award, id: "missing" }, { ...award, id: "reversed", is_reversed: true },
        { ...award, id: "import", entry_kind: "imported_award" },
      ] });
    };
    await render({ enabled: false, certificates: true });
    assert.equal(calls.length, 0);
    await render({ enabled: true });
    assert.equal(calls.filter(url => url.includes("cpd-certificate")).length, 0);
    await render({ enabled: true, certificates: true });
    const metadata = calls.filter(url => url.includes("cpd-certificate"));
    assert.equal(metadata.length, 1);
    assert.match(metadata[0], /ledger_entry_ids=award,missing/);
    assert.match(metadata[0], /,import/);
    assert.doesNotMatch(metadata[0], /reversed/);
    assert.equal(container.querySelectorAll("button").length >= 2, true);
    assert.match(container.textContent, /No certificate configured/);
    assert.equal([...container.querySelectorAll("button")].filter(el => el.textContent.includes("View certificate")).length, 2);
  });
});

test("certificate lookup failure and retryable unavailability never expose an unverified PDF", async () => {
  await mountTab(async ({ render, container }) => {
    let attempt = 0;
    globalThis.fetch = async url => {
      if (url.includes("ledger_entry_ids=")) {
        attempt++;
        if (attempt === 1) return json({ error: "Certificate service unavailable" }, false);
        return json({ certificates: { award: { available: false, reason: "Evidence pending", retryable: true } } });
      }
      if (url.includes("ledger_entry_id=")) assert.fail("Unavailable certificates must not fetch a PDF");
      return json({ balance: 5, total: 1, items: [award] });
    };
    await render({ certificates: true });
    assert.match(container.textContent, /Could not check certificates/);
    assert.equal(button("View certificate"), undefined);
    await click("Retry certificates");
    assert.match(container.textContent, /Evidence pending/);
    assert.equal(button("View certificate"), undefined);
    await click("Retry certificates");
    assert.equal(attempt, 3);
  });
});

test("switching selected members aborts an open PDF and never reuses their certificate metadata", async () => {
  await mountTab(async ({ render, container }) => {
    const calls = [];
    let resolvePdf;
    let pdfSignal;
    globalThis.fetch = async (url, options) => {
      calls.push(url);
      assert.ok(!url.includes("/admin/"), "certificate viewing must not query corrections");
      if (url.includes("ledger_entry_id=")) {
        pdfSignal = options.signal;
        return new Promise(resolve => { resolvePdf = resolve; });
      }
      if (url.includes("ledger_entry_ids=")) return json({ certificates: {
        award: { available: true, filename: "first-member.pdf" },
        second: { available: false, reason: "No certificate configured" },
      } });
      return json({ balance: 5, total: 1, items: [
        url.includes("/second-member/") ? { ...award, id: "second", event_name: "Second member event" } : award,
      ] });
    };
    await render({ certificates: true, canCorrect: false });
    await click("View certificate");
    assert.match(document.body.textContent, /Loading certificate/);
    await render({ memberId: "second-member", certificates: true, canCorrect: false });
    assert.equal(pdfSignal.aborted, true);
    assert.equal(document.querySelector('[role="dialog"]'), null);
    assert.match(container.textContent, /Second member event/);
    assert.equal(button("View certificate"), undefined);
    assert.ok(calls.some(url => url.includes("/second-member/cpd-certificate?ledger_entry_ids=second")));
    assert.ok(!calls.some(url => url.includes("/second-member/cpd-certificate?ledger_entry_ids=award")));
    await act(async () => resolvePdf(new Response("%PDF-1.7", {
      headers: { "Content-Type": "application/pdf" },
    })));
    await settle();
    assert.equal(document.querySelector('[role="dialog"]'), null);
  });
});

test("PDF preview uses canvases, download uses authoritative ID, revokes temporary URL and reports retryable errors", async () => {
  await mountTab(async ({ render, container }) => {
    const oldCreate = URL.createObjectURL;
    const oldRevoke = URL.revokeObjectURL;
    const oldClick = dom.window.HTMLAnchorElement.prototype.click;
    const oldContext = dom.window.HTMLCanvasElement.prototype.getContext;
    const created = [];
    const revoked = [];
    const downloads = [];
    let pdfFails = true;
    let pdfReads = 0;
    URL.createObjectURL = blob => { created.push(blob); return "blob:member-pdf"; };
    URL.revokeObjectURL = url => revoked.push(url);
    dom.window.HTMLAnchorElement.prototype.click = function () { downloads.push({ href: this.href, filename: this.download }); };
    dom.window.HTMLCanvasElement.prototype.getContext = () => ({});
    const engine = { getDocument: ({ data }) => ({
      promise: Promise.resolve({ numPages: 1, getPage: async () => ({
        getViewport: () => ({ width: 200, height: 100 }),
        render: () => ({ promise: Promise.resolve(), cancel() {} }),
      }) }),
      destroy() {},
    }) };
    globalThis.fetch = async (url, options) => {
      if (url.includes("ledger_entry_id=")) {
        assert.equal(options.credentials, "include");
        assert.match(url, /ledger_entry_id=award&format=pdf/);
        pdfReads++;
        if (pdfFails) return json({ error: "Try again later" }, false);
        return new Response(new Blob(["%PDF-1.7"], { type: "application/pdf" }), { headers: { "Content-Type": "application/pdf" } });
      }
      if (url.includes("ledger_entry_ids=")) return json({ certificates: { award: { available: true, filename: "conference.pdf" } } });
      return json({ balance: 5, total: 1, items: [award] });
    };
    try {
      await render({ certificates: true, pdfEngine: engine });
      await click("View certificate");
      assert.match(document.body.textContent, /Try again later/);
      pdfFails = false;
      await click("Retry PDF");
      assert.equal(document.querySelectorAll('[data-testid="certificate-canvas-preview"] canvas').length, 1);
      assert.equal(document.querySelector("iframe"), null);
      await click("Download PDF");
      assert.equal(downloads[0].filename, "conference.pdf");
      assert.equal(created.length, 1);
      assert.equal(pdfReads, 3);
      await click("Close");
      assert.equal(document.querySelectorAll('[data-testid="certificate-canvas-preview"] canvas').length, 0);
      assert.ok(container.textContent.includes("Conference"));
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 1100)); });
      assert.deepEqual(revoked, ["blob:member-pdf"]);
    } finally {
      URL.createObjectURL = oldCreate;
      URL.revokeObjectURL = oldRevoke;
      dom.window.HTMLAnchorElement.prototype.click = oldClick;
      dom.window.HTMLCanvasElement.prototype.getContext = oldContext;
    }
  });
});