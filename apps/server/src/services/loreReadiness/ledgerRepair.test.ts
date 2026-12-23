import { describe, expect, it, vi } from 'vitest';

vi.mock('../supabaseClient', () => ({ supabaseAdmin: { from: vi.fn() } }));

import { repairLedgerGaps } from './ledgerService';
import { LORE_TOPICS } from './topics';

describe('repairLedgerGaps', () => {
  const family = LORE_TOPICS.find((t) => t.id === 'family')!;

  it('repairs stale atom/entry gap counts and drops satisfied gaps', () => {
    const gaps = repairLedgerGaps(
      family,
      {
        atom_count: 4,
        entry_count: 9,
        gaps: [
          {
            id: 'atoms',
            label: 'Narrative atoms',
            severity: 'blocker',
            current: 0,
            required: 6,
            suggestion: 'Share 12 more stories about family.',
          },
          {
            id: 'entries',
            label: 'Source entries',
            severity: 'blocker',
            current: 0,
            required: 4,
            suggestion: 'Add 4 more journal or chat episodes for family.',
          },
        ],
      },
      // Entry count already clamped to the atom count by the caller.
      4,
    );
    expect(gaps).toHaveLength(1);
    expect(gaps[0]).toMatchObject({ id: 'atoms', current: 4, required: family.minAtoms });
    expect(gaps[0].suggestion).toContain('Share 2 more stories');
  });

  it('keeps non-count gaps untouched', () => {
    const gaps = repairLedgerGaps(
      family,
      {
        atom_count: 0,
        entry_count: 0,
        gaps: [
          {
            id: 'characters',
            label: 'Named people',
            severity: 'blocker',
            current: 0,
            required: 1,
            suggestion: 'Mention specific people by name in your stories.',
          },
        ],
      },
      0,
    );
    expect(gaps).toHaveLength(1);
    expect(gaps[0].id).toBe('characters');
  });
});
