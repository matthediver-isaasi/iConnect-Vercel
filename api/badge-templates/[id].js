import { createBadgeTemplatesHandler } from '../_lib/badgeTemplatesApi.js';

export const config = { api: { bodyParser: false } };

export default createBadgeTemplatesHandler('item');
