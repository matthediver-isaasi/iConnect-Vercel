-- Case studies: which side the video sits on, and drag ordering in platform admin.
-- Adds one column and one server-only function, and sets the starting order. Apply once.

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'case_study' AND column_name = 'video_side') THEN
    ALTER TABLE public.case_study
      ADD COLUMN video_side TEXT NOT NULL DEFAULT 'left' CHECK (video_side IN ('left', 'right'));
    -- Only on the first run, so a second one never undoes an order set by hand:
    -- the featured story stays first and the others keep their present sequence.
    UPDATE public.case_study c SET display_order = ranked.position
      FROM (SELECT id, row_number() OVER (ORDER BY featured DESC, display_order, created_at, id) AS position
        FROM public.case_study) ranked
      WHERE c.id = ranked.id;
  END IF;
END $$;

-- Saves the whole order or nothing. p_previous is the order the caller was looking at.
CREATE OR REPLACE FUNCTION public.case_study_reorder(p_ids UUID[], p_previous UUID[])
RETURNS VOID LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  current_ids UUID[];
BEGIN
  LOCK TABLE public.case_study IN SHARE ROW EXCLUSIVE MODE;
  SELECT coalesce(array_agg(id ORDER BY display_order, created_at, id), '{}') INTO current_ids FROM public.case_study;
  IF p_previous IS DISTINCT FROM current_ids
    OR cardinality(p_ids) IS DISTINCT FROM cardinality(current_ids)
    OR NOT coalesce(p_ids @> current_ids, FALSE) THEN
    RAISE EXCEPTION 'case_study_order_changed' USING ERRCODE = 'PT409';
  END IF;
  UPDATE public.case_study c SET display_order = o.position
    FROM unnest(p_ids) WITH ORDINALITY AS o(id, position)
    WHERE c.id = o.id;
END $$;

REVOKE ALL ON FUNCTION public.case_study_reorder(UUID[], UUID[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.case_study_reorder(UUID[], UUID[]) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
