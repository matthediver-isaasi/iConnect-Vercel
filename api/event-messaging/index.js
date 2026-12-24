import { packageGated } from '../_lib/packageGate.js';
import { supabase } from '../_lib/database.js';
import { createEventMessagingHandler } from '../_lib/eventMessagingApi.js';

const packageHandler = createEventMessagingHandler({ db: supabase });

export default packageGated(packageHandler);
