// Badge template definition + render payload contract.
//
// Browser-safe: no Node or web-app imports. The admin editor imports this file
// for the field catalogue and validation; the server and the Print Hub use it
// through ./index.js. See ./README.md for the documented payload contract.

export const BADGE_SCHEMA_VERSION = 1;
export const BADGE_RENDER_VERSION = 2;
export const MM_PER_PT = 25.4 / 72;
export const MAX_BADGE_ELEMENTS = 100;
export const MAX_BADGE_ASSET_BYTES = 2 * 1024 * 1024;

export class BadgeTemplateError extends Error {
  constructor(message, path = null) {
    super(path ? `${path}: ${message}` : message);
    this.name = 'BadgeTemplateError';
    this.path = path;
  }
}

/**
 * Fields a template may reference. Anything else is rejected, which is how
 * "approved" registration answers are enforced: only the registration answers
 * listed here can ever be resolved onto a badge.
 */
export const BADGE_FIELDS = Object.freeze([
  { key: 'first_name', label: 'First name', sample: 'Jane', group: 'attendee' },
  { key: 'last_name', label: 'Last name', sample: 'Smith', group: 'attendee' },
  { key: 'full_name', label: 'Full name', sample: 'Jane Smith', group: 'attendee' },
  { key: 'organisation', label: 'Organisation', sample: 'Manchester University', group: 'attendee' },
  { key: 'job_title', label: 'Job title', sample: 'Consultant Physician', group: 'attendee' },
  { key: 'membership_type', label: 'Membership type', sample: 'Full Member', group: 'attendee' },
  { key: 'registration_type', label: 'Registration type (ticket)', sample: 'Delegate', group: 'registration' },
  { key: 'attendee_number', label: 'Attendee number (booking reference)', sample: 'BK-000123', group: 'registration' },
  { key: 'speaker', label: 'Speaker (shows "Speaker" for listed speakers)', sample: '', group: 'registration' },
  { key: 'event_name', label: 'Event name', sample: 'Annual Conference 2027', group: 'event' },
  { key: 'event_date', label: 'Event date', sample: '12–13 March 2027', group: 'event' },
  { key: 'qr_code', label: 'Check-in QR code', sample: 'https://example.org/EventCheckIn?token=PREVIEW', group: 'event' },
  { key: 'registration.designation', label: 'Registration answer: designation', sample: 'Dr', group: 'registration_answers' },
  { key: 'registration.dietary', label: 'Registration answer: dietary requirements', sample: 'Vegetarian', group: 'registration_answers' },
  { key: 'registration.allergies', label: 'Registration answer: allergies', sample: 'Nuts', group: 'registration_answers' },
  { key: 'registration.accessibility', label: 'Registration answer: accessibility needs', sample: 'Step-free access', group: 'registration_answers' },
  { key: 'registration.buddy', label: 'Registration answer: buddy requested (shows "Buddy")', sample: '', group: 'registration_answers' },
]);
export const BADGE_FIELD_KEYS = new Set(BADGE_FIELDS.map(field => field.key));

export function badgeSampleValues(overrides = {}) {
  const values = Object.fromEntries(BADGE_FIELDS.map(field => [field.key, field.sample]));
  for (const [key, value] of Object.entries(overrides || {})) {
    if (BADGE_FIELD_KEYS.has(key)) values[key] = value == null ? '' : String(value);
  }
  return values;
}

export const ELEMENT_TYPES = ['text', 'image', 'rect', 'ellipse', 'line', 'qr'];
export const FONT_FAMILIES = ['Helvetica', 'Times', 'Courier'];
export const CONDITION_OPERATORS = ['equals', 'not_equals', 'contains', 'in', 'is_empty', 'is_not_empty'];
export const OUTPUT_MODES = ['full_badge', 'variable_only'];
const TOKEN = /\{\{\s*([a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)?)\s*\}\}/g;
const HEX = /^#[0-9a-fA-F]{6}$/;
const ID = /^[A-Za-z0-9_-]{1,40}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EPSILON = 0.01;

export function templateTokens(text) {
  return [...String(text || '').matchAll(TOKEN)].map(match => match[1]);
}

export function substituteTokens(text, values) {
  return String(text || '').replace(TOKEN, (_, key) => {
    const value = values?.[key];
    return value == null ? '' : String(value);
  });
}

function number(value, path, { min, max, fallback }) {
  const n = value === undefined || value === null || value === '' ? fallback : Number(value);
  if (!Number.isFinite(n)) throw new BadgeTemplateError('must be a number', path);
  if (n < min - 1e-9 || n > max + 1e-9) throw new BadgeTemplateError(`must be between ${min} and ${max}`, path);
  return Math.round(n * 1000) / 1000;
}

function color(value, path, { nullable = false, fallback = null } = {}) {
  if (value === undefined) value = fallback;
  if (value === null || value === '' || value === 'none') {
    if (nullable) return null;
    throw new BadgeTemplateError('colour is required', path);
  }
  if (!HEX.test(String(value))) throw new BadgeTemplateError('must be a #RRGGBB colour', path);
  return String(value).toLowerCase();
}

function oneOf(value, allowed, path, fallback) {
  const v = value === undefined || value === null || value === '' ? fallback : value;
  if (!allowed.includes(v)) throw new BadgeTemplateError(`must be one of ${allowed.join(', ')}`, path);
  return v;
}

function assetRef(input, path, required) {
  const id = input?.asset_id ?? null;
  const sha = input?.asset_sha256 ?? null;
  if (!id && !sha && !required) return { asset_id: null, asset_sha256: null };
  if (!UUID.test(String(id || '')) || !/^[a-f0-9]{64}$/.test(String(sha || ''))) {
    throw new BadgeTemplateError('choose an uploaded image', path);
  }
  return { asset_id: String(id).toLowerCase(), asset_sha256: String(sha) };
}

function fieldKey(value, path) {
  const key = String(value || '').trim();
  if (!BADGE_FIELD_KEYS.has(key)) throw new BadgeTemplateError(`unknown field "${key}"`, path);
  return key;
}

export function normalizeCondition(input, path = 'condition') {
  if (input === undefined || input === null) return null;
  if (typeof input !== 'object' || Array.isArray(input)) throw new BadgeTemplateError('must be an object', path);
  const rules = Array.isArray(input.rules) ? input.rules : null;
  if (!rules) throw new BadgeTemplateError('rules must be a list', path);
  if (!rules.length) return null;
  if (rules.length > 10) throw new BadgeTemplateError('at most 10 rules are allowed', path);
  return {
    match: oneOf(input.match, ['all', 'any'], `${path}.match`, 'all'),
    rules: rules.map((rule, index) => {
      const rulePath = `${path}.rules[${index}]`;
      const operator = oneOf(rule?.operator, CONDITION_OPERATORS, `${rulePath}.operator`, 'equals');
      const needsValue = !['is_empty', 'is_not_empty'].includes(operator);
      const value = needsValue ? String(rule?.value ?? '').slice(0, 200) : '';
      if (needsValue && !value.trim()) throw new BadgeTemplateError('a comparison value is required', `${rulePath}.value`);
      return { field: fieldKey(rule?.field, `${rulePath}.field`), operator, value };
    }),
  };
}

const norm = value => String(value ?? '').trim().toLowerCase();

/** Case-insensitive, whitespace-trimmed comparisons. A null condition is always true. */
export function evaluateCondition(condition, values) {
  if (!condition || !condition.rules?.length) return true;
  const results = condition.rules.map(rule => {
    const actual = norm(values?.[rule.field]);
    const expected = norm(rule.value);
    switch (rule.operator) {
      case 'equals': return actual === expected;
      case 'not_equals': return actual !== expected;
      case 'contains': return expected !== '' && actual.includes(expected);
      case 'in': return expected.split(',').map(part => part.trim()).filter(Boolean).includes(actual);
      case 'is_empty': return actual === '';
      case 'is_not_empty': return actual !== '';
      default: return false;
    }
  });
  return condition.match === 'any' ? results.some(Boolean) : results.every(Boolean);
}

function normalizeElement(input, index, page) {
  const path = `elements[${index}]`;
  if (!input || typeof input !== 'object') throw new BadgeTemplateError('must be an object', path);
  const type = oneOf(input.type, ELEMENT_TYPES, `${path}.type`);
  const id = String(input.id || '');
  if (!ID.test(id)) throw new BadgeTemplateError('needs an id of letters, numbers, - or _', `${path}.id`);
  const base = {
    id,
    type,
    name: input.name == null ? null : String(input.name).slice(0, 80),
    x_mm: number(input.x_mm, `${path}.x_mm`, { min: 0, max: page.width_mm }),
    y_mm: number(input.y_mm, `${path}.y_mm`, { min: 0, max: page.height_mm }),
    width_mm: number(input.width_mm, `${path}.width_mm`, { min: 0, max: page.width_mm }),
    height_mm: number(input.height_mm, `${path}.height_mm`, { min: 0, max: page.height_mm }),
    print_layer: oneOf(input.print_layer, ['auto', 'printed', 'preprinted'], `${path}.print_layer`, 'auto'),
    condition: normalizeCondition(input.condition, `${path}.condition`),
  };
  if (type === 'line') {
    if (base.width_mm <= 0 && base.height_mm <= 0) throw new BadgeTemplateError('a line needs a length', path);
  } else if (base.width_mm <= 0 || base.height_mm <= 0) {
    throw new BadgeTemplateError('width and height must be greater than 0', path);
  }
  if (base.x_mm + base.width_mm > page.width_mm + EPSILON || base.y_mm + base.height_mm > page.height_mm + EPSILON) {
    throw new BadgeTemplateError('must fit inside the badge', path);
  }
  if (type === 'text') {
    const text = String(input.text ?? '');
    if (!text.trim()) throw new BadgeTemplateError('text is required', `${path}.text`);
    if (text.length > 500) throw new BadgeTemplateError('text must be 500 characters or fewer', `${path}.text`);
    for (const token of templateTokens(text)) fieldKey(token, `${path}.text`);
    const fontSize = number(input.font_size_pt, `${path}.font_size_pt`, { min: 4, max: 144, fallback: 12 });
    const minSize = number(input.min_font_size_pt, `${path}.min_font_size_pt`, { min: 4, max: fontSize, fallback: Math.min(fontSize, 6) });
    return {
      ...base,
      text,
      font_family: oneOf(input.font_family, FONT_FAMILIES, `${path}.font_family`, 'Helvetica'),
      bold: Boolean(input.bold),
      italic: Boolean(input.italic),
      uppercase: Boolean(input.uppercase),
      font_size_pt: fontSize,
      min_font_size_pt: minSize,
      line_height: number(input.line_height, `${path}.line_height`, { min: 0.8, max: 3, fallback: 1.15 }),
      color: color(input.color, `${path}.color`, { fallback: '#111111' }),
      align: oneOf(input.align, ['left', 'center', 'right'], `${path}.align`, 'left'),
      vertical_align: oneOf(input.vertical_align, ['top', 'middle', 'bottom'], `${path}.vertical_align`, 'middle'),
      overflow: oneOf(input.overflow, ['shrink', 'wrap', 'truncate'], `${path}.overflow`, 'shrink'),
      max_lines: Math.round(number(input.max_lines, `${path}.max_lines`, { min: 1, max: 10, fallback: 2 })),
    };
  }
  if (type === 'image') {
    return { ...base, ...assetRef(input, `${path}.asset_id`, true),
      fit: oneOf(input.fit, ['contain', 'cover', 'stretch'], `${path}.fit`, 'contain') };
  }
  if (type === 'rect' || type === 'ellipse') {
    const fill = color(input.fill, `${path}.fill`, { nullable: true, fallback: '#e5e7eb' });
    const stroke = color(input.stroke, `${path}.stroke`, { nullable: true, fallback: null });
    const strokeWidth = number(input.stroke_width_mm, `${path}.stroke_width_mm`, { min: 0, max: 10, fallback: stroke ? 0.3 : 0 });
    if (!fill && !(stroke && strokeWidth > 0)) throw new BadgeTemplateError('needs a fill or an outline', path);
    const result = { ...base, fill, stroke, stroke_width_mm: stroke ? strokeWidth : 0 };
    if (type === 'rect') {
      result.corner_radius_mm = number(input.corner_radius_mm, `${path}.corner_radius_mm`,
        { min: 0, max: Math.min(base.width_mm, base.height_mm) / 2, fallback: 0 });
    }
    return result;
  }
  if (type === 'line') {
    return { ...base, stroke: color(input.stroke, `${path}.stroke`, { fallback: '#111111' }),
      stroke_width_mm: number(input.stroke_width_mm, `${path}.stroke_width_mm`, { min: 0.05, max: 10, fallback: 0.5 }) };
  }
  // qr
  const field = fieldKey(input.field || 'qr_code', `${path}.field`);
  return {
    ...base,
    field,
    color: color(input.color, `${path}.color`, { fallback: '#000000' }),
    background: color(input.background, `${path}.background`, { nullable: true, fallback: '#ffffff' }),
    margin_modules: Math.round(number(input.margin_modules, `${path}.margin_modules`, { min: 0, max: 4, fallback: 1 })),
    error_correction: oneOf(input.error_correction, ['L', 'M', 'Q', 'H'], `${path}.error_correction`, 'M'),
  };
}

/** Validate and canonicalise a template definition. Throws BadgeTemplateError. */
export function normalizeBadgeDefinition(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new BadgeTemplateError('Badge definition must be an object');
  const schema = input.schema_version ?? BADGE_SCHEMA_VERSION;
  if (schema !== BADGE_SCHEMA_VERSION) throw new BadgeTemplateError(`Unsupported badge schema version ${schema}`);
  const width = number(input.width_mm, 'width_mm', { min: 20, max: 300 });
  const height = number(input.height_mm, 'height_mm', { min: 20, max: 300 });
  const orientation = oneOf(input.orientation, ['portrait', 'landscape'], 'orientation', width > height ? 'landscape' : 'portrait');
  if (orientation === 'portrait' && width > height) throw new BadgeTemplateError('portrait badges must be taller than they are wide', 'orientation');
  if (orientation === 'landscape' && height > width) throw new BadgeTemplateError('landscape badges must be wider than they are tall', 'orientation');
  const background = input.background || {};
  const backgroundAsset = assetRef(background, 'background.asset_id', false);
  const profile = input.print_profile || {};
  const page = { width_mm: width, height_mm: height };
  const elements = Array.isArray(input.elements) ? input.elements : [];
  if (elements.length > MAX_BADGE_ELEMENTS) throw new BadgeTemplateError(`at most ${MAX_BADGE_ELEMENTS} elements are allowed`, 'elements');
  const normalized = elements.map((element, index) => normalizeElement(element, index, page));
  const ids = new Set();
  for (const element of normalized) {
    if (ids.has(element.id)) throw new BadgeTemplateError(`duplicate element id "${element.id}"`, 'elements');
    ids.add(element.id);
  }
  return {
    schema_version: BADGE_SCHEMA_VERSION,
    width_mm: width,
    height_mm: height,
    orientation,
    background: {
      color: color(background.color, 'background.color', { nullable: true, fallback: '#ffffff' }),
      ...backgroundAsset,
      fit: oneOf(background.fit, ['contain', 'cover', 'stretch'], 'background.fit', 'cover'),
    },
    print_profile: {
      dpi: Math.round(number(profile.dpi, 'print_profile.dpi', { min: 72, max: 1200, fallback: 300 })),
      output_mode: oneOf(profile.output_mode, OUTPUT_MODES, 'print_profile.output_mode', 'full_badge'),
    },
    elements: normalized,
  };
}

export function isDynamicElement(element) {
  if (element.type === 'qr') return true;
  if (element.condition) return true;
  return element.type === 'text' && templateTokens(element.text).length > 0;
}

/** printed | preprinted. 'auto' prints dynamic or conditional content only. */
export function effectivePrintLayer(element) {
  if (element.print_layer === 'printed' || element.print_layer === 'preprinted') return element.print_layer;
  return isDynamicElement(element) ? 'printed' : 'preprinted';
}

/** Field keys this definition can read (text tokens, QR sources and conditions). */
export function requiredBadgeFields(definition) {
  const keys = new Set();
  for (const element of definition?.elements || []) {
    if (element.type === 'text') templateTokens(element.text).forEach(key => keys.add(key));
    if (element.type === 'qr') keys.add(element.field || 'qr_code');
    for (const rule of element.condition?.rules || []) keys.add(rule.field);
  }
  return [...keys].filter(key => BADGE_FIELD_KEYS.has(key)).sort();
}

/** Asset references (id + sha) the definition needs. */
export function referencedBadgeAssets(definition) {
  const refs = new Map();
  const add = ref => { if (ref?.asset_id) refs.set(ref.asset_id, ref.asset_sha256); };
  add(definition?.background);
  for (const element of definition?.elements || []) if (element.type === 'image') add(element);
  return [...refs].map(([asset_id, asset_sha256]) => ({ asset_id, asset_sha256 }));
}

export function defaultBadgeDefinition() {
  return normalizeBadgeDefinition({
    width_mm: 86, height_mm: 120, orientation: 'portrait',
    background: { color: '#ffffff' },
    print_profile: { dpi: 300, output_mode: 'full_badge' },
    elements: [
      { id: 'event', type: 'text', text: '{{event_name}}', x_mm: 6, y_mm: 6, width_mm: 74, height_mm: 8,
        font_size_pt: 11, bold: true, align: 'center', color: '#334155' },
      { id: 'name', type: 'text', text: '{{full_name}}', x_mm: 6, y_mm: 30, width_mm: 74, height_mm: 22,
        font_size_pt: 26, min_font_size_pt: 12, bold: true, align: 'center', overflow: 'wrap', max_lines: 2 },
      { id: 'job', type: 'text', text: '{{job_title}}', x_mm: 6, y_mm: 54, width_mm: 74, height_mm: 7,
        font_size_pt: 11, align: 'center', color: '#334155' },
      { id: 'org', type: 'text', text: '{{organisation}}', x_mm: 6, y_mm: 62, width_mm: 74, height_mm: 8,
        font_size_pt: 13, bold: true, align: 'center' },
      { id: 'qr', type: 'qr', field: 'qr_code', x_mm: 28, y_mm: 76, width_mm: 30, height_mm: 30 },
      { id: 'speaker-band', type: 'rect', x_mm: 0, y_mm: 108, width_mm: 86, height_mm: 12, fill: '#dc2626',
        condition: { match: 'any', rules: [{ field: 'registration_type', operator: 'equals', value: 'Speaker' },
          { field: 'speaker', operator: 'is_not_empty' }] } },
      { id: 'speaker-label', type: 'text', text: 'SPEAKER', x_mm: 0, y_mm: 108, width_mm: 86, height_mm: 12,
        font_size_pt: 16, bold: true, align: 'center', color: '#ffffff',
        condition: { match: 'any', rules: [{ field: 'registration_type', operator: 'equals', value: 'Speaker' },
          { field: 'speaker', operator: 'is_not_empty' }] } },
    ],
  });
}
