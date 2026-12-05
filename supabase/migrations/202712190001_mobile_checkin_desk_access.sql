-- New mobile-only admission capability. Does not change any web permission.
-- Non-replayable: rerunning a seed must not revoke subsequent explicit grants.
BEGIN;
SET LOCAL lock_timeout = '5s';
LOCK TABLE public.role IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE public.role_access_item IN SHARE ROW EXCLUSIVE MODE;

DO $registration$
DECLARE parent uuid;
BEGIN
  IF EXISTS (SELECT 1 FROM public.role_access_item WHERE item_key='events.mobile-checkin-desk') THEN
    RAISE EXCEPTION 'Mobile Check-In Desk permission already registered; verify installation, do not replay';
  END IF;
  SELECT id INTO STRICT parent FROM public.role_access_item
    WHERE item_key='events' AND item_type='module' AND is_active;
  INSERT INTO public.role_access_item(item_type,item_key,label,parent_id,display_order,is_active)
    VALUES('page','events.mobile-checkin-desk','Mobile Check-In Desk',parent,112,true);
END $registration$;

UPDATE public.role
SET excluded_features = array_append(coalesce(excluded_features,ARRAY[]::text[]),'events.mobile-checkin-desk')
WHERE regexp_replace(lower(coalesce(name,'')),'[ _-]','','g') <> 'superadmin'
  AND NOT ('events.mobile-checkin-desk'=ANY(coalesce(excluded_features,ARRAY[]::text[])));

CREATE FUNCTION public.default_mobile_checkin_desk_permission() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $default$
BEGIN
  IF regexp_replace(lower(coalesce(NEW.name,'')),'[ _-]','','g') <> 'superadmin'
     AND NOT ('events.mobile-checkin-desk'=ANY(coalesce(NEW.excluded_features,ARRAY[]::text[]))) THEN
    NEW.excluded_features := array_append(coalesce(NEW.excluded_features,ARRAY[]::text[]),'events.mobile-checkin-desk');
  END IF;
  RETURN NEW;
END $default$;
REVOKE ALL ON FUNCTION public.default_mobile_checkin_desk_permission() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER default_mobile_checkin_desk_permission BEFORE INSERT ON public.role
FOR EACH ROW EXECUTE FUNCTION public.default_mobile_checkin_desk_permission();

NOTIFY pgrst,'reload schema';
COMMIT;
