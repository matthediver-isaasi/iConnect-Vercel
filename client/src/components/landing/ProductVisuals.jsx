/*
 * Illustrative product views drawn in HTML with made-up sample data. Replace
 * with real screenshots from a demonstration organisation when available.
 */
import { Award, CalendarDays, GraduationCap, Mail, MessageCircle, Users } from "lucide-react";

const Frame = ({ children }) => <div aria-hidden="true" className="mt-4 rounded-lg border bg-slate-50 p-3 text-xs">{children}</div>;
const Bar = ({ value }) => <div className="h-1.5 rounded-full bg-slate-200"><div className="h-full rounded-full bg-primary" style={{ width: `${value}%` }} /></div>;
const Row = ({ icon: Icon, title, text }) => (
  <div className="flex items-center gap-2 py-1">
    <span className="flex h-7 w-7 items-center justify-center rounded-md bg-primary/10"><Icon className="h-3.5 w-3.5 text-primary" /></span>
    <span><span className="block font-semibold">{title}</span><span className="text-slate-500">{text}</span></span>
  </div>
);

export const OUTCOME_VISUALS = {
  membership: (
    <Frame>
      <p className="border-b pb-1 font-semibold">Member records</p>
      {[["Alex Reed", "Active", "bg-green-100 text-green-800"], ["Jamie Smith", "Renewal due", "bg-amber-100 text-amber-800"]].map(([name, state, tone]) => (
        <div key={name} className="mt-2 flex items-center justify-between">
          <span className="font-semibold">{name}</span>
          <span className={`rounded-full px-2 py-0.5 ${tone}`}>{state}</span>
        </div>
      ))}
    </Frame>
  ),
  website: (
    <Frame>
      <p className="rounded border bg-white px-2 py-1 text-slate-500">oakfield.example</p>
      <div className="mt-2 rounded bg-primary/10 p-2">
        <p className="font-bold">Oakfield Association</p>
        <p className="text-slate-500">Your professional community</p>
        <span className="mt-1 inline-block rounded bg-primary px-3 py-0.5 text-white">Join us</span>
      </div>
    </Frame>
  ),
  events: (
    <Frame>
      <div className="flex gap-3">
        <div className="rounded-md bg-primary/10 px-3 py-1 text-center text-primary"><p>MAR</p><p className="text-xl font-bold">18</p></div>
        <div className="flex-1 space-y-1">
          <p className="font-semibold">Annual conference</p>
          <p className="text-slate-500">146 of 180 places booked</p>
          <Bar value={81} />
        </div>
      </div>
    </Frame>
  ),
  community: (
    <Frame>
      <Row icon={Mail} title="Member newsletter" text="Audience: all members" />
      <Row icon={MessageCircle} title="Clinical practice group" text="New discussion" />
    </Frame>
  ),
  learning: (
    <Frame>
      <Row icon={GraduationCap} title="Professional development course" text="3 of 5 modules complete" />
      <div className="my-2"><Bar value={60} /></div>
      <p className="flex items-center gap-1 text-slate-500"><Award className="h-3.5 w-3.5" /> Certificate on completion</p>
    </Frame>
  ),
  operations: (
    <Frame>
      <p className="font-semibold">Project board</p>
      <div className="mt-2 grid grid-cols-3 gap-2 text-center">
        {["To do", "In progress", "Complete"].map((column) => (
          <div key={column} className="rounded border bg-white p-1">
            <p className="rounded bg-slate-100 font-semibold">{column}</p>
            <div className="mt-2 h-1.5 rounded bg-slate-200" />
            <div className="my-2 h-1.5 rounded bg-slate-200" />
          </div>
        ))}
      </div>
    </Frame>
  ),
};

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
