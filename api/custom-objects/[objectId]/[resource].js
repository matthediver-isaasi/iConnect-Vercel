import { packageGated } from '../../_lib/packageGate.js';
import { createCustomObjectRouteHandler } from '../../_lib/customObjectRoute.js';

const packageHandler = createCustomObjectRouteHandler('resource');

export default packageGated(packageHandler);
