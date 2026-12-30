import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import DOMPurify from "dompurify";
import MuxPlayer from "@mux/mux-player-react/lazy";
import { ArrowLeft, Download, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import SalesFooter from "@/components/landing/SalesFooter";
import SiteHeader from "@/components/landing/SiteHeader";
import { ICONNECT_BRAND } from "@/lib/iconnectBrand";
import { trackSalesEvent } from "@/lib/salesEvents";
import {
  CASE_STUDIES_DESCRIPTION, CASE_STUDIES_PATH, CASE_STUDIES_TITLE, caseStudyPath, LIBRARY_TOOLS_AT,
} from "@shared/caseStudies.js";

const DEMO_PATH = "/iconnect/book-demo";
const PARTS = [["The challenge", "challenge"], ["The change", "change"], ["The impact", "impact"]];

/**
 * One story. The DOM order (headline, video, text, statistics, buttons) is also the narrow-screen order;
 * the desktop grid places the video on the chosen side. `full` is the story's own page.
 */
function Story({ study, full }) {
  const portrait = study.videoShape !== "landscape";
  const video = Boolean(study.videoPlaybackId);
  const right = study.videoSide === "right";
  const wide = video && !portrait; // headline, statistics and buttons run across both columns
  const beside = video && portrait; // everything sits beside a tall video
  const Heading = full ? "h1" : "h2";
  const Sub = full ? "h2" : "h3";
  const columns = beside
    ? `lg:grid-rows-[auto_1fr] ${right ? "lg:grid-cols-[1fr_minmax(0,320px)]" : "lg:grid-cols-[minmax(0,320px)_1fr]"}`
    : wide ? "lg:grid-cols-2" : "";
  const column = right ? "lg:col-start-1" : "lg:col-start-2";
  const span = wide ? "lg:col-span-2" : "";

  const stats = study.stats.length > 0 && (
    <dl className={`mt-6 grid gap-3 sm:grid-cols-3 ${span}`}>
      {study.stats.map((stat) => (
        <div key={stat.label} className="flex flex-col rounded-lg bg-pink-50 p-4">
          <dt className="order-2 mt-1 text-xs text-slate-600">{stat.label}</dt>
          <dd className="text-2xl font-bold text-primary">{stat.value}</dd>
        </div>
      ))}
    </dl>
  );
  const written = full && study.storyHtml && (
    <div className={`prose prose-slate mt-6 max-w-none ${span}`} dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(study.storyHtml) }} />
  );
  const actions = (study.pdfUrl || !full) && (
    <div className={`mt-6 flex flex-wrap items-center gap-4 ${span}`}>
      {study.pdfUrl && (
        <Button asChild size="lg">
          <a href={`${study.pdfUrl}?download=${study.slug}.pdf`} data-testid="link-case-study-pdf"
            onClick={() => trackSalesEvent("case_study_pdf", { case_study: study.slug })}>
            <Download className="mr-2 h-4 w-4" />Download case study (PDF)
          </a>
        </Button>
      )}
      {!full && <a href={caseStudyPath(study.slug)} className="text-sm font-semibold text-primary underline" data-testid="link-full-story">Read the complete customer story</a>}
    </div>
  );
  const rest = <>{stats}{written}{actions}</>;

  return (
    <article className={`grid grid-cols-1 content-start items-start gap-x-8 rounded-2xl border bg-white p-4 sm:p-6 ${columns}`} data-testid={`story-${study.slug}`}>
      <header className={`${span} ${beside ? `lg:row-start-1 ${column}` : ""}`}>
        {study.logoUrl && <img src={study.logoUrl} alt="" loading="lazy" className="mb-3 h-14 max-w-[220px] object-contain object-left" />}
        <p className="text-sm font-bold uppercase text-primary">{study.organisationName}</p>
        <Heading className="mt-2 text-2xl font-bold tracking-tight md:text-3xl">{study.headline}</Heading>
      </header>
      {video && (
        <figure className={`mx-auto mt-4 w-full ${portrait
          ? `max-w-[320px] lg:row-span-2 lg:row-start-1 lg:mt-0 ${right ? "lg:col-start-2" : "lg:col-start-1"}`
          : right ? "lg:col-start-2 lg:row-start-2" : ""}`}>
          <MuxPlayer loading="viewport" playbackId={study.videoPlaybackId} streamType="on-demand" poster={study.posterUrl || undefined}
            placeholder={study.posterUrl || `https://image.mux.com/${study.videoPlaybackId}/thumbnail.jpg`}
            title={`${study.organisationName} story`} metadata={{ video_title: `${study.organisationName} case study` }}
            accentColor="#d10075" disableCookies data-testid="video-case-study"
            style={{ aspectRatio: portrait ? "9 / 16" : "16 / 9", width: "100%", display: "block" }} className="overflow-hidden rounded-xl" />
          {study.videoCaption && <figcaption className="mt-2 text-xs text-slate-500">{study.videoCaption}</figcaption>}
        </figure>
      )}
      <div className={`min-w-0 ${beside ? `lg:row-start-2 ${column}` : wide && right ? "lg:col-start-1 lg:row-start-2" : ""}`}>
        {PARTS.some(([, key]) => study[key])
          ? PARTS.filter(([, key]) => study[key]).map(([title, key]) => (
            <div key={key} className="mt-4">
              <Sub className="font-bold">{title}</Sub>
              <p className="mt-1 whitespace-pre-line text-slate-600">{study[key]}</p>
            </div>
          ))
          : <p className="mt-4 text-slate-600">{study.summary}</p>}
        {!wide && rest}
      </div>
      {wide && rest}
    </article>
  );
}

/** Every published story in full, in the order set in platform admin. */
function Stories({ studies }) {
  const [search, setSearch] = useState("");
  const [type, setType] = useState("");
  const types = [...new Set(studies.map((s) => s.organisationType).filter(Boolean))].sort();
  const shown = studies.filter((s) => (!type || s.organisationType === type)
    && `${s.organisationName} ${s.headline} ${s.summary}`.toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <div className="space-y-8" data-testid="case-study-list">
      {studies.length >= LIBRARY_TOOLS_AT && (
        <div className="flex flex-wrap justify-between gap-3">
          <Input type="search" aria-label="Search customer stories" placeholder="Search customer stories" className="max-w-xs bg-white" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select aria-label="Organisation type" className="h-9 rounded-md border border-input bg-white px-3 text-sm" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">All organisation types</option>
            {types.map((t) => <option key={t}>{t}</option>)}
          </select>
        </div>
      )}
      {!shown.length && <p className="text-slate-600" role="status">No customer stories match.</p>}
      {shown.map((study) => <Story key={study.slug} study={study} />)}
    </div>
  );
}

export default function CaseStudies() {
  const { slug } = useParams();
  const [studies, setStudies] = useState(undefined);
  const study = slug ? studies?.find((s) => s.slug === slug) : null;

  useEffect(() => {
    fetch("/api/public/case-studies")
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
      .then((json) => setStudies(json?.studies ?? null));
  }, []);

  useEffect(() => {
    document.title = study ? study.seoTitle || `${study.organisationName} case study | iConnect` : CASE_STUDIES_TITLE;
    document.querySelector('meta[name="description"]')?.setAttribute("content", study ? study.seoDescription || study.summary : CASE_STUDIES_DESCRIPTION);
  }, [study]);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900" style={ICONNECT_BRAND}>
      <SiteHeader />
      <main className="mx-auto max-w-6xl px-4 py-10">
        {slug ? (
          <a href={CASE_STUDIES_PATH} className="mb-6 inline-flex items-center gap-2 text-sm font-semibold text-primary"><ArrowLeft className="h-4 w-4" />All case studies</a>
        ) : (
          <div className="mb-8">
            <p className="text-sm font-bold text-primary">Case studies</p>
            <h1 className="mt-2 text-4xl font-bold tracking-tight">Real organisations. Real impact.</h1>
            <p className="mt-3 text-slate-600">{CASE_STUDIES_DESCRIPTION}</p>
          </div>
        )}
        {studies === undefined && <Loader2 aria-label="Loading" className="mx-auto my-20 h-8 w-8 animate-spin text-primary" />}
        {studies === null && <p className="rounded-xl border bg-white p-6" role="status">We couldn’t load our case studies just now. Please refresh the page.</p>}
        {studies && (slug ? !study : !studies.length) && <p className="rounded-xl border bg-white p-6" role="status">{slug ? "That case study isn’t available." : "Customer stories are coming soon."}</p>}
        {slug && study && <Story study={study} full />}
        {!slug && studies?.length > 0 && <Stories studies={studies} />}

        <section className="mt-10 flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-[#25182e] p-6 text-white sm:p-8" aria-labelledby="case-cta-title">
          <div>
            <h2 id="case-cta-title" className="text-2xl font-bold">What could iConnect change for your team?</h2>
            <p className="mt-2 text-white/75">Let’s explore how a connected platform could work for your organisation.</p>
          </div>
          <Button asChild size="lg"><a href={DEMO_PATH} data-testid="link-case-study-demo" onClick={() => trackSalesEvent("demo_cta_click", { placement: "case-studies" })}>Book your iConnect demo</a></Button>
        </section>
      </main>
      <SalesFooter />
    </div>
  );
}
