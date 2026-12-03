import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { base44 } from "@/api/base44Client";

// Where Direct Debit (GoCardless) payments are recorded in the accounting
// system. Payments queued for accounting keep the value captured when they
// were queued; a change here applies to payments queued afterwards.
export const GOCARDLESS_BANK_FIELDS = [
  {
    key: 'xero_gocardless_bank_account_code',
    label: 'Xero bank account (code or exact name)',
    placeholder: 'e.g. GoCardless-GBP',
    help: 'The Xero bank account that individual GoCardless payments are recorded in, not the account the payouts land in. Use its code if it has one, otherwise its name exactly as shown in Xero (Accounting → Chart of accounts). If the account is renamed in Xero, update it here too.',
    pattern: /^[^"\\\u0000-\u001f]{1,150}$/,
    invalid: 'Enter the Xero account code or its exact name (quotes and backslashes are not allowed).',
  },
  {
    key: 'quickbooks_gocardless_bank_account_id',
    label: 'QuickBooks bank account ID',
    placeholder: 'Numeric account ID',
    help: 'Only needed if you invoice through QuickBooks.',
    pattern: /^\d+$/,
    invalid: 'Enter the numeric QuickBooks account ID.',
  },
];

export function normalizeGoCardlessBankValues(values) {
  const normalized = {};
  for (const field of GOCARDLESS_BANK_FIELDS) {
    const value = String(values[field.key] || '').trim();
    if (value && !field.pattern.test(value)) throw new Error(field.invalid);
    normalized[field.key] = value;
  }
  return normalized;
}

export default function GoCardlessAccountingBankSettings() {
  const [rows, setRows] = useState({});
  const [values, setValues] = useState({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null);
  const [failure, setFailure] = useState(null);

  useEffect(() => {
    let active = true;
    base44.entities.SystemSettings.list().then(result => {
      if (!active) return;
      const byKey = Object.fromEntries((Array.isArray(result) ? result : []).map(row => [row.setting_key, row]));
      setRows(byKey);
      setValues(Object.fromEntries(GOCARDLESS_BANK_FIELDS.map(field => [field.key, byKey[field.key]?.setting_value || ''])));
    }).catch(error => { if (active) setFailure(error.message || 'Could not load the Direct Debit bank account settings'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  async function save() {
    setSaving(true); setMessage(null); setFailure(null);
    try {
      const normalized = normalizeGoCardlessBankValues(values);
      for (const field of GOCARDLESS_BANK_FIELDS) {
        const row = rows[field.key];
        const value = normalized[field.key];
        if (row?.id) {
          if ((row.setting_value || '') !== value) {
            await base44.entities.SystemSettings.update(row.id, { setting_value: value });
            setRows(current => ({ ...current, [field.key]: { ...row, setting_value: value } }));
          }
        } else if (value) {
          const created = await base44.entities.SystemSettings.create({
            setting_key: field.key, setting_value: value, description: `Direct Debit ${field.label}`,
          });
          setRows(current => ({ ...current, [field.key]: created }));
        }
      }
      setValues(normalized);
      setMessage('Saved. Direct Debit payments collected from now on will be recorded against this account.');
    } catch (error) {
      setFailure(error.message || 'Could not save the Direct Debit bank account settings');
    } finally { setSaving(false); }
  }

  return (
    <div className="border-t border-slate-700 pt-4 space-y-3" data-testid="gocardless-accounting-bank-settings">
      <div>
        <h3 className="font-medium text-white">Accounting bank account</h3>
        <p className="text-sm text-slate-400">
          The bank account Direct Debit payments are recorded against when invoices are marked paid.
          This is separate from the income (nominal) code set on each membership schedule.
        </p>
      </div>
      {GOCARDLESS_BANK_FIELDS.map(field => (
        <div key={field.key} className="space-y-1">
          <Label htmlFor={field.key} className="text-slate-300">{field.label}</Label>
          <Input id={field.key} value={values[field.key] || ''} placeholder={field.placeholder}
            disabled={loading || saving} className="bg-slate-800 border-slate-600 text-white max-w-xs"
            data-testid={`input-${field.key}`}
            onChange={event => { setMessage(null); setValues(current => ({ ...current, [field.key]: event.target.value })); }} />
          <p className="text-xs text-slate-500">{field.help}</p>
        </div>
      ))}
      {failure && <p role="alert" className="text-sm text-red-400">{failure}</p>}
      {message && <p role="status" className="text-sm text-emerald-400">{message}</p>}
      <Button type="button" variant="outline" onClick={save} disabled={loading || saving}
        data-testid="button-save-gocardless-bank-account">
        {saving ? 'Saving…' : 'Save bank account'}
      </Button>
    </div>
  );
}
