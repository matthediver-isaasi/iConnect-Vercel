/** Story profile, "generate with AI" and run progress for one industry. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { Textarea } from '@/components/ui/textarea';
import { CONTENT_TYPES, appearanceSummary, contentType, isPersonType } from '@shared/industryContent.js';
import {
  GUIDANCE_FIELDS, MAX_PER_TYPE, PROFILE_FIELDS, assetFields, defaultQuantity, documentFields, profileProblem, quantityProblem,
} from '@shared/industryGeneration.js';
import { AssetView } from './IndustryContentItem';
import { getLibrary, postLibrary } from './industryLibraryApi';

function TextFields({ fields, values, onChange, prefix }) {
  return fields.map((f) => {
    const Control = f.long ? Textarea : Input;
    return (
      <div key={f.key} className="space-y-1">
        <Label htmlFor={`${prefix}-${f.key}`}>{f.label}{f.required ? ' *' : ''}</Label>
        <Control id={`${prefix}-${f.key}`} data-testid={`input-${prefix}-${f.key}`} maxLength={f.max} value={values[f.key] || ''}
          onChange={(e) => onChange({ ...values, [f.key]: e.target.value })} />
      </div>
    );
  });
}

function Frame({ title, description, onClose, onSubmit, children }) {
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto" onInteractOutside={(e) => e.preventDefault()}>
        <form className="space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); onSubmit(); }}>
          <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{description}</DialogDescription></DialogHeader>
          {children}
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function StoryProfileDialog({ industry, onClose, onSaved }) {
  const [profile, setProfile] = useState(() => ({ ...industry.story_profile }));
  const [busy, setBusy] = useState('');
  const [failure, setFailure] = useState('');
  const problem = profileProblem(profile);

  async function run(kind, work) {
    setBusy(kind); setFailure('');
    try { await work(); } catch (error) { setFailure(error.message); } finally { setBusy(''); }
  }
  const draft = () => run('draft', async () => {
    const result = await postLibrary({ action: 'draft_story_profile', industryId: industry.id });
    setProfile(result.profile);
  });
  const save = () => run('save', async () => {
    await postLibrary({ action: 'save_story_profile', industryId: industry.id, revision: industry.revision, profile });
    onSaved();
  });

  return (
    <Frame title="Story profile" onClose={onClose} onSubmit={save}
      description="The fictional organisation all generated content is about. Use invented names only.">
      <TextFields fields={PROFILE_FIELDS} values={profile} onChange={setProfile} prefix="profile" />
      {(failure || problem) && <p className={`text-sm ${failure ? 'text-destructive' : 'text-muted-foreground'}`} role="alert">{failure || problem}</p>}
      <DialogFooter className="gap-2">
        <Button type="button" variant="outline" onClick={draft} disabled={Boolean(busy)} data-testid="button-draft-profile">
          {busy === 'draft' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}Draft with AI
        </Button>
        <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="submit" disabled={Boolean(busy) || Boolean(problem)} data-testid="button-save-profile">Save</Button>
      </DialogFooter>
    </Frame>
  );
}

export function MissingImagesDialog({ industry, count, onClose, onStarted, onEditProfile }) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const missingProfile = profileProblem(industry.story_profile);

  async function start() {
    setBusy(true); setFailure('');
    try {
      const { job } = await postLibrary({ action: 'start_generation', industryId: industry.id, fillImages: true });
      onStarted(job);
    } catch (error) { setFailure(error.message); setBusy(false); }
  }

  return (
    <Frame title="Add missing images" onClose={onClose} onSubmit={start}
      description={`Generates ${count} ${count === 1 ? 'image' : 'images'}, each a paid AI request. Wording and approval are not changed, and existing images are kept.`}>
      {missingProfile && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm">
          <span>Save the story profile for this industry first.</span>
          <Button type="button" size="sm" onClick={onEditProfile}>Story profile</Button>
        </div>
      )}
      {failure && <p className="text-sm text-destructive" role="alert">{failure}</p>}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="submit" data-testid="button-start-missing-images" disabled={busy || Boolean(missingProfile)}>
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}Add images
        </Button>
      </DialogFooter>
    </Frame>
  );
}

export function ReplacePhotosDialog({ industry, people, onClose, onStarted, onEditProfile }) {
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const missingProfile = profileProblem(industry.story_profile);
  const approved = people.filter((p) => p.status === 'active').length;

  async function start() {
    setBusy(true); setFailure('');
    try {
      const { job } = await postLibrary({ action: 'start_generation', industryId: industry.id, replacePhotos: true, confirmOverwrite: confirmed });
      onStarted(job);
    } catch (error) { setFailure(error.message); setBusy(false); }
  }

  return (
    <Frame title="Replace all people photos" onClose={onClose} onSubmit={start}
      description={`Generates a new photo for all ${people.length} members and speakers, including those who already have one. Each is a paid AI request. Names and wording are not changed.`}>
      <p className="text-sm">
        Each person with a new photo becomes inactive. New signups do not receive them, or the content that depends on them, until you approve them with <strong>Review people</strong>. Existing workspaces are not changed.
      </p>
      {missingProfile && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm">
          <span>Save the story profile for this industry first.</span>
          <Button type="button" size="sm" onClick={onEditProfile}>Story profile</Button>
        </div>
      )}
      {approved > 0 && (
        <label className="flex items-center gap-2 rounded-md border border-destructive p-3 text-sm">
          <Checkbox checked={confirmed} onCheckedChange={(v) => setConfirmed(v === true)} data-testid="checkbox-confirm-replace-photos" />
          {approved} of these people are approved (active). Replace their photos and make them inactive.
        </label>
      )}
      {failure && <p className="text-sm text-destructive" role="alert">{failure}</p>}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="submit" data-testid="button-start-replace-photos" disabled={busy || Boolean(missingProfile) || (approved > 0 && !confirmed)}>
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}Replace photos
        </Button>
      </DialogFooter>
    </Frame>
  );
}

/** Replace everything in one section with newly written items. */
export function RegenerateDialog({ industry, type, items, onClose, onStarted, onEditProfile }) {
  const definition = contentType(type);
  const people = isPersonType(type);
  const hasImages = assetFields(type, 'image').length > 0;
  const approved = items.filter((i) => i.status === 'active').length;
  const [images, setImages] = useState(true);
  const [imagesOnly, setImagesOnly] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [guidance, setGuidance] = useState({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const missingProfile = profileProblem(industry.story_profile);
  const name = definition.plural.toLowerCase();

  async function start() {
    setBusy(true); setFailure('');
    try {
      const { job } = await postLibrary({
        action: 'start_generation', industryId: industry.id, regenerateType: type, images: hasImages && images, imagesOnly,
        confirmOverwrite: confirmed, guidance,
      });
      onStarted(job);
    } catch (error) { setFailure(error.message); setBusy(false); }
  }

  return (
    <Frame title={`Regenerate all ${name}`} onClose={onClose} onSubmit={start}
      description={imagesOnly
        ? `Draws new pictures for the ${items.length} ${items.length === 1 ? 'item' : 'items'} here, as paid AI requests. Names and wording are not changed.`
        : `Writes ${items.length} new ${items.length === 1 ? 'item' : 'items'} in place of the current ${name}, as paid AI requests. The current wording cannot be restored.`}>
      {hasImages && (
        <label className="flex items-center gap-2 text-sm font-medium">
          <Checkbox checked={imagesOnly} onCheckedChange={(v) => setImagesOnly(v === true)} data-testid="checkbox-pictures-only" />
          New pictures only: keep the names and wording
        </label>
      )}
      <p className="text-sm">
        {!imagesOnly && people ? 'Each one is a new person, with a new name, profile and photo, drawn from the current mix of backgrounds and ages. ' : ''}
        {!imagesOnly && 'Links between this and other content are kept, but the other content is not rewritten. '}
        Each changed item is inactive until you approve it, so new signups do not receive it, or content that depends on it, until then. Existing workspaces are not changed.
      </p>
      {missingProfile && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm">
          <span>Save the story profile for this industry first.</span>
          <Button type="button" size="sm" onClick={onEditProfile}>Story profile</Button>
        </div>
      )}
      {hasImages && !people && !imagesOnly && (
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={images} onCheckedChange={(v) => setImages(v === true)} data-testid="checkbox-regenerate-images" />
          Also generate new images (slower, and costs more)
        </label>
      )}
      {!imagesOnly && (
        <details className="rounded-md border p-3">
          <summary className="cursor-pointer text-sm font-medium">Optional guidance</summary>
          <div className="mt-3 space-y-3"><TextFields fields={GUIDANCE_FIELDS} values={guidance} onChange={setGuidance} prefix="guidance" /></div>
        </details>
      )}
      {approved > 0 && (
        <label className="flex items-center gap-2 rounded-md border border-destructive p-3 text-sm">
          <Checkbox checked={confirmed} onCheckedChange={(v) => setConfirmed(v === true)} data-testid="checkbox-confirm-regenerate" />
          {approved} of these are approved (active). Replace them and make them inactive.
        </label>
      )}
      {failure && <p className="text-sm text-destructive" role="alert">{failure}</p>}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="submit" data-testid="button-start-regenerate" disabled={busy || Boolean(missingProfile) || (approved > 0 && !confirmed)}>
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}Regenerate
        </Button>
      </DialogFooter>
    </Frame>
  );
}

/** Everyone awaiting approval, side by side, so photos can be checked and approved together. */
export function ReviewPeopleDialog({ people, assets, onClose, onApprove, onEdit, onNewPhoto }) {
  const [held, setHeld] = useState(() => new Set());
  const chosen = people.filter((p) => !held.has(p.id)).map((p) => p.id);
  const toggle = (id) => setHeld((current) => {
    const next = new Set(current);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  return (
    <Frame title="Review people" onClose={onClose} onSubmit={() => onApprove(chosen)}
      description="Members and speakers awaiting approval. Check each photo against the name and description, untick any to hold back, then approve the rest.">
      <ul className="grid gap-3 sm:grid-cols-2">
        {people.map((person) => {
          const asset = assets.find((a) => a.id === person.content.photo);
          return (
            <li key={person.id} className="space-y-2 rounded-lg border p-3 text-sm" data-testid={`card-review-${person.id}`}>
              <label className="flex items-center gap-2 font-medium">
                <Checkbox checked={!held.has(person.id)} onCheckedChange={() => toggle(person.id)} />
                {person.title}
              </label>
              {asset ? <AssetView asset={asset} /> : <p className="text-destructive">No photo</p>}
              <p>{appearanceSummary(person) || 'No description yet'}</p>
              {person.content.appearanceDetails && <p className="text-xs text-muted-foreground">{person.content.appearanceDetails}</p>}
              <div className="flex gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => onEdit(person)}>Edit</Button>
                <Button type="button" size="sm" variant="outline" onClick={() => onNewPhoto(person)}>New photo</Button>
              </div>
            </li>
          );
        })}
      </ul>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>Close</Button>
        <Button type="submit" disabled={!chosen.length} data-testid="button-approve-people">Approve {chosen.length} selected</Button>
      </DialogFooter>
    </Frame>
  );
}

/** `target` is {} for the whole library, {type} for one category or {item}. */
export function GenerateDialog({ industry, items, target, onClose, onStarted, onEditProfile }) {
  const { item, type, photoOnly } = target;
  const [quantities, setQuantities] = useState(() => Object.fromEntries(
    type ? [[type, 5]] : CONTENT_TYPES.map((t) => [t.key, defaultQuantity(t.key)])));
  const canImage = item && assetFields(item.type, 'image').length > 0;
  const canDocument = item && documentFields(item.type, item.content).length > 0;
  const [parts, setParts] = useState({ text: !photoOnly, image: Boolean(photoOnly), document: Boolean(canDocument) });
  const [images, setImages] = useState(true);
  const [confirmed, setConfirmed] = useState(false);
  const [guidance, setGuidance] = useState({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');

  const approved = item?.status === 'active';
  const counts = Object.fromEntries(Object.entries(quantities).map(([k, v]) => [k, v === '' ? 0 : Number(v)]));
  const missingProfile = profileProblem(industry.story_profile);
  const problem = item
    ? (!(parts.text || parts.image || parts.document) ? 'Choose what to generate' : null)
    : quantityProblem(counts, items);
  const tick = (key, label) => (
    <label className="flex items-center gap-2 text-sm">
      <Checkbox checked={parts[key]} data-testid={`checkbox-part-${key}`} onCheckedChange={(v) => setParts((p) => ({ ...p, [key]: v === true }))} />{label}
    </label>
  );

  async function start() {
    setBusy(true); setFailure('');
    try {
      const { job } = await postLibrary({
        action: 'start_generation', industryId: industry.id, guidance,
        ...(item ? { itemId: item.id, parts, confirmOverwrite: approved && confirmed } : { quantities: counts, images }),
      });
      onStarted(job);
    } catch (error) { setFailure(error.message); setBusy(false); }
  }

  const title = item ? `Generate for “${item.title}”` : type ? `Generate ${contentType(type).plural.toLowerCase()}` : 'Generate library';
  return (
    <Frame title={title} onClose={onClose} onSubmit={start}
      description={item ? 'What you choose is replaced. The item is left inactive for you to review.' : 'New items are added as inactive for you to review. Existing items are not changed.'}>
      {missingProfile && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm">
          <span>Save the story profile for this industry first.</span>
          <Button type="button" size="sm" onClick={onEditProfile} data-testid="button-open-profile">Story profile</Button>
        </div>
      )}
      {item ? (
        <div className="space-y-2">
          {tick('text', 'Rewrite the text')}
          {canImage && tick('image', 'New image')}
          {canDocument && tick('document', 'New document')}
          {approved && (
            <label className="flex items-center gap-2 rounded-md border border-destructive p-3 text-sm">
              <Checkbox checked={confirmed} onCheckedChange={(v) => setConfirmed(v === true)} data-testid="checkbox-confirm-overwrite" />
              This item is approved (active). Overwrite it and make it inactive.
            </label>
          )}
        </div>
      ) : (
        <>
          <div className="grid gap-2 sm:grid-cols-2">
            {Object.keys(quantities).map((key) => (
              <label key={key} className="flex items-center justify-between gap-2 text-sm">
                {contentType(key).plural}
                <Input type="number" min={0} max={MAX_PER_TYPE} className="w-20" value={quantities[key]} data-testid={`input-quantity-${key}`}
                  onChange={(e) => setQuantities((q) => ({ ...q, [key]: e.target.value }))} />
              </label>
            ))}
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={images} onCheckedChange={(v) => setImages(v === true)} data-testid="checkbox-images" />
            Also generate images (slower, and costs more)
          </label>
        </>
      )}
      <details className="rounded-md border p-3">
        <summary className="cursor-pointer text-sm font-medium">Optional guidance</summary>
        <div className="mt-3 space-y-3"><TextFields fields={GUIDANCE_FIELDS} values={guidance} onChange={setGuidance} prefix="guidance" /></div>
      </details>
      {(failure || problem) && <p className={`text-sm ${failure ? 'text-destructive' : 'text-muted-foreground'}`} role="alert">{failure || problem}</p>}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="submit" data-testid="button-start-generation"
          disabled={busy || Boolean(problem) || Boolean(missingProfile) || (approved && !confirmed)}>
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}Generate
        </Button>
      </DialogFooter>
    </Frame>
  );
}

/**
 * The industry's latest run. The open page drives it one step per request, so
 * leaving pauses it and "Continue" picks it up where it stopped.
 */
export function useGenerationRun(industryId, reload) {
  const [job, setJob] = useState(null);
  const [working, setWorking] = useState(false);
  const [notice, setNotice] = useState('');
  const stop = useRef(false);
  const active = useRef(false);

  useEffect(() => {
    stop.current = false;
    getLibrary({ industry: industryId, view: 'jobs' })
      .then(({ jobs }) => setJob((current) => current || jobs[0] || null))
      .catch((error) => setNotice(error.message));
    return () => { stop.current = true; };
  }, [industryId]);

  const drive = useCallback(async (first) => {
    setJob(first); setNotice('');
    if (active.current) return;
    active.current = true; stop.current = false; setWorking(true);
    try {
      let current = first;
      while (current.status === 'running' && !stop.current) {
        const result = await postLibrary({ action: 'run_generation', jobId: current.id });
        current = result.job;
        setJob(current);
        if (result.busy) { setNotice('This run is already being worked on. Try Continue again in a few minutes.'); break; }
        if (result.pause) { setNotice(result.message); break; }
        await reload();
      }
    } catch (error) {
      setNotice(`${error.message} Use Continue to carry on.`);
    } finally { active.current = false; setWorking(false); }
  }, [reload]);

  const act = async (action) => {
    setNotice('');
    try {
      const result = await postLibrary({ action, jobId: job.id });
      if (action === 'retry_generation') await drive(result.job);
      else setJob(result.job);
    } catch (error) { setNotice(error.message); }
  };

  return {
    job, working, notice, drive,
    pause: () => { stop.current = true; setNotice('Pausing after the current step…'); },
    cancel: () => { stop.current = true; return act('cancel_generation'); },
    retry: () => act('retry_generation'),
  };
}

const STATUS = { running: 'Unfinished', completed: 'Finished', completed_with_errors: 'Finished with errors', cancelled: 'Cancelled' };

export function GenerationRun({ run }) {
  const { job, working, notice } = run;
  if (!job) return notice ? <p className="text-sm text-muted-foreground">{notice}</p> : null;
  const unfinished = job.status === 'running';
  return (
    <section aria-label="AI generation run" className="space-y-2 rounded-lg border p-3" data-testid="generation-run">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium" role="status">
          {working && <Loader2 className="mr-2 inline h-4 w-4 animate-spin" />}
          {job.title}: {unfinished && working ? 'Generating' : STATUS[job.status]}
          <span className="ml-2 font-normal text-muted-foreground">
            {job.finished} of {job.total} steps · {job.replaced ? `${job.replaced} replaced` : `${job.created} added`}{job.failed ? ` · ${job.failed} failed` : ''}
          </span>
        </p>
        <div className="flex gap-2">
          {unfinished && working && <Button size="sm" variant="outline" onClick={run.pause}>Pause</Button>}
          {unfinished && !working && <Button size="sm" onClick={() => run.drive(job)} data-testid="button-continue-run">Continue</Button>}
          {unfinished && <Button size="sm" variant="outline" onClick={run.cancel} data-testid="button-cancel-run">Cancel run</Button>}
          {job.status === 'completed_with_errors' && <Button size="sm" onClick={run.retry} disabled={working} data-testid="button-retry-run">Retry failed</Button>}
        </div>
      </div>
      <Progress value={job.total ? (job.finished / job.total) * 100 : 0} aria-label="Progress" />
      {unfinished && working && <p className="text-xs text-muted-foreground">Keep this page open. If you leave, you can continue the run later.</p>}
      {notice && <p className="text-sm text-destructive" role="alert">{notice}</p>}
      {job.errors.length > 0 && (
        <ul className="max-h-40 overflow-y-auto text-sm" data-testid="list-run-errors">
          {job.errors.map((e) => <li key={e.step}><span className="font-medium">{e.label}:</span> {e.message}</li>)}
        </ul>
      )}
    </section>
  );
}
