import { supabase } from '../../_lib/database.js';
import { getTenantContext } from '../../_lib/tenantContext.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const tenantContext = await getTenantContext(req);
    if (!tenantContext || !tenantContext.isAuthenticated) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const tenantId = tenantContext.tenantId;
    if (!tenantId) {
      return res.status(400).json({ error: 'Workspace context required' });
    }

    const { formId } = req.query;
    if (!formId) {
      return res.status(400).json({ error: 'formId is required' });
    }

    console.log('[DD Configured Meetings] Query params:', { formId, tenantId });

    const { data: ddConfig, error: configError } = await supabase
      .from('form_due_diligence_config')
      .select('workflow_stages')
      .eq('form_id', formId)
      .eq('tenant_id', tenantId)
      .single();

    console.log('[DD Configured Meetings] DD config result:', { 
      hasConfig: !!ddConfig, 
      error: configError,
      workflowStagesCount: ddConfig?.workflow_stages?.length || 0
    });

    if (configError || !ddConfig) {
      console.log('[DD Configured Meetings] No DD config found for form:', formId);
      return res.status(200).json({ configured_meetings: [], _debug: { reason: 'no_dd_config', formId, tenantId, error: configError } });
    }

    const workflowStages = ddConfig.workflow_stages || [];
    if (workflowStages.length === 0) {
      return res.status(200).json({ configured_meetings: [], _debug: { reason: 'no_workflow_stages' } });
    }

    const stageKeys = workflowStages.map(s => s.id);
    console.log('[DD Configured Meetings] Stage keys from workflow:', stageKeys);

    const { data: meetingConfigs, error: configsError } = await supabase
      .from('stage_meeting_request')
      .select(`
        id,
        due_diligence_stage_id,
        is_active,
        recipient_email_field,
        first_name_field,
        meeting_template:meeting_template_id (
          id, name, slug, duration_minutes, meeting_type
        )
      `)
      .eq('tenant_id', tenantId)
      .in('due_diligence_stage_id', stageKeys)
      .eq('is_active', true);

    console.log('[DD Configured Meetings] Meeting configs result:', {
      error: configsError,
      count: meetingConfigs?.length || 0,
      data: meetingConfigs
    });

    if (configsError) {
      console.error('[DD Configured Meetings] Error fetching meeting configs:', configsError);
      return res.status(500).json({ error: 'Failed to fetch meeting configurations' });
    }

    if (!meetingConfigs || meetingConfigs.length === 0) {
      return res.status(200).json({ configured_meetings: [], _debug: { reason: 'no_meeting_configs', stageKeys, tenantId } });
    }

    const templateIds = [...new Set(meetingConfigs.map(c => c.meeting_template?.id).filter(Boolean))];
    
    let agentAssignments = [];
    if (templateIds.length > 0) {
      const { data: assignments, error: assignError } = await supabase
        .from('agent_meeting_template')
        .select(`
          meeting_template_id,
          identity:identity_id (
            id, first_name, last_name, email, booking_slug, is_booking_agent
          )
        `)
        .in('meeting_template_id', templateIds)
        .eq('is_active', true);

      if (!assignError) {
        agentAssignments = (assignments || []).filter(a => a.identity?.is_booking_agent === true);
      }
    }

    const result = meetingConfigs.map(config => {
      const stageKey = config.due_diligence_stage_id;
      const stage = workflowStages.find(s => s.id === stageKey);
      const agents = agentAssignments
        .filter(a => a.meeting_template_id === config.meeting_template?.id)
        .map(a => a.identity)
        .filter(Boolean);

      return {
        config_id: config.id,
        stage_id: stageKey,
        stage_name: stage?.label || stageKey || 'Unknown Stage',
        stage_key: stageKey,
        stage_color: stage?.color || null,
        meeting_template: config.meeting_template,
        agents: agents,
        recipient_email_field: config.recipient_email_field,
        first_name_field: config.first_name_field
      };
    });

    return res.status(200).json({ configured_meetings: result });
  } catch (error) {
    console.error('[DD Configured Meetings] Error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
