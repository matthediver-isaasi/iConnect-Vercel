import { supabase } from '../_lib/database.js';
import { createEventMessagingHandler } from '../_lib/eventMessagingApi.js';

export default createEventMessagingHandler({ db: supabase });
