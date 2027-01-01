// Help guide text format, shared by the page renderer, server-side access
// filtering and the search index so all three agree on what a section is.
//
//   # / ## / ###            headings
//   - item   /   1. item    lists
//   > tip                   callout
//   [label](/help/slug) or [label](https://…)
//   **bold**
//   {{screenshot: Alt text | https://image}}   omitted until an image exists
//   {{feature: key}} … {{/feature}}            only for readers with that access

const OPEN_RE = /^\{\{\s*feature\s*:\s*([^}]*)\}\}$/i;
const CLOSE_RE = /^\{\{\s*\/\s*feature\s*\}\}$/i;
export const SCREENSHOT_RE = /^\{\{\s*screenshot\s*:\s*([^}]*)\}\}$/i;
export const AUDIENCES = [
  { key: 'members', label: 'Members' },
  { key: 'organisation_contacts', label: 'Organisation contacts' },
  { key: 'administrators', label: 'Administrators' },
];

export function headingAnchor(text) {
  return String(text || '').toLowerCase().replace(/\*\*/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
}

/** The body with every section the reader may not see removed, markers included. */
export function visibleBody(body, canAccess = () => true) {
  const out = [];
  let depth = 0;
  let skipFrom = 0;
  for (const raw of String(body || '').replace(/\r\n/g, '\n').split('\n')) {
    const line = raw.trim();
    const open = line.match(OPEN_RE);
    if (open) {
      depth += 1;
      const key = open[1].trim();
      if (!skipFrom && key && !canAccess(key)) skipFrom = depth;
      continue;
    }
    if (CLOSE_RE.test(line)) {
      if (skipFrom === depth) skipFrom = 0;
      if (depth > 0) depth -= 1;
      continue;
    }
    if (!skipFrom) out.push(raw);
  }
  return out.join('\n');
}

/** Level 1-2 headings, for "On this page". Pass an already filtered body. */
export function bodyHeadings(body) {
  const seen = new Map();
  return String(body || '').split('\n').map((l) => l.trim().match(/^#{1,2}\s+(.*)$/)).filter(Boolean).map((m) => {
    const title = m[1].replace(/\*\*/g, '').trim();
    return { title, anchor: uniqueAnchor(headingAnchor(title), seen) };
  });
}

export function uniqueAnchor(anchor, seen) {
  const n = (seen.get(anchor) || 0) + 1;
  seen.set(anchor, n);
  return n === 1 ? anchor : `${anchor}-${n}`;
}

export function plainText(body) {
  return visibleBody(body)
    .split('\n')
    .map((l) => l.trim())
    .map((l) => {
      const shot = l.match(SCREENSHOT_RE);
      if (shot) { const [label, url] = shot[1].split('|'); return url?.trim() ? label.trim() : ''; }
      return l.replace(/^(#{1,3}|-|>|\d+\.)\s+/, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\*\*/g, '');
    })
    .filter(Boolean)
    .join('\n');
}

export function formatDuration(seconds) {
  const total = Math.round(Number(seconds));
  if (!Number.isFinite(total) || total <= 0) return null;
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

const TIME_RE = /(?:(\d+):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?/;
export function parseTime(value) {
  const m = String(value || '').trim().match(new RegExp(`^${TIME_RE.source}$`));
  if (!m) return /^\d+(\.\d+)?$/.test(String(value).trim()) ? Number(value) : null;
  return Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(`0.${m[4] || 0}`);
}

/** VTT or SRT captions to cues. Plain text becomes untimed paragraphs; no time is ever invented. */
export function parseTranscript(text) {
  const source = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  if (!source) return [];
  const blocks = source.split(/\n\s*\n/);
  const arrow = new RegExp(`(${TIME_RE.source})\\s*-->\\s*(${TIME_RE.source})`);
  if (!arrow.test(source)) {
    return blocks.map((b) => ({ start: null, end: null, text: b.replace(/\s+/g, ' ').trim() })).filter((c) => c.text);
  }
  const cues = [];
  for (const block of blocks) {
    const lines = block.split('\n');
    const at = lines.findIndex((l) => l.includes('-->'));
    if (at < 0) continue;
    const [from, to] = lines[at].split('-->').map((p) => parseTime(p.trim().split(/\s+/)[0]));
    const cue = lines.slice(at + 1).join(' ').replace(/<[^>]+>/g, '').trim();
    if (cue && from !== null) cues.push({ start: from, end: to, text: cue });
  }
  return cues;
}

const clock = (s) => {
  const ms = Math.round(s * 1000);
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)}.${pad(ms % 1000, 3)}`;
};
export function toVtt(cues) {
  const timed = (cues || []).filter((c) => c.start !== null && c.end !== null && c.end > c.start);
  return timed.length ? `WEBVTT\n\n${timed.map((c) => `${clock(c.start)} --> ${clock(c.end)}\n${c.text}`).join('\n\n')}\n` : null;
}

/** Why these chapter or cue times cannot be published, or null. */
export function timingProblem(chapters, transcript, duration) {
  const check = (items, field, what) => {
    let last = -1;
    for (const item of items || []) {
      const t = item[field];
      if (t === null || t === undefined) continue;
      if (!Number.isFinite(t) || t < 0) return `A ${what} time is not valid.`;
      if (t < last) return `${what[0].toUpperCase()}${what.slice(1)} times must be in order.`;
      if (duration && t > duration) return `A ${what} time is after the end of the video.`;
      last = t;
    }
    return null;
  };
  return check(chapters, 'start_seconds', 'chapter') || check(transcript, 'start', 'transcript');
}
