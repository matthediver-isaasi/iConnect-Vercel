import { randomUUID } from 'node:crypto';

/**
 * Writes a manually signed contract and its submission as one unit. The two
 * rows go through separate requests, so a failed write is undone here. Ids are
 * chosen up front so a write that landed but lost its response is undone too.
 */
export async function saveManualContractOverride(db, {
  tenantId,
  existingContract,
  newContract,
  contractChanges,
  submission,
}) {
  const contractId = existingContract?.id ?? randomUUID();
  const submissionId = randomUUID();

  const undoContract = async () => {
    if (!existingContract) {
      const { error } = await db
        .from('contract_instance')
        .delete()
        .eq('id', contractId)
        .eq('tenant_id', tenantId);
      return error;
    }
    const previous = Object.fromEntries(
      Object.keys(contractChanges).map((column) => [column, existingContract[column] ?? null]),
    );
    // Only undo our own write: never overwrite a signature recorded since.
    const { data, error } = await db
      .from('contract_instance')
      .update(previous)
      .eq('id', contractId)
      .eq('tenant_id', tenantId)
      .eq('updated_at', contractChanges.updated_at)
      .select('id');
    return error || (data?.length ? null : new Error('Contract changed before it could be restored'));
  };

  const { error: contractError } = existingContract
    ? await db
      .from('contract_instance')
      .update(contractChanges)
      .eq('id', contractId)
      .eq('tenant_id', tenantId)
    : await db
      .from('contract_instance')
      .insert({ ...newContract, id: contractId });

  if (contractError) {
    await undoContract();
    return { failed: 'contract', error: contractError };
  }

  const { error: submissionError } = await db
    .from('form_submission')
    .insert({ ...submission, id: submissionId, contract_instance_id: contractId });

  if (submissionError) {
    // The submission references the contract, so it has to be removed first.
    const { error: removeError } = await db
      .from('form_submission')
      .delete()
      .eq('id', submissionId)
      .eq('tenant_id', tenantId);
    const undoError = removeError || await undoContract();
    return { failed: 'submission', error: submissionError, undoError, contractId, submissionId };
  }

  return { contractId, submissionId };
}
