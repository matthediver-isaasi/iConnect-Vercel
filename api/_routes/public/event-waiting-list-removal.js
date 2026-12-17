import { supabase } from '../../_lib/database.js';
import { resolveTenantFromRequest } from '../../_lib/tenantResolver.js';
import { createGuestWaitingRemovalHandler } from '../../_lib/guestEventWaitingList.js';

// Token-based view/withdraw for guest waiting-list entries. The token is sent
// in the body so it does not appear in request logs.
export default createGuestWaitingRemovalHandler({ db: supabase, resolveTenant: resolveTenantFromRequest });
