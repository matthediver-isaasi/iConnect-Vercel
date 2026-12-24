import { packageGated } from '../_lib/packageGate.js';
import { handleCpdTemplates } from '../_lib/cpdCertificateTemplatesApi.js';

export const config = { api: { bodyParser: false } };

function handler(req, res) {
  return handleCpdTemplates(req, res, 'collection');
}

export default packageGated(handler);
