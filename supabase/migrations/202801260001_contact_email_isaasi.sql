-- Enquiry contact address: hello@iconn.app becomes hello@isaasi.co.uk, in the
-- column default and the saved workshop settings. Other recipients are kept, in
-- order; the new address is not listed twice. Safe to run again.

BEGIN;

ALTER TABLE public.launch_workshop_settings
  ALTER COLUMN contact_email SET DEFAULT 'hello@isaasi.co.uk';

WITH next AS (
  SELECT s.id,
    CASE WHEN lower(btrim(s.contact_email)) = 'hello@iconn.app'
      THEN 'hello@isaasi.co.uk' ELSE s.contact_email END AS contact_email,
    ARRAY(
      SELECT address FROM (
        SELECT DISTINCT ON (lower(btrim(address))) address, position
          FROM (
            SELECT CASE WHEN lower(btrim(e)) = 'hello@iconn.app' THEN 'hello@isaasi.co.uk' ELSE e END AS address, position
              FROM unnest(s.notification_emails) WITH ORDINALITY AS u(e, position)
          ) replaced
         ORDER BY lower(btrim(address)), position
      ) kept ORDER BY position
    ) AS notification_emails
  FROM public.launch_workshop_settings s
)
UPDATE public.launch_workshop_settings s
   SET contact_email = next.contact_email,
       notification_emails = next.notification_emails,
       revision = s.revision + 1,
       updated_at = now()
  FROM next
 WHERE s.id = next.id
   AND (s.contact_email IS DISTINCT FROM next.contact_email
        OR s.notification_emails IS DISTINCT FROM next.notification_emails);

COMMIT;
