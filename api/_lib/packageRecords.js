/**
 * Public links can be opened on a shared address that names no organisation.
 * For those, the organisation comes from the record the link points at. Some
 * records also need more than the path alone says (e.g. a session survey).
 */
import crypto from 'crypto';

const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');
const given = (req, name) => req?.query?.[name] || req?.body?.[name];
const after = (prefix) => (path) => path.slice(prefix.length).split('/')[0];

const SOURCES = [
  { match: /^public\/sales-quote(-entry)?(\/|$)/, table: 'sales_quote_delivery_token', column: 'token_hash',
    value: (path, req) => {
      const token = path.split('/')[2] || given(req, 'token');
      // Same digest as hashQuoteToken in salesQuoteDelivery.js.
      return typeof token === 'string' ? `\\x${sha256(token)}` : null;
    } },
  { match: /^public\/survey-assignment\//, table: 'event_survey_assignment', column: 'token',
    select: 'tenant_id, session_id', value: after('public/survey-assignment/'),
    needs: (row) => (row.session_id ? 'enhanced-events' : null) },
  { match: /^public\/case-study-upload\//, table: 'article_brief', column: 'case_study_upload_token',
    value: (path, req) => given(req, 'token') },
  { match: /^public\/member-group-invites\//, table: 'member_group_role_invitation', column: 'token',
    value: after('public/member-group-invites/') },
  { match: /^public\/guest-approval\//, table: 'guest_approval_token', column: 'token',
    value: after('public/guest-approval/') },
  { match: /^public\/alternative-signer\//, table: 'contract_instance', column: 'id',
    value: (path, req) => given(req, 'contract') || given(req, 'contract_id') },
  { match: /^public\/fundraising\/donate$/, table: 'fundraising_team_member', column: 'token',
    value: (path, req) => given(req, 'token') },
  { match: /^public\/form-submission$/, table: 'form', column: 'id',
    value: (path, req) => given(req, 'form_id') },
  // Duplicating a Multi-Day event creates another one.
  { match: /^events\/[^/]+\/duplicate$/, table: 'event', column: 'id', select: 'tenant_id, is_training',
    value: (path) => path.split('/')[1], needs: (row) => (row.is_training ? 'enhanced-events' : null) },
];

/** { tenantId, needs } for the record behind this request, or null. */
export async function findPackageRecord(db, path, req) {
  const source = SOURCES.find(({ match }) => match.test(path));
  if (!source) return null;
  const value = source.value(path, req);
  if (!value || typeof value !== 'string') return null;
  const { data, error } = await db.from(source.table)
    .select(source.select || 'tenant_id').eq(source.column, value).maybeSingle();
  if (error || !data) return null;
  return { tenantId: data.tenant_id || null, needs: source.needs?.(data) || null };
}
