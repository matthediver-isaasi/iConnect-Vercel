import React, { useCallback, useEffect, useState } from "react";
import { Archive, ChevronDown, ChevronUp, Copy, Eye, FileText, Loader2, Pencil, PlayCircle, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/use-toast";
import { TOPIC_ICONS } from "@/components/help/HelpCenter";
import { AUDIENCES } from "../../../../shared/helpContent.js";
import HelpGuideForm from "./HelpGuideForm";
import { adminHelp } from "./helpAdminApi";

const select = "h-10 rounded-md border bg-background px-3 text-sm";
const emptyTopic = { name: "", description: "", icon_key: "book", sort_order: 99 };

function Topic({ topic, onSave, onDelete }) {
  const [value, setValue] = useState(topic);
  useEffect(() => setValue(topic), [topic]);
  const field = (key) => ({ value: value[key] ?? "", onChange: (e) => setValue((v) => ({ ...v, [key]: e.target.value })) });
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input className="w-20" type="number" aria-label="Order" {...field("sort_order")} />
      <Input className="w-56" aria-label="Topic name" placeholder="New topic" {...field("name")} />
      <Input className="min-w-48 flex-1" aria-label="Description" placeholder="One line description" {...field("description")} />
      <select className={select} aria-label="Icon" {...field("icon_key")}>
        {Object.keys(TOPIC_ICONS).map((key) => <option key={key}>{key}</option>)}
      </select>
      <Button size="sm" variant="outline" disabled={!value.name.trim()} onClick={() => onSave(value)}>{topic.id ? "Save" : "Add"}</Button>
      {topic.id && <Button size="icon" variant="ghost" aria-label="Delete topic" onClick={() => onDelete(topic)}><Trash2 className="h-4 w-4" /></Button>}
    </div>
  );
}

export default function HelpGuidesEditor({ version = 0, onLoaded }) {
  const { toast } = useToast();
  const [data, setData] = useState(null);
  const [editing, setEditing] = useState(null);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [topic, setTopic] = useState("");
  const [audience, setAudience] = useState("");
  const [title, setTitle] = useState("");
  const [newTopic, setNewTopic] = useState(emptyTopic);

  const load = useCallback(async () => {
    try {
      const next = await adminHelp.list();
      setData(next);
      onLoaded?.(next.articles);
    } catch (error) {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    }
  }, [toast, onLoaded]);
  useEffect(() => { load(); }, [load, version]);

  const run = async (action, fields) => {
    try {
      const result = await adminHelp.action(action, fields);
      await load();
      return result;
    } catch (error) {
      toast({ title: "Error", description: error.message, variant: "destructive" });
      return null;
    }
  };

  if (!data) return <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin" /></div>;
  if (editing) {
    return <HelpGuideForm id={editing.id} startInPreview={editing.preview} guides={data.articles} onClose={() => { setEditing(null); load(); }} />;
  }

  const term = search.trim().toLowerCase();
  const filtering = term || status || topic || audience;
  const shown = data.articles.filter((a) => (!term || `${a.title} ${a.slug}`.toLowerCase().includes(term))
    && (status ? a.status === status : a.status !== "archived")
    && (!topic || a.category_id === topic)
    && (!audience || a.audiences.includes(audience)));

  const create = async () => {
    const created = await run("create", { article: { title: title.trim() } });
    if (created) { setTitle(""); setEditing({ id: created.id }); }
  };
  const reorder = (index, by) => {
    const order = data.articles.map((a) => a.id);
    const from = order.indexOf(shown[index].id);
    const to = order.indexOf(shown[index + by].id);
    [order[from], order[to]] = [order[to], order[from]];
    run("reorder", { order });
  };
  const titleOf = (id) => data.articles.find((a) => a.id === id)?.title || "Removed guide";

  return (
    <Tabs defaultValue="guides" className="space-y-4">
      <TabsList>
        <TabsTrigger value="guides">Guides</TabsTrigger>
        <TabsTrigger value="topics">Topics</TabsTrigger>
        <TabsTrigger value="feedback">Feedback</TabsTrigger>
      </TabsList>

      <TabsContent value="guides" className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <Input className="w-72" placeholder="New guide title" value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === "Enter" && title.trim() && create()} />
          <Button onClick={create} disabled={!title.trim()} data-testid="button-new-help-article"><Plus className="h-4 w-4" /> New guide</Button>
        </div>
        <div className="flex flex-wrap gap-2">
          <Input type="search" className="w-72" placeholder="Search title or address" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select className={select} aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Draft and published</option>
            <option value="published">Published</option>
            <option value="draft">Draft</option>
            <option value="archived">Archived</option>
          </select>
          <select className={select} aria-label="Topic" value={topic} onChange={(e) => setTopic(e.target.value)}>
            <option value="">All topics</option>
            {data.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <select className={select} aria-label="Audience" value={audience} onChange={(e) => setAudience(e.target.value)}>
            <option value="">All audiences</option>
            {AUDIENCES.map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}
          </select>
        </div>
        {!shown.length && <Card><CardContent className="py-8 text-center text-muted-foreground" data-testid="help-editor-empty">No guides match. Create one above or change the filters.</CardContent></Card>}
        {shown.map((a, i) => (
          <Card key={a.id} data-testid={`help-editor-row-${a.slug}`}>
            <CardContent className="flex flex-wrap items-center gap-3 p-3">
              <div className="flex h-10 w-16 shrink-0 items-center justify-center overflow-hidden rounded bg-muted">
                {a.poster ? <img src={a.poster} alt="" className="h-full w-full object-cover" /> : a.format === "video" ? <PlayCircle className="h-4 w-4" /> : <FileText className="h-4 w-4" />}
              </div>
              <div className="min-w-0 flex-1">
                <p className="font-medium">{a.title}</p>
                <p className="text-xs text-muted-foreground">
                  {[a.category?.name || "No topic", AUDIENCES.filter((x) => a.audiences.includes(x.key)).map((x) => x.label).join(", "), a.format === "video" ? "Video" : "Written",
                    `${a.last_reviewed_at ? "reviewed" : "updated"} ${new Date(a.last_reviewed_at || a.updated_at).toLocaleDateString("en-GB")}`,
                    a.helpful + a.unhelpful ? `${a.helpful} of ${a.helpful + a.unhelpful} found it helpful` : null].filter(Boolean).join(" · ")}
                </p>
              </div>
              <Badge variant={a.status === "published" ? "default" : "secondary"}>{a.status}</Badge>
              {a.has_draft && <Badge variant="outline">Unpublished changes</Badge>}
              <div className="flex gap-1">
                {!filtering && (
                  <>
                    <Button size="icon" variant="ghost" aria-label="Move up" disabled={i === 0} onClick={() => reorder(i, -1)}><ChevronUp className="h-4 w-4" /></Button>
                    <Button size="icon" variant="ghost" aria-label="Move down" disabled={i === shown.length - 1} onClick={() => reorder(i, 1)}><ChevronDown className="h-4 w-4" /></Button>
                  </>
                )}
                <Button size="icon" variant="ghost" aria-label="Edit" onClick={() => setEditing({ id: a.id })} data-testid={`button-edit-${a.slug}`}><Pencil className="h-4 w-4" /></Button>
                <Button size="icon" variant="ghost" aria-label="Preview" onClick={() => setEditing({ id: a.id, preview: true })}><Eye className="h-4 w-4" /></Button>
                <Button size="icon" variant="ghost" aria-label="Duplicate" onClick={() => run("duplicate", { id: a.id })}><Copy className="h-4 w-4" /></Button>
                {a.status !== "archived" && (
                  <Button size="icon" variant="ghost" aria-label="Archive" onClick={() => window.confirm(`Archive "${a.title}"? It disappears from browsing and search.`) && run("archive", { id: a.id })}><Archive className="h-4 w-4" /></Button>
                )}
              </div>
            </CardContent>
          </Card>
        ))}
      </TabsContent>

      <TabsContent value="topics" className="space-y-2">
        <p className="text-sm text-muted-foreground">The Help Centre only shows topics that have guides the reader can open.</p>
        {data.categories.map((c) => (
          <Topic key={c.id} topic={c} onSave={(category) => run("category_save", { category })} onDelete={(t) => window.confirm(`Delete the topic "${t.name}"?`) && run("category_delete", { id: t.id })} />
        ))}
        <Topic topic={newTopic} onSave={async (category) => { if (await run("category_save", { category })) setNewTopic({ ...emptyTopic }); }} />
      </TabsContent>

      <TabsContent value="feedback" className="space-y-2">
        {!data.comments.length && <p className="text-sm text-muted-foreground">No comments yet.</p>}
        {data.comments.map((f, i) => (
          <Card key={i}>
            <CardContent className="p-3 text-sm">
              <p className="font-medium">{titleOf(f.article_id)} · {f.helpful ? "Helpful" : "Not helpful"}</p>
              <p>{f.comment}</p>
              <p className="text-xs text-muted-foreground">{new Date(f.created_at).toLocaleDateString("en-GB")}</p>
            </CardContent>
          </Card>
        ))}
      </TabsContent>
    </Tabs>
  );
}
