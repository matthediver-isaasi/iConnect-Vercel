import { useState, useRef, useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { publicClient } from "@/api/publicClient";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Loader2, Upload, X, Check, ChevronsUpDown, FileText, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import { COUNTRIES } from "@/data/countries";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { cn } from "@/lib/utils";
import { uploadFormSubmissionFile } from "@/lib/tenantUpload";
import {
  FORM_NOT_LISTED_TEXT_MAX_LENGTH,
  FORM_NOT_LISTED_VALUE,
  containsFormNotListedValue,
  formNotListedChoiceLabel,
  hasEnabledFormNotListedChoice,
} from "../../../shared/formNotListedChoice.js";

function MultiCountrySelect({ value = [], onChange, fieldId }) {
  const [open, setOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  
  const selectedCountries = COUNTRIES.filter(c => value.includes(c.name) || value.includes(c.code));
  const filteredCountries = searchQuery
    ? COUNTRIES.filter(c => c.name.toLowerCase().includes(searchQuery.toLowerCase()))
    : COUNTRIES;
  
  const toggleCountry = (name) => {
    const country = COUNTRIES.find(c => c.name === name);
    const code = country?.code;
    const isSelected = value.includes(name) || (code && value.includes(code));
    
    if (isSelected) {
      const newValue = value.filter(c => c !== name && c !== code);
      onChange(newValue);
    } else {
      onChange([...value, name]);
    }
  };
  
  return (
    <Popover open={open} onOpenChange={(isOpen) => {
      setOpen(isOpen);
      if (!isOpen) setSearchQuery("");
    }}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="w-full justify-between font-normal min-h-9 h-auto"
          data-testid={`select-countries-${fieldId}`}
        >
          <span className="flex flex-wrap gap-1 flex-1 text-left">
            {selectedCountries.length > 0 ? (
              selectedCountries.length <= 3 ? (
                selectedCountries.map(c => c.name).join(', ')
              ) : (
                `${selectedCountries.length} countries selected`
              )
            ) : (
              <span className="text-muted-foreground">Select countries</span>
            )}
          </span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-full p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput 
            placeholder="Search countries..." 
            value={searchQuery}
            onValueChange={setSearchQuery}
          />
          <CommandList>
            <CommandEmpty>No country found.</CommandEmpty>
            <CommandGroup>
              {filteredCountries.map((country) => (
                <CommandItem
                  key={country.code}
                  value={country.name}
                  onSelect={() => toggleCountry(country.name)}
                >
                  <Check
                    className={cn(
                      "mr-2 h-4 w-4",
                      (value.includes(country.name) || value.includes(country.code)) ? "opacity-100" : "opacity-0"
                    )}
                  />
                  {country.name}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

export default function SingleFieldEditModal({ 
  open, 
  onOpenChange, 
  field, 
  currentValue, 
  currentNotListedText = '',
  submissionId,
  formId 
}) {
  const [value, setValue] = useState(currentValue);
  const [notListedText, setNotListedText] = useState(currentNotListedText);
  const [showOtherInput, setShowOtherInput] = useState(false);
  const [otherValue, setOtherValue] = useState('');
  const activeCheckboxOtherRef = useRef(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [isUploading, setIsUploading] = useState(false);
  const [resolvedFileUrl, setResolvedFileUrl] = useState(null);
  const fileInputRef = useRef(null);
  const queryClient = useQueryClient();

  // Fetch custom field definition for custom_field types
  const { data: customFieldDef } = useQuery({
    queryKey: ['custom-field-def', field?.custom_field_id, formId],
    queryFn: async () => {
      try {
        return await publicClient.getCustomField(field.custom_field_id, formId);
      } catch {
        return null;
      }
    },
    enabled: open && field?.type === 'custom_field' && !!field?.custom_field_id,
    staleTime: 5 * 60 * 1000
  });

  useEffect(() => {
    setValue(currentValue);
    setNotListedText(currentNotListedText);
    setResolvedFileUrl(null);
    const knownOptions = new Set(
      (field?.options || []).map((option) => String(
        option && typeof option === 'object' ? (option.value ?? option.id ?? '') : option,
      )),
    );
    if (field?.allow_other && ['select', 'dropdown', 'radio'].includes(field?.type)) {
      activeCheckboxOtherRef.current = null;
      if (typeof currentValue === 'string' && currentValue !== '' && !knownOptions.has(currentValue)) {
        setShowOtherInput(true);
        setOtherValue(currentValue);
      } else {
        setShowOtherInput(false);
        setOtherValue('');
      }
    } else if (field?.allow_other && field?.type === 'checkbox') {
      const selected = Array.isArray(currentValue) ? currentValue : [];
      const customVal = selected.find(
        (v) => typeof v === 'string' && v.trim() !== '' && !knownOptions.has(v),
      );
      if (customVal !== undefined) {
        activeCheckboxOtherRef.current = customVal;
        setShowOtherInput(true);
        setOtherValue(customVal);
      } else {
        activeCheckboxOtherRef.current = null;
        setShowOtherInput(false);
        setOtherValue('');
      }
    } else {
      activeCheckboxOtherRef.current = null;
      setShowOtherInput(false);
      setOtherValue('');
    }
  }, [currentValue, currentNotListedText, field?.id, field?.type, field?.allow_other, open]);

  useEffect(() => {
    const resolveUrl = async () => {
      // Check if this is a file-type field or a custom_field with file data
      const isFileField = field?.type === 'file' || field?.type === 'image' || field?.type === 'logo';
      const isCustomFieldWithFile = field?.type === 'custom_field' && value && typeof value === 'object' && value.file_url;
      
      if ((isFileField || isCustomFieldWithFile) && value?.file_url) {
        try {
          const { resolveFileUrl } = await import('@/lib/tenantUpload');
          const url = await resolveFileUrl(value.file_url);
          setResolvedFileUrl(url);
        } catch {
          setResolvedFileUrl(value.file_url);
        }
      }
    };
    resolveUrl();
  }, [value, field?.type, customFieldDef]);

  const updateMutation = useMutation({
    mutationFn: async (data) => {
      const response = await fetch('/api/admin/update-submission-field', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(data),
      });
      if (!response.ok) {
        const err = await response.json();
        throw new Error(err.error || 'Failed to update field');
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['form-submission', submissionId] });
      queryClient.invalidateQueries({ queryKey: ['due-diligence-submission', submissionId] });
      toast.success('Field updated successfully');
      onOpenChange(false);
    },
    onError: (error) => {
      toast.error(error.message || 'Failed to update field');
    },
  });

  const handleSave = () => {
    if (!field?.id) {
      toast.error('No field selected');
      return;
    }
    if (containsFormNotListedValue(value)) {
      const trimmed = notListedText.trim();
      if (!trimmed) {
        toast.error('Please specify the not-listed value');
        return;
      }
      if (trimmed.length > FORM_NOT_LISTED_TEXT_MAX_LENGTH) {
        toast.error(`Not-listed text must be ${FORM_NOT_LISTED_TEXT_MAX_LENGTH} characters or fewer`);
        return;
      }
    }
    if (field.type === 'custom_field' && (customFieldDef?.field_type === 'textarea' || customFieldDef?.field_type === 'long_text')) {
      const len = (typeof value === 'string' ? value : '').length;
      if (customFieldDef.min_length && len > 0 && len < customFieldDef.min_length) {
        toast.error(`${field.label || 'Field'} must be at least ${customFieldDef.min_length} characters`);
        return;
      }
      if (customFieldDef.max_length && len > customFieldDef.max_length) {
        toast.error(`${field.label || 'Field'} must be at most ${customFieldDef.max_length} characters`);
        return;
      }
    }
    updateMutation.mutate({
      submission_id: submissionId,
      field_id: field.id,
      value: value,
      ...(containsFormNotListedValue(value) ? { not_listed_text: notListedText } : {}),
    });
  };

  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsUploading(true);
    setUploadProgress(0);

    try {
      const result = await uploadFormSubmissionFile(file, formId, (progress) => {
        setUploadProgress(progress);
      });

      setValue({
        file_url: result.file_url,
        storage_path: result.storage_path,
        file_name: result.file_name,
        file_size: result.file_size,
        mime_type: result.mime_type,
      });
      toast.success('File uploaded successfully');
    } catch (error) {
      toast.error(error.message || 'Failed to upload file');
    } finally {
      setIsUploading(false);
      setUploadProgress(0);
    }
  };

  const renderInput = () => {
    if (!field) return null;

    switch (field.type) {
      case 'text':
      case 'email':
      case 'url':
      case 'phone':
        return (
          <Input
            type={field.type === 'email' ? 'email' : field.type === 'url' ? 'url' : 'text'}
            value={value || ''}
            onChange={(e) => setValue(e.target.value)}
            placeholder={field.placeholder || ''}
            data-testid="input-edit-field"
          />
        );

      case 'number':
      case 'percentage':
        return (
          <Input
            type="number"
            value={value || ''}
            onChange={(e) => setValue(e.target.value)}
            placeholder={field.placeholder || ''}
            data-testid="input-edit-field"
          />
        );

      case 'currency': {
        const currencySymbol = field.currency_symbol || '£';
        return (
          <div className="relative">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground">{currencySymbol}</span>
            <Input
              type="text"
              inputMode="decimal"
              value={value || ''}
              onChange={(e) => {
                let val = e.target.value.replace(/[^0-9.]/g, '');
                const parts = val.split('.');
                if (parts.length > 2) val = parts[0] + '.' + parts.slice(1).join('');
                const [intPart, decPart] = val.split('.');
                if (decPart !== undefined) val = intPart + '.' + decPart.slice(0, 2);
                setValue(val);
              }}
              placeholder={field.placeholder || '0.00'}
              style={{ paddingLeft: `${Math.max(2, 1.25 + currencySymbol.length * 0.6)}rem` }}
              data-testid="input-edit-field"
            />
          </div>
        );
      }

      case 'textarea':
        return (
          <Textarea
            value={value || ''}
            onChange={(e) => setValue(e.target.value)}
            placeholder={field.placeholder || ''}
            rows={4}
            data-testid="textarea-edit-field"
          />
        );

      case 'dropdown':
      case 'select': {
        const optionValue = (option) => String(
          option && typeof option === 'object' ? (option.value ?? option.id ?? '') : option,
        );
        const optionLabel = (option) => (
          option && typeof option === 'object' ? (option.label ?? option.name ?? option.value ?? option.id) : option
        );
        return (
          <div className="space-y-2">
            <Select
              value={showOtherInput ? 'other' : (value || '')}
              onValueChange={(val) => {
                if (val === 'other') {
                  setShowOtherInput(true);
                  setValue('');
                } else {
                  setShowOtherInput(false);
                  setOtherValue('');
                  setValue(val);
                }
              }}
            >
              <SelectTrigger data-testid="select-edit-field">
                <SelectValue placeholder={field.placeholder || 'Select an option'} />
              </SelectTrigger>
              <SelectContent>
                {(field.options || []).map((option, idx) => (
                  <SelectItem key={idx} value={optionValue(option)}>{optionLabel(option)}</SelectItem>
                ))}
                {field.allow_other && (
                  <SelectItem value="other">Other</SelectItem>
                )}
              </SelectContent>
            </Select>
            {showOtherInput && (
              <Input
                type="text"
                value={otherValue}
                onChange={(e) => {
                  setOtherValue(e.target.value);
                  setValue(e.target.value);
                }}
                placeholder="Please specify..."
                data-testid="input-edit-other"
              />
            )}
          </div>
        );
      }

      case 'radio': {
        const optionValue = (option) => String(
          option && typeof option === 'object' ? (option.value ?? option.id ?? '') : option,
        );
        const optionLabel = (option) => (
          option && typeof option === 'object' ? (option.label ?? option.name ?? option.value ?? option.id) : option
        );
        return (
          <div className="space-y-2">
            <RadioGroup
              value={showOtherInput ? 'other' : (value || '')}
              onValueChange={(val) => {
                if (val === 'other') {
                  setShowOtherInput(true);
                  setValue('');
                } else {
                  setShowOtherInput(false);
                  setOtherValue('');
                  setValue(val);
                }
              }}
            >
              {(field.options || []).map((option, idx) => (
                <div key={idx} className="flex items-center space-x-2">
                  <RadioGroupItem value={optionValue(option)} id={`edit-${field.id}-${idx}`} />
                  <Label htmlFor={`edit-${field.id}-${idx}`} className="font-normal">{optionLabel(option)}</Label>
                </div>
              ))}
              {field.allow_other && (
                <div className="flex items-center space-x-2">
                  <RadioGroupItem value="other" id={`edit-${field.id}-other`} />
                  <Label htmlFor={`edit-${field.id}-other`} className="font-normal">Other</Label>
                </div>
              )}
            </RadioGroup>
            {showOtherInput && (
              <Input
                type="text"
                value={otherValue}
                onChange={(e) => {
                  setOtherValue(e.target.value);
                  setValue(e.target.value);
                }}
                placeholder="Please specify..."
                data-testid="input-edit-other"
              />
            )}
          </div>
        );
      }

      case 'checkbox': {
        const optionValue = (option) => String(
          option && typeof option === 'object' ? (option.value ?? option.id ?? '') : option,
        );
        const optionLabel = (option) => (
          option && typeof option === 'object' ? (option.label ?? option.name ?? option.value ?? option.id) : option
        );
        const checkboxValues = Array.isArray(value) ? value : [];
        const knownOptions = new Set((field.options || []).map(optionValue));
        const stripActiveOther = (arr) => {
          const activeOther = activeCheckboxOtherRef.current;
          if (activeOther !== null) {
            const idx = arr.lastIndexOf(activeOther);
            if (idx !== -1) {
              return [...arr.slice(0, idx), ...arr.slice(idx + 1)];
            }
          }
          return arr.filter(v => knownOptions.has(v));
        };
        const knownSelectedWithoutOther = stripActiveOther(checkboxValues);
        const hasActiveOtherInArray = activeCheckboxOtherRef.current !== null
          && checkboxValues.includes(activeCheckboxOtherRef.current);
        const hasCustomValueInArray = hasActiveOtherInArray || checkboxValues.some(
          (v) => typeof v === 'string' && v.trim() !== '' && !knownOptions.has(v),
        );
        const isOtherChecked = showOtherInput || hasCustomValueInArray;
        const maxSelections = field.max_selections != null && field.max_selections > 0 ? field.max_selections : null;
        const effectiveSelectionCount = checkboxValues.length + (isOtherChecked && !hasCustomValueInArray ? 1 : 0);
        const isMaxReached = maxSelections != null && effectiveSelectionCount >= maxSelections;
        return (
          <div className="space-y-2">
            {(field.options || []).map((option, idx) => {
              const optVal = optionValue(option);
              const isChecked = knownSelectedWithoutOther.includes(optVal);
              const isOptionDisabled = isMaxReached && !isChecked;
              return (
                <div key={idx} className="flex items-center space-x-2">
                  <Checkbox
                    id={`edit-${field.id}-${idx}`}
                    checked={isChecked}
                    disabled={isOptionDisabled}
                    onCheckedChange={(checked) => {
                      if (isOptionDisabled) return;
                      if (checked) {
                        if (maxSelections != null && effectiveSelectionCount >= maxSelections) return;
                        if (activeCheckboxOtherRef.current === optVal) {
                          activeCheckboxOtherRef.current = null;
                          setValue(checkboxValues);
                        } else {
                          setValue([...checkboxValues, optVal]);
                        }
                      } else {
                        const nextKnown = knownSelectedWithoutOther.filter(v => v !== optVal);
                        const activeOther = activeCheckboxOtherRef.current;
                        setValue(activeOther !== null ? [...nextKnown, activeOther] : nextKnown);
                      }
                    }}
                  />
                  <Label htmlFor={`edit-${field.id}-${idx}`} className="font-normal">{optionLabel(option)}</Label>
                </div>
              );
            })}
            {field.allow_other && (
              <div className="space-y-2">
                <div className="flex items-center space-x-2">
                  <Checkbox
                    id={`edit-${field.id}-other`}
                    checked={isOtherChecked}
                    disabled={isMaxReached && !isOtherChecked}
                    onCheckedChange={(checked) => {
                      if (isMaxReached && !isOtherChecked) return;
                      if (checked) {
                        if (maxSelections != null && effectiveSelectionCount >= maxSelections) return;
                        setShowOtherInput(true);
                      } else {
                        const next = stripActiveOther(checkboxValues);
                        activeCheckboxOtherRef.current = null;
                        setShowOtherInput(false);
                        setOtherValue('');
                        setValue(next);
                      }
                    }}
                  />
                  <Label htmlFor={`edit-${field.id}-other`} className="font-normal">Other</Label>
                </div>
                {isOtherChecked && (
                  <Input
                    type="text"
                    value={otherValue}
                    onChange={(e) => {
                      const nextText = e.target.value;
                      setOtherValue(nextText);
                      const baseSelected = stripActiveOther(checkboxValues);
                      if (nextText.trim() !== '') {
                        if (maxSelections != null && baseSelected.length >= maxSelections && !baseSelected.includes(nextText)) {
                          return;
                        }
                        if (baseSelected.includes(nextText)) {
                          activeCheckboxOtherRef.current = null;
                          setValue(baseSelected);
                        } else {
                          activeCheckboxOtherRef.current = nextText;
                          setValue([...baseSelected, nextText]);
                        }
                      } else {
                        activeCheckboxOtherRef.current = null;
                        setValue(baseSelected);
                      }
                    }}
                    placeholder="Please specify..."
                    data-testid="input-edit-other"
                  />
                )}
              </div>
            )}
          </div>
        );
      }

      case 'country':
        return (
          <Select value={value || ''} onValueChange={setValue}>
            <SelectTrigger data-testid="select-edit-country">
              <SelectValue placeholder="Select a country" />
            </SelectTrigger>
            <SelectContent>
              {COUNTRIES.map((country) => (
                <SelectItem key={country.code} value={country.name}>{country.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        );

      case 'countries':
        const countriesValue = Array.isArray(value) ? value : [];
        return (
          <MultiCountrySelect
            value={countriesValue}
            onChange={setValue}
            fieldId={field.id}
          />
        );

      case 'date':
        return (
          <Input
            type="date"
            value={value || ''}
            onChange={(e) => setValue(e.target.value)}
            data-testid="input-edit-date"
          />
        );

      case 'switch':
        return (
          <div className="flex items-center space-x-2">
            <Switch
              checked={!!value}
              onCheckedChange={setValue}
              data-testid="switch-edit-field"
            />
            <span className="text-sm text-muted-foreground">{value ? 'Yes' : 'No'}</span>
          </div>
        );

      case 'user_name':
      case 'user_email':
        return (
          <Input
            type={field.type === 'user_email' ? 'email' : 'text'}
            value={value || ''}
            onChange={(e) => setValue(e.target.value)}
            placeholder={field.type === 'user_email' ? 'user@example.com' : 'User name'}
            data-testid="input-edit-field"
          />
        );

      case 'contact':
        const contactValue = value || {};
        return (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <Input
                placeholder="First name"
                value={contactValue.first_name || ''}
                onChange={(e) => setValue({ ...contactValue, first_name: e.target.value })}
              />
              <Input
                placeholder="Last name"
                value={contactValue.last_name || ''}
                onChange={(e) => setValue({ ...contactValue, last_name: e.target.value })}
              />
            </div>
            <Input
              type="email"
              placeholder="Email"
              value={contactValue.email || ''}
              onChange={(e) => setValue({ ...contactValue, email: e.target.value })}
            />
            <Input
              placeholder="Job title"
              value={contactValue.job_title || ''}
              onChange={(e) => setValue({ ...contactValue, job_title: e.target.value })}
            />
            <Input
              placeholder="Organisation"
              value={contactValue.organization || ''}
              onChange={(e) => setValue({ ...contactValue, organization: e.target.value })}
            />
          </div>
        );

      case 'file':
      case 'image':
      case 'logo':
        const fileValue = value || {};
        const isImageField = field?.type === 'image' || field?.type === 'logo';
        const acceptTypes = isImageField ? 'image/*' : undefined;
        return (
          <div className="space-y-3">
            {isImageField && fileValue.file_url && (
              <div className="relative">
                <img 
                  src={resolvedFileUrl || fileValue.file_url} 
                  alt={fileValue.file_name || 'Uploaded image'}
                  className="max-w-full h-auto max-h-48 rounded-md object-contain bg-muted"
                />
                <Button
                  variant="destructive"
                  size="icon"
                  className="absolute top-2 right-2 h-6 w-6"
                  onClick={() => setValue(null)}
                >
                  <X className="w-4 h-4" />
                </Button>
              </div>
            )}
            {!isImageField && fileValue.file_name && (
              <div className="flex items-center gap-2 p-3 bg-muted rounded-md">
                <FileText className="w-4 h-4 text-muted-foreground" />
                <span className="text-sm flex-1 truncate">{fileValue.file_name}</span>
                {(resolvedFileUrl || fileValue.file_url) && (
                  <a 
                    href={resolvedFileUrl || fileValue.file_url} 
                    target="_blank" 
                    rel="noopener noreferrer"
                    className="text-primary hover:underline"
                  >
                    <ExternalLink className="w-4 h-4" />
                  </a>
                )}
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6"
                  onClick={() => setValue(null)}
                >
                  <X className="w-4 h-4" />
                </Button>
              </div>
            )}
            
            <input
              type="file"
              ref={fileInputRef}
              onChange={handleFileUpload}
              accept={acceptTypes}
              className="hidden"
            />
            
            <Button
              variant="outline"
              onClick={() => fileInputRef.current?.click()}
              disabled={isUploading}
              className="w-full"
              data-testid="button-upload-file"
            >
              {isUploading ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Uploading... {uploadProgress}%
                </>
              ) : (
                <>
                  <Upload className="w-4 h-4 mr-2" />
                  {fileValue.file_name ? (isImageField ? (field?.type === 'logo' ? 'Replace Logo' : 'Replace Image') : 'Replace File') : (isImageField ? (field?.type === 'logo' ? 'Upload Logo' : 'Upload Image') : 'Upload File')}
                </>
              )}
            </Button>
          </div>
        );

      case 'signature':
        return (
          <div className="text-sm text-muted-foreground italic p-4 bg-muted rounded-md">
            Signature editing is not supported. Signatures must be captured through the form.
          </div>
        );

      case 'custom_field': {
        // Check if customFieldDef indicates this is a file upload type
        const customValue = value || {};
        const isFileValue = customValue && typeof customValue === 'object' && 
          (customValue.file_url || customValue.file_name || customValue.storage_path);
        const isCustomFileField = customFieldDef?.field_type === 'file';
        
        if (customFieldDef?.field_type === 'textarea' || customFieldDef?.field_type === 'long_text') {
          const cfCharCount = (typeof value === 'string' ? value : '').length;
          const cfMaxLen = customFieldDef.max_length;
          const cfMinLen = customFieldDef.min_length;
          const cfOverLimit = cfMaxLen && cfCharCount > cfMaxLen;
          const cfUnderLimit = cfMinLen && cfCharCount > 0 && cfCharCount < cfMinLen;
          return (
            <div className="space-y-1">
              <Textarea
                value={value || ''}
                onChange={(e) => setValue(e.target.value)}
                placeholder={field?.placeholder || ''}
                rows={4}
                maxLength={cfMaxLen || undefined}
                className={cfOverLimit ? 'border-red-500 focus-visible:ring-red-500' : ''}
                data-testid="textarea-edit-custom-field"
              />
              {(cfMaxLen || cfMinLen) && (
                <div className="flex justify-between text-xs">
                  {cfMinLen ? (
                    <span className={cfUnderLimit ? 'text-red-500 font-medium' : 'text-slate-400'}>
                      Min: {cfMinLen} characters
                    </span>
                  ) : <span />}
                  {cfMaxLen ? (
                    <span className={cfOverLimit ? 'text-red-500 font-medium' : 'text-slate-400'}>
                      {cfCharCount} / {cfMaxLen}
                    </span>
                  ) : null}
                </div>
              )}
            </div>
          );
        }

        // Show file upload UI if the definition says it's a file OR if the value is file-like
        if (isCustomFileField || isFileValue) {
          // Render file upload UI for custom field file uploads
          return (
            <div className="space-y-3">
              {customValue.file_url && (
                <div className="relative">
                  {/* Try to show as image if it looks like an image file */}
                  {/\.(jpg|jpeg|png|gif|webp|svg)$/i.test(customValue.file_name || customValue.file_url) ? (
                    <>
                      <img 
                        src={resolvedFileUrl || customValue.file_url} 
                        alt={customValue.file_name || 'Uploaded image'}
                        className="max-w-full h-auto max-h-48 rounded-md object-contain bg-muted"
                      />
                      <Button
                        variant="destructive"
                        size="icon"
                        className="absolute top-2 right-2 h-6 w-6"
                        onClick={() => setValue(null)}
                      >
                        <X className="w-4 h-4" />
                      </Button>
                    </>
                  ) : (
                    <div className="flex items-center gap-2 p-3 bg-muted rounded-md">
                      <FileText className="w-4 h-4 text-muted-foreground" />
                      <span className="text-sm flex-1 truncate">{customValue.file_name || 'File'}</span>
                      {(resolvedFileUrl || customValue.file_url) && (
                        <a 
                          href={resolvedFileUrl || customValue.file_url} 
                          target="_blank" 
                          rel="noopener noreferrer"
                          className="text-primary hover:underline"
                        >
                          <ExternalLink className="w-4 h-4" />
                        </a>
                      )}
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-6 w-6"
                        onClick={() => setValue(null)}
                      >
                        <X className="w-4 h-4" />
                      </Button>
                    </div>
                  )}
                </div>
              )}
              
              <input
                type="file"
                ref={fileInputRef}
                onChange={handleFileUpload}
                accept="image/*"
                className="hidden"
              />
              
              <Button
                variant="outline"
                onClick={() => fileInputRef.current?.click()}
                disabled={isUploading}
                className="w-full"
                data-testid="button-upload-custom-file"
              >
                {isUploading ? (
                  <>
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                    Uploading... {uploadProgress}%
                  </>
                ) : (
                  <>
                    <Upload className="w-4 h-4 mr-2" />
                    {customValue.file_name ? 'Replace File' : 'Upload File'}
                  </>
                )}
              </Button>
            </div>
          );
        }
        
        // Fall through to default for non-file custom fields
        return (
          <Input
            type="text"
            value={typeof value === 'object' ? JSON.stringify(value) : (value || '')}
            onChange={(e) => setValue(e.target.value)}
            placeholder={field?.placeholder || ''}
            data-testid="input-edit-custom-field"
          />
        );
      }

      default:
        return (
          <Input
            type="text"
            value={typeof value === 'object' ? JSON.stringify(value) : (value || '')}
            onChange={(e) => setValue(e.target.value)}
            placeholder={field.placeholder || ''}
            data-testid="input-edit-field"
          />
        );
    }
  };

  const notListedEnabled = hasEnabledFormNotListedChoice(field);
  const notListedSelected = containsFormNotListedValue(value);
  const notListedLabel = formNotListedChoiceLabel(field);
  const notListedIsMulti = Array.isArray(value)
    || field?.type === 'countries'
    || field?.type === 'category_multiselect';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Edit: {field?.label}</DialogTitle>
        </DialogHeader>

        <div className="py-4 space-y-3">
          {!notListedSelected && renderInput()}
          {notListedSelected && (
            <div className="rounded-md border bg-muted/40 px-3 py-2 text-sm">
              {notListedLabel}
            </div>
          )}
          {notListedEnabled && (
            <div className="flex items-center space-x-2">
              <Checkbox
                id={`${field.id}-edit-not-listed`}
                checked={notListedSelected}
                onCheckedChange={(checked) => {
                  if (checked) {
                    setValue(notListedIsMulti ? [FORM_NOT_LISTED_VALUE] : FORM_NOT_LISTED_VALUE);
                  } else {
                    setValue(notListedIsMulti ? [] : '');
                    setNotListedText('');
                  }
                }}
              />
              <Label htmlFor={`${field.id}-edit-not-listed`} className="font-normal">
                {notListedLabel}
              </Label>
            </div>
          )}
          {notListedEnabled && notListedSelected && (
            <div className="space-y-1">
              <Label htmlFor={`${field.id}-edit-not-listed-text`}>Please specify</Label>
              <Input
                id={`${field.id}-edit-not-listed-text`}
                value={notListedText}
                onChange={(event) => setNotListedText(event.target.value)}
                required
                maxLength={FORM_NOT_LISTED_TEXT_MAX_LENGTH}
                aria-required="true"
                data-testid="input-edit-not-listed-text"
              />
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button 
            onClick={handleSave} 
            disabled={updateMutation.isPending || isUploading}
            data-testid="button-save-field"
          >
            {updateMutation.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
