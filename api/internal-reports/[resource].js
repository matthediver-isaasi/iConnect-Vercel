import { packageGated } from '../_lib/packageGate.js';
import { createInternalReportHandler } from '../_lib/internalCustomObjectReports.js';
const packageHandler = createInternalReportHandler();

export default packageGated(packageHandler);
