import { useEffect } from "react";
import SiteHeader from "@/components/landing/SiteHeader";
import SalesFooter from "@/components/landing/SalesFooter";
import { ICONNECT_BRAND } from "@/lib/iconnectBrand";
import { ENQUIRY_EMAIL } from "@shared/salesSite.js";

const UPDATED = "30 December 2026";

function Section({ id, title, children }) {
  return (
    <section id={id} className="scroll-mt-20">
      <h2 className="mb-3 text-xl font-bold">{title}</h2>
      <div className="space-y-3 text-slate-700">{children}</div>
    </section>
  );
}

const List = ({ items }) => (
  <ul className="list-disc space-y-1.5 pl-5">{items.map(([term, text]) => <li key={term}><strong>{term}:</strong> {text}</li>)}</ul>
);

export default function SalesPrivacy() {
  useEffect(() => {
    document.title = "Privacy policy | iConnect";
    const target = window.location.hash && document.getElementById(window.location.hash.slice(1));
    if (target) target.scrollIntoView();
    else window.scrollTo(0, 0);
  }, []);
  const email = <a className="text-primary underline" href={`mailto:${ENQUIRY_EMAIL}`}>{ENQUIRY_EMAIL}</a>;

  return (
    <div className="flex min-h-screen flex-col bg-white text-slate-900" style={ICONNECT_BRAND}>
      <SiteHeader />
      <main className="mx-auto w-full max-w-3xl flex-1 space-y-8 px-4 py-12" data-testid="page-privacy">
        <div>
          <h1 className="text-4xl font-bold tracking-tight">Privacy policy</h1>
          <p className="mt-2 text-sm text-slate-500">Last updated {UPDATED}</p>
        </div>

        <Section id="who" title="Who we are">
          <p>iConnect is provided by isaasi, registered in the United Kingdom under company number 16286861. isaasi is the controller of the personal information described here. You can contact us at {email} or on +44 (0) 20 4572 4258.</p>
          <p>This policy covers our website, enquiries, iConnect Aire support requests, workshop requests and signing up for a trial. Organisations that use iConnect decide what information they hold about their own members and visitors, and we process it on their instructions. If your question is about an organisation&rsquo;s member portal or website, please contact that organisation.</p>
        </Section>

        <Section id="collect" title="What we collect">
          <List items={[
            ["Enquiries and demo requests", "your name, job title, email address, telephone number, organisation, website, membership size, current system, renewal date and anything you write to us, as far as you give them."],
            ["Launch workshop requests", "your contact and organisation details, the dates you ask for and your acceptance of the workshop terms."],
            ["iConnect Aire support requests", "your name, email address, membership organisation, device type, app version, your description of the problem and any screenshot you attach. They are emailed to our team, and some request details are held briefly to limit abuse."],
            ["Trial signup", "your name, email address, organisation name, chosen web address and password (stored only in scrambled form), with your IP address and browser details."],
            ["Customer accounts", "billing contact and subscription details. Card details go directly to our payment provider and are not stored by us."],
            ["Technical information", "information your browser sends when you visit, such as IP address and browser type, used to run and protect the website. Some forms keep a scrambled form of your IP address to limit abuse."],
            ["Analytics", "how the website is used, only if you accept analytics cookies."],
          ]} />
        </Section>

        <Section id="use" title="How we use it, and why we are allowed to">
          <List items={[
            ["To answer you and arrange demos or workshops", "because you asked us to, and our legitimate interest in responding to enquiries."],
            ["To set up and run your trial or subscription", "to take steps towards, and perform, our contract with you."],
            ["To keep the service secure and prevent misuse", "our legitimate interests."],
            ["To measure and improve the website", "your consent."],
            ["To keep business, tax and accounting records", "our legal obligations."],
          ]} />
          <p>We do not sell your personal information, and we do not use it to make automated decisions that have a legal or similarly significant effect on you.</p>
        </Section>

        <Section id="sharing" title="Who we share it with">
          <p>We use service providers who process information for us, including:</p>
          <List items={[
            ["Hosting and database providers", "Vercel and Supabase."],
            ["Email delivery provider", "to send the emails connected with your enquiry or account."],
            ["Stripe", "payments and fraud prevention."],
            ["Mux", "plays the video on our front page and measures playback performance, without cookies."],
            ["Google", "website fonts, video casting support and, if you consent, Google Analytics."],
          ]} />
          <p>We may also share information with professional advisers, or where the law requires it. Some providers may process information outside the United Kingdom. Where they do, we rely on safeguards permitted by UK data protection law, such as adequacy regulations or approved contract terms.</p>
        </Section>

        <Section id="retention" title="How long we keep it">
          <p>We keep information only for as long as we need it for the purposes above, including any legal, tax or accounting requirement. A trial signup link expires after one hour. You can ask us to delete your enquiry or signup details at any time.</p>
        </Section>

        <Section id="cookies" title="Cookies and similar technologies">
          <List items={[
            ["Necessary", "keep you signed in, protect the service and remember your cookie choice (cookieyes-consent). Stripe may set cookies to prevent payment fraud."],
            ["Analytics (only with your consent)", "Google Analytics cookies (_ga and _ga_…), which by default last up to two years."],
          ]} />
          <p>Analytics stays off unless you accept it. You can change your choice at any time with the cookie button shown on the page, or clear cookies in your browser.</p>
        </Section>

        <Section id="rights" title="Your rights">
          <p>Under UK data protection law you can ask to see your information, have it corrected or deleted, restrict or object to how we use it, receive a copy to take elsewhere, and withdraw consent. To do any of these, email {email}.</p>
          <p>If you are unhappy with our response, you can complain to the Information Commissioner&rsquo;s Office at <a className="text-primary underline" href="https://ico.org.uk/make-a-complaint/" target="_blank" rel="noreferrer">ico.org.uk</a>.</p>
        </Section>

        <Section id="changes" title="Changes to this policy">
          <p>We will publish any changes on this page and update the date above.</p>
        </Section>
      </main>
      <SalesFooter />
    </div>
  );
}
