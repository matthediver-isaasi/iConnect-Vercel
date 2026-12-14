import test, { after } from "node:test";
import assert from "node:assert/strict";
import Module, { createRequire } from "node:module";
import { build } from "esbuild";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<html><body></body></html>", { url: "https://sales.fixture.invalid" });
for (const key of ["window", "document", "HTMLElement", "Element", "Node", "Event", "MouseEvent", "KeyboardEvent", "FocusEvent", "CustomEvent", "MutationObserver", "ResizeObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"]) {
  if (dom.window[key]) {
    Object.defineProperty(globalThis, key, { configurable: true, value: key === "window" ? dom.window : dom.window[key] });
  }
}
if (!globalThis.ResizeObserver) {
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
}
Object.defineProperty(globalThis, "navigator", { configurable: true, value: dom.window.navigator });
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const React = (await import("react")).default;
const { act } = React;
const { createRoot } = await import("react-dom/client");
const { MemoryRouter } = createRequire(import.meta.url)("react-router-dom");
const { QueryClient, QueryClientProvider } = createRequire(import.meta.url)("@tanstack/react-query");
after(() => dom.window.close());

const bundle = await build({
  stdin: {
    contents: `export { default as InvoiceStatusPanel } from "./InvoiceStatusPanel.jsx";`,
    resolveDir: `${process.cwd()}/client/src/components/sales`,
    loader: "jsx",
  },
  bundle: true, write: false, packages: "external", platform: "node", format: "cjs", jsx: "automatic",
  alias: { "@": `${process.cwd()}/client/src`, "@shared": `${process.cwd()}/shared` },
  plugins: [{
    name: "manual-link-fixture",
    setup(builder) {
      builder.onResolve({ filter: /useSalesSettings$/ }, () => ({ path: "scope", namespace: "fixture" }));
      builder.onResolve({ filter: /base44Client$/ }, () => ({ path: "tenant", namespace: "fixture" }));
      builder.onResolve({ filter: /viewerProtectedWorkGate$/ }, () => ({ path: "gate", namespace: "fixture" }));
      builder.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({
        contents: path === "tenant" ? "export const getActiveTenantId=()=>'tenant-a';"
          : path === "gate" ? "export const getViewerProtectedWorkGeneration=()=>0; export const isViewerProtectedWorkPaused=()=>false;"
            : "export const salesSettingsRequest=async()=>({}); export const useSalesSettingsScope=()=>({scopeKey:'s',ready:true,tenant:'tenant-a',generation:0});",
        loader: "js", resolveDir: process.cwd(),
      }));
    },
  }],
});

const mod = new Module(`${process.cwd()}/manual-invoice-link.cjs`);
mod.paths = Module._nodeModulePaths(process.cwd());
mod._compile(bundle.outputFiles[0].text, `${process.cwd()}/manual-invoice-link.cjs`);
const { InvoiceStatusPanel } = mod.exports;

const buttonByText = (text) =>
  Array.from(document.querySelectorAll("button")).find((btn) => btn.textContent.trim().includes(text));

function setInputValue(input, value) {
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set;
  setter.call(input, value);
  input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  input.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
}

async function mountPanel(initialProps) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  let setExternalState;
  function Wrapper() {
    const [props, setProps] = React.useState(initialProps);
    setExternalState = setProps;
    return React.createElement(
      QueryClientProvider, { client },
      React.createElement(MemoryRouter, null, React.createElement(InvoiceStatusPanel, props)),
    );
  }
  await act(async () => { root.render(React.createElement(Wrapper)); });
  return {
    container,
    update: (patch) => act(async () => { setExternalState((old) => ({ ...old, ...patch })); }),
    unmount: async () => { await act(async () => { root.unmount(); }); container.remove(); },
  };
}

test("InvoiceStatusPanel shows Manually link invoice, displays blocking errors inside dialog, and updates on success", async () => {
  const calls = [];
  let shouldFail = true;
  let fixture;
  fixture = await mountPanel({
    saleId: "sale-1",
    invoice: null,
    invoices: [],
    activeProvider: "xero",
    permissions: { canViewInvoice: true, canCreateInvoice: true, canLinkInvoice: true, canRetryInvoice: true },
    onCreate: async () => {},
    onRetry: async () => {},
    onRefresh: async () => {},
    onLink: async (command) => {
      calls.push(command);
      if (shouldFail) {
        const err = new Error('Invoice "INV-999" belongs to "Wrong Co" in Xero, which does not match "Acme Ltd".');
        err.status = 422;
        err.payload = {
          error: err.message,
          code: "ACCOUNTING_INVOICE_CUSTOMER_MISMATCH",
          details: { expectedOrganisationName: "Acme Ltd", foundCustomerName: "Wrong Co" },
        };
        throw err;
      }
      await fixture.update({
        invoice: {
          id: "link-1", invoiceId: "ext-1", invoiceNumber: command.invoiceNumber,
          provider: "xero", status: "authorised", invoiceUrl: "https://xero.example/inv/ext-1",
        },
        permissions: { canViewInvoice: true, canCreateInvoice: false, canLinkInvoice: false, canRetryInvoice: false },
      });
    },
  });

  try {
    const linkBtn = buttonByText("Manually link invoice");
    assert.ok(linkBtn, "Manually link invoice button should render when unlinked and permitted");
    assert.ok(buttonByText("Create invoice"), "Create invoice button should also render");

    // Open prompt dialog
    await act(async () => { linkBtn.click(); });
    const input = document.getElementById("manual-link-invoice-number");
    assert.ok(input, "Invoice number input should appear inside dialog");

    // Submit failing invoice number -> stays open and displays clear blocking alert
    await act(async () => { setInputValue(input, "  INV-999  "); });
    const submitBtn = buttonByText("Link invoice");
    assert.ok(submitBtn && !submitBtn.disabled);
    await act(async () => { submitBtn.click(); });
    assert.deepEqual(calls, [{ invoiceNumber: "INV-999" }]);
    const alert = document.querySelector('[role="alert"]');
    assert.ok(alert, "Blocking error alert should render inside dialog");
    assert.match(alert.textContent, /Wrong Co/);
    assert.match(alert.textContent, /Acme Ltd/);

    // Fix invoice number and retry -> succeeds, closes dialog, shows linked invoice, hides create/link buttons
    shouldFail = false;
    await act(async () => { setInputValue(input, "INV-1042"); });
    await act(async () => { buttonByText("Link invoice").click(); });
    assert.deepEqual(calls, [{ invoiceNumber: "INV-999" }, { invoiceNumber: "INV-1042" }]);
    assert.equal(document.getElementById("manual-link-invoice-number"), null, "Dialog should close on success");
    assert.match(fixture.container.textContent, /INV-1042/);
    assert.equal(buttonByText("Manually link invoice"), undefined, "Manually link button hides once linked");
    assert.equal(buttonByText("Create invoice"), undefined, "Create button hides once linked");
    assert.ok(buttonByText("Refresh status"), "Refresh status button appears once linked");
  } finally {
    await fixture.unmount();
  }
});

test("InvoiceStatusPanel hides Manually link invoice when user lacks permission", async () => {
  const fixture = await mountPanel({
    saleId: "sale-1",
    invoice: null,
    invoices: [],
    activeProvider: "xero",
    permissions: { canViewInvoice: true, canCreateInvoice: false, canLinkInvoice: false, canRetryInvoice: false },
    onCreate: async () => {},
    onLink: async () => {},
  });
  try {
    assert.equal(buttonByText("Manually link invoice"), undefined);
  } finally {
    await fixture.unmount();
  }
});
