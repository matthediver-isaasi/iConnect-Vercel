import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import DOMPurify from "dompurify";
import MuxPlayer from "@mux/mux-player-react";
import { ArrowLeft, Download, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import PlatformFooterDetails from "@/components/landing/PlatformFooterDetails";
import SiteHeader from "@/components/landing/SiteHeader";
import { ICONNECT_BRAND } from "@/lib/iconnectBrand";
import { trackSalesEvent } from "@/lib/salesEvents";
import {
  arrange, CASE_STUDIES_DESCRIPTION, CASE_STUDIES_PATH, CASE_STUDIES_TITLE, caseStudyPath, LIBRARY_TOOLS_AT, thumbnailFor,
} from "@shared/caseStudies.js";

const DEMO_PATH = "/iconnect/book-demo";
const PARTS = [["The challenge", "challenge"], ["The change", "change"], ["The impact", "impact"]];

/** The video, written story, statistics and download. `full` is the story's own page. */
function Story({ study, full }) {
  const portrait = study.videoShape !== "landscape";
  const Heading = full ? "h1" : "h2";
  return (
    <article className={`grid items-start gap-8 rounded-2xl border bg-white p-4 sm:p-6 ${study.videoPlaybackId && portrait ? "lg:grid-cols-[minmax(0,320px)_1fr]" : study.videoPlaybackId ? "lg:grid-cols-2" : ""}`} data-testid={`story-${study.slug}`}>
      {study.videoPlaybackId && (
        <figure className={`mx-auto w-full ${portrait ? "max-w-[320px]" : ""}`}>
          <MuxPlayer playbackId={study.videoPlaybackId} streamType="on-demand" poster={study.posterUrl || undefined}
            title={`${study.organisationName} story`} metadata={{ video_title: `${study.organisationName} case study` }}
            accentColor="#d10075" disableCookies data-testid="video-case-study"
            style={{ aspectRatio: portrait ? "9 / 16" : "16 / 9", width: "100%" }} className="overflow-hidden rounded-xl" />
          {study.videoCaption && <figcaption className="mt-2 text-xs text-slate-500">{study.videoCaption}</figcaption>}
        </figure>
      )}
      <div>
        {study.logoUrl && <img src={study.logoUrl} alt="" className="mb-3 h-14 max-w-[220px] object-contain object-left" />}
        <p className="text-sm font-bold uppercase text-primary">{study.organisationName}</p>
        <Heading className="mt-2 text-2xl font-bold tracking-tight md:text-3xl">{study.headline}</Heading>
        {PARTS.some(([, key]) => study[key])
          ? PARTS.filter(([, key]) => study[key]).map(([title, key]) => (
            <div key={key} className="mt-4">
              <h3 className="font-bold">{title}</h3>
              <p className="mt-1 whitespace-pre-line text-slate-600">{study[key]}</p>
            </div>
          ))
          : <p className="mt-4 text-slate-600">{study.summary}</p>}
        {study.stats.length > 0 && (
          <dl className="mt-6 grid gap-3 sm:grid-cols-3">
            {study.stats.map((stat) => (
              <div key={stat.label} className="flex flex-col rounded-lg bg-pink-50 p-4">
                <dt className="order-2 mt-1 text-xs text-slate-600">{stat.label}</dt>
                <dd className="text-2xl font-bold text-primary">{stat.value}</dd>
              </div>
            ))}
          </dl>
        )}
        {full && study.storyHtml && (
          <div className="prose prose-slate mt-6 max-w-none" dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(study.storyHtml) }} />
        )}
        <div className="mt-6 flex flex-wrap items-center gap-4">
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
      </div>
    </article>
  );
}

function Library({ studies, total }) {
  const [search, setSearch] = useState("");
  const [type, setType] = useState("");
  const tools = total >= LIBRARY_TOOLS_AT;
  const types = [...new Set(studies.map((s) => s.organisationType).filter(Boolean))].sort();
  const shown = studies.filter((s) => (!type || s.organisationType === type)
    && `${s.organisationName} ${s.headline} ${s.summary}`.toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <section className="mt-14" aria-labelledby="more-title" data-testid="case-study-library">
      <h2 id="more-title" className="text-3xl font-bold tracking-tight">More customer stories.</h2>
      <p className="mt-2 text-slate-600">Explore how different membership organisations are using iConnect.</p>
      {tools && (
        <div className="mt-6 flex flex-wrap justify-between gap-3">
          <Input type="search" aria-label="Search customer stories" placeholder="Search customer stories" className="max-w-xs bg-white" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select aria-label="Organisation type" className="h-9 rounded-md border border-input bg-white px-3 text-sm" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">All organisation types</option>
            {types.map((t) => <option key={t}>{t}</option>)}
          </select>
        </div>
      )}
      {!shown.length && <p className="mt-6 text-slate-600" role="status">No customer stories match.</p>}
      <ul className="mt-6 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {shown.map((study) => (
          <li key={study.slug} className="flex flex-col overflow-hidden rounded-xl border bg-white">
            {thumbnailFor(study) && <img src={thumbnailFor(study)} alt="" loading="lazy" className="aspect-video w-full object-cover" />}
            <div className="flex flex-1 flex-col p-5">
              <p className="text-xs font-bold text-primary">{study.organisationName}</p>
              <h3 className="mt-2 text-lg font-bold">{study.headline}</h3>
              <p className="mt-2 flex-1 text-sm text-slate-600">{study.summary}</p>
              <a href={caseStudyPath(study.slug)} className="mt-4 border-t pt-3 text-sm font-semibold text-primary">Read the customer story</a>
            </div>
          </li>
        ))}
      </ul>
    </section>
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

  const { featured, others } = arrange(studies || []);
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900" style={ICONNECT_BRAND}>
      <SiteHeader />
      <main className="mx-auto max-w-6xl px-4 py-10">
        {slug ? (
          <a href={CASE_STUDIES_PATH} className="mb-6 inline-flex items-center gap-2 text-sm font-semibold text-primary"><ArrowLeft className="h-4 w-4" />All case studies</a>
        ) : (
          <div className="mb-8 max-w-3xl">
            <p className="text-sm font-bold text-primary">Case studies</p>
            <h1 className="mt-2 text-4xl font-bold tracking-tight">Real organisations. Real impact.</h1>
            <p className="mt-3 text-slate-600">{CASE_STUDIES_DESCRIPTION}</p>
          </div>
        )}
        {studies === undefined && <Loader2 aria-label="Loading" className="mx-auto my-20 h-8 w-8 animate-spin text-primary" />}
        {studies === null && <p className="rounded-xl border bg-white p-6" role="status">We couldn’t load our case studies just now. Please refresh the page.</p>}
        {studies && (slug ? !study : !featured) && <p className="rounded-xl border bg-white p-6" role="status">{slug ? "That case study isn’t available." : "Customer stories are coming soon."}</p>}
        {slug && study && <Story study={study} full />}
        {!slug && featured && <Story study={featured} />}
        {!slug && others.length > 0 && <Library studies={others} total={studies.length} />}

        <section className="mt-10 flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-[#25182e] p-6 text-white sm:p-8" aria-labelledby="case-cta-title">
          <div>
            <h2 id="case-cta-title" className="text-2xl font-bold">What could iConnect change for your team?</h2>
            <p className="mt-2 text-white/75">Let’s explore how a connected platform could work for your organisation.</p>
          </div>
          <Button asChild size="lg"><a href={DEMO_PATH} data-testid="link-case-study-demo" onClick={() => trackSalesEvent("demo_cta_click", { placement: "case-studies" })}>Book your iConnect demo</a></Button>
        </section>
      </main>
      <footer className="mx-auto max-w-6xl px-4 py-6"><PlatformFooterDetails className="border-t pt-4" /></footer>
    </div>
  );
}
