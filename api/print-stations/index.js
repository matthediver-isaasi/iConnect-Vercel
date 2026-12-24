import { packageGated } from '../_lib/packageGate.js';
import { createPrintStationsAdminHandler } from '../_lib/printStationsAdminApi.js';

// Print Stations admin API (events.print-stations).
const packageHandler = createPrintStationsAdminHandler();

export default packageGated(packageHandler);
