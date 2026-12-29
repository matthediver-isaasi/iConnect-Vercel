-- Stops anyone holding the public anon key listing the file and folder names in
-- the public-assets and images buckets. Both stay public: files still open by
-- their web address, which does not use storage.objects policies, and the server
-- (service role) and the upload links it issues bypass them.
--
-- Safe to apply before the app is released: no screen lists, downloads or
-- overwrites these files with the anon key. Older published screens add new
-- files to images with a plain insert, which needs no read access.
--
-- Roll back by recreating "public-assets-policy 1qcqrtz_0" (SELECT TO public,
-- bucket_id = 'public-assets') and "Allow public read" (SELECT TO public,
-- bucket_id = 'images'), and dropping public_buckets_no_browser_select.

BEGIN;

DROP POLICY IF EXISTS "public-assets-policy 1qcqrtz_0" ON storage.objects;
DROP POLICY IF EXISTS "Allow public read" ON storage.objects;

-- Also guards against any broad storage policy that exists or is added later.
DROP POLICY IF EXISTS public_buckets_no_browser_select ON storage.objects;
CREATE POLICY public_buckets_no_browser_select ON storage.objects AS RESTRICTIVE
  FOR SELECT TO anon, authenticated
  USING (bucket_id NOT IN ('public-assets', 'images'));

COMMIT;
