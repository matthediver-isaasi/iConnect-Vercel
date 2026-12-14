-- Add per-organisation "Enforce guest access" toggle.
-- When TRUE (and both the tenant Guest Access master switch and the org's
-- guest_access_enabled toggle are TRUE), all new members joining this org
-- via signup forms or team invitations are automatically created as guests
-- (with the org's effective guest expiry period or permanent when unlimited),
-- even when their email matches a verified domain.

ALTER TABLE organization
  ADD COLUMN IF NOT EXISTS guest_access_enforced BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN organization.guest_access_enforced IS 'True if all new members joining this org via signup forms or team invitations are automatically created as guests (gated by tenant master switch and guest_access_enabled)';
