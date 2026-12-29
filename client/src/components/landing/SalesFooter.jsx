import { Brand, NavItem, navFor, usePublishedPartnership } from "@/components/landing/SiteHeader";
import PlatformFooterDetails from "@/components/landing/PlatformFooterDetails";

/**
 * The sales pages' full footer. iConnect's own pages only, never a tenant's site.
 * Pages that have not loaded the plans leave `partnership` out, and it is looked up here.
 */
export default function SalesFooter({ onSalesPage = false, partnership }) {
  const published = usePublishedPartnership(onSalesPage || partnership !== undefined);

  return (
    <footer className="border-t bg-white text-slate-900">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-6">
        <Brand />
        <nav aria-label="Footer" className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-slate-600">
          {navFor(partnership ?? published).map(([id, label]) => <NavItem key={id} id={id} label={label} onSalesPage={onSalesPage} className="hover:text-primary" />)}
        </nav>
      </div>
      <PlatformFooterDetails className="mx-auto max-w-6xl border-t px-4 py-6" />
    </footer>
  );
}
