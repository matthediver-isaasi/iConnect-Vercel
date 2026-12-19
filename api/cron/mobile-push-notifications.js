import { supabase } from '../_lib/database.js';
import { createMobilePushCronHandler } from '../_lib/mobilePushWorker.js';
export default createMobilePushCronHandler({ db: supabase });
