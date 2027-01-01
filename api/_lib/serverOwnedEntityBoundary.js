const SERVER_OWNED_ENTITY_NAMES = new Set([
  'speakerawardgrant','speakerrecognition','speakerrecognitionpolicy','trainingspeakerscopepolicy','speakerawardhistory',
  'profileaffiliationpolicy',
  'profileaffiliationoperation',
  'formalertsettings',
  'formalertdelivery',
  'formalertreadlimit',
  'formalertsubmissionsnapshot',
  'publicticketmemberpurchase',
  'publicticketmemberlink',
  'surveycompletion',
  'surveycompletionreceipt',
  'surveycompletionretry',
  'formsubmissionpipelineentity',
  // Due-diligence stage mappings carry action-level target and form/stage
  // ownership invariants. They must only be written through
  // /api/stage-field-mapping-actions, never through the generic entity API
  // (whose table fallback would otherwise expose an unlisted table).
  'stagefieldmappingaction',
  'membershipexpirypolicyassignment',
  'membershippostgraceroleoverride',
  'badgeinstructionobject',
  'awardsprogramme', 'awardscompetition', 'awardsformbinding',
  'awardsapplication', 'awardsapplicationversion', 'awardsintakecapture',
  'assessmentround', 'assessmentcriteriaversion', 'assessmentappointment',
  'assessmentassignment', 'assessmentrevision', 'assessmentinvitation',
  'assessmentroundentry',
  'awardsreviewattachment',
  'assessmentscoringtemplate',
  'awardscertificatetemplate','awardscertificateaccess',
  'awardsmessageconfiguration',
  'awardsshortlistpublication',
  'awardsamendment',
  'awardsapplicantaccess',
  'assessmentpanelconflict',
  'assessmentsession', 'assessmentaccessratelimit', 'assessmentmoderation',
  'assessmentmoderationmessage', 'assessmentmoderationrevision',
  'assessmentshortlistdecision', 'awardsoutcomecategory', 'awardsoutcomerevision',
  'awardseventlink', 'awardspublicationrevision', 'awardsdeliveryrelease',
  'awardsdelivery', 'awardscertificateissue', 'awardsauditevent',
  // Help Centre: read through /api/help (which applies guide access) and
  // written through /api/platform/help-articles only.
  'helparticle', 'helparticlechunk', 'helpcategory', 'helpvideo',
  'helparticledraft', 'helparticlerevision', 'helpslugalias', 'helpfeedback',
]);

const GENERIC_SERVER_OWNED_FIELDS = new Map([
  ['form', new Set(['current_set_enabled', 'current_set_configuration'])],
  // is_sample is set only by seeding: an edit never makes a sample record genuine.
  ['member', new Set(['is_sample'])],
  ['organization', new Set(['is_sample'])],
  ['blogpost', new Set(['is_sample'])],
  ['resource', new Set(['is_sample'])],
  ['fundraisingcampaign', new Set(['is_sample'])],
  ['ieditpage', new Set(['is_sample'])],
  ['event', new Set(['is_sample','speaker_scope_ready','speaker_scope_attempted_at','speaker_awards_granted_at','speaker_recognition_processed_at','speaker_award_attempted_at','speaker_award_lifecycle_version'])],
  ['complexevent', new Set(['speaker_awards_granted_at','speaker_recognition_processed_at','speaker_award_attempted_at','speaker_award_lifecycle_version'])],
  ['eventagendaitem', new Set(['speaker_awards_error','speaker_awards_granted_at','speaker_recognition_processed_at','speaker_award_lifecycle_version'])],
  ['formsubmission', new Set(['legacy_application_scope','awards_binding_id','awards_applicant_member_id','awards_amendment_application_id'])],
  // This is retry bookkeeping owned by the due-diligence stage-action
  // processor. FormSubmissionDueDiligence itself remains available through
  // the generic entity API; only this server-owned field is protected.
  ['formsubmissionduediligence', new Set(['stage_action_occurrence_id'])],
]);

export function normalizeGenericEntityName(entity) {
  return String(entity || '').replace(/[-_]/g, '').toLowerCase();
}

export function redactSpeakerAwardSettings(entity, rows) {
  if (!['event','eventagendaitem'].includes(normalizeGenericEntityName(entity))) return rows;
  return rows.map(row => {
    const { speaker_award_config, speaker_awards_error, speaker_scope_ready, speaker_scope_attempted_at,
      speaker_awards_granted_at, speaker_recognition_processed_at, speaker_award_lifecycle_version, speaker_award_attempted_at, ...safe } = row;
    return safe;
  });
}

/**
 * Remove server-owned fields from generic entity mutation payloads.
 *
 * The generic entity API is also used by bulk-shaped callers that submit an
 * array of records, so sanitize each record without mutating the request
 * body. Unknown entities and ordinary DD fields pass through unchanged.
 */
export function stripGenericServerOwnedFields(entity, payload) {
  const protectedFields = GENERIC_SERVER_OWNED_FIELDS.get(normalizeGenericEntityName(entity));
  if (!protectedFields || !payload || typeof payload !== 'object') return payload;

  const stripRecord = (record) => {
    if (!record || typeof record !== 'object' || Array.isArray(record)) return record;
    const sanitized = { ...record };
    for (const field of protectedFields) delete sanitized[field];
    // Generic bulk/import callers commonly wrap rows under one of these
    // collection keys. Sanitize those rows too, while leaving unrelated
    // nested JSON values untouched.
    for (const collectionKey of ['rows', 'records', 'items', 'data']) {
      if (Array.isArray(sanitized[collectionKey])) {
        sanitized[collectionKey] = sanitized[collectionKey].map(stripRecord);
      }
    }
    return sanitized;
  };

  return Array.isArray(payload) ? payload.map(stripRecord) : stripRecord(payload);
}

export function rejectGenericServerOwnedEntity(entity, res) {
  if (!SERVER_OWNED_ENTITY_NAMES.has(normalizeGenericEntityName(entity))) return false;
  res.status(403).json({
    error: 'This server-owned record is not available through the generic entity API',
  });
  return true;
}