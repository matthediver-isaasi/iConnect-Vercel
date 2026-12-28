/*
 * Illustrative product views drawn in HTML with made-up sample data. Replace
 * with real screenshots from a demonstration organisation when available.
 */
import { CalendarDays, GraduationCap, Users } from "lucide-react";

export function HeroVisual() {
  return (
    <figure className="rounded-2xl bg-primary/5 p-3 sm:p-5">
      <div role="img" aria-label="Illustration of an iConnect membership dashboard with a member portal" className="overflow-hidden rounded-xl border bg-white shadow-lg">
        <p className="border-b bg-slate-50 py-2 text-center text-xs text-slate-500">Oakfield Professional Association</p>
        <div className="p-4">
          <p className="text-lg font-bold">Membership overview</p>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {[["Active members", "1,248"], ["Renewals due", "86"], ["Event bookings", "312"]].map(([label, value], index) => (
              <div key={label} className={`rounded-lg border p-2 ${index === 2 ? "hidden sm:block" : ""}`}>
                <p className="text-xs text-slate-500">{label}</p>
                <p className="text-2xl font-bold">{value}</p>
              </div>
            ))}
          </div>
          <div className="mt-2 rounded-lg border p-3">
            <p className="text-xs font-semibold">Membership activity</p>
            <svg viewBox="0 0 300 90" className="mt-2 w-full text-primary">
              <path d="M5 75 L55 62 L105 68 L155 42 L205 48 L250 22 L295 14 L295 90 L5 90 Z" fill="currentColor" opacity="0.1" />
              <path d="M5 75 L55 62 L105 68 L155 42 L205 48 L250 22 L295 14" fill="none" stroke="currentColor" strokeWidth="2.5" />
            </svg>
          </div>
        </div>
        <div className="ml-auto mr-3 mb-3 w-64 overflow-hidden rounded-xl border shadow-md">
          <div className="bg-[#35223f] px-3 py-2 text-white"><p className="text-[10px] uppercase text-white/70">Member portal</p><p className="font-bold">Welcome, Alex</p></div>
          <div className="grid grid-cols-3 gap-1 p-2 text-center text-[10px] font-semibold">
            {[[Users, "Membership"], [CalendarDays, "Events"], [GraduationCap, "Learning"]].map(([Icon, label]) => (
              <span key={label} className="rounded-md border p-1"><Icon className="mx-auto mb-1 h-4 w-4 text-primary" />{label}</span>
            ))}
          </div>
        </div>
      </div>
      <figcaption className="mt-2 text-center text-xs text-slate-500">Illustrative product view</figcaption>
    </figure>
  );
}
