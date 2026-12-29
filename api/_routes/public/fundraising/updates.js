import { createClient } from '../../../_lib/supabaseClient.js';
import { resolveTenantFromRequest } from '../../../_lib/tenantResolver.js';

export default async function handler(req, res) {
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_KEY;

  if (!supabaseUrl || !supabaseServiceKey) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  const supabase = createClient(supabaseUrl, supabaseServiceKey);

  if (req.method === 'GET') {
    try {
      const { token, campaign_id, context } = req.query;

      let targetCampaignId = campaign_id;
      let targetTenantId = null;

      if (token) {
        const { data: member, error: memberError } = await supabase
          .from('fundraising_team_member')
          .select('campaign_id, tenant_id')
          .eq('token', token)
          .eq('is_active', true)
          .single();

        if (memberError || !member) {
          return res.status(404).json({ error: 'Team member not found' });
        }

        targetCampaignId = member.campaign_id;
        targetTenantId = member.tenant_id;
      } else if (campaign_id) {
        const { data: campaign, error: campaignError } = await supabase
          .from('fundraising_campaign')
          .select('id, tenant_id')
          .eq('id', campaign_id)
          .single();

        if (campaignError || !campaign) {
          return res.status(404).json({ error: 'Campaign not found' });
        }

        targetTenantId = campaign.tenant_id;
      }

      if (!targetCampaignId || !targetTenantId) {
        return res.status(400).json({ error: 'token or campaign_id is required' });
      }

      // For dashboard context, require a valid session token to include private updates
      let includePrivate = false;
      if (context === 'dashboard') {
        const sessionToken = req.query.session_token;
        if (sessionToken) {
          const { data: tokenRecord } = await supabase
            .from('fundraising_login_token')
            .select('email, expires_at')
            .eq('token', sessionToken)
            .eq('type', 'session')
            .single();

          if (tokenRecord && new Date(tokenRecord.expires_at) > new Date()) {
            includePrivate = true;
          }
        }
      }

      let query = supabase
        .from('fundraising_update')
        .select(`
          id,
          content,
          image_url,
          image_urls,
          attachment_urls,
          visibility,
          posted_by,
          posted_by_name,
          created_at,
          team_member_id,
          parent_id,
          fundraising_team_member (
            first_name,
            last_name
          )
        `)
        .eq('campaign_id', targetCampaignId)
        .eq('tenant_id', targetTenantId)
        .order('created_at', { ascending: false })
        .limit(200);

      if (!includePrivate) {
        query = query.or('visibility.eq.public,visibility.is.null');
      }

      const { data: updates, error: updatesError } = await query;

      if (updatesError) {
        console.error('[Fundraising Updates] GET error:', updatesError);
        return res.status(500).json({ error: 'Failed to fetch updates' });
      }

      const result = (updates || []).map(u => {
        const images = u.image_urls && u.image_urls.length > 0
          ? u.image_urls
          : (u.image_url ? [u.image_url] : []);
        return {
        id: u.id,
        content: u.content,
        image_url: images[0] || null,
        image_urls: images,
        attachment_urls: u.attachment_urls || [],
        visibility: u.visibility || 'public',
        posted_by: u.posted_by || 'fundraiser',
        posted_by_name: u.posted_by_name,
        team_member_id: u.team_member_id,
        parent_id: u.parent_id || null,
        created_at: u.created_at,
        author_name: u.posted_by === 'tenant'
          ? (u.posted_by_name || 'Campaign Organiser')
          : u.fundraising_team_member
            ? `${u.fundraising_team_member.first_name} ${u.fundraising_team_member.last_name}`
            : 'Unknown',
        author_initials: u.posted_by === 'tenant'
          ? (u.posted_by_name ? u.posted_by_name.split(' ').map(n => n[0]).join('').substring(0, 2) : 'CO')
          : u.fundraising_team_member
            ? `${u.fundraising_team_member.first_name?.[0] || ''}${u.fundraising_team_member.last_name?.[0] || ''}`
            : '?'
      };});

      return res.json(result);
    } catch (err) {
      console.error('[Fundraising Updates] GET error:', err);
      return res.status(500).json({ error: 'Internal server error' });
    }
  }

  if (req.method === 'POST') {
    try {
      const tenant = await resolveTenantFromRequest(req);
      if (!tenant?.id) {
        return res.status(404).json({ error: 'Workspace not found' });
      }

      const sessionToken = req.query.session_token;
      if (!sessionToken) {
        return res.status(400).json({ error: 'Session token is required' });
      }

      const { data: tokenRecord, error: tokenError } = await supabase
        .from('fundraising_login_token')
        .select('*')
        .eq('token', sessionToken)
        .eq('tenant_id', tenant.id)
        .eq('type', 'session')
        .single();

      if (tokenError || !tokenRecord) {
        return res.status(401).json({ error: 'Session expired. Please log in again.' });
      }

      if (new Date(tokenRecord.expires_at) < new Date()) {
        return res.status(401).json({ error: 'Session expired. Please log in again.' });
      }

      const { team_member_id, campaign_id, content, image_url, image_urls } = req.body;

      if (!team_member_id || !campaign_id || !content?.trim()) {
        return res.status(400).json({ error: 'team_member_id, campaign_id, and content are required' });
      }

      const finalImageUrls = image_urls && image_urls.length > 0
        ? image_urls
        : (image_url ? [image_url] : []);

      const { data: member, error: memberError } = await supabase
        .from('fundraising_team_member')
        .select('id, email, campaign_id, tenant_id')
        .eq('id', team_member_id)
        .single();

      if (memberError || !member) {
        return res.status(404).json({ error: 'Team member not found' });
      }

      if (member.email?.toLowerCase() !== tokenRecord.email?.toLowerCase()) {
        return res.status(403).json({ error: 'Not authorized to post updates for this team member' });
      }

      if (member.campaign_id !== campaign_id || member.tenant_id !== tenant.id) {
        return res.status(403).json({ error: 'Team member does not belong to this campaign' });
      }

      const { data: update, error: insertError } = await supabase
        .from('fundraising_update')
        .insert({
          tenant_id: tenant.id,
          campaign_id,
          team_member_id,
          content: content.trim(),
          image_url: finalImageUrls[0] || null,
          image_urls: finalImageUrls.length > 0 ? finalImageUrls : null,
          visibility: 'public',
          posted_by: 'fundraiser'
        })
        .select()
        .single();

      if (insertError) {
        console.error('[Fundraising Updates] Insert error:', insertError);
        return res.status(500).json({ error: 'Failed to create update' });
      }

      return res.status(201).json(update);
    } catch (err) {
      console.error('[Fundraising Updates] POST error:', err);
      return res.status(500).json({ error: 'Internal server error' });
    }
  }

  if (req.method === 'PUT') {
    try {
      const tenant = await resolveTenantFromRequest(req);
      if (!tenant?.id) {
        return res.status(404).json({ error: 'Workspace not found' });
      }

      const sessionToken = req.query.session_token;
      if (!sessionToken) {
        return res.status(400).json({ error: 'Session token is required' });
      }

      const { data: tokenRecord, error: tokenError } = await supabase
        .from('fundraising_login_token')
        .select('*')
        .eq('token', sessionToken)
        .eq('tenant_id', tenant.id)
        .eq('type', 'session')
        .single();

      if (tokenError || !tokenRecord || new Date(tokenRecord.expires_at) < new Date()) {
        return res.status(401).json({ error: 'Session expired. Please log in again.' });
      }

      const { update_id, content, image_url, image_urls } = req.body;

      if (!update_id || !content?.trim()) {
        return res.status(400).json({ error: 'update_id and content are required' });
      }

      const { data: existing, error: fetchError } = await supabase
        .from('fundraising_update')
        .select('id, team_member_id, posted_by, tenant_id')
        .eq('id', update_id)
        .eq('tenant_id', tenant.id)
        .single();

      if (fetchError || !existing) {
        return res.status(404).json({ error: 'Update not found' });
      }

      if (existing.posted_by === 'tenant') {
        return res.status(403).json({ error: 'Cannot edit campaign organiser posts' });
      }

      const { data: member } = await supabase
        .from('fundraising_team_member')
        .select('id, email')
        .eq('id', existing.team_member_id)
        .single();

      if (!member || member.email?.toLowerCase() !== tokenRecord.email?.toLowerCase()) {
        return res.status(403).json({ error: 'Not authorized to edit this update' });
      }

      const updateData = { content: content.trim() };
      if (image_urls !== undefined) {
        updateData.image_urls = image_urls && image_urls.length > 0 ? image_urls : null;
        updateData.image_url = (image_urls && image_urls.length > 0) ? image_urls[0] : null;
      } else if (image_url !== undefined) {
        updateData.image_url = image_url || null;
        updateData.image_urls = image_url ? [image_url] : null;
      }

      const { data: updated, error: updateError } = await supabase
        .from('fundraising_update')
        .update(updateData)
        .eq('id', update_id)
        .select()
        .single();

      if (updateError) {
        console.error('[Fundraising Updates] Update error:', updateError);
        return res.status(500).json({ error: 'Failed to update' });
      }

      return res.json(updated);
    } catch (err) {
      console.error('[Fundraising Updates] PUT error:', err);
      return res.status(500).json({ error: 'Internal server error' });
    }
  }

  if (req.method === 'DELETE') {
    try {
      const tenant = await resolveTenantFromRequest(req);
      if (!tenant?.id) {
        return res.status(404).json({ error: 'Workspace not found' });
      }

      const sessionToken = req.query.session_token;
      if (!sessionToken) {
        return res.status(400).json({ error: 'Session token is required' });
      }

      const { data: tokenRecord, error: tokenError } = await supabase
        .from('fundraising_login_token')
        .select('*')
        .eq('token', sessionToken)
        .eq('tenant_id', tenant.id)
        .eq('type', 'session')
        .single();

      if (tokenError || !tokenRecord || new Date(tokenRecord.expires_at) < new Date()) {
        return res.status(401).json({ error: 'Session expired. Please log in again.' });
      }

      const updateId = req.query.update_id;
      if (!updateId) {
        return res.status(400).json({ error: 'update_id is required' });
      }

      const { data: existing, error: fetchError } = await supabase
        .from('fundraising_update')
        .select('id, team_member_id, posted_by, tenant_id')
        .eq('id', updateId)
        .eq('tenant_id', tenant.id)
        .single();

      if (fetchError || !existing) {
        return res.status(404).json({ error: 'Update not found' });
      }

      if (existing.posted_by === 'tenant') {
        return res.status(403).json({ error: 'Cannot delete campaign organiser posts' });
      }

      const { data: member } = await supabase
        .from('fundraising_team_member')
        .select('id, email')
        .eq('id', existing.team_member_id)
        .single();

      if (!member || member.email?.toLowerCase() !== tokenRecord.email?.toLowerCase()) {
        return res.status(403).json({ error: 'Not authorized to delete this update' });
      }

      const { error: deleteError } = await supabase
        .from('fundraising_update')
        .delete()
        .eq('id', updateId);

      if (deleteError) {
        console.error('[Fundraising Updates] Delete error:', deleteError);
        return res.status(500).json({ error: 'Failed to delete update' });
      }

      return res.json({ success: true });
    } catch (err) {
      console.error('[Fundraising Updates] DELETE error:', err);
      return res.status(500).json({ error: 'Internal server error' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
