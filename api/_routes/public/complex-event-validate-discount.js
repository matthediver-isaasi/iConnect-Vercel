import { resolveTenantFromRequest } from '../../_lib/tenantResolver.js';
import { resolveTicketPrice, validateDiscountCode, computeDiscountedPrice } from '../../_lib/complexEventPricing.js';
import { createClient } from '../../_lib/supabaseClient.js';
import { getSessionMember } from '../../_lib/session.js';
import { assertPrivateTicketsAccessible } from '../../_lib/privateTicketAccess.js';

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_KEY;

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const tenant = await resolveTenantFromRequest(req);
    if (!tenant) return res.status(400).json({ error: 'Workspace not found' });

    const { event_id, ticket_class_id, discount_code } = req.body;
    if (!event_id || !ticket_class_id || !discount_code) {
      return res.status(400).json({ valid: false, reason: 'Missing required fields' });
    }

    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    const { data: ticketClassRows, error: ticketError } = await supabase
      .from('complex_event_ticket_class')
      .select('*')
      .eq('complex_event_id', event_id)
      .eq('tenant_id', tenant.id);
    if (ticketError) return res.status(503).json({ valid: false, reason: 'Unable to load ticket class' });

    const allTicketClasses = ticketClassRows || [];
    await assertPrivateTicketsAccessible({
      req, db: supabase, event: { id: event_id, tenant_id: tenant.id },
      tickets: allTicketClasses, ticketIds: [ticket_class_id], eventKind: 'complex',
    });

    const ticket = resolveTicketPrice(allTicketClasses, ticket_class_id);
    if (!ticket.found || ticket.price <= 0) {
      return res.status(400).json({ valid: false, reason: 'Invalid or free ticket class' });
    }

    let memberId = null, memberRoleId = null, orgId = null;
    try {
      const member = await getSessionMember(req);
      if (member) {
        const { data: memberData } = await supabase
          .from('member')
          .select('id, role_id, organization_id, tenant_id')
          .eq('id', member.id)
          .single();
        if (memberData && memberData.tenant_id === tenant.id) {
          memberId = memberData.id;
          memberRoleId = memberData.role_id;
          orgId = memberData.organization_id;
        }
      }
    } catch (e) {}

    const result = await validateDiscountCode({
      code: discount_code.trim().toUpperCase(),
      tenantId: tenant.id,
      eventId: event_id,
      memberId,
      memberRoleId,
      orgId,
      ticketClassId: ticket_class_id
    });

    if (!result.valid) {
      return res.status(200).json({ valid: false, reason: result.reason });
    }

    const discountedPrice = computeDiscountedPrice(ticket.price, result.discountCode);

    return res.status(200).json({
      valid: true,
      original_price: ticket.price,
      discounted_price: discountedPrice,
      discount_type: result.discountCode.type,
      discount_value: result.discountCode.value,
      discount_code_id: result.discountCode.id
    });
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ valid: false, reason: error.message });
    console.error('[Complex Event Validate Discount] Error:', error);
    return res.status(500).json({ valid: false, reason: 'Failed to validate discount code' });
  }
}
