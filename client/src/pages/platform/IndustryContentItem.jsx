/** Editor and preview for one library item, both drawn from the type registry. */
import { useEffect, useState } from 'react';
import DOMPurify from 'dompurify';
import { Loader2 } from 'lucide-react';
import SimpleRichTextEditor from '@/components/SimpleRichTextEditor';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { CONTENT_TYPES, MIN_LEVELS, PLACEHOLDERS_HELP, acceptsType, blankContent, contentType, levelName, readItem } from '@shared/industryContent.js';
import { postLibrary, uploadAsset } from './industryLibraryApi';

const SELECT = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm';
const ACCEPT = { image: '.png,.jpg,.jpeg,.webp', document: '.pdf,.docx,.xlsx,.pptx' };
const typeLabel = (key) => contentType(key)?.label || key;

/** A short-lived link to a private library file. */
export function AssetView({ asset }) {
  const [url, setUrl] = useState('');
  const [failure, setFailure] = useState('');
  useEffect(() => {
    let current = true;
    setUrl(''); setFailure('');
    postLibrary({ action: 'asset_url', id: asset.id })
      .then((json) => { if (current) setUrl(json.url); })
      .catch((error) => { if (current) setFailure(error.message); });
    return () => { current = false; };
  }, [asset.id]);
  if (failure) return <p className="text-sm text-destructive">{failure}</p>;
  if (!url) return <Loader2 className="h-4 w-4 animate-spin" />;
  return asset.kind === 'image'
    ? <img src={url} alt={asset.file_name} className="max-h-48 rounded-md border" />
    : <a href={url} target="_blank" rel="noreferrer" className="text-sm underline">{asset.file_name}</a>;
}

function Field({ field, value, onChange, candidates, asset, onUpload, uploading }) {
  const id = `item-${field.key}`;
  const common = { id, 'data-testid': `input-item-${field.key}` };
  if (field.kind === 'textarea') return <Textarea {...common} rows={3} maxLength={field.max} value={value || ''} onChange={(e) => onChange(e.target.value)} />;
  if (field.kind === 'richtext') return <SimpleRichTextEditor id={id} aria-label={field.label} content={value || ''} onChange={(html) => onChange(html === '<p></p>' ? '' : html)} />;
  if (field.kind === 'number') return <Input {...common} type="number" min={field.min} max={field.max} step={field.integer ? 1 : '0.01'} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
  if (field.kind === 'select') {
    return <select {...common} className={SELECT} value={value || ''} onChange={(e) => onChange(e.target.value)}>{!field.required && <option value="">Not set</option>}{field.options.map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select>;
  }
  if (field.kind === 'ref') {
    return (
      <select {...common} className={SELECT} value={value || ''} onChange={(e) => onChange(e.target.value)}>
        <option value="">None</option>
        {value && !candidates.some((c) => c.library_key === value) && <option value={value}>Missing item</option>}
        {candidates.map((c) => <option key={c.id} value={c.library_key}>{c.title}{c.status === 'inactive' ? ' (inactive)' : ''}</option>)}
      </select>
    );
  }
  if (field.kind === 'refs') {
    const chosen = value || [];
    const missing = chosen.filter((key) => !candidates.some((c) => c.library_key === key));
    const toggle = (key) => onChange(chosen.includes(key) ? chosen.filter((k) => k !== key) : [...chosen, key]);
    return (
      <div className="max-h-40 space-y-1 overflow-y-auto rounded-md border p-2" role="group" aria-label={field.label}>
        {missing.map((key) => (
          <label key={key} className="flex items-center gap-2 text-sm text-destructive"><Checkbox checked onCheckedChange={() => toggle(key)} />Missing item</label>
        ))}
        {candidates.map((c) => (
          <label key={c.id} className="flex items-center gap-2 text-sm">
            <Checkbox checked={chosen.includes(c.library_key)} onCheckedChange={() => toggle(c.library_key)} />
            {c.title}{(!field.refType || Array.isArray(field.refType)) && <span className="text-muted-foreground">({typeLabel(c.type)})</span>}
          </label>
        ))}
        {!candidates.length && !missing.length && <p className="text-sm text-muted-foreground">Nothing to link to yet.</p>}
      </div>
    );
  }
  if (field.kind === 'asset') {
    return (
      <div className="space-y-2">
        <Input {...common} type="file" accept={ACCEPT[field.assetKind]} disabled={uploading}
          onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) onUpload(file); }} />
        {uploading && <Loader2 className="h-4 w-4 animate-spin" />}
        {value && (
          <div className="flex flex-wrap items-center gap-2">
            {asset ? <AssetView asset={asset} /> : <span className="text-sm text-destructive">The file is missing.</span>}
            <Button type="button" variant="ghost" size="sm" onClick={() => onChange('')}>Remove</Button>
          </div>
        )}
      </div>
    );
  }
  return <Input {...common} maxLength={field.max} value={value || ''} onChange={(e) => onChange(e.target.value)} />;
}

export function ContentItemEditor({ industryId, item, items, assets, onClose, onSaved }) {
  const definition = contentType(item.type);
  const [draft, setDraft] = useState(() => ({
    title: '', status: 'active', ...item, minLevel: item.min_level || '',
    content: item.id ? { ...item.content } : blankContent(item.type),
  }));
  const [files, setFiles] = useState(assets);
  const [uploading, setUploading] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const set = (key, value) => setDraft((d) => ({ ...d, [key]: value }));
  const setContent = (key, value) => setDraft((d) => ({ ...d, content: { ...d.content, [key]: value } }));
  const problem = definition ? readItem(draft).error : 'This content type is not supported by this version.';

  async function upload(key, file) {
    setUploading(key); setFailure('');
    try {
      const asset = await uploadAsset(file);
      setFiles((current) => [...current, asset]);
      setContent(key, asset.id);
    } catch (error) { setFailure(error.message); } finally { setUploading(''); }
  }

  async function save(event) {
    event.preventDefault();
    setBusy(true); setFailure('');
    try {
      const { id, revision, type, title, content, status, minLevel } = draft;
      await postLibrary({ action: 'save_item', industryId, item: { id, revision, type, title, content, status, minLevel } });
      onSaved();
    } catch (error) { setFailure(error.message); setBusy(false); }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      {/* A stray click outside must not throw away what has been written. */}
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto" onInteractOutside={(e) => e.preventDefault()}>
        <form onSubmit={save} className="space-y-4" noValidate data-testid="content-item-editor">
          <DialogHeader>
            <DialogTitle>{item.id ? 'Edit' : 'Add'} {typeLabel(item.type).toLowerCase()}</DialogTitle>
            <DialogDescription>Sample content only. Use fictional people and organisations. {PLACEHOLDERS_HELP}</DialogDescription>
          </DialogHeader>
          {definition && !definition.titleFrom && (
            <div className="space-y-1">
              <Label htmlFor="item-title">Title</Label>
              <Input id="item-title" data-testid="input-item-title" maxLength={200} value={draft.title} onChange={(e) => set('title', e.target.value)} />
            </div>
          )}
          {definition?.fields.map((field) => (
            <div key={field.key} className="space-y-1">
              <Label htmlFor={`item-${field.key}`}>{field.label}{field.required ? ' *' : ''}</Label>
              {field.hint && <p className="text-xs text-muted-foreground">{field.hint}</p>}
              <Field field={field} value={draft.content[field.key]} onChange={(value) => setContent(field.key, value)}
                candidates={items.filter((i) => i.id !== item.id && acceptsType(field, i.type))}
                asset={files.find((a) => a.id === draft.content[field.key])}
                uploading={uploading === field.key} onUpload={(file) => upload(field.key, file)} />
            </div>
          ))}
          <div className="grid gap-3 border-t pt-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="item-min-level">Minimum package level</Label>
              <select id="item-min-level" className={SELECT} value={draft.minLevel} onChange={(e) => set('minLevel', e.target.value)}>
                <option value="">Any package with the module</option>
                {MIN_LEVELS.map((level) => <option key={level.key} value={level.key}>{level.name} and above</option>)}
              </select>
            </div>
            <label className="flex items-center gap-2 self-end pb-2 text-sm">
              <Switch checked={draft.status === 'active'} onCheckedChange={(value) => set('status', value ? 'active' : 'inactive')} />Active
            </label>
          </div>
          {(failure || problem) && <p className={`text-sm ${failure ? 'text-destructive' : 'text-muted-foreground'}`} role="alert">{failure || problem}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={busy || Boolean(uploading) || Boolean(problem)} data-testid="button-save-item">
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function PreviewValue({ field, value, items, assets }) {
  if (field.kind === 'richtext') {
    return <div className="prose prose-sm max-w-none dark:prose-invert" dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(value) }} />;
  }
  if (field.kind === 'asset') {
    const asset = assets.find((a) => a.id === value);
    return asset ? <AssetView asset={asset} /> : <p className="text-destructive">The file is missing.</p>;
  }
  if (field.kind === 'ref' || field.kind === 'refs') {
    return <p>{[value].flat().map((key) => items.find((i) => i.library_key === key)?.title || 'Missing item').join(', ')}</p>;
  }
  if (field.kind === 'select') return <p>{field.options.find(([v]) => v === value)?.[1] || value}</p>;
  return <p className="whitespace-pre-wrap break-words">{value}</p>;
}

export function ContentItemPreview({ item, items, assets, onClose }) {
  const fields = CONTENT_TYPES.find((t) => t.key === item.type)?.fields || [];
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto" data-testid="content-item-preview">
        <DialogHeader>
          <DialogTitle>{item.title}</DialogTitle>
          <DialogDescription>
            {typeLabel(item.type)} · {item.status === 'active' ? 'Active' : 'Inactive'}
            {item.min_level ? ` · ${levelName(item.min_level)} and above` : ''}
          </DialogDescription>
        </DialogHeader>
        <dl className="space-y-3 text-sm">
          {fields.filter((f) => ![undefined, ''].includes(item.content[f.key]) && item.content[f.key]?.length !== 0).map((field) => (
            <div key={field.key}>
              <dt className="font-medium text-muted-foreground">{field.label}</dt>
              <dd><PreviewValue field={field} value={item.content[field.key]} items={items} assets={assets} /></dd>
            </div>
          ))}
        </dl>
      </DialogContent>
    </Dialog>
  );
}
