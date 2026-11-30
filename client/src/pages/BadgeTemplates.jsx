import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown, ArrowLeft, ArrowUp, Archive, Circle, Copy, History, Image as ImageIcon, Minus, Plus, QrCode,
  RotateCcw, Save, Send, Square, Trash2, Type,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { useMemberAccess } from '@/hooks/useMemberAccess';
import { badgeTemplatesApi } from '@/lib/badgeTemplatesApi';
import {
  BadgeElementEditor, ColorField, Field, ImageAssetField, NativeSelect, NumberField,
} from '@/components/badge-templates/BadgeElementEditor';
import { BadgePreviewPanel } from '@/components/badge-templates/BadgePreviewPanel';
import { evaluateCondition, badgeSampleValues } from '../../../shared/badgeRenderer/contract.js';

const CAPABILITY = 'events.badge-templates';
const TYPE_META = {
  text: { label: 'Text', icon: Type },
  image: { label: 'Logo / image', icon: ImageIcon },
  rect: { label: 'Colour block', icon: Square },
  ellipse: { label: 'Ellipse', icon: Circle },
  line: { label: 'Line', icon: Minus },
  qr: { label: 'QR code', icon: QrCode },
};
const PRESETS = [
  { label: 'Speaker band', value: 'Speaker', color: '#dc2626' },
  { label: 'Exhibitor band', value: 'Exhibitor', color: '#16a34a' },
  { label: 'VIP band', value: 'VIP', color: '#7c3aed' },
  { label: 'Staff band', value: 'Staff', color: '#0f172a' },
];

function AccessGate({ children }) {
  const { authResolved, isFeatureExcluded, isRoleLoading, memberInfo, memberRole } = useMemberAccess();
  if (!authResolved || isRoleLoading) return <div className="p-12 text-center text-slate-500">Checking access…</div>;
  if (!memberInfo?.role_id || !memberRole || isFeatureExcluded(CAPABILITY)) {
    return (
      <div className="mx-auto max-w-xl p-8">
        <Card><CardContent className="p-10 text-center">
          <h1 className="text-xl font-semibold">Access denied</h1>
          <p className="mt-2 text-slate-600">Your role does not include badge template management.</p>
        </CardContent></Card>
      </div>
    );
  }
  return children;
}

export default function BadgeTemplates() {
  const { templateId } = useParams();
  return <AccessGate>{templateId ? <TemplateDesigner id={templateId} /> : <TemplateLibrary />}</AccessGate>;
}

function versionLabel(template) {
  return template.current_version ? `v${template.current_version} · Current` : 'Not published';
}

function TemplateLibrary() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [archived, setArchived] = useState(false);
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);
  const { data, isLoading, error } = useQuery({ queryKey: ['badge-templates', archived], queryFn: () => badgeTemplatesApi.list(archived) });
  const create = async event => {
    event.preventDefault();
    if (!name.trim()) return;
    setCreating(true);
    try {
      const { template } = await badgeTemplatesApi.create(name.trim());
      await queryClient.invalidateQueries({ queryKey: ['badge-templates'] });
      navigate(`/BadgeTemplates/${template.id}`);
    } catch (err) { toast.error(err.message); }
    finally { setCreating(false); }
  };
  const toggleArchive = async template => {
    try {
      await badgeTemplatesApi.archive(template.id, !template.archived_at);
      await queryClient.invalidateQueries({ queryKey: ['badge-templates'] });
      toast.success(template.archived_at ? 'Template restored' : 'Template archived');
    } catch (err) { toast.error(err.message); }
  };
  const templates = data?.templates || [];
  return (
    <div className="mx-auto max-w-5xl space-y-6 p-6">
      <div>
        <h1 className="text-2xl font-semibold">Badge Templates</h1>
        <p className="mt-1 text-slate-600">Design printed event badges at their real size in millimetres. Publishing creates a new numbered version; earlier versions are kept unchanged.</p>
      </div>
      <Card>
        <CardContent className="p-4">
          <form onSubmit={create} className="flex flex-wrap items-end gap-3">
            <div className="min-w-[240px] flex-1">
              <Field label="New template name" htmlFor="badge-template-name">
                <Input id="badge-template-name" value={name} maxLength={120} onChange={event => setName(event.target.value)} placeholder="Example: Annual Conference delegate badge" />
              </Field>
            </div>
            <Button type="submit" disabled={creating || !name.trim()}><Plus className="mr-1 h-4 w-4" />{creating ? 'Creating…' : 'Create template'}</Button>
          </form>
        </CardContent>
      </Card>
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-medium">{archived ? 'Archived templates' : 'Templates'}</h2>
        <Button variant="ghost" size="sm" onClick={() => setArchived(value => !value)}>{archived ? 'Show active templates' : 'Show archived templates'}</Button>
      </div>
      {error && <p className="text-red-600">{error.message}</p>}
      {isLoading ? <p className="text-slate-500">Loading templates…</p> : !templates.length ? (
        <Card><CardContent className="p-8 text-center text-slate-500">{archived ? 'No archived templates.' : 'No badge templates yet. Create one above.'}</CardContent></Card>
      ) : (
        <div className="divide-y rounded-lg border bg-white">
          {templates.map(template => (
            <div key={template.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div>
                <div className="font-medium">{template.name}</div>
                {template.description && <div className="text-sm text-slate-500">{template.description}</div>}
                <div className="mt-1 flex gap-2">
                  <Badge variant={template.current_version ? 'default' : 'outline'}>{versionLabel(template)}</Badge>
                  <span className="text-xs text-slate-500">Draft revision {template.draft_revision}</span>
                </div>
              </div>
              <div className="flex gap-2">
                {!template.archived_at && <Button size="sm" onClick={() => navigate(`/BadgeTemplates/${template.id}`)}>Open</Button>}
                <Button size="sm" variant="outline" onClick={() => toggleArchive(template)}>
                  {template.archived_at ? <><RotateCcw className="mr-1 h-4 w-4" />Restore</> : <><Archive className="mr-1 h-4 w-4" />Archive</>}
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

let elementCounter = 0;
function newElementId(type, elements) {
  const ids = new Set(elements.map(element => element.id));
  let id;
  do { elementCounter += 1; id = `${type}-${Date.now().toString(36).slice(-4)}${elementCounter}`; } while (ids.has(id));
  return id;
}

function newElement(type, definition) {
  const w = Number(definition.width_mm) || 86;
  const base = { id: newElementId(type, definition.elements), type, x_mm: 5, y_mm: 5, print_layer: 'auto', condition: null };
  switch (type) {
    case 'text': return { ...base, width_mm: Math.max(10, w - 10), height_mm: 10, text: '{{full_name}}', font_family: 'Helvetica', font_size_pt: 16,
      min_font_size_pt: 8, bold: false, italic: false, uppercase: false, color: '#111111', align: 'center', vertical_align: 'middle', overflow: 'shrink', max_lines: 2, line_height: 1.15 };
    case 'image': return { ...base, width_mm: 30, height_mm: 15, asset_id: null, asset_sha256: null, fit: 'contain' };
    case 'rect': return { ...base, width_mm: Math.max(10, w - 10), height_mm: 10, fill: '#2563eb', stroke: null, stroke_width_mm: 0, corner_radius_mm: 0 };
    case 'ellipse': return { ...base, width_mm: 15, height_mm: 15, fill: '#2563eb', stroke: null, stroke_width_mm: 0 };
    case 'line': return { ...base, width_mm: Math.max(10, w - 10), height_mm: 0, stroke: '#111111', stroke_width_mm: 0.5 };
    case 'qr': return { ...base, width_mm: 25, height_mm: 25, field: 'qr_code', color: '#000000', background: '#ffffff', margin_modules: 1, error_correction: 'M' };
    default: throw new Error(type);
  }
}

function presetBand(definition, preset) {
  const w = Number(definition.width_mm) || 86, h = Number(definition.height_mm) || 120;
  const condition = { match: 'all', rules: [{ field: 'registration_type', operator: 'equals', value: preset.value }] };
  const band = { ...newElement('rect', definition), name: `${preset.value} band`, x_mm: 0, y_mm: Math.max(0, h - 12), width_mm: w, height_mm: 12, fill: preset.color, condition };
  const label = { ...newElement('text', { ...definition, elements: [...definition.elements, band] }), name: `${preset.value} label`, x_mm: 0, y_mm: band.y_mm,
    width_mm: w, height_mm: 12, text: preset.value.toUpperCase(), bold: true, color: '#ffffff', font_size_pt: 16, condition };
  return [band, label];
}

function elementTitle(element) {
  if (element.name) return element.name;
  if (element.type === 'text') return element.text?.slice(0, 40) || 'Text';
  return TYPE_META[element.type]?.label || element.type;
}

function TemplateDesigner({ id }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['badge-template', id], queryFn: () => badgeTemplatesApi.get(id) });
  const template = data?.template;
  const [draft, setDraft] = useState(null);
  const [meta, setMeta] = useState({ name: '', description: '' });
  const [revision, setRevision] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [viewVersion, setViewVersion] = useState(null);
  const [versionDefinition, setVersionDefinition] = useState(null);

  useEffect(() => {
    if (!template || dirty) return;
    setDraft(template.draft_definition);
    setMeta({ name: template.name, description: template.description || '' });
    setRevision(template.draft_revision);
  }, [template, dirty]);

  useEffect(() => {
    if (!dirty) return undefined;
    const warn = event => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  useEffect(() => {
    if (viewVersion == null) { setVersionDefinition(null); return; }
    let cancelled = false;
    badgeTemplatesApi.version(id, viewVersion)
      .then(result => { if (!cancelled) setVersionDefinition(result.version.definition); })
      .catch(err => { if (!cancelled) { toast.error(err.message); setViewVersion(null); } });
    return () => { cancelled = true; };
  }, [id, viewVersion]);

  const update = next => { setDraft(next); setDirty(true); };
  const setField = patch => update({ ...draft, ...patch });
  const elements = draft?.elements || [];
  const selected = elements.find(element => element.id === selectedId) || null;
  const sampleValues = useMemo(() => badgeSampleValues(), []);

  if (isLoading || (!draft && !error)) return <div className="p-12 text-center text-slate-500">Loading template…</div>;
  if (error) return <div className="p-8 text-red-600">{error.message}</div>;

  const archived = Boolean(template.archived_at);
  const replaceElement = next => update({ ...draft, elements: elements.map(element => (element.id === next.id ? next : element)) });
  const addElements = added => { update({ ...draft, elements: [...elements, ...added] }); setSelectedId(added[0].id); };
  const move = (index, delta) => {
    const next = [...elements];
    const [item] = next.splice(index, 1);
    next.splice(index + delta, 0, item);
    update({ ...draft, elements: next });
  };
  const orientationChange = orientation => {
    const w = Number(draft.width_mm), h = Number(draft.height_mm);
    const swap = (orientation === 'landscape' && h > w) || (orientation === 'portrait' && w > h);
    setField(swap ? { orientation, width_mm: h, height_mm: w } : { orientation });
  };

  const save = async () => {
    setBusy(true);
    try {
      const result = await badgeTemplatesApi.save(id, { expectedRevision: revision, name: meta.name, description: meta.description, definition: draft });
      queryClient.setQueryData(['badge-template', id], result);
      setDraft(result.template.draft_definition);
      setRevision(result.template.draft_revision);
      setDirty(false);
      queryClient.invalidateQueries({ queryKey: ['badge-templates'] });
      toast.success('Draft saved');
      return true;
    } catch (err) {
      toast.error(err.status === 409 ? `${err.message} Your unsaved changes are still on screen.` : err.message);
      return false;
    } finally { setBusy(false); }
  };

  const publish = async () => {
    if (dirty && !(await save())) return;
    const next = (template.current_version || 0) + 1;
    if (!window.confirm(`Publish this draft as version ${next}? Published versions cannot be changed; later edits become version ${next + 1}.`)) return;
    setBusy(true);
    try {
      const current = queryClient.getQueryData(['badge-template', id])?.template;
      const result = await badgeTemplatesApi.publish(id, current?.draft_revision ?? revision);
      queryClient.setQueryData(['badge-template', id], { template: result.template });
      queryClient.invalidateQueries({ queryKey: ['badge-templates'] });
      toast.success(`Published version ${result.version.version}`);
    } catch (err) { toast.error(err.message); }
    finally { setBusy(false); }
  };

  const leave = () => { if (!dirty || window.confirm('Discard unsaved badge changes?')) navigate('/BadgeTemplates'); };
  const reload = () => { if (!dirty || window.confirm('Discard unsaved changes and reload the saved draft?')) { setDirty(false); refetch(); } };
  const loadVersionIntoDraft = () => {
    if (!versionDefinition) return;
    if (!window.confirm(`Replace the draft with version ${viewVersion}? Nothing is published until you publish again.`)) return;
    update(versionDefinition);
    setViewVersion(null);
    setSelectedId(null);
  };

  return (
    <div className="mx-auto max-w-[1500px] space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="sm" onClick={leave}><ArrowLeft className="mr-1 h-4 w-4" />All templates</Button>
          <div>
            <h1 className="text-xl font-semibold">{meta.name || 'Badge template'}</h1>
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <Badge variant={template.current_version ? 'default' : 'outline'}>{versionLabel(template)}</Badge>
              <span>Draft revision {revision}{dirty ? ' · unsaved changes' : ''}</span>
              {archived && <Badge variant="destructive">Archived</Badge>}
            </div>
          </div>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={reload} disabled={busy}><RotateCcw className="mr-1 h-4 w-4" />Reload</Button>
          <Button variant="outline" size="sm" onClick={save} disabled={busy || archived || !dirty}><Save className="mr-1 h-4 w-4" />Save draft</Button>
          <Button size="sm" onClick={publish} disabled={busy || archived}><Send className="mr-1 h-4 w-4" />Publish</Button>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-[340px_minmax(0,1fr)_380px]">
        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-base">Badge</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <Field label="Name"><Input className="h-9" value={meta.name} maxLength={120} disabled={archived} onChange={event => { setMeta(m => ({ ...m, name: event.target.value })); setDirty(true); }} /></Field>
              <Field label="Description"><Input className="h-9" value={meta.description} maxLength={1000} disabled={archived} onChange={event => { setMeta(m => ({ ...m, description: event.target.value })); setDirty(true); }} /></Field>
              <div className="grid grid-cols-2 gap-2">
                <NumberField disabled={archived} label="Width (mm)" value={draft.width_mm} onChange={width_mm => setField({ width_mm })} step={1} />
                <NumberField disabled={archived} label="Height (mm)" value={draft.height_mm} onChange={height_mm => setField({ height_mm })} step={1} />
                <Field label="Orientation">
                  <NativeSelect disabled={archived} value={draft.orientation} onChange={orientationChange}
                    options={[{ value: 'portrait', label: 'Portrait' }, { value: 'landscape', label: 'Landscape' }]} />
                </Field>
                <ColorField disabled={archived} label="Background" nullable value={draft.background?.color} onChange={color => setField({ background: { ...draft.background, color } })} />
              </div>
              <ImageAssetField disabled={archived} label="Background artwork" assetId={draft.background?.asset_id}
                onChange={ref => setField({ background: { ...draft.background, ...ref } })} />
              {draft.background?.asset_id && (
                <Field label="Artwork fit">
                  <NativeSelect disabled={archived} value={draft.background.fit} onChange={fit => setField({ background: { ...draft.background, fit } })}
                    options={[{ value: 'cover', label: 'Fill badge (crop)' }, { value: 'contain', label: 'Fit inside badge' }, { value: 'stretch', label: 'Stretch' }]} />
                </Field>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-base">Print profile</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <NumberField disabled={archived} label="Resolution (DPI)" value={draft.print_profile?.dpi} step={1}
                onChange={dpi => setField({ print_profile: { ...draft.print_profile, dpi } })} />
              <Field label="The printer produces">
                <NativeSelect disabled={archived} value={draft.print_profile?.output_mode}
                  onChange={output_mode => setField({ print_profile: { ...draft.print_profile, output_mode } })}
                  options={[{ value: 'full_badge', label: 'The full badge' }, { value: 'variable_only', label: 'Variable content only (pre-printed badge stock)' }]} />
              </Field>
              {draft.print_profile?.output_mode === 'variable_only' && (
                <p className="text-xs text-slate-500">Background and pre-printed elements appear in the preview but are left off the printer output. Switch the preview to "Printer output" to check.</p>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-base">Elements</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <div className="grid grid-cols-3 gap-1">
                {Object.entries(TYPE_META).map(([type, { label, icon: Icon }]) => (
                  <Button key={type} type="button" size="sm" variant="outline" disabled={archived} className="h-auto flex-col gap-1 py-2 text-xs"
                    onClick={() => addElements([newElement(type, draft)])}><Icon className="h-4 w-4" />{label}</Button>
                ))}
              </div>
              <Field label="Add a conditional band">
                <NativeSelect disabled={archived} value="" onChange={label => { const preset = PRESETS.find(p => p.label === label); if (preset) addElements(presetBand(draft, preset)); }}
                  options={[{ value: '', label: 'Choose a variant…' }, ...PRESETS.map(p => ({ value: p.label, label: p.label }))]} />
              </Field>
              <ol className="space-y-1">
                {elements.map((element, index) => {
                  const Icon = TYPE_META[element.type]?.icon || Square;
                  let conditional = false;
                  try { conditional = Boolean(element.condition?.rules?.length) && !evaluateCondition(element.condition, sampleValues); } catch { conditional = true; }
                  return (
                    <li key={element.id} className={`flex items-center gap-1 rounded border px-2 py-1 text-sm ${selectedId === element.id ? 'border-slate-900 bg-slate-100' : 'border-slate-200'}`}>
                      <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => setSelectedId(element.id)}>
                        <Icon className="h-4 w-4 shrink-0 text-slate-500" />
                        <span className="truncate">{elementTitle(element)}</span>
                        {element.condition?.rules?.length ? <Badge variant="outline" className="shrink-0 text-[10px]">{conditional ? 'conditional · hidden for test data' : 'conditional'}</Badge> : null}
                      </button>
                      <Button type="button" size="icon" variant="ghost" className="h-7 w-7" disabled={archived || index === 0} onClick={() => move(index, -1)} aria-label="Move back"><ArrowUp className="h-3 w-3" /></Button>
                      <Button type="button" size="icon" variant="ghost" className="h-7 w-7" disabled={archived || index === elements.length - 1} onClick={() => move(index, 1)} aria-label="Move forward"><ArrowDown className="h-3 w-3" /></Button>
                    </li>
                  );
                })}
              </ol>
              {elements.length > 0 && <p className="text-xs text-slate-500">Elements lower in the list are drawn on top.</p>}
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">{viewVersion ? `Version ${viewVersion} (read-only)` : 'Live preview of the draft'}</CardTitle>
          </CardHeader>
          <CardContent>
            {viewVersion && !versionDefinition ? <p className="text-slate-500">Loading version…</p> : (
              <BadgePreviewPanel templateId={id} templateName={meta.name}
                definition={viewVersion ? versionDefinition : draft} version={viewVersion} />
            )}
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-base">{selected ? `${TYPE_META[selected.type]?.label} element` : 'Element settings'}</CardTitle></CardHeader>
            <CardContent>
              {!selected ? <p className="text-sm text-slate-500">Select an element to edit its position, style and display rule.</p> : (
                <div className="space-y-4">
                  <BadgeElementEditor element={selected} onChange={replaceElement} disabled={archived} />
                  <div className="flex gap-2 border-t pt-3">
                    <Button type="button" size="sm" variant="outline" disabled={archived}
                      onClick={() => addElements([{ ...selected, id: newElementId(selected.type, elements), name: selected.name ? `${selected.name} copy` : null }])}>
                      <Copy className="mr-1 h-4 w-4" />Duplicate
                    </Button>
                    <Button type="button" size="sm" variant="destructive" disabled={archived}
                      onClick={() => { update({ ...draft, elements: elements.filter(element => element.id !== selected.id) }); setSelectedId(null); }}>
                      <Trash2 className="mr-1 h-4 w-4" />Delete
                    </Button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-base"><History className="h-4 w-4" />Version history</CardTitle></CardHeader>
            <CardContent className="space-y-2">
              {!template.versions?.length && <p className="text-sm text-slate-500">Not published yet. Publishing saves the draft as version 1.</p>}
              {viewVersion && (
                <div className="flex flex-wrap gap-2 rounded-md bg-slate-50 p-2">
                  <Button size="sm" variant="outline" onClick={() => setViewVersion(null)}>Back to draft</Button>
                  <Button size="sm" variant="outline" disabled={archived || !versionDefinition} onClick={loadVersionIntoDraft}>Copy into draft</Button>
                </div>
              )}
              <ul className="divide-y rounded-md border">
                {(template.versions || []).map(version => (
                  <li key={version.id}>
                    <button type="button" onClick={() => setViewVersion(version.version)}
                      className={`flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-slate-50 ${viewVersion === version.version ? 'bg-slate-100' : ''}`}>
                      <span className="font-medium">v{version.version}{version.version === template.current_version ? ' — Current' : ''}</span>
                      <span className="text-xs text-slate-500">{new Date(version.published_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
