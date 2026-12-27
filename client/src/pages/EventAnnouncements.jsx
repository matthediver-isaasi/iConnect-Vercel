import { useSampleRecords } from "@/components/common/useSampleRecords";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  AlertCircle, ArrowLeft, BellRing, Check, Clock3, Download, ExternalLink,
  FileText, Image as ImageIcon, Link2, Paperclip, Plus, RefreshCw, Send,
  ShieldCheck, Smartphone, Trash2, Upload, Users,
} from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

const MAX_LINKS = 5;
const MAX_ATTACHMENTS = 5;
const MAX_COVER_BYTES = 5 * 1024 * 1024;
const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024;
const COVER_ACCEPT = "image/jpeg,image/png,image/webp,image/gif";
const ATTACHMENT_ACCEPT = ".pdf,.png,.jpg,.jpeg,.webp,.gif,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.ics";

function formatFileSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function isValidHttpUrl(raw) {
  try {
    const u = new URL(String(raw || "").trim());
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

function statusOf(error) {
  return Number(error?.status || error?.statusCode || error?.response?.status || 0);
}

function createPublicationId() {
  const secureCrypto = globalThis.crypto;
  if (secureCrypto?.randomUUID) return secureCrypto.randomUUID();
  if (!secureCrypto?.getRandomValues) throw new Error("A secure browser random source is required to prepare a publication.");
  const bytes = new Uint8Array(16);
  secureCrypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map(value => value.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function ErrorNotice({ children, onRetry }) {
  return (
    <div role="alert" className="flex flex-col gap-3 rounded-lg border border-destructive/30 bg-destructive/[0.045] p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-3">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
        <p className="text-sm text-foreground">{children}</p>
      </div>
      {onRetry && <Button type="button" variant="outline" size="sm" onClick={onRetry}><RefreshCw className="mr-2 h-3.5 w-3.5" />Retry</Button>}
    </div>
  );
}

function ScopeKey(event) {
  return `${event?.type || "simple"}:${event?.id || ""}`;
}

function Count({ label, value, note }) {
  const formattedValue = value === undefined || value === null || value === ""
    ? "—"
    : Number.isFinite(Number(value)) ? Number(value).toLocaleString() : "—";
  return (
    <div className="rounded-lg border border-border/80 bg-background/70 px-3 py-2.5">
      <div className="text-lg font-semibold tabular-nums">{formattedValue}</div>
      <div className="text-xs font-medium text-foreground">{label}</div>
      {note && <div className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{note}</div>}
    </div>
  );
}

export default function EventAnnouncements() {
  const { sampleLabel } = useSampleRecords();
  const navigate = useNavigate();
  const query = useMemo(() => new URLSearchParams(window.location.search), []);
  const deepLinkType = query.get("eventType");
  const deepLinkId = query.get("eventId");
  const [capability, setCapability] = useState("loading");
  const [capabilities, setCapabilities] = useState(null);
  const [capabilityError, setCapabilityError] = useState("");
  const [events, setEvents] = useState([]);
  const [eventsError, setEventsError] = useState("");
  const [selectedEvent, setSelectedEvent] = useState(null);
  const [eventsLoading, setEventsLoading] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [coverImage, setCoverImage] = useState(null); // { bucket, path, fileName, mimeType, sizeBytes, localPreviewUrl }
  const [coverUploading, setCoverUploading] = useState(false);
  const [links, setLinks] = useState([]); // [{ label, url }]
  const [attachments, setAttachments] = useState([]); // [{ id, bucket, path, fileName, mimeType, sizeBytes }]
  const [attachmentUploading, setAttachmentUploading] = useState(false);
  const [mediaError, setMediaError] = useState("");
  const [downloadingId, setDownloadingId] = useState(null);
  const coverInputRef = useRef(null);
  const attachmentInputRef = useRef(null);
  const [preview, setPreview] = useState(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const [previewExpired, setPreviewExpired] = useState(false);
  const [publishBusy, setPublishBusy] = useState(false);
  const [attempt, setAttempt] = useState(null);
  const [pageError, setPageError] = useState("");
  const [history, setHistory] = useState([]);
  const [historyState, setHistoryState] = useState("idle");
  const [historyError, setHistoryError] = useState("");
  const [lastUpdated, setLastUpdated] = useState(null);
  const [confirmReady, setConfirmReady] = useState(false);
  const eventRef = useRef(selectedEvent);
  eventRef.current = selectedEvent;
  const scopeRef = useRef(ScopeKey(selectedEvent));
  scopeRef.current = ScopeKey(selectedEvent);
  const attemptRef = useRef(attempt);
  attemptRef.current = attempt;
  const publishLock = useRef(false);
  const publicationIdRef = useRef("");
  const previewGeneration = useRef(0);

  const get = useCallback(async (action, values = {}) => {
    const params = new URLSearchParams({ action });
    Object.entries(values).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== "") params.set(key, String(value));
    });
    const result = await apiRequest("GET", `/api/event-announcements?${params.toString()}`);
    return result?.data;
  }, []);

  const post = useCallback(async (data) => {
    const result = await apiRequest("POST", "/api/event-announcements", data);
    return result?.data;
  }, []);

  const loadCapabilities = useCallback(async () => {
    setCapability("loading");
    setCapabilityError("");
    try {
      const data = await get("capabilities");
      setCapabilities(data || null);
      if (data?.eventAnnouncementsV1 !== true) setCapability("unavailable");
      else if (data?.canSend !== true) setCapability("denied");
      else setCapability("ready");
    } catch (error) {
      setCapability("error");
      setCapabilityError(error?.message || "The announcements service could not be reached.");
    }
  }, [get]);

  const loadEvents = useCallback(async () => {
    setEventsLoading(true);
    setEventsError("");
    try {
      const data = await get("events");
      if (!Array.isArray(data?.events)) throw new Error("The event list response was incomplete.");
      const retainedEvent = attemptRef.current ? eventRef.current : null;
      const keepsRetainedEvent = retainedEvent && !data.events.some(row => String(row.id) === String(retainedEvent.id) && row.type === retainedEvent.type);
      const nextEvents = keepsRetainedEvent ? [retainedEvent, ...data.events] : data.events;
      setEvents(nextEvents);
      setSelectedEvent(current => {
        if (attemptRef.current) return current;
        if (current && nextEvents.some(row => String(row.id) === String(current.id) && row.type === current.type)) {
          return nextEvents.find(row => String(row.id) === String(current.id) && row.type === current.type);
        }
        const deepMatch = nextEvents.find(row => String(row.id) === String(deepLinkId) && row.type === deepLinkType);
        return deepMatch || nextEvents[0] || null;
      });
    } catch (error) {
      setEventsError(error?.message || "Events could not be loaded.");
      if ([401, 403].includes(statusOf(error))) setCapability("denied");
    } finally {
      setEventsLoading(false);
    }
  }, [deepLinkId, deepLinkType, get]);

  const loadHistory = useCallback(async ({ silent = false } = {}) => {
    const event = eventRef.current;
    if (!event || capability !== "ready") return;
    const requestedScope = ScopeKey(event);
    if (!silent) setHistoryState("loading");
    setHistoryError("");
    try {
      const data = await get("history", { eventType: event.type, eventId: event.id });
      if (scopeRef.current !== requestedScope) return;
      if (!Array.isArray(data?.items)) throw new Error("Announcement history response was incomplete.");
      setHistory(data.items);
      setHistoryState("ready");
      setLastUpdated(new Date());
    } catch (error) {
      if (scopeRef.current !== requestedScope) return;
      setHistoryError(error?.message || "Announcement history could not be loaded.");
      setHistoryState("error");
      if ([401, 403].includes(statusOf(error))) setCapability("denied");
    }
  }, [capability, get]);

  useEffect(() => { loadCapabilities(); }, [loadCapabilities]);
  useEffect(() => {
    if (capability === "ready") loadEvents();
  }, [capability, loadEvents]);
  useEffect(() => {
    if (!selectedEvent) return;
    navigate(`/EventAnnouncements?eventType=${encodeURIComponent(selectedEvent.type)}&eventId=${encodeURIComponent(selectedEvent.id)}`, { replace: true });
    setHistory([]);
    setHistoryState("loading");
    setPreview(null);
    if (!attemptRef.current) publicationIdRef.current = "";
    setConfirmReady(false);
    loadHistory();
    // Scope changes are the only trigger for a new history read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ScopeKey(selectedEvent), navigate]);

  useEffect(() => {
    if (capability !== "ready" || !selectedEvent) return undefined;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") loadHistory({ silent: true });
    }, 30_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") loadHistory({ silent: true });
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [capability, selectedEvent, loadHistory]);

  const richContentEnabled = capabilities?.announcementRichContentV1 === true;
  const normalizedLinks = useMemo(() => links.map((l) => ({
    label: (l.label || "").trim(),
    url: (l.url || "").trim(),
  })), [links]);
  const nonEmptyLinks = useMemo(
    () => normalizedLinks.filter((l) => l.label || l.url),
    [normalizedLinks],
  );
  const linksValid = useMemo(() => nonEmptyLinks.every(
    (l) => l.label.length >= 1 && l.label.length <= 80 && isValidHttpUrl(l.url) && l.url.length <= 2000,
  ), [nonEmptyLinks]);
  const contentValid = title.trim().length >= 1
    && title.trim().length <= 160
    && body.trim().length >= 1
    && body.trim().length <= 4000
    && linksValid
    && !coverUploading
    && !attachmentUploading;

  const richPayload = useMemo(() => {
    const cleanCover = coverImage ? {
      bucket: coverImage.bucket,
      path: coverImage.path,
      fileName: coverImage.fileName,
      mimeType: coverImage.mimeType,
      sizeBytes: coverImage.sizeBytes,
    } : null;
    const cleanAttachments = attachments.map((a) => ({
      id: a.id,
      bucket: a.bucket,
      path: a.path,
      fileName: a.fileName,
      mimeType: a.mimeType,
      sizeBytes: a.sizeBytes,
    }));
    if (!cleanCover && nonEmptyLinks.length === 0 && cleanAttachments.length === 0) return {};
    return {
      coverImage: cleanCover,
      links: nonEmptyLinks,
      attachments: cleanAttachments,
    };
  }, [coverImage, nonEmptyLinks, attachments]);

  const currentSignature = `${ScopeKey(selectedEvent)}\n${title.trim()}\n${body.trim()}\n${JSON.stringify(richPayload)}`;
  const previewIsCurrent = preview?.signature === currentSignature && !previewExpired;
  const counts = previewIsCurrent ? preview : null;
  useEffect(() => {
    if (!preview) return undefined;
    const timer = window.setTimeout(() => {
      setPreviewExpired(true);
      setConfirmReady(false);
    }, Math.max(0, Date.parse(preview.expiresAt) - Date.now()));
    return () => window.clearTimeout(timer);
  }, [preview]);

  const invalidatePreview = () => {
    setPreview(null);
    previewGeneration.current++;
    setPreviewError("");
    publicationIdRef.current = "";
    setConfirmReady(false);
    setPageError("");
  };

  const setCopy = (nextTitle, nextBody) => {
    if (attempt) return;
    setTitle(nextTitle);
    setBody(nextBody);
    invalidatePreview();
  };

  const uploadMediaFile = async (file, kind) => {
    const maxBytes = kind === "cover_image" ? MAX_COVER_BYTES : MAX_ATTACHMENT_BYTES;
    if (file.size > maxBytes) {
      throw new Error(kind === "cover_image"
        ? "Cover image must be 5 MB or smaller."
        : "Attachment must be 15 MB or smaller.");
    }
    const prepared = await post({
      action: "prepare-upload",
      kind,
      fileName: file.name || "file",
      mimeType: file.type || "application/octet-stream",
      sizeBytes: file.size,
    });
    if (!prepared?.uploadUrl || !prepared?.path) {
      throw new Error("Could not prepare upload. Please try again.");
    }
    const putRes = await fetch(prepared.uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": prepared.mimeType || file.type || "application/octet-stream" },
      body: file,
    });
    if (!putRes.ok) {
      throw new Error("File upload failed. Please try again.");
    }
    return prepared;
  };

  const handleCoverSelect = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || attempt) return;
    setMediaError("");
    setCoverUploading(true);
    try {
      const prepared = await uploadMediaFile(file, "cover_image");
      if (coverImage?.localPreviewUrl) URL.revokeObjectURL(coverImage.localPreviewUrl);
      setCoverImage({
        bucket: prepared.bucket,
        path: prepared.path,
        fileName: prepared.fileName,
        mimeType: prepared.mimeType,
        sizeBytes: prepared.sizeBytes,
        localPreviewUrl: URL.createObjectURL(file),
      });
      invalidatePreview();
    } catch (err) {
      setMediaError(err?.message || "Cover image upload failed.");
    } finally {
      setCoverUploading(false);
    }
  };

  const removeCoverImage = () => {
    if (attempt) return;
    if (coverImage?.localPreviewUrl) URL.revokeObjectURL(coverImage.localPreviewUrl);
    setCoverImage(null);
    setMediaError("");
    invalidatePreview();
  };

  const addLinkRow = () => {
    if (attempt || links.length >= MAX_LINKS) return;
    setLinks((prev) => [...prev, { label: "", url: "" }]);
    invalidatePreview();
  };

  const updateLinkRow = (idx, field, value) => {
    if (attempt) return;
    setLinks((prev) => prev.map((row, i) => (i === idx ? { ...row, [field]: value } : row)));
    invalidatePreview();
  };

  const removeLinkRow = (idx) => {
    if (attempt) return;
    setLinks((prev) => prev.filter((_, i) => i !== idx));
    invalidatePreview();
  };

  const handleAttachmentSelect = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (!files.length || attempt) return;
    const remaining = MAX_ATTACHMENTS - attachments.length;
    if (remaining <= 0) {
      setMediaError(`You can attach up to ${MAX_ATTACHMENTS} files.`);
      return;
    }
    setMediaError("");
    setAttachmentUploading(true);
    try {
      const uploaded = [];
      for (const file of files.slice(0, remaining)) {
        const prepared = await uploadMediaFile(file, "attachment");
        uploaded.push({
          id: prepared.id,
          bucket: prepared.bucket,
          path: prepared.path,
          fileName: prepared.fileName,
          mimeType: prepared.mimeType,
          sizeBytes: prepared.sizeBytes,
        });
      }
      setAttachments((prev) => [...prev, ...uploaded]);
      invalidatePreview();
    } catch (err) {
      setMediaError(err?.message || "File upload failed.");
    } finally {
      setAttachmentUploading(false);
    }
  };

  const removeAttachment = (id) => {
    if (attempt) return;
    setAttachments((prev) => prev.filter((a) => a.id !== id));
    setMediaError("");
    invalidatePreview();
  };

  const downloadHistoryAttachment = async (announcementId, attachmentId) => {
    if (!selectedEvent) return;
    setDownloadingId(attachmentId);
    try {
      const data = await get("attachment-download", {
        eventType: selectedEvent.type,
        eventId: selectedEvent.id,
        announcementId,
        attachmentId,
      });
      if (data?.downloadUrl) {
        window.open(data.downloadUrl, "_blank", "noopener,noreferrer");
      }
    } catch (err) {
      setHistoryError(err?.message || "Could not download attachment.");
    } finally {
      setDownloadingId(null);
    }
  };

  const requestPreview = async (requestedPublicationId) => {
    if (!selectedEvent || !contentValid || previewLoading || attempt) return;
    setPreviewLoading(true);
    setPreview(null);
    setConfirmReady(false);
    setPreviewError("");
    setPageError("");
    const signature = currentSignature;
    const generation = ++previewGeneration.current;
    const requestedScope = ScopeKey(selectedEvent);
    try {
      const publicationId = requestedPublicationId || publicationIdRef.current || createPublicationId();
      publicationIdRef.current = publicationId;
      const result = await post({
        action: "preview",
        eventType: selectedEvent.type,
        eventId: selectedEvent.id,
        title: title.trim(),
        body: body.trim(),
        publicationId,
        ...richPayload,
      });
      if (scopeRef.current !== requestedScope || generation !== previewGeneration.current) return;
      if (typeof result?.previewKey !== "string" || !result.previewKey ||
          !Number.isSafeInteger(result.eligibleDelegates) || result.eligibleDelegates < 0 ||
          !Number.isSafeInteger(result.optedInDevices) || result.optedInDevices < 0 ||
          !Number.isFinite(Date.parse(result.expiresAt)) || Date.parse(result.expiresAt) <= Date.now()) {
        throw new Error("The audience preview response was incomplete or expired.");
      }
      setPreviewExpired(false);
      setPreview({ ...result, publicationId, signature });
      setConfirmReady(false);
    } catch (error) {
      if (scopeRef.current !== requestedScope || generation !== previewGeneration.current) return;
      setPreviewError(`${error?.message || "The audience preview could not be created."} Nothing has been sent.`);
      if ([401, 403].includes(statusOf(error))) setCapability("denied");
    } finally {
      if (generation === previewGeneration.current) setPreviewLoading(false);
    }
  };

  const publish = async (existingAttempt = null) => {
    if (!existingAttempt && (!previewIsCurrent || !confirmReady || !contentValid ||
        Date.parse(preview.expiresAt) <= Date.now() || previewLoading)) return;
    const active = existingAttempt || {
      eventType: selectedEvent.type,
      eventId: selectedEvent.id,
      title: title.trim(),
      body: body.trim(),
      publicationId: preview.publicationId,
      previewKey: preview.previewKey,
      signature: currentSignature,
      richPayload,
    };
    if (publishLock.current || publishBusy || !capabilities || capabilities.canSend !== true || capabilities.eventAnnouncementsV1 !== true) return;
    publishLock.current = true;
    setPublishBusy(true);
    setPageError("");
    setAttempt(active);
    attemptRef.current = active;
    try {
      const result = await post({
        action: "publish",
        eventType: active.eventType,
        eventId: active.eventId,
        title: active.title,
        body: active.body,
        publicationId: active.publicationId,
        previewKey: active.previewKey,
        ...(active.richPayload || {}),
      });
      if (!result?.announcementId) throw new Error("The publish response was incomplete. Check history before trying again.");
      setAttempt(null);
      attemptRef.current = null;
      setPreview(null);
      publicationIdRef.current = "";
      setTitle("");
      setBody("");
      if (coverImage?.localPreviewUrl) URL.revokeObjectURL(coverImage.localPreviewUrl);
      setCoverImage(null);
      setLinks([]);
      setAttachments([]);
      setMediaError("");
      setConfirmReady(false);
      setPageError("");
      await loadHistory();
      setPageError(Number(result.counts?.queued) > 0
        ? "Published to eligible event inboxes; opted-in device notifications queued. Provider acceptance, delivery and read status are separate."
        : "Published to eligible event inboxes. No push notifications were queued. Delegates can see announcements in the app; in-app alerts appear only while it is open and active.");
    } catch (error) {
      const code = error?.code || error?.body?.code || error?.response?.data?.code;
      const message = error?.message || "The publish request did not complete.";
      const payloadConflict = /publication.*(payload|id.*conflict)/i.test(String(code || "")) || code === "ANNOUNCEMENT_PUBLICATION_CONFLICT";
      if (statusOf(error) === 409 && !payloadConflict) {
        setAttempt(null);
        attemptRef.current = null;
        setPreview(null);
        setConfirmReady(false);
        setPageError(`${message} Please create a fresh audience preview before sending. No success has been assumed.`);
      } else {
        setAttempt(active);
        attemptRef.current = active;
        setPageError(`${message} The outcome may be uncertain. Retry this exact attempt to resolve it; editing is locked until it is resolved.`);
      }
      if ([401, 403].includes(statusOf(error))) setCapability("denied");
    } finally {
      publishLock.current = false;
      setPublishBusy(false);
    }
  };

  const selectEvent = event => {
    if (attemptRef.current) return;
    setSelectedEvent(event);
    previewGeneration.current++;
    setPreviewLoading(false);
    setPreviewError("");
    setPreview(null);
    publicationIdRef.current = "";
    setConfirmReady(false);
    setPageError("");
  };

  if (capability === "loading") {
    return <main className="mx-auto w-full max-w-6xl px-4 py-8 md:px-8"><div className="space-y-4"><div className="h-9 w-64 animate-pulse rounded bg-muted" /><div className="h-56 animate-pulse rounded-xl bg-muted" /><div className="h-40 animate-pulse rounded-xl bg-muted" /></div></main>;
  }
  if (capability !== "ready") {
    const unavailable = capability === "unavailable";
    const denied = capability === "denied";
    return (
      <main className="mx-auto w-full max-w-4xl px-4 py-10 md:px-8">
        <div className="mb-7 flex items-center gap-3">
          <span className="grid h-11 w-11 place-items-center rounded-xl bg-primary/10 text-primary"><BellRing className="h-5 w-5" /></span>
          <div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Event operations</p><h1 className="text-2xl font-semibold tracking-tight">Announcements</h1></div>
        </div>
        <ErrorNotice onRetry={loadCapabilities}>{unavailable ? "Event announcements are not enabled for this application. Existing event inbox conversations are unaffected." : denied ? "Dedicated event-announcement sending permission is required. Event check-in or administrator access does not grant broadcast access." : capabilityError || "Could not check announcement access. Please try again."}</ErrorNotice>
      </main>
    );
  }

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-6 md:px-8 md:py-9">
      <header className="mb-7 flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <Link to="/Events" aria-label="Back to events" className="mt-1 grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"><ArrowLeft className="h-4 w-4" /></Link>
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Event operations</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">Announcements</h1>
            <p className="mt-1 max-w-2xl text-sm text-muted-foreground">Publish to eligible delegates’ app inboxes. In-app alerts appear while the app is open and active. Review the audience and message before every send.</p>
          </div>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={() => { loadEvents(); loadHistory(); }} disabled={eventsLoading || historyState === "loading"}>
          <RefreshCw className={`mr-2 h-3.5 w-3.5 ${(eventsLoading || historyState === "loading") ? "animate-spin" : ""}`} />Refresh
        </Button>
      </header>

      <section aria-label="Communication channel distinction" className="mb-6 grid gap-3 md:grid-cols-2">
        <div className="rounded-xl border border-border bg-muted/35 p-4">
          <div className="flex items-center gap-2 text-sm font-semibold"><span className="grid h-8 w-8 place-items-center rounded-lg bg-background text-muted-foreground"><Users className="h-4 w-4" /></span>Delegate support chat</div>
          <p className="mt-2 text-sm text-muted-foreground">One-to-one delegate conversations. Replies stay in the selected conversation and are not broadcast.</p>
        </div>
        <div className="rounded-xl border border-primary/25 bg-primary/[0.045] p-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-primary"><span className="grid h-8 w-8 place-items-center rounded-lg bg-primary/10"><Smartphone className="h-4 w-4" /></span>Event announcement</div>
          <p className="mt-2 text-sm text-muted-foreground">An event-wide inbox announcement for eligible delegates. In-app alerts do not require push notifications. Publication cannot be undone.</p>
        </div>
      </section>

      {capabilities?.pushRegistrationV1 === false && (
        <div role="status" className="mb-6 flex items-start gap-3 rounded-lg border border-border bg-muted/45 p-4">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
          <p className="text-sm"><strong>Inbox-only mode.</strong> You can publish without push configuration. Delegate eligibility is independent of registered devices. No background push notifications will be sent.</p>
        </div>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.05fr)_minmax(340px,0.95fr)]">
        <Card className="border-border/80 shadow-sm">
          <CardHeader className="pb-4">
            <div className="flex items-center gap-2"><span className="grid h-8 w-8 place-items-center rounded-lg bg-primary/10 text-primary"><Send className="h-4 w-4" /></span><CardTitle className="text-lg">Compose announcement</CardTitle></div>
            <CardDescription>Plain text only. Preview is required before the send control becomes available.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            {eventsError && <ErrorNotice onRetry={loadEvents}>{eventsError}</ErrorNotice>}
            <div className="space-y-2">
              <Label htmlFor="announcement-event">Event</Label>
              {eventsLoading && !events.length ? <div className="h-10 animate-pulse rounded-md bg-muted" /> : (
                <select id="announcement-event" value={selectedEvent ? `${selectedEvent.type}:${selectedEvent.id}` : ""} onChange={e => {
                  const event = events.find(row => `${row.type}:${row.id}` === e.target.value);
                  if (event) selectEvent(event);
                }} disabled={!!attempt || !events.length}
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60">
                  <option value="" disabled>{events.length ? "Choose an event" : "No events available"}</option>
                  {events.map(event => <option key={`${event.type}:${event.id}`} value={`${event.type}:${event.id}`}>{sampleLabel(event.title || "Untitled event", event.id)} · {event.type === "complex" ? "Complex" : "Simple"}</option>)}
                </select>
              )}
              {selectedEvent?.start_date && <p className="text-xs text-muted-foreground">{new Date(selectedEvent.start_date).toLocaleString()}{selectedEvent.location ? ` · ${selectedEvent.location}` : ""}</p>}
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-3"><Label htmlFor="announcement-title">Title</Label><span className="text-xs tabular-nums text-muted-foreground">{title.trim().length}/160</span></div>
              <Input id="announcement-title" value={title} maxLength={160} onChange={e => setCopy(e.target.value, body)} disabled={!!attempt || previewLoading} placeholder="What should attendees know?" aria-describedby="announcement-title-help" />
              <p id="announcement-title-help" className="text-xs text-muted-foreground">1–160 characters after trimming.</p>
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-3"><Label htmlFor="announcement-body">Message</Label><span className="text-xs tabular-nums text-muted-foreground">{body.trim().length}/4,000</span></div>
              <Textarea id="announcement-body" value={body} maxLength={4000} onChange={e => setCopy(title, e.target.value)} disabled={!!attempt || previewLoading} rows={7} className="resize-y" placeholder="Write a clear, useful update. Keep it plain text." aria-describedby="announcement-body-help" />
              <p id="announcement-body-help" className="text-xs text-muted-foreground">1–4,000 characters after trimming.</p>
            </div>
            {richContentEnabled && (
              <div className="space-y-4 rounded-lg border border-border/80 bg-muted/20 p-4">
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <Label className="flex items-center gap-1.5"><ImageIcon className="h-3.5 w-3.5 text-muted-foreground" />Cover image <span className="text-xs font-normal text-muted-foreground">(optional)</span></Label>
                    {coverImage && (
                      <Button type="button" variant="ghost" size="sm" onClick={removeCoverImage} disabled={!!attempt || previewLoading || coverUploading} className="h-7 px-2 text-xs text-destructive hover:text-destructive">
                        <Trash2 className="mr-1 h-3 w-3" />Remove
                      </Button>
                    )}
                  </div>
                  <input ref={coverInputRef} type="file" accept={COVER_ACCEPT} onChange={handleCoverSelect} className="hidden" disabled={!!attempt || previewLoading || coverUploading} />
                  {coverImage ? (
                    <div className="overflow-hidden rounded-md border border-border bg-background">
                      {coverImage.localPreviewUrl && (
                        <img src={coverImage.localPreviewUrl} alt="Announcement cover preview" className="h-40 w-full object-cover" />
                      )}
                      <div className="flex items-center justify-between px-3 py-1.5 text-xs text-muted-foreground">
                        <span className="truncate">{coverImage.fileName}</span>
                        <span className="shrink-0 tabular-nums">{formatFileSize(coverImage.sizeBytes)}</span>
                      </div>
                    </div>
                  ) : (
                    <Button type="button" variant="outline" size="sm" onClick={() => coverInputRef.current?.click()} disabled={!!attempt || previewLoading || coverUploading}>
                      <Upload className="mr-2 h-3.5 w-3.5" />{coverUploading ? "Uploading cover…" : "Upload cover image"}
                    </Button>
                  )}
                  <p className="text-[11px] text-muted-foreground">JPEG, PNG, WebP or GIF up to 5 MB. Stored privately for confirmed attendees.</p>
                </div>

                <div className="space-y-2 border-t border-border/60 pt-3">
                  <div className="flex items-center justify-between gap-2">
                    <Label className="flex items-center gap-1.5"><Link2 className="h-3.5 w-3.5 text-muted-foreground" />Links <span className="text-xs font-normal text-muted-foreground">({links.length}/{MAX_LINKS})</span></Label>
                    <Button type="button" variant="outline" size="sm" onClick={addLinkRow} disabled={!!attempt || previewLoading || links.length >= MAX_LINKS} className="h-7 px-2.5 text-xs">
                      <Plus className="mr-1 h-3 w-3" />Add link
                    </Button>
                  </div>
                  {links.length > 0 && (
                    <div className="space-y-2">
                      {links.map((row, idx) => {
                        const rowHasInput = Boolean((row.label || "").trim() || (row.url || "").trim());
                        const urlInvalid = rowHasInput && !isValidHttpUrl(row.url);
                        return (
                          <div key={idx} className="grid gap-2 sm:grid-cols-[minmax(0,0.45fr)_minmax(0,0.55fr)_auto] sm:items-start">
                            <Input value={row.label} maxLength={80} placeholder="Button label (e.g. View programme)" onChange={(e) => updateLinkRow(idx, "label", e.target.value)} disabled={!!attempt || previewLoading} />
                            <div>
                              <Input value={row.url} maxLength={2000} placeholder="https://..." onChange={(e) => updateLinkRow(idx, "url", e.target.value)} disabled={!!attempt || previewLoading} className={urlInvalid ? "border-destructive" : ""} />
                              {urlInvalid && <p className="mt-0.5 text-[11px] text-destructive">Enter a valid https:// or http:// URL.</p>}
                            </div>
                            <Button type="button" variant="ghost" size="icon" aria-label="Remove link" onClick={() => removeLinkRow(idx)} disabled={!!attempt || previewLoading} className="h-9 w-9 text-muted-foreground hover:text-destructive">
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="space-y-2 border-t border-border/60 pt-3">
                  <div className="flex items-center justify-between gap-2">
                    <Label className="flex items-center gap-1.5"><Paperclip className="h-3.5 w-3.5 text-muted-foreground" />File attachments <span className="text-xs font-normal text-muted-foreground">({attachments.length}/{MAX_ATTACHMENTS})</span></Label>
                    <input ref={attachmentInputRef} type="file" accept={ATTACHMENT_ACCEPT} multiple onChange={handleAttachmentSelect} className="hidden" disabled={!!attempt || previewLoading || attachmentUploading} />
                    <Button type="button" variant="outline" size="sm" onClick={() => attachmentInputRef.current?.click()} disabled={!!attempt || previewLoading || attachmentUploading || attachments.length >= MAX_ATTACHMENTS} className="h-7 px-2.5 text-xs">
                      <Upload className="mr-1 h-3 w-3" />{attachmentUploading ? "Uploading…" : "Attach file"}
                    </Button>
                  </div>
                  {attachments.length > 0 && (
                    <ul className="space-y-1.5">
                      {attachments.map((att) => (
                        <li key={att.id} className="flex items-center justify-between gap-2 rounded-md border border-border bg-background px-3 py-1.5 text-xs">
                          <div className="flex min-w-0 items-center gap-2">
                            <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                            <span className="truncate font-medium">{att.fileName}</span>
                            <span className="shrink-0 tabular-nums text-muted-foreground">({formatFileSize(att.sizeBytes)})</span>
                          </div>
                          <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${att.fileName}`} onClick={() => removeAttachment(att.id)} disabled={!!attempt || previewLoading} className="h-6 w-6 text-muted-foreground hover:text-destructive">
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="text-[11px] text-muted-foreground">PDF, Office docs, images, CSV or ICS up to 15 MB each.</p>
                </div>

                {mediaError && <p role="alert" className="text-xs text-destructive">{mediaError}</p>}
              </div>
            )}
            {pageError && (
              <div role={attempt ? "alert" : "status"} className={`rounded-lg border p-3 text-sm ${attempt ? "border-destructive/30 bg-destructive/[0.045] text-foreground" : "border-emerald-700/20 bg-emerald-700/[0.05] text-foreground"}`}>
                <div className="flex items-start gap-2"><AlertCircle className={`mt-0.5 h-4 w-4 shrink-0 ${attempt ? "text-destructive" : "text-emerald-700"}`} /><p>{pageError}</p></div>
              </div>
            )}
            {previewError && <ErrorNotice onRetry={() => requestPreview()}>{previewError}</ErrorNotice>}
            {previewExpired && preview && <p role="status" className="text-sm text-muted-foreground">The audience preview expired. Preview again before sending.</p>}
            {attempt ? (
              <div className="rounded-lg border border-amber-600/25 bg-amber-500/[0.06] p-4">
                <p className="text-sm font-semibold">Resolve this send attempt</p>
                <p className="mt-1 text-sm text-muted-foreground">The original publication ID and exact message are retained. Retry the same request to safely resolve the outcome; content stays locked.</p>
                <Button type="button" className="mt-3" onClick={() => publish(attempt)} disabled={publishBusy}><RefreshCw className={`mr-2 h-4 w-4 ${publishBusy ? "animate-spin" : ""}`} />Retry exact attempt</Button>
              </div>
            ) : (
              <div className="space-y-3">
                {previewIsCurrent ? (
                  <div className="rounded-lg border border-primary/20 bg-primary/[0.035] p-4" aria-live="polite">
                    <div className="flex items-center gap-2 text-sm font-semibold"><Check className="h-4 w-4 text-primary" />Audience preview</div>
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <Count label="Eligible delegates" value={counts.eligibleDelegates} note="Distinct attendee emails on confirmed bookings for this event" />
                      <Count label="Opted-in devices" value={counts.optedInDevices} note="Optional push endpoints; not required for inbox access" />
                    </div>
                    {counts.eligibleDelegates === 0 && <p className="mt-3 text-sm">No eligible delegates were found for this event. Only confirmed bookings with a non-blank attendee email count; purchasers, pending or cancelled bookings and other events are not included. Registered devices do not affect this count.</p>}
                    {counts.expiresAt && <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground"><Clock3 className="h-3.5 w-3.5" />Preview expires {new Date(counts.expiresAt).toLocaleString()}</p>}
                    <label className="mt-4 flex cursor-pointer items-start gap-2 text-sm">
                      <input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={confirmReady} onChange={e => setConfirmReady(e.target.checked)} />
                      <span>I reviewed the event, message, and audience. I understand this is a broadcast and cannot be recalled.</span>
                    </label>
                    <div className="mt-4 flex flex-wrap gap-2">
                      <Button type="button" onClick={() => publish()} disabled={!confirmReady || !previewIsCurrent || previewLoading || publishBusy || capabilities?.canSend !== true || capabilities?.eventAnnouncementsV1 !== true}>
                        <Send className="mr-2 h-4 w-4" />Send announcement
                      </Button>
                      <Button type="button" variant="outline" onClick={() => requestPreview(preview.publicationId)} disabled={previewLoading || publishBusy}><RefreshCw className={`mr-2 h-4 w-4 ${previewLoading ? "animate-spin" : ""}`} />Refresh preview</Button>
                      <Button type="button" variant="ghost" onClick={() => { setPreview(null); setConfirmReady(false); }} disabled={previewLoading}>Discard preview</Button>
                    </div>
                  </div>
                ) : (
                  <Button type="button" onClick={() => requestPreview()} disabled={!selectedEvent || !contentValid || previewLoading || capabilities?.canSend !== true || capabilities?.eventAnnouncementsV1 !== true}>
                    <ShieldCheck className="mr-2 h-4 w-4" />{previewLoading ? "Preparing audience…" : "Preview audience"}
                  </Button>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="border-border/80 shadow-sm">
          <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0 pb-4">
            <div><CardTitle className="text-lg">Announcement history</CardTitle><CardDescription className="mt-1">{selectedEvent?.title || "Select an event"} · refreshes every 30 seconds while visible</CardDescription></div>
            <Button type="button" variant="ghost" size="icon" aria-label="Refresh announcement history" onClick={() => loadHistory()} disabled={historyState === "loading"}><RefreshCw className={`h-4 w-4 ${historyState === "loading" ? "animate-spin" : ""}`} /></Button>
          </CardHeader>
          <CardContent>
            {historyError && <div className="mb-4"><ErrorNotice onRetry={() => loadHistory()}>{historyError}</ErrorNotice></div>}
            {historyState === "loading" && history.length === 0 ? (
              <div className="space-y-3" aria-label="Loading announcement history"><div className="h-24 animate-pulse rounded-lg bg-muted" /><div className="h-24 animate-pulse rounded-lg bg-muted" /></div>
            ) : history.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border bg-muted/20 px-5 py-8 text-center">
                <span className="mx-auto grid h-10 w-10 place-items-center rounded-xl bg-muted text-muted-foreground"><BellRing className="h-5 w-5" /></span>
                <h3 className="mt-3 text-sm font-semibold">Nothing announced yet</h3>
                <p className="mx-auto mt-1 max-w-xs text-sm text-muted-foreground">Published announcements for this event will appear here with provider status counts.</p>
              </div>
            ) : (
              <div className="space-y-3">
                {history.map(item => {
                  const itemCounts = item.counts || {};
                  return (
                    <article key={item.id} className="rounded-lg border border-border/80 bg-background p-4">
                      {item.coverImage?.url && (
                        <img src={item.coverImage.url} alt="" className="mb-3 h-36 w-full rounded-md object-cover" />
                      )}
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0"><h3 className="break-words text-sm font-semibold">{item.title}</h3><p className="mt-1 line-clamp-3 whitespace-pre-wrap text-sm text-muted-foreground">{item.body}</p></div>
                        <time className="shrink-0 text-xs text-muted-foreground">{item.publishedAt ? new Date(item.publishedAt).toLocaleString() : "Publication time unavailable"}</time>
                      </div>
                      {((item.links && item.links.length > 0) || (item.attachments && item.attachments.length > 0)) && (
                        <div className="mt-2.5 flex flex-wrap gap-1.5">
                          {(item.links || []).map((lnk, i) => (
                            <a key={`lnk-${i}`} href={lnk.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/40 px-2.5 py-0.5 text-xs font-medium text-primary hover:bg-muted">
                              <ExternalLink className="h-3 w-3" />{lnk.label}
                            </a>
                          ))}
                          {(item.attachments || []).map((att) => (
                            <button key={att.id} type="button" onClick={() => downloadHistoryAttachment(item.id, att.id)} disabled={downloadingId === att.id} className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/40 px-2.5 py-0.5 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-60">
                              <Download className="h-3 w-3" />{att.fileName} <span className="text-muted-foreground">({formatFileSize(att.sizeBytes)})</span>
                            </button>
                          ))}
                        </div>
                      )}
                      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
                        <Count label="Eligible delegates" value={itemCounts.eligibleDelegates} />
                        <Count label="Opted-in devices" value={itemCounts.optedInDevices} />
                        <Count label="Queued" value={itemCounts.queued} />
                        <Count label="Push accepted" value={itemCounts.accepted} note="Provider accepted; not confirmed delivered" />
                        <Count label="Failed" value={itemCounts.failed} />
                        {itemCounts.cancelled !== undefined && itemCounts.cancelled !== null && <Count label="Cancelled" value={itemCounts.cancelled} />}
                        <Count label="Unknown" value={itemCounts.unknown} />
                      </div>
                      <p className="mt-2 text-xs text-muted-foreground">Push provider acceptance is not delivery or read confirmation; a later delivery failure may still occur, and failed counts may overlap accepted. Reported read count: {itemCounts.read == null ? "—" : Number(itemCounts.read).toLocaleString()}.</p>
                    </article>
                  );
                })}
              </div>
            )}
            {lastUpdated && <p className="mt-4 text-right text-[11px] text-muted-foreground">Updated {lastUpdated.toLocaleTimeString()}</p>}
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
