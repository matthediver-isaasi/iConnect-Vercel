/**
 * How a contract submission marks its signer and moves the contract on.
 * Shared by the public submission endpoint and
 * scripts/backfill-contract-signature-status.mjs.
 *
 * The signed status is "received": the only one the signatory screens read.
 */
export const SIGNED_STATUS = 'received';

const lower = (value) => String(value || '').trim().toLowerCase();

const isSignature = (value) => Boolean(value && typeof value === 'object'
  && (value.type === 'signature' || (value.data && value.signed_at)));

/**
 * A form with a signature field needs a signature. One without (a reference
 * request) is complete once it is submitted.
 */
export function completesContract(form, submissionData) {
  if (Object.values(submissionData || {}).some(isSignature)) return true;
  return !(form?.fields || []).some(field => field?.type === 'signature');
}

export function signerEmailOf(submissionData) {
  const data = submissionData || {};
  const fromSignature = Object.values(data).find(v => isSignature(v) && v.signer_email);
  return lower(data.signer_email || data.email || fromSignature?.signer_email);
}

/** Returns the updated signers, or null when nobody is newly signed. */
export function markSigner(signers, { email, submissionId, signedAt }) {
  const list = signers || [];
  let index = list.findIndex(s => !s.signed && lower(s.email) === email);
  // A sole signer owns any submission.
  if (index === -1 && list.length === 1 && !list[0].signed) index = 0;
  if (index === -1) return null;
  return list.map((signer, i) => (i === index
    ? { ...signer, signed: true, signed_at: signedAt, signature_submission_id: submissionId }
    : signer));
}

export async function recordContractSignature(db, {
  contractInstanceId, tenantId, form, submissionId, submissionData, now = new Date(),
}) {
  if (!completesContract(form, submissionData)) return { updated: false, reason: 'no_signature' };

  const { data: instance, error } = await db
    .from('contract_instance')
    .select('id, form_id, signers')
    .eq('id', contractInstanceId)
    .eq('tenant_id', tenantId)
    .single();
  if (error) throw error;
  if (instance.form_id !== form.id) return { updated: false, reason: 'other_form' };

  const signedAt = now.toISOString();
  const signers = markSigner(instance.signers, {
    email: signerEmailOf(submissionData), submissionId, signedAt,
  });
  if (!signers) return { updated: false, reason: 'signer_not_found' };

  const { error: updateError } = await db
    .from('contract_instance')
    .update({ signers, status: SIGNED_STATUS, updated_at: signedAt })
    .eq('id', contractInstanceId)
    .eq('tenant_id', tenantId);
  if (updateError) throw updateError;
  return { updated: true };
}
