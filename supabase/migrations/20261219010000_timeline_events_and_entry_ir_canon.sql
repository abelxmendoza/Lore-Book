-- Two production schema gaps found 2026-12-19 via MCP testing.
--
-- 1. public.timeline_events was never created, but live code reads and
--    writes it: TimelineEngine (routes/timeline, routes/search, engine
--    registry), taskTimelineService (task creation/completion bridges),
--    stitchedTimelineService (web + MCP chronology, degraded to a
--    data_errors entry on every call), certifiedEntityIndexService.
--    MCP get_timeline failed outright until it was repointed at the
--    stitched chronology; the remaining callers still error or silently
--    drop writes. Columns are the union of every caller's insert/select.
--
-- 2. public.entry_ir has no canon column, but IRCompiler.saveIR inserts
--    canon metadata on every compile. PostgREST rejects the insert, the
--    pipeline catches and continues, and memoryConsolidationService never
--    runs — so ingested stories (chat and MCP ingest_story alike) file no
--    journal_entry and search_memories cannot find them. The job still
--    reports completed, which is why this stayed invisible.

CREATE TABLE IF NOT EXISTS public.timeline_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  task_id UUID REFERENCES public.tasks(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT,
  event_date TIMESTAMPTZ,
  occurred_at TIMESTAMPTZ,
  end_date TIMESTAMPTZ,
  tags TEXT[] NOT NULL DEFAULT '{}',
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  context JSONB NOT NULL DEFAULT '{}'::jsonb,
  source_id TEXT,
  source_type TEXT,
  confidence DOUBLE PRECISION NOT NULL DEFAULT 1.0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS timeline_events_user_event_date_idx
  ON public.timeline_events (user_id, event_date);
CREATE INDEX IF NOT EXISTS timeline_events_user_occurred_at_idx
  ON public.timeline_events (user_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS timeline_events_tags_idx
  ON public.timeline_events USING GIN (tags);

-- Service-role only, same posture as mcp_oauth_token_revocations:
-- RLS on, zero user-facing policies. All access goes through the server.
ALTER TABLE public.timeline_events ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.entry_ir
  ADD COLUMN IF NOT EXISTS canon JSONB;
