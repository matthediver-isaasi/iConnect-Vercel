import { useEffect } from "react";
import SiteHeader from "@/components/landing/SiteHeader";
import SalesFooter from "@/components/landing/SalesFooter";
import { ICONNECT_BRAND } from "@/lib/iconnectBrand";
import { AIRE_LEGAL_UPDATED, AIRE_PRIVACY, AIRE_PRIVACY_PATH, AIRE_TERMS, AIRE_TERMS_PATH } from "@shared/aireLegal.js";
import { AIRE_SUPPORT_PATH } from "@shared/aireSupport.js";

const link = "font-semibold text-primary underline";

/** iConnect Aire's public privacy policy and terms. */
export default function AireLegal({ page = "privacy" }) {
  const doc = page === "terms" ? AIRE_TERMS : AIRE_PRIVACY;
  useEffect(() => {
    document.title = `${doc.title} | isaasi`;
    let meta = document.querySelector('meta[name="description"]');
    if (!meta) {
      meta = document.head.appendChild(document.createElement("meta"));
      meta.name = "description";
    }
    meta.content = doc.description;
    window.scrollTo(0, 0);
  }, [doc]);

  return (
    <div className="flex min-h-screen flex-col bg-white text-slate-900" style={ICONNECT_BRAND}>
      <SiteHeader />
      <main className="mx-auto w-full max-w-3xl flex-1 space-y-8 px-4 py-12" data-testid="page-aire-legal">
        <div>
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{doc.title}</h1>
          <p className="mt-2 text-sm text-slate-500">Last updated {AIRE_LEGAL_UPDATED}</p>
        </div>
        {doc.sections.map(([title, blocks]) => (
          <section key={title}>
            <h2 className="mb-3 text-xl font-bold">{title}</h2>
            <div className="space-y-3 break-words text-slate-700">
              {blocks.map((block, index) => (Array.isArray(block)
                ? <ul key={index} className="list-disc space-y-1.5 pl-5">{block.map((item) => <li key={item}>{item}</li>)}</ul>
                : <p key={index}>{block}</p>))}
            </div>
          </section>
        ))}
        <nav aria-label="iConnect Aire" className="flex flex-wrap gap-x-6 gap-y-2 border-t pt-6">
          <a className={link} href={AIRE_SUPPORT_PATH}>Aire support</a>
          {page === "terms"
            ? <a className={link} href={AIRE_PRIVACY_PATH}>Aire privacy policy</a>
            : <a className={link} href={AIRE_TERMS_PATH}>Aire terms and conditions</a>}
        </nav>
      </main>
      <SalesFooter />
    </div>
  );
}
