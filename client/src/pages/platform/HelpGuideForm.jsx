import React, { useEffect, useRef, useState } from "react";
import { createUpload } from "@mux/upchunk";
import { ArrowDown, ArrowLeft, ArrowUp, Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/use-toast";
import GuideView from "@/components/help/GuideView";
import { ROLE_ACCESS_MAP } from "@/lib/roleAccessMap";
import { SELECTABLE_FEATURES } from "../../../../shared/packageAccess.js";
import { AUDIENCES, bodyHeadings, formatDuration, parseTime, parseTranscript, toVtt } from "../../../../shared/helpContent.js";
import { adminHelp, uploadImage } from "./helpAdminApi";

const FEATURES = ROLE_ACCESS_MAP.flatMap((mod) => (mod.pages || []).flatMap((page) => [
  { value: page.id, label: `${mod.label} › ${page.label}` },
  ...(page.features || []).map((f) => ({ value: f.id, label: `${mod.label} › ${page.label} › ${f.label}` })),
]));
const select = "h-10 w-full rounded-md border bg-background px-3 text-sm";

const toForm = (a) => ({
  title: a.title || "",
  slug: a.slug || "",
  summary: a.summary || "",
  body: a.body || "",
  category_id: a.category_id || "",
  audiences: a.audiences || [],
  tags: (a.tags || []).join(", "),
  required_feature: a.required_feature || "",
  package_feature: a.package_feature || "",
  example_question: a.example_question || "",
  featured: Boolean(a.featured),
  recommended: Boolean(a.recommended),
  related_ids: a.related_ids || [],
  video_id: a.video_id || "",
  chapters: (a.chapters || []).map((c) => ({
    title: c.title, anchor: c.anchor || "", time: Number.isFinite(c.start_seconds) ? formatDuration(c.start_seconds) || "0:00" : "",
  })),
  transcript: toVtt(a.transcript) || (a.transcript || []).map((c) => c.text).join("\n\n"),
  last_reviewed_at: a.last_reviewed_at || "",
});

function toArticle(form) {
  const bad = form.chapters.find((c) => c.time.trim() && parseTime(c.time) === null);
  if (bad) throw new Error(`"${bad.time}" is not a time. Use minutes and seconds, for example 1:05.`);
  return {
    ...form,
    tags: form.tags.split(",").map((t) => t.trim()).filter(Boolean),
    chapters: form.chapters.map((c) => ({ title: c.title, anchor: c.anchor || null, start_seconds: c.time.trim() ? parseTime(c.time) : null })),
    transcript: parseTranscript(form.transcript),
  };
}

function Section({ title, children }) {
  return (
    <Card>
      <CardHeader className="py-3"><CardTitle className="text-base">{title}</CardTitle></CardHeader>
      <CardContent className="space-y-4">{children}</CardContent>
    </Card>
  );
}
function Field({ label, hint, children }) {
  return (
    <div className="space-y-1.5">
      <Label className="block">{label}{children}</Label>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export default function HelpGuideForm({ id, guides, startInPreview, onClose }) {
  const { toast } = useToast();
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState("");
  const [preview, setPreview] = useState(Boolean(startInPreview));
  const [upload, setUpload] = useState(null);
  const [video, setVideo] = useState(null);
  const body = useRef(null);
  const uploader = useRef(null);

  const fail = (error) => toast({ title: "Error", description: error.message, variant: "destructive" });
  const load = async () => {
    const next = await adminHelp.get(id);
    setData(next);
    setForm(toForm(next.article));
    setVideo(next.video);
    setDirty(false);
  };
  useEffect(() => { load().catch(fail); return () => uploader.current?.abort(); }, [id]);

  useEffect(() => {
    if (!dirty && !upload) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, upload]);

  // Follow processing until the video is usable.
  useEffect(() => {
    if (!video || !["uploading", "processing"].includes(video.status) || upload) return undefined;
    const timer = setTimeout(async () => {
      try {
        const next = await adminHelp.action("video_status", { videoId: video.id });
        setVideo((current) => current && { ...current, ...next });
      } catch { setVideo((current) => current && { ...current }); }
    }, 5000);
    return () => clearTimeout(timer);
  }, [video, upload]);

  if (!form) return <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin" /></div>;

  const set = (changes) => { setForm((current) => ({ ...current, ...changes })); setDirty(true); };
  const text = (key) => ({ value: form[key], onChange: (e) => set({ [key]: e.target.value }) });
  const toggle = (key, item, on) => set({ [key]: on ? [...form[key], item] : form[key].filter((x) => x !== item) });
  const article = data.article;

  const run = async (label, work) => {
    setBusy(label);
    try { await work(); } catch (error) { fail(error); } finally { setBusy(""); }
  };
  const save = () => adminHelp.action("save", { id, article: toArticle(form) });
  const saveDraft = () => run("save", async () => { await save(); await load(); toast({ title: "Draft saved" }); });
  const showPreview = () => run("preview", async () => { if (dirty) { await save(); await load(); } setPreview(true); });
  const publish = () => {
    if (!window.confirm("Publish this guide to every eligible workspace?")) return;
    run("publish", async () => {
      await save();
      const result = await adminHelp.action("publish", { id });
      await load();
      toast({ title: "Published", description: result.warning || undefined });
    });
  };
  const changeStatus = (action, question, done) => {
    if (!window.confirm(question)) return;
    run(action, async () => {
      if (dirty) await save();
      await adminHelp.action(action, { id });
      await load();
      toast({ title: done });
    });
  };
  const back = () => { if ((!dirty && !upload) || window.confirm("Leave without saving your changes?")) onClose(); };

  const insert = (snippet) => {
    const el = body.current;
    const at = el ? el.selectionStart : form.body.length;
    set({ body: `${form.body.slice(0, at)}${snippet}${form.body.slice(at)}` });
  };
  const addImage = (file) => file && run("image", async () => {
    const alt = window.prompt("Describe the screenshot for people who can't see it:");
    if (!alt) return;
    const url = await uploadImage(file);
    insert(`\n{{screenshot: ${alt.replace(/[|{}]/g, " ")} | ${url}}}\n`);
  });

  const uploadVideo = (file) => file && run("video", async () => {
    const { videoId, uploadUrl } = await adminHelp.action("video_upload", { filename: file.name });
    setUpload(0);
    setVideo({ id: videoId, status: "uploading", original_filename: file.name });
    await new Promise((resolve, reject) => {
      const task = createUpload({ endpoint: uploadUrl, file, chunkSize: 5120 });
      uploader.current = task;
      task.on("progress", (e) => setUpload(Math.round(e.detail)));
      task.on("success", resolve);
      task.on("error", (e) => reject(new Error(e.detail?.message || "The upload failed.")));
    }).finally(() => { setUpload(null); uploader.current = null; });
    setVideo({ id: videoId, status: "processing", original_filename: file.name });
    set({ video_id: videoId });
    toast({ title: "Upload complete", description: "Save the draft to keep this video on the guide." });
  });

  const headings = bodyHeadings(form.body);
  const chapter = (index, changes) => set({ chapters: form.chapters.map((c, i) => (i === index ? { ...c, ...changes } : c)) });
  const move = (index, by) => {
    const next = [...form.chapters];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    set({ chapters: next });
  };

  const actions = (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="outline" onClick={saveDraft} disabled={Boolean(busy)} data-testid="button-save-help-article">
        {busy === "save" && <Loader2 className="h-4 w-4 animate-spin" />} Save draft
      </Button>
      {preview
        ? <Button variant="outline" onClick={() => setPreview(false)}>Back to editing</Button>
        : <Button variant="outline" onClick={showPreview} disabled={Boolean(busy)}>Preview</Button>}
      <Button onClick={publish} disabled={Boolean(busy)} data-testid="button-publish-help-article">
        {busy === "publish" && <Loader2 className="h-4 w-4 animate-spin" />} Publish
      </Button>
      {article.status === "published" && <Button variant="ghost" onClick={() => changeStatus("unpublish", "Take this guide out of the Help Centre?", "Unpublished")}>Unpublish</Button>}
      {article.status !== "archived" && <Button variant="ghost" onClick={() => changeStatus("archive", "Archive this guide? It disappears from browsing and search.", "Archived")}>Archive</Button>}
      {article.has_draft && (
        <Button variant="ghost" onClick={() => window.confirm("Discard the unpublished changes?") && run("discard", async () => { await adminHelp.action("discard_draft", { id }); await load(); })}>
          Discard changes
        </Button>
      )}
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" onClick={back}><ArrowLeft className="h-4 w-4" /> All guides</Button>
          <Badge variant={article.status === "published" ? "default" : "secondary"}>{article.status}</Badge>
          {article.has_draft && <Badge variant="outline">Unpublished changes</Badge>}
          {dirty && <span className="text-xs text-muted-foreground">Not saved</span>}
        </div>
        {actions}
      </div>

      {preview ? (
        <div className="rounded-md border bg-background">
          <p className="border-b px-4 py-2 text-xs text-muted-foreground">Preview of the saved draft, as someone with full access sees it.</p>
          <GuideView guide={data.preview} basePath="/help" indexPath="#" preview />
        </div>
      ) : (
        <>
          <Section title="Details">
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Title"><Input {...text("title")} data-testid="input-help-title" /></Field>
              <Field label="Address" hint={`/help/${form.slug || "…"}. Changing a published address keeps the old one working.`}><Input {...text("slug")} data-testid="input-help-slug" /></Field>
            </div>
            <Field label="Summary"><Textarea rows={2} maxLength={400} {...text("summary")} /></Field>
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Topic">
                <select className={select} {...text("category_id")}>
                  <option value="">No topic</option>
                  {data.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </Field>
              <fieldset className="space-y-1.5">
                <legend className="text-sm font-medium">Audience</legend>
                <div className="flex flex-wrap gap-4 pt-1">
                  {AUDIENCES.map((a) => (
                    <label key={a.key} className="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={form.audiences.includes(a.key)} onChange={(e) => toggle("audiences", a.key, e.target.checked)} /> {a.label}
                    </label>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">Helps people find guides. It does not restrict access.</p>
              </fieldset>
              <Field label="Who can read it" hint="Only people with this access can see or search the guide.">
                <select className={select} {...text("required_feature")}>
                  <option value="">Everyone signed in</option>
                  {FEATURES.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
                </select>
              </Field>
              <Field label="Plan needed">
                <select className={select} {...text("package_feature")}>
                  <option value="">Any plan</option>
                  {SELECTABLE_FEATURES.map((f) => <option key={f.key} value={f.key}>{f.name}</option>)}
                </select>
              </Field>
              <Field label="Search words" hint="Separate with commas."><Input {...text("tags")} /></Field>
              <Field label="Example question" hint="Offered under Ask, once published."><Input maxLength={200} {...text("example_question")} /></Field>
              <Field label="Last reviewed">
                <span className="flex gap-2">
                  <Input type="date" {...text("last_reviewed_at")} />
                  <Button type="button" variant="outline" onClick={() => set({ last_reviewed_at: new Date().toISOString().slice(0, 10) })}>Today</Button>
                </span>
              </Field>
              <div className="flex flex-wrap items-center gap-4 text-sm">
                <label className="flex items-center gap-2"><input type="checkbox" checked={form.featured} onChange={(e) => set({ featured: e.target.checked })} /> Featured walkthrough (video only)</label>
                <label className="flex items-center gap-2"><input type="checkbox" checked={form.recommended} onChange={(e) => set({ recommended: e.target.checked })} /> Recommended</label>
              </div>
            </div>
            <fieldset>
              <legend className="text-sm font-medium">Related guides</legend>
              <div className="mt-1 max-h-40 overflow-y-auto rounded-md border p-2">
                {guides.filter((g) => g.id !== id && g.status !== "archived").map((g) => (
                  <label key={g.id} className="flex items-center gap-2 py-0.5 text-sm">
                    <input type="checkbox" checked={form.related_ids.includes(g.id)} onChange={(e) => toggle("related_ids", g.id, e.target.checked)} /> {g.title}
                  </label>
                ))}
              </div>
            </fieldset>
          </Section>

          <Section title="Video (optional)">
            {video ? (
              <div className="space-y-2 text-sm">
                <p>
                  {video.original_filename || "Video"} · <Badge variant={video.status === "ready" ? "default" : "secondary"}>{video.status}</Badge>
                  {video.duration_seconds ? ` · ${formatDuration(video.duration_seconds)}` : ""}
                </p>
                {video.error_message && <p className="text-destructive">{video.error_message}</p>}
                {upload !== null && <Progress value={upload} />}
                {!form.video_id && upload === null && <p className="text-muted-foreground">Not attached to the guide.</p>}
              </div>
            ) : <p className="text-sm text-muted-foreground">No video. The guide is published as a written guide.</p>}
            <div className="flex flex-wrap items-center gap-2">
              <Label className="text-sm">
                {video ? "Replace video" : "Upload video"}
                <Input type="file" accept="video/mp4,video/quicktime" disabled={upload !== null} onChange={(e) => { uploadVideo(e.target.files?.[0]); e.target.value = ""; }} />
              </Label>
              {form.video_id && <Button variant="ghost" onClick={() => { set({ video_id: "" }); setVideo(null); }}>Remove video</Button>}
            </div>
            <p className="text-xs text-muted-foreground">A published guide keeps its current video until you publish the change.</p>
          </Section>

          <Section title="Written guide">
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => insert("\n## Heading\n")}>Heading</Button>
              <Button size="sm" variant="outline" onClick={() => insert("\n1. First step\n2. Second step\n")}>Steps</Button>
              <Button size="sm" variant="outline" onClick={() => insert("\n- Item\n")}>List</Button>
              <Button size="sm" variant="outline" onClick={() => insert("\n> Tip: \n")}>Tip</Button>
              <Button size="sm" variant="outline" onClick={() => insert("[link text](https://)")}>Link</Button>
              <Button size="sm" variant="outline" onClick={() => insert("**bold**")}>Bold</Button>
              <Button size="sm" variant="outline" onClick={() => insert("\n{{feature: key}}\n\n{{/feature}}\n")}>Restricted section</Button>
              <Label className="text-sm">
                Screenshot
                <Input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => { addImage(e.target.files?.[0]); e.target.value = ""; }} />
              </Label>
              {busy === "image" && <Loader2 className="h-4 w-4 animate-spin" />}
            </div>
            <Textarea ref={body} rows={20} className="font-mono text-sm" aria-label="Written guide" {...text("body")} data-testid="input-help-body" />
          </Section>

          <Section title="Chapters and transcript">
            <div className="space-y-2">
              {form.chapters.map((c, i) => (
                <div key={i} className="grid items-center gap-2 md:grid-cols-[6rem_minmax(0,1fr)_16rem_auto]">
                  <Input placeholder="m:ss" aria-label="Start time" value={c.time} onChange={(e) => chapter(i, { time: e.target.value })} />
                  <Input aria-label="Chapter title" value={c.title} onChange={(e) => chapter(i, { title: e.target.value })} />
                  <select className={select} aria-label="Written section" value={c.anchor} onChange={(e) => chapter(i, { anchor: e.target.value })}>
                    <option value="">No written section</option>
                    {headings.map((h) => <option key={h.anchor} value={h.anchor}>{h.title}</option>)}
                  </select>
                  <span className="flex">
                  <Button size="icon" variant="ghost" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="h-4 w-4" /></Button>
                  <Button size="icon" variant="ghost" aria-label="Move down" disabled={i === form.chapters.length - 1} onClick={() => move(i, 1)}><ArrowDown className="h-4 w-4" /></Button>
                  <Button size="icon" variant="ghost" aria-label="Remove chapter" onClick={() => set({ chapters: form.chapters.filter((_, x) => x !== i) })}><Trash2 className="h-4 w-4" /></Button>
                  </span>
                </div>
              ))}
              <Button size="sm" variant="outline" onClick={() => set({ chapters: [...form.chapters, { title: "New chapter", time: "", anchor: "" }] })}>Add chapter</Button>
              <p className="text-xs text-muted-foreground">Only enter times you have checked against the recording. Leave blank otherwise.</p>
            </div>
            <Field label="Transcript" hint="Paste text, or caption file contents (VTT or SRT) to keep the times.">
              <Textarea rows={10} className="font-mono text-sm" {...text("transcript")} />
            </Field>
            <div className="flex flex-wrap items-center gap-2">
              <Label className="text-sm">
                Load a VTT or SRT file
                <Input type="file" accept=".vtt,.srt,text/vtt" onChange={async (e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) set({ transcript: await file.text() }); }} />
              </Label>
              {form.video_id && video?.status === "ready" && (
                <>
                  <Button variant="outline" disabled={Boolean(busy)} onClick={() => run("captions", async () => {
                    if (form.transcript.trim() && !window.confirm("Replace the transcript with the automatic captions?")) return;
                    const { vtt } = await adminHelp.action("video_captions", { videoId: form.video_id });
                    set({ transcript: vtt });
                  })}>Load automatic captions to review</Button>
                  <Button variant="outline" disabled={Boolean(busy)} onClick={() => {
                    if (!window.confirm("Replace the player's captions with this transcript now? This changes the video straight away.")) return;
                    run("captions", async () => {
                      await adminHelp.action("video_apply_captions", { videoId: form.video_id, transcript: parseTranscript(form.transcript) });
                      toast({ title: "Captions sent to the video" });
                    });
                  }}>Use as player captions</Button>
                </>
              )}
            </div>
          </Section>

          {data.revisions.length > 0 && (
            <Section title="History">
              <ul className="space-y-1 text-sm text-muted-foreground">
                {data.revisions.map((r) => <li key={r.id}>{new Date(r.created_at).toLocaleString("en-GB")} · {r.action}{r.created_by ? ` · ${r.created_by}` : ""}</li>)}
              </ul>
            </Section>
          )}
          <div className="flex justify-end">{actions}</div>
        </>
      )}
    </div>
  );
}
