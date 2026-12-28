import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { BESPOKE_PATH, validateBespoke } from '@shared/bespoke.js';

const FIELDS = [
  ['name', 'Offering name', 60], ['subtitle', 'Subtitle', 150], ['priceHeading', 'Pricing heading', 60],
  ['priceDescription', 'Pricing description', 150], ['ctaText', 'Button text', 60], ['ctaUrl', 'Button destination', 500],
];

function Editor({ offering, onSave, saving }) {
  const [draft, setDraft] = useState({ ...offering, benefitsText: offering.benefits.join('\n') });
  const set = (key) => (value) => setDraft((d) => ({ ...d, [key]: value }));
  const type = (key) => (event) => set(key)(event.target.value);
  const { benefitsText, revision, ...rest } = draft;
  const value = { ...rest, benefits: benefitsText.split('\n').map((s) => s.trim()).filter(Boolean) };
  const problem = validateBespoke(value);

  return (
    <div className="space-y-4">
      <label htmlFor="bespoke-published" className="flex items-center gap-2 text-sm">
        <Checkbox id="bespoke-published" data-testid="bespoke-published" checked={draft.published} onCheckedChange={(v) => set('published')(v === true)} />
        Published on the pricing page
      </label>
      <div className="grid gap-3 md:grid-cols-2">
        {FIELDS.map(([key, label, max]) => (
          <div key={key} className="space-y-1">
            <Label htmlFor={`bespoke-${key}`}>{label}</Label>
            <Input id={`bespoke-${key}`} data-testid={`input-bespoke-${key}`} maxLength={max} value={draft[key]} onChange={type(key)} />
            {key === 'ctaUrl' && <p className="text-xs text-muted-foreground">{BESPOKE_PATH} is the built-in enquiry form.</p>}
          </div>
        ))}
      </div>
      <div className="space-y-1">
        <Label htmlFor="bespoke-description">Sales description</Label>
        <Textarea id="bespoke-description" rows={3} maxLength={600} value={draft.description} onChange={type('description')} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="bespoke-benefits">Benefits</Label>
        <Textarea id="bespoke-benefits" rows={6} value={benefitsText} onChange={type('benefitsText')} />
        <p className="text-xs text-muted-foreground">One per line, shown in this order.</p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" data-testid="button-save-bespoke" disabled={saving || Boolean(problem)}
          onClick={() => onSave({ action: 'save_bespoke', revision, offering: value })}>
          {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}Save Signature
        </Button>
        {problem && <p className="text-sm text-destructive" role="status">{problem}</p>}
      </div>
    </div>
  );
}

export default function BespokePanel({ bespoke, onSave, saving }) {
  return (
    <Card data-testid="card-bespoke-admin">
      <CardHeader>
        <CardTitle>Signature</CardTitle>
        <CardDescription>
          An enquiry-only offering shown beside the plans. It has no price, checkout or subscription. Enquiry emails go to the addresses in Workshop settings.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {!bespoke.installed ? (
          <Alert variant={bespoke.unreadable ? 'destructive' : 'default'}><AlertDescription>
            {bespoke.unreadable ? 'The Signature settings could not be read. Reload to try again.' : 'The Signature database update has not been installed yet.'}
          </AlertDescription></Alert>
        ) : (
          <>
            <Editor key={bespoke.offering.revision} offering={bespoke.offering} onSave={onSave} saving={saving} />
            <div className="border-t pt-4">
              <h4 className="text-sm font-semibold">Latest enquiries</h4>
              {!bespoke.enquiries.length ? <p className="text-sm text-muted-foreground">None yet.</p> : (
                <ul className="mt-2 divide-y text-sm">
                  {bespoke.enquiries.map((e) => (
                    <li key={e.id} className="py-2">
                      <details>
                        <summary className="cursor-pointer">
                          {new Date(e.created_at).toLocaleDateString('en-GB')}: {e.organisation_name}, {e.full_name} ({e.reference}){e.reference.startsWith('YM-') && ' · YourMembership Migration'}{e.reference.startsWith('CS-') && ' · Case studies demo'}
                        </summary>
                        <div className="mt-2 space-y-1 text-muted-foreground">
                          <p><a className="underline" href={`mailto:${e.email}`}>{e.email}</a>{[e.job_title, e.telephone, e.website, e.member_count, e.current_system].filter(Boolean).map((v) => ` · ${v}`)}</p>
                          <p className="whitespace-pre-line">{e.message}</p>
                        </div>
                      </details>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
