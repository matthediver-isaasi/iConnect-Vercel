/*
 * A small illustration for each sellable feature, drawn in HTML with made-up
 * sample data. Decorative: the card's text says what the feature does.
 */
import { ArrowRight, Check, QrCode, Search, Star } from "lucide-react";

const Pill = ({ children, strong }) => (
  <span className={`whitespace-nowrap rounded-full px-2 py-0.5 ${strong ? "bg-primary text-white" : "bg-primary/10 text-primary"}`}>{children}</span>
);
const Box = ({ children, className = "" }) => <div className={`rounded-md border bg-white p-2 ${className}`}>{children}</div>;
const Bar = ({ value }) => <div className="h-1.5 flex-1 rounded-full bg-slate-200"><div className="h-full rounded-full bg-primary" style={{ width: `${value}%` }} /></div>;

const Flow = ({ steps }) => (
  <div className="flex items-center justify-between gap-1">
    {steps.map((step, index) => (
      <div key={step} className="contents">
        {index > 0 && <ArrowRight className="h-3.5 w-3.5 shrink-0 text-primary" />}
        <Box className="flex-1 text-center font-semibold">{step}</Box>
      </div>
    ))}
  </div>
);
const Rows = ({ rows }) => (
  <div className="space-y-1.5">
    {rows.map(([label, tag]) => (
      <Box key={label} className="flex items-center justify-between gap-2"><span className="truncate font-semibold">{label}</span><Pill>{tag}</Pill></Box>
    ))}
  </div>
);
const Bars = ({ rows }) => (
  <Box className="space-y-2">
    {rows.map(([label, value, figure]) => (
      <div key={label} className="flex items-center gap-2"><span className="w-24 truncate">{label}</span><Bar value={value} /><span className="w-9 text-right font-semibold">{figure}</span></div>
    ))}
  </Box>
);
const Columns = ({ columns }) => (
  <div className="grid grid-cols-3 gap-1.5">
    {columns.map(([title, cards]) => (
      <Box key={title} className="space-y-1.5">
        <p className="text-center font-semibold">{title}</p>
        {Array.from({ length: cards }, (_, i) => <div key={i} className="h-4 rounded bg-primary/15" />)}
      </Box>
    ))}
  </div>
);
const Chat = ({ lines }) => (
  <div className="space-y-1.5">
    {lines.map((line, index) => (
      <p key={line} className={`w-fit max-w-[85%] rounded-lg px-2.5 py-1.5 ${index % 2 ? "ml-auto bg-primary text-white" : "border bg-white"}`}>{line}</p>
    ))}
  </div>
);
const People = ({ people }) => (
  <div className="grid grid-cols-3 gap-1.5">
    {people.map(([initials, label]) => (
      <Box key={initials} className="text-center">
        <span className="mx-auto flex h-8 w-8 items-center justify-center rounded-full bg-primary/15 font-bold text-primary">{initials}</span>
        <span className="mt-1 block truncate">{label}</span>
      </Box>
    ))}
  </div>
);
const Page = ({ address, title, button }) => (
  <Box>
    <p className="rounded bg-slate-100 px-2 py-0.5 text-slate-500">{address}</p>
    <div className="mt-1.5 rounded bg-primary/10 p-2">
      <p className="font-bold">{title}</p>
      <span className="mt-1 inline-block rounded bg-primary px-3 py-0.5 text-white">{button}</span>
    </div>
  </Box>
);

const GRAPHICS = {
  membership: <><Flow steps={["Join", "Pay", "Renew"]} /><p className="mt-3 text-center"><Pill>Renewal reminder sent</Pill></p></>,
  directories: <><Box className="mb-1.5 flex items-center gap-2 text-slate-500"><Search className="h-3.5 w-3.5" />Search members</Box><People people={[["AR", "Alex"], ["JS", "Jamie"], ["PK", "Priya"]]} /></>,
  "website-builder": <Page address="oakfield.example" title="Your professional community" button="Join us" />,
  "news-resources-blogs": <Rows rows={[["Annual report", "Resource"], ["Sector update", "News"], ["A year in practice", "Blog"]]} />,
  forms: <Box className="space-y-1.5"><p className="rounded border px-2 py-1 text-slate-500">Full name</p><p className="rounded border px-2 py-1 text-slate-500">Email address</p><p className="text-right"><Pill strong>Submit</Pill></p></Box>,
  surveys: <Bars rows={[["Very useful", 72, "72%"], ["Useful", 21, "21%"], ["Not yet", 7, "7%"]]} />,
  "project-boards": <Columns columns={[["To do", 3], ["Doing", 2], ["Done", 1]]} />,
  "standard-events": <Box><div className="flex items-center justify-between"><span className="font-semibold">Annual dinner</span><Pill strong>Book</Pill></div><div className="mt-2 flex items-center gap-2"><Bar value={81} /><span>146 / 180</span></div></Box>,
  integrations: <><Flow steps={["iConnect", "Xero or QuickBooks"]} /><div className="mt-1.5"><Flow steps={["iConnect", "Zoom or Teams"]} /></div></>,
  "email-campaigns": <><Flow steps={["Join", "Welcome", "Follow up"]} /><div className="mt-2"><Bars rows={[["Opened", 64, "64%"], ["Clicked", 28, "28%"]]} /></div></>,
  "member-groups": <Chat lines={["Who’s joining on Friday?", "Count me in", "I’ll share the agenda"]} />,
  "job-boards": <Rows rows={[["Policy officer", "Job"], ["Branch treasurer", "Volunteer"], ["Research lead", "Job"]]} />,
  fundraising: <Box><p className="font-semibold">Bursary appeal</p><p className="mt-1 text-2xl font-bold text-primary">£7,400</p><div className="flex items-center gap-2"><Bar value={74} /><span>of £10,000</span></div></Box>,
  "speakers-sponsors": <><People people={[["DL", "Speaker"], ["MO", "Speaker"], ["SC", "Chair"]]} /><p className="mt-2 text-center"><Pill>Headline sponsor</Pill></p></>,
  "membership-badges": (
    <div className="grid grid-cols-3 gap-1.5 text-center">
      {["Fellow", "Mentor", "10 years"].map((label) => (
        <Box key={label}><span className="mx-auto flex h-9 w-9 items-center justify-center rounded-full bg-primary"><Star className="h-4 w-4 text-white" /></span><span className="mt-1 block">{label}</span></Box>
      ))}
    </div>
  ),
  "meeting-booking": <Box><p className="font-semibold">Choose a time</p><div className="mt-2 grid grid-cols-3 gap-1.5 text-center">{["09:30", "10:00", "11:15", "13:00", "14:30", "16:00"].map((time) => <Pill key={time} strong={time === "11:15"}>{time}</Pill>)}</div></Box>,
  "enhanced-events": <Columns columns={[["Day 1", 3], ["Day 2", 3], ["Day 3", 2]]} />,
  "check-in-badge-printing": <div className="flex items-center justify-center gap-3"><Box><QrCode className="h-12 w-12" /></Box><ArrowRight className="h-4 w-4 text-primary" /><Box className="w-24 text-center"><p className="rounded bg-primary py-0.5 text-white">Delegate</p><p className="mt-1.5 font-bold">Alex Reed</p><p className="text-slate-500">Speaker</p></Box></div>,
  "conference-app": <div className="mx-auto w-36 rounded-2xl border-4 border-slate-800 bg-white p-1.5">{["My ticket", "Agenda", "Announcements", "Chat"].map((item) => <p key={item} className="mt-1 rounded bg-primary/10 px-2 py-0.5 font-semibold first:mt-0">{item}</p>)}</div>,
  "due-diligence": <><Flow steps={["Apply", "Review", "Approve"]} /><div className="mt-2"><Bars rows={[["Score", 85, "85"]]} /></div></>,
  "learning-cpd": <Box><p className="font-semibold">Professional practice</p><div className="mt-2 flex items-center gap-2"><Bar value={60} /><span>3 of 5</span></div><p className="mt-2"><Pill>6 CPD points</Pill></p></Box>,
  "awards-judging": <Rows rows={[["Team of the year", "Winner"], ["Rising star", "Judging"], ["Innovation", "Open"]]} />,
  sales: <Bars rows={[["Opportunity", 90, "12"], ["Quoted", 55, "7"], ["Won", 30, "4"]]} />,
  "advanced-crm": <Box className="flex items-end justify-around gap-2 pt-3">{[35, 55, 45, 75, 65, 90].map((height, i) => <div key={i} className="w-5 rounded-t bg-primary" style={{ height: `${height * 0.7}px`, opacity: 0.4 + i * 0.12 }} />)}</Box>,
  publications: <Flow steps={["Brief", "Draft", "Publish"]} />,
  "ai-tools": <><Chat lines={["How do I renew?", "Here’s how, step by step"]} /><p className="mt-1.5 flex items-center gap-1 text-slate-500"><Check className="h-3.5 w-3.5 text-primary" />Answers from your content</p></>,
  "event-funnels": <><Flow steps={["Ticket", "Add-on", "Checkout"]} /><div className="mt-2"><Rows rows={[["Pre-event workshop", "Added"]]} /></div></>,
};

// The same drawings for commercial organisations: customers and professionals, not members.
export const COMMERCIAL_GRAPHICS = {
  membership: <><Flow steps={["Profile", "Interests", "Register"]} /><p className="mt-3 text-center"><Pill>Free professional registration</Pill></p></>,
  directories: <><Box className="mb-1.5 flex items-center gap-2 text-slate-500"><Search className="h-3.5 w-3.5" />Search professionals</Box><People people={[["AM", "Alex"], ["SR", "Sam"], ["JT", "Jordan"]]} /></>,
  "website-builder": <Page address="professionalhub.example" title="Your customer academy" button="Register" />,
  "news-resources-blogs": <Rows rows={[["Technical guide", "Resource"], ["Product update", "News"], ["Expert perspective", "Blog"]]} />,
  forms: <Box className="space-y-1.5"><p className="rounded border px-2 py-1 text-slate-500">Full name</p><p className="rounded border px-2 py-1 text-slate-500">Product interest</p><p className="flex items-center justify-between gap-2"><span className="font-semibold">Request a demo</span><Pill strong>Submit</Pill></p></Box>,
  "learning-cpd": <Box><p className="font-semibold">Introduction to the product</p><div className="mt-2 flex items-center gap-2"><Bar value={60} /><span>3 of 5</span></div><p className="mt-2"><Pill>Certificate on completion</Pill></p></Box>,
  "standard-events": <Box><div className="flex items-center justify-between gap-2"><span className="truncate font-semibold">Product demonstration</span><Pill strong>Book</Pill></div><div className="mt-2 flex items-center gap-2"><Bar value={72} /><span>36 / 50</span></div></Box>,
  "email-campaigns": <><Flow steps={["Register", "Welcome", "Follow up"]} /><div className="mt-2"><Bars rows={[["Opened", 64, "64%"], ["Clicked", 28, "28%"]]} /></div></>,
  "member-groups": <Chat lines={["Any tips for the new model?", "Yes, here’s our setup", "Thanks, that helps"]} />,
  "speakers-sponsors": <><People people={[["DT", "Speaker"], ["MO", "Speaker"], ["SC", "Chair"]]} /><p className="mt-2 text-center"><Pill>Technical partner</Pill></p></>,
  "membership-badges": (
    <div className="grid grid-cols-3 gap-1.5 text-center">
      {["Trained", "Contributor", "Attended"].map((label) => (
        <Box key={label}><span className="mx-auto flex h-9 w-9 items-center justify-center rounded-full bg-primary"><Star className="h-4 w-4 text-white" /></span><span className="mt-1 block truncate">{label}</span></Box>
      ))}
    </div>
  ),
  // These fit the narrower cards of the final row.
  publications: <Rows rows={[["Expert article", "Draft"], ["Technical paper", "Review"]]} />,
  "ai-tools": <><Chat lines={["Find me a course", "Here are two"]} /><p className="mt-1.5 flex items-center gap-1 text-slate-500"><Check className="h-3.5 w-3.5 shrink-0 text-primary" />From your content</p></>,
  "event-funnels": <Rows rows={[["Ticket", "Chosen"], ["Workshop", "Added"], ["Checkout", "Once"]]} />,
};

/** `graphics` replaces the drawings it names; the rest stay as they are. */
export default function FunctionGraphic({ name, graphics }) {
  return <div aria-hidden="true" className="flex h-32 flex-col justify-center overflow-hidden rounded-lg bg-slate-100 p-3 text-xs">{graphics?.[name] ?? GRAPHICS[name]}</div>;
}
