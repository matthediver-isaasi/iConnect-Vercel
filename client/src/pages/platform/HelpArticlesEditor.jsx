import { useState, useEffect, useCallback } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { useToast } from '@/components/ui/use-toast';
import { Loader2, RefreshCw, Sparkles, CheckCircle2, CircleDashed, AlertTriangle } from 'lucide-react';
import HelpArticleContent from '@/components/help/HelpArticleContent';
import HelpGuidesEditor from './HelpGuidesEditor';
import { ROLE_ACCESS_MAP } from '@/lib/roleAccessMap';

const REINDEX_API = '/api/platform/help-articles-reindex';
const MEMBER_REINDEX_API = '/api/platform/member-content-reindex';
const GENERATE_API = '/api/platform/help-articles-generate';

// Canonical list of member/portal pages to build help content for, grouped by
// module. Derived from the same RBAC map the portal navigation uses so the
// coverage view stays in sync with the real pages. Platform-admin-only pages
// are not part of ROLE_ACCESS_MAP, so they're naturally out of scope here.
const PAGE_COVERAGE = ROLE_ACCESS_MAP.map((mod) => ({
  id: mod.id,
  label: mod.label,
  pages: (mod.pages || []).map((page) => ({
    id: page.id,
    label: page.label,
    features: (page.features || []).map((f) => ({ id: f.id, label: f.label })),
  })),
})).filter((mod) => mod.pages.length > 0);

// Human-friendly "x ago" / absolute-time formatter for the reindex status
// readout. Falls back to the raw ISO string if parsing fails.
function formatWhen(iso) {
  if (!iso) return null;
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return iso;
  const diffMs = Date.now() - ts;
  const abs = new Date(ts).toLocaleString();
  if (diffMs < 0) return abs;
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

export default function HelpArticlesEditor() {
  const { toast } = useToast();
  const [articles, setArticles] = useState([]);
  const [reindexing, setReindexing] = useState(false);
  const [memberReindexing, setMemberReindexing] = useState(false);
  const [memberReindexStatus, setMemberReindexStatus] = useState(null);
  const [memberReindexProgress, setMemberReindexProgress] = useState(null);
  const [memberReindexTenant, setMemberReindexTenant] = useState('');
  const [memberReindexType, setMemberReindexType] = useState('all');
  const [memberEmbeddingAllowance, setMemberEmbeddingAllowance] = useState('20');
  const [memberReindexResume, setMemberReindexResume] = useState(null);

  // Guided AI generation review flow (Task #2304).
  const [buildOpen, setBuildOpen] = useState(false);
  const [buildTarget, setBuildTarget] = useState(null); // { mod, page }
  const [buildInstructions, setBuildInstructions] = useState('');
  const [buildDraft, setBuildDraft] = useState(null); // { title, summary, category, body }
  const [buildExplanation, setBuildExplanation] = useState('');
  const [buildExists, setBuildExists] = useState(false);
  const [buildGenerating, setBuildGenerating] = useState(false);
  const [buildConfirming, setBuildConfirming] = useState(false);

  const [version, setVersion] = useState(0);
  const load = useCallback(() => setVersion((v) => v + 1), []);

  // Poll the shared reindex marker so an owner can see whether a member-content
  // rebuild is currently running (or stalled) and when it last completed. Polls
  // faster while a rebuild is in flight, slower once idle.
  const loadMemberReindexStatus = useCallback(async () => {
    try {
      const res = await fetch(`${MEMBER_REINDEX_API}?_=${Date.now()}`, {
        credentials: 'include',
      });
      if (!res.ok) return;
      const data = await res.json().catch(() => null);
      if (data && data.ok) setMemberReindexStatus(data);
    } catch {
      // Best-effort readout; leave the last known status on transient errors.
    }
  }, []);

  useEffect(() => {
    loadMemberReindexStatus();
    const busy =
      memberReindexing ||
      memberReindexStatus?.inProgress ||
      memberReindexStatus?.stale;
    const intervalMs = busy ? 5000 : 30000;
    const id = setInterval(loadMemberReindexStatus, intervalMs);
    return () => clearInterval(id);
  }, [
    loadMemberReindexStatus,
    memberReindexing,
    memberReindexStatus?.inProgress,
    memberReindexStatus?.stale,
  ]);

  const rebuildIndex = async () => {
    setReindexing(true);
    try {
      const res = await fetch(REINDEX_API, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Failed to rebuild AI search index');
      }
      const description =
        `${data.articles} article${data.articles === 1 ? '' : 's'}, ` +
        `${data.chunks} chunk${data.chunks === 1 ? '' : 's'} ` +
        `(${data.embedded} embedded, ${data.reused} reused)` +
        (data.errors ? ` — ${data.errors} failed` : '');
      toast({
        title: data.errors
          ? 'Rebuilt with some errors'
          : 'AI search index rebuilt',
        description,
        variant: data.errors ? 'destructive' : undefined,
      });
    } catch (err) {
      toast({ title: 'Error', description: err.message, variant: 'destructive' });
    } finally {
      setReindexing(false);
    }
  };

  // Drive the member-content reindex slice-by-slice from the browser (Task
  // #2389). Each POST runs one budgeted slice and returns { done, nextCursor,
  // runId, ...counters }; we re-POST with { runId, cursor } until done. Because
  // the super-admin is watching this tab, the browser keeps the run's heartbeat
  // fresh across slices so the "may have stalled" warning never appears on a
  // normal run. If the tab is closed mid-run, the 6h cron reclaims and finishes.
  const rebuildMemberIndex = async (resume = false) => {
    // Safety cap so a bug (not-done with no cursor) can't loop forever. Progress
    // is monotonic, so any real catalog finishes well within this many slices.
    const MAX_SLICES = 1000;
    const totals = { items: 0, chunks: 0, embedded: 0, reused: 0, errors: 0 };
    let runId = null;
    let cursor = resume ? memberReindexResume?.cursor || null : null;
    const scope = {
      tenantId: memberReindexTenant.trim() || null,
      contentType: memberReindexType === 'all' ? null : memberReindexType,
      maxEmbeddingChunks: Number(memberEmbeddingAllowance),
    };
    if (!/^\d+$/.test(memberEmbeddingAllowance) || !Number.isInteger(scope.maxEmbeddingChunks) ||
        scope.maxEmbeddingChunks < 0 || scope.maxEmbeddingChunks > 100 ||
        (scope.tenantId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(scope.tenantId))) {
      toast({ title: 'Invalid rebuild scope', description: 'Use a tenant UUID (or leave blank) and an embedding allowance from 0 to 100.', variant: 'destructive' });
      return;
    }
    if (resume && (memberReindexResume?.scope.tenantId !== scope.tenantId ||
        memberReindexResume?.scope.contentType !== scope.contentType)) {
      toast({ title: 'Scope changed', description: 'Start a new rebuild for the selected tenant and source type.', variant: 'destructive' });
      return;
    }
    let details = [];
    setMemberReindexResume(null);

    setMemberReindexing(true);
    setMemberReindexProgress({ ...totals, state: 'running' });
    try {
      for (let i = 0; i < MAX_SLICES; i++) {
        const res = await fetch(MEMBER_REINDEX_API, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ runId, cursor, ...scope }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || 'Failed to rebuild member AI index');
        }

        if (data.skipped) {
          if (data.reason === 'in_progress') {
            // Only the first slice can hit this — another run already owns it.
            toast({
              title: 'Rebuild already running',
              description:
                'A member content reindex is already in progress. Let it finish, then try again.',
            });
          } else {
            // A newer run superseded ours mid-loop; it will carry on elsewhere.
            toast({
              title: 'Rebuild handed off',
              description:
                'Another rebuild took over this run; it will continue in the background.',
            });
          }
          setMemberReindexProgress(null);
          return;
        }

        runId = data.runId || runId;
        cursor = data.nextCursor || null;
        totals.items += data.items || 0;
        totals.chunks += data.chunks || 0;
        totals.embedded += data.embedded || 0;
        totals.reused += data.reused || 0;
        totals.errors += data.errors || 0;
        details = [...details, ...(Array.isArray(data.details) ? data.details : [])].slice(-200);
        setMemberReindexProgress({ ...totals, details, scope,
          state: data.paused ? 'paused' : data.done ? 'done' : 'running',
          error: data.paused ? data.pauseMessage : null });
        // Keep the status readout (in progress / last completed) in step.
        loadMemberReindexStatus();

        if (data.paused || data.stopReason === 'embedding_budget') {
          // Never auto-resubmit the same oversized source with the same allowance.
          // Explicit resume starts a NEW protected operation, permitting a reviewed
          // budget change without mutating a running operation's authorization.
          setMemberReindexResume(cursor ? { cursor, scope } : null);
          toast({ title: data.stopReason === 'source_deferred'
            ? 'Rebuild paused: source changed or busy' : 'Rebuild paused at embedding limit',
            description: data.pauseMessage || 'Review coverage and explicitly resume.' });
          return;
        }

        if (data.done) {
          const description =
            `${totals.items} content item${totals.items === 1 ? '' : 's'}, ` +
            `${totals.chunks} chunk${totals.chunks === 1 ? '' : 's'} ` +
            `(${totals.embedded} embedded, ${totals.reused} reused)` +
            (totals.errors ? ` — ${totals.errors} failed` : '');
          toast({
            title: totals.errors ? 'Rebuilt with some errors' : 'Member AI index rebuilt',
            description,
            variant: totals.errors ? 'destructive' : undefined,
          });
          return;
        }

        if (!cursor) {
          // Not done but no resume cursor — shouldn't happen; stop to avoid an
          // infinite loop. The 6h cron will pick up any remaining work.
          break;
        }
      }

      // Hit the safety cap (or a missing cursor) without a done signal.
      setMemberReindexProgress(p => ({ ...p, state: 'paused',
        error: 'Automatic continuation stopped before completion. Review the operation before restarting.' }));
      toast({ title: 'Rebuild stopped before completion',
        description: 'No automatic completion is promised. Review the current status before restarting.' });
    } catch (err) {
      toast({ title: 'Error', description: err.message, variant: 'destructive' });
      setMemberReindexProgress((p) =>
        p ? { ...p, state: 'error', error: err.message } : { ...totals, state: 'error', error: err.message }
      );
    } finally {
      setMemberReindexing(false);
      loadMemberReindexStatus();
    }
  };

  // Open the review dialog for a page, pre-filling any remembered instructions.
  const openBuild = (mod, page) => {
    const matched = articles.filter((a) => (a.required_feature || '') === page.id);
    const lastInstructions =
      matched.map((a) => a.generation_instructions).find((v) => v) || '';
    setBuildTarget({ mod, page });
    setBuildInstructions(lastInstructions);
    setBuildDraft(null);
    setBuildExplanation('');
    setBuildExists(matched.length > 0);
    setBuildOpen(true);
  };

  // Generate (or regenerate) a draft in preview mode — nothing is saved yet.
  const generatePreview = async () => {
    if (!buildTarget) return;
    const { mod, page } = buildTarget;
    setBuildGenerating(true);
    try {
      const res = await fetch(GENERATE_API, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'preview',
          featureKey: page.id,
          moduleLabel: mod.label,
          pageLabel: page.label,
          pageFeatures: page.features,
          instructions: buildInstructions,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.ok === false) {
        throw new Error(data.error || 'Failed to generate draft');
      }
      setBuildDraft(data.draft || null);
      setBuildExplanation(data.explanation || '');
      setBuildExists(!!data.exists);
    } catch (err) {
      toast({ title: 'Error', description: err.message, variant: 'destructive' });
    } finally {
      setBuildGenerating(false);
    }
  };

  // Commit the reviewed draft: save + publish + reindex.
  const confirmBuild = async () => {
    if (!buildTarget || !buildDraft) return;
    const { mod, page } = buildTarget;
    setBuildConfirming(true);
    try {
      const res = await fetch(GENERATE_API, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'commit',
          featureKey: page.id,
          moduleLabel: mod.label,
          pageLabel: page.label,
          pageFeatures: page.features,
          instructions: buildInstructions,
          draft: buildDraft,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.ok === false) {
        throw new Error(data.error || 'Failed to save content');
      }
      toast({ title: 'Draft saved', description: `Review "${data.article?.title}" and publish it from the guide list.` });
      setBuildOpen(false);
      await load();
    } catch (err) {
      toast({ title: 'Error', description: err.message, variant: 'destructive' });
    } finally {
      setBuildConfirming(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">Help Centre guides</h2>
          <p className="text-sm text-muted-foreground">One library, shared by every workspace.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            onClick={rebuildIndex}
            disabled={reindexing}
            data-testid="button-rebuild-ai-index"
          >
            {reindexing ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4" />
            )}
            Rebuild AI search index
          </Button>
          <Button
            variant="outline"
            onClick={() => rebuildMemberIndex()}
            disabled={memberReindexing}
            data-testid="button-rebuild-member-ai-index"
          >
            {memberReindexing ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4" />
            )}
            Rebuild member AI index
          </Button>
        </div>
      </div>

      <HelpGuidesEditor version={version} onLoaded={setArticles} />

      <Card data-testid="member-reindex-scope">
        <CardHeader className="py-3">
          <CardTitle className="text-base">Member AI rebuild scope</CardTitle>
          <CardDescription>
            Optional tenant and source limits. The embedding allowance is per slice, not a total-run cap.
            Default 20; choose up to 100. Large pages save progress between batches and become
            searchable only when complete. Rebuilds continue while progress is being made.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-3 md:grid-cols-3">
            <div className="space-y-1">
              <Label htmlFor="member-reindex-tenant">Tenant ID (blank = all tenants)</Label>
              <Input id="member-reindex-tenant" value={memberReindexTenant} disabled={memberReindexing}
                onChange={e => { setMemberReindexTenant(e.target.value); setMemberReindexResume(null); }}
                placeholder="Tenant UUID" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="member-reindex-type">Source type</Label>
              <Select value={memberReindexType} disabled={memberReindexing}
                onValueChange={value => { setMemberReindexType(value); setMemberReindexResume(null); }}>
                <SelectTrigger id="member-reindex-type"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All enabled source types</SelectItem>
                  <SelectItem value="iedit_page">iEdit pages</SelectItem>
                  <SelectItem value="canvas_page">Canvas pages</SelectItem>
                  <SelectItem value="resource">Resources</SelectItem>
                  <SelectItem value="event">Events</SelectItem>
                  <SelectItem value="complex_event">Complex events</SelectItem>
                  <SelectItem value="news_post">News posts</SelectItem>
                  <SelectItem value="blog_post">Blog posts</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="member-reindex-budget">Embedding chunks per slice (0–100)</Label>
              <Input id="member-reindex-budget" type="number" min="0" max="100" step="1"
                value={memberEmbeddingAllowance} disabled={memberReindexing}
                onChange={e => setMemberEmbeddingAllowance(e.target.value)} />
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={memberReindexing} onClick={() => {
              setMemberReindexTenant('fd82da65-aab7-4a5c-85b8-b2febeb2003d');
              setMemberReindexType('iedit_page');
              setMemberReindexResume(null);
            }}>Select GFI iEdit scope</Button>
            {memberReindexResume && <Button disabled={memberReindexing} onClick={() => rebuildMemberIndex(true)}
              data-testid="button-resume-member-reindex">Resume saved position with selected allowance</Button>}
          </div>
        </CardContent>
      </Card>

      {memberReindexStatus && (
        <div
          className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm"
          data-testid="status-member-reindex"
        >
          {memberReindexStatus.inProgress ? (
            <>
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-muted-foreground" />
              <span className="text-foreground">Member AI index rebuild in progress</span>
              {memberReindexStatus.startedAt && (
                <span className="text-muted-foreground">
                  · started {formatWhen(memberReindexStatus.startedAt)}
                </span>
              )}
            </>
          ) : memberReindexStatus.stale ? (
            <>
              <AlertTriangle className="h-4 w-4 shrink-0 text-warning" />
              <span className="text-foreground">
                Member AI index rebuild may have stalled
              </span>
              {memberReindexStatus.heartbeatAt && (
                <span className="text-muted-foreground">
                  · last activity {formatWhen(memberReindexStatus.heartbeatAt)} · a new
                  rebuild can reclaim this operation
                </span>
              )}
            </>
          ) : memberReindexStatus.lastCompletedAt ? (
            <>
              <CheckCircle2 className="h-4 w-4 shrink-0 text-muted-foreground" />
              <span className="text-muted-foreground">
                Member AI index last rebuilt {formatWhen(memberReindexStatus.lastCompletedAt)}
              </span>
            </>
          ) : (
            <>
              <CircleDashed className="h-4 w-4 shrink-0 text-muted-foreground" />
              <span className="text-muted-foreground">
                No member AI index rebuild has completed yet
              </span>
            </>
          )}
        </div>
      )}

      {memberReindexProgress && (
        <div
          className="flex flex-wrap items-center gap-2 text-sm"
          data-testid="progress-member-reindex"
        >
          {memberReindexProgress.state === 'running' && (
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-muted-foreground" />
          )}
          {memberReindexProgress.state === 'done' && (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-muted-foreground" />
          )}
          {['error', 'paused'].includes(memberReindexProgress.state) && (
            <AlertTriangle className="h-4 w-4 shrink-0 text-destructive" />
          )}
          <Badge variant="secondary" data-testid="badge-member-reindex-items">
            {memberReindexProgress.items} items
          </Badge>
          <Badge variant="secondary">{memberReindexProgress.chunks} chunks</Badge>
          <Badge variant="secondary">{memberReindexProgress.embedded} embedded</Badge>
          <Badge variant="secondary">{memberReindexProgress.reused} reused</Badge>
          {memberReindexProgress.details?.at(-1)?.partial && (
            <span className="text-sm text-muted-foreground">
              Saving batches for {memberReindexProgress.details.at(-1).title || 'current page'}
              {' · '}{memberReindexProgress.details.at(-1).pendingChunks} chunks remaining;
              not searchable until complete.
            </span>
          )}
          {memberReindexProgress.errors > 0 && (
            <Badge variant="warning">{memberReindexProgress.errors} failed</Badge>
          )}
          {memberReindexProgress.error && (
            <span className="text-destructive">{memberReindexProgress.error}</span>
          )}
        </div>
      )}

      {memberReindexProgress?.details?.length > 0 && (
        <Card data-testid="member-reindex-coverage">
          <CardHeader className="py-3">
            <CardTitle className="text-base">Source coverage and failures</CardTitle>
            <CardDescription>Latest 200 source reports from this operation. Exclusions are not indexed content.</CardDescription>
          </CardHeader>
          <CardContent className="max-h-96 space-y-3 overflow-y-auto">
            {memberReindexProgress.details.map((detail, index) => (
              <div key={`${detail.sourceId}-${index}`} className="rounded border p-3 text-sm">
                <p className="font-medium">{detail.title || detail.sourceId || 'Source maintenance'} · {detail.contentType}</p>
                {detail.sourceId && <p className="break-all text-xs text-muted-foreground">{detail.sourceId}</p>}
                {detail.error && <p className="text-destructive">{detail.error}</p>}
                {detail.chunks != null && <p>{detail.chunks} chunks</p>}
                {Array.isArray(detail.coverage) && detail.coverage.map((item, i) => (
                  <p key={i} className="text-muted-foreground">
                    {item.elementType || item.type || 'Page'}: {item.code || item.policy || 'Coverage'}
                    {item.detail ? ` — ${item.detail}` : ''}
                  </p>
                ))}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <Card data-testid="help-coverage-section">
        <CardHeader className="py-3">
          <CardTitle className="text-base">Page coverage</CardTitle>
          <p className="text-sm text-muted-foreground">
            Every member/portal page from the app navigation. Build or update AI-drafted
            help content per page — it's saved as a draft gated to that page, for you to
            review and publish.
          </p>
        </CardHeader>
        <CardContent className="space-y-4">
          {PAGE_COVERAGE.map((mod) => (
            <div key={mod.id} className="space-y-2">
              <h3 className="text-sm font-semibold text-muted-foreground">{mod.label}</h3>
              <div className="space-y-2">
                {mod.pages.map((page) => {
                  const matched = articles.filter(
                    (a) => (a.required_feature || '') === page.id
                  );
                  const built = matched.length > 0;
                  const busy =
                    buildTarget?.page?.id === page.id &&
                    (buildGenerating || buildConfirming);
                  return (
                    <div
                      key={page.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3"
                      data-testid={`coverage-row-${page.id}`}
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium">{page.label}</span>
                          {built ? (
                            <Badge variant="default" className="text-xs" data-testid={`coverage-status-${page.id}`}>
                              <CheckCircle2 className="h-3 w-3" />
                              Content built
                            </Badge>
                          ) : (
                            <Badge variant="secondary" className="text-xs" data-testid={`coverage-status-${page.id}`}>
                              <CircleDashed className="h-3 w-3" />
                              No content yet
                            </Badge>
                          )}
                        </div>
                        <p className="mt-1 truncate text-xs text-muted-foreground">
                          {built
                            ? matched.map((a) => a.title).join(', ')
                            : page.id}
                        </p>
                      </div>
                      <Button
                        size="sm"
                        variant={built ? 'outline' : 'default'}
                        onClick={() => openBuild(mod, page)}
                        disabled={busy}
                        data-testid={`button-build-${page.id}`}
                      >
                        {busy ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Sparkles className="h-4 w-4" />
                        )}
                        {built ? 'Update content' : 'Build content'}
                      </Button>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      <Dialog
        open={buildOpen}
        onOpenChange={(o) => {
          if (buildGenerating || buildConfirming) return;
          setBuildOpen(o);
        }}
      >
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {buildExists ? 'Update content' : 'Build content'}
              {buildTarget?.page?.label ? ` — ${buildTarget.page.label}` : ''}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="build-instructions">Instructions for the AI (optional)</Label>
              <Textarea
                id="build-instructions"
                rows={4}
                placeholder="e.g. Cover the workflow stages, agreement signing, and logo upload. Keep it beginner-friendly."
                value={buildInstructions}
                onChange={(e) => setBuildInstructions(e.target.value)}
                data-testid="input-build-instructions"
              />
              <p className="text-xs text-muted-foreground">
                Steer what the article should cover. Nothing is saved until you press
                Confirm. Your instructions are remembered for next time.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant={buildDraft ? 'outline' : 'default'}
                onClick={generatePreview}
                disabled={buildGenerating || buildConfirming}
                data-testid="button-generate-preview"
              >
                {buildGenerating ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Sparkles className="h-4 w-4" />
                )}
                {buildDraft ? 'Regenerate' : 'Generate'}
              </Button>
              {buildDraft && (
                <span className="text-xs text-muted-foreground">
                  Review the text below, then save it as a draft.
                </span>
              )}
            </div>

            {buildGenerating && !buildDraft && (
              <div className="flex items-center justify-center gap-2 py-8 text-muted-foreground">
                <Loader2 className="h-5 w-5 animate-spin" />
                <span className="text-sm">Generating draft…</span>
              </div>
            )}

            {buildExplanation && (
              <div
                className="rounded-md border bg-muted/40 p-3"
                data-testid="build-explanation"
              >
                <p className="text-sm font-medium">What the AI will {buildExists ? 'update' : 'create'}</p>
                <p className="mt-1 text-sm text-muted-foreground">{buildExplanation}</p>
              </div>
            )}

            {buildDraft && (
              <div className="space-y-3" data-testid="build-preview">
                <div className="space-y-1">
                  <p className="text-xs font-medium uppercase text-muted-foreground">Title</p>
                  <p className="font-medium" data-testid="build-preview-title">{buildDraft.title}</p>
                </div>
                {buildDraft.summary && (
                  <div className="space-y-1">
                    <p className="text-xs font-medium uppercase text-muted-foreground">Summary</p>
                    <p className="text-sm text-muted-foreground">{buildDraft.summary}</p>
                  </div>
                )}
                <div className="space-y-1">
                  <p className="text-xs font-medium uppercase text-muted-foreground">Body preview</p>
                  <div className="rounded-md border p-4">
                    <HelpArticleContent body={buildDraft.body} />
                  </div>
                </div>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setBuildOpen(false)}
              disabled={buildConfirming}
              data-testid="button-cancel-build"
            >
              Cancel
            </Button>
            <Button
              onClick={confirmBuild}
              disabled={!buildDraft || buildGenerating || buildConfirming}
              data-testid="button-confirm-build"
            >
              {buildConfirming && <Loader2 className="h-4 w-4 animate-spin" />}
              Save as draft
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </div>
  );
}
