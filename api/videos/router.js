import { packageGate } from '../_lib/packageGate.js';
import videosIndexHandler from '../_lib/videoRoutes/index.js';
import uploadUrlHandler from '../_lib/videoRoutes/upload-url.js';
import videoDetailHandler from '../_lib/videoRoutes/[id].js';
import videoCaptionsHandler from '../_lib/videoRoutes/[id]/captions.js';
import videoPlaybackTokenHandler from '../_lib/videoRoutes/[id]/playback-token.js';
import videoReferencesHandler from '../_lib/videoRoutes/[id]/references.js';
import videoUsageHandler from '../_lib/videoRoutes/[id]/usage.js';

function resolveSegments(req) {
  const rawUrl = typeof req?.url === 'string' ? req.url : '';
  const pathname = rawUrl.split('?')[0].replace(/\/+$/, '');
  if (pathname === '/api/videos' || pathname === '/videos') return [];
  for (const prefix of ['/api/videos/', '/videos/']) {
    if (pathname.startsWith(prefix) && pathname !== `${prefix}router`) {
      return pathname
        .slice(prefix.length)
        .split('/')
        .filter(Boolean)
        .map((s) => decodeURIComponent(s));
    }
  }
  const qPath = req?.query?.__videoPath;
  if (Array.isArray(qPath)) {
    return qPath.flatMap((s) => String(s).split('/')).filter(Boolean);
  }
  if (typeof qPath === 'string' && qPath.trim()) {
    return qPath
      .replace(/^\/+|\/+$/g, '')
      .split('/')
      .filter(Boolean)
      .map((s) => decodeURIComponent(s));
  }
  return [];
}

export function matchVideoRoute(segments) {
  const [a, b] = segments;
  if (segments.length === 0) {
    return { handler: videosIndexHandler, params: {} };
  }
  if (segments.length === 1) {
    if (a === 'upload-url') return { handler: uploadUrlHandler, params: {} };
    return { handler: videoDetailHandler, params: { id: a } };
  }
  if (segments.length === 2) {
    if (b === 'captions') return { handler: videoCaptionsHandler, params: { id: a } };
    if (b === 'playback-token') return { handler: videoPlaybackTokenHandler, params: { id: a } };
    if (b === 'references') return { handler: videoReferencesHandler, params: { id: a } };
    if (b === 'usage') return { handler: videoUsageHandler, params: { id: a } };
  }
  return null;
}

export default async function handler(req, res) {
  const segments = resolveSegments(req);
  const matched = matchVideoRoute(segments);
  if (!matched) {
    return res.status(404).json({ error: 'Video endpoint not found' });
  }

  const nextQuery = { ...(req.query || {}) };
  delete nextQuery.__videoPath;
  req.query = { ...nextQuery, ...matched.params };

  const blocked = await packageGate.check(req, ['videos', ...segments].join('/'));
  if (blocked) return res.status(blocked.status).json(blocked.body);

  return matched.handler(req, res);
}
