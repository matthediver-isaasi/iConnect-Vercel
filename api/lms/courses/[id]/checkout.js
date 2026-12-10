/**
 * POST /api/lms/courses/:id/checkout — Paid course self-enrolment checkout
 *
 * Actions:
 *   - "initiate" (default): create/reuse durable payment order + Stripe PaymentIntent
 *   - "confirm": verify PaymentIntent, activate enrolment, trigger idempotent accounting invoice
 *   - "reconcile_invoice": admin-only idempotent retry for failed Xero/QuickBooks invoice sync
 */

import { supabase } from '../../../_lib/database.js';
import { getTenantContext as defaultGetTenantContext } from '../../../_lib/tenantContext.js';
import { isUuid, extractActorFromContext, requireLmsPermission } from '../../../_lib/lmsService.js';
import {
  initiatePaidCourseCheckout,
  confirmPaidCourseCheckout,
  reconcileCourseOrderInvoice,
} from '../../../_lib/lmsAccessService.js';

export async function handleCourseCheckout(req, res, dependencies = {}) {
  const db = dependencies.db ?? supabase;
  const resolveContext = dependencies.getTenantContext ?? defaultGetTenantContext;

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!db) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  const courseId = req.query?.id;
  if (!isUuid(courseId)) {
    return res.status(400).json({ error: 'Invalid course ID' });
  }

  const action = String(req.body?.action || 'initiate').trim().toLowerCase();

  if (action === 'reconcile_invoice') {
    const auth = await requireLmsPermission(req, res, 'learning.courses.manage', {
      ...dependencies,
      db,
    });
    if (!auth) return;

    const orderId = req.body?.order_id;
    if (!isUuid(orderId)) {
      return res.status(400).json({ error: 'Valid order_id is required' });
    }
    try {
      const result = await reconcileCourseOrderInvoice(db, auth.tenantId, orderId, dependencies, {
        courseId,
      });
      return res.status(result.status || 200).json(result);
    } catch (err) {
      console.error('[POST /api/lms/courses/:id/checkout reconcile_invoice] Error:', err);
      return res.status(500).json({ error: 'Failed to reconcile invoice' });
    }
  }

  const context = await resolveContext(req);
  if (!context?.tenantId) {
    return res.status(400).json({ error: 'Tenant context could not be resolved' });
  }

  try {
    if (action === 'initiate') {
      const result = await initiatePaidCourseCheckout(
        db,
        context.tenantId,
        courseId,
        { memberId: context.memberId || null },
        dependencies
      );
      return res.status(result.status || 200).json(result);
    }

    if (action === 'confirm') {
      if (!context.isAuthenticated || !context.memberId) {
        return res.status(401).json({ error: 'Authentication required to confirm enrolment payment' });
      }
      const result = await confirmPaidCourseCheckout(
        db,
        context.tenantId,
        courseId,
        {
          memberId: context.memberId,
          orderId: req.body?.order_id || null,
          paymentIntentId: req.body?.payment_intent_id || null,
          actor: extractActorFromContext(context),
        },
        dependencies
      );
      return res.status(result.status || 200).json(result);
    }

    return res.status(400).json({ error: `Unsupported checkout action "${action}"` });
  } catch (err) {
    console.error('[POST /api/lms/courses/:id/checkout] Error:', err);
    return res.status(500).json({ error: 'Failed to process course checkout' });
  }
}

export default async function handler(req, res) {
  return handleCourseCheckout(req, res);
}
