/**
 * POST /api/platform/tenants/delete
 *
 * Deleting a tenant is done in steps, each repeatable:
 *   review          what is locked and what could still take money
 *   lock            block every login and sign everyone out
 *   unlock          keep the tenant after all
 *   cancel_payments stop a batch of Direct Debits and card payments
 *   delete          remove the tenant's records, all or nothing
 * Delete is refused until the tenant is locked and every payment is confirmed
 * cancelled by its provider.
 */
import { supabase } from '../../../_lib/database.js';
import { getSessionPlatformOwner } from '../../../_lib/platformSession.js';
import { cleanupEmailDomain } from '../../../_lib/emailDomainService.js';
import { clearTenantCache } from '../../../_lib/tenantResolver.js';
import { listTenantPayments, providerClients, cancelPayment } from '../../../_lib/tenantDeletionPayments.js';
import {
  PROTECTED_DEPARTMENT_TENANT_ID,
  PROTECTED_FORM_HELPER_MESSAGE,
} from '../../../_lib/protectedDepartmentForm.js';

// Leaves room to answer inside the serverless time limit.
const BATCH_MS = 20000;
const NOT_INSTALLED = new Set(['PGRST202', '42883']);

export function createTenantDeleteHandler({
  db = supabase, getOwner = getSessionPlatformOwner, listPayments = listTenantPayments,
  getClients = providerClients, cancel = cancelPayment, cleanup = cleanupEmailDomain,
  forget = clearTenantCache, now = Date.now,
} = {}) {
  async function rpc(name, tenantId) {
    const { data, error } = await db.rpc(name, { p_tenant: tenantId });
    if (error) {
      if (NOT_INSTALLED.has(error.code)) throw Object.assign(new Error('Safe tenant deletion needs a database update before it can be used.'), { status: 503 });
      throw new Error(error.message);
    }
    return data;
  }

  async function position(tenant) {
    const done = new Set(tenant.settings?.deletion?.cancelled || []);
    const payments = await listPayments(db, tenant.id);
    const remaining = payments.filter((payment) => !done.has(payment.key));
    const counts = {};
    for (const payment of remaining) counts[payment.kind] = (counts[payment.kind] || 0) + 1;
    return {
      tenant: { id: tenant.id, name: tenant.name, slug: tenant.slug },
      locked: tenant.status === 'deleting',
      payments: { total: payments.length, remaining: remaining.length, counts },
      remaining, done,
    };
  }

  const report = ({ remaining, done, ...rest }) => rest;

  async function load(tenantId) {
    const { data, error } = await db.from('tenant').select('id, name, slug, status, settings').eq('id', tenantId).single();
    if (error || !data) throw Object.assign(new Error('Tenant not found'), { status: 404 });
    return data;
  }

  return async function handler(req, res) {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    if (!db) return res.status(503).json({ error: 'Database not configured' });
    if (!await getOwner(req)) return res.status(401).json({ error: 'Platform owner authentication required' });

    const { tenantId, confirmSlug, action } = req.body || {};
    if (!tenantId) return res.status(400).json({ error: 'tenantId is required' });
    if (String(tenantId).toLowerCase() === PROTECTED_DEPARTMENT_TENANT_ID) {
      return res.status(403).json({ error: PROTECTED_FORM_HELPER_MESSAGE, code: 'PROTECTED_FORM_TENANT_DELETE_FORBIDDEN' });
    }

    try {
      const tenant = await load(tenantId);
      if (action === 'review') return res.status(200).json(report(await position(tenant)));
      if (!['lock', 'unlock', 'cancel_payments', 'delete'].includes(action)) {
        return res.status(400).json({ error: 'Unknown action. Reload the page and try again.' });
      }
      if (confirmSlug !== tenant.slug) return res.status(400).json({ error: 'Confirmation slug does not match tenant slug' });

      if (action === 'lock' || action === 'unlock') {
        const signedOut = await rpc(action === 'lock' ? 'platform_lock_tenant' : 'platform_unlock_tenant', tenant.id);
        forget(tenant.slug);
        return res.status(200).json({ ...report(await position(await load(tenant.id))), signedOut });
      }

      const current = await position(tenant);
      if (!current.locked) return res.status(409).json({ error: 'Lock the tenant first.' });

      if (action === 'cancel_payments') {
        const clients = await getClients(tenant.id);
        const started = now();
        const failures = [];
        const done = current.done;
        for (const payment of current.remaining) {
          if (now() - started > BATCH_MS) break;
          try {
            await cancel(payment, clients);
            done.add(payment.key);
          } catch (error) {
            console.error(`[Platform Delete Tenant] ${payment.key}:`, error.message);
            failures.push({ id: payment.id, kind: payment.kind, error: error.message });
          }
          const { error } = await db.from('tenant').update({
            settings: { ...tenant.settings, deletion: { ...tenant.settings?.deletion, cancelled: [...done] } },
          }).eq('id', tenant.id);
          if (error) throw new Error(`Could not record the cancellation: ${error.message}`);
        }
        const after = current.remaining.filter((payment) => !done.has(payment.key)).length;
        return res.status(200).json({
          ...report(current),
          cancelled: current.remaining.length - after,
          payments: { ...current.payments, remaining: after },
          failures,
        });
      }

      if (current.remaining.length) {
        return res.status(409).json({ error: `${current.remaining.length} payment arrangements are not confirmed cancelled.` });
      }
      const deleted = await rpc('platform_delete_tenant', tenant.id);
      forget(tenant.slug);
      const errors = [];
      let emailDomainCleanup;
      try {
        emailDomainCleanup = await cleanup(tenant.slug, tenant.settings?.email_domain);
        for (const [resource, result] of Object.entries(emailDomainCleanup || {})) {
          if (result?.success === false) errors.push({ table: resource, error: result.error || 'cleanup failed' });
        }
      } catch (error) {
        errors.push({ table: 'email domain', error: error.message });
      }
      return res.status(200).json({
        tenant: current.tenant, deleted, errors, emailDomainCleanup, tenantDeletion: 'success',
      });
    } catch (error) {
      console.error('[Platform Delete Tenant]', error.message);
      return res.status(error.status || 500).json({ error: error.message });
    }
  };
}

export default createTenantDeleteHandler();
