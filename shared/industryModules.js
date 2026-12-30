/**
 * Library content types for the engagement, programme and organisational
 * modules. Added to the registry in industryContent.js, which supplies the
 * field builders.
 *
 * Left out, because their records cannot be removed safely: award judging
 * competitions (append-only evidence), published surveys and their responses
 * (immutable versions) and custom record types and records (archive only).
 */
export const MODULE_GROUPS = [
  { key: 'engagement', label: 'Forms and surveys' },
  { key: 'communications', label: 'Communications and automation' },
  { key: 'programmes', label: 'Awards, publications, fundraising and volunteering' },
  { key: 'organisational', label: 'Sales, projects and due diligence' },
];

export const PUBLICATION_CATEGORIES = ['General', 'News', 'Feature', 'Opinion', 'Review', 'Interview', 'Tutorial'];

export function moduleTypes({ text, long, rich, whole, money, choice, ref, refList, image, type }) {
  const lines = (key, label, hint, extra = {}) => long(key, label, { hint, max: 4000, ...extra });
  const closes = () => whole('closesInDays', 'Closes (days after setup)', 1, 365, { required: true, initial: 30 });
  return [
    type('form', 'Form', 'Forms and enquiries', 'engagement', 'forms', [
      choice('purpose', 'Purpose', [['general_enquiry', 'General enquiry'], ['membership_enquiry', 'Membership enquiry'], ['application', 'Application'], ['event_evaluation', 'Event evaluation'], ['satisfaction', 'Member satisfaction'], ['award_nomination', 'Award nomination']], { required: true, initial: 'general_enquiry' }),
      long('description', 'Description', { required: true }),
      lines('questions', 'Questions', 'One question per line. Name and email address are always asked first.', { required: true }),
      lines('responses', 'Simulated responses', 'One response per line. Separate the answers with | in the same order as the questions.'),
    ]),
    type('survey', 'Survey (draft)', 'Surveys (draft)', 'engagement', 'surveys', [
      long('introduction', 'Introduction', { required: true }),
      lines('questions', 'Statements', 'One statement per line, each rated from 1 to 5.', { required: true }),
    ]),
    type('email_template', 'Email template', 'Email templates', 'communications', 'foundation', [
      text('subject', 'Subject', { required: true, mergeFields: true }),
      rich('body', 'Message', { required: true, mergeFields: true, hint: 'May use {{first_name}} for the recipient.' }),
    ]),
    type('email_campaign', 'Newsletter or campaign', 'Newsletters and campaigns', 'communications', 'email-campaigns', [
      choice('kind', 'Kind', [['newsletter', 'Newsletter'], ['campaign', 'Campaign']], { required: true, initial: 'newsletter' }),
      text('subject', 'Subject', { required: true }),
      rich('body', 'Message', { required: true }),
      choice('state', 'State', [['draft', 'Draft, not sent'], ['sent', 'Simulated past send']], { required: true, initial: 'draft' }),
      whole('sentDaysAgo', 'Sent (days before setup)', 1, 365, { required: true, initial: 14 }),
    ]),
    type('workflow', 'Journey or workflow', 'Journeys and workflows', 'communications', 'email-campaigns', [
      choice('journey', 'Journey', [['welcome', 'Welcome a new member'], ['renewal', 'Follow up a lapsed membership']], { required: true, initial: 'welcome' }),
      long('description', 'Description', { required: true }),
      ref('template', 'Email template', 'email_template', { required: true }),
    ]),
    type('recognition_award', 'Recognition award', 'Recognition awards', 'programmes', 'membership-badges', [
      long('description', 'Description', { required: true }),
      text('period', 'Period', { max: 80 }),
      image(),
      refList('recipients', 'Past recipients', 'member'),
    ]),
    type('publication_author', 'Publication author', 'Publication authors', 'programmes', 'publications', [
      text('firstName', 'First name', { required: true, max: 80 }),
      text('lastName', 'Last name', { required: true, max: 80 }),
      text('jobTitle', 'Job title'),
      text('organisationName', 'Organisation'),
    ], { titleFrom: ['firstName', 'lastName'] }),
    type('publication', 'Publication brief', 'Publications', 'programmes', 'publications', [
      long('summary', 'Summary', { required: true }),
      choice('category', 'Category', PUBLICATION_CATEGORIES.map((c) => [c, c]), { required: true, initial: 'Feature' }),
      choice('stage', 'Stage', [['new', 'New'], ['assigned', 'Assigned'], ['in_progress', 'In progress'], ['approved', 'Approved']], { required: true, initial: 'assigned' }),
      whole('dueInDays', 'Due (days after setup)', -365, 365, { required: true, initial: 30 }),
      ref('author', 'Author', 'publication_author'),
    ]),
    type('fundraising', 'Fundraising campaign', 'Fundraising campaigns', 'programmes', 'fundraising', [
      long('description', 'Appeal', { required: true }),
      money('goal', 'Target (GBP)'),
      choice('state', 'State', [['active', 'Running now'], ['completed', 'Finished']], { required: true, initial: 'active' }),
      image(),
      refList('fundraisers', 'Fundraisers', 'member'),
      lines('donations', 'Simulated donations', 'One per line: donor name | amount in pounds | message. Donations are shared between the fundraisers.'),
    ]),
    type('job', 'Job vacancy', 'Job vacancies', 'programmes', 'job-boards', [
      rich('description', 'Description', { required: true }),
      text('company', 'Employer', { required: true }),
      text('location', 'Location', { required: true }),
      choice('jobType', 'Job type', [['Full-time', 'Full-time'], ['Part-time', 'Part-time'], ['Contract', 'Contract']], { required: true, initial: 'Full-time' }),
      text('salary', 'Salary'),
      closes(),
    ]),
    type('volunteering', 'Volunteer opportunity', 'Volunteer opportunities', 'programmes', 'job-boards', [
      long('description', 'Description', { required: true }),
      whole('hoursPerMonth', 'Hours a month', 1, 200, { required: true, initial: 4 }),
      whole('positions', 'Positions', 1, 50, { required: true, initial: 1 }),
      closes(),
    ]),
    type('sales_opportunity', 'Sales opportunity', 'Sales opportunities', 'organisational', 'sales', [
      ref('organisation', 'Organisation', 'organisation', { required: true }),
      ref('contact', 'Contact (in that organisation)', 'member'),
      long('description', 'Description', { required: true }),
      money('value', 'Value (GBP)'),
      choice('stage', 'Stage', [['lead', 'Lead'], ['qualified', 'Qualified'], ['proposal', 'Proposal'], ['won', 'Won']], { required: true, initial: 'qualified' }),
      whole('closesInDays', 'Expected close (days after setup)', -365, 365, { required: true, initial: 45 }),
      lines('tasks', 'Tasks', 'One task per line.'),
      lines('notes', 'Notes', 'One note per line.'),
    ]),
    type('proposal', 'Proposal (draft)', 'Proposals (draft)', 'organisational', 'sales', [
      ref('opportunity', 'Opportunity', 'sales_opportunity', { required: true }),
      lines('items', 'Priced lines', 'One per line: description | quantity | unit price in pounds, before VAT.', { required: true }),
    ]),
    type('project_board', 'Project board', 'Project boards', 'organisational', 'project-boards', [
      long('description', 'Description', { required: true }),
      lines('lists', 'Lists and cards', 'One list per line, as: List name: card; card; card', { required: true }),
    ]),
    type('due_diligence', 'Due diligence review', 'Due diligence reviews', 'organisational', 'due-diligence', [
      ref('form', 'Form whose responses are reviewed', 'form', { required: true }),
      lines('checks', 'Checks', 'One check per line, answered Green, Amber or Red.', { required: true }),
    ]),
  ];
}
