import { INVOICING_CORE_FIELDS } from "@/lib/invoicingAddressFields";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { COUNTRIES, resolveCountryToIso2 } from "../../../shared/countries.js";

const ORDERED_COUNTRIES = [
  ...COUNTRIES.filter((c) => c.name === "United Kingdom"),
  ...COUNTRIES.filter((c) => c.name !== "United Kingdom"),
];

export function InvoicingAddressStatus({ address }) {
  if (address.error) return (
    <div role="alert" className="text-sm text-red-700">
      Invoicing address: {address.error}{" "}
      {address.saveError ? "Your changes are retained. Retry Save to finish." : (
        <button type="button" className="underline" onClick={() => address.retry()}>Retry loading</button>
      )}
    </div>
  );
  return address.loading ? <p role="status" className="text-sm text-slate-500">Loading invoicing address…</p> : null;
}

export default function InvoicingAddressField({ address, fieldKey, isEditing, isLocked = false, prefix = "" }) {
  const field = INVOICING_CORE_FIELDS.find(field => field.fieldKey === fieldKey);
  const rawValue = address.values[fieldKey] || "";
  const matchedCountry = fieldKey === "invoicing_country" && rawValue
    ? COUNTRIES.find((c) => c.code === resolveCountryToIso2(rawValue))
    : null;
  const selectCountryValue = matchedCountry ? matchedCountry.name : rawValue;

  return (
    <div className="space-y-2">
      <Label className="text-slate-500">{field.label}</Label>
      {isEditing ? (
        fieldKey === "invoicing_country" ? (
          <select
            value={selectCountryValue}
            disabled={isLocked || !address.ready || address.saving}
            onChange={event => address.setValue(fieldKey, event.target.value)}
            className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
            data-testid={`input-${prefix}${fieldKey}`}
          >
            <option value="">Select country</option>
            {selectCountryValue && !ORDERED_COUNTRIES.some((c) => c.name === selectCountryValue) && (
              <option value={selectCountryValue}>{selectCountryValue}</option>
            )}
            {ORDERED_COUNTRIES.map((c) => (
              <option key={c.code} value={c.name}>{c.name}</option>
            ))}
          </select>
        ) : (
          <Input value={address.values[fieldKey]} maxLength={field.maxLength}
            disabled={isLocked || !address.ready || address.saving}
            onChange={event => address.setValue(fieldKey, event.target.value)}
            data-testid={`input-${prefix}${fieldKey}`} />
        )
      ) : (
        <p className="text-sm">{address.loading ? "Loading…" : address.error && !address.ready ? "Unavailable" : address.values[fieldKey] || "-"}</p>
      )}
    </div>
  );
}
