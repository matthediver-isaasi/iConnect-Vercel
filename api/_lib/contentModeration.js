/**
 * Automatic check of member-written text and images before it is saved. Done on
 * the server so the mobile app cannot skip it.
 *
 * Violence and self-harm discussion are deliberately allowed: professional and
 * clinical communities talk about both. Threats fall under harassment.
 * If the service cannot be reached the content is allowed and the failure is
 * logged, so an outage never stops people talking; Report still applies.
 */
const BLOCKED = [
  'harassment', 'harassment/threatening', 'hate', 'hate/threatening',
  'sexual', 'sexual/minors', 'self-harm/instructions', 'violence/graphic',
];

export const CONTENT_BLOCKED_MESSAGE = 'This can’t be sent because it appears to contain offensive content. Please reword it and try again.';

async function openaiModeration(input) {
  const apiKey = process.env.AI_INTEGRATIONS_OPENAI_API_KEY || process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error('no OpenAI key');
  const { default: OpenAI } = await import('openai');
  const baseURL = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
  const client = new OpenAI({ apiKey, timeout: 4000, maxRetries: 0, ...(baseURL && { baseURL }) });
  return client.moderations.create({ model: 'omni-moderation-latest', input });
}

/** True when the content must be refused. */
export async function isOffensive({ text = '', imageUrls = [] }, check = openaiModeration) {
  // The service takes one image at a time.
  const inputs = [
    ...(text.trim() ? [[{ type: 'text', text }]] : []),
    ...imageUrls.map((url) => [{ type: 'image_url', image_url: { url } }]),
  ];
  const verdicts = await Promise.all(inputs.map(async (input) => {
    try {
      const { results } = await check(input);
      return results.some((result) => BLOCKED.some((name) => result.categories?.[name]));
    } catch (error) {
      console.error('[content-moderation] not checked:', error.message);
      return false;
    }
  }));
  return verdicts.includes(true);
}
