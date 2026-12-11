import test, { after } from "node:test";
import assert from "node:assert/strict";
import Module, { createRequire } from "node:module";
import { build } from "esbuild";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<html><body></body></html>", { url: "https://fixture.invalid/sales/proposals" });
for (const key of ["window", "document", "HTMLElement", "Element", "Node", "MouseEvent", "Event"]) {
  if (dom.window[key]) {
    Object.defineProperty(globalThis, key, { configurable: true, value: key === "window" ? dom.window : dom.window[key] });
  }
}
Object.defineProperty(globalThis, "navigator", { configurable: true, value: dom.window.navigator });
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const React = (await import("react")).default;
const { act } = React;
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider } = createRequire(import.meta.url)("@tanstack/react-query");

const navigated = [];
const openedPreviews = [];

const uiStub = `
  import React from "react";
  export const Badge = ({children,...props}) => <span {...props}>{children}</span>;
  export const Button = ({children, variant, size, ...props}) => <button {...props}>{children}</button>;
  export const Card = ({children,...props}) => <section {...props}>{children}</section>;
  export const CardContent = ({children,...props}) => <div {...props}>{children}</div>;
  export const CardHeader = ({children,...props}) => <div {...props}>{children}</div>;
  export const CardTitle = ({children,...props}) => <h3 {...props}>{children}</h3>;
  export const Input = React.forwardRef((props, ref) => <input ref={ref} {...props}/>);
  export const Label = ({children,...props}) => <label {...props}>{children}</label>;
  export const Select = ({children}) => <div>{children}</div>;
  export const SelectTrigger = () => null;
  export const SelectValue = () => null;
  export const SelectContent = () => null;
  export const SelectItem = () => null;
  export const Tabs = ({children}) => <div>{children}</div>;
  export const TabsContent = ({children}) => <div>{children}</div>;
  export const TabsList = ({children}) => <div>{children}</div>;
  export const TabsTrigger = ({children}) => <button>{children}</button>;
  export const Textarea = props => <textarea {...props}/>;
  export const useToast = () => () => {};
`;

const utilitySymbols = [
  "bundlePreviewLines", "uniqueQuoteVersions", "clearOpportunityContacts", "opportunityContacts", "useQuoteOpportunity",
  "legalHtmlOf", "refreshSavedQuoteDraft", "organizationBillingAddress", "quotePriceText", "quotePriceMinor", "quotePriceError",
  "persistedLineAmounts", "persistedQuoteAmounts", "applyDefaultFreeTextTax", "catalogueTaxForNewQuoteLine",
  "persistedQuoteLineId", "providerTaxOptions", "quoteLineIdentityForSaving", "quoteLineTaxForSaving",
  "savedLineTaxCode", "taxCodeKey", "taxCodeLabel", "billingScheduleOf", "percentageInstalmentsForEditing",
  "percentageInstalmentsForSaving", "exhibitionSelectionPayload", "hasExhibitionHolds", "lineRequiresExhibition",
  "selectionsOf", "withExhibitionSelection", "useCatalogueTaxOptions",
];
const utilityStub = `export default (()=>null); ${utilitySymbols.map(name => `export const ${name} = ${
  ["persistedQuoteAmounts", "persistedLineAmounts"].includes(name) ? "(()=>({net:1000,tax:200,gross:1200}))"
    : ["percentageInstalmentsForEditing", "percentageInstalmentsForSaving", "uniqueQuoteVersions"].includes(name) ? "(()=>[])"
      : "(()=>null)"
};`).join("\n")}`;

const built = await build({
  stdin: {
    contents: 'export { QuotesList } from "./client/src/components/sales/QuotesWorkspace.jsx";',
    resolveDir: process.cwd(),
    sourcefile: "QuotesList.invoice.test-entry.jsx",
    loader: "jsx",
  },
  bundle: true,
  write: false,
  packages: "external",
  platform: "node",
  format: "cjs",
  jsx: "automatic",
  alias: { "@": `${process.cwd()}/client/src`, "@shared": `${process.cwd()}/shared` },
  plugins: [{
    name: "quotes-list-invoice-fixtures",
    setup(builder) {
      builder.onResolve({ filter: /^@shared\/salesNaming\.js$/ }, () => ({ path: "naming-path", namespace: "fixture" }));
      builder.onResolve({ filter: /^react-router-dom$/ }, () => ({ path: "router", namespace: "fixture" }));
      builder.onResolve({ filter: /^@\/components\/events\/PdfPreviewModal$/ }, () => ({ path: "pdf-modal", namespace: "fixture" }));
      builder.onResolve({ filter: /^@\/api\/base44Client$/ }, () => ({ path: "tenant", namespace: "fixture" }));
      builder.onResolve({ filter: /^@\/lib\/viewerProtectedWorkGate$/ }, () => ({ path: "gate", namespace: "fixture" }));
      builder.onResolve({ filter: /^@\/components\/ui\// }, () => ({ path: "ui", namespace: "fixture" }));
      builder.onResolve({ filter: /^@\/hooks\/useSalesSettings$/ }, () => ({ path: "naming", namespace: "fixture" }));
      builder.onResolve({ filter: /^@\// }, args => {
        if (args.path === "@/lib/invoiceStatus") return undefined;
        return { path: args.path, namespace: "fixture" };
      });
      builder.onResolve({ filter: /^\.\// }, args => {
        if (args.path === "./InvoiceDocumentActions") return undefined;
        if (args.path === "./useSalesSettings") return { path: "sales-scope", namespace: "fixture" };
        if (args.importer.endsWith("QuotesWorkspace.jsx")) return { path: args.path, namespace: "local-fixture" };
        return undefined;
      });
      builder.onLoad({ filter: /.*/, namespace: "fixture" }, args => {
        if (args.path === "naming-path") return { contents: 'export const quotePath=(_n,id)=>id==="new"?"/sales/proposals/new":`/sales/proposals/${id}`;', resolveDir: process.cwd() };
        if (args.path === "router") return {
          contents: `
            import React from "react";
            export const Link=({children,...props})=><a {...props}>{children}</a>;
            export const useNavigate=()=>to=>globalThis.__testNavigate(to);
            export const useLocation=()=>({pathname:"/sales/proposals"});
            export const useParams=()=>({});
          `,
          loader: "jsx",
          resolveDir: process.cwd(),
        };
        if (args.path === "pdf-modal") return {
          contents: `
            import React from "react";
            export default function PdfPreviewModal({ open, label, fileName }) {
              if (open) globalThis.__testPreview({ label, fileName });
              return open ? <div data-testid="pdf-preview">{label}</div> : null;
            }
          `,
          loader: "jsx",
          resolveDir: process.cwd(),
        };
        if (args.path === "tenant") return { contents: 'export const getActiveTenantId=()=>"tenant-1";', resolveDir: process.cwd() };
        if (args.path === "gate") return { contents: 'export const getViewerProtectedWorkGeneration=()=>1; export const isViewerProtectedWorkPaused=()=>false;', resolveDir: process.cwd() };
        if (args.path === "sales-scope") return { contents: 'export const useSalesSettingsScope=()=>({ready:true,scopeKey:"tenant-1:1",tenant:"tenant-1",generation:1});', resolveDir: process.cwd() };
        if (args.path === "ui") return { contents: uiStub, loader: "jsx", resolveDir: process.cwd() };
        if (args.path === "naming") return { contents: 'export const useQuoteNaming=()=>({singular:"Proposal",plural:"Proposals",slug:"proposals"});', resolveDir: process.cwd() };
        return { contents: utilityStub, resolveDir: process.cwd() };
      });
      builder.onLoad({ filter: /.*/, namespace: "local-fixture" }, () => ({ contents: utilityStub, resolveDir: process.cwd() }));
    },
  }],
});

const compiledModule = new Module(`${process.cwd()}/quotes-list-invoice-fixture.cjs`);
compiledModule.paths = Module._nodeModulePaths(process.cwd());
compiledModule._compile(built.outputFiles[0].text, `${process.cwd()}/quotes-list-invoice-fixture.cjs`);
const { QuotesList } = compiledModule.exports;

globalThis.__testNavigate = to => navigated.push(to);
globalThis.__testPreview = info => openedPreviews.push(info);

const originalFetch = globalThis.fetch;
const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;

after(() => {
  globalThis.fetch = originalFetch;
  URL.createObjectURL = originalCreateObjectURL;
  URL.revokeObjectURL = originalRevokeObjectURL;
  dom.window.close();
});

test("QuotesList shows Invoice column with invoice number, view eye icon, and download icon without navigating row", async () => {
  navigated.length = 0;
  openedPreviews.length = 0;
  const fetchCalls = [];
  URL.createObjectURL = () => "blob:invoice-pdf";
  URL.revokeObjectURL = () => {};

  globalThis.fetch = async (url) => {
    fetchCalls.push(String(url));
    if (String(url).startsWith("/api/sales/quotes")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          items: [
            {
              id: "quote-1",
              quote_number: "P-1001",
              status: "converted",
              currency: "GBP",
              row_version: 2,
              saleId: "sale-1",
              invoices: [{
                id: "link-1",
                saleId: "sale-1",
                provider: "xero",
                invoiceId: "xero-1",
                invoiceNumber: "INV-2026-0042",
                status: "unpaid",
              }],
            },
            {
              id: "quote-2",
              quote_number: "P-1002",
              status: "draft",
              currency: "GBP",
              row_version: 1,
              saleId: null,
              invoices: [],
            },
          ],
          total: 2,
          totalPages: 1,
          permissions: { canManage: true, canViewInvoice: true },
        }),
      };
    }
    if (String(url).startsWith("/api/sales/accounting/sale-1")) {
      return {
        ok: true,
        status: 200,
        headers: new Map([["Content-Disposition", 'inline; filename="invoice-INV-2026-0042.pdf"']]),
        blob: async () => new Blob(["%PDF-1.4\nfixture"], { type: "application/pdf" }),
      };
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);

  try {
    await act(async () => {
      root.render(React.createElement(QueryClientProvider, { client }, React.createElement(QuotesList)));
    });
    await act(async () => { await new Promise(r => setTimeout(r, 30)); });

    const headers = [...host.querySelectorAll("th")].map(th => th.textContent);
    assert.ok(headers.includes("Invoice"), `Expected Invoice header in ${headers.join(", ")}`);

    const bodyRows = [...host.querySelectorAll("tbody tr")];
    assert.equal(bodyRows.length, 2);
    assert.match(bodyRows[0].textContent, /INV-2026-0042/);
    assert.doesNotMatch(bodyRows[1].textContent, /INV-2026-0042/);

    const viewBtn = bodyRows[0].querySelector('button[aria-label="View invoice INV-2026-0042"]');
    const downloadBtn = bodyRows[0].querySelector('button[aria-label="Download invoice INV-2026-0042"]');
    assert.ok(viewBtn, "Expected compact View invoice button");
    assert.ok(downloadBtn, "Expected compact Download invoice button");

    await act(async () => { viewBtn.click(); });
    await act(async () => { await new Promise(r => setTimeout(r, 20)); });
    assert.ok(
      fetchCalls.some(u => u.includes("/api/sales/accounting/sale-1?") && u.includes("action=pdf") && u.includes("invoiceLinkId=link-1") && u.includes("inline=true")),
      `Expected inline PDF fetch, got: ${fetchCalls.join(", ")}`,
    );
    assert.equal(openedPreviews.length, 1);
    assert.equal(openedPreviews[0].label, "Invoice INV-2026-0042");
    assert.equal(navigated.length, 0, "Clicking View invoice must not navigate away from the proposals list");

    await act(async () => { downloadBtn.click(); });
    await act(async () => { await new Promise(r => setTimeout(r, 20)); });
    assert.ok(
      fetchCalls.some(u => u.includes("/api/sales/accounting/sale-1?") && u.includes("action=pdf") && u.includes("invoiceLinkId=link-1") && u.includes("inline=false")),
      `Expected download PDF fetch, got: ${fetchCalls.join(", ")}`,
    );
    assert.equal(navigated.length, 0, "Clicking Download invoice must not navigate away from the proposals list");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
  }
});
