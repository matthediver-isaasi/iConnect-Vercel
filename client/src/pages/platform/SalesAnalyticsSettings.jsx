import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useToast } from '@/components/ui/use-toast';
import { Loader2, Save } from 'lucide-react';
import { SALES_ANALYTICS_KEY, isMeasurementId } from '@shared/salesAnalytics.js';

export default function SalesAnalyticsSettings() {
  const { toast } = useToast();
  const [value, setValue] = useState(null); // null until loaded, so a failed load cannot be saved over
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetch(`/api/platform/preferences?key=${SALES_ANALYTICS_KEY}`, { credentials: 'include' })
      .then(async (response) => {
        if (response.status === 404) return setValue({ measurementId: '', privacyUrl: '' });
        if (!response.ok) throw new Error('load failed');
        const saved = (await response.json()).value || {};
        setValue({ measurementId: saved.measurementId || '', privacyUrl: saved.privacyUrl || '' });
      })
      .catch(() => setFailed(true));
  }, []);

  const save = async () => {
    const next = { measurementId: value.measurementId.trim().toUpperCase(), privacyUrl: value.privacyUrl.trim() };
    if (next.measurementId && !isMeasurementId(next.measurementId)) {
      return toast({ title: 'Check the measurement ID', description: 'It should look like G-XXXXXXXXXX.', variant: 'destructive' });
    }
    if (next.privacyUrl && !/^(https:\/\/|\/(?!\/))\S*$/.test(next.privacyUrl)) {
      return toast({ title: 'Check the privacy policy link', description: 'Use a full https:// address.', variant: 'destructive' });
    }
    setSaving(true);
    try {
      const response = await fetch('/api/platform/preferences', {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: SALES_ANALYTICS_KEY, value: next }),
      });
      if (!response.ok) throw new Error();
      setValue(next);
      toast({ title: 'Saved', description: 'isaasi.co.uk picks this up within a minute or so.' });
    } catch {
      toast({ title: 'Could not save', variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>isaasi.co.uk Google Analytics</CardTitle>
        <CardDescription>
          Used on isaasi.co.uk only, after a visitor accepts analytics cookies. Workspace analytics IDs are never used there.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {failed && <p role="alert" className="text-sm text-destructive">This setting could not be loaded. Reload the page to try again.</p>}
        <div className="space-y-2">
          <Label htmlFor="sales-ga4">GA4 measurement ID</Label>
          <Input id="sales-ga4" placeholder="G-XXXXXXXXXX" disabled={!value} value={value?.measurementId || ''}
            onChange={(event) => setValue({ ...value, measurementId: event.target.value })} data-testid="input-sales-ga4" />
        </div>
        <div className="space-y-2">
          <Label htmlFor="sales-privacy">Privacy policy link</Label>
          <Input id="sales-privacy" placeholder="https://…" disabled={!value} value={value?.privacyUrl || ''}
            onChange={(event) => setValue({ ...value, privacyUrl: event.target.value })} data-testid="input-sales-privacy" />
          <p className="text-sm text-muted-foreground">Shown with the cookie banner. UK rules expect visitors to be able to read one.</p>
        </div>
        <Button onClick={save} disabled={!value || saving} data-testid="button-save-sales-analytics">
          {saving ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Save className="w-4 h-4 mr-2" />}
          Save analytics
        </Button>
      </CardContent>
    </Card>
  );
}
