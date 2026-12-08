// Copies are editable drafts, never a way to republish a legacy contract.
export function createFormCopy(form, timestamp = Date.now()) {
  const { id, created_date, updated_date, created_at, updated_at, created_by,
    submission_count, archived_at, ...configuration } = form;
  const isSurvey = form.form_type === 'survey' || (form.survey_settings && typeof form.survey_settings === 'object');
  let survey_settings = configuration.survey_settings;
  if (isSurvey && survey_settings && typeof survey_settings === 'object') {
    const {
      published_at,
      paused_at,
      closed_at,
      archived_at: settingsArchivedAt,
      survey_audit_log,
      ...restSurveySettings
    } = survey_settings;
    survey_settings = {
      ...restSurveySettings,
      status: 'draft',
      lifecycle_state: 'draft',
      current_version: 0,
      has_unpublished_changes: false,
      ...(Array.isArray(survey_audit_log) ? { survey_audit_log: [] } : {}),
    };
  }
  return {
    ...configuration,
    ...(isSurvey && survey_settings ? { survey_settings } : {}),
    name: `Copy of ${form.name}`,
    slug: `${form.slug}-copy-${timestamp}`,
    submission_count: 0,
    is_active: false,
  };
}
