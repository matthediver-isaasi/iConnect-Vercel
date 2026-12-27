import { sendEmail } from '../_lib/emailService.js';
import { supabase } from '../_lib/database.js';
import { resolveDdOwnerForSubmission } from '../_lib/ddOwner.js';
import { buildContractBracketPlaceholders, replaceContractBracketPlaceholders } from '../_lib/contractPlaceholders.js';
import { getTenantBaseUrl } from '../_lib/tenantBaseUrl.js';
import { packageGate } from '../_lib/packageGate.js';
import {
  loadContractState, planContractNotifications, MAX_SENDS_PER_RUN, RUN_BUDGET_MS,
} from '../_lib/contractNotifications.js';

// Fetch organization name from a contract instance
async function getOrganizationName(formSubmissionId) {
  if (!formSubmissionId) return '';
  
  const { data: submission } = await supabase
    .from('form_submission')
    .select('organization_id, created_organization_id')
    .eq('id', formSubmissionId)
    .single();
  
  const orgId = submission?.organization_id || submission?.created_organization_id;
  if (!orgId) return '';
  
  const { data: org } = await supabase
    .from('organization')
    .select('id, name')
    .eq('id', orgId)
    .single();
  
  return org?.name || '';
}

export default async function handler(req, res) {
  const authHeader = req.headers.authorization;
  const cronSecret = process.env.CRON_SECRET;
  
  if (cronSecret && authHeader !== `Bearer ${cronSecret}`) {
    console.log('[cron/send-contract-reminders] Unauthorized request');
    return res.status(401).json({ error: 'Unauthorized' });
  }

  if (!supabase) {
    return res.status(500).json({ error: 'Database not configured' });
  }

  const startedAt = Date.now();
  try {
    const now = new Date();
    const state = await loadContractState(supabase);
    const { reminders } = planContractNotifications({ ...state, now });

    let remindersSent = 0;
    let remindersFailed = 0;
    const byTenant = {};
    const tenantCache = {};

    for (const { instance, signer, reminder, expiryAt, reminderKey } of reminders) {
      if (remindersSent + remindersFailed >= MAX_SENDS_PER_RUN || Date.now() - startedAt > RUN_BUDGET_MS) break;
      const form = instance.form;
      try {
        if (!(await packageGate.allows(form.tenant_id, 'forms'))) continue;
        if (!tenantCache[form.tenant_id]) {
          const { data, error } = await supabase.from('tenant').select('*').eq('id', form.tenant_id).single();
          if (error) throw error;
          tenantCache[form.tenant_id] = data;
        }
        const tenant = tenantCache[form.tenant_id];
        const contractSettings = form.contract_settings || {};
        const daysSinceSent = Math.floor((now - new Date(instance.sent_at)) / (1000 * 60 * 60 * 24));
        const daysUntilExpiry = Math.ceil((expiryAt - now) / (1000 * 60 * 60 * 24));
        let fromAddress;
        let replyTo;

        const signerName = signer.first_name 
          ? `${signer.first_name} ${signer.last_name || ''}`.trim()
          : signer.name || 'Signer';

        // Build signing URL using the tenant slug. getTenantBaseUrl
        // resolves {slug}.{APP_DOMAIN} for the tenant, falling back to
        // the configured public app URL when no slug is known (Task #3385).
        const appUrl = getTenantBaseUrl(tenant.slug || null);
        const signingUrl = `${appUrl}/FormView?slug=${form.slug}&contract_instance=${instance.id}&signer_email=${encodeURIComponent(signer.email)}`;

        let emailSubject = `Reminder: Please sign ${form.name}`;
        let emailBody = `
          <p>Dear ${signerName},</p>
          <p>This is a reminder that you have a pending contract to sign: <strong>${form.name}</strong></p>
          <p>The contract will expire in ${daysUntilExpiry} day(s).</p>
          <p>Please click the link below to sign the contract:</p>
          <p><a href="${signingUrl}">Sign Contract</a></p>
          <p>Thank you.</p>
        `;

        if (reminder.email_template_id) {
          const { data: template, error: templateError } = await supabase
            .from('email_template')
            .select('*')
            .eq('id', reminder.email_template_id)
            .single();
          if (templateError && templateError.code !== 'PGRST116') throw templateError;

          if (template) {
            fromAddress = template.from_email || undefined;
            replyTo = template.reply_to || undefined;
            const ddOwnerForReminder = await resolveDdOwnerForSubmission({
              supabase,
              tenantId: form.tenant_id,
              formSubmissionId: instance.form_submission_id,
              formId: contractSettings.source_dd_form_id || null,
            });

            emailSubject = template.subject
              .replace(/{{contract_name}}/g, form.name)
              .replace(/{{signer_name}}/g, signerName)
              .replace(/{{signer_first_name}}/g, signer.first_name || signerName)
              .replace(/{{signer_last_name}}/g, signer.last_name || '')
              .replace(/{{days_remaining}}/g, daysUntilExpiry.toString())
              .replace(/{{days_since_sent}}/g, daysSinceSent.toString())
              .replace(/\{\{\s*dd_owner\s*\}\}/gi, ddOwnerForReminder.ownerName)
              .replace(/\{\{\s*dd_owner_email\s*\}\}/gi, ddOwnerForReminder.ownerEmail);

            emailBody = template.body
              .replace(/{{contract_name}}/g, form.name)
              .replace(/{{signer_name}}/g, signerName)
              .replace(/{{signer_first_name}}/g, signer.first_name || signerName)
              .replace(/{{signer_last_name}}/g, signer.last_name || '')
              .replace(/{{days_remaining}}/g, daysUntilExpiry.toString())
              .replace(/{{days_since_sent}}/g, daysSinceSent.toString())
              .replace(/{{sign_url}}/g, signingUrl)
              .replace(/{{signing_url}}/g, signingUrl)
              .replace(/\{\{\s*dd_owner\s*\}\}/gi, ddOwnerForReminder.ownerName)
              .replace(/\{\{\s*dd_owner_email\s*\}\}/gi, ddOwnerForReminder.ownerEmail);
          }
        }

        // Fetch organization name for [[organization.name]] placeholder
        const organizationName = await getOrganizationName(instance.form_submission_id);

        // Resolve dd_owner once for the [[...]] map (cheap re-resolve; safe if no submission)
        const ddOwnerForBracket = await resolveDdOwnerForSubmission({
          supabase,
          tenantId: form.tenant_id,
          formSubmissionId: instance.form_submission_id,
          formId: form.contract_settings?.source_dd_form_id || null,
        });

        // Replace [[...]] style placeholders (e.g., [[organization.name]])
        // via the shared contract helper so every send path resolves the same set.
        const doubleBracketPlaceholders = await buildContractBracketPlaceholders({
          supabase,
          tenantId: form.tenant_id,
          organizationName,
          tenantName: tenant?.name || '',
          signer: { name: signerName, first_name: signer.first_name, last_name: signer.last_name, email: signer.email },
          contractName: form.name,
          ownerName: ddOwnerForBracket.ownerName,
        });
        emailSubject = replaceContractBracketPlaceholders(emailSubject, doubleBracketPlaceholders);
        emailBody = replaceContractBracketPlaceholders(emailBody, doubleBracketPlaceholders);

        // Claim before sending: reminder_key is unique, so overlapping runs
        // cannot both send, and a send is never left unrecorded.
        const { error: claimError } = await supabase
          .from('contract_reminder_log')
          .insert({
            reminder_key: reminderKey,
            form_id: form.id,
            signer_email: signer.email,
            sent_at: now.toISOString(),
            tenant_id: form.tenant_id
          });
        if (claimError?.code === '23505') continue;
        if (claimError) throw claimError;

        const result = await sendEmail({
          to: signer.email,
          subject: emailSubject,
          html: emailBody,
          from: fromAddress,
          replyTo,
          tenantId: form.tenant_id
        });

        const counts = byTenant[form.tenant_id] ||= { sent: 0, failed: 0 };
        if (result?.success) {
          remindersSent++;
          counts.sent++;
          continue;
        }
        remindersFailed++;
        counts.failed++;
        console.error(`[cron/send-contract-reminders] Delivery failed for instance ${instance.id}: ${result?.error || 'unknown'}`);
        // Release the claim only when the email certainly did not leave.
        if (!result?.ambiguousEffect) {
          const { error } = await supabase.from('contract_reminder_log').delete().eq('reminder_key', reminderKey);
          if (error) console.error('[cron/send-contract-reminders] Could not release claim:', error);
        }
      } catch (instanceError) {
        remindersFailed++;
        console.error(`[cron/send-contract-reminders] Error processing instance ${instance.id}:`, instanceError);
      }
    }

    console.log(`[cron/send-contract-reminders] Sent ${remindersSent}, failed ${remindersFailed}, ${reminders.length} were due`);

    const tenantIds = [...new Set(state.instances.filter(i => i.form).map(i => i.form.tenant_id))];
    for (const tenantId of tenantIds) {
      const { sent = 0, failed = 0 } = byTenant[tenantId] || {};
      const checked = state.instances.filter(i => i.form?.tenant_id === tenantId).length;
      const { error: logError } = await supabase.from('scheduled_task_log').insert({
        tenant_id: tenantId,
        task_name: 'contract_reminders',
        task_display_name: 'Contract Reminders',
        status: failed > 0 ? 'partial' : (sent > 0 ? 'success' : 'no_action'),
        summary: sent > 0 ? `Sent ${sent} reminder${sent !== 1 ? 's' : ''}` : 'No reminders sent',
        details: { contracts_checked: checked, reminders_sent: sent, reminders_failed: failed },
        items_processed: checked,
        items_succeeded: sent,
        items_failed: failed,
        duration_ms: Date.now() - startedAt
      });
      if (logError) console.error('[cron/send-contract-reminders] Failed to write task log:', logError);
    }

    return res.status(200).json({
      message: 'Contract reminders processed',
      sent: remindersSent,
      failed: remindersFailed,
      due: reminders.length
    });

  } catch (error) {
    console.error('[cron/send-contract-reminders] Error:', error);
    
    try {
      await supabase.from('scheduled_task_log').insert({
        tenant_id: null,
        task_name: 'contract_reminders',
        task_display_name: 'Contract Reminders',
        status: 'failed',
        summary: 'Task failed with error',
        error_message: error.message || 'Unknown error',
        items_processed: 0,
        items_succeeded: 0,
        items_failed: 0
      });
    } catch (logError) {
      console.error('[cron/send-contract-reminders] Failed to log error:', logError);
    }
    
    return res.status(500).json({ error: 'Internal server error' });
  }
}
