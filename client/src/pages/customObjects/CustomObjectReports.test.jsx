import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { register } from "node:module";
import { originalReport, correctedReport, objectId as bnmsObject, memberRelationship, organizationRelationship, responderField } from "../../../../scripts/lib/bnms-responder-report.mjs";

// The browser loads the real scoped stylesheet. Mounted Node tests exercise
// behavior, not CSS, and must not attempt a network or stylesheet fetch.
register(`data:text/javascript,${encodeURIComponent(`
  export async function load(url, context, nextLoad) {
    if (url.endsWith("/ReportBuilder.css")) return { format: "module", source: "", shortCircuit: true };
    return nextLoad(url, context);
  }
`)}`, import.meta.url);

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://example.test/CustomObjectsAdmin/department/reports",
});
globalThis.window = dom.window;
globalThis.document = dom.window.document;
Object.defineProperty(globalThis, "navigator", { value: dom.window.navigator, configurable: true, writable: true });
globalThis.localStorage = dom.window.localStorage;
globalThis.Node = dom.window.Node;
globalThis.Element = dom.window.Element;
globalThis.HTMLElement = dom.window.HTMLElement;
globalThis.HTMLInputElement = dom.window.HTMLInputElement;
globalThis.Event = dom.window.Event;
globalThis.CustomEvent = dom.window.CustomEvent;
globalThis.KeyboardEvent = dom.window.KeyboardEvent;
globalThis.NodeFilter = dom.window.NodeFilter;
globalThis.DocumentFragment = dom.window.DocumentFragment;
globalThis.MutationObserver = dom.window.MutationObserver;
globalThis.getComputedStyle = dom.window.getComputedStyle;
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const React = (await import("react")).default;
globalThis.React = React;
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { CustomObjectReports } = await import("./CustomObjectReports.jsx");
const { ReportRelationshipFilters } = await import("./ReportRelationshipFilters.jsx");
const { makeReportConfig } = await import("./reportHelpers.mjs");

const object = {
  id: "department",
  singular_label: "Department",
  plural_label: "Departments",
};
const definitions = [
  {
    id: "department-member",
    status: "active",
    relationship_key: "department_member",
    source_label: "Members",
    source_kind: "custom_object",
    source_custom_object_id: "department",
    target_kind: "member",
  },
  {
    id: "member-organization",
    status: "active",
    relationship_key: "member_organization",
    source_label: "Organisations",
    source_kind: "member",
    target_kind: "organization",
  },
];
const departmentMemberPath = [{
  relationship_definition_id: "department-member",
  from_side: "source",
}];
const memberOrganizationPath = [{
  relationship_definition_id: "member-organization",
  from_side: "source",
}];

const savedReports = {
  reports: [],
  activeReportId: null,
  activeReport: null,
  isSaving: false,
  setActiveReportId() {},
  async createReport(name, config) { return { id: name, name, config }; },
  async updateReport() {},
  async renameReport() {},
  async deleteReport() {},
};

async function mount(initialConfig, suppliedDefinitions = definitions, suppliedSaved = savedReports, suppliedObject = object,
  suppliedFields = [{ id: "department_name", label: "Department name", is_active: true }], linkedReportId = "",
  organizationMetadata = []) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } },
  });
  if (organizationMetadata !== null) queryClient.setQueryData(
    ["custom-object-report-organization-fields", suppliedObject.id], organizationMetadata,
  );
  // These component fixtures never contact a tenant API. Seed authorised
  // connected-object metadata explicitly, including an intentionally empty schema.
  const graph = Array.isArray(suppliedDefinitions) ? suppliedDefinitions : suppliedDefinitions?.data || [];
  graph.forEach((definition) => {
    for (const side of ["source", "target"]) {
      const id = definition[`${side}_custom_object_id`];
      if (id && id !== suppliedObject.id) queryClient.setQueryData(["custom-object-report-fields", id], []);
    }
  });
  let latest;
  const onConfigChange = (value) => { latest = value; };
  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <CustomObjectReports
           object={suppliedObject}
           fields={suppliedFields}
          definitions={suppliedDefinitions}
          canManage
          initialConfig={initialConfig}
          linkedReportId={linkedReportId}
          savedReports={suppliedSaved}
          onConfigChange={onConfigChange}
        />
      </QueryClientProvider>,
    );
  });
  return {
    container,
    queryClient,
    get config() { return latest; },
    async cleanup() {
      await act(async () => root.unmount());
      queryClient.clear();
      container.remove();
    },
  };
}

const click = (element) =>
  element.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));

const changeText = (input, value) => {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
  setter.call(input, value);
  input.dispatchEvent(new window.Event("input", { bubbles: true }));
};

const changeSelect = (select, value) => {
  select.value = value;
  select.dispatchEvent(new window.Event("change", { bubbles: true }));
};

const buttonNamed = (name) => [...document.querySelectorAll("button")].find((button) =>
  button.textContent.trim() === name || button.getAttribute("aria-label") === name);

test("direct report link selects the named configuration without falling back to another report", async () => {
  let activeId;
  const config = makeReportConfig("department");
  const fixture = await mount(undefined, definitions, {
    ...savedReports, reportsLoaded: true,
    reports: [{ id: "named", name: "Named report", config }],
    setActiveReportId(id) { activeId = id; },
  }, object, [], "named");
  try {
    assert.equal(activeId, "named");
    assert.deepEqual(fixture.config, config);
    assert.doesNotMatch(fixture.container.textContent, /Report unavailable/);
  } finally { await fixture.cleanup(); }
});

test("deleted direct report links show an explicit unavailable message, not an empty builder", async () => {
  const fixture = await mount(undefined, definitions, { ...savedReports, reportsLoaded: true }, object, [], "deleted");
  try {
    assert.match(fixture.container.textContent, /Report unavailable/);
    assert.match(fixture.container.textContent, /no longer exists/);
    assert.equal(fixture.container.querySelector("table"), null);
  } finally { await fixture.cleanup(); }
});

test("direct report link previews its saved definition once metadata is available", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  const config = makeReportConfig("department", {
    columns: [{ id: "name", kind: "field", path: [], field_id: "department_name", label: "Name" }],
  });
  globalThis.fetch = async (url, options) => {
    requests.push({ url, body: JSON.parse(options.body) });
    return { ok: true, json: async () => ({ total: 1, headers: ["Name"], rows: [["Example department"]] }) };
  };
  let fixture;
  try {
    fixture = await mount(undefined, definitions, {
      ...savedReports, reportsLoaded: true,
      reports: [{ id: "named", name: "Named report", config }],
    }, object, [{ id: "department_name", label: "Department name", is_active: true }], "named");
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, "/api/custom-objects/department/report-preview");
    assert.equal(requests[0].body.definition.columns[0].field_id, "department_name");
    assert.match(fixture.container.textContent, /Example department/);
  } finally {
    if (fixture) await fixture.cleanup();
    globalThis.fetch = originalFetch;
  }
});

test("sort editor adds, reorders, removes rules and retains column-ID references in saved snapshots", async () => {
  const initial = makeReportConfig("department", {
    columns: [
      { id: "department-name", kind: "field", path: [], field_id: "department_name", label: "Department" },
      { id: "team-name", kind: "field", path: [], field_id: "department_name", label: "Team" },
    ],
  });
  let view = await mount(initial);
  let reopened;
  try {
    await act(async () => click(view.container.querySelector('[data-testid="add-report-sort"]')));
    await act(async () => click(view.container.querySelector('[data-testid="add-report-sort"]')));
    assert.deepEqual(view.config.sort, [
      { column_id: "department-name", direction: "asc" },
      { column_id: "team-name", direction: "asc" },
    ]);
    await act(async () => changeSelect(view.container.querySelector('[data-testid="sort-direction-0"]'), "desc"));
    await act(async () => click(view.container.querySelector('[aria-label="Move sort priority 2 up"]')));
    assert.deepEqual(view.config.sort, [
      { column_id: "team-name", direction: "asc" },
      { column_id: "department-name", direction: "desc" },
    ]);
    await act(async () => changeText(view.container.querySelector('[data-testid="column-heading-0"]'), "Business unit"));
    assert.equal(view.config.sort[1].column_id, "department-name");
    const snapshot = structuredClone(view.config);
    await view.cleanup();
    view = null;
    reopened = await mount(snapshot);
    assert.deepEqual(reopened.config.sort, snapshot.sort);
    assert.equal(reopened.container.querySelector('[data-testid="sort-column-0"]').value, "team-name");
    await act(async () => click(reopened.container.querySelector('[aria-label="Remove column 2"]')));
    assert.deepEqual(reopened.config.sort, [{ column_id: "department-name", direction: "desc" }]);
    await act(async () => click(reopened.container.querySelector('[aria-label="Remove column 1"]')));
    assert.deepEqual(reopened.config.sort, []);
    await reopened.cleanup();
    reopened = null;
  } finally {
    if (view) await view.cleanup();
    if (reopened) await reopened.cleanup();
  }
});

test("sorted preview prepares and pages a server snapshot without client-side sorting", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  const config = makeReportConfig("department", {
    columns: [{ id: "department-name", kind: "field", path: [], field_id: "department_name", label: "Department" }],
    sort: [{ column_id: "department-name", direction: "asc" }],
  });
  globalThis.fetch = async (url, options) => {
    const body = JSON.parse(options.body);
    requests.push(body);
    const response = requests.length === 1
      ? { sort_job: { id: "sort-1", status: "queued", processed: 0, total: 2 } }
      : { columns: [{ label: "Department" }], data: [{ id: "row-1", values: ["A"] }],
          total: 2, page: body.page, pageSize: 50, has_more: true, page_count: 2,
          sort_job: { id: "sort-1", status: "complete" } };
    return { ok: true, json: async () => response };
  };
  let view;
  try {
    view = await mount(config);
    await act(async () => click(buttonNamed("Preview")));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 400)); });
    assert.deepEqual(requests[0].definition.sort, config.sort);
    assert.equal(requests[1].action, "process");
    assert.equal(requests[1].job_id, "sort-1");
    assert.equal(view.container.querySelector("tbody").textContent, "A");
    await act(async () => click(buttonNamed("Next")));
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(requests.at(-1).action, "page");
    assert.equal(requests.at(-1).job_id, "sort-1");
    assert.equal(requests.at(-1).page, 2);
  } finally {
    if (view) await view.cleanup();
    globalThis.fetch = originalFetch;
  }
});

test("direct report links wait for saved reports and expose loading errors", async () => {
  const fixture = await mount(undefined, definitions, { ...savedReports, isFetching: true }, object, [], "named");
  try { assert.match(fixture.container.textContent, /Loading report/); }
  finally { await fixture.cleanup(); }
  const failed = await mount(undefined, definitions, {
    ...savedReports, error: new Error("Unavailable"), reportsLoaded: false,
  }, object, [], "named");
  try { assert.match(failed.container.textContent, /could not be loaded/); }
  finally { await failed.cleanup(); }
});

async function chooseRelatedRecords(view, kind, steps) {
  await act(async () => click(view.container.querySelector("[data-testid=add-report-column]")));
  await act(async () => changeSelect(view.container.querySelector("[data-testid=report-column-kind]"), kind));
  await act(async () => click(buttonNamed(kind === "related_field" ? "Related records from starting entity" : "Related records from each row")));
  for (const relationship of steps) {
    await act(async () => click([...document.querySelectorAll('[role="dialog"] button')].find((button) =>
      button.textContent.includes(relationship))));
  }
  await act(async () => click([...document.querySelectorAll('[role="dialog"] button')].find((button) =>
    button.textContent.startsWith("Use "))));
}

test("V2 builder edits include-empty, row-relative count, headings and empty labels and reloads them", async () => {
  const initial = makeReportConfig("department", {
    grain_path: departmentMemberPath,
    columns: [{
      id: "department-name",
      kind: "field",
      path: [],
      field_id: "department_name",
      label: "Department",
    }],
  });
  const view = await mount(initial);

  assert.ok(view.container.querySelector("[data-testid=report-start-entity]"));
  assert.match(view.container.querySelector("[data-testid=report-row-path]").textContent, /Member/);
  await act(async () => click(view.container.querySelector("[data-testid=report-include-empty]")));
  await chooseRelatedRecords(view, "count_distinct", ["member_organization"]);
  await act(async () => click(view.container.querySelector("[data-testid=add-report-count]")));
  await act(async () => changeText(
    view.container.querySelector("[data-testid=column-heading-0]"), "Team",
  ));
  await act(async () => changeText(
    view.container.querySelector("[data-testid=column-empty-label-0]"), "No departments",
  ));

  assert.equal(view.config.include_empty, true);
  assert.equal(view.config.columns[0].label, "Team");
  assert.equal(view.config.columns[0].empty_label, "No departments");
  assert.deepEqual(view.config.columns[1], {
    id: view.config.columns[1].id,
    kind: "count_distinct",
    path: memberOrganizationPath,
    label: "Distinct Organisation count",
  });

  const savedSnapshot = JSON.parse(JSON.stringify(view.config));
  await view.cleanup();
  const reloaded = await mount(savedSnapshot);
  assert.equal(reloaded.container.querySelector("[data-testid=report-include-empty]").checked, true);
  assert.equal(reloaded.container.querySelector("[data-testid=column-heading-0]").value, "Team");
  assert.equal(
    reloaded.container.querySelector("[data-testid=column-empty-label-0]").value,
    "No departments",
  );
  assert.equal(
    reloaded.container.querySelector("[data-testid=column-heading-1]").value,
    "Distinct Organisation count",
  );
  await reloaded.cleanup();
});

test("matching field columns can be added, conditioned and reopened without loss", async () => {
  const view = await mount(makeReportConfig("department"));
  await chooseRelatedRecords(view, "matching_field", ["department_member"]);
  await act(async () => click(buttonNamed("First name")));
  assert.equal(view.config.columns[0].kind, "matching_field");
  await act(async () => click(view.container.querySelector("[data-testid=add-indicator-condition]")));
  assert.equal(view.config.columns[0].conditions.length, 1);
  const snapshot = structuredClone(view.config);
  await view.cleanup();
  const reloaded = await mount(snapshot);
  assert.deepEqual(reloaded.config, snapshot);
  assert.match(reloaded.container.textContent, /matching values only/);
  await reloaded.cleanup();
});

test("exact corrected BNMS definition saves and reopens with all three boolean edge conditions intact", async () => {
  const report = correctedReport(originalReport);
  const schema = [
    { ...definitions[0], id: memberRelationship, source_custom_object_id: bnmsObject,
      configuration: { relationship_fields: [{ id: responderField, key: "survey_respondent",
        label: "Survey respondent", type: "boolean" }] } },
    { ...definitions[0], id: organizationRelationship, source_custom_object_id: bnmsObject,
      target_kind: "organization" },
  ];
  const fields = report.config.columns.filter((c) => c.field_id).map((c) => ({
    id: c.field_id, label: c.label, is_active: true,
  }));
  let stored;
  const saved = { ...savedReports, reports: [report], activeReport: report, activeReportId: report.id,
    async updateReport(id, config) { stored = JSON.parse(JSON.stringify({ id, config })); } };
  const view = await mount(report.config, schema, saved, { ...object, id: bnmsObject }, fields);
  assert.equal(buttonNamed("Preview").disabled, false);
  await act(async () => changeText(view.container.querySelector("[data-testid=column-heading-0]"), "Organisation"));
  await act(async () => view.container.querySelector("[data-testid=button-custom-object-report-switcher]")
    .dispatchEvent(new window.MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, ctrlKey: false })));
  await act(async () => click(document.querySelector("[data-testid=menuitem-custom-object-report-update]")));
  assert.equal(stored.id, report.id);
  await view.cleanup();
  const reopened = await mount(stored.config, schema, savedReports, { ...object, id: bnmsObject }, fields);
  assert.deepEqual(reopened.config, stored.config);
  assert.deepEqual(reopened.config.columns.slice(3), report.config.columns.slice(3));
  assert.equal(buttonNamed("Preview").disabled, false);
  assert.equal(buttonNamed("Export CSV").disabled, false);
  await reopened.cleanup();
});

test("V2 reload shows a connected starting root and grain relative to that root", async () => {
  const config = makeReportConfig("department", {
    start_endpoint: { kind: "member" },
    grain_path: memberOrganizationPath,
    columns: [{ kind: "field", path: [], field: "email", label: "Email" }],
  });
  const view = await mount(config);
  assert.match(view.container.querySelector("[data-testid=report-start-entity]").textContent, /Member/);
  assert.match(view.container.querySelector("[data-testid=report-row-path]").textContent, /Organisation/);
  assert.deepEqual(view.config.start_endpoint, { kind: "member" });
  assert.deepEqual(view.config.grain_path, memberOrganizationPath);
  await view.cleanup();
});

test("V1 reload preserves legacy controls and definition without V2 migration", async () => {
  const legacy = {
    version: 1,
    start_object_id: "department",
    grain_path: departmentMemberPath,
    columns: [{ kind: "field", path: [], field_id: "department_name", label: "Department" }],
    multi_value: "join",
  };
  const view = await mount(legacy);
  assert.deepEqual(view.config, legacy);
  assert.equal(view.container.querySelector("[data-testid=report-start-entity]"), null);
  assert.equal(view.container.querySelector("[data-testid=report-include-empty]"), null);
  assert.equal(view.container.querySelector("[data-testid=report-distinct-counts]"), null);
  assert.match(view.container.querySelector("[data-testid=report-row-path]").textContent, /Member/);
  await view.cleanup();
});

test("schema reconciliation displays stale selections without rewriting saved paths", async () => {
  const config = makeReportConfig("department", {
    grain_path: departmentMemberPath,
    columns: [{
      kind: "field",
      path: departmentMemberPath,
      field: "email",
      label: "Member email",
    }],
  });
  const view = await mount(config, []);
  assert.match(view.container.textContent, /unavailable or disconnected relationship/i);
  assert.deepEqual(view.config.grain_path, departmentMemberPath);
  assert.deepEqual(view.config.columns[0].path, departmentMemberPath);
  await view.cleanup();
});

test("starting-root control distinguishes multiple named custom objects from graph metadata", async () => {
  const customDefinitions = {
    data: [
      {
        id: "department-project",
        status: "active",
        relationship_key: "department_project",
        source_label: "Projects",
        source_kind: "custom_object",
        source_custom_object_id: "department",
        target_kind: "custom_object",
        target_custom_object_id: "project",
      },
      {
        id: "department-location",
        status: "active",
        relationship_key: "department_location",
        source_label: "Locations",
        source_kind: "custom_object",
        source_custom_object_id: "department",
        target_kind: "custom_object",
        target_custom_object_id: "location",
      },
    ],
    objects: [
      { id: "project", singular_label: "Project", plural_label: "Projects" },
      { id: "location", singular_label: "Location", plural_label: "Locations" },
    ],
  };
  const project = await mount(makeReportConfig("department", {
    start_endpoint: { kind: "custom_object", customObjectId: "project" },
  }), customDefinitions);
  assert.match(project.container.querySelector("[data-testid=report-start-entity]").textContent, /Projects/);
  await project.cleanup();

  const location = await mount(makeReportConfig("department", {
    start_endpoint: { kind: "custom_object", customObjectId: "location" },
  }), customDefinitions);
  assert.match(location.container.querySelector("[data-testid=report-start-entity]").textContent, /Locations/);
  await location.cleanup();
});

test("malformed and unsupported persisted definitions render safely, stay opaque, and cannot run", async () => {
  const cases = [
    {
      version: 2,
      start_object_id: "department",
      grain_path: [],
      columns: [],
      include_empty: false,
    },
    {
      version: 2,
      start_object_id: "department",
      start_endpoint: "member",
      grain_path: [null],
      columns: [null, { kind: "field", path: [null] }],
      include_empty: "yes",
    },
    {
      version: 2,
      start_object_id: "department",
      start_endpoint: { kind: "member" },
      grain_path: "not-a-path",
      columns: { bad: true },
      include_empty: false,
    },
    {
      version: 81,
      future_definition: { untouched: true },
    },
  ];
  for (const persisted of cases) {
    const view = await mount(persisted);
    assert.equal(view.config, persisted);
    assert.match(view.container.textContent, /malformed|invalid|unavailable|not supported/i);
    const buttons = [...view.container.querySelectorAll("button")];
    assert.equal(buttons.find((button) => button.textContent.includes("Preview")).disabled, true);
    assert.equal(buttons.find((button) => button.textContent.includes("Export CSV")).disabled, true);
    await view.cleanup();
  }
});

test("explicit Add field repairs malformed persisted columns without mutating the snapshot", async () => {
  const persisted = {
    version: 2,
    start_object_id: "department",
    start_endpoint: { kind: "custom_object", customObjectId: "department" },
    grain_path: [],
    include_empty: false,
    columns: { bad: true },
  };
  const original = JSON.parse(JSON.stringify(persisted));
  const view = await mount(persisted);
  assert.equal(view.config, persisted);
  await act(async () => click(view.container.querySelector("[data-testid=add-report-column]")));

  const addDepartmentName = [...view.container.querySelectorAll("button")]
    .find((button) => button.textContent.includes("Department name"));
  assert.ok(addDepartmentName);
  await act(async () => click(addDepartmentName));

  assert.deepEqual(persisted, original);
  assert.notEqual(view.config, persisted);
  assert.equal(Array.isArray(view.config.columns), true);
  assert.equal(view.config.columns.length, 1);
  assert.equal(view.config.columns[0].kind, "field");
  assert.equal(view.config.columns[0].field_id, "department_name");
  assert.deepEqual(view.config.columns[0].path, []);
  await view.cleanup();
});

test("relationship filters add/remove conditions, edit values, and reload opaque saved configuration", async () => {
  const initial = makeReportConfig("department", {
    filters: [{
      id: "no-responders", mode: "none", path: departmentMemberPath,
      conditions: [{ kind: "field", field: "email", op: "contains", value: "example.test" }],
    }],
  });
  const view = await mount(initial);
  assert.match(view.container.querySelector("[data-testid=report-filter-0]").textContent, /None match/);
  await act(async () => changeText(view.container.querySelector("[data-testid=filter-0-value-0]"), "literal%_"));
  assert.equal(view.config.filters[0].conditions[0].value, "literal%_");
  await act(async () => click(view.container.querySelector("[data-testid=add-filter-condition-0]")));
  assert.equal(view.config.filters[0].conditions.length, 2);
  await act(async () => click(view.container.querySelector('[aria-label="Remove filter 1 condition 2"]')));
  assert.equal(view.config.filters[0].conditions.length, 1);
  await act(async () => click(view.container.querySelector("[data-testid=add-report-filter]")));
  assert.equal(view.config.filters.length, 2);
  assert.equal(view.config.filters[1].conditions.length, 0);
  assert.match(view.container.querySelector("[data-testid=report-filter-1]").textContent, /require existence/);
  await act(async () => click(view.container.querySelector('[aria-label="Remove filter 2"]')));
  assert.equal(view.config.filters.length, 1);
  assert.equal(initial.filters[0].conditions[0].value, "example.test");
  const snapshot = JSON.parse(JSON.stringify(view.config));
  await view.cleanup();
  const reloaded = await mount(snapshot);
  assert.deepEqual(reloaded.config, snapshot);
  assert.equal(reloaded.container.querySelector("[data-testid=filter-0-value-0]").value, "literal%_");
  await reloaded.cleanup();
});

test("stale and unsupported filter selections remain visible and block execution until explicit removal", async () => {
  const schema = [{
    ...definitions[0],
    relationship_fields: [
      { id: "responder", key: "responder", label: "Responder", type: "boolean" },
      { id: "tags", key: "tags", label: "Tags", type: "picklist" },
    ],
  }];
  for (const condition of [
    { kind: "field", field: "deleted", op: "equals", value: "keep" },
    { kind: "relationship_field", relationship_field_id: "tags", op: "equals", value: "keep" },
    { kind: "relationship_field", relationship_field_id: "responder", op: "equals", value: "Yes" },
  ]) {
    const initial = makeReportConfig("department", {
      columns: [{ kind: "field", path: [], field_id: "department_name", label: "Name" }],
      filters: [{ mode: "none", path: departmentMemberPath, conditions: [condition] }],
    });
    const view = await mount(initial, schema);
    assert.equal(view.config, initial);
    assert.match(view.container.textContent, /unavailable|unsupported|boolean/i);
    assert.equal([...view.container.querySelectorAll("button")].find((button) => button.textContent === "Preview").disabled, true);
    await act(async () => click(view.container.querySelector('[aria-label="Remove filter 1 condition 1"]')));
    assert.equal(view.config.filters[0].conditions.length, 0);
    assert.equal([...view.container.querySelectorAll("button")].find((button) => button.textContent === "Preview").disabled, false);
    await view.cleanup();
  }
});

test("malformed filter arrays and conditions require explicit repair; reload never rewrites", async () => {
  for (const filters of ["invalid", [null], [{ mode: "any", path: [null], conditions: [null] }],
    [{ mode: "none", path: departmentMemberPath, conditions: "invalid" }]]) {
    const initial = makeReportConfig("department", { filters });
    const view = await mount(initial);
    assert.equal(view.config, initial);
    assert.match(view.container.textContent, /malformed|nonempty/);
    const reset = [...view.container.querySelectorAll("button")].find((button) => /Reset relationship filters|Remove malformed filter|Reset conditions/.test(button.textContent));
    if (reset) {
      await act(async () => click(reset));
      assert.notEqual(view.config, initial);
      assert.equal(initial.filters, filters);
    }
    await view.cleanup();
  }
});

test("filter and condition limits disable add actions and legacy report explains explicit new report", async () => {
  const initial = makeReportConfig("department", {
    filters: Array.from({ length: 10 }, (_, index) => ({
      id: `saved-${index}`, mode: "any", path: departmentMemberPath,
      conditions: Array.from({ length: 10 }, () => ({ kind: "field", field: "email", op: "equals", value: "" })),
    })),
  });
  const view = await mount(initial);
  assert.equal(view.container.querySelector("[data-testid=add-report-filter]").disabled, true);
  assert.equal(view.container.querySelector("[data-testid=add-filter-condition-0]").disabled, true);
  await view.cleanup();
  const legacy = { version: 1, start_object_id: "department", grain_path: [], columns: [] };
  const old = await mount(legacy);
  assert.equal(old.container.querySelector("[data-testid=report-relationship-filters]"), null);
  assert.match(old.container.textContent, /Create a new current-version report/);
  assert.equal(old.config, legacy);
  await act(async () => click([...old.container.querySelectorAll("button")].find((button) => button.textContent === "Start a new current-version report")));
  assert.equal(old.config.version, 2);
  assert.ok(old.container.querySelector("[data-testid=report-relationship-filters]"));
  assert.deepEqual(legacy, { version: 1, start_object_id: "department", grain_path: [], columns: [] });
  await old.cleanup();
});

test("pending and error field metadata preserve saved filter selections with retry and loaded stale repair", async () => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const filters = [{ mode: "none", path: departmentMemberPath, conditions: [
    { kind: "field", field_id: "title", op: "equals", value: "Original" },
  ] }];
  const snapshot = JSON.stringify(filters);
  const graph = [{ ...definitions[0], target_kind: "custom_object", target_custom_object_id: "project" }];
  let changes = 0;
  let retries = 0;
  const props = {
    filters, onChange: () => { changes += 1; }, canManage: true,
    paths: [departmentMemberPath], start: { kind: "custom_object", customObjectId: "department" },
    definitions: graph, objects: [], object, onRetry: () => { retries += 1; },
  };
  await act(async () => root.render(<ReportRelationshipFilters {...props} fieldsByEndpoint={{}} />));
  assert.match(container.textContent, /metadata is not yet available/);
  assert.match(container.textContent, /title/);
  assert.equal(container.querySelector("[data-testid=add-filter-condition-0]").disabled, true);
  await act(async () => root.render(<ReportRelationshipFilters {...props} fieldsByEndpoint={{}} metadataError />));
  const retry = [...container.querySelectorAll("button")].find((button) => button.textContent === "Retry metadata");
  assert.ok(retry);
  await act(async () => click(retry));
  assert.equal(retries, 1);
  await act(async () => root.render(<ReportRelationshipFilters {...props} fieldsByEndpoint={{
    "custom_object:project": [{ id: "title", label: "Project title", field_type: "text" }],
  }} />));
  assert.match(container.textContent, /Project title/);
  assert.equal(container.querySelector("[data-testid=filter-0-value-0]").value, "Original");
  await act(async () => root.render(<ReportRelationshipFilters {...props} fieldsByEndpoint={{ "custom_object:project": [] }} />));
  assert.match(container.textContent, /Unavailable or unsupported saved field.*title/);
  assert.equal(changes, 0);
  assert.equal(JSON.stringify(filters), snapshot);
  await act(async () => root.unmount());
  container.remove();
});

test("editing filters marks a saved report dirty and Update saves the current typed definition", async () => {
  const initial = makeReportConfig("department", {
    filters: [{ mode: "none", path: departmentMemberPath, conditions: [] }],
  });
  const report = { id: "departments-without-response", name: "Departments without response", config: initial };
  let updated;
  const saved = {
    ...savedReports, reports: [report], activeReportId: report.id, activeReport: report,
    async updateReport(id, config) { updated = { id, config }; },
  };
  const view = await mount(initial, definitions, saved);
  assert.doesNotMatch(view.container.textContent, /Modified/);
  await act(async () => click(view.container.querySelector("[data-testid=add-filter-condition-0]")));
  assert.match(view.container.textContent, /Modified/);
  const trigger = view.container.querySelector("[data-testid=button-custom-object-report-switcher]");
  await act(async () => trigger.dispatchEvent(new window.MouseEvent("pointerdown", {
    bubbles: true, cancelable: true, button: 0, ctrlKey: false,
  })));
  const update = document.querySelector("[data-testid=menuitem-custom-object-report-update]");
  assert.ok(update);
  await act(async () => click(update));
  assert.equal(updated.id, report.id);
  assert.deepEqual(updated.config.filters, view.config.filters);
  assert.equal(updated.config.filters[0].conditions[0].value, "");
  assert.deepEqual(initial.filters[0].conditions, []);
  await view.cleanup();
});

test("guided indicator creation reuses conditions without mode and preserves fields, counts and rows on reload", async () => {
  const initial = makeReportConfig("department", {
    columns: [
      { id: "name", kind: "field", path: [], field_id: "department_name", label: "Department" },
      { id: "count", kind: "count_distinct", path: departmentMemberPath, label: "Members" },
    ],
  });
  const view = await mount(initial);
  await chooseRelatedRecords(view, "exists_related", ["department_member"]);
  await act(async () => click(view.container.querySelector("[data-testid=add-report-indicator]")));
  assert.equal(view.config.columns[2].kind, "exists_related");
  assert.equal(Object.hasOwn(view.config.columns[2], "mode"), false);
  assert.equal(view.container.querySelector('[data-testid=column-empty-label-2]'), null);
  const editor = view.container.querySelector("[data-testid=report-indicator-conditions]");
  assert.equal(editor.querySelector('[aria-label$="match mode"]'), null);
  await act(async () => click(editor.querySelector("[data-testid=add-indicator-condition]")));
  const value = editor.querySelector('[aria-label="Indicator column 3 condition 1 value"]');
  await act(async () => changeText(value, "literal%_"));
  assert.equal(view.config.columns[2].conditions[0].value, "literal%_");
  await act(async () => changeText(view.container.querySelector("[data-testid=column-heading-2]"), "Has survey responder"));
  assert.deepEqual(view.config.columns.slice(0, 2), initial.columns);
  assert.deepEqual(view.config.grain_path, []);
  assert.equal(Object.hasOwn(view.config, "filters"), false);
  const snapshot = JSON.parse(JSON.stringify(view.config));
  await view.cleanup();
  const reloaded = await mount(snapshot);
  assert.deepEqual(reloaded.config, snapshot);
  assert.match(reloaded.container.textContent, /True \/ False/);
  await act(async () => click(reloaded.container.querySelector('[aria-label="Move column 3 up"]')));
  assert.equal(reloaded.config.columns[1].kind, "exists_related");
  await act(async () => click(reloaded.container.querySelector('[aria-label="Remove column 2"]')));
  assert.deepEqual(reloaded.config.columns, initial.columns);
  await reloaded.cleanup();
});

test("unavailable saved indicator metadata blocks execution and is preserved until explicit repair", async () => {
  for (const suppliedGraph of [undefined, []]) {
    const initial = makeReportConfig("department", {
      columns: [{ kind: "exists_related", path: departmentMemberPath, label: "Responder", conditions: [
        { kind: "relationship_field", relationship_field_id: "missing", op: "equals", value: true },
      ] }],
    });
    // Pass null explicitly: undefined uses mount's fixture default.
    const view = await mount(initial, suppliedGraph === undefined ? null : suppliedGraph);
    assert.equal(view.config, initial);
    assert.equal(buttonNamed("Preview").disabled, true);
    assert.equal(buttonNamed("Export CSV").disabled, true);
    assert.match(view.container.textContent, /preserved|unavailable/i);
    await view.cleanup();
  }
});

test("organisation custom fields are discovered, added with typed references, saved and reopened", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  const metadata = [{ id: "org-sector", label: "Organisation sector", field_type: "text" }];
  globalThis.fetch = async (url, options) => {
    if (String(url).startsWith("/api/internal-reports/link?")) {
      return { ok: true, json: async () => ({ url: "/internal-reports/department/organisation-fields", ready: false }) };
    }
    if (String(url).endsWith("/report-sharing?report_id=organisation-fields")) {
      return { ok: true, json: async () => ({ enabled: false, password_required: true, allow_csv: false, url: null, can_manage: true }) };
    }
    requests.push({ url, options });
    return { ok: true, json: async () => ({ data: metadata }) };
  };
  const initial = makeReportConfig("department");
  const report = { id: "organisation-fields", name: "Organisation fields", config: initial };
  let stored;
  const saved = { ...savedReports, reports: [report], activeReport: report, activeReportId: report.id,
    async updateReport(id, config) { stored = structuredClone({ id, config }); } };
  let view;
  try {
    view = await mount(initial, definitions, saved, object, [], "", null);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, "/api/custom-objects/department/report-organization-fields");
    await chooseRelatedRecords(view, "related_field", ["department_member", "member_organization"]);
    assert.ok(buttonNamed("Name"), "core organisation fields remain available");
    await act(async () => click(buttonNamed("Name")));
    await act(async () => click(buttonNamed("Organisation sector")));
    assert.equal(view.config.columns[0].field, "name");
    assert.equal(view.config.columns[1].preference_field_id, "org-sector");
    assert.equal(Object.hasOwn(view.config.columns[1], "field"), false);
    assert.equal(Object.hasOwn(view.config.columns[1], "field_id"), false);
    assert.deepEqual(view.config.columns[1].path, [...departmentMemberPath, ...memberOrganizationPath]);
    assert.equal(buttonNamed("Preview").disabled, false);
    await act(async () => view.container.querySelector("[data-testid=button-custom-object-report-switcher]")
      .dispatchEvent(new window.MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, ctrlKey: false })));
    await act(async () => click(document.querySelector("[data-testid=menuitem-custom-object-report-update]")));
    assert.equal(stored.id, report.id);
    assert.deepEqual(stored.config, view.config);
    await view.cleanup();
    view = await mount(stored.config, definitions, savedReports, object, [], "", metadata);
    assert.deepEqual(view.config, stored.config);
    assert.equal(view.container.querySelector("[data-testid=column-heading-1]").value, "Organisation sector");
    assert.equal(buttonNamed("Export CSV").disabled, false);
  } finally {
    if (view) await view.cleanup();
    globalThis.fetch = originalFetch;
  }
});

test("pending organisation metadata preserves a saved selection and blocks execution until validated", async () => {
  const originalFetch = globalThis.fetch;
  let resolveMetadata;
  globalThis.fetch = () => new Promise(resolve => { resolveMetadata = resolve; });
  const initial = makeReportConfig("department", {
    columns: [{ kind: "field", path: [...departmentMemberPath, ...memberOrganizationPath],
      preference_field_id: "org-sector", label: "Saved sector" }],
  });
  let view;
  try {
    view = await mount(initial, definitions, savedReports, object, [], "", null);
    assert.equal(view.config, initial);
    assert.equal(buttonNamed("Preview").disabled, true);
    assert.equal(buttonNamed("Export CSV").disabled, true);
    assert.match(view.container.textContent, /Saved selections are preserved; preview and export are blocked/);
    await chooseRelatedRecords(view, "related_field", ["department_member", "member_organization"]);
    assert.ok(buttonNamed("Name"));
    assert.equal(buttonNamed("Organisation sector"), undefined);
    await act(async () => {
      resolveMetadata({ ok: true, json: async () => ({
        data: [{ id: "org-sector", label: "Organisation sector", field_type: "text" }],
      }) });
      await new Promise(resolve => setTimeout(resolve, 20));
    });
    assert.equal(buttonNamed("Preview").disabled, false);
    assert.equal(buttonNamed("Export CSV").disabled, false);
    assert.equal(view.config, initial);
  } finally {
    if (view) await view.cleanup();
    globalThis.fetch = originalFetch;
  }
});

test("inaccessible organisation metadata exposes retry, retains saved V1 selections and never authorises execution", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return { ok: false, status: 403, json: async () => ({ message: "Access denied" }) };
  };
  const initial = { version: 1, start_object_id: "department", grain_path: [], multi_value: "join",
    columns: [{ kind: "field", path: [...departmentMemberPath, ...memberOrganizationPath],
      preference_field_id: "org-sector", label: "Saved sector" }] };
  let view;
  try {
    view = await mount(initial, definitions, savedReports, object, [], "", null);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    assert.match(view.container.textContent, /Organisation custom fields could not be loaded: Access denied/);
    assert.equal(view.config, initial);
    assert.equal(view.config.version, 1);
    assert.equal(buttonNamed("Preview").disabled, true);
    assert.equal(buttonNamed("Export CSV").disabled, true);
    await act(async () => {
      click(buttonNamed("Retry organisation fields"));
      await new Promise(resolve => setTimeout(resolve, 20));
    });
    assert.equal(calls, 2);
    assert.equal(view.config, initial);
    // A successful empty response means the saved field is inaccessible/deleted,
    // not permission to substitute a similarly named core field.
    await act(async () => {
      view.queryClient.setQueryData(["custom-object-report-organization-fields", object.id], []);
      await new Promise(resolve => setTimeout(resolve, 20));
    });
    assert.match(view.container.textContent, /Organisation custom field column "Saved sector" is unavailable/);
    assert.equal(buttonNamed("Preview").disabled, true);
    await act(async () => click(view.container.querySelector('[aria-label="Remove column 1"]')));
    assert.deepEqual(view.config.columns, []);
    assert.equal(initial.columns[0].preference_field_id, "org-sector");
  } finally {
    if (view) await view.cleanup();
    globalThis.fetch = originalFetch;
  }
});