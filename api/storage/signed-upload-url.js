/**
 * Tenant-Scoped Signed Upload URL API
 * 
 * This endpoint generates pre-signed upload URLs for large file uploads
 * directly to Supabase Storage. It enforces tenant isolation by prefixing
 * all storage paths with the tenant ID.
 * 
 * For authenticated users: tenant is determined from session
 * For public form submissions: tenant is looked up from the form record
 * 
 * This is the secure replacement for /api/integrations/signed-upload-url
 */

import { supabase } from '../_lib/database.js';
import { getTenantContext } from '../_lib/tenantContext.js';
import { checkStorageQuota } from '../_lib/planQuota.js';
import { addTenantStorageBytes } from '../_lib/tenantStorageUsage.js';
import { loadOpportunityAccess } from '../_lib/opportunityService.js';

/**
 * Look up tenant from form record for public form submissions
 */
async function getTenantFromForm(formId) {
  if (!formId) return null;
  
  try {
    const { data: form, error } = await supabase
      .from('form')
      .select('tenant_id')
      .eq('id', formId)
      .single();
    
    if (error || !form) {
      console.log('[SignedUpload] Form lookup failed:', error?.message || 'Form not found');
      return null;
    }
    
    return form.tenant_id;
  } catch (err) {
    console.error('[SignedUpload] Error looking up form tenant:', err);
    return null;
  }
}

const BUCKETS = {
  PUBLIC: 'public-assets',
  PRIVATE: 'private-uploads'
};

const MAX_FILE_SIZE = {
  [BUCKETS.PUBLIC]: 10 * 1024 * 1024, // 10MB for public assets
  [BUCKETS.PRIVATE]: 25 * 1024 * 1024 // 25MB for private uploads
};

function sanitizeFileName(name) {
  return name
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_')
    .substring(0, 200);
}

/**
 * Determine which bucket to use based on upload type
 */
function getBucketForType(uploadType) {
  const privateTypes = ['form-submission', 'attachment', 'document', 'opportunity-document', 'awards-certificate-template', 'lms-submission', 'private'];
  if (privateTypes.includes(uploadType)) {
    return BUCKETS.PRIVATE;
  }
  return BUCKETS.PUBLIC;
}

/**
 * Opportunity documents and LMS learner submissions can contain sensitive
 * material. Unlike other upload types, callers must never be able to opt these
 * into a public bucket with `isPrivate: false`.
 */
export function shouldUsePrivateUpload(uploadType, isPrivate) {
  if (['opportunity-document', 'awards-certificate-template', 'lms-submission'].includes(uploadType)) return true;
  return isPrivate === false ? false : (isPrivate || getBucketForType(uploadType || 'upload') === BUCKETS.PRIVATE);
}

/**
 * Look up the tenant's configured photo gallery max upload size (MB).
 * Defaults to 5MB when unset or invalid.
 */
async function getGalleryMaxUploadBytes(tenantId) {
  const DEFAULT_MB = 5;
  try {
    const { data } = await supabase
      .from('system_settings')
      .select('setting_value')
      .eq('tenant_id', tenantId)
      .eq('setting_key', 'photo_gallery_max_upload_mb')
      .maybeSingle();
    const num = data ? Number(data.setting_value) : NaN;
    const mb = Number.isFinite(num) && num > 0 ? num : DEFAULT_MB;
    return mb * 1024 * 1024;
  } catch {
    return DEFAULT_MB * 1024 * 1024;
  }
}

/**
 * Look up the tenant's configured resource max upload size (MB).
 * Resource uploads flow through `type: 'upload'` from FileManagement.
 * Defaults to 25MB when unset or invalid (matches the legacy bucket cap).
 */
async function getResourceMaxUploadBytes(tenantId) {
  const DEFAULT_MB = 25;
  try {
    const { data } = await supabase
      .from('system_settings')
      .select('setting_value')
      .eq('tenant_id', tenantId)
      .eq('setting_key', 'resource_max_upload_mb')
      .maybeSingle();
    const num = data ? Number(data.setting_value) : NaN;
    const mb = Number.isFinite(num) && num > 0 ? num : DEFAULT_MB;
    return mb * 1024 * 1024;
  } catch {
    return DEFAULT_MB * 1024 * 1024;
  }
}

/**
 * Build the storage path with tenant scoping
 */
function buildStoragePath(tenantId, uploadType, entityId, fileName) {
  const sanitizedName = sanitizeFileName(fileName);
  const uniqueId = `${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
  
  switch (uploadType) {
    case 'branding':
      return `${tenantId}/branding/${uniqueId}-${sanitizedName}`;
    case 'awards-certificate-template':
      return `${tenantId}/awards-certificate-template/${uniqueId}-${sanitizedName}`;
    case 'page':
      return `${tenantId}/pages/${entityId || 'general'}/${uniqueId}-${sanitizedName}`;
    case 'form-submission':
      return `${tenantId}/form-submissions/${entityId || 'general'}/${uniqueId}-${sanitizedName}`;
    case 'attachment':
      return `${tenantId}/attachments/${entityId || 'general'}/${uniqueId}-${sanitizedName}`;
    case 'document':
      return `${tenantId}/documents/${entityId || 'general'}/${uniqueId}-${sanitizedName}`;
    case 'opportunity-document':
      if (!entityId) throw new Error('entityId is required for opportunity documents');
      return `${tenantId}/opportunities/${entityId}/${uniqueId}-${sanitizedName}`;
    case 'forum':
      return `${tenantId}/forum/${entityId || 'general'}/${uniqueId}-${sanitizedName}`;
    case 'gallery-photo':
      return `${tenantId}/galleries/${entityId || 'general'}/${uniqueId}-${sanitizedName}`;
    case 'lms-submission':
      return `${tenantId}/lms-submissions/${entityId || 'general'}/${uniqueId}-${sanitizedName}`;
    default:
      return `${tenantId}/uploads/${uniqueId}-${sanitizedName}`;
  }
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (!supabase) {
    return res.status(503).json({ error: 'Storage service not configured' });
  }

  try {
    // Get request body first to check upload type
    const { fileName, fileSize, mimeType, type: uploadType, entityId, isPrivate, formId } = req.body;

    // Get tenant context
    const tenantContext = await getTenantContext(req);
    
    let tenantId = tenantContext.tenantId;
    
    // For public form submissions, allow unauthenticated uploads
    // but still require a valid form to determine tenant
    if (!tenantContext.isAuthenticated || !tenantId) {
      if (uploadType === 'form-submission' && formId) {
        // Look up tenant from the form record
        tenantId = await getTenantFromForm(formId);
        
        if (!tenantId) {
          return res.status(400).json({ 
            error: 'Invalid form',
            message: 'Could not determine workspace for this form submission'
          });
        }
        
        console.log('[SignedUpload] Public form submission - tenant from form:', tenantId);
      } else {
        // Non-form uploads require authentication
        return res.status(401).json({ 
          error: 'Authentication required',
          message: 'You must be logged in to upload files'
        });
      }
    }

    if (!fileName) {
      return res.status(400).json({ error: 'fileName is required' });
    }

    if (uploadType === 'opportunity-document') {
      if (!entityId) return res.status(400).json({ error: 'entityId is required' });
      try {
        const access = await loadOpportunityAccess(supabase, tenantContext, entityId);
        if (!access.permissions.canEdit) {
          return res.status(403).json({ error: 'Opportunity edit access required' });
        }
      } catch {
        return res.status(404).json({ error: 'Opportunity not found' });
      }
    }

    const IMAGE_ONLY_TYPES = ['forum'];
    if (IMAGE_ONLY_TYPES.includes(uploadType)) {
      const ALLOWED_IMAGE_MIMES = ['image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp', 'image/svg+xml'];
      if (!mimeType || !ALLOWED_IMAGE_MIMES.includes(mimeType.toLowerCase())) {
        return res.status(400).json({ error: 'Only image files (JPEG, PNG, GIF, WebP, SVG) are allowed for this upload type' });
      }
    }

    // Style-reference screenshots (AI generation) are fed to a vision LLM —
    // raster images only, no SVG (scriptable).
    if (uploadType === 'style-reference') {
      const ALLOWED_SCREENSHOT_MIMES = ['image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp'];
      if (!mimeType || !ALLOWED_SCREENSHOT_MIMES.includes(mimeType.toLowerCase())) {
        return res.status(400).json({ error: 'Only JPEG, PNG, GIF or WebP screenshots are allowed for style references' });
      }
    }

    if (!fileSize || typeof fileSize !== 'number') {
      return res.status(400).json({ error: 'fileSize is required and must be a number' });
    }

    // Determine bucket based on upload type. Opportunity documents are always
    // private, regardless of a caller-supplied isPrivate value.
    const usePrivate = shouldUsePrivateUpload(uploadType, isPrivate);
    const bucket = usePrivate ? BUCKETS.PRIVATE : BUCKETS.PUBLIC;

    // Check file size — gallery and resource uploads use tenant-configurable caps
    let maxSize;
    if (uploadType === 'gallery-photo') {
      maxSize = await getGalleryMaxUploadBytes(tenantId);
    } else if (uploadType === 'upload') {
      maxSize = await getResourceMaxUploadBytes(tenantId);
    } else {
      maxSize = MAX_FILE_SIZE[bucket];
    }
    if (fileSize > maxSize) {
      return res.status(400).json({ 
        error: `File size exceeds maximum allowed size of ${maxSize / (1024 * 1024)}MB`,
        maxSize,
        providedSize: fileSize
      });
    }

    // Plan quota: cumulative tenant storage cap (plan.quotas.storage_mb).
    const storageCheck = await checkStorageQuota(tenantId, { fileSizeBytes: fileSize });
    if (!storageCheck.ok) {
      return res.status(storageCheck.status).json(storageCheck.body);
    }

    // Build tenant-scoped storage path
    const storagePath = buildStoragePath(tenantId, uploadType || 'upload', entityId, fileName);

    console.log('[SignedUpload] Generating signed upload URL:', {
      tenantId,
      bucket,
      path: storagePath,
      type: uploadType,
      size: fileSize
    });

    // Create signed upload URL
    const { data, error } = await supabase.storage
      .from(bucket)
      .createSignedUploadUrl(storagePath);

    if (error) {
      console.error('[SignedUpload] Supabase signed URL error:', error);
      return res.status(500).json({ error: 'Failed to generate upload URL: ' + error.message });
    }

    // Optimistically attribute the claimed fileSize to the tenant's cumulative
    // usage. The client may abort the actual PUT, in which case the counter
    // drifts upward — re-baselined by scripts/recompute-tenant-storage.mjs.
    addTenantStorageBytes(tenantId, fileSize).catch(() => {});

    // Determine the final URL format
    let finalUrl;
    if (bucket === BUCKETS.PUBLIC) {
      const { data: publicUrlData } = supabase.storage
        .from(bucket)
        .getPublicUrl(storagePath);
      finalUrl = publicUrlData.publicUrl;
    } else {
      // Private files use secure URL endpoint with redirect for iframe embedding
      finalUrl = `/api/storage/secure-url?bucket=${bucket}&path=${encodeURIComponent(storagePath)}&redirect=true`;
    }

    return res.json({
      success: true,
      signedUrl: data.signedUrl,
      token: data.token,
      path: storagePath,
      bucket: bucket,
      fileUrl: finalUrl,
      isPrivate: usePrivate,
      tenantId: tenantId,
      expiresIn: 3600 // 1 hour
    });

  } catch (error) {
    console.error('[SignedUpload] Error generating signed upload URL:', error);
    return res.status(500).json({ error: 'Failed to generate upload URL: ' + (error.message || 'Unknown error') });
  }
}
