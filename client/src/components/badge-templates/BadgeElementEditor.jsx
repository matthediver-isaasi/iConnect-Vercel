import React, { useRef, useState } from 'react';
import { Plus, Trash2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  BADGE_FIELDS, CONDITION_OPERATORS, FONT_FAMILIES, effectivePrintLayer,
} from '../../../../shared/badgeRenderer/contract.js';
import { badgeTemplatesApi, fileToBase64 } from '@/lib/badgeTemplatesApi';

const OPERATOR_LABELS = {
  equals: 'is', not_equals: 'is not', contains: 'contains', in: 'is one of (comma separated)',
  is_empty: 'is empty', is_not_empty: 'is not empty',
};

export function NativeSelect({ value, onChange, options, id, disabled, className = '' }) {
  return (
    <select id={id} value={value ?? ''} disabled={disabled} onChange={event => onChange(event.target.value)}
      className={`h-9 w-full rounded-md border border-input bg-background px-2 text-sm ${className}`}>
      {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  );
}

export function Field({ label, children, htmlFor }) {
  return (
    <div className="space-y-1">
      <Label htmlFor={htmlFor} className="text-xs text-slate-600">{label}</Label>
      {children}
    </div>
  );
}

const numberValue = value => (value === '' || value == null ? '' : value);
const parseNumber = value => (value === '' ? '' : Number(value));

export function NumberField({ label, value, onChange, step = 0.5, min, max, disabled }) {
  return (
    <Field label={label}>
      <Input type="number" step={step} min={min} max={max} disabled={disabled} value={numberValue(value)}
        onChange={event => onChange(parseNumber(event.target.value))} className="h-9" />
    </Field>
  );
}

export function ColorField({ label, value, onChange, nullable = false, disabled }) {
  const enabled = value != null && value !== '';
  return (
    <Field label={label}>
      <div className="flex items-center gap-2">
        {nullable && <Switch checked={enabled} disabled={disabled} onCheckedChange={on => onChange(on ? '#000000' : null)} aria-label={`Use ${label}`} />}
        <input type="color" aria-label={label} disabled={disabled || !enabled} value={enabled ? value : '#ffffff'}
          onChange={event => onChange(event.target.value)} className="h-9 w-12 cursor-pointer rounded border border-input bg-background p-1 disabled:opacity-40" />
        <Input value={enabled ? value : 'None'} disabled={disabled || !enabled} onChange={event => onChange(event.target.value)} className="h-9 font-mono text-xs" />
      </div>
    </Field>
  );
}

export function ImageAssetField({ label, assetId, onChange, disabled }) {
  const inputRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const upload = async file => {
    if (!file) return;
    setBusy(true);
    try {
      const { asset } = await badgeTemplatesApi.uploadAsset(file.name, await fileToBase64(file));
      onChange({ asset_id: asset.id, asset_sha256: asset.sha256 });
      toast.success('Image uploaded');
    } catch (error) { toast.error(error.message); }
    finally { setBusy(false); if (inputRef.current) inputRef.current.value = ''; }
  };
  return (
    <Field label={label}>
      <div className="flex items-center gap-2">
        {assetId
          ? <img src={badgeTemplatesApi.assetUrl(assetId)} alt="" className="h-12 w-12 rounded border object-contain bg-slate-50" />
          : <div className="h-12 w-12 rounded border border-dashed bg-slate-50" />}
        <input ref={inputRef} type="file" accept="image/png,image/jpeg" className="hidden" onChange={event => upload(event.target.files?.[0])} />
        <Button type="button" size="sm" variant="outline" disabled={disabled || busy} onClick={() => inputRef.current?.click()}>
          <Upload className="mr-1 h-4 w-4" />{busy ? 'Uploading…' : assetId ? 'Replace' : 'Upload'}
        </Button>
        {assetId && !disabled && <Button type="button" size="sm" variant="ghost" onClick={() => onChange({ asset_id: null, asset_sha256: null })}>Remove</Button>}
      </div>
    </Field>
  );
}

const fieldOptions = BADGE_FIELDS.map(field => ({ value: field.key, label: field.label }));

export function ConditionEditor({ condition, onChange, disabled }) {
  const rules = condition?.rules || [];
  const update = next => onChange(next.rules.length ? next : null);
  const setRule = (index, patch) => update({ match: condition?.match || 'all', rules: rules.map((rule, i) => (i === index ? { ...rule, ...patch } : rule)) });
  return (
    <div className="space-y-2 rounded-md border border-slate-200 bg-slate-50 p-3">
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium">Show only when</span>
        {rules.length > 1 && (
          <NativeSelect className="w-28" disabled={disabled} value={condition?.match || 'all'}
            onChange={match => update({ match, rules })}
            options={[{ value: 'all', label: 'all match' }, { value: 'any', label: 'any match' }]} />
        )}
      </div>
      {!rules.length && <p className="text-xs text-slate-500">Always shown. Add a rule to show this element only for some attendees, for example a SPEAKER band when Registration type is Speaker.</p>}
      {rules.map((rule, index) => (
        <div key={index} className="grid grid-cols-[1fr_auto] gap-2 rounded border border-slate-200 bg-white p-2">
          <div className="space-y-2">
            <NativeSelect disabled={disabled} value={rule.field} options={fieldOptions} onChange={field => setRule(index, { field })} />
            <NativeSelect disabled={disabled} value={rule.operator} onChange={operator => setRule(index, { operator })}
              options={CONDITION_OPERATORS.map(value => ({ value, label: OPERATOR_LABELS[value] }))} />
            {!['is_empty', 'is_not_empty'].includes(rule.operator) && (
              <Input disabled={disabled} className="h-9" placeholder="Value" value={rule.value || ''} onChange={event => setRule(index, { value: event.target.value })} />
            )}
          </div>
          <Button type="button" size="icon" variant="ghost" disabled={disabled} aria-label="Remove rule"
            onClick={() => update({ match: condition?.match || 'all', rules: rules.filter((_, i) => i !== index) })}>
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      ))}
      <Button type="button" size="sm" variant="outline" disabled={disabled}
        onClick={() => update({ match: condition?.match || 'all', rules: [...rules, { field: 'registration_type', operator: 'equals', value: '' }] })}>
        <Plus className="mr-1 h-4 w-4" />Add rule
      </Button>
    </div>
  );
}

const LAYER_LABELS = { auto: 'Automatic', printed: 'Always printed', preprinted: 'Pre-printed on badge stock' };

export function BadgeElementEditor({ element, onChange, disabled }) {
  const set = patch => onChange({ ...element, ...patch });
  const insertToken = key => set({ text: `${element.text || ''}{{${key}}}` });
  return (
    <div className="space-y-4">
      <Field label="Label (for your reference)">
        <Input disabled={disabled} className="h-9" value={element.name || ''} onChange={event => set({ name: event.target.value })} placeholder={element.id} />
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <NumberField disabled={disabled} label="X (mm from left)" value={element.x_mm} onChange={x_mm => set({ x_mm })} min={0} />
        <NumberField disabled={disabled} label="Y (mm from top)" value={element.y_mm} onChange={y_mm => set({ y_mm })} min={0} />
        <NumberField disabled={disabled} label={element.type === 'line' ? 'Horizontal run (mm)' : 'Width (mm)'} value={element.width_mm} onChange={width_mm => set({ width_mm })} min={0} />
        <NumberField disabled={disabled} label={element.type === 'line' ? 'Vertical run (mm)' : 'Height (mm)'} value={element.height_mm} onChange={height_mm => set({ height_mm })} min={0} />
      </div>

      {element.type === 'text' && (
        <div className="space-y-3">
          <Field label="Text">
            <textarea disabled={disabled} value={element.text || ''} rows={2} onChange={event => set({ text: event.target.value })}
              className="w-full rounded-md border border-input bg-background px-2 py-1 font-mono text-sm" />
          </Field>
          <Field label="Insert field">
            <NativeSelect disabled={disabled} value="" onChange={key => key && insertToken(key)}
              options={[{ value: '', label: 'Choose a field to insert…' }, ...fieldOptions.filter(option => option.value !== 'qr_code')]} />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Font">
              <NativeSelect disabled={disabled} value={element.font_family} onChange={font_family => set({ font_family })}
                options={FONT_FAMILIES.map(value => ({ value, label: value }))} />
            </Field>
            <ColorField disabled={disabled} label="Colour" value={element.color} onChange={color => set({ color })} />
            <NumberField disabled={disabled} label="Size (pt)" value={element.font_size_pt} onChange={font_size_pt => set({ font_size_pt })} step={1} />
            <NumberField disabled={disabled} label="Smallest size (pt)" value={element.min_font_size_pt} onChange={min_font_size_pt => set({ min_font_size_pt })} step={1} />
            <Field label="Horizontal align">
              <NativeSelect disabled={disabled} value={element.align} onChange={align => set({ align })}
                options={[{ value: 'left', label: 'Left' }, { value: 'center', label: 'Centre' }, { value: 'right', label: 'Right' }]} />
            </Field>
            <Field label="Vertical align">
              <NativeSelect disabled={disabled} value={element.vertical_align} onChange={vertical_align => set({ vertical_align })}
                options={[{ value: 'top', label: 'Top' }, { value: 'middle', label: 'Middle' }, { value: 'bottom', label: 'Bottom' }]} />
            </Field>
            <Field label="When text is too long">
              <NativeSelect disabled={disabled} value={element.overflow} onChange={overflow => set({ overflow })}
                options={[{ value: 'shrink', label: 'Shrink to fit' }, { value: 'wrap', label: 'Wrap onto lines' }, { value: 'truncate', label: 'Cut off with …' }]} />
            </Field>
            {element.overflow === 'wrap'
              ? <NumberField disabled={disabled} label="Max lines" value={element.max_lines} onChange={max_lines => set({ max_lines })} step={1} min={1} max={10} />
              : <NumberField disabled={disabled} label="Line height" value={element.line_height} onChange={line_height => set({ line_height })} step={0.05} />}
          </div>
          <div className="flex flex-wrap gap-4 text-sm">
            {[['bold', 'Bold'], ['italic', 'Italic'], ['uppercase', 'UPPERCASE']].map(([key, label]) => (
              <label key={key} className="flex items-center gap-2">
                <Switch disabled={disabled} checked={Boolean(element[key])} onCheckedChange={value => set({ [key]: value })} />{label}
              </label>
            ))}
          </div>
        </div>
      )}

      {element.type === 'image' && (
        <div className="space-y-3">
          <ImageAssetField disabled={disabled} label="Image (PNG or JPG)" assetId={element.asset_id} onChange={set} />
          <Field label="Fit">
            <NativeSelect disabled={disabled} value={element.fit} onChange={fit => set({ fit })}
              options={[{ value: 'contain', label: 'Fit inside box' }, { value: 'cover', label: 'Fill box (crop)' }, { value: 'stretch', label: 'Stretch' }]} />
          </Field>
        </div>
      )}

      {(element.type === 'rect' || element.type === 'ellipse') && (
        <div className="grid grid-cols-2 gap-2">
          <ColorField disabled={disabled} label="Fill" nullable value={element.fill} onChange={fill => set({ fill })} />
          <ColorField disabled={disabled} label="Outline" nullable value={element.stroke} onChange={stroke => set({ stroke, stroke_width_mm: stroke ? (element.stroke_width_mm || 0.3) : 0 })} />
          {element.stroke && <NumberField disabled={disabled} label="Outline width (mm)" value={element.stroke_width_mm} onChange={stroke_width_mm => set({ stroke_width_mm })} step={0.1} />}
          {element.type === 'rect' && <NumberField disabled={disabled} label="Corner radius (mm)" value={element.corner_radius_mm} onChange={corner_radius_mm => set({ corner_radius_mm })} />}
        </div>
      )}

      {element.type === 'line' && (
        <div className="grid grid-cols-2 gap-2">
          <ColorField disabled={disabled} label="Colour" value={element.stroke} onChange={stroke => set({ stroke })} />
          <NumberField disabled={disabled} label="Thickness (mm)" value={element.stroke_width_mm} onChange={stroke_width_mm => set({ stroke_width_mm })} step={0.1} />
        </div>
      )}

      {element.type === 'qr' && (
        <div className="grid grid-cols-2 gap-2">
          <ColorField disabled={disabled} label="Colour" value={element.color} onChange={color => set({ color })} />
          <ColorField disabled={disabled} label="Background" nullable value={element.background} onChange={background => set({ background })} />
          <NumberField disabled={disabled} label="Quiet zone (modules)" value={element.margin_modules} onChange={margin_modules => set({ margin_modules })} step={1} min={0} max={4} />
          <Field label="Error correction">
            <NativeSelect disabled={disabled} value={element.error_correction} onChange={error_correction => set({ error_correction })}
              options={['L', 'M', 'Q', 'H'].map(value => ({ value, label: value }))} />
          </Field>
          <p className="col-span-2 text-xs text-slate-500">Encodes the attendee's check-in link. The code is drawn as a square centred in the box.</p>
        </div>
      )}

      <Field label="Print layer (for pre-printed badge stock)">
        <NativeSelect disabled={disabled} value={element.print_layer || 'auto'} onChange={print_layer => set({ print_layer })}
          options={Object.entries(LAYER_LABELS).map(([value, label]) => ({ value, label }))} />
        <p className="text-xs text-slate-500">
          Currently {effectivePrintLayer({ ...element, print_layer: element.print_layer || 'auto' }) === 'printed' ? 'printed by the badge printer' : 'treated as already on the badge stock'}.
          Only matters when the print profile prints variable content only.
        </p>
      </Field>

      <ConditionEditor disabled={disabled} condition={element.condition} onChange={condition => set({ condition })} />
    </div>
  );
}
