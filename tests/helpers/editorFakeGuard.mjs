import { test as base, expect } from "@playwright/test";

/*
 * Shared guard for the isolated event-editor specs. Their fakes answer most
 * things with an empty result, so a fake that falls behind the app would
 * otherwise go unnoticed. Every call the editors make must be declared here:
 * an undeclared one fails the test and is named in the failure.
 *
 * When this fails after an app change, make sure the spec's fake returns the
 * shape the app now expects, then add the call to the matching list.
 */
const KNOWN = {
  entities: [
    "Booking.filter",
    "CommunicationCategory.list",
    "ComplexEvent.create",
    "ComplexEvent.get",
    "ComplexEvent.list",
    "ComplexEvent.update",
    "ComplexEventTicketClass.list",
    "ComplexEventTicketClass.update",
    "ComplexEventTrack.list",
    "EmailTemplate.list",
    "Event.create",
    "Event.get",
    "Event.update",
    "EventAgendaItem.list",
    "EventCostLine.list",
    "EventSponsor.listAll",
    "EventSponsorAssignment.create",
    "EventSponsorAssignment.listAll",
    "EventSurveyAssignment.filter",
    "Form.filter",
    "Form.list",
    "MemberGroup.get",
    "MemberGroup.list",
    "Program.list",
    "ResourceCategory.list",
    "Role.list",
    "Speaker.list",
    "SystemSettings.list",
  ],
  functions: [],
  integrations: [],
  requests: [
    "GET /api/admin/event-cpd-badge-replay",
    "GET /api/admin/event-cpd-badge-rules",
    "GET /api/admin/event-cpd-certificate-rules",
    "GET /api/admin/event-cpd-points-rules",
    "GET /api/admin/event-registration-communication",
    "GET /api/admin/speaker-award-grants",
    "GET /api/auth/me",
    "GET /api/badge-templates",
    "GET /api/complex-event-sessions",
    "GET /api/event-announcements",
    "GET /api/event-emails/:id",
    "GET /api/event-emails/:id/stats",
    "GET /api/events/budget-revenue",
    "GET /api/events/ticket-members",
    "GET /api/functions/get-current-tenant",
    "GET /api/print-stations",
    "GET /api/public/check-event-slug",
    "GET /api/public/system-settings",
    "GET /api/reports/attendee-cpd-certificate",
    "GET /api/tenant/package-access",
    "GET /api/zoom/meetings",
    "GET /api/zoom/users",
    "GET /api/zoom/webinars",
    "POST /api/admin/speaker-awards/reconcile",
    "POST /api/events/check-clashes",
    "POST /api/reports/attendee-cpd-certificate",
    "PUT /api/admin/event-cpd-badge-rules",
    "PUT /api/admin/event-cpd-certificate-rules",
    "PUT /api/admin/event-cpd-points-rules",
    "PUT /api/admin/event-registration-communication",
  ],
};

const PREFIX = "[fake-gap] ";

// Runs in the page, before the fixture bundle.
function installGuard({ known, prefix }) {
  const gap = what => console.error(prefix + what);
  const declared = (list, key, label) => { if (!known[list].includes(key)) gap(`${label}: ${key}`); };
  // Reading a member the fake does not have is a gap in itself.
  const strict = (target, path, wrap) => new Proxy({}, {
    get(_, key) {
      if (typeof key !== "string" || key === "then") return undefined;
      const value = target[key];
      if (value === undefined) { gap(`fake has no ${path}.${key}`); return undefined; }
      return wrap(value, key);
    },
  });
  const call = (list, label, name, fn) => (...args) => { declared(list, name, label); return fn(...args); };

  window.__guardFakes = () => {
    const realFetch = window.fetch;
    window.fetch = (input, options) => {
      const url = new URL(String(input?.url ?? input), location.href);
      const method = (options?.method || input?.method || "GET").toUpperCase();
      // Event ids in paths are the fixtures' own, so they are not part of the route.
      const route = url.pathname.replace(/^\/api\/event-emails\/[^/]+/, "/api/event-emails/:id");
      declared("requests", `${method} ${route}`, "undeclared request");
      return realFetch(input, options);
    };
  };

  window.__guardBase44 = base44 => strict(base44, "base44", (section, sectionName) => {
    if (sectionName === "entities") {
      return strict(section, "entities", (entity, name) => strict(entity, name, (fn, method) =>
        call("entities", "undeclared entity call", `${name}.${method}`, fn)));
    }
    if (sectionName === "functions") {
      return strict(section, "functions", fn => (name, ...args) => {
        declared("functions", name, "undeclared function");
        return fn(name, ...args);
      });
    }
    if (sectionName === "integrations") {
      return strict(section, "integrations", (group, groupName) => strict(group, groupName, (fn, method) =>
        call("integrations", "undeclared integration", `${groupName}.${method}`, fn)));
    }
    gap(`undeclared client section: ${sectionName}`);
    return section;
  });
}

export const test = base.extend({
  fakeGuard: [async ({ page }, use) => {
    const problems = new Set();
    page.on("console", message => {
      if (message.text().startsWith(PREFIX)) problems.add(message.text().slice(PREFIX.length));
    });
    page.on("pageerror", error => problems.add(`page error: ${error.message}`));
    await page.addInitScript(installGuard, { known: KNOWN, prefix: PREFIX });
    await use();
    expect([...problems].sort(), "The editor fakes are behind the app (see tests/helpers/editorFakeGuard.mjs)").toEqual([]);
  }, { auto: true }],
});

export { expect };
