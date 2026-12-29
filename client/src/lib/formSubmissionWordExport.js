import { bundleSubmissionLabel } from './formBundles.js';
import { formatCartReceipt } from './formCart.js';
import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  HeadingLevel,
  AlignmentType,
  Table,
  TableRow,
  TableCell,
  WidthType,
  PageBreak,
  Footer,
  ImageRun,
  ExternalHyperlink,
} from 'docx';
import moment from 'moment';
import {
  getSubmissionFieldValue,
  resolveRelationshipDisplayLabel,
  resolveSubmissionField,
} from './relationshipDisplayLabels.js';
import {
  containsFormNotListedValue,
  formatFormRelationshipDisplayValue,
  FORM_NOT_LISTED_LABELS_KEY,
  FORM_NOT_LISTED_TEXT_KEY,
  resolveFormNotListedDisplayValue,
} from '../../../shared/formNotListedChoice.js';
import {
  formatRepeatableCellValue,
  formatRepeatableRowsText,
  getRepeatableRowChildren,
  isRepeatableRowsField,
  resolveRepeatableOrganisationLabel,
} from '../../../shared/repeatableFormRowsFormat.js';

const MOJIBAKE_MAP = [
  ['â€¯', '\u202F'],
  ['â€™', '\u2019'],
  ['â€˜', '\u2018'],
  ['â€œ', '\u201C'],
  ['â€\u009D', '\u201D'],
  ['â€"', '\u2014'],
  ['â€"', '\u2013'],
  ['â€¦', '\u2026'],
  ['Â£', '£'],
  ['Â©', '©'],
  ['Â®', '®'],
  ['Â°', '°'],
  ['Â', ''],
];

export function cleanMojibake(input) {
  if (input == null) return '';
  let out = String(input);
  for (const [from, to] of MOJIBAKE_MAP) {
    if (out.indexOf(from) !== -1) {
      out = out.split(from).join(to);
    }
  }
  return out;
}

export function sanitizeFileName(name) {
  if (!name) return 'submission';
  return String(name)
    .replace(/[\\/:*?"<>|\u0000-\u001F]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .substring(0, 120) || 'submission';
}

function isBulletLine(line) {
  return /^\s*([-*•])\s+/.test(line);
}

function stripBulletPrefix(line) {
  return line.replace(/^\s*([-*•])\s+/, '');
}

function makeLinesFromText(value) {
  const cleaned = cleanMojibake(value);
  if (!cleaned) return [{ kind: 'text', text: '' }];
  const rawLines = cleaned.split(/\r?\n/);
  const out = [];
  for (const raw of rawLines) {
    const line = raw.replace(/\s+$/, '');
    if (isBulletLine(line)) {
      out.push({ kind: 'bullet', text: stripBulletPrefix(line) });
    } else {
      out.push({ kind: 'text', text: line });
    }
  }
  return out;
}

function paragraphsFromLines(lines) {
  return (lines || []).map(l => {
    if (l && l.kind === 'bullet') {
      return new Paragraph({ children: [new TextRun(l.text || '')], bullet: { level: 0 } });
    }
    return new Paragraph({ children: [new TextRun((l && l.text) || '')] });
  });
}

function makeParagraphsFromText(value) {
  return paragraphsFromLines(makeLinesFromText(value));
}

function makeCell(children, opts = {}) {
  return new TableCell({
    children: Array.isArray(children) ? children : [children],
    width: opts.width,
    shading: opts.shading,
  });
}

const HEADER_SHADING = { type: 'clear', color: 'auto', fill: 'F1F5F9' };

async function fetchImageBuffer(url) {
  if (!url || typeof url !== 'string') return null;
  try {
    const res = await fetch(url, { credentials: 'omit' });
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    return new Uint8Array(buf);
  } catch {
    return null;
  }
}

function detectImageType(url) {
  const lower = String(url || '').toLowerCase();
  if (lower.endsWith('.png')) return 'png';
  if (lower.endsWith('.gif')) return 'gif';
  if (lower.endsWith('.bmp')) return 'bmp';
  if (lower.endsWith('.svg')) return 'svg';
  return 'jpg';
}

// Resolve award type signal: 'team' | 'individual' | null
export function resolveAwardType(submission, form) {
  if (!submission) return null;
  const appLevel = form?.application_level;
  if (appLevel === 'organisation' || appLevel === 'organization') return 'team';
  if (appLevel === 'member') return 'individual';

  const data = submission.submission_data || {};
  const fields = form?.fields || [];
  const candidateLabels = ['award type', 'team or individual', 'award category type', 'application type'];
  for (const field of fields) {
    if (!field || !field.label) continue;
    const labelLower = String(field.label).toLowerCase();
    if (candidateLabels.some(c => labelLower.includes(c))) {
      const v = getSubmissionFieldValue(data, field);
      const str = Array.isArray(v) ? v.join(' ').toLowerCase() : String(v || '').toLowerCase();
      if (str.includes('team') || str.includes('organisation') || str.includes('organization')) return 'team';
      if (str.includes('individual') || str.includes('member')) return 'individual';
    }
  }

  for (const [, v] of Object.entries(data)) {
    const str = Array.isArray(v) ? v.join(' ').toLowerCase() : String(v || '').toLowerCase();
    if (str === 'team' || str === 'team award') return 'team';
    if (str === 'individual' || str === 'individual award') return 'individual';
  }

  return null;
}

function getApplicantName(submission, form) {
  if (submission?.submitted_by_name) return submission.submitted_by_name;
  const data = submission?.submission_data || {};
  const fields = form?.fields || [];
  for (const field of fields) {
    if (!field || !field.label) continue;
    const lower = String(field.label).toLowerCase();
    if (lower.includes('name') || lower.includes('applicant') || lower.includes('organisation') || lower.includes('organization')) {
      const v = getSubmissionFieldValue(data, field);
      if (typeof v === 'string' && v.trim()) return v.trim();
    }
  }
  return `Submission ${submission?.id || ''}`.trim();
}

function getAwardCategory(submission, form) {
  const data = submission?.submission_data || {};
  const fields = form?.fields || [];
  for (const field of fields) {
    if (!field || !field.label) continue;
    const lower = String(field.label).toLowerCase();
    if (lower.includes('award') && (lower.includes('category') || lower.includes('classification') || lower.includes('class'))) {
      const v = getSubmissionFieldValue(data, field);
      if (typeof v === 'string' && v.trim()) return v.trim();
      if (Array.isArray(v) && v.length) return v.join(', ');
    }
  }
  return '';
}

function formatResponseValueToJson(value, fieldDef, resolvers, submissionData = {}) {
  if (value == null || value === '') return { lines: [{ kind: 'text', text: '' }], files: [] };
  const fieldType = fieldDef?.type;
  if (fieldType === 'sales_cart') {
    return { lines: makeLinesFromText(formatCartReceipt(submissionData?.__cart_receipt) || 'Cart receipt unavailable'), files: [] };
  }
  if (fieldType === 'sales_bundle') {
    return { lines: makeLinesFromText(String(bundleSubmissionLabel(submissionData, fieldDef, value))), files: [] };
  }
  const r = resolvers || {};
  // Month/year repeatable date answers are deliberately partial values. Keep
  // date strings as submitted; a Word export must not invent a day or parse
  // them through a timezone-aware Date.
  if (fieldType === 'date' && typeof value === 'string') {
    return { lines: makeLinesFromText(value), files: [] };
  }
  if (fieldType === 'relationship_dropdown') {
    const resolveRecordLabel = typeof r.resolveRelationshipLabel === 'function'
      ? r.resolveRelationshipLabel
      : (entry) => resolveRelationshipDisplayLabel(entry, {});
    const text = formatFormRelationshipDisplayValue(
      fieldDef,
      value,
      submissionData,
      {},
      { resolveRecordLabel },
    );
    return { lines: makeLinesFromText(text), files: [] };
  }
  const wasNotListed = containsFormNotListedValue(value);
  value = resolveFormNotListedDisplayValue(fieldDef, value, submissionData);
  if (wasNotListed) {
    const text = Array.isArray(value) ? value.join(', ') : value;
    return { lines: makeLinesFromText(text), files: [] };
  }
  if (isRepeatableRowsField(fieldDef)) {
    const text = formatRepeatableRowsText(fieldDef, value, {
      submissionData,
      includeCell: r.includeRepeatableCell
        ? (child, rowIndex) => r.includeRepeatableCell(fieldDef, child, rowIndex)
        : undefined,
      formatCell: (cellValue, child, row) => {
        if (child?.type === 'relationship_dropdown') {
          const resolveRecordLabel = typeof r.resolveRelationshipLabel === 'function'
            ? r.resolveRelationshipLabel
            : (entry) => resolveRelationshipDisplayLabel(entry, {});
          return formatFormRelationshipDisplayValue(
            child,
            cellValue,
            submissionData,
            {},
            { parentField: fieldDef, row, resolveRecordLabel },
          );
        }
        if (child?.type === 'organisation_dropdown') {
          return resolveRepeatableOrganisationLabel(cellValue, r.organisationNamesById);
        }
        return formatRepeatableCellValue(cellValue, child);
      },
    });
    // Keep the labelled row text in the response, but also discover nested
    // uploads for the same Supporting Documents links as top-level files.
    // resolveFile builds an authorized storage URL; the persisted row remains
    // the original metadata, never an expiring signed URL.
    const fileChildren = getRepeatableRowChildren(fieldDef).filter(child => child.type === 'file');
    const files = [];
    if (typeof r.resolveFile === 'function') {
      for (const [rowIndex, row] of (Array.isArray(value) ? value : []).entries()) {
        if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
        for (const child of fileChildren) {
          if (r.includeRepeatableCell && !r.includeRepeatableCell(fieldDef, child, rowIndex)) continue;
          if (row[child.id] == null || row[child.id] === '') continue;
          const resolved = r.resolveFile(row[child.id]);
          if (resolved) files.push({
            ...resolved,
            name: `Row ${rowIndex + 1} — ${child.label || child.id}: ${resolved.name || 'file'}`,
          });
        }
      }
    }
    return { lines: makeLinesFromText(text), files };
  }

  if (fieldType === 'file') {
    let rawList = value;
    if (typeof rawList === 'string') {
      const trimmed = rawList.trim();
      if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
        try { rawList = JSON.parse(trimmed); } catch { rawList = [rawList]; }
      } else {
        rawList = [rawList];
      }
    }
    if (!Array.isArray(rawList)) rawList = [rawList];
    return { lines: null, files: rawList.map(f => r.resolveFile(f)).filter(Boolean) };
  }

  if (fieldType === 'organisation_dropdown') {
    const v = Array.isArray(value) ? value.map(r.resolveOrgName).join(', ') : r.resolveOrgName(value);
    return { lines: makeLinesFromText(v), files: [] };
  }
  if (fieldType === 'organisation_group_dropdown') {
    const resolve = typeof r.resolveOrgGroupName === 'function'
      ? r.resolveOrgGroupName
      : () => 'Unavailable organisation group';
    const v = Array.isArray(value) ? value.map(resolve).join(', ') : resolve(value);
    return { lines: makeLinesFromText(v), files: [] };
  }
  if (fieldType === 'member_dropdown') {
    const v = Array.isArray(value) ? value.map(r.resolveMemberName).join(', ') : r.resolveMemberName(value);
    return { lines: makeLinesFromText(v), files: [] };
  }
  if (fieldType === 'role_dropdown') {
    const v = Array.isArray(value) ? value.map(r.resolveRoleName).join(', ') : r.resolveRoleName(value);
    return { lines: makeLinesFromText(v), files: [] };
  }
  if (fieldType === 'category_dropdown' || fieldType === 'category_multiselect') {
    const v = Array.isArray(value) ? value.map(r.resolveResourceCategoryLabel).join(', ') : r.resolveResourceCategoryLabel(value);
    return { lines: makeLinesFromText(v), files: [] };
  }
  if (fieldType === 'communication_preferences') {
    return { lines: makeLinesFromText(r.resolveCommunicationPreferences(value)), files: [] };
  }
  if (fieldType === 'image_buttons') {
    const v = Array.isArray(value)
      ? value.map(x => r.resolveImageButtonLabel(x, fieldDef)).join(', ')
      : r.resolveImageButtonLabel(value, fieldDef);
    return { lines: makeLinesFromText(v), files: [] };
  }
  if (fieldType === 'custom_field') {
    return { lines: makeLinesFromText(r.resolveCustomFieldValue(value, fieldDef)), files: [] };
  }

  if (Array.isArray(value)) {
    const allStrings = value.every(v => v == null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean');
    if (allStrings) {
      const lines = value
        .filter(v => v !== '' && v != null)
        .map(v => ({ kind: 'bullet', text: cleanMojibake(String(v)) }));
      return { lines: lines.length ? lines : [{ kind: 'text', text: '' }], files: [] };
    }
    return { lines: makeLinesFromText(value.map(v => JSON.stringify(v)).join(', ')), files: [] };
  }

  if (typeof value === 'object') {
    const text = Object.entries(value)
      .filter(([, v]) => v != null && v !== '')
      .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
      .join('\n');
    return { lines: makeLinesFromText(text), files: [] };
  }

  if (typeof value === 'boolean') {
    return { lines: makeLinesFromText(value ? 'Yes' : 'No'), files: [] };
  }

  return { lines: makeLinesFromText(String(value)), files: [] };
}

function formatResponseValue(value, fieldDef, resolvers, submissionData = {}) {
  const json = formatResponseValueToJson(value, fieldDef, resolvers, submissionData);
  return {
    paragraphs: json.lines ? paragraphsFromLines(json.lines) : null,
    files: json.files,
  };
}

// Build a JSON-serializable description of a submission section.
// This is the checkpointable intermediate format used by the background
// export worker so progress survives across function invocations.
export function resolveSubmissionToPrepared({ submission, form, selectedOptions, resolvers }) {
  const applicantName = cleanMojibake(getApplicantName(submission, form));
  const awardCategory = cleanMojibake(getAwardCategory(submission, form));
  const formMissing = !form;
  const rows = [];
  const supportingDocs = [];
  const receipt = submission.submission_data?.__cart_receipt;
  let receiptIncluded = false;

  for (const opt of selectedOptions) {
    if (opt.key === '__cart_receipt' || opt.key === '__bundle_labels' || opt.key === FORM_NOT_LISTED_LABELS_KEY || opt.key === FORM_NOT_LISTED_TEXT_KEY) continue;
    const label = cleanMojibake(opt.label || '');
    let lines = null;
    let files = [];

    switch (opt.key) {
      case '__form_name':
        lines = makeLinesFromText(resolvers.resolveFormName(submission));
        break;
      case '__submitter_name':
        lines = makeLinesFromText(submission.submitted_by_name || '');
        break;
      case '__submitter_email':
        lines = makeLinesFromText(resolvers.getSubmitterEmail(submission) || '');
        break;
      case '__status': {
        const s = submission.status || 'new';
        lines = makeLinesFromText(s.charAt(0).toUpperCase() + s.slice(1));
        break;
      }
      case '__submission_date':
        lines = makeLinesFromText(moment(submission.created_date).format('YYYY-MM-DD HH:mm'));
        break;
      default: {
        if (receipt?.fieldId === opt.key || resolveSubmissionField(form?.fields, opt.key)?.type === 'sales_cart') {
          lines = makeLinesFromText(formatCartReceipt(receipt) || 'Cart receipt unavailable');
          receiptIncluded = true;
          break;
        }
        const fieldDef = resolveSubmissionField(form?.fields, opt.key);
        const val = fieldDef
          ? getSubmissionFieldValue(submission.submission_data, fieldDef)
          : submission.submission_data?.[opt.key];
        const result = formatResponseValueToJson(val, fieldDef, resolvers, submission.submission_data);
        lines = result.lines;
        files = result.files || [];
        if (files.length) supportingDocs.push({ label, files });
      }
    }

    if (lines) {
      rows.push({ label, kind: 'lines', lines });
    } else if (files.length) {
      rows.push({ label, kind: 'filesNote', count: files.length });
    }
  }

  if (!receiptIncluded && formatCartReceipt(receipt)) {
    rows.push({ label: 'Cart receipt', kind: 'lines', lines: makeLinesFromText(formatCartReceipt(receipt)) });
  }
  return { applicantName, awardCategory, formMissing, rows, supportingDocs };
}

// Render a prepared JSON section to docx children. Inverse of resolveSubmissionToPrepared.
export function renderPreparedSection(prepared, isLast) {
  const children = [];
  children.push(new Paragraph({
    heading: HeadingLevel.HEADING_1,
    children: [new TextRun({ text: prepared.applicantName || '', bold: true })],
    spacing: { before: 200, after: 80 },
  }));
  if (prepared.awardCategory) {
    children.push(new Paragraph({
      heading: HeadingLevel.HEADING_2,
      children: [new TextRun({ text: prepared.awardCategory, italics: true })],
      spacing: { after: 120 },
    }));
  }
  if (prepared.formMissing) {
    children.push(new Paragraph({
      children: [new TextRun({ text: '[Form definition not available — raw responses only]', italics: true, color: '888888' })],
      spacing: { after: 120 },
    }));
  }

  const tableRows = [
    new TableRow({
      tableHeader: true,
      children: [
        makeCell(new Paragraph({ children: [new TextRun({ text: 'Field / Question', bold: true })] }), { shading: HEADER_SHADING, width: { size: 35, type: WidthType.PERCENTAGE } }),
        makeCell(new Paragraph({ children: [new TextRun({ text: 'Response', bold: true })] }), { shading: HEADER_SHADING, width: { size: 65, type: WidthType.PERCENTAGE } }),
      ],
    }),
  ];

  for (const row of prepared.rows || []) {
    if (row.kind === 'lines') {
      tableRows.push(new TableRow({
        children: [
          makeCell(new Paragraph({ children: [new TextRun({ text: row.label })] })),
          makeCell(paragraphsFromLines(row.lines)),
        ],
      }));
    } else if (row.kind === 'filesNote') {
      tableRows.push(new TableRow({
        children: [
          makeCell(new Paragraph({ children: [new TextRun({ text: row.label })] })),
          makeCell(new Paragraph({ children: [new TextRun({ text: `${row.count} file(s) — see Supporting Documents below`, italics: true })] })),
        ],
      }));
    }
  }

  children.push(new Table({ rows: tableRows, width: { size: 100, type: WidthType.PERCENTAGE } }));

  if (prepared.supportingDocs && prepared.supportingDocs.length) {
    children.push(new Paragraph({
      heading: HeadingLevel.HEADING_3,
      children: [new TextRun({ text: 'Supporting Documents', bold: true })],
      spacing: { before: 200, after: 80 },
    }));
    for (const group of prepared.supportingDocs) {
      children.push(new Paragraph({
        children: [new TextRun({ text: group.label, bold: true })],
        spacing: { before: 80, after: 40 },
      }));
      for (const file of group.files || []) {
        const name = cleanMojibake(file.name || 'file');
        if (file.url) {
          children.push(new Paragraph({
            bullet: { level: 0 },
            children: [
              new ExternalHyperlink({
                link: file.url,
                children: [new TextRun({ text: name, style: 'Hyperlink', color: '2563EB', underline: {} })],
              }),
            ],
          }));
        } else {
          children.push(new Paragraph({
            bullet: { level: 0 },
            children: [new TextRun({ text: name })],
          }));
        }
      }
    }
  }

  if (!isLast) {
    children.push(new Paragraph({ children: [new PageBreak()] }));
  }

  return children;
}

export function buildSubmissionSection({ submission, form, selectedOptions, resolvers, isLast }) {
  const prepared = resolveSubmissionToPrepared({ submission, form, selectedOptions, resolvers });
  return renderPreparedSection(prepared, isLast);
}


export function fitTenantLogo(width, height) {
  if (!(Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0)) {
    throw new Error('Workspace logo dimensions are unavailable');
  }
  const scale = Math.min(160 / width, 60 / height);
  return { width: width * scale, height: height * scale };
}

export function buildTitleBlock({ tenantName, tenantLogo, documentTitle }) {
  const blocks = [];
  if (tenantLogo) {
    blocks.push(new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [new ImageRun({
        data: tenantLogo.data,
        transformation: fitTenantLogo(tenantLogo.width, tenantLogo.height),
        type: tenantLogo.type,
      })],
    }));
  }
  if (tenantName) {
    blocks.push(new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ text: cleanMojibake(tenantName), bold: true, size: 28 })],
      spacing: { after: 120 },
    }));
  }
  blocks.push(new Paragraph({
    alignment: AlignmentType.CENTER,
    heading: HeadingLevel.TITLE,
    children: [new TextRun({ text: cleanMojibake(documentTitle), bold: true })],
    spacing: { after: 80 },
  }));
  blocks.push(new Paragraph({
    alignment: AlignmentType.CENTER,
    children: [new TextRun({ text: `Exported ${moment().format('D MMMM YYYY')}`, color: '64748B', italics: true })],
    spacing: { after: 400 },
  }));
  return blocks;
}

export function buildFooter() {
  return new Footer({
    children: [
      new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [new TextRun({
          text: `Generated from iConnect on ${moment().format('D MMMM YYYY')}.`,
          size: 16,
          color: '64748B',
          italics: true,
        })],
      }),
    ],
  });
}

export function buildSubmissionsDocument({
  submissions,
  formsById,
  selectedOptions,
  resolvers,
  tenantName,
  tenantLogo,
  documentTitle,
}) {
  const body = [];
  body.push(...buildTitleBlock({ tenantName, tenantLogo, documentTitle }));

  if (submissions.length === 0) {
    body.push(new Paragraph({
      children: [new TextRun({ text: 'No submissions to export.', italics: true })],
    }));
  } else {
    submissions.forEach((submission, idx) => {
      const form = formsById?.[submission.form_id] || null;
      body.push(...buildSubmissionSection({
        submission,
        form,
        selectedOptions,
        resolvers,
        isLast: idx === submissions.length - 1,
      }));
    });
  }

  return new Document({
    creator: 'iConnect',
    title: documentTitle,
    styles: {
      default: {
        document: {
          run: { font: 'Calibri', size: 22 },
        },
      },
    },
    sections: [{
      properties: {},
      footers: { default: buildFooter() },
      children: body,
    }],
  });
}

export async function loadTenantLogo(tenantLogoUrl) {
  if (!tenantLogoUrl) return null;
  const data = await fetchImageBuffer(tenantLogoUrl);
  if (!data) return null;
  try {
    const { imageSize } = await import('image-size');
    const { width, height, type } = imageSize(data);
    fitTenantLogo(width, height);
    return { data, type: type === 'jpeg' ? 'jpg' : (type || detectImageType(tenantLogoUrl)), width, height };
  } catch (error) {
    console.warn('Unable to read tenant logo dimensions; omitting logo from Word export:', error.message);
    return null;
  }
}

export async function renderSubmissionsDocx({
  submissions,
  formsById,
  selectedOptions,
  resolvers,
  tenantName,
  tenantLogoUrl,
  documentTitle,
}) {
  const tenantLogo = await loadTenantLogo(tenantLogoUrl);
  const doc = buildSubmissionsDocument({
    submissions,
    formsById,
    selectedOptions,
    resolvers,
    tenantName,
    tenantLogo,
    documentTitle,
  });
  return Packer.toBlob(doc);
}

export async function downloadSubmissionsDocx(args) {
  const blob = await renderSubmissionsDocx(args);
  const { saveAs } = await import('file-saver');
  saveAs(blob, args.fileName);
  return blob;
}
