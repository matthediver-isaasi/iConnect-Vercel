-- Public website files are written only by the server (service role) and the
-- upload links it issues. Removes the dashboard-made policies that let anyone
-- holding the public anon key add, overwrite and delete files in public-assets.
-- Public reading (and the existing SELECT policy) is unchanged.
--
-- Safe to apply before the app is released: no screen writes to this bucket
-- with the anon key.
--
-- Roll back by recreating "public-assets-policy 1qcqrtz_1" (INSERT), "_2"
-- (UPDATE) and "_3" (DELETE), each PERMISSIVE TO public with
-- (bucket_id = 'public-assets'), and dropping the three public_assets_no_browser_* policies.

BEGIN;

DROP POLICY IF EXISTS "public-assets-policy 1qcqrtz_1" ON storage.objects;
DROP POLICY IF EXISTS "public-assets-policy 1qcqrtz_2" ON storage.objects;
DROP POLICY IF EXISTS "public-assets-policy 1qcqrtz_3" ON storage.objects;

-- Also guards against any broad storage policy that exists or is added later.
DROP POLICY IF EXISTS public_assets_no_browser_insert ON storage.objects;
CREATE POLICY public_assets_no_browser_insert ON storage.objects AS RESTRICTIVE
  FOR INSERT TO anon, authenticated
  WITH CHECK (bucket_id <> 'public-assets');

DROP POLICY IF EXISTS public_assets_no_browser_update ON storage.objects;
CREATE POLICY public_assets_no_browser_update ON storage.objects AS RESTRICTIVE
  FOR UPDATE TO anon, authenticated
  USING (bucket_id <> 'public-assets') WITH CHECK (bucket_id <> 'public-assets');

DROP POLICY IF EXISTS public_assets_no_browser_delete ON storage.objects;
CREATE POLICY public_assets_no_browser_delete ON storage.objects AS RESTRICTIVE
  FOR DELETE TO anon, authenticated
  USING (bucket_id <> 'public-assets');

COMMIT;
