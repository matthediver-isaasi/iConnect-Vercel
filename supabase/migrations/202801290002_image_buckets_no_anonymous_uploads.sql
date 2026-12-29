-- APPLY ONLY AFTER the app that uploads photos and badges through server-issued
-- links is live: the older screens upload to these buckets with the anon key.
--
-- Stops anyone holding the public anon key adding files to the images and
-- member-photos buckets. Public reading of existing files is unchanged.
--
-- Roll back by recreating "Allow public uploads" (INSERT TO public, images),
-- "Allow authenticated uploads 1ffg0oo_0" (INSERT TO authenticated, images) and
-- "Allow authenticated uploads n2mp78_0" (INSERT TO public, member-photos), and
-- dropping the three image_buckets_no_browser_* policies.

BEGIN;

DROP POLICY IF EXISTS "Allow public uploads" ON storage.objects;
DROP POLICY IF EXISTS "Allow authenticated uploads 1ffg0oo_0" ON storage.objects;
DROP POLICY IF EXISTS "Allow authenticated uploads n2mp78_0" ON storage.objects;

-- Also guards against any broad storage policy that exists or is added later.
DROP POLICY IF EXISTS image_buckets_no_browser_insert ON storage.objects;
CREATE POLICY image_buckets_no_browser_insert ON storage.objects AS RESTRICTIVE
  FOR INSERT TO anon, authenticated
  WITH CHECK (bucket_id NOT IN ('images', 'member-photos'));

DROP POLICY IF EXISTS image_buckets_no_browser_update ON storage.objects;
CREATE POLICY image_buckets_no_browser_update ON storage.objects AS RESTRICTIVE
  FOR UPDATE TO anon, authenticated
  USING (bucket_id NOT IN ('images', 'member-photos'))
  WITH CHECK (bucket_id NOT IN ('images', 'member-photos'));

DROP POLICY IF EXISTS image_buckets_no_browser_delete ON storage.objects;
CREATE POLICY image_buckets_no_browser_delete ON storage.objects AS RESTRICTIVE
  FOR DELETE TO anon, authenticated
  USING (bucket_id NOT IN ('images', 'member-photos'));

COMMIT;
