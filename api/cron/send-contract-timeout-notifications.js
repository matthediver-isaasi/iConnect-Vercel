import { sendEmail } from '../_lib/emailService.js';
import { supabase } from '../_lib/database.js';
import { resolveDdOwnerForSubmission } from '../_lib/ddOwner.js';
import { buildContractBracketPlaceholders, replaceContractBracketPlaceholders } from '../_lib/contractPlaceholders.js';
import { getTenantBaseUrl } from '../_lib/tenantBaseUrl.js';
import { packageGate } from '../_lib/packageGate.js';
import {
  loadContractState, planContractNotifications, getTimeoutStartAt, MAX_SENDS_PER_RUN, RUN_BUDGET_MS,
} from '../_lib/contractNotifications.js';
import crypto from 'crypto';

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

function generateToken(contractId, round, secret) {
  const data = `${contractId}:${round}`;
  return crypto.createHmac('sha256', secret).update(data).digest('hex');
}

export default async function handler(req, res) {
  const authHeader = req.headers.authorization;
  const cronSecret = process.env.CRON_SECRET;
  
  if (cronSecret && authHeader !== `Bearer ${cronSecret}`) {
    console.log('[cron/send-contract-timeout-notifications] Unauthorized request');
    return res.status(401).json({ error: 'Unauthorized' });
  }

  if (!supabase) {
    return res.status(500).json({ error: 'Database not configured' });
  }

  const startedAt = Date.now();
  try {
    const now = new Date();
    const timeoutStartAt = await getTimeoutStartAt(supabase, now);
    const state = await loadContractState(supabase);
    const { timeouts } = planContractNotifications({ ...state, now, timeoutStartAt });

    let notificationsSent = 0;
    let contractsSkipped = 0;
    const byTenant = {};
    const tenantCache = {};
    const tokenSecret = process.env.ALTERNATIVE_SIGNER_TOKEN_SECRET || process.env.SESSION_SECRET || 'default-secret';

    for (const { instance, signer, expiryAt } of timeouts) {
      if (notificationsSent + contractsSkipped >= MAX_SENDS_PER_RUN || Date.now() - startedAt > RUN_BUDGET_MS) break;
      const form = instance.form;
      try {
        if (!(await packageGate.allows(form.tenant_id, 'forms'))) continue;
        const contractSettings = form.contract_settings || {};
        const timeoutDays = Math.round((expiryAt - new Date(instance.sent_at)) / (1000 * 60 * 60 * 24));

        const { data: sourceSubmission, error: submissionError } = await supabase
          .from('form_submission')
          .select('*, form:form_id(id, name, fields)')
          .eq('id', instance.form_submission_id)
          .single();

        if (submissionError || !sourceSubmission) {
          console.warn(`[cron/send-contract-timeout-notifications] Source submission ${instance.form_submission_id} not found`);
          continue;
        }

        const submissionData = sourceSubmission.submission_data || {};
        const sourceFormFields = sourceSubmission?.form?.fields || [];
        const applicantNameFieldId = contractSettings.applicant_name_field;
        const applicantEmailFieldId = contractSettings.applicant_email_field;
        const sourceDDFormId = contractSettings.source_dd_form_id;

        if (!applicantEmailFieldId) {
          console.log(`[cron/send-contract-timeout-notifications] No applicant email field configured for contract form ${form.id}`);
          continue;
        }

        // Pre-fetch source DD form fields once (if configured) for label-based matching
        let sourceDDFormFields = null;
        if (sourceDDFormId) {
          const { data: sourceDDForm } = await supabase
            .from('form')
            .select('fields')
            .eq('id', sourceDDFormId)
            .single();
          sourceDDFormFields = sourceDDForm?.fields || null;
        }
        
        // Helper to find field value - tries label matching first, falls back to direct ID
        const findFieldValue = (configuredFieldId) => {
          if (!configuredFieldId) return null;
          
          // Try label-based matching if source DD form is configured
          if (sourceDDFormFields) {
            const configuredField = sourceDDFormFields.find(f => f.id === configuredFieldId);
            if (configuredField?.label) {
              const targetLabel = configuredField.label.toLowerCase().trim();
              const matchingField = sourceFormFields.find(f => 
                f.label && f.label.toLowerCase().trim() === targetLabel
              );
              if (matchingField && submissionData[matchingField.id] !== undefined) {
                return submissionData[matchingField.id];
              }
            }
          }
          
          // Fallback: direct ID match (backward compatible)
          return submissionData[configuredFieldId] || null;
        };

        const applicantEmail = findFieldValue(applicantEmailFieldId);
        const applicantName = findFieldValue(applicantNameFieldId) || 'Applicant';

        if (!applicantEmail) {
          console.log(`[cron/send-contract-timeout-notifications] No applicant email found in field ${applicantEmailFieldId} for submission ${instance.form_submission_id}`);
          continue;
        }

        const { data: emailTemplate, error: templateError } = await supabase
          .from('email_template')
          .select('*')
          .eq('id', contractSettings.timeout_email_template_id)
          .single();

        if (templateError || !emailTemplate) {
          console.warn(`[cron/send-contract-timeout-notifications] Email template ${contractSettings.timeout_email_template_id} not found`);
          continue;
        }

        if (!tenantCache[form.tenant_id]) {
          const { data, error } = await supabase.from('tenant').select('*').eq('id', form.tenant_id).single();
          if (error) throw error;
          tenantCache[form.tenant_id] = data;
        }
        const tenant = tenantCache[form.tenant_id];
        const tenantSlug = tenant.slug;

        const currentRound = instance.timeout_notification_round || 0;
        const token = generateToken(instance.id, currentRound.toString(), tokenSecret);
        const alternativeSignerLink = `${getTenantBaseUrl(tenantSlug)}/embed/alternative-signer?contract=${instance.id}&token=${token}&tenant=${tenantSlug}&round=${currentRound}`;

        // Signer placeholders describe the signer who has not responded.
        const firstSigner = signer;
        const signerName = firstSigner.name || `${firstSigner.first_name || ''} ${firstSigner.last_name || ''}`.trim() || '';
        const signerFirstName = firstSigner.first_name || (signerName ? signerName.split(' ')[0] : '');
        const signerLastName = firstSigner.last_name || (signerName ? signerName.split(' ').slice(1).join(' ') : '');
        const signerEmail = firstSigner.email || '';

        const ddOwnerForTimeout = await resolveDdOwnerForSubmission({
          supabase,
          tenantId: form.tenant_id,
          formSubmissionId: instance.form_submission_id,
          formId: contractSettings.source_dd_form_id || null,
        });

        const placeholders = {
          applicant_name: applicantName,
          first_name: applicantName,
          contract_name: form.name,
          organization_name: instance.organization_id ? '' : '',
          alternative_signer_link: alternativeSignerLink,
          alternative_signer_url: alternativeSignerLink,
          tenant_name: tenant?.name || '',
          timeout_days: timeoutDays.toString(),
          // Signer placeholders (first signer)
          signer_name: signerName,
          signer_first_name: signerFirstName,
          signer_last_name: signerLastName,
          signer_email: signerEmail,
          dd_owner: ddOwnerForTimeout.ownerName,
          dd_owner_email: ddOwnerForTimeout.ownerEmail
        };

        // Try to get organization name from instance.organization_id first
        if (instance.organization_id) {
          const { data: org } = await supabase
            .from('organization')
            .select('name')
            .eq('id', instance.organization_id)
            .single();
          placeholders.organization_name = org?.name || '';
        }
        
        // Fallback: try to get organization from form_submission if not found above
        if (!placeholders.organization_name && instance.form_submission_id) {
          placeholders.organization_name = await getOrganizationName(instance.form_submission_id);
        }

        let emailBody = emailTemplate.body || '';
        let emailSubject = emailTemplate.subject || 'Contract Signing Timeout';

        for (const [key, value] of Object.entries(placeholders)) {
          const regex = new RegExp(`{{\\s*${key}\\s*}}`, 'gi');
          emailBody = emailBody.replace(regex, value || '');
          emailSubject = emailSubject.replace(regex, value || '');
        }

        // Replace [[...]] style placeholders (e.g., [[organization.name]]) via the
        // shared contract helper so every send path resolves the same set. The
        // timeout notification additionally exposes [[applicant.name]].
        const doubleBracketPlaceholders = {
          ...(await buildContractBracketPlaceholders({
            supabase,
            tenantId: form.tenant_id,
            organizationName: placeholders.organization_name || '',
            tenantName: tenant?.name || '',
            signer: { name: signerName, first_name: signerFirstName, last_name: signerLastName, email: signerEmail },
            contractName: form.name,
            ownerName: ddOwnerForTimeout.ownerName,
          })),
          'applicant.name': applicantName,
        };
        emailSubject = replaceContractBracketPlaceholders(emailSubject, doubleBracketPlaceholders);
        emailBody = replaceContractBracketPlaceholders(emailBody, doubleBracketPlaceholders);

        // Claim before sending so overlapping runs cannot both notify.
        const { data: claimed, error: claimError } = await supabase
          .from('contract_instance')
          .update({ timeout_notification_sent_at: now.toISOString() })
          .eq('id', instance.id)
          .is('timeout_notification_sent_at', null)
          .select('id');
        if (claimError) throw claimError;
        if (!claimed?.length) continue;

        const result = await sendEmail({
          to: applicantEmail,
          from: emailTemplate.from_email || undefined,
          replyTo: emailTemplate.reply_to || undefined,
          subject: emailSubject,
          html: emailBody,
          tenantId: form.tenant_id
        });

        const counts = byTenant[form.tenant_id] ||= { sent: 0, failed: 0 };
        if (!result?.success) {
          // Release the claim only when the email certainly did not leave.
          if (!result?.ambiguousEffect) {
            const { error } = await supabase
              .from('contract_instance')
              .update({ timeout_notification_sent_at: null })
              .eq('id', instance.id);
            if (error) console.error('[cron/send-contract-timeout-notifications] Could not release claim:', error);
          }
          contractsSkipped++;
          counts.failed++;
          console.error(`[cron/send-contract-timeout-notifications] Delivery failed for instance ${instance.id}: ${result?.error || 'unknown'}`);
          continue;
        }

        notificationsSent++;
        counts.sent++;
        const { error: updateError } = await supabase
          .from('contract_instance')
          .update({ status: 'expired', updated_at: now.toISOString() })
          .eq('id', instance.id);
        if (updateError) {
          console.warn(`[cron/send-contract-timeout-notifications] Failed to update instance ${instance.id}:`, updateError);
        }
        console.log(`[cron/send-contract-timeout-notifications] Sent timeout notification for instance ${instance.id}`);

      } catch (instanceError) {
        console.error(`[cron/send-contract-timeout-notifications] Error processing instance ${instance.id}:`, instanceError);
        contractsSkipped++;
      }
    }

    console.log(`[cron/send-contract-timeout-notifications] Complete: ${notificationsSent} sent, ${timeouts.length} were due, ${contractsSkipped} failed`);

    const tenantIds = [...new Set(state.instances.filter(i => i.form).map(i => i.form.tenant_id))];
    for (const tenantId of tenantIds) {
      const { sent = 0, failed = 0 } = byTenant[tenantId] || {};
      const checked = state.instances.filter(i => i.form?.tenant_id === tenantId).length;
      const { error: logError } = await supabase.from('scheduled_task_log').insert({
        tenant_id: tenantId,
        task_name: 'contract_timeout_notifications',
        task_display_name: 'Contract Timeout Notifications',
        status: failed > 0 ? 'partial' : (sent > 0 ? 'success' : 'no_action'),
        summary: sent > 0
          ? `Sent ${sent} timeout notification${sent !== 1 ? 's' : ''}`
          : 'No timeout notifications sent',
        details: { contracts_checked: checked, notifications_sent: sent, notifications_failed: failed },
        items_processed: checked,
        items_succeeded: sent,
        items_failed: failed,
        duration_ms: Date.now() - startedAt
      });
      if (logError) console.error('[cron/send-contract-timeout-notifications] Failed to write task log:', logError);
    }

    return res.status(200).json({
      message: 'Timeout notification check complete',
      notifications_sent: notificationsSent,
      due: timeouts.length,
      contracts_skipped: contractsSkipped
    });

  } catch (error) {
    console.error('[cron/send-contract-timeout-notifications] Error:', error);
    
    try {
      await supabase.from('scheduled_task_log').insert({
        tenant_id: null,
        task_name: 'contract_timeout_notifications',
        task_display_name: 'Contract Timeout Notifications',
        status: 'failed',
        summary: 'Task failed with error',
        error_message: error.message || 'Unknown error',
        items_processed: 0,
        items_succeeded: 0,
        items_failed: 0
      });
    } catch (logError) {
      console.error('[cron/send-contract-timeout-notifications] Failed to log error:', logError);
    }
    
    return res.status(500).json({ error: 'Internal server error' });
  }
}
