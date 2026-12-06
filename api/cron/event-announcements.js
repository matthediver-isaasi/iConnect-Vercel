import { supabase } from '../_lib/database.js';
import { createAnnouncementPushHandler } from '../_lib/eventAnnouncementPush.js';
export default createAnnouncementPushHandler({ db: supabase });
