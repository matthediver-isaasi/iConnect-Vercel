-- Forward-only idempotent migration for Project Board Card Checklists.
-- Ensures tables, expected columns, lookup/ordering indexes, RLS policies,
-- and realtime publication membership are present.
-- Do NOT replay automatically; install with explicit owner approval.

CREATE TABLE IF NOT EXISTS public.project_card_checklist (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  card_id UUID NOT NULL REFERENCES public.project_card(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT 'Checklist',
  position INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.project_checklist_item (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  checklist_id UUID NOT NULL REFERENCES public.project_card_checklist(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  is_complete BOOLEAN DEFAULT FALSE,
  completed_at TIMESTAMP,
  completed_by UUID,
  position INTEGER NOT NULL DEFAULT 0,
  due_date TIMESTAMP,
  assignee_id UUID,
  created_at TIMESTAMP DEFAULT NOW()
);

-- Verify column compatibility on existing installations.
ALTER TABLE public.project_card_checklist
  ADD COLUMN IF NOT EXISTS name TEXT NOT NULL DEFAULT 'Checklist',
  ADD COLUMN IF NOT EXISTS position INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMP DEFAULT NOW();

ALTER TABLE public.project_checklist_item
  ADD COLUMN IF NOT EXISTS text TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS is_complete BOOLEAN DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS completed_at TIMESTAMP,
  ADD COLUMN IF NOT EXISTS completed_by UUID,
  ADD COLUMN IF NOT EXISTS position INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS due_date TIMESTAMP,
  ADD COLUMN IF NOT EXISTS assignee_id UUID,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMP DEFAULT NOW();

-- Lookup and ordering indexes by card and checklist.
CREATE INDEX IF NOT EXISTS idx_project_card_checklist_card
  ON public.project_card_checklist (card_id);

CREATE INDEX IF NOT EXISTS idx_project_card_checklist_card_position
  ON public.project_card_checklist (card_id, position, id);

CREATE INDEX IF NOT EXISTS idx_project_checklist_item_checklist
  ON public.project_checklist_item (checklist_id);

CREATE INDEX IF NOT EXISTS idx_project_checklist_item_checklist_position
  ON public.project_checklist_item (checklist_id, position, id);

CREATE INDEX IF NOT EXISTS idx_project_checklist_item_assignee
  ON public.project_checklist_item (assignee_id)
  WHERE assignee_id IS NOT NULL;

-- Ensure RLS is enabled and service role access policy exists.
ALTER TABLE public.project_card_checklist ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_checklist_item ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'project_card_checklist'
      AND policyname = 'Service role has full access to project_card_checklist'
  ) THEN
    CREATE POLICY "Service role has full access to project_card_checklist"
      ON public.project_card_checklist FOR ALL USING (true);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'project_checklist_item'
      AND policyname = 'Service role has full access to project_checklist_item'
  ) THEN
    CREATE POLICY "Service role has full access to project_checklist_item"
      ON public.project_checklist_item FOR ALL USING (true);
  END IF;
END
$$;

-- Ensure checklist tables participate in Supabase realtime when the publication exists.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'project_card_checklist'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.project_card_checklist;
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'project_checklist_item'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.project_checklist_item;
    END IF;
  END IF;
END
$$;
