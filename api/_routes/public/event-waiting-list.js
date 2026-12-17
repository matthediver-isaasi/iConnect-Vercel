import { supabase } from '../../_lib/database.js';
import { resolveTenantFromRequest } from '../../_lib/tenantResolver.js';
import { verifyCaptcha } from '../../_lib/captcha.js';
import { sendEmail } from '../../_lib/emailService.js';
import { getTenantTrustedBaseUrl } from '../../_lib/publicBaseUrl.js';
import { createGuestWaitingJoinHandler } from '../../_lib/guestEventWaitingList.js';

// Public guest waiting-list join. Member joins stay on /api/member/event-waiting-list.
export default createGuestWaitingJoinHandler({
  db: supabase,
  resolveTenant: resolveTenantFromRequest,
  verifyCaptcha,
  sendEmail,
  baseUrl: (req, tenant) => getTenantTrustedBaseUrl(req, tenant),
});
