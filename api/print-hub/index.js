import { packageGated } from '../_lib/packageGate.js';
import { createPrintHubHandler } from '../_lib/printHubApi.js';

// Print Hub machine API. Authenticated only by the hub's machine credential.
const packageHandler = createPrintHubHandler();

export default packageGated(packageHandler);
