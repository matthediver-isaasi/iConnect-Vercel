/**
 * Secure URL API - Generate signed URLs for private file access
 * 
 * This endpoint validates that the requesting user belongs to the same tenant
 * as the file owner before generating a signed URL for download.
 * 
 * Files are stored with tenant-prefixed paths: {tenant_id}/...
 * This allows us to verify access by checking if the requesting user's
 * tenant matches the tenant in the file path.
 */

import { supabase } from '../_lib/database.js';
import { getTenantContext, hasAdminAccess, hasFeatureAccess } from '../_lib/tenantContext.js';
import { loadOpportunityAccess } from '../_lib/opportunityService.js';
import { evaluateGalleryAccessPolicy } from '../_lib/galleryAccessPolicy.js';

const BUCKETS = {
  PUBLIC: 'public-assets',
  PRIVATE: 'private-uploads'
};

// Signed URL validity duration (in seconds)
const SIGNED_URL_EXPIRY = 3600; // 1 hour

/**
 * Extract tenant ID from storage path
 * Path format: {tenant_uuid}/...
 */
function extractTenantFromPath(storagePath) {
  if (!storagePath) return null;
  
  const parts = storagePath.split('/');
  if (parts.length < 1) return null;
  
  const potentialUuid = parts[0];
  
  // Validate UUID format
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (uuidRegex.test(potentialUuid)) {
    return potentialUuid;
  }
  
  return null;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (!supabase) {
    return res.status(503).json({ error: 'Storage service not configured' });
  }

  try {
    // Get tenant context - REQUIRED for private file access
    const tenantContext = await getTenantContext(req);

    if (!tenantContext.isAuthenticated || !tenantContext.tenantId) {
      // If this request is being followed in a browser tab (redirect=true,
      // e.g. a clickable link from an exported CSV), bounce the user to the
      // login page with a return-to back at this same URL so they can sign
      // in and then receive the file. For programmatic API callers (no
      // redirect flag), keep the existing JSON 401 behaviour.
      if (req.query.redirect === 'true') {
        const originalUrl = req.originalUrl || req.url || '/';
        const loginUrl = `/login?returnTo=${encodeURIComponent(originalUrl)}`;
        return res.redirect(302, loginUrl);
      }
      return res.status(401).json({
        error: 'Authentication required',
        message: 'You must be logged in to access private files'
      });
    }

    const userTenantId = tenantContext.tenantId;

    // Get request parameters
    const { bucket, path: storagePath, download } = req.query;

    if (!storagePath) {
      return res.status(400).json({ error: 'Storage path is required' });
    }

    // Default to private bucket if not specified
    const targetBucket = bucket || BUCKETS.PRIVATE;

    // Validate bucket name
    if (!Object.values(BUCKETS).includes(targetBucket)) {
      return res.status(400).json({ error: 'Invalid bucket specified' });
    }

    // Extract tenant from file path
    const fileTenantId = extractTenantFromPath(storagePath);

    if (!fileTenantId) {
      console.error('[SecureUrl] Invalid storage path format:', storagePath);
      return res.status(400).json({ 
        error: 'Invalid file path',
        message: 'File path does not include valid workspace identifier'
      });
    }

    // CRITICAL: Verify user belongs to the same tenant as the file
    if (fileTenantId.toLowerCase() !== userTenantId.toLowerCase()) {
      console.warn('[SecureUrl] Tenant mismatch - access denied:', {
        userTenant: userTenantId,
        fileTenant: fileTenantId,
        path: storagePath
      });
      return res.status(403).json({ 
        error: 'Access denied',
        message: 'You do not have permission to access this file'
      });
    }

    // Gallery media has a second authorization boundary: merely belonging to
    // the tenant does not grant access to a private gallery's audience.
    if (targetBucket === BUCKETS.PRIVATE) {
      try {
        const { data: photo, error: photoError } = await supabase.from('gallery_photo')
          .select('gallery_id, gallery!inner(id, tenant_id, is_public, access_policy)')
          .eq('tenant_id', userTenantId).eq('bucket', targetBucket).eq('storage_path', storagePath).maybeSingle();
        if (photoError) return res.status(404).json({ error: 'File not found' });
        if (!photo && storagePath.split('/')[1] === 'galleries') {
          return res.status(404).json({ error: 'File not found' });
        }
        if (photo) {
          const gallery = photo.gallery;
          const isManager = !!tenantContext.tenantUserId
            || (tenantContext.roleId && await hasFeatureAccess(tenantContext.roleId, 'content.gallery.manage'));
          const access = await evaluateGalleryAccessPolicy({
            supabase, tenantId: userTenantId, memberId: tenantContext.memberId,
            roleId: tenantContext.roleId, policy: gallery.access_policy, isManager,
          });
          if (!access.allowed) return res.status(404).json({ error: 'File not found' });
        }
      } catch {
        // Only fail closed when this is a gallery path. Other established
        // private storage paths retain their own endpoint-specific policies.
        if (storagePath.split('/')[1] === 'galleries') return res.status(404).json({ error: 'File not found' });
      }
    }

    // Opportunity files are more restrictive than ordinary tenant files:
    // tenant membership alone is insufficient; the requester must be the
    // owner, a collaborator, or an administrator for that opportunity.
    const pathParts = storagePath.split('/');
    if (targetBucket === BUCKETS.PRIVATE && pathParts[1] === 'opportunities') {
      const opportunityId = pathParts[2];
      if (!opportunityId) {
        return res.status(400).json({ error: 'Invalid opportunity document path' });
      }
      try {
        const access = await loadOpportunityAccess(supabase, tenantContext, opportunityId);
        const { data: document } = await supabase.from('opportunity_document').select('id')
          .eq('tenant_id', userTenantId).eq('opportunity_id', opportunityId)
          .eq('bucket', targetBucket).eq('storage_path', storagePath).maybeSingle();
        if (!access.permissions.canView || !document) {
          return res.status(404).json({ error: 'File not found' });
        }
      } catch {
        return res.status(404).json({ error: 'File not found' });
      }
    }

    // LMS assessment/assignment submissions are restricted to admins,
    // staff with `learning.assessments.mark`, or the learner who submitted the file.
    if (targetBucket === BUCKETS.PRIVATE && pathParts[1] === 'lms-submissions') {
      try {
        let canAccess = await hasAdminAccess(tenantContext);
        if (!canAccess && tenantContext.roleId) {
          canAccess = await hasFeatureAccess(
            tenantContext.roleId,
            'learning.assessments.mark',
            tenantContext.memberExcludedFeatures || []
          );
        }
        if (!canAccess && tenantContext.memberId) {
          const { data: ownSubs } = await supabase
            .from('lms_assignment_submission')
            .select('attachments')
            .eq('tenant_id', userTenantId)
            .eq('member_id', tenantContext.memberId);
          for (const sub of ownSubs || []) {
            const list = Array.isArray(sub.attachments) ? sub.attachments : [];
            if (list.some((att) => att?.storage_path === storagePath)) {
              canAccess = true;
              break;
            }
          }
          if (!canAccess) {
            const { data: ownAttempts } = await supabase
              .from('lms_assessment_attempt')
              .select('answers')
              .eq('tenant_id', userTenantId)
              .eq('member_id', tenantContext.memberId);
            for (const att of ownAttempts || []) {
              const vals = att.answers && typeof att.answers === 'object' ? Object.values(att.answers) : [];
              for (const val of vals) {
                const files = Array.isArray(val) ? val : (val && typeof val === 'object' && Array.isArray(val.files) ? val.files : [val]);
                if (files.some((f) => f?.storage_path === storagePath)) {
                  canAccess = true;
                  break;
                }
              }
              if (canAccess) break;
            }
          }
        }
        if (!canAccess) {
          return res.status(404).json({ error: 'File not found' });
        }
      } catch {
        return res.status(404).json({ error: 'File not found' });
      }
    }

    // LMS private lesson files (pdfs, resources, audio) require admin/course-manager
    // access OR an active non-expired enrolment in the course that owns the file.
    if (
      targetBucket === BUCKETS.PRIVATE &&
      pathParts[1] === 'lms' &&
      ['pdfs', 'resources', 'audio'].includes(pathParts[2])
    ) {
      try {
        let canAccess = await hasAdminAccess(tenantContext);
        if (!canAccess && tenantContext.roleId) {
          const excluded = tenantContext.memberExcludedFeatures || [];
          canAccess =
            (await hasFeatureAccess(tenantContext.roleId, 'learning.courses', excluded)) ||
            (await hasFeatureAccess(tenantContext.roleId, 'learning.courses.manage', excluded));
        }
        if (!canAccess && tenantContext.memberId) {
          const courseIdFromPath = pathParts[3];
          const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
          if (courseIdFromPath && uuidRegex.test(courseIdFromPath)) {
            const { data: enrolment } = await supabase
              .from('lms_enrolment')
              .select('id, status, expires_at')
              .eq('tenant_id', userTenantId)
              .eq('course_id', courseIdFromPath)
              .eq('member_id', tenantContext.memberId)
              .in('status', ['active', 'completed'])
              .maybeSingle();
            if (
              enrolment &&
              (!enrolment.expires_at || new Date(enrolment.expires_at).getTime() > Date.now())
            ) {
              canAccess = true;
            }
          }
        }
        if (!canAccess) {
          return res.status(404).json({ error: 'File not found' });
        }
      } catch {
        return res.status(404).json({ error: 'File not found' });
      }
    }

    console.log('[SecureUrl] Generating signed URL:', {
      tenantId: userTenantId,
      bucket: targetBucket,
      path: storagePath.substring(0, 50) + '...'
    });

    // Get request parameters
    const { redirect } = req.query;

    // Generate signed URL
    const options = {
      download: download === 'true' ? true : undefined
    };

    const { data, error } = await supabase.storage
      .from(targetBucket)
      .createSignedUrl(storagePath, SIGNED_URL_EXPIRY, options);

    if (error) {
      console.error('[SecureUrl] Failed to generate signed URL:', error);
      
      // Check if file doesn't exist
      if (error.message?.includes('not found') || error.message?.includes('does not exist')) {
        return res.status(404).json({ 
          error: 'File not found',
          message: 'The requested file does not exist'
        });
      }
      
      return res.status(500).json({ error: 'Failed to generate access URL: ' + error.message });
    }

    // If redirect=true, redirect to the signed URL (useful for iframe embedding)
    if (redirect === 'true') {
      return res.redirect(302, data.signedUrl);
    }

    return res.json({
      success: true,
      signedUrl: data.signedUrl,
      expiresIn: SIGNED_URL_EXPIRY,
      bucket: targetBucket,
      path: storagePath
    });

  } catch (error) {
    console.error('[SecureUrl] Error generating signed URL:', error);
    return res.status(500).json({ error: 'Failed to generate access URL: ' + (error.message || 'Unknown error') });
  }
}
