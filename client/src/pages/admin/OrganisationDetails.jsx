import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { adminFetch } from "@/lib/adminFetch";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Loader2 } from "lucide-react";
import { COUNTRIES } from "@shared/countries.js";
import UkAddressSearch from "@/components/admin/UkAddressSearch";

const ENDPOINT = "/api/admin/organisation-details";

export default function OrganisationDetails() {
  const navigate = useNavigate();
  const [details, setDetails] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null);

  useEffect(() => {
    (async () => {
      try {
        const response = await adminFetch(ENDPOINT, { credentials: "include" });
        if (response.status === 401 || response.status === 403) { navigate("/admin/login"); return; }
        const json = await response.json();
        if (!response.ok) setLoadError(json.error || "Could not load your details.");
        else setDetails({ ...json.details, country: json.details.country || "GB" });
      } catch {
        setLoadError("Could not load your details.");
      }
    })();
  }, [navigate]);

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      const response = await adminFetch(ENDPOINT, {
        method: "PUT", credentials: "include",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(details),
      });
      const json = await response.json();
      if (!response.ok) { setMessage({ failed: true, text: json.error || "Could not save your details." }); return; }
      setDetails(json.details);
      setMessage({ text: "Your details are saved." });
    } catch {
      setMessage({ failed: true, text: "Could not save your details." });
    } finally {
      setSaving(false);
    }
  };

  const field = (name, label, autoComplete) => (
    <div className="space-y-1.5">
      <Label htmlFor={name}>{label}</Label>
      <Input id={name} value={details[name] || ""} maxLength={200} autoComplete={autoComplete}
        onChange={(e) => { setMessage(null); setDetails((d) => ({ ...d, [name]: e.target.value })); }}
        data-testid={`input-${name}`} />
    </div>
  );

  return (
    <div className="min-h-full bg-background px-4 py-8">
      <div className="mx-auto max-w-2xl space-y-6">
        <div>
          <h1 className="text-2xl font-semibold">Organisation details</h1>
          <p className="text-sm text-muted-foreground">
            Your legal details. Sales quotes show them, and your name and address are used when you set up payment for your plan.
          </p>
        </div>

        {loadError && <Alert variant="destructive"><AlertDescription>{loadError}</AlertDescription></Alert>}
        {!details && !loadError && <Loader2 className="h-6 w-6 animate-spin text-primary" />}

        {details && (
          <form onSubmit={save} className="space-y-4">
            <Card>
              <CardContent className="space-y-4 pt-6">
                {field("registeredName", "Registered name", "organization")}
                <div className="space-y-1.5">
                  <Label htmlFor="country">Country</Label>
                  <select id="country" value={details.country || ""} data-testid="select-country"
                    onChange={(e) => { setMessage(null); setDetails((d) => ({ ...d, country: e.target.value })); }}
                    className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm">
                    <option value="">Choose a country</option>
                    {COUNTRIES.map((country) => <option key={country.code} value={country.code}>{country.name}</option>)}
                  </select>
                </div>
                {details.country === "GB" && (
                  <UkAddressSearch endpoint={ENDPOINT} onSelect={(address) => {
                    setMessage(null);
                    setDetails((d) => ({ ...d, ...address }));
                  }} />
                )}
                {field("addressLine1", "Billing address", "address-line1")}
                {field("addressLine2", "Address line 2 (optional)", "address-line2")}
                <div className="grid gap-4 sm:grid-cols-2">
                  {field("city", "Town or city", "address-level2")}
                  {field("region", "County or state (optional)", "address-level1")}
                  {field("postcode", "Postcode", "postal-code")}
                  {field("companyNumber", "Company or charity number (optional)")}
                  {field("vatNumber", "VAT number (optional)")}
                </div>
              </CardContent>
            </Card>
            {message && (
              <Alert variant={message.failed ? "destructive" : "default"}>
                <AlertDescription data-testid="text-details-message">{message.text}</AlertDescription>
              </Alert>
            )}
            <Button type="submit" disabled={saving} data-testid="button-save-details">
              {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save details
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
