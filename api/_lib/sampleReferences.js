/**
 * Every column that can point at a record of each sample type, taken from the
 * live schema (foreign keys plus the *_id columns that have none).
 *
 * `blocking` rows are somebody's genuine data: the sample item is kept and the
 * link is reported. `owned` rows are telemetry or per-viewer state that goes
 * with the item. A new table that references one of these types belongs here;
 * anything unlisted is a row a database cascade could remove unreported.
 */
const at = (column, tables) => tables.split(' ').map((table) => [table, column]);
const custom = [...at('source_record_id', 'custom_object_relationship'), ...at('target_record_id', 'custom_object_relationship')];

/**
 * Rows written by setup that are part of a sample record (their `root`): they are
 * removed with it and are never listed on their own.
 *
 * Profile values name their owner in `column`. The other parts of a conference,
 * course or group also list their `parent` links: a row found under one that
 * setup did not write, or that was edited, keeps the whole thing. A table only
 * people write to is listed for that reason alone. Parents come before children
 * (deletion runs in reverse).
 */
const value = (root, column) => ({ root, column, compare: ['value'] });
const part = (root, parent, compare = [], extra = {}) => ({ root, parent, compare, ...extra });
const course = (compare, ...more) => part('lms_course', [['lms_course', 'course_id'], ...more], compare);
const cpdOutbox = 'event_cpd_badge_outbox event_cpd_points_outbox';

export const SAMPLE_PARTS = {
  member_preference_value: value('member', 'member_id'),
  organization_preference_value: value('organization', 'organization_id'),

  complex_event_track: part('complex_event', [['complex_event', 'complex_event_id']], ['name', 'description']),
  complex_event_ticket_class: part('complex_event', [['complex_event', 'complex_event_id']], ['name', 'price', 'visibility_mode']),
  complex_event_session: part('complex_event', [['complex_event', 'complex_event_id']],
    ['title', 'description', 'start_time', 'end_time', 'location', 'speaker_ids', 'cpd_points', 'complex_event_track_id']),
  complex_event_session_track: part('complex_event', [['complex_event_session', 'complex_event_session_id']]),
  event_sponsor_category: part('complex_event', [['complex_event', 'event_id']], ['name']),
  event_sponsor_assignment: part('complex_event', [['complex_event', 'event_id']], ['sponsor_id', 'category_id']),
  complex_event_booking: part('complex_event', [['complex_event', 'event_id']],
    ['status', 'attendee_email', 'attendee_first_name', 'attendee_last_name'],
    { owned: cpdOutbox.split(' ').map((table) => [table, 'booking_id']) }),
  complex_event_session_checkin: part('complex_event',
    [['complex_event', 'complex_event_id'], ['complex_event_booking', 'booking_id']], ['checked_in_at', 'check_in_reversed_at']),
  complex_event_booking_checkin: part('complex_event', [['complex_event_booking', 'booking_id']]),
  complex_event_session_intention: part('complex_event', [['complex_event', 'complex_event_id']]),
  event_survey_assignment: part('complex_event', [['complex_event_session', 'session_id']]),
  scheduled_email: part('complex_event', [['complex_event_session', 'session_id']]),
  zoom_attendance: part('complex_event', [['complex_event_session', 'complex_event_session_id']]),

  lms_course_module: course(['title', 'description', 'sort_order']),
  lms_lesson: course(['title', 'summary', 'sort_order', 'module_id']),
  lms_assessment: course(['title', 'description', 'passing_score_percent', 'lesson_id']),
  lms_assessment_question: part('lms_course', [['lms_assessment', 'assessment_id']], ['prompt', 'options', 'correct_answer']),
  lms_lesson_block: course(['block_type', 'title', 'content', 'sort_order']),
  lms_course_prerequisite: course(['prerequisite_course_id']),
  lms_enrolment: course(['status', 'progress_percent']),
  lms_lesson_progress: course(['status']),
  lms_course_completion: course(['completed_at', 'cpd_points_awarded']),
  lms_assessment_attempt: part('lms_course', [['lms_assessment', 'assessment_id']]),
  lms_assignment_submission: part('lms_course', [['lms_assessment', 'assessment_id']]),
  lms_video_progress: course([]),
  lms_enrolment_payment_order: course([]),
  lms_drip_notification_log: course([]),

  member_group_linked_event: part('complex_event', [['complex_event', 'event_id']]),
  member_group_connection: part('member_group', [['member_group', 'group_id']], ['status']),
  member_group_connection_message: part('member_group', [['member_group_connection', 'connection_id']], ['content']),
  member_group_assignment: part('member_group', [['member_group', 'group_id']], ['group_role', 'expires_at']),
  forum_category: part('member_group', [['member_group', 'group_id']], ['name', 'description']),
  forum_thread: part('member_group', [['forum_category', 'category_id']], ['title', 'is_hidden', 'is_locked', 'is_pinned']),
  forum_post: part('member_group', [['forum_thread', 'thread_id']], ['content', 'is_hidden', 'is_deleted', 'is_edited']),
  forum_reaction: part('member_group', [['forum_post', 'post_id']], ['reaction_type']),
  forum_report: part('member_group', [['forum_post', 'post_id']]),
};


export const SAMPLE_REFERENCES = {
  // Event funnel tables are left out: a sample registration never takes payment.
  // So are CPD award attempts: they are permanent audit rows, and a real award
  // shows in the points ledger or member badges.
  booking: {
    blocking: at('booking_id', 'attendance_current_outcome attendance_manual_match attendance_outcome_revision attendance_outcome_transition attendance_participant_match attendee_cpd_certificate_delivery booking_cancellation_request booking_credit_verification booking_transfer_request campaign_survey_delivery certificate_survey_entitlement complex_event_booking_checkin complex_event_session_checkin event_cpd_points_reprocessing_item event_email_delivery member_badge member_cpd_effective_ledger member_cpd_points_ledger outstanding_registration_award_hold outstanding_registration_cpd_release registrant_survey_delivery sales_allocation_ticket_value sales_commercial_allocation_booking sales_commercial_allocation_invitation sales_purchaser_slot scheduled_email survey_invitation_delivery training_fund_transaction voucher_booking_credit_share voucher_booking_refund zoom_confirmation_delivery'),
    owned: cpdOutbox.split(' ').map((table) => [table, 'booking_id']),
  },
  speaker: {
    blocking: [...at('speaker_id', 'speaker_award_grant speaker_recognition'), ...custom],
    owned: [],
  },
  event_sponsor: {
    blocking: [...at('sponsor_id', 'event_sponsor_assignment member_group_sponsor_assignment'), ...custom],
    owned: [],
  },
  complex_event: {
    blocking: [
      ...at('event_id', 'attendance_outcome_transition attendance_target awards_event_link booking_cancellation_request booking_credit_attempt booking_transfer_request campaign_survey_delivery discount_code event_announcement event_badge_print_settings event_badge_record event_cost_line event_cpd_badge_replay event_cpd_badge_rule event_cpd_certificate_config event_cpd_points_replay event_cpd_points_rule event_email event_email_delivery event_funnel_confirmation event_funnel_entry event_funnel_entry_request event_funnel_event_link event_funnel_event_setting event_funnel_hold event_funnel_inventory_evidence event_funnel_legacy_intent event_funnel_offer_policy event_funnel_order_booking event_funnel_settled_line event_funnel_ticket_entry event_group_booking event_invoice_address_policy event_message_thread event_messaging_saved_answer event_messaging_signal event_registration_consent event_rsvp event_survey_assignment event_waiting_entry event_waiting_registration form_submission member_badge member_cpd_effective_ledger member_cpd_points_ledger member_group_linked_event membership_payment_status_history opportunity_activity outstanding_registration_award_hold outstanding_registration_cpd_release payment_webhook_events print_audit_log print_job print_staff_signal print_station public_invoice_po_billing public_po_booker_correction public_ticket_member_purchase sales_catalogue_bundle_item sales_catalogue_product sales_commercial_allocation sales_exhibition_space sales_space_allocation sales_space_group speaker_award_grant speaker_award_history speaker_recognition unified_booking_contract voucher_transaction zoom_attendance'),
      ...at('complex_event_id', 'awards_event_link event_messaging_saved_answer event_survey_assignment form_submission'),
      ...custom,
    ],
    owned: at('event_id', 'complex_event_card_click'),
  },
  lms_course: {
    blocking: [...at('prerequisite_course_id', 'lms_course_prerequisite'), ...custom],
    // A course that stays keeps the courses it asks learners to complete first.
    requires: ['lms_course_prerequisite', 'course_id', 'prerequisite_course_id'],
    owned: [],
  },
  member_group: {
    blocking: [
      ...at('member_group_id', 'complex_event discount_code email_campaign event file_repository_folder project_board resource vacancy vacancy_award vacancy_decision_email vacancy_decline'),
      ...at('group_id', 'member_group_activity member_group_connection member_group_connection_block member_group_connection_preference member_group_linked_event member_group_role_invitation member_group_sponsor_assignment member_group_sponsor_category'),
      ...custom,
    ],
    owned: [],
  },
  news_post: {
    blocking: [
      ...at('source_record_id', 'custom_object_relationship'),
      ...at('target_record_id', 'custom_object_relationship'),
    ],
    owned: [],
  },
  i_edit_page: {
    blocking: at('page_id', 'cms_popup_page i_edit_page_element'),
    owned: at('page_id', 'canvas_page_audit_run canvas_page_version'),
  },
  membership_tier_config: {
    blocking: at('config_id', 'member_membership_history member_membership_override membership_arrears_role_action membership_expiry_action membership_expiry_policy_assignment membership_payment_grace_exit membership_post_grace_renewal membership_tier_band membership_tier_discount membership_tier_reminder membership_tier_vat_override organisation_membership_history organisation_membership_override'),
    owned: [],
  },
  preference_field: {
    blocking: [
      ...at('field_id', 'custom_object_field_role_permission member_preference_value membership_tier_config membership_tier_discount membership_tier_vat_override organization_group_preference_value organization_preference_value'),
      ...at('structure_field_id', 'membership_tier_config'),
      ...at('term_end_field_id', 'membership_tier_config'),
    ],
    owned: [],
  },
  member: {
    blocking: [
      ...at('actor_id', 'member_cpd_merge'),
      ...at('added_by_member_id', 'audience_list_external_contact'),
      ...at('assigned_writer_id', 'article_brief'),
      ...at('authenticated_member_id', 'membership_voucher_quote'),
      ...at('author_id', 'blog_post blog_post_author news_post opportunity_note resource'),
      ...at('author_member_id', 'article_comment member_note'),
      ...at('awarded_by_member_id', 'vacancy_award'),
      ...at('awarded_member_id', 'vacancy_award'),
      ...at('awards_applicant_member_id', 'form_submission'),
      ...at('blocked_member_id', 'member_group_connection_block'),
      ...at('blocker_member_id', 'member_group_connection_block'),
      ...at('booker_member_id', 'event_waiting_entry event_waiting_registration unified_booking_invoice'),
      ...at('cancelled_by', 'email_campaign'),
      ...at('created_by', 'article_brief article_brief_comment dashboard_widget'),
      ...at('created_by_member_id', 'email_campaign zoom_meeting zoom_webinar'),
      ...at('created_member_id', 'form_submission'),
      ...at('declined_by_member_id', 'vacancy_decline'),
      ...at('declined_member_id', 'vacancy_decline'),
      ...at('effective_member_id', 'member_cpd_effective_ledger'),
      ...at('followed_member_id', 'article_follow'),
      ...at('follower_member_id', 'article_follow'),
      ...at('invited_by_member_id', 'member_group_role_invitation membership_dd_invitations team_member_invitation'),
      ...at('matched_member_id', 'gocardless_mandate_discovery_row zoom_attendance'),
      ...at('member_id', 'agent_booking assessment_appointment attendance_outcome_transition attendance_participant_match awards_amendment awards_application awards_intake_capture bnms_dd_alpha_adoption bnms_dd_alpha_contact_override bnms_dd_alpha_invoice_link bnms_dd_alpha_membership_recognition bnms_dd_alpha_provider_history bnms_dd_alpha_release bnms_dd_beta_adoption bnms_dd_beta_invoice_link bnms_dd_beta_provider_history bnms_dd_beta_release bnms_dd_historical_payment bnms_dd_manual_adoption bnms_dd_manual_membership_recognition bnms_dd_manual_release bnms_dd_pilot_adoption bnms_dd_pilot_import bnms_dd_pilot_release bnms_invoice_date_reconstruction_audit bnms_membership_recognition_beta_pilot bnms_priced_reconstruction_audit bnms_returned_decisions_audit bnms_returned_membership_repair_audit bnms_student_term_reconstruction_audit booking booking_cancellation_request booking_credit_attempt booking_transfer_request campaign_inbox_recipient complex_event_booking complex_event_session_intention crm_member_meeting_attendee discount_code discount_code_usage email_campaign_recipient engagement_award_assignment event_funnel_discount_redemption event_funnel_entry_request event_funnel_membership_entitlement event_funnel_session event_funnel_training_reservation event_invoice_address_policy event_message_thread event_messaging_signal event_registration_consent event_waiting_entry form_date_membership_completion form_due_diligence_field_mapping_workflow_outbox form_initial_checkout_recovery form_joining_voucher_checkout form_member_affiliation_review form_member_affiliation_snapshot form_member_relationship_operation form_membership_voucher_checkout form_stripe_address_mapping_ledger form_submission_forward form_submission_saved_view forum_reaction fundraising_team_member gocardless_customers guest_approval_token historical_member_invoice job_alert_delivery lms_assessment_attempt lms_assignment_submission lms_course_completion lms_drip_notification_log lms_enrolment lms_enrolment_payment_order lms_lesson_progress lms_video_progress manual_cpd_email_delivery member_amendment_provider_operation member_badge member_cancellation_finance member_cancellation_provider_stop member_cancellation_request member_change_authority member_change_execution member_change_request member_communication_preference member_cpd_effective_ledger member_cpd_points_ledger member_credentials member_credit_backing_claim member_date_term_extension member_email member_group_assignment member_group_connection_preference member_group_guest member_group_membership_history member_group_role_invitation member_membership_amendment member_membership_amendment_application member_membership_amendment_settlement member_membership_credit member_membership_history member_membership_invoicing member_membership_override member_membership_start member_preference_value member_replacement_application member_replacement_execution member_replacement_job member_resource_category member_transactional_message membership_arrears_role_action membership_billing_agreements membership_dd_cancellation_requests membership_dd_migration_invites membership_dd_renewals membership_dd_restart_supersession membership_expiry_action membership_expiry_policy_assignment membership_fee_token membership_mandate_replacements membership_payment_grace_exit membership_payment_plans membership_payment_quote membership_post_grace_date_application membership_post_grace_funding_evidence membership_post_grace_renewal membership_post_grace_role_override membership_successor_election membership_tier_reminder_send membership_voucher_quote native_survey_attempt offline_award_assignment opportunity_activity opportunity_contact_role organization_note profile_affiliation_operation program_member_entitlement program_registration_attempt public_invoice_po_billing public_po_booker_correction public_ticket_member_link sales_commercial_allocation_manager speaker speaker_award_grant speaker_award_history speaker_recognition survey_completion survey_invitation_attendee team_member_invitation tenant_membership tenant_user_member_link training_fund_accounting_operation unified_booking_contract vacancy_application voucher voucher_credit_purchase voucher_transaction wall_of_fame_person'),
      ...at('original_author_id', 'blog_post'),
      ...at('owner_id', 'opportunity'),
      ...at('original_member_id', 'member_cpd_ownership'),
      ...at('owner_member_id', 'dashboard_widget form_submission_due_diligence program_ticket_transaction voucher_credit_allocation voucher_monthly_snapshot voucher_transaction'),
      ...at('performed_by', 'article_brief_activity'),
      ...at('posted_by_member_id', 'job_posting vacancy'),
      ...at('primary_contact_id', 'opportunity'),
      ...at('primary_contact_member_id', 'membership_billing_agreements'),
      ...at('recipient_member_id', 'support_inbox_item'),
      ...at('review_owner_id', 'article_brief'),
      ...at('sender_member_id', 'member_group_connection_message'),
      ...at('sent_by_member_id', 'form_submission_email vacancy_decision_email'),
      ...at('source_id', 'member_cpd_merge member_cpd_ownership'),
      ...at('source_record_id', 'custom_object_relationship'),
      ...at('target_id', 'member_cpd_merge member_cpd_ownership'),
      ...at('target_member_id', 'booking_transfer_request member_note'),
      ...at('target_record_id', 'custom_object_relationship'),
      ...at('team_member_id', 'fundraising_donation fundraising_donor_response fundraising_update fundraising_wellwisher'),
      ...at('tutor_member_id', 'lms_course'),
      ...at('created_by', 'forum_thread forum_post'),
      ...at('uploaded_by', 'article_brief_version'),
      ...at('uploaded_by_member', 'article_brief_case_study_upload'),
    ],
    owned: [
      ...at('member_id', 'ai_usage_event cms_popup_member_state email_counted_link_click email_event email_link_click email_unsubscribe event_announcement_device job_alert_prompt member_ai_conversation member_ai_usage_event member_bookmark member_bookmark_preferences member_group_activity member_inbox_alert_login member_inbox_alert_preference member_inbox_folder member_inbox_message_state member_lifecycle_login_evidence member_login_session_revocation member_profile_activity mobile_push_device mobile_push_forum_thread_preference mobile_push_preference portal_sso_token'),
    ],
  },
  organization: {
    blocking: [
      ...at('created_organization_id', 'form_submission'),
      ...at('organisation_id', 'sales_accounting_customer_mapping'),
      ...at('organization_id', 'booking complex_event_booking contract_instance discount_code discount_code_usage event_funnel_discount_redemption event_funnel_membership_entitlement event_funnel_training_reservation event_sponsor form_applicant_continuation form_due_diligence_field_mapping_workflow_outbox form_stripe_address_mapping_ledger form_submission fundraising_team_member gocardless_customers guest_approval_token i_edit_page i_edit_page_element member member_group_classification membership_billing_agreements membership_dd_cancellation_requests membership_dd_invitations membership_dd_renewals membership_fee_token membership_invoice_download_token membership_payment_plans membership_payment_quote membership_successor_election membership_tier_reminder_send membership_voucher_quote opportunity opportunity_activity organisation_award_assignment organisation_membership_history organisation_membership_invoicing organisation_membership_override organisation_membership_replacement organization_contact organization_note organization_preference_value program_ticket_transaction proposal_membership_entitlement sales_commercial_allocation_invitation sales_commercial_allocation_manager speaker_award_grant team_member_invitation training_fund_accounting_operation training_fund_purchase training_fund_transaction voucher voucher_credit_allocation voucher_monthly_snapshot voucher_transaction'),
      ...at('posted_by_organization_id', 'job_posting'),
      ...at('source_record_id', 'custom_object_relationship'),
      ...at('target_record_id', 'custom_object_relationship'),
    ],
    owned: [
    ],
  },
  event: {
    blocking: [
      ...at('event_id', 'attendance_outcome_transition attendance_target awards_event_link booking booking_cancellation_request booking_credit_attempt booking_transfer_request campaign_survey_delivery complex_event_booking discount_code event_agenda_item event_announcement event_badge_print_settings event_badge_record event_cost_line event_cpd_badge_award_attempt event_cpd_badge_replay event_cpd_badge_rule event_cpd_certificate_config event_cpd_points_award_attempt event_cpd_points_replay event_cpd_points_rule event_email event_email_delivery event_funnel_confirmation event_funnel_entry event_funnel_entry_request event_funnel_event_link event_funnel_event_setting event_funnel_hold event_funnel_inventory_evidence event_funnel_legacy_intent event_funnel_offer_policy event_funnel_order_booking event_funnel_settled_line event_funnel_ticket_entry event_group_booking event_invoice_address_policy event_message_thread event_messaging_saved_answer event_messaging_signal event_registration_communication event_registration_consent event_rsvp event_sponsor_assignment event_sponsor_category event_survey_assignment event_waiting_entry event_waiting_registration form_submission member_badge member_cpd_effective_ledger member_cpd_points_ledger member_group_linked_event membership_payment_status_history opportunity_activity outstanding_registration_award_hold outstanding_registration_cpd_release payment_webhook_events print_audit_log print_job print_staff_signal print_station public_invoice_po_billing public_po_booker_correction public_ticket_member_purchase sales_catalogue_bundle_item sales_catalogue_product sales_commercial_allocation sales_commercial_allocation_totals sales_exhibition_overview sales_exhibition_space sales_space_allocation sales_space_group speaker_award_grant speaker_award_history speaker_award_live_scope speaker_recognition unified_booking_contract voucher_transaction zoom_attendance'),
      ...at('related_event_id', 'form'),
      ...at('simple_event_id', 'event_messaging_saved_answer'),
      ...at('source_record_id', 'custom_object_relationship'),
      ...at('target_record_id', 'custom_object_relationship'),
    ],
    owned: [
      ...at('event_id', 'complex_event_card_click event_card_click'),
    ],
  },
  blog_post: {
    blocking: [
      ...at('article_id', 'article_comment'),
      ...at('blog_post_id', 'blog_post_author'),
      ...at('source_record_id', 'custom_object_relationship'),
      ...at('target_record_id', 'custom_object_relationship'),
    ],
    owned: [
      ...at('article_id', 'article_reaction article_view'),
    ],
  },
  resource: {
    blocking: [
      ...at('resource_id', 'payment_webhook_events zoom_confirmation_delivery zoom_registration_job'),
      ...at('source_record_id', 'custom_object_relationship'),
      ...at('target_record_id', 'custom_object_relationship'),
    ],
    owned: [
      ...at('resource_id', 'resource_view'),
    ],
  },
};
