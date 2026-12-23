import { describe, expect, it } from 'vitest';

import { lifeArcBarEligibility } from './lifeArcEligibility';

const base = {
  arc_type: 'work' as const,
  start_date: '2026-01-01',
  end_date: '2026-02-01',
  metadata: {},
};

describe('lifeArcBarEligibility', () => {
  it('draws a supported multi-day arc', () => {
    expect(lifeArcBarEligibility(base)).toEqual({ drawable: true, reason: null });
  });

  it.each([
    [{ ...base, arc_type: 'occasion' as const }, 'occasion'],
    [{ ...base, metadata: { omni_draw_bar: false } }, 'explicitly_suppressed'],
    [{ ...base, start_date: null }, 'missing_start_date'],
    [{ ...base, end_date: 'not-a-date' }, 'invalid_dates'],
    [{ ...base, end_date: '2026-01-02' }, 'single_day_span'],
    [{ ...base, metadata: { source_record_ids: ['resolved_event:one'] } }, 'insufficient_evidence'],
  ])('returns a visible suppression reason', (arc, reason) => {
    expect(lifeArcBarEligibility(arc)).toEqual({ drawable: false, reason });
  });

  const now = new Date('2026-12-22T12:00:00Z');

  it('draws an open-ended ongoing arc start -> today', () => {
    expect(
      lifeArcBarEligibility({ ...base, start_date: '2026-11-16', end_date: null }, now),
    ).toEqual({ drawable: true, reason: null });
  });

  it('draws an active arc even with a stale end_date', () => {
    expect(
      lifeArcBarEligibility(
        { ...base, start_date: '2026-11-16', end_date: '2026-11-17', is_active: true },
        now,
      ),
    ).toEqual({ drawable: true, reason: null });
  });

  it('draws an ongoing arc that started today', () => {
    expect(
      lifeArcBarEligibility({ ...base, start_date: '2026-12-22', end_date: null }, now),
    ).toEqual({ drawable: true, reason: null });
  });

  it('still suppresses a closed single-day arc', () => {
    expect(
      lifeArcBarEligibility({ ...base, start_date: '2026-12-01', end_date: '2026-12-02' }, now),
    ).toEqual({ drawable: false, reason: 'single_day_span' });
  });

  it('draws a single-moment present-reaching named era', () => {
    expect(
      lifeArcBarEligibility(
        {
          ...base,
          start_date: '2026-11-16',
          end_date: null,
          is_active: true,
          metadata: {
            detector: 'entity_anchored',
            present_reaching: true,
            source_record_ids: ['resolved_event:one'],
          },
        },
        now,
      ),
    ).toEqual({ drawable: true, reason: null });
  });

  it('still suppresses single-moment arcs that are closed or zero-evidence', () => {
    expect(
      lifeArcBarEligibility(
        {
          ...base,
          metadata: { present_reaching: true, source_record_ids: ['resolved_event:one'] },
        },
        now,
      ),
    ).toEqual({ drawable: false, reason: 'insufficient_evidence' });
    expect(
      lifeArcBarEligibility(
        {
          ...base,
          start_date: '2026-11-16',
          end_date: null,
          is_active: true,
          metadata: { present_reaching: true, source_record_ids: [] },
        },
        now,
      ),
    ).toEqual({ drawable: false, reason: 'insufficient_evidence' });
  });

  it('still suppresses an ongoing occasion and thin-evidence arc', () => {
    expect(
      lifeArcBarEligibility(
        { ...base, arc_type: 'occasion' as const, start_date: '2026-11-16', end_date: null },
        now,
      ),
    ).toEqual({ drawable: false, reason: 'occasion' });
    expect(
      lifeArcBarEligibility(
        {
          ...base,
          start_date: '2026-11-16',
          end_date: null,
          metadata: { source_record_ids: ['resolved_event:one'] },
        },
        now,
      ),
    ).toEqual({ drawable: false, reason: 'insufficient_evidence' });
  });
});
