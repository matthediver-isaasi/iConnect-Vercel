import { useState } from "react";
import { Loader2, Search } from "lucide-react";
import { adminFetch } from "@/lib/adminFetch";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** Find a UK address by postcode and hand back the organisation's address fields. */
export default function UkAddressSearch({ endpoint, onSelect }) {
  const [postcode, setPostcode] = useState("");
  const [addresses, setAddresses] = useState([]);
  const [searching, setSearching] = useState(false);
  const [notice, setNotice] = useState("");

  const search = async () => {
    if (searching || !postcode.trim()) return;
    setSearching(true);
    setNotice("");
    setAddresses([]);
    try {
      const response = await adminFetch(endpoint, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ postcode }),
      });
      const json = await response.json();
      if (!response.ok) setNotice(json.error || "Address search is unavailable. Enter your address below.");
      else if (!json.addresses?.length) setNotice("No addresses found for that postcode.");
      else setAddresses(json.addresses);
    } catch {
      setNotice("Address search is unavailable. Enter your address below.");
    } finally {
      setSearching(false);
    }
  };

  const choose = (index) => {
    const address = addresses[index];
    if (!address) return;
    onSelect({
      addressLine1: address.line_1,
      addressLine2: [address.line_2, address.line_3].filter(Boolean).join(", "),
      city: address.post_town,
      region: address.county,
      postcode: address.postcode,
    });
    setAddresses([]);
    setPostcode("");
  };

  return (
    <div className="space-y-2">
      <Label htmlFor="address-search">Find your address by postcode</Label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input id="address-search" className="bg-background" value={postcode} maxLength={10} autoComplete="off" placeholder="e.g. SW1A 1AA"
          onChange={(e) => setPostcode(e.target.value)}
          // Enter searches; it must not save the whole form.
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); search(); } }}
          data-testid="input-address-search" />
        <Button type="button" variant="outline" className="shrink-0 bg-background" onClick={search} disabled={searching || !postcode.trim()}
          data-testid="button-address-search">
          {searching ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Search className="mr-2 h-4 w-4" />}
          Find address
        </Button>
      </div>
      {addresses.length > 0 && (
        <select aria-label="Choose your address" value="" onChange={(e) => choose(Number(e.target.value))}
          className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
          data-testid="select-address">
          <option value="" disabled>Choose your address ({addresses.length} found)</option>
          {addresses.map((address, index) => (
            <option key={index} value={index}>
              {[address.line_1, address.line_2, address.line_3, address.post_town].filter(Boolean).join(", ")}
            </option>
          ))}
        </select>
      )}
      {notice && <p className="text-sm text-muted-foreground" role="status">{notice}</p>}
    </div>
  );
}
