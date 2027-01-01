import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, ChevronDown, Copy, Eye, History, Loader2, Pencil, Plus, RefreshCw, SearchCheck, Sparkles, Trash2, ImagePlus, UserCheck, Users } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { CONTENT_MODULES, CONTENT_TYPES, contentType, isPersonType, levelName, planBlock, withOrganisationLogo } from '@shared/industryContent.js';
import { ContentItemEditor, ContentItemPreview } from './IndustryContentItem';
import { Thumbnails, useThumbnailUrls } from './IndustryThumbnails';
import { missingImages } from '@shared/industryGeneration.js';
import {
  GenerateDialog, GenerationRun, MissingImagesDialog, RegenerateDialog, ReplacePhotosDialog, ReviewPeopleDialog, StoryProfileDialog, useGenerationRun,
} from './IndustryGeneration';
import { formatDate, getLibrary, postLibrary } from './industryLibraryApi';
import IndustryProvisionPreview from './IndustryProvisionPreview';

const count = (list) => `${list.length} ${list.length === 1 ? 'item' : 'items'}, ${list.filter((i) => i.status === 'active').length} active`;
const SELECT = 'h-9 rounded-md border border-input bg-background px-2 text-sm';

function ReportDialog({ title, description, onClose, children }) {
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
        <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{description}</DialogDescription></DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

export default function IndustryContentView({ industry, onBack }) {
  const [data, setData] = useState(null);
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [status, setStatus] = useState('');
  const [planCode, setPlanCode] = useState('');
  const [selected, setSelected] = useState(() => new Set());
  const [closed, setClosed] = useState(() => new Set());
  const [editing, setEditing] = useState(null);
  const [previewing, setPreviewing] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [report, setReport] = useState(null);
  const [generating, setGenerating] = useState(null);
  const [profiling, setProfiling] = useState(false);
  const [filling, setFilling] = useState(false);
  const [provisioning, setProvisioning] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [regenerating, setRegenerating] = useState(null);

  const load = useCallback(() => getLibrary({ industry: industry.id })
    .then((json) => {
      setData(json);
      const ids = new Set(json.items.map((i) => i.id));
      setSelected((current) => new Set([...current].filter((id) => ids.has(id))));
    })
    .catch((error) => setFailure(error.message)), [industry.id]);
  useEffect(() => { load(); }, [load]);
  const generation = useGenerationRun(industry.id, load);
  const thumbnails = useThumbnailUrls(data?.assets);

  async function run(work) {
    setBusy(true); setFailure('');
    try { await work(); } catch (error) { setFailure(error.message); } finally { setBusy(false); }
  }
  const change = (body) => run(async () => { await postLibrary({ industryId: industry.id, ...body }); await load(); });

  const items = data?.items || [];
  const people = items.filter((i) => isPersonType(i.type));
  const awaiting = people.filter((i) => i.status !== 'active');
  const plan = data?.plans.find((p) => p.code === planCode) || null;
  const term = search.trim().toLowerCase();
  const visible = items.filter((item) => (!typeFilter || item.type === typeFilter)
    && (!status || item.status === status)
    && (!plan || !planBlock(item, plan))
    && (!term || item.title.toLowerCase().includes(term)));
  const filtered = Boolean(term || typeFilter || status || plan);
  const toggleIn = (setter, key) => setter((current) => {
    const next = new Set(current);
    if (!next.delete(key)) next.add(key);
    return next;
  });
  const referencedBy = (target) => items.filter((i) => !target.some((t) => t.id === i.id)
    && i.refs.some((r) => target.some((t) => t.library_key === r.key))).length;

  const checkReferences = () => run(async () => {
    const result = await getLibrary({ industry: industry.id, view: 'preflight', ...(planCode ? { plan: planCode } : {}) });
    setReport({ kind: 'preflight', ...result });
  });
  const showHistory = () => run(async () => {
    const { entries } = await getLibrary({ industry: industry.id, view: 'audit' });
    setReport({ kind: 'audit', entries });
  });

  return (
    <Card data-testid="industry-content-view">
      <CardHeader className="space-y-3">
        <Button variant="ghost" size="sm" className="w-fit" onClick={onBack} data-testid="button-back-industries">
          <ArrowLeft className="mr-2 h-4 w-4" />All industries
        </Button>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1.5">
            <CardTitle>{industry.name}</CardTitle>
            <CardDescription>
              {count(items)}. Master content only: changes here never alter existing workspaces.
              {!industry.active && ' This industry is inactive.'}
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setGenerating({})} disabled={!data} data-testid="button-generate-library"><Sparkles className="mr-2 h-4 w-4" />Generate library</Button>
            {data && missingImages(data.items).length > 0 && (
              <Button variant="outline" onClick={() => setFilling(true)} data-testid="button-add-missing-images"><ImagePlus className="mr-2 h-4 w-4" />Add missing images ({missingImages(data.items).length})</Button>
            )}
            {people.length > 0 && (
              <Button variant="outline" onClick={() => setReplacing(true)} disabled={generation.job?.status === 'running'} data-testid="button-replace-photos"><Users className="mr-2 h-4 w-4" />Replace people photos ({people.length})</Button>
            )}
            {awaiting.length > 0 && (
              <Button variant="outline" onClick={() => setReviewing(true)} disabled={generation.working} data-testid="button-review-people"><UserCheck className="mr-2 h-4 w-4" />Review people ({awaiting.length})</Button>
            )}
            <Button variant="outline" onClick={() => setProfiling(true)} disabled={!data} data-testid="button-story-profile">Story profile</Button>
            <Button variant="outline" onClick={checkReferences} disabled={busy || !data} data-testid="button-check-references"><SearchCheck className="mr-2 h-4 w-4" />Check references</Button>
            <Button variant="outline" onClick={() => setProvisioning(true)} disabled={!data} data-testid="button-preview-provisioning"><Eye className="mr-2 h-4 w-4" />Preview and test</Button>
            <Button variant="outline" onClick={showHistory} disabled={busy || !data}><History className="mr-2 h-4 w-4" />History</Button>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Input aria-label="Search content" placeholder="Search by title" className="max-w-xs" value={search} onChange={(e) => setSearch(e.target.value)} data-testid="input-search-content" />
          <select aria-label="Filter by type" className={SELECT} value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} data-testid="select-filter-type">
            <option value="">All types</option>
            {CONTENT_TYPES.map((t) => <option key={t.key} value={t.key}>{t.plural}</option>)}
          </select>
          <select aria-label="Filter by status" className={SELECT} value={status} onChange={(e) => setStatus(e.target.value)} data-testid="select-filter-status">
            <option value="">Any status</option><option value="active">Active</option><option value="inactive">Inactive</option>
          </select>
          <select aria-label="Filter by package" className={SELECT} value={planCode} onChange={(e) => setPlanCode(e.target.value)} data-testid="select-filter-plan">
            <option value="">Any package</option>
            {data?.plans.map((p) => <option key={p.code} value={p.code}>Available on {p.name}</option>)}
          </select>
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        {failure && <p className="text-sm text-destructive" role="alert">{failure}</p>}
        {!data && !failure && <Loader2 className="h-6 w-6 animate-spin" />}
        {data && <GenerationRun run={generation} />}
        {data && CONTENT_MODULES.map((module) => {
          const types = CONTENT_TYPES.filter((t) => t.module === module.key && (!typeFilter || t.key === typeFilter));
          if (!types.length) return null;
          const inModule = items.filter((i) => contentType(i.type)?.module === module.key);
          return (
            <section key={module.key} aria-labelledby={`module-${module.key}`} className="space-y-2">
              <h3 id={`module-${module.key}`} className="font-semibold">
                {module.label}
                <span className="ml-2 text-sm font-normal text-muted-foreground">{count(inModule)}</span>
              </h3>
              {types.map((t) => {
                const all = items.filter((i) => i.type === t.key);
                const shown = visible.filter((i) => i.type === t.key);
                const open = !closed.has(t.key);
                const chosen = shown.filter((i) => selected.has(i.id)).map((i) => i.id);
                return (
                  <div key={t.key} className="rounded-lg border" data-testid={`group-${t.key}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2 p-3">
                      <button type="button" className="flex items-center gap-2 text-left" aria-expanded={open} onClick={() => toggleIn(setClosed, t.key)}>
                        <ChevronDown className={`h-4 w-4 transition-transform ${open ? '' : '-rotate-90'}`} />
                        <span className="font-medium">{t.plural}</span>
                        <Badge variant="outline">{all.length} total</Badge>
                        <Badge variant="outline">{all.filter((i) => i.status === 'active').length} active</Badge>
                      </button>
                      <div className="flex gap-2">
                        <Button variant="outline" size="sm" onClick={() => setGenerating({ type: t.key })} data-testid={`button-generate-${t.key}`}><Sparkles className="mr-1 h-4 w-4" />Generate</Button>
                        {all.length > 0 && (
                          <Button variant="outline" size="sm" onClick={() => setRegenerating(t.key)} disabled={generation.job?.status === 'running'} data-testid={`button-regenerate-${t.key}`}><RefreshCw className="mr-1 h-4 w-4" />Regenerate</Button>
                        )}
                        <Button variant="outline" size="sm" onClick={() => setEditing({ type: t.key })} data-testid={`button-add-${t.key}`}><Plus className="mr-1 h-4 w-4" />Add</Button>
                      </div>
                    </div>
                    {open && (
                      <div className="border-t">
                        {shown.length === 0 && <p className="p-3 text-sm text-muted-foreground">{all.length && filtered ? 'Nothing matches the filters.' : 'Nothing added yet.'}</p>}
                        {shown.length > 0 && (
                          <div className="flex flex-wrap items-center gap-3 border-b bg-muted/40 px-3 py-2 text-sm">
                            <label className="flex items-center gap-2">
                              <Checkbox checked={chosen.length === shown.length} data-testid={`checkbox-all-${t.key}`}
                                onCheckedChange={(value) => setSelected((current) => {
                                  const next = new Set(current);
                                  shown.forEach((i) => (value === true ? next.add(i.id) : next.delete(i.id)));
                                  return next;
                                })} />
                              Select all
                            </label>
                            <span className="text-muted-foreground">{chosen.length} selected</span>
                            <Button size="sm" variant="outline" disabled={busy || !chosen.length} onClick={() => change({ action: 'set_status', ids: chosen, status: 'active' })} data-testid={`button-activate-${t.key}`}>Activate</Button>
                            <Button size="sm" variant="outline" disabled={busy || !chosen.length} onClick={() => change({ action: 'set_status', ids: chosen, status: 'inactive' })} data-testid={`button-deactivate-${t.key}`}>Deactivate</Button>
                          </div>
                        )}
                        <ul className="divide-y">
                          {shown.map((item) => (
                            <li key={item.id} className="flex flex-wrap items-center gap-3 px-3 py-2" data-testid={`row-item-${item.id}`}>
                              <Checkbox aria-label={`Select ${item.title}`} checked={selected.has(item.id)} onCheckedChange={() => toggleIn(setSelected, item.id)} />
                              <Thumbnails item={item} items={items} urls={thumbnails} onOpen={() => setPreviewing(item)} />
                              <div className="min-w-0 flex-1 basis-48">
                                <p className="truncate font-medium">{item.title}</p>
                                <p className="text-xs text-muted-foreground">
                                  {item.min_level ? `${levelName(item.min_level)} and above · ` : ''}
                                  {item.creation_method === 'ai' ? 'AI-generated' : 'Manual'} · Created {formatDate(item.created_at)} · Updated {formatDate(item.updated_at)}
                                </p>
                              </div>
                              <label className="flex items-center gap-2 text-sm">
                                <Switch checked={item.status === 'active'} disabled={busy} aria-label={`${item.title} active`}
                                  onCheckedChange={(value) => change({ action: 'set_status', ids: [item.id], status: value ? 'active' : 'inactive' })} />
                                <span className="w-14">{item.status === 'active' ? 'Active' : 'Inactive'}</span>
                              </label>
                              <div className="flex">
                                <Button variant="ghost" size="icon" aria-label={`Preview ${item.title}`} onClick={() => setPreviewing(item)}><Eye className="h-4 w-4" /></Button>
                                <Button variant="ghost" size="icon" aria-label={`Generate with AI for ${item.title}`} onClick={() => setGenerating({ item })} data-testid={`button-generate-item-${item.id}`}><Sparkles className="h-4 w-4" /></Button>
                                <Button variant="ghost" size="icon" aria-label={`Edit ${item.title}`} onClick={() => setEditing(item)}><Pencil className="h-4 w-4" /></Button>
                                <Button variant="ghost" size="icon" aria-label={`Duplicate ${item.title}`} disabled={busy} onClick={() => change({ action: 'duplicate_item', id: item.id })}><Copy className="h-4 w-4" /></Button>
                                <Button variant="ghost" size="icon" aria-label={`Delete ${item.title}`} onClick={() => setDeleting(item)}><Trash2 className="h-4 w-4 text-destructive" /></Button>
                              </div>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                );
              })}
            </section>
          );
        })}

        {editing && (
          <ContentItemEditor industryId={industry.id} item={editing} items={items} assets={data.assets}
            onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />
        )}
        {filling && (
          <MissingImagesDialog industry={data.industry} count={missingImages(data.items).length} onClose={() => setFilling(false)}
            onStarted={(job) => { setFilling(false); generation.drive(job); }}
            onEditProfile={() => { setFilling(false); setProfiling(true); }} />
        )}
        {replacing && (
          <ReplacePhotosDialog industry={data.industry} people={people} onClose={() => setReplacing(false)}
            onStarted={(job) => { setReplacing(false); generation.drive(job); }}
            onEditProfile={() => { setReplacing(false); setProfiling(true); }} />
        )}
        {regenerating && (
          <RegenerateDialog industry={data.industry} type={regenerating} items={items.filter((i) => i.type === regenerating)}
            onClose={() => setRegenerating(null)}
            onStarted={(job) => { setRegenerating(null); generation.drive(job); }}
            onEditProfile={() => { setRegenerating(null); setProfiling(true); }} />
        )}
        {reviewing && (
          <ReviewPeopleDialog people={awaiting} assets={data.assets} onClose={() => setReviewing(false)}
            onApprove={(ids) => { setReviewing(false); change({ action: 'set_status', ids, status: 'active' }); }}
            onEdit={(item) => { setReviewing(false); setEditing(item); }}
            onNewPhoto={(item) => { setReviewing(false); setGenerating({ item, photoOnly: true }); }} />
        )}
        {generating && (
          <GenerateDialog industry={data.industry} items={items} target={generating} onClose={() => setGenerating(null)}
            onStarted={(job) => { setGenerating(null); generation.drive(job); }}
            onEditProfile={() => { setGenerating(null); setProfiling(true); }} />
        )}
      {provisioning && data && <IndustryProvisionPreview industry={industry} plans={data.plans} onClose={() => setProvisioning(false)} />}
        {profiling && <StoryProfileDialog industry={data.industry} onClose={() => setProfiling(false)} onSaved={() => { setProfiling(false); load(); }} />}
        {previewing && <ContentItemPreview item={withOrganisationLogo(previewing, items)} items={items} assets={data.assets} onClose={() => setPreviewing(null)} />}
        {deleting && (
          <ReportDialog title={`Delete “${deleting.title}”?`} onClose={() => setDeleting(null)}
            description="It is removed from the library for good. Existing workspaces are not affected.">
            {referencedBy([deleting]) > 0 && (
              <p className="text-sm text-destructive">Other items ({referencedBy([deleting])}) link to this one. Their links will be left unresolved.</p>
            )}
            <DialogFooter>
              <Button variant="outline" onClick={() => setDeleting(null)}>Cancel</Button>
              <Button variant="destructive" data-testid="button-confirm-delete" onClick={() => { change({ action: 'delete_items', ids: [deleting.id] }); setDeleting(null); }}>Delete</Button>
            </DialogFooter>
          </ReportDialog>
        )}
        {report?.kind === 'preflight' && (
          <ReportDialog title="Reference check" onClose={() => setReport(null)}
            description={`${report.checked} items checked${plan ? ` against the ${plan.name} package` : ''}.`}>
            {report.issues.length === 0 ? (
              <p className="flex items-center gap-2 text-sm" data-testid="text-preflight-clear"><CheckCircle2 className="h-4 w-4 text-green-600" />No unresolved references.</p>
            ) : (
              <ul className="divide-y text-sm" data-testid="list-preflight-issues">
                {report.issues.map((issue, index) => (
                  <li key={index} className="flex items-center justify-between gap-3 py-2">
                    <div>
                      <p className="font-medium">{issue.title} <span className="font-normal text-muted-foreground">({contentType(issue.type)?.label || issue.type}, {issue.status})</span></p>
                      <p>{issue.field ? `${issue.field}: ` : ''}{issue.message}</p>
                    </div>
                    {contentType(issue.type) && (
                      <Button size="sm" variant="outline" onClick={() => { setReport(null); setEditing(items.find((i) => i.id === issue.itemId) || null); }}>Edit</Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </ReportDialog>
        )}
        {report?.kind === 'audit' && (
          <ReportDialog title="History" description="The latest 100 changes to this industry and its content." onClose={() => setReport(null)}>
            <ul className="divide-y text-sm" data-testid="list-library-history">
              {report.entries.map((entry) => (
                <li key={entry.id} className="py-2">
                  <p><span className="font-medium capitalize">{entry.action}</span> {entry.entity === 'industry' ? 'industry ' : entry.entity === 'industry_generation_job' ? 'AI run ' : ''}“{entry.title}”</p>
                  <p className="text-muted-foreground">{entry.actor_email || 'Unknown'} · {new Date(entry.created_at).toLocaleString('en-GB')}</p>
                </li>
              ))}
              {report.entries.length === 0 && <li className="py-2 text-muted-foreground">No changes recorded.</li>}
            </ul>
          </ReportDialog>
        )}
      </CardContent>
    </Card>
  );
}
