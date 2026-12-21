import { supabase } from '../../_lib/database.js';
import {
  MOBILE_NOTIFICATIONS_ERROR_CODES,
  mobileNotificationsError,
  mobileNotificationsHeaders,
  resolveMobileNotificationsViewer,
  sendMobileNotificationsError,
} from '../../_lib/mobileNotificationsAccess.js';
import {
  getMobileNotificationsCapabilities,
  getMobileNotificationPreferences,
  updateMobileNotificationPreferences,
  registerMobilePushDevice,
  unregisterMobilePushDevice,
  getMobileForumThreadPreferences,
  setMobileForumThreadPreference,
  bulkSetMobileForumThreadPreferences,
} from '../../_lib/mobileNotificationsService.js';

const GET_ACTIONS = new Set(['capabilities', 'preferences', 'forum-thread-preferences']);
const POST_ACTIONS = new Set([
  'update-preferences',
  'register-device',
  'unregister-device',
  'set-forum-thread-preference',
  'bulk-set-forum-thread-preferences',
]);

export default async function handler(req, res, deps = {}) {
  mobileNotificationsHeaders(res);

  try {
    if (!['GET', 'POST'].includes(req.method)) {
      res.setHeader('Allow', 'GET, POST');
      throw mobileNotificationsError(405, 'Method not allowed', 'METHOD_NOT_ALLOWED');
    }

    if (
      req.method === 'POST'
      && (
        !req.headers?.['content-type']?.toLowerCase().startsWith('application/json')
        || !req.body
        || typeof req.body !== 'object'
        || Array.isArray(req.body)
      )
    ) {
      throw mobileNotificationsError(415, 'Use application/json', 'INVALID_CONTENT_TYPE');
    }

    const db = deps.db || supabase;
    const env = deps.env || process.env;
    const input = req.method === 'GET' ? (req.query || {}) : req.body;
    const action = input.action || (req.method === 'GET' ? 'preferences' : '');

    const allowed = req.method === 'GET' ? GET_ACTIONS : POST_ACTIONS;
    if (!allowed.has(action)) {
      throw mobileNotificationsError(
        400,
        'Unknown notifications action',
        MOBILE_NOTIFICATIONS_ERROR_CODES.INVALID_REQUEST,
      );
    }

    const viewer = await resolveMobileNotificationsViewer(req, { ...deps, db });

    let data;
    if (action === 'capabilities') {
      data = await getMobileNotificationsCapabilities(db, env, viewer);
    } else if (action === 'preferences') {
      data = await getMobileNotificationPreferences(db, env, viewer, {
        installationId: input.installationId,
      });
    } else if (action === 'update-preferences') {
      data = await updateMobileNotificationPreferences(db, viewer, input);
    } else if (action === 'register-device') {
      data = await registerMobilePushDevice(db, env, viewer, input);
    } else if (action === 'unregister-device') {
      data = await unregisterMobilePushDevice(db, env, viewer, input);
    } else if (action === 'forum-thread-preferences') {
      data = await getMobileForumThreadPreferences(db, viewer, input);
    } else if (action === 'set-forum-thread-preference') {
      data = await setMobileForumThreadPreference(db, viewer, input);
    } else if (action === 'bulk-set-forum-thread-preferences') {
      data = await bulkSetMobileForumThreadPreferences(db, viewer, input);
    }

    return res.status(200).json({ data });
  } catch (error) {
    return sendMobileNotificationsError(res, error);
  }
}
