import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Menu, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ICONNECT_LOGO } from "@/lib/iconnectBrand";
import { SectionLink, TrialCta } from "@/components/landing/shared";
import { PARTNERSHIP_PATH, PLATFORM_PATH } from "@shared/salesSite.js";

// The header menu and the footer's quick links are both this list.
const NAV = [["solutions", "Solutions"], ["platform", "Platform"], ["launch-partnership", "Launch Partnership"], ["case-studies", "Case studies"], ["pricing", "Pricing"], ["faqs", "FAQs"]];
// The partnership link only exists once something is published in platform admin.
export const navFor = (partnership) => NAV.filter(([id]) => partnership || id !== "launch-partnership");
// Links with their own page. The rest are sections of the front page.
const PAGES = { solutions: "/iconnect/solutions", platform: PLATFORM_PATH, "launch-partnership": PARTNERSHIP_PATH, pricing: "/iconnect/pricing", "case-studies": "/iconnect/case-studies" };

export function NavItem({ id, label, onSalesPage, className, onNavigate }) {
  const testId = `link-nav-${id}`;
  if (onSalesPage && !PAGES[id]) return <SectionLink to={id} className={className} testId={testId} onNavigate={onNavigate}>{label}</SectionLink>;
  return <a href={PAGES[id] || `/iconnect#${id}`} className={className} data-testid={testId}>{label}</a>;
}

export const Brand = () => (
  <span className="flex items-center gap-2">
    <img src={ICONNECT_LOGO} alt="" width="32" height="32" className="h-8 w-8" />
    <span className="text-xl font-bold">iConnect</span>
  </span>
);

/** Whether to link to the partnership. The sales page skips this: it has already loaded it. */
export function usePublishedPartnership(skip) {
  const [published, setPublished] = useState(false);

  useEffect(() => {
    if (skip) return;
    fetch("/api/public/package-levels")
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => setPublished(Boolean(json?.launchPartnership)))
      .catch(() => {});
  }, [skip]);

  return published;
}

/**
 * The one header for every page under /iconnect. The sales page passes
 * `onSalesPage` and what it already loaded; other pages link back to its sections.
 */
export default function SiteHeader({ onSalesPage = false, partnership, action }) {
  const [open, setOpen] = useState(false);
  const published = usePublishedPartnership(onSalesPage);

  const links = (className) => (
    <>
      {navFor(onSalesPage ? partnership : published).map(([id, label]) => (
        <NavItem key={id} id={id} label={label} onSalesPage={onSalesPage} className={className} onNavigate={() => setOpen(false)} />
      ))}
    </>
  );

  return (
    <header className="sticky top-0 z-40 bg-[#0d0b10] text-white" onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}>
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4">
        <a href="/iconnect" data-testid="link-home"><Brand /></a>
        <nav aria-label="Main" className="hidden gap-5 whitespace-nowrap xl:flex">{links("text-sm font-medium text-white/75 hover:text-white")}</nav>
        <div className="flex items-center gap-3">
          <Link to="/admin/login" className="text-sm font-semibold hover:text-white/75" data-testid="link-login">Admin login</Link>
          {action ? <div className="hidden sm:block">{action}</div> : <TrialCta placement="header" className="hidden sm:inline-flex" />}
          <Button type="button" variant="ghost" size="icon" className="border border-white/25 text-white xl:hidden" aria-expanded={open} aria-controls="mobile-menu"
            aria-label={open ? "Close menu" : "Open menu"} onClick={() => setOpen(!open)} data-testid="button-menu">
            {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </Button>
        </div>
      </div>
      {open && (
        <nav id="mobile-menu" aria-label="Main" className="border-t border-white/15 px-4 py-2 xl:hidden">
          {links("block py-3 font-medium")}
          {action ? <div className="my-2" onClick={() => setOpen(false)}>{action}</div> : <TrialCta placement="menu" className="my-2 w-full" />}
        </nav>
      )}
    </header>
  );
}
