// Regression guard for the two production schema gaps found 2026-12-19:
// timeline_events was queried/written by live code but never created, and
// entry_ir.canon was inserted by IRCompiler but never migrated. Both made
// features fail silently (degraded chronology, ingest filing nothing).
// If a future migration drops either, this test should be updated in the
// same change that removes the code depending on them.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const MIGRATION = join(
  __dirname,
  '../../../../supabase/migrations/20261219010000_timeline_events_and_entry_ir_canon.sql',
);

describe('20261219010000 schema gaps migration', () => {
  const sql = readFileSync(MIGRATION, 'utf8');

  it('creates timeline_events with every column live callers use', () => {
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS public\.timeline_events/);
    // Union of TimelineEngine, taskTimelineService, stitchedTimelineService,
    // certifiedEntityIndexService inserts/selects.
    for (const col of [
      'user_id',
      'task_id',
      'title',
      'description',
      'event_date',
      'occurred_at',
      'end_date',
      'tags',
      'metadata',
      'context',
      'source_id',
      'source_type',
      'confidence',
      'created_at',
      'updated_at',
    ]) {
      expect(sql, `timeline_events.${col}`).toMatch(new RegExp(`\\b${col}\\b`));
    }
    expect(sql).toMatch(/ALTER TABLE public\.timeline_events ENABLE ROW LEVEL SECURITY/);
  });

  it('adds entry_ir.canon for IRCompiler.saveIR', () => {
    expect(sql).toMatch(/ALTER TABLE public\.entry_ir\s+ADD COLUMN IF NOT EXISTS canon JSONB/);
  });
});
