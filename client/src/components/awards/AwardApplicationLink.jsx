import React, { useEffect, useState } from 'react';
import { Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export default function AwardApplicationLink({ award, forms }) {
  const [message, setMessage] = useState('');
  const slug = award.form_slug || forms.find(form => form.id === award.form_id)?.slug;
  const url = award.form_id && slug ? new URL('/FormView', window.location.origin) : null;
  if (url) {
    url.searchParams.set('slug', slug);
    url.searchParams.set('award_id', award.id);
  }
  const link = url?.href || '';
  useEffect(() => { setMessage(''); }, [link]);
  if (!award.form_id) return null;
  if (!link) return <p className="awards-help mb-4">The saved form’s application link is unavailable. Reload the competition to retrieve its current form details.</p>;
  return <div className="rounded-lg border p-4 mb-4 space-y-3 min-w-0">
    <Label htmlFor="award-application-link">Competition application link</Label>
    <p className="awards-help">Share this link, not the ordinary form link, so entries are registered against this competition. Applications are accepted only while the competition is open and within its application dates.</p>
    <Input id="award-application-link" readOnly value={link} onFocus={event => event.target.select()} />
    <Button type="button" variant="outline" onClick={async () => {
      try {
        await navigator.clipboard.writeText(link);
        setMessage('Application link copied.');
      } catch {
        setMessage('Could not copy automatically. Select the link above and copy it manually.');
      }
    }}><Copy className="h-4 w-4 mr-2" />Copy application link</Button>
    {message && <p role="status" className="awards-help">{message}</p>}
  </div>;
}
