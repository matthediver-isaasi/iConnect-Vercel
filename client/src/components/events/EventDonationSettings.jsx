// Per-event donation settings, shared by Create Event and Edit Event.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { base44 } from "@/api/base44Client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Gift, Plus, X } from "lucide-react";

export const defaultDonationConfig = () => ({
  enabled: false,
  preset_amounts: [5, 10, 25, 50],
  allow_custom_amount: true,
  custom_message: '',
  email_list_key: ''
});

export default function EventDonationSettings({ value, onChange }) {
  const [newPresetAmount, setNewPresetAmount] = useState('');
  const { data: communicationCategories = [] } = useQuery({
    queryKey: ['communication-categories'],
    queryFn: () => base44.entities.CommunicationCategory.list({ sort: { display_order: 'asc' } }),
    retry: 1,
  });

  return (
    <Card className="border-slate-200 shadow-sm mb-6">
      <CardHeader className="pb-4">
        <CardTitle className="text-lg flex items-center gap-2">
          <Gift className="h-5 w-5 text-pink-600" />
          Donation Configuration
        </CardTitle>
        <CardDescription>
          Configure the donation option shown to users during checkout
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="flex items-center justify-between">
          <div className="space-y-1">
            <Label htmlFor="donation-event-toggle">Enable Donation for this Event</Label>
            <p className="text-xs text-slate-500">
              When enabled, users paying by card will be offered the chance to donate during checkout.
            </p>
          </div>
          <Switch
            id="donation-event-toggle"
            checked={value.enabled}
            onCheckedChange={(checked) => onChange(prev => ({ ...prev, enabled: checked }))}
            data-testid="switch-event-donation"
          />
        </div>

        {value.enabled && (
          <div className="space-y-5 pt-4 border-t border-slate-200">
            <div className="space-y-3">
              <Label>Preset Donation Amounts</Label>
              <p className="text-xs text-slate-500">
                These amounts will be shown as quick-select options on the donation modal.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {value.preset_amounts.map((amount, index) => (
                  <Badge key={index} variant="secondary" className="text-sm gap-1.5">
                    £{amount}
                    <button
                      type="button"
                      onClick={() => {
                        onChange(prev => ({
                          ...prev,
                          preset_amounts: prev.preset_amounts.filter((_, i) => i !== index)
                        }));
                      }}
                      className="ml-1 hover:text-red-600"
                      data-testid={`button-remove-preset-amount-${index}`}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </Badge>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <Input
                  type="number"
                  min="1"
                  step="1"
                  placeholder="e.g., 100"
                  value={newPresetAmount}
                  onChange={(e) => setNewPresetAmount(e.target.value)}
                  className="w-32"
                  data-testid="input-new-preset-amount"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    const val = parseFloat(newPresetAmount);
                    if (val > 0 && !value.preset_amounts.includes(val)) {
                      onChange(prev => ({
                        ...prev,
                        preset_amounts: [...prev.preset_amounts, val].sort((a, b) => a - b)
                      }));
                      setNewPresetAmount('');
                    }
                  }}
                  data-testid="button-add-preset-amount"
                >
                  <Plus className="h-4 w-4 mr-1" />
                  Add
                </Button>
              </div>
            </div>

            <div className="flex items-center justify-between">
              <div className="space-y-1">
                <Label htmlFor="donation-custom-amount-toggle">Allow Custom Amount</Label>
                <p className="text-xs text-slate-500">
                  Let donors enter any amount instead of choosing from presets.
                </p>
              </div>
              <Switch
                id="donation-custom-amount-toggle"
                checked={value.allow_custom_amount}
                onCheckedChange={(checked) => onChange(prev => ({ ...prev, allow_custom_amount: checked }))}
                data-testid="switch-donation-custom-amount"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="donation-custom-message">Custom Message</Label>
              <p className="text-xs text-slate-500">
                This message will be shown on the donation modal to encourage donations.
              </p>
              <Textarea
                id="donation-custom-message"
                value={value.custom_message}
                onChange={(e) => onChange(prev => ({ ...prev, custom_message: e.target.value }))}
                placeholder="e.g., Your donation helps us continue our important work..."
                rows={3}
                data-testid="textarea-donation-message"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="donation-email-list">Email Communication List</Label>
              <p className="text-xs text-slate-500">
                Donors will be added to this subscription list.
              </p>
              <Select
                value={value.email_list_key || '_none'}
                onValueChange={(value) => onChange(prev => ({ ...prev, email_list_key: value === '_none' ? '' : value }))}
              >
                <SelectTrigger data-testid="select-donation-email-list">
                  <SelectValue placeholder="Select a subscription list" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="_none">No list</SelectItem>
                  {communicationCategories.filter(cat => cat.is_public && cat.is_active).map((cat) => (
                    <SelectItem key={cat.id} value={cat.id}>
                      {cat.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
