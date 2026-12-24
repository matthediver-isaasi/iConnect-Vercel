import { packageGated } from '../_lib/packageGate.js';
import { createBadgeTemplatesHandler } from '../_lib/badgeTemplatesApi.js';

export const config = { api: { bodyParser: false } };

const packageHandler = createBadgeTemplatesHandler('item');

export default packageGated(packageHandler);
