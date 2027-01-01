// Per-event Xero account code override, shared by Create Event and Edit Event.
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export default function XeroAccountCodeField({ value, onChange, systemSettings }) {
  const defaultCode = systemSettings.find(s => s.setting_key === 'xero_sales_account_code')?.setting_value;
  return (
    <div className="space-y-2">
      <Label htmlFor="xero_account_code">Xero Account Code</Label>
      <Input
        id="xero_account_code"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={defaultCode || '200'}
        data-testid="input-xero-account-code"
      />
      <p className="text-xs text-slate-500">
        {value
          ? "This event will use its own Xero account code for invoices."
          : "Using default from Event Settings. Set a value here to override."}
      </p>
    </div>
  );
}
