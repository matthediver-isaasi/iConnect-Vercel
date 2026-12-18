import { getSessionMember } from './_lib/session.js';
import { supabase } from './_lib/database.js';
import { INVOICING_ADDRESS_KEYS, redactInvoicingAddress } from '../shared/invoicingAddress.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
  res.setHeader('Access-Control-Allow-Methods', 'PATCH, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'PATCH') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (!supabase) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  const sessionMember = await getSessionMember(req);
  
  if (!sessionMember) {
    return res.status(401).json({ error: 'Not authenticated' });
  }

  try {
    // Get the member's organization_id and role_id
    const { data: member, error: memberError } = await supabase
      .from('member')
      .select('organization_id, role_id')
      .eq('id', sessionMember.id)
      .single();

    if (memberError || !member?.organization_id) {
      console.error('[Update My Org] Member lookup error:', memberError);
      return res.status(404).json({ error: 'Member or organization not found' });
    }

    const orgId = member.organization_id;
    const rawUpdates = req.body;
    if (INVOICING_ADDRESS_KEYS.some(key => Object.prototype.hasOwnProperty.call(rawUpdates || {}, key))) {
      return res.status(403).json({ error: 'Organization invoicing address changes require administrator access' });
    }

    // Fields that members can update on their own organization (name excluded).
    // directory_name is gated on the role having read_write access to the core `name` field.
    const allowedFields = [
      'description', 'website_url', 'logo_url',
      'phone', 'invoicing_email', 'invoicing_address'
    ];

    const updates = {};
    for (const field of allowedFields) {
      if (rawUpdates[field] !== undefined) {
        updates[field] = rawUpdates[field];
      }
    }

    if (rawUpdates?.directory_name !== undefined) {
      const roleId = member.role_id || sessionMember.role_id || null;
      let namePermission = 'read_write';
      if (roleId) {
        const { data: permRow, error: permError } = await supabase
          .from('role_organization_field_permission')
          .select('permission')
          .eq('role_id', roleId)
          .eq('field_key', 'name')
          .maybeSingle();
        if (permError) {
          console.error('[Update My Org] Permission lookup error:', permError);
          return res.status(503).json({ error: 'Could not verify organisation field permissions' });
        }
        if (permRow?.permission) {
          namePermission = permRow.permission;
        }
      }
      if (namePermission !== 'read_write') {
        return res.status(403).json({ error: 'You do not have permission to change the organisation directory name' });
      }
      const trimmed = typeof rawUpdates.directory_name === 'string' ? rawUpdates.directory_name.trim() : '';
      updates.directory_name = trimmed || null;
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: 'No valid fields to update' });
    }

    const { data: updatedOrg, error: updateError } = await supabase
      .from('organization')
      .update(updates)
      .eq('id', orgId)
      .select()
      .single();

    if (updateError) {
      console.error('[Update My Org] Error:', updateError);
      return res.status(500).json({ error: updateError.message });
    }

    return res.json(redactInvoicingAddress(updatedOrg));
  } catch (error) {
    console.error('[Update My Org] Error:', error);
    return res.status(500).json({ error: 'Failed to update organization' });
  }
}
