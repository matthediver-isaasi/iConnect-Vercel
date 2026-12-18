import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AtSign, Check, Loader2, Pencil, X } from "lucide-react";
import { toast } from "sonner";

const HANDLE_MIN_LENGTH = 3;
const HANDLE_MAX_LENGTH = 30;
const HANDLE_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])$/;

function normalizeDraft(value) {
  return String(value || "").replace(/^@+/, "").toLowerCase();
}

function clientValidateHandle(raw) {
  const handle = normalizeDraft(raw).trim();
  if (!handle) return "Please enter a handle.";
  if (handle.length < HANDLE_MIN_LENGTH || handle.length > HANDLE_MAX_LENGTH) {
    return `Handle must be between ${HANDLE_MIN_LENGTH} and ${HANDLE_MAX_LENGTH} characters.`;
  }
  if (handle.includes("--")) {
    return "Handle cannot contain consecutive hyphens.";
  }
  if (!HANDLE_PATTERN.test(handle)) {
    return "Use lowercase letters, numbers, and hyphens only, starting and ending with a letter or number.";
  }
  return null;
}

export default function MemberHandleEditor({ currentHandle = "", onHandleUpdated }) {
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState(currentHandle || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!isEditing) {
      setDraft(currentHandle || "");
      setError("");
    }
  }, [currentHandle, isEditing]);

  const normalizedDraft = normalizeDraft(draft).trim();
  const unchanged = normalizedDraft === (currentHandle || "");

  const startEditing = () => {
    setDraft(currentHandle || "");
    setError("");
    setIsEditing(true);
  };

  const cancelEditing = () => {
    setDraft(currentHandle || "");
    setError("");
    setIsEditing(false);
  };

  const handleSave = async (e) => {
    e?.preventDefault?.();
    setError("");

    const validationError = clientValidateHandle(draft);
    if (validationError) {
      setError(validationError);
      return;
    }

    if (unchanged) {
      setIsEditing(false);
      return;
    }

    setSaving(true);
    try {
      const response = await fetch("/api/members/me/handle", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ handle: normalizedDraft }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(data.error || "Could not update handle. Please try again.");
        return;
      }

      const savedHandle = data.handle || normalizedDraft;
      if (onHandleUpdated) {
        await onHandleUpdated(savedHandle);
      }
      setIsEditing(false);
      toast.success(`Handle updated to @${savedHandle}`);
    } catch (err) {
      setError(err?.message || "Network error updating handle. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-2 p-4 bg-slate-50 rounded-lg border border-slate-200" data-testid="member-handle-section">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <AtSign className="w-4 h-4 text-slate-500 shrink-0" />
          <Label htmlFor="member-handle-input" className="text-sm font-medium text-slate-700">
            Handle
          </Label>
        </div>
        {!isEditing && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={startEditing}
            data-testid="button-edit-handle"
          >
            <Pencil className="w-3.5 h-3.5 mr-1.5" />
            {currentHandle ? "Change Handle" : "Set Handle"}
          </Button>
        )}
      </div>

      {!isEditing ? (
        <div className="space-y-1">
          <p className="text-sm font-medium text-slate-900" data-testid="text-current-handle">
            {currentHandle ? `@${currentHandle}` : <span className="text-slate-400 italic font-normal">Not set</span>}
          </p>
          <p className="text-xs text-slate-500">
            Used for your public author and booking links. Must be unique and 3–30 characters.
          </p>
        </div>
      ) : (
        <form onSubmit={handleSave} className="space-y-2.5 pt-1">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-slate-400">
                @
              </span>
              <Input
                id="member-handle-input"
                value={draft}
                onChange={(e) => {
                  setDraft(normalizeDraft(e.target.value));
                  if (error) setError("");
                }}
                maxLength={HANDLE_MAX_LENGTH}
                placeholder="your-handle"
                disabled={saving}
                autoComplete="off"
                spellCheck={false}
                className="pl-7 pr-14 bg-white"
                data-testid="input-member-handle"
              />
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-400">
                {normalizedDraft.length}/{HANDLE_MAX_LENGTH}
              </span>
            </div>
            <Button
              type="submit"
              size="sm"
              disabled={saving || !normalizedDraft || unchanged}
              className="bg-blue-600 hover:bg-blue-700 shrink-0"
              data-testid="button-save-handle"
            >
              {saving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <>
                  <Check className="w-4 h-4 mr-1" />
                  Save
                </>
              )}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={cancelEditing}
              disabled={saving}
              className="shrink-0"
              data-testid="button-cancel-handle"
            >
              <X className="w-4 h-4" />
              <span className="sr-only">Cancel</span>
            </Button>
          </div>
          <p className="text-xs text-slate-500">
            3–30 characters: lowercase letters, numbers, and single hyphens. Changing your handle updates your public author and booking links.
          </p>
          {error && (
            <p className="text-xs text-red-600 font-medium" role="alert" data-testid="text-handle-error">
              {error}
            </p>
          )}
        </form>
      )}
    </div>
  );
}
