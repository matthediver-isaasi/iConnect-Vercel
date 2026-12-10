/**
 * POST /api/videos/upload-url
 *
 * Creates a direct resumable Mux upload URL for a tenant administrator.
 * Video bytes upload directly from the browser to Mux — never through Vercel or Supabase.
 * Supports creating a new video_asset record or retrying an existing failed upload.
 */

import { supabase } from '../_lib/database.js';
import { getTenantContext, hasAdminAccess } from '../_lib/tenantContext.js';
import { getMuxConfig } from '../_lib/muxConfig.js';
import { createDirectUpload } from '../_lib/muxService.js';
import { getTenantVideoSettings } from '../_lib/videoUsage.js';
import { serializeVideoAsset } from '../_lib/videoAssetService.js';

function resolveCorsOrigin(req) {
  const origin = req.headers?.origin;
  if (typeof origin === 'string' && /^https?:\/\/[^/\s]+$/i.test(origin.trim())) {
    return origin.trim();
  }
  return '*';
}

export async function handleCreateVideoUploadUrl(req, res, dependencies = {}) {
  const db = dependencies.db ?? supabase;
  const resolveContext = dependencies.getTenantContext ?? getTenantContext;
  const checkAdmin = dependencies.hasAdminAccess ?? hasAdminAccess;
  const createUpload = dependencies.createDirectUpload ?? createDirectUpload;
  const env = dependencies.env ?? process.env;

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!db) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  const context = await resolveContext(req);
  if (!context?.isAuthenticated || !context?.tenantId) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  const isAdmin = await checkAdmin(context);
  if (!isAdmin) {
    return res.status(403).json({ error: 'Administrator access required to upload videos' });
  }

  const muxCfg = getMuxConfig(env);
  if (!muxCfg.configured && !dependencies.createDirectUpload) {
    return res.status(503).json({
      error: 'Hosted video uploads are not configured in this environment',
      code: 'VIDEO_SERVICE_NOT_CONFIGURED',
    });
  }

  const tenantId = context.tenantId;
  const settings = await getTenantVideoSettings(db, tenantId);
  if (settings.uploads_restricted) {
    return res.status(403).json({
      error: settings.restriction_reason || 'Video uploads are currently restricted for this organisation',
      code: 'VIDEO_UPLOADS_RESTRICTED',
      reason: settings.restriction_reason || null,
    });
  }

  const body = req.body || {};
  const retryVideoAssetId = typeof body.retryVideoAssetId === 'string' ? body.retryVideoAssetId.trim() : null;
  const originalFilename = typeof body.fileName === 'string' ? body.fileName.trim().slice(0, 300) : null;
  const rawTitle = typeof body.title === 'string' ? body.title.trim().slice(0, 240) : '';
  const title = rawTitle || (originalFilename ? originalFilename.replace(/\.[^.]+$/, '') : 'Untitled video');
  const description = typeof body.description === 'string' ? body.description.trim().slice(0, 2000) : null;
  const mimeType = typeof body.mimeType === 'string' ? body.mimeType.trim().slice(0, 120) : null;
  const fileSizeBytes = Number.isFinite(Number(body.fileSize)) && Number(body.fileSize) >= 0
    ? Math.floor(Number(body.fileSize))
    : null;
  const generateCaptions = body.generateCaptions !== false;
  const captionLanguageCode = typeof body.captionLanguageCode === 'string' && /^[a-z]{2}(-[A-Z]{2})?$/.test(body.captionLanguageCode)
    ? body.captionLanguageCode
    : 'en';

  if (mimeType && !mimeType.toLowerCase().startsWith('video/')) {
    return res.status(400).json({ error: 'Only video files can be uploaded here' });
  }

  try {
    let videoAsset;

    if (retryVideoAssetId) {
      const { data: existing, error: existingErr } = await db
        .from('video_asset')
        .select('*')
        .eq('id', retryVideoAssetId)
        .eq('tenant_id', tenantId)
        .maybeSingle();

      if (existingErr) throw existingErr;
      if (!existing || existing.status === 'deleted') {
        return res.status(404).json({ error: 'Video not found' });
      }
      if (existing.status === 'ready') {
        return res.status(409).json({ error: 'Video is already ready and does not need retry' });
      }
      videoAsset = existing;
    } else {
      const createdByKind = context.tenantUserId ? 'tenant_user' : context.memberId ? 'member' : 'system';
      const createdById = context.tenantUserId || context.memberId || null;

      const { data: created, error: createErr } = await db
        .from('video_asset')
        .insert({
          tenant_id: tenantId,
          title,
          description,
          environment: muxCfg.environment,
          playback_policy: 'signed',
          status: 'uploading',
          original_filename: originalFilename,
          mime_type: mimeType,
          file_size_bytes: fileSizeBytes,
          created_by_kind: createdByKind,
          created_by_id: createdById,
        })
        .select('*')
        .single();

      if (createErr) throw createErr;
      videoAsset = created;
    }

    const upload = await createUpload(
      {
        tenantId,
        videoAssetId: videoAsset.id,
        corsOrigin: resolveCorsOrigin(req),
        maxResolutionTier: '1080p',
        generateCaptions,
        captionLanguageCode,
      },
      { env }
    );

    const { data: updated, error: updateErr } = await db
      .from('video_asset')
      .update({
        mux_upload_id: upload.uploadId,
        status: 'uploading',
        error_message: null,
        original_filename: originalFilename || videoAsset.original_filename,
        mime_type: mimeType || videoAsset.mime_type,
        file_size_bytes: fileSizeBytes ?? videoAsset.file_size_bytes,
        updated_at: new Date().toISOString(),
      })
      .eq('id', videoAsset.id)
      .eq('tenant_id', tenantId)
      .select('*')
      .single();

    if (updateErr) throw updateErr;

    return res.status(201).json({
      videoAsset: serializeVideoAsset(updated, { env }),
      uploadUrl: upload.uploadUrl,
      uploadId: upload.uploadId,
    });
  } catch (err) {
    console.error('[POST /api/videos/upload-url] Error:', err);
    return res.status(500).json({ error: err.message || 'Failed to create video upload URL' });
  }
}

export default async function handler(req, res) {
  return handleCreateVideoUploadUrl(req, res);
}
