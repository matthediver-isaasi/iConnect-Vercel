/** What a new workspace would receive from an industry, and a test run of it. */
import { useEffect, useRef, useState } from 'react';
import { ExternalLink, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Progress } from '@/components/ui/progress';
import { getLibrary, postLibrary } from './industryLibraryApi';

const SELECT = 'h-9 rounded-md border border-input bg-background px-2 text-sm';
const PAUSE_MS = 1500;

function Reasons({ title, rows }) {
  if (!rows.length) return null;
  return (
    <details className="rounded-md border p-3">
      <summary className="cursor-pointer text-sm font-medium">{title} ({rows.length})</summary>
      <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
        {rows.map((row, index) => <li key={index}><span className="text-foreground">{row.type}: {row.title}</span>. {row.reason}</li>)}
      </ul>
    </details>
  );
}

export default function IndustryProvisionPreview({ industry, plans, onClose }) {
  const [planCode, setPlanCode] = useState(() => (plans.find((p) => p.code === 'growth') || plans[0])?.code || '');
  const [preview, setPreview] = useState(null);
  const [failure, setFailure] = useState('');
  const [run, setRun] = useState(null);
  const [working, setWorking] = useState(false);
  const open = useRef(true);

  useEffect(() => { open.current = true; return () => { open.current = false; }; }, []);
  useEffect(() => {
    let current = true;
    setPreview(null); setFailure('');
    getLibrary({ industry: industry.id, view: 'provision', plan: planCode })
      .then((json) => { if (current) setPreview(json); })
      .catch((error) => { if (current) setFailure(error.message); });
    return () => { current = false; };
  }, [industry.id, planCode]);

  async function follow(started) {
    let { job } = started;
    setRun(started);
    while (open.current && ['pending', 'running'].includes(job?.status)) {
      const next = await postLibrary({ action: 'run_test_provision', tenantId: started.tenantId });
      // No movement means another worker holds the job; wait for it.
      if (next.job?.done === job.done) await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
      job = next.job;
      setRun({ ...started, job });
    }
  }

  async function act(work) {
    setWorking(true); setFailure('');
    try { await work(); } catch (error) { setFailure(error.message); } finally { setWorking(false); }
  }
  const start = () => act(async () => follow(await postLibrary({ action: 'test_provision', industryId: industry.id, planCode })));
  const resume = () => act(async () => {
    const next = await postLibrary({ action: 'run_test_provision', tenantId: run.tenantId });
    await follow({ ...run, job: next.job });
  });

  const job = run?.job;
  return (
    <Dialog open onOpenChange={(value) => { if (!value) onClose(); }}>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Preview and test: {industry.name}</DialogTitle>
          <DialogDescription>What a new workspace on a package would receive from this library.</DialogDescription>
        </DialogHeader>
        <label className="flex items-center gap-2 text-sm">
          Package
          <select className={SELECT} value={planCode} disabled={working} onChange={(e) => { setRun(null); setPlanCode(e.target.value); }} data-testid="select-preview-plan">
            {plans.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}
          </select>
        </label>
        {failure && <p className="text-sm text-destructive" role="alert">{failure}</p>}
        {!preview && !failure && <Loader2 className="h-6 w-6 animate-spin" />}
        {preview && (
          <div className="space-y-4">
            {!preview.installed && <p className="text-sm text-destructive">The sample content database updates are not installed, so workspaces are given the built-in sample packs.</p>}
            <p className="text-sm text-muted-foreground" data-testid="text-signup-would-use">
              A workspace signing up today would be given: {preview.installed ? preview.signupWouldUse : 'the built-in sample packs'}.
              {!preview.industry.active && ' This industry is not switched on yet.'}
            </p>
            <table className="w-full text-sm">
              <thead><tr className="text-left text-muted-foreground"><th className="py-1 font-medium">Category</th><th className="py-1 text-right font-medium">Included</th><th className="py-1 text-right font-medium">In library</th></tr></thead>
              <tbody>
                {preview.categories.map((row) => (
                  <tr key={row.type} className="border-t"><td className="py-1">{row.label}</td><td className="py-1 text-right" data-testid={`text-included-${row.type}`}>{row.included}</td><td className="py-1 text-right">{row.total}</td></tr>
                ))}
              </tbody>
            </table>
            <Reasons title="Missing dependencies" rows={preview.missingDependencies} />
            <Reasons title="Excluded" rows={preview.excluded} />
            {preview.examples.length > 0 && (
              <details className="rounded-md border p-3">
                <summary className="cursor-pointer text-sm font-medium">Representative content</summary>
                <ul className="mt-2 space-y-2 text-sm">
                  {preview.examples.map((example, index) => (
                    <li key={index}><p className="font-medium">{example.type}: {example.title}</p><p className="text-muted-foreground">{example.text}</p></li>
                  ))}
                </ul>
              </details>
            )}
            <div className="space-y-2 border-t pt-3">
              <p className="text-sm text-muted-foreground">A test run creates a separate test workspace with this content. It works before the industry is switched on. Delete it from Tenants when you have finished.</p>
              {!run && (
                <Button onClick={start} disabled={working || !preview.installed || !preview.included} data-testid="button-test-provision">
                  {working && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Run test provisioning
                </Button>
              )}
              {job && (
                <div className="space-y-2" data-testid="panel-test-run">
                  <Progress value={job.total ? (job.done / job.total) * 100 : 0} aria-label="Test run progress" />
                  <p className="text-sm" role="status">
                    {job.status === 'complete' ? 'Test workspace ready.' : job.status === 'failed' ? job.error : `Creating: ${job.done} of ${job.total}`}
                  </p>
                  <Reasons title="Skipped" rows={job.skipped} />
                  <div className="flex flex-wrap gap-2">
                    {job.status !== 'complete' && !working && <Button variant="outline" onClick={resume}>Continue</Button>}
                    <Button variant="outline" asChild><a href={run.portalUrl} target="_blank" rel="noreferrer"><ExternalLink className="mr-2 h-4 w-4" />Open test workspace</a></Button>
                    {run.setupUrl && <Button variant="outline" asChild><a href={run.setupUrl} target="_blank" rel="noreferrer">Set a password for it</a></Button>}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
