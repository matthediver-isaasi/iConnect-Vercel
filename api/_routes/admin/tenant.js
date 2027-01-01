import { getSessionTenantUser } from '../../_lib/session.js';
import { renameOwnOrganisation } from '../../_lib/workspaceRename.js';
import { supabase } from '../../_lib/database.js';
import { clearTenantCache } from '../../_lib/tenantResolver.js';
import { clearTenantEmailCache } from '../../_lib/emailService.js';
import { validateMemberAiAssistant } from '../../_lib/tenantAiAssistant.js';
import { validateMemberCpdPresentation } from '../../../shared/memberCpdPresentation.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, PATCH, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (!supabase) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  const tenantUser = await getSessionTenantUser(req);
  
  if (!tenantUser) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const tenantId = tenantUser.tenant_id;
  if (req.headers['x-tenant-id'] && req.headers['x-tenant-id'] !== tenantId) {
    return res.status(409).json({ code: 'TENANT_CONTEXT_CHANGED' });
  }

  if (req.method === 'GET') {
    try {
      const { data: tenant, error } = await supabase
        .from('tenant')
        .select('*')
        .eq('id', tenantId)
        .single();

      if (error || !tenant) {
        return res.status(404).json({ error: 'Workspace not found' });
      }

      res.json({ success: true, tenant });
    } catch (error) {
      console.error('[Admin] Get tenant error:', error);
      res.status(500).json({ error: 'Failed to get workspace' });
    }
  } else if (req.method === 'PATCH') {
    try {
      if (Object.prototype.hasOwnProperty.call(
        req.body?.settings || {},
        'redirect_unknown_pages_to_homepage'
      )) {
        return res.status(400).json({
          error: 'Use the redirect settings endpoint to change the unknown-page fallback'
        });
      }

      const allowedFields = [
        'name', 
        'logo_url', 
        'favicon_url', 
        'primary_color',
        'billing_email',
        'settings'
      ];
      
      const updates = {};
      for (const field of allowedFields) {
        if (req.body[field] !== undefined) {
          updates[field] = req.body[field];
        }
      }

      if (Object.keys(updates).length === 0) {
        return res.status(400).json({ error: 'No valid fields to update' });
      }

      if (updates.settings !== undefined) {
        if (!updates.settings || typeof updates.settings !== 'object' || Array.isArray(updates.settings)) {
          return res.status(400).json({ error: 'settings must be an object' });
        }
        let assistantUpdates;
        if (['show_member_cpd_points', 'member_cpd_tab_label'].some(key => Object.hasOwn(updates.settings, key))) {
          if (!['owner', 'admin', 'super_admin'].includes(tenantUser.role)) {
            return res.status(403).json({ error: 'Workspace administrator access required' });
          }
          try {
            Object.assign(updates.settings, validateMemberCpdPresentation(updates.settings));
          } catch (error) {
            return res.status(400).json({ error: error.message });
          }
        }
        if (Object.prototype.hasOwnProperty.call(updates.settings, 'show_member_balances_tab')) {
          if (!['owner', 'admin', 'super_admin'].includes(tenantUser.role)) {
            return res.status(403).json({ error: 'Workspace administrator access required' });
          }
          if (typeof updates.settings.show_member_balances_tab !== 'boolean') {
            return res.status(400).json({ error: 'show_member_balances_tab must be a boolean' });
          }
        }
        if (Object.prototype.hasOwnProperty.call(updates.settings, 'member_ai_assistant')) {
          try {
            assistantUpdates = validateMemberAiAssistant(updates.settings.member_ai_assistant);
          } catch (error) {
            return res.status(400).json({ error: error.message });
          }
        }
        if (updates.settings.ga4_measurement_id !== undefined && updates.settings.ga4_measurement_id !== null) {
          const ga4Id = String(updates.settings.ga4_measurement_id).trim();
          if (ga4Id && !/^G-[A-Z0-9]{4,20}$/.test(ga4Id)) {
            return res.status(400).json({ error: 'Invalid GA4 Measurement ID format. Expected G-XXXXXXXXXX.' });
          }
        }

        const { data: currentTenant, error: readError } = await supabase
          .from('tenant')
          .select('settings')
          .eq('id', tenantId)
          .single();
        if (readError || !currentTenant || !currentTenant.settings ||
            typeof currentTenant.settings !== 'object' || Array.isArray(currentTenant.settings)) {
          return res.status(503).json({ error: 'Workspace settings are unavailable' });
        }
        
        const currentSettings = currentTenant.settings;
        const incomingSettings = updates.settings;
        const currentAssistant = currentSettings.member_ai_assistant;
        const previousAssistant = currentAssistant && typeof currentAssistant === 'object' && !Array.isArray(currentAssistant)
          ? currentAssistant : {};
        const previousPolicy = previousAssistant.responsePolicy && typeof previousAssistant.responsePolicy === 'object' &&
          !Array.isArray(previousAssistant.responsePolicy) ? previousAssistant.responsePolicy : {};
        const mergedAssistant = assistantUpdates === undefined
          ? currentAssistant
          : {
              ...previousAssistant,
              ...assistantUpdates,
              ...(assistantUpdates.responsePolicy !== undefined && {
                responsePolicy: { ...previousPolicy, ...assistantUpdates.responsePolicy },
              }),
            };
        
        if (incomingSettings.email_from_name || incomingSettings.email_from_address) {
          const currentEmailDomain = currentSettings.email_domain || {};
          updates.settings = {
              ...currentSettings,
            ...incomingSettings,
              ...(assistantUpdates !== undefined && { member_ai_assistant: mergedAssistant }),
            email_domain: {
              ...currentEmailDomain,
              from_name: incomingSettings.email_from_name || currentEmailDomain.from_name,
              from_email: incomingSettings.email_from_address || currentEmailDomain.from_email
            }
          };
        } else {
          updates.settings = {
            ...currentSettings,
            ...incomingSettings,
            ...(assistantUpdates !== undefined && { member_ai_assistant: mergedAssistant }),
            email_domain: currentSettings.email_domain
          };
        }
      }

      updates.updated_at = new Date().toISOString();

      let previous = null;
      if (typeof updates.name === 'string') {
        ({ data: previous } = await supabase.from('tenant')
          .select('name, onboarding_data').eq('id', tenantId).single());
      }

      const { data: tenant, error } = await supabase
        .from('tenant')
        .update(updates)
        .eq('id', tenantId)
        .select()
        .single();

      if (error) {
        console.error('[Admin] Update tenant error:', error);
        return res.status(500).json({ error: 'Failed to update workspace' });
      }

      await renameOwnOrganisation(supabase, tenantId, previous, updates.name);

      // Clear tenant cache so updated settings take effect immediately
      if (tenant.slug) {
        clearTenantCache(tenant.slug);
      }
      if (tenant.domain) {
        clearTenantCache(tenant.domain);
      }
      
      // Clear email config cache if email settings were updated
      clearTenantEmailCache(tenantId);

      console.log('[Admin] Tenant updated:', tenantId);
      res.json({ success: true, tenant });
    } catch (error) {
      console.error('[Admin] Update tenant error:', error);
      res.status(500).json({ error: 'Failed to update workspace' });
    }
  } else {
    res.status(405).json({ error: 'Method not allowed' });
  }
}
