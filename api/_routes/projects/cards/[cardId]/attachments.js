import { supabase } from '../../../../_lib/database.js';
import { getSession } from '../../../../_lib/session.js';
import { checkStorageQuota } from '../../../../_lib/planQuota.js';
import { addTenantStorageBytes } from '../../../../_lib/tenantStorageUsage.js';
import crypto from 'crypto';
import { guardSalesLinkedProject } from '../../../../_lib/salesLinkedProjectGuard.js';

const STORAGE_BUCKET = 'file-repository';
const TOKEN_SECRET = process.env.SESSION_SECRET || 'fallback-secret-for-dev-only';
const MAX_FILE_SIZE = 100 * 1024 * 1024; // 100MB
const ALLOWED_TYPES = [
  'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/svg+xml',
  'application/pdf',
  'video/mp4', 'video/webm', 'video/quicktime',
  'audio/mpeg', 'audio/wav', 'audio/ogg',
  'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/plain', 'text/csv', 'application/json', 'application/zip', 'application/x-rar-compressed'
];

function sanitizeFileName(name) {
  return name
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_')
    .substring(0, 200);
}

async function getBoardMembershipForCard(cardId, identityId) {
  const { data: card } = await supabase
    .from('project_card')
    .select('board_id, list_id, title')
    .eq('id', cardId)
    .single();

  if (!card) return null;

  const { data: membership } = await supabase
    .from('project_board_member')
    .select('role')
    .eq('board_id', card.board_id)
    .eq('identity_id', identityId)
    .single();

  const { data: board } = await supabase
    .from('project_board')
    .select('tenant_id')
    .eq('id', card.board_id)
    .single();

  return { card, membership, board };
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (!supabase) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  const sessionResult = await getSession(req);
  if (!sessionResult?.data) {
    return res.status(401).json({ error: 'Not authenticated' });
  }

  const session = sessionResult.data;
  const { cardId } = req.query;

  if (!cardId) {
    return res.status(400).json({ error: 'Card ID required' });
  }

  try {
    const access = await getBoardMembershipForCard(cardId, session.identityId);
    if (!access?.membership) {
      return res.status(403).json({ error: 'Not a member of this board' });
    }
    if (!await guardSalesLinkedProject(req, res, access.card.board_id)) return;

    if (req.method === 'GET') {
      const { data: attachments, error } = await supabase
        .from('project_card_attachment')
        .select('*')
        .eq('card_id', cardId)
        .order('uploaded_at', { ascending: false });

      if (error) {
        console.error('[Attachments] Fetch error:', error);
        return res.status(500).json({ error: 'Failed to fetch attachments' });
      }

      return res.json({ attachments: attachments || [] });
    }

    if (req.method === 'POST') {
      if (access.membership.role === 'viewer') {
        return res.status(403).json({ error: 'Viewers cannot upload attachments' });
      }

      const { fileName, fileSize, mimeType, purpose = 'attachment' } = req.body || {};
      if (purpose === 'activity' && !process.env.SESSION_SECRET) {
        return res.status(503).json({ error: 'Activity image signing is not configured' });
      }

      if (!['attachment', 'cover', 'activity'].includes(purpose)) {
        return res.status(400).json({ error: 'Invalid upload purpose' });
      }
      if (purpose !== 'attachment' && !['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(mimeType)) {
        return res.status(400).json({ error: 'Choose a JPEG, PNG, GIF or WebP cover image' });
      }

      if (!fileName) {
        return res.status(400).json({ error: 'fileName is required' });
      }

      if (!Number.isSafeInteger(fileSize) || fileSize <= 0) {
        return res.status(400).json({ error: 'fileSize is required and must be a number' });
      }

      if (fileSize > MAX_FILE_SIZE) {
        return res.status(400).json({ 
          error: 'File size exceeds maximum allowed size of 100MB',
          maxSize: MAX_FILE_SIZE,
          providedSize: fileSize
        });
      }

      if (mimeType && !ALLOWED_TYPES.includes(mimeType)) {
        return res.status(400).json({ 
          error: 'File type not allowed',
          allowedTypes: ALLOWED_TYPES
        });
      }

      const storageCheck = await checkStorageQuota(access.board.tenant_id, { fileSizeBytes: fileSize });
      if (!storageCheck.ok) {
        return res.status(storageCheck.status).json(storageCheck.body);
      }

      const sanitizedName = sanitizeFileName(fileName);
      const uniqueId = `${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
      // Keep both upload types under the tenant prefix included in storage-quota
      // reconciliation. Cover-only files do not need attachment table records.
      const storagePath = `project-attachments/${access.board.tenant_id}/${access.card.board_id}/${cardId}/${purpose === 'cover' ? 'covers/' : ''}${uniqueId}-${sanitizedName}`;
      const attachmentId = purpose === 'activity' ? crypto.randomUUID() : null;
      if (attachmentId) {
        const { error } = await supabase.from('project_activity_upload')
          .insert({ id: attachmentId, storage_path: storagePath });
        if (error) return res.status(500).json({ error: 'Could not prepare Activity image; try again' });
      }

      const { data: signedData, error: signedError } = await supabase.storage
        .from(STORAGE_BUCKET)
        .createSignedUploadUrl(storagePath);

      if (signedError) {
        console.error('[Attachments] Signed URL error:', signedError);
        return res.status(500).json({ error: 'Failed to generate upload URL: ' + signedError.message });
      }

      addTenantStorageBytes(access.board.tenant_id, fileSize).catch(() => {});

      const { data: publicUrlData } = supabase.storage
        .from(STORAGE_BUCKET)
        .getPublicUrl(storagePath);

      const tokenPayload = {
        purpose,
        ...(attachmentId ? { attachmentId } : {}),
        storagePath,
        publicUrl: publicUrlData.publicUrl,
        cardId,
        tenantId: access.board.tenant_id,
        boardId: access.card.board_id,
        fileName: sanitizedName,
        originalName: fileName,
        fileSize,
        mimeType: mimeType || 'application/octet-stream',
        identityId: session.identityId,
        expiresAt: Date.now() + 3600000
      };
      
      const payloadBase64 = Buffer.from(JSON.stringify(tokenPayload)).toString('base64');
      const signature = crypto.createHmac('sha256', TOKEN_SECRET).update(payloadBase64).digest('base64');
      const uploadToken = `${payloadBase64}.${signature}`;

      return res.json({
        signedUrl: signedData.signedUrl,
        uploadToken,
        cardId,
        fileName: sanitizedName,
        originalName: fileName,
        expiresIn: 3600
      });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    console.error('[Attachments] Error:', err);
    return res.status(500).json({ error: 'Server error' });
  }
}
