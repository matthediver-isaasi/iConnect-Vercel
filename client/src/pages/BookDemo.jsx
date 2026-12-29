import { useEffect } from "react";
import DemoForm from "@/components/landing/DemoForm";
import SiteHeader from "@/components/landing/SiteHeader";
import SalesFooter from "@/components/landing/SalesFooter";
import { ICONNECT_BRAND } from "@/lib/iconnectBrand";

export default function BookDemo() {
  useEffect(() => { document.title = "Book your demo | iConnect"; }, []);
  return (
    <div className="flex min-h-screen flex-col bg-[#25182e] text-white" style={ICONNECT_BRAND}>
      <SiteHeader />
      <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-12">
        <h1 className="text-4xl font-bold tracking-tight">Book your iConnect demo.</h1>
        <p className="mb-8 mt-3 text-white/75">We’ll show you iConnect, discuss your requirements and help you map out your next steps. No trial or subscription needed.</p>
        <DemoForm source="case-studies" />
      </main>
      <SalesFooter />
    </div>
  );
}
