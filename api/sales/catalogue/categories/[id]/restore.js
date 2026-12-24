import { packageGated } from '../../../../_lib/packageGate.js';
import { createSalesCatalogueHandler } from '../../[...path].js';

const handler = createSalesCatalogueHandler();
const packageHandler = (req, res) => ((req.query = { ...req.query, path: ['categories', req.query.id, 'restore'] }), handler(req, res));

export default packageGated(packageHandler);
