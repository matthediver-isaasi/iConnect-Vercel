-- Private uploads are reached only through the server (service role) and the
-- short-lived signed links it issues. Removes the dashboard-made policies that
-- let anyone holding the public anon key read, add, overwrite and delete files.
--
-- Roll back by recreating the four dropped policies, each PERMISSIVE TO public
-- with (bucket_id = 'private-uploads'), and dropping private_uploads_service_only.

BEGIN;

DROP POLICY IF EXISTS "private-uploads-policy 5nnoso_0" ON storage.objects;
DROP POLICY IF EXISTS "private-uploads-policy 5nnoso_1" ON storage.objects;
DROP POLICY IF EXISTS "private-uploads-policy 5nnoso_2" ON storage.objects;
DROP POLICY IF EXISTS "private-uploads-policy 5nnoso_3" ON storage.objects;

-- Also guards against any broad storage policy that exists or is added later.
DROP POLICY IF EXISTS private_uploads_service_only ON storage.objects;
CREATE POLICY private_uploads_service_only ON storage.objects AS RESTRICTIVE
  FOR ALL TO anon, authenticated
  USING (bucket_id <> 'private-uploads') WITH CHECK (bucket_id <> 'private-uploads');

COMMIT;
