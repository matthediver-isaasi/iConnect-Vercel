import { createBadgeTemplatesHandler } from '../_lib/badgeTemplatesApi.js';

// Image uploads are base64 JSON (2 MB decoded); the handler reads the body itself.
export const config = { api: { bodyParser: false } };

export default createBadgeTemplatesHandler('collection');
