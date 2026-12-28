import { Suspense } from "react";
import { Outlet } from "react-router-dom";
import { ICONNECT_BRAND } from "@/lib/iconnectBrand";
import PlatformFooterDetails from "@/components/landing/PlatformFooterDetails";

/** The /admin pages outside AdminShell (sign-in and setup), with the same company footer. */
export default function AdminFullScreen() {
  return (
    // The page gives up its full-screen height so the footer shares the first screen.
    <div className="flex min-h-screen flex-col [&>div:first-child]:min-h-0 [&>div:first-child]:flex-1">
      <Suspense fallback={<div className="flex-1" />}>
        <Outlet />
      </Suspense>
      <footer className="border-t bg-background px-4 py-6 text-foreground" style={ICONNECT_BRAND}>
        <PlatformFooterDetails className="mx-auto w-full max-w-7xl" />
      </footer>
    </div>
  );
}
