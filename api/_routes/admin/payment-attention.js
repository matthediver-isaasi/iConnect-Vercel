import { supabase } from '../../_lib/database.js';
import { getSessionTenantUser } from '../../_lib/session.js';
import { loadPaymentAttention } from '../../_lib/paymentAttention.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  const tenantUser = await getSessionTenantUser(req);
  if (!tenantUser?.tenant_id) return res.status(401).json({ error: 'Unauthorized' });
  if (!supabase) return res.status(503).json({ error: 'Database not configured' });
  try {
    const items = await loadPaymentAttention(supabase, { tenantId: tenantUser.tenant_id });
    return res.status(200).json({ items: items.map(({ tenantId, ...item }) => item) });
  } catch (error) {
    console.error('[admin/payment-attention]', error.message);
    return res.status(500).json({ error: 'Could not load the payments list' });
  }
}
