// Help Centre search chunks. Section access uses the same rules as the page
// (shared/helpContent.js), so search can never return a section the reader
// would not see.
import { SCREENSHOT_RE, headingAnchor, uniqueAnchor } from '../../shared/helpContent.js';

const FEATURE_OPEN_RE = /^\{\{\s*feature\s*:\s*([^}]*)\}\}$/i;
const FEATURE_CLOSE_RE = /^\{\{\s*\/\s*feature\s*\}\}$/i;
const MAX_CHUNK_CHARS = 1500;
const TRANSCRIPT_CHUNK_CHARS = 900;

function splitLargeChunk(content) {
  if (content.length <= MAX_CHUNK_CHARS) return [content];
  const paragraphs = content.split(/\n\s*\n/);
  const out = [];
  let current = '';
  for (const para of paragraphs) {
    const candidate = current ? `${current}\n\n${para}` : para;
    if (candidate.length > MAX_CHUNK_CHARS && current) {
      out.push(current.trim());
      current = para;
    } else {
      current = candidate;
    }
  }
  if (current.trim()) out.push(current.trim());
  return out.length ? out : [content];
}

export function chunkArticleBody(body, { requiredFeature } = {}) {
  const lines = (typeof body === 'string' ? body : '').replace(/\r\n/g, '\n').split('\n');
  const baseGate = requiredFeature && String(requiredFeature).trim() ? [String(requiredFeature).trim()] : [];
  const gateStack = [];
  const sections = [];
  const anchors = new Map();
  let buffer = [];
  let anchor = null;

  const flush = () => {
    const text = buffer.join('\n').trim();
    if (text) sections.push({ content: text, featureGates: Array.from(new Set([...baseGate, ...gateStack.filter(Boolean)])), anchor });
    buffer = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    const open = line.match(FEATURE_OPEN_RE);
    if (open) { flush(); gateStack.push(open[1].trim()); continue; }
    if (FEATURE_CLOSE_RE.test(line)) { flush(); if (gateStack.length) gateStack.pop(); continue; }

    const shot = line.match(SCREENSHOT_RE);
    if (shot) {
      // Screenshots without an image are not shown, so they are not searchable.
      const [label, url] = shot[1].split('|');
      if (url?.trim() && label?.trim()) buffer.push(label.trim());
      continue;
    }
    const heading = line.match(/^(#{1,3})\s+(.*)$/);
    if (heading) {
      flush();
      const text = heading[2].trim();
      if (heading[1].length < 3) anchor = uniqueAnchor(headingAnchor(text), anchors);
      buffer.push(text);
      continue;
    }
    buffer.push(line);
  }
  flush();

  const chunks = [];
  for (const section of sections) {
    for (const piece of splitLargeChunk(section.content)) {
      const content = piece.trim();
      if (content) chunks.push({ chunkIndex: chunks.length, content, featureGates: section.featureGates, anchor: section.anchor, startSeconds: null });
    }
  }
  return chunks;
}

/**
 * Every searchable chunk of a guide: details, written sections, chapters with a
 * verified time, and the transcript. Times come only from what was entered.
 */
export function chunkGuide(guide) {
  const gates = guide.required_feature?.trim() ? [guide.required_feature.trim()] : [];
  const chunks = [];
  const add = (content, extra = {}) => chunks.push({ chunkIndex: chunks.length, featureGates: gates, anchor: null, startSeconds: null, content, ...extra });

  const details = [guide.summary, (guide.tags || []).join(', '), guide.example_question].filter(Boolean).join('\n');
  if (details) add(details);
  for (const c of chunkArticleBody(guide.body, { requiredFeature: guide.required_feature })) {
    add(c.content, { featureGates: c.featureGates, anchor: c.anchor });
  }
  if (guide.video_id) {
    for (const ch of guide.chapters || []) {
      if (Number.isFinite(ch.start_seconds)) add(`Video chapter: ${ch.title}`, { startSeconds: Math.floor(ch.start_seconds) });
    }
    let text = '';
    let start = null;
    const flush = () => {
      if (text) add(`Video transcript: ${text}`, { startSeconds: start });
      text = ''; start = null;
    };
    for (const cue of guide.transcript || []) {
      if (!text && Number.isFinite(cue.start)) start = Math.floor(cue.start);
      text = text ? `${text} ${cue.text}` : cue.text;
      if (text.length >= TRANSCRIPT_CHUNK_CHARS) flush();
    }
    flush();
  }
  return chunks;
}
