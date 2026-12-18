import OpenAI from 'openai';
import { RESERVED_MEMBER_SLUGS } from '../../shared/memberAliases.js';

export const HANDLE_MIN_LENGTH = 3;
export const HANDLE_MAX_LENGTH = 30;
export const HANDLE_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])$/;

const EXTRA_RESERVED_HANDLES = new Set([
  'admin',
  'administrator',
  'api',
  'author',
  'authors',
  'book',
  'booking',
  'guest',
  'guests',
  'help',
  'me',
  'member',
  'members',
  'mod',
  'moderator',
  'null',
  'official',
  'owner',
  'portal',
  'profile',
  'root',
  'settings',
  'staff',
  'support',
  'sysadmin',
  'system',
  'team',
  'undefined',
  'user',
  'users',
  'www',
]);

// Unambiguous profane / offensive roots blocked anywhere inside a collapsed
// alphanumeric handle (even without hyphen boundaries or with leetspeak).
const SUBSTRING_PROFANITY_ROOTS = [
  'fuck',
  'fuk',
  'fck',
  'shit',
  'cunt',
  'bitch',
  'btch',
  'nigger',
  'nigga',
  'faggot',
  'fagot',
  'retard',
  'whore',
  'wanker',
  'twat',
  'bollocks',
  'bastard',
  'bullshit',
  'dickhead',
  'arsehole',
  'asshole',
  'ashole',
  'motherfuck',
  'porn',
  'blowjob',
  'handjob',
  'dildo',
  'jizz',
  'kike',
  'spic',
  'chink',
  'paki',
  'wetback',
  'tranny',
  'nazi',
  'hitler',
  'pedophile',
  'paedophile',
  'rapist',
  'bellend',
  'tosser',
  'slut',
  'skank',
];

// Shorter or ambiguous words blocked when they appear as a whole hyphenated
// segment (or standalone handle), avoiding false positives on legitimate names
// like hancock, cockburn, dickens, scunthorpe, essex, sussex, classic, cummings.
const SEGMENT_PROFANITY_WORDS = new Set([
  'anal',
  'anus',
  'arse',
  'ass',
  'boob',
  'boobs',
  'clit',
  'cock',
  'cocks',
  'crap',
  'cum',
  'cums',
  'damn',
  'dick',
  'dicks',
  'fag',
  'fags',
  'hell',
  'hoe',
  'hoes',
  'knob',
  'milf',
  'minger',
  'penis',
  'piss',
  'prick',
  'pussy',
  'rape',
  'sex',
  'sexy',
  'shag',
  'slag',
  'tit',
  'tits',
  'vagina',
]);

// Known benign words/surnames/place names that contain a substring root.
const ALLOWLIST_PATTERNS = [
  /scunthorpe/g,
  /mishit/g,
  /shiitake/g,
  /cocktail/g,
  /hancock/g,
  /cockburn/g,
  /peacock/g,
  /woodcock/g,
  /hitchcock/g,
  /dickens/g,
  /dickinson/g,
  /cummings/g,
  /penistone/g,
  /sussex/g,
  /essex/g,
  /middlesex/g,
  /wessex/g,
  /classic/g,
  /assistant/g,
  /analytics/g,
];

const LEET_MAP = {
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '8': 'b',
  '@': 'a',
  '$': 's',
};

function normalizeLeet(input) {
  return String(input || '')
    .toLowerCase()
    .replace(/[0134578@$]/g, (ch) => LEET_MAP[ch] || ch);
}

function collapseRepeats(input) {
  return input.replace(/(.)\1{2,}/g, '$1$1');
}

export function normalizeMemberHandleInput(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/^@+/, '').toLowerCase();
}

export function checkHandleProfanityRegex(handle) {
  const normalized = normalizeMemberHandleInput(handle);
  if (!normalized) return { safe: true };

  // Check hyphen-delimited segments (both raw and leetspeak-normalized)
  const rawSegments = normalized.split('-').filter(Boolean);
  for (const seg of rawSegments) {
    const leetSeg = normalizeLeet(seg);
    const collapsedSeg = collapseRepeats(leetSeg);
    if (
      SEGMENT_PROFANITY_WORDS.has(seg) ||
      SEGMENT_PROFANITY_WORDS.has(leetSeg) ||
      SEGMENT_PROFANITY_WORDS.has(collapsedSeg)
    ) {
      return {
        safe: false,
        reason: 'This handle contains inappropriate language. Please choose another.',
      };
    }
  }

  // Strip benign allowlisted terms before substring root matching
  let scrubbed = normalized.replace(/-/g, '');
  for (const pattern of ALLOWLIST_PATTERNS) {
    scrubbed = scrubbed.replace(pattern, '');
  }
  const leetCollapsed = collapseRepeats(normalizeLeet(scrubbed));
  const rawCollapsed = collapseRepeats(scrubbed);

  for (const root of SUBSTRING_PROFANITY_ROOTS) {
    if (rawCollapsed.includes(root) || leetCollapsed.includes(root)) {
      return {
        safe: false,
        reason: 'This handle contains inappropriate language. Please choose another.',
      };
    }
  }

  return { safe: true };
}

export function validateMemberHandleFormat(raw) {
  const handle = normalizeMemberHandleInput(raw);

  if (!handle) {
    return { ok: false, handle, error: 'Handle is required.' };
  }
  if (handle.length < HANDLE_MIN_LENGTH || handle.length > HANDLE_MAX_LENGTH) {
    return {
      ok: false,
      handle,
      error: `Handle must be between ${HANDLE_MIN_LENGTH} and ${HANDLE_MAX_LENGTH} characters.`,
    };
  }
  if (handle.includes('--')) {
    return {
      ok: false,
      handle,
      error: 'Handle cannot contain consecutive hyphens.',
    };
  }
  if (!HANDLE_PATTERN.test(handle)) {
    return {
      ok: false,
      handle,
      error: 'Use lowercase letters, numbers, and hyphens only, starting and ending with a letter or number.',
    };
  }
  if (EXTRA_RESERVED_HANDLES.has(handle) || RESERVED_MEMBER_SLUGS.has(handle)) {
    return {
      ok: false,
      handle,
      error: 'This handle is reserved. Please choose another.',
    };
  }

  const profanity = checkHandleProfanityRegex(handle);
  if (!profanity.safe) {
    return { ok: false, handle, error: profanity.reason };
  }

  return { ok: true, handle };
}

let cachedOpenAIClient = null;
function getOpenAIClient() {
  if (cachedOpenAIClient) return cachedOpenAIClient;
  const apiKey = process.env.AI_INTEGRATIONS_OPENAI_API_KEY || process.env.OPENAI_API_KEY;
  if (!apiKey) return null;
  const baseURL = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
  cachedOpenAIClient = new OpenAI({ apiKey, ...(baseURL ? { baseURL } : {}) });
  return cachedOpenAIClient;
}

export async function checkHandleProfanityAI(handle, deps = {}) {
  const client = deps.openaiClient !== undefined ? deps.openaiClient : getOpenAIClient();
  if (!client) {
    return { safe: true, checkedByAI: false };
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? 4000);
    try {
      const completion = await client.chat.completions.create(
        {
          model: deps.model || 'gpt-6-luna',
          messages: [
            {
              role: 'system',
              content:
                'You are a strict username/handle content moderator for a professional membership portal. ' +
                'Determine whether the proposed member handle is appropriate. Reject handles containing profanity, slurs, hate speech, sexual content, disguised/obfuscated swear words, or harassment. ' +
                'Allow normal personal names (including surnames like Hancock, Dickens, Cockburn, Cummings, Scunthorpe), initials, and ordinary professional handles. ' +
                'Respond with valid JSON only: {"is_safe": true/false, "reason": "short user-facing explanation if unsafe"}',
            },
            { role: 'user', content: `Proposed handle: "@${handle}"` },
          ],
          response_format: { type: 'json_object' },
          max_completion_tokens: 120,
        },
        { signal: controller.signal }
      );
      const parsed = JSON.parse(completion.choices?.[0]?.message?.content || '{}');
      if (parsed.is_safe === false) {
        return {
          safe: false,
          checkedByAI: true,
          reason: 'This handle is not permitted. Please choose an appropriate handle.',
        };
      }
      return { safe: true, checkedByAI: true };
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    console.warn('[memberHandle] AI moderation unavailable, falling back to regex check:', err?.message || err);
    return { safe: true, checkedByAI: false };
  }
}

export async function isMemberHandleAvailable(db, tenantId, handle, excludeMemberId = null) {
  let query = db
    .from('member')
    .select('id')
    .eq('tenant_id', tenantId)
    .eq('handle', handle)
    .limit(1);
  if (excludeMemberId) {
    query = query.neq('id', excludeMemberId);
  }
  const { data, error } = await query;
  if (error) throw error;
  return !data || data.length === 0;
}

export function isMissingActivityTableError(error) {
  const code = error?.code || '';
  const msg = String(error?.message || '');
  return code === '42P01' || code === 'PGRST205' || msg.includes('member_profile_activity');
}
