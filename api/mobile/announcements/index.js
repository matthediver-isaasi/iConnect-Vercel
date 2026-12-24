import { packageGated } from '../../_lib/packageGate.js';
import { createAnnouncementsHandler } from '../../_lib/eventAnnouncementsApi.js';
const packageHandler = createAnnouncementsHandler({ mobile: true });

export default packageGated(packageHandler);
