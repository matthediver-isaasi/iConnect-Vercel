/**
 * The provider calls used by library generation: the same OpenAI credentials and
 * image model as the AI Design Studio. Returns null when AI is not configured.
 */
import OpenAI from 'openai';
import { ASPECT_SIZES } from './aiCompositionImages.js';

export const TEXT_MODEL = 'gpt-6.1-sol';
export const IMAGE_MODEL = 'gpt-image-2.6-flare';

export function createIndustryAi() {
  const apiKey = process.env.AI_INTEGRATIONS_OPENAI_API_KEY || process.env.OPENAI_API_KEY;
  if (!apiKey) return null;
  const baseURL = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
  // Two attempts at most must fit inside the platform router's time limit.
  const client = new OpenAI({ apiKey, timeout: 130000, maxRetries: 1, ...(baseURL && { baseURL }) });
  return {
    async json({ system, user }) {
      const completion = await client.chat.completions.create({
        model: TEXT_MODEL,
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        response_format: { type: 'json_object' },
        max_completion_tokens: 24000,
      });
      return completion.choices?.[0]?.message?.content || '';
    },
    async image({ prompt, aspectRatio }) {
      const result = await client.images.generate({
        model: IMAGE_MODEL, prompt, n: 1, size: ASPECT_SIZES[aspectRatio], quality: 'medium', output_format: 'webp',
      });
      const b64 = result?.data?.[0]?.b64_json;
      if (!b64) throw new Error('The image service returned no image.');
      return { buffer: Buffer.from(b64, 'base64'), contentType: 'image/webp', extension: 'webp' };
    },
  };
}
