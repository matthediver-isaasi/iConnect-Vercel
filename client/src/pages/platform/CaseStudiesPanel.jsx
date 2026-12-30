import { useEffect, useState } from 'react';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors } from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical, Loader2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import SimpleRichTextEditor from '@/components/SimpleRichTextEditor';
import { caseStudyPath, MAX_STATS, readStudy, slugify } from '@shared/caseStudies.js';

const API = '/api/platform/case-studies';
const NEW = { organisationName: '', stats: [], videoShape: 'portrait', videoSide: 'left', published: false };

async function call(body) {
  const response = await fetch(API, body ? { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { credentials: 'include' });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(json.error || 'The request failed.');
  return json;
}

const LINES = [['organisationName', 'Organisation name'], ['organisationType', 'Organisation type'], ['headline', 'Headline']];
const BLOCKS = [['summary', 'Short summary', 2], ['challenge', 'The challenge', 3], ['change', 'The change', 3], ['impact', 'The impact', 3]];
const FILES = [['logoUrl', 'Organisation logo', 'image/png,image/jpeg,image/webp'], ['thumbnailUrl', 'Thumbnail', 'image/png,image/jpeg,image/webp'],
  ['posterUrl', 'Video poster image', 'image/png,image/jpeg,image/webp'], ['pdfUrl', 'Downloadable PDF', 'application/pdf']];

function Editor({ study, onDone, onCancel }) {
  const [draft, setDraft] = useState(study);
  const [busy, setBusy] = useState('');
  const [failure, setFailure] = useState('');
  const set = (key, value) => setDraft((d) => ({ ...d, [key]: value }));
  const field = (key) => ({ id: `case-${key}`, 'data-testid': `input-case-${key}`, value: draft[key] || '', onChange: (e) => set(key, e.target.value) });
  const problem = readStudy(draft).error;

  async function run(label, work) {
    setBusy(label); setFailure('');
    try { await work(); } catch (error) { setFailure(error.message); } finally { setBusy(''); }
  }
  const upload = (key) => (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) run(key, async () => {
      const { uploadUrl, publicUrl } = await call({ action: 'upload_url', contentType: file.type, size: file.size });
      const sent = await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file });
      if (!sent.ok) throw new Error('The file could not be uploaded.');
      set(key, publicUrl);
    });
  };
  const setStat = (index, key, value) => set('stats', draft.stats.map((s, i) => (i === index ? { ...s, [key]: value } : s)));

  return (
    <div className="space-y-4" data-testid="case-study-editor">
      {LINES.map(([key, label]) => <div key={key} className="space-y-1"><Label htmlFor={`case-${key}`}>{label}</Label><Input {...field(key)} /></div>)}
      {BLOCKS.map(([key, label, rows]) => <div key={key} className="space-y-1"><Label htmlFor={`case-${key}`}>{label}</Label><Textarea rows={rows} {...field(key)} /></div>)}
      <div className="space-y-1">
        <Label>Full case study (shown on its own page, after the sections above)</Label>
        <SimpleRichTextEditor content={draft.storyHtml || ''} onChange={(html) => set('storyHtml', html === '<p></p>' ? '' : html)} />
      </div>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Key statistics (optional)</legend>
        {draft.stats.map((stat, index) => (
          <div key={index} className="flex gap-2">
            <Input aria-label="Statistic value" className="w-32" maxLength={20} value={stat.value} onChange={(e) => setStat(index, 'value', e.target.value)} />
            <Input aria-label="Statistic label" maxLength={100} value={stat.label} onChange={(e) => setStat(index, 'label', e.target.value)} />
            <Button type="button" variant="outline" onClick={() => set('stats', draft.stats.filter((_, i) => i !== index))}>Remove</Button>
          </div>
        ))}
        {draft.stats.length < MAX_STATS && <Button type="button" variant="outline" size="sm" onClick={() => set('stats', [...draft.stats, { value: '', label: '' }])}>Add statistic</Button>}
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1"><Label htmlFor="case-videoPlaybackId">Video: public Mux playback ID (optional)</Label><Input {...field('videoPlaybackId')} /></div>
        <div className="space-y-1">
          <Label htmlFor="case-videoShape">Video shape</Label>
          <select id="case-videoShape" className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm" value={draft.videoShape} onChange={(e) => set('videoShape', e.target.value)}>
            <option value="portrait">Portrait</option><option value="landscape">Landscape</option>
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="case-videoSide">Video position</Label>
          <select id="case-videoSide" data-testid="select-case-video-side" className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm" value={draft.videoSide} onChange={(e) => set('videoSide', e.target.value)}>
            <option value="left">Left</option><option value="right">Right</option>
          </select>
        </div>
        <div className="space-y-1 sm:col-span-2"><Label htmlFor="case-videoCaption">Video caption</Label><Input {...field('videoCaption')} /></div>
      </div>
      {FILES.map(([key, label, accept]) => (
        <div key={key} className="space-y-1">
          <Label htmlFor={`file-${key}`}>{label} (optional)</Label>
          <div className="flex flex-wrap items-center gap-2">
            <Input id={`file-${key}`} type="file" accept={accept} className="max-w-sm" disabled={Boolean(busy)} onChange={upload(key)} />
            {busy === key && <Loader2 className="h-4 w-4 animate-spin" />}
            {draft[key] && <><a href={draft[key]} target="_blank" rel="noreferrer" className="text-sm underline">View</a><Button type="button" variant="ghost" size="sm" onClick={() => set(key, '')}>Remove</Button></>}
          </div>
        </div>
      ))}
      <div className="space-y-1">
        <Label htmlFor="case-slug">Web address</Label>
        <Input {...field('slug')} placeholder={slugify(draft.organisationName)} />
        <p className="text-xs text-muted-foreground">{caseStudyPath(slugify(draft.slug || draft.organisationName))}. Changing it breaks links already shared.</p>
      </div>
      <div className="space-y-1"><Label htmlFor="case-seoTitle">SEO title</Label><Input {...field('seoTitle')} maxLength={80} /></div>
      <div className="space-y-1"><Label htmlFor="case-seoDescription">SEO description</Label><Textarea rows={2} maxLength={200} {...field('seoDescription')} /></div>
      <label className="flex items-center gap-2 text-sm">
        <Checkbox data-testid="case-published" checked={draft.published} onCheckedChange={(v) => set('published', v === true)} />Published on the website
      </label>
      {(failure || problem) && <p className="text-sm text-destructive" role="alert">{failure || problem}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" data-testid="button-save-case-study" disabled={Boolean(busy || problem)} onClick={() => run('save', async () => { await call({ action: 'save', study: draft }); onDone(); })}>
          {busy === 'save' && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save
        </Button>
        <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button>
        {study.id && !study.published && (
          <Button type="button" variant="destructive" disabled={Boolean(busy)}
            onClick={() => { if (window.confirm(`Delete the draft for ${study.organisationName}?`)) run('delete', async () => { await call({ action: 'delete', id: study.id }); onDone(); }); }}>
            Delete draft
          </Button>
        )}
      </div>
    </div>
  );
}

function Row({ study, disabled, onEdit }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: study.id, disabled });
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform), transition }}
      className={`flex items-center gap-3 bg-card py-3 ${isDragging ? 'relative z-10 shadow-md' : ''}`} data-testid={`row-case-${study.slug}`}>
      <button type="button" ref={setActivatorNodeRef} {...attributes} {...listeners} aria-label={`Move ${study.organisationName}`}
        className="cursor-grab touch-none rounded p-1 text-muted-foreground" data-testid={`drag-case-${study.slug}`}>
        <GripVertical className="h-4 w-4" />
      </button>
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{study.organisationName}</p>
        <p className="text-sm text-muted-foreground">{study.headline}</p>
      </div>
      <Badge variant="outline">{study.published ? 'Published' : 'Draft'}</Badge>
      <Button type="button" variant="outline" size="sm" data-testid={`button-edit-case-${study.slug}`} onClick={onEdit}>Edit</Button>
    </li>
  );
}

export default function CaseStudiesPanel() {
  const [studies, setStudies] = useState(null);
  const [failure, setFailure] = useState('');
  const [editing, setEditing] = useState(null);
  const [ordering, setOrdering] = useState(false);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const load = () => call().then((json) => { setStudies(json.studies); setFailure(''); }).catch((error) => setFailure(error.message));
  useEffect(() => { load(); }, []);

  async function reorder({ active, over }) {
    if (!over || active.id === over.id) return;
    const previous = studies.map((s) => s.id);
    const next = arrayMove(studies, previous.indexOf(active.id), previous.indexOf(over.id));
    setStudies(next); setOrdering(true); setFailure('');
    try {
      await call({ action: 'reorder', ids: next.map((s) => s.id), previous });
    } catch (error) {
      await load(); // show what is really saved
      setFailure(error.message);
    } finally { setOrdering(false); }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Case Studies</CardTitle>
        <CardDescription>Customer stories on the public website, shown in the order below. Drag to reorder. Uploaded files can be opened by anyone with the link, including files for drafts.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {failure && <p className="text-sm text-destructive" role="alert">{failure}</p>}
        {editing ? (
          <Editor key={editing.id || 'new'} study={editing} onCancel={() => setEditing(null)} onDone={() => { setEditing(null); load(); }} />
        ) : studies && (
          <>
            <Button type="button" data-testid="button-new-case-study" onClick={() => setEditing(NEW)}>Add case study</Button>
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={reorder}>
              <SortableContext items={studies.map((s) => s.id)} strategy={verticalListSortingStrategy}>
                <ul className="divide-y">
                  {studies.map((study) => <Row key={study.id} study={study} disabled={ordering} onEdit={() => setEditing(study)} />)}
                </ul>
              </SortableContext>
            </DndContext>
            <p className="text-xs text-muted-foreground" role="status">{ordering ? 'Saving the order…' : ''}</p>
          </>
        )}
        {!studies && !failure && <Loader2 className="h-6 w-6 animate-spin" />}
      </CardContent>
    </Card>
  );
}
