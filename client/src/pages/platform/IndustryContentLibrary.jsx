import { useCallback, useEffect, useState } from 'react';
import { Copy, Loader2, Pencil, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { ICONS_BY_NAME, industryIcon } from '@/components/industryIcons';
import { INDUSTRY_ICONS } from '@shared/industryContent.js';
import IndustryContentView from './IndustryContentView';
import { formatDate, getLibrary, postLibrary } from './industryLibraryApi';

/** Create, edit or duplicate, depending on `mode`. */
function IndustryDialog({ mode, industry, onClose, onSaved }) {
  const [draft, setDraft] = useState(() => ({
    name: mode === 'duplicate' ? `${industry.name} (copy)` : industry?.name || '',
    description: industry?.description || '',
    icon: industry?.icon || 'MoreHorizontal',
    active: false,
  }));
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const set = (key, value) => setDraft((d) => ({ ...d, [key]: value }));
  const title = { create: 'New industry', edit: 'Edit industry', duplicate: 'Duplicate industry' }[mode];

  async function save(event) {
    event.preventDefault();
    setBusy(true); setFailure('');
    try {
      const action = { create: 'create_industry', edit: 'update_industry', duplicate: 'duplicate_industry' }[mode];
      await postLibrary({ action, ...draft, id: industry?.id, revision: industry?.revision });
      onSaved();
    } catch (error) { setFailure(error.message); setBusy(false); }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent>
        <form onSubmit={save} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>
              {mode === 'duplicate'
                ? 'Copies the industry and all of its content. The copy starts switched off.'
                : 'Active industries are offered in the workspace setup wizard.'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="industry-name">Name</Label>
            <Input id="industry-name" data-testid="input-industry-name" required maxLength={80} value={draft.name} onChange={(e) => set('name', e.target.value)} />
          </div>
          {mode !== 'duplicate' && (
            <>
              <div className="space-y-1">
                <Label htmlFor="industry-description">Short description (shown in the setup wizard)</Label>
                <Input id="industry-description" maxLength={200} value={draft.description} onChange={(e) => set('description', e.target.value)} />
              </div>
              <fieldset>
                <legend className="mb-1 text-sm font-medium">Icon</legend>
                <div className="flex flex-wrap gap-1">
                  {INDUSTRY_ICONS.map((name) => {
                    const Icon = ICONS_BY_NAME[name];
                    return (
                      <Button key={name} type="button" size="icon" variant={draft.icon === name ? 'default' : 'outline'} aria-label={name} aria-pressed={draft.icon === name} onClick={() => set('icon', name)}>
                        <Icon className="h-4 w-4" />
                      </Button>
                    );
                  })}
                </div>
              </fieldset>
            </>
          )}
          {mode === 'create' && (
            <label className="flex items-center gap-2 text-sm">
              <Switch checked={draft.active} onCheckedChange={(value) => set('active', value)} />Offer in the setup wizard now
            </label>
          )}
          {failure && <p className="text-sm text-destructive" role="alert">{failure}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={busy || !draft.name.trim()} data-testid="button-save-industry">
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{mode === 'duplicate' ? 'Duplicate' : 'Save'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function IndustryContentLibrary() {
  const [industries, setIndustries] = useState(null);
  const [failure, setFailure] = useState('');
  const [openId, setOpenId] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [toggling, setToggling] = useState(null);

  const load = useCallback(() => getLibrary()
    .then((json) => { setIndustries(json.industries); setFailure(''); })
    .catch((error) => setFailure(error.message)), []);
  useEffect(() => { load(); }, [load]);

  async function toggle(industry, active) {
    setToggling(industry.id); setFailure('');
    try {
      await postLibrary({ action: 'set_industry_active', id: industry.id, active });
      await load();
    } catch (error) { setFailure(error.message); } finally { setToggling(null); }
  }

  const open = industries?.find((i) => i.id === openId);
  if (open) return <IndustryContentView industry={open} onBack={() => { setOpenId(null); load(); }} />;

  return (
    <Card data-testid="industry-content-library">
      <CardHeader className="flex-row flex-wrap items-start justify-between gap-3 space-y-0">
        <div className="space-y-1.5">
          <CardTitle>Industry Content Library</CardTitle>
          <CardDescription>
            Create and manage industry-specific sample content to deliver a realistic, engaging experience for newly provisioned iConnect tenants.
          </CardDescription>
        </div>
        {industries && (
          <Button onClick={() => setDialog({ mode: 'create' })} data-testid="button-new-industry">
            <Plus className="mr-2 h-4 w-4" />New industry
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        {failure && <p className="text-sm text-destructive" role="alert">{failure}</p>}
        {!industries && !failure && <Loader2 className="h-6 w-6 animate-spin" />}
        {industries && (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {industries.map((industry) => {
              const Icon = industryIcon(industry);
              return (
                <li key={industry.id} className="relative flex flex-col gap-3 rounded-lg border bg-card p-4 hover:border-primary/60" data-testid={`card-industry-${industry.code}`}>
                  {/* The name's button covers the card; the controls below sit above it. */}
                  <button type="button" className="flex items-center gap-3 text-left after:absolute after:inset-0 after:rounded-lg" onClick={() => setOpenId(industry.id)} data-testid={`button-open-industry-${industry.code}`}>
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10"><Icon className="h-5 w-5 text-primary" /></span>
                    <span className="font-semibold">{industry.name}</span>
                  </button>
                  <dl className="grid grid-cols-2 gap-1 text-sm">
                    <dt className="text-muted-foreground">Content items</dt><dd className="text-right font-medium">{industry.item_count}</dd>
                    <dt className="text-muted-foreground">Active items</dt><dd className="text-right font-medium">{industry.active_count}</dd>
                    <dt className="text-muted-foreground">Last updated</dt><dd className="text-right">{formatDate(industry.last_updated)}</dd>
                  </dl>
                  <div className="relative z-10 mt-auto flex items-center justify-between border-t pt-3">
                    <label className="flex items-center gap-2 text-sm">
                      <Switch checked={industry.active} disabled={toggling === industry.id} onCheckedChange={(value) => toggle(industry, value)} aria-label={`${industry.name} active`} data-testid={`switch-industry-${industry.code}`} />
                      {industry.active ? 'Active' : 'Inactive'}
                    </label>
                    <div className="flex">
                      <Button variant="ghost" size="icon" aria-label={`Edit ${industry.name}`} onClick={() => setDialog({ mode: 'edit', industry })}><Pencil className="h-4 w-4" /></Button>
                      <Button variant="ghost" size="icon" aria-label={`Duplicate ${industry.name}`} onClick={() => setDialog({ mode: 'duplicate', industry })}><Copy className="h-4 w-4" /></Button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {dialog && <IndustryDialog {...dialog} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); load(); }} />}
      </CardContent>
    </Card>
  );
}
