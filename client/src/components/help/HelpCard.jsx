import React from "react";
import { Link } from "react-router-dom";
import { FileText, Play, PlayCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { AUDIENCES, formatDuration } from "../../../../shared/helpContent.js";

export const audienceNames = (keys) => AUDIENCES.filter((a) => keys?.includes(a.key)).map((a) => a.label).join(", ");
export const formatName = (format) => (format === "video" ? "Video and written guide" : "Written guide");

export function Poster({ guide, className = "" }) {
  const duration = formatDuration(guide.duration_seconds);
  return (
    <div className={`relative flex aspect-video items-center justify-center overflow-hidden rounded-md bg-muted ${className}`}>
      {guide.format === "video" ? (
        <>
          {guide.poster && <img src={guide.poster} alt="" className="absolute inset-0 h-full w-full object-cover" loading="lazy" />}
          <span className="relative rounded-full bg-background/90 p-2 text-primary"><Play className="h-4 w-4" /></span>
          {duration && <span className="absolute bottom-1 right-1 rounded bg-black/75 px-1 text-xs text-white">{duration}</span>}
        </>
      ) : (
        <FileText className="h-6 w-6 text-muted-foreground" />
      )}
    </div>
  );
}

export default function HelpCard({ guide, basePath }) {
  return (
    <Link
      to={`${basePath}/${encodeURIComponent(guide.slug)}`}
      className="hover-elevate flex gap-4 rounded-md border bg-card p-3"
      data-testid={`link-help-article-${guide.slug}`}
    >
      <Poster guide={guide} className="w-24 shrink-0 self-start sm:w-36" />
      <div className="min-w-0 flex-1">
        <h3 className="font-semibold leading-snug">{guide.title}</h3>
        {guide.summary && <p className="mt-1 text-sm text-muted-foreground">{guide.summary}</p>}
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {guide.category && <Badge variant="secondary">{guide.category.name}</Badge>}
          <span className="inline-flex items-center gap-1">
            {guide.format === "video" ? <PlayCircle className="h-3 w-3" /> : <FileText className="h-3 w-3" />}
            {formatName(guide.format)}
          </span>
          {guide.audiences?.length > 0 && <span>For {audienceNames(guide.audiences)}</span>}
        </div>
      </div>
    </Link>
  );
}
