-- Additive read/unread actions (unreadOnly list filter, unread, read-all) for event announcements.
-- Install only with explicit owner approval after 202801150002_event_announcement_rich_content.sql.
BEGIN;

CREATE INDEX IF NOT EXISTS event_announcement_read_user_announcement
  ON public.event_announcement_read(user_id, announcement_id);

CREATE OR REPLACE FUNCTION public.event_announcement_store(
  p_action text,
  p_tenant uuid,
  p_user text,
  p_member uuid,
  p_email text,
  p_session_hash text,
  p_data jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  a public.event_announcement;
  d public.event_announcement_device;
  audience jsonb;
  v_environment text := p_data->>'appEnvironment';
  v_type text := p_data->>'eventType';
  v_event uuid := (p_data->>'eventId')::uuid;
  v_email text := lower(btrim(p_email));
  v_title text;
  v_revision bigint;
  v_installation uuid;
  v_conflict public.event_announcement_device;
  v_cover jsonb := CASE WHEN p_data ? 'coverImage' AND jsonb_typeof(p_data->'coverImage') = 'object' THEN p_data->'coverImage' ELSE NULL END;
  v_links jsonb := CASE WHEN p_data ? 'links' AND jsonb_typeof(p_data->'links') = 'array' THEN p_data->'links' ELSE '[]'::jsonb END;
  v_attachments jsonb := CASE WHEN p_data ? 'attachments' AND jsonb_typeof(p_data->'attachments') = 'array' THEN p_data->'attachments' ELSE '[]'::jsonb END;
  v_unread_only boolean := lower(coalesce(p_data->>'unreadOnly', '')) = 'true';
  v_marked_count integer := 0;
  v_unread_count integer := 0;
BEGIN
  PERFORM public.event_announcement_require_service();

  IF p_action = 'ready' THEN
    RETURN jsonb_build_object(
      'ready', true,
      'richContentV1', true,
      'readActionsV1', true,
      'pushWorkerReady', EXISTS(
        SELECT 1 FROM public.event_announcement_worker
        WHERE app_environment = v_environment
          AND application_id = p_data->>'applicationId'
          AND version = 1
          AND heartbeat_at > clock_timestamp() - interval '5 minutes'
      )
    );
  END IF;

  IF p_action IN ('preview', 'publish', 'history') THEN
    IF v_type = 'simple' THEN
      SELECT e.title INTO v_title FROM public.event e
      WHERE e.id = v_event AND e.tenant_id = p_tenant AND NOT coalesce(e.is_complex, false);
    ELSIF v_type = 'complex' THEN
      SELECT e.title INTO v_title FROM public.complex_event e
      WHERE e.id = v_event AND e.tenant_id = p_tenant;
    END IF;
    IF v_title IS NULL THEN
      RAISE EXCEPTION 'Event not found' USING ERRCODE = 'P0002';
    END IF;

    IF p_action = 'history' THEN
      RETURN jsonb_build_object('items', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'id', x.id,
          'title', x.title,
          'body', x.body,
          'coverImage', x.cover_image,
          'links', x.links,
          'attachments', x.attachments,
          'publishedAt', x.published_at,
          'counts', public.event_announcement_counts(x)
        ) ORDER BY x.published_at DESC, x.id DESC)
        FROM (
          SELECT * FROM public.event_announcement
          WHERE tenant_id = p_tenant AND event_type = v_type AND event_id = v_event
          ORDER BY published_at DESC, id DESC LIMIT 100
        ) x
      ), '[]'::jsonb));
    END IF;

    -- Device mutations use the same lock; publication audience and queue are one snapshot.
    PERFORM pg_advisory_xact_lock(hashtextextended('event-announcement-devices', 0));

    IF p_action = 'publish' THEN
      SELECT * INTO a FROM public.event_announcement
      WHERE tenant_id = p_tenant AND publisher = p_user AND publication_id = (p_data->>'publicationId')::uuid;
      IF FOUND THEN
        IF ROW(a.title, a.body, a.event_type, a.event_id, a.cover_image, a.links, a.attachments) IS DISTINCT FROM
           ROW(p_data->>'title', p_data->>'body', v_type, v_event, v_cover, v_links, v_attachments) THEN
          RAISE EXCEPTION 'Publication ID was used with different content' USING ERRCODE = 'PT409';
        END IF;
        RETURN jsonb_build_object('announcementId', a.id, 'counts', public.event_announcement_counts(a), 'replayed', true);
      END IF;
    END IF;

    audience := public.event_announcement_audience(p_tenant, v_type, v_event, v_environment, p_data->>'applicationId');
    IF p_action = 'preview' THEN
      RETURN audience;
    END IF;

    IF audience->>'fingerprint' IS DISTINCT FROM p_data->>'audienceFingerprint' THEN
      RAISE EXCEPTION 'Audience changed; preview again' USING ERRCODE = 'PT409';
    END IF;

    INSERT INTO public.event_announcement(
      tenant_id, event_type, event_id, event_title, title, body,
      cover_image, links, attachments,
      publisher, publication_id, eligible_delegates, opted_in_devices
    )
    VALUES(
      p_tenant, v_type, v_event, v_title, p_data->>'title', p_data->>'body',
      v_cover, v_links, v_attachments,
      p_user, (p_data->>'publicationId')::uuid,
      (audience->>'eligibleDelegates')::integer, (audience->>'optedInDevices')::integer
    ) RETURNING * INTO a;

    INSERT INTO public.event_announcement_delivery(announcement_id, device_id, device_revision)
    SELECT a.id, x.id, x.revision FROM public.event_announcement_device x
    WHERE x.tenant_id = p_tenant AND x.active
      AND x.application_id = p_data->>'applicationId'
      AND x.app_environment = v_environment
      AND public.event_announcement_session_valid(x)
      AND x.attendee_email IN (SELECT public.event_announcement_emails(p_tenant, v_type, v_event));

    RETURN jsonb_build_object('announcementId', a.id, 'counts', public.event_announcement_counts(a), 'replayed', false);
  END IF;

  IF p_action = 'replay' THEN
    SELECT * INTO a FROM public.event_announcement
    WHERE tenant_id = p_tenant AND publisher = p_user AND publication_id = (p_data->>'publicationId')::uuid;
    IF NOT FOUND THEN RETURN NULL; END IF;
    IF ROW(a.title, a.body, a.event_type, a.event_id, a.cover_image, a.links, a.attachments) IS DISTINCT FROM
       ROW(p_data->>'title', p_data->>'body', v_type, v_event, v_cover, v_links, v_attachments) THEN
      RAISE EXCEPTION 'Publication ID was used with different content' USING ERRCODE = 'PT409';
    END IF;
    RETURN jsonb_build_object('announcementId', a.id, 'counts', public.event_announcement_counts(a), 'replayed', true);
  END IF;

  IF p_action IN ('list', 'detail', 'read', 'unread', 'read-all') THEN
    IF p_action IN ('detail', 'read', 'unread') THEN
      SELECT * INTO a FROM public.event_announcement x
      WHERE x.id = (p_data->>'announcementId')::uuid
        AND x.tenant_id = p_tenant
        AND v_email IN (SELECT public.event_announcement_emails(p_tenant, x.event_type, x.event_id));
      IF NOT FOUND THEN RAISE EXCEPTION 'Announcement not found' USING ERRCODE = 'P0002'; END IF;
      IF p_action = 'read' THEN
        INSERT INTO public.event_announcement_read(announcement_id, user_id) VALUES(a.id, p_user) ON CONFLICT DO NOTHING;
        RETURN jsonb_build_object('announcementId', a.id, 'isRead', true);
      END IF;
      IF p_action = 'unread' THEN
        DELETE FROM public.event_announcement_read
        WHERE announcement_id = a.id AND user_id = p_user;
        SELECT count(*)::integer INTO v_unread_count
        FROM public.event_announcement n
        WHERE n.tenant_id = p_tenant
          AND v_email IN (SELECT public.event_announcement_emails(p_tenant, n.event_type, n.event_id))
          AND NOT EXISTS(SELECT 1 FROM public.event_announcement_read r WHERE r.announcement_id = n.id AND r.user_id = p_user);
        RETURN jsonb_build_object('announcementId', a.id, 'isRead', false, 'unreadCount', v_unread_count);
      END IF;
      RETURN jsonb_build_object('announcement', jsonb_build_object(
        'id', a.id,
        'eventId', a.event_id,
        'eventType', a.event_type,
        'eventTitle', a.event_title,
        'title', a.title,
        'body', a.body,
        'coverImage', a.cover_image,
        'links', a.links,
        'attachments', a.attachments,
        'publishedAt', a.published_at,
        'isRead', EXISTS(SELECT 1 FROM public.event_announcement_read WHERE announcement_id = a.id AND user_id = p_user)
      ));
    END IF;

    IF p_action = 'read-all' THEN
      WITH inserted AS (
        INSERT INTO public.event_announcement_read(announcement_id, user_id)
        SELECT n.id, p_user
        FROM public.event_announcement n
        WHERE n.tenant_id = p_tenant
          AND v_email IN (SELECT public.event_announcement_emails(p_tenant, n.event_type, n.event_id))
          AND NOT EXISTS(SELECT 1 FROM public.event_announcement_read r WHERE r.announcement_id = n.id AND r.user_id = p_user)
        ON CONFLICT DO NOTHING
        RETURNING announcement_id
      )
      SELECT count(*)::integer INTO v_marked_count FROM inserted;

      SELECT count(*)::integer INTO v_unread_count
      FROM public.event_announcement n
      WHERE n.tenant_id = p_tenant
        AND v_email IN (SELECT public.event_announcement_emails(p_tenant, n.event_type, n.event_id))
        AND NOT EXISTS(SELECT 1 FROM public.event_announcement_read r WHERE r.announcement_id = n.id AND r.user_id = p_user);

      RETURN jsonb_build_object('markedCount', v_marked_count, 'unreadCount', v_unread_count);
    END IF;

    RETURN jsonb_build_object(
      'items', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'id', x.id,
          'eventId', x.event_id,
          'eventType', x.event_type,
          'eventTitle', x.event_title,
          'title', x.title,
          'body', x.body,
          'coverImage', x.cover_image,
          'links', x.links,
          'attachments', x.attachments,
          'publishedAt', x.published_at,
          'isRead', EXISTS(SELECT 1 FROM public.event_announcement_read WHERE announcement_id = x.id AND user_id = p_user)
        ) ORDER BY x.published_at DESC, x.id DESC)
        FROM (
          SELECT n.* FROM public.event_announcement n
          WHERE n.tenant_id = p_tenant
            AND v_email IN (SELECT public.event_announcement_emails(p_tenant, n.event_type, n.event_id))
            AND (NOT v_unread_only OR NOT EXISTS(SELECT 1 FROM public.event_announcement_read r WHERE r.announcement_id = n.id AND r.user_id = p_user))
            AND ((p_data->>'beforeAt') IS NULL OR (n.published_at, n.id) < ((p_data->>'beforeAt')::timestamptz, (p_data->>'beforeId')::uuid))
          ORDER BY n.published_at DESC, n.id DESC LIMIT 21
        ) x
      ), '[]'::jsonb),
      'unreadCount', (
        SELECT count(*) FROM public.event_announcement n
        WHERE n.tenant_id = p_tenant
          AND v_email IN (SELECT public.event_announcement_emails(p_tenant, n.event_type, n.event_id))
          AND NOT EXISTS(SELECT 1 FROM public.event_announcement_read r WHERE r.announcement_id = n.id AND r.user_id = p_user)
      )
    );
  END IF;

  IF p_action IN ('device', 'register-device', 'unregister-device') THEN
    v_installation := (p_data->>'installationId')::uuid;
    IF p_action = 'device' THEN
      RETURN jsonb_build_object('pushEnabled', EXISTS(
        SELECT 1 FROM public.event_announcement_device x
        WHERE x.application_id = p_data->>'applicationId'
          AND x.app_environment = v_environment
          AND x.installation_id = v_installation
          AND x.active
          AND x.tenant_id = p_tenant
          AND x.user_id = p_user
          AND x.session_hash = p_session_hash
          AND public.event_announcement_session_valid(x)
      ));
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('event-announcement-devices', 0));
    v_revision := (p_data->>'deviceRevision')::bigint;
    SELECT * INTO d FROM public.event_announcement_device
    WHERE application_id = p_data->>'applicationId'
      AND app_environment = v_environment
      AND installation_id = v_installation
    FOR NO KEY UPDATE;

    IF d.id IS NOT NULL AND (v_revision < d.revision OR (v_revision = d.revision AND (
      d.tenant_id IS DISTINCT FROM p_tenant OR d.user_id IS DISTINCT FROM p_user OR d.session_hash IS DISTINCT FROM p_session_hash
      OR d.active IS DISTINCT FROM (p_action = 'register-device')
      OR (p_action = 'register-device' AND ROW(d.token, d.platform) IS DISTINCT FROM ROW(p_data->>'expoPushToken', p_data->>'platform'))
    ))) THEN
      RAISE EXCEPTION 'Stale or conflicting device revision' USING ERRCODE = 'PT409';
    END IF;

    IF d.id IS NOT NULL AND p_action = 'unregister-device' AND
       ROW(d.tenant_id, d.user_id, d.session_hash) IS DISTINCT FROM ROW(p_tenant, p_user, p_session_hash) THEN
      RAISE EXCEPTION 'This installation has a newer owner' USING ERRCODE = 'PT409';
    END IF;

    IF d.id IS NOT NULL AND v_revision = d.revision THEN
      RETURN jsonb_build_object('pushEnabled', d.active);
    END IF;

    IF p_action = 'register-device' THEN
      SELECT * INTO v_conflict FROM public.event_announcement_device
      WHERE application_id = p_data->>'applicationId'
        AND app_environment = v_environment
        AND token = p_data->>'expoPushToken'
        AND active
        AND installation_id <> v_installation;
      IF FOUND THEN
        RAISE EXCEPTION 'Push token belongs to another active installation; disable it first' USING ERRCODE = 'PT409';
      END IF;
    END IF;

    INSERT INTO public.event_announcement_device(
      application_id, app_environment, installation_id, revision,
      tenant_id, user_id, member_id, session_hash, attendee_email, token, platform, active
    )
    VALUES(
      p_data->>'applicationId', v_environment, v_installation, v_revision,
      p_tenant, p_user, p_member, p_session_hash, v_email,
      CASE WHEN p_action = 'register-device' THEN p_data->>'expoPushToken' END,
      p_data->>'platform', p_action = 'register-device'
    )
    ON CONFLICT (application_id, app_environment, installation_id) DO UPDATE SET
      revision = EXCLUDED.revision,
      tenant_id = EXCLUDED.tenant_id,
      user_id = EXCLUDED.user_id,
      member_id = EXCLUDED.member_id,
      session_hash = EXCLUDED.session_hash,
      attendee_email = EXCLUDED.attendee_email,
      token = EXCLUDED.token,
      platform = EXCLUDED.platform,
      active = EXCLUDED.active,
      updated_at = clock_timestamp()
    RETURNING * INTO d;

    IF d.active AND NOT public.event_announcement_session_valid(d) THEN
      RAISE EXCEPTION 'Session was revoked' USING ERRCODE = '42501';
    END IF;

    UPDATE public.event_announcement_delivery
    SET status = 'cancelled', error_code = 'BINDING_CHANGED'
    WHERE device_id = d.id AND status IN ('queued', 'claimed');

    RETURN jsonb_build_object('pushEnabled', d.active);
  END IF;

  RAISE EXCEPTION 'Unknown announcement action' USING ERRCODE = '22023';
END $$;

REVOKE ALL ON FUNCTION public.event_announcement_store(text, uuid, text, uuid, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.event_announcement_store(text, uuid, text, uuid, text, text, jsonb) TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
